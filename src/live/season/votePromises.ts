import { createDraft, finishDraft } from 'immer'
import type { AppDispatch, RootState } from '../../store/store'
import { replaceRealityDomain } from '../../social/socialSlice'
import { appendRealityEvent } from '../../social/reality/events'
import { resolveRealityPromise } from '../../social/reality/commitments'
import { CAMPAIGN_VOTE_PROMISE } from '../../social/reality/campaignVotePromises'

/**
 * A secret ballot can settle the player's own vow without teaching another NPC
 * how they voted. Existing non-LIVE promises retain their ordinary lifecycle.
 */
export function reconcileLiveVotePromises(
  before: RootState,
  after: RootState,
  dispatch: AppDispatch
): void {
  if (!after.game.liveSeason?.enabled || before.game.gameId !== after.game.gameId) return
  const promises = Object.values(after.social.reality.promises).filter(
    (promise) =>
      promise.kind === CAMPAIGN_VOTE_PROMISE && promise.scope.actionId === 'live_vote_commitment'
  )
  if (!promises.length) return
  const domain = createDraft(after.social.reality)
  let changed = false
  for (const original of promises) {
    const promise = domain.promises[original.id]
    const day = promise.deadline?.day
    if (day === undefined) continue
    const targetId = promise.scope.targetId
    if (typeof targetId !== 'string') continue
    const ballotState =
      after.game.week === day ? after.game : before.game.week === day ? before.game : null
    const actualTarget = ballotState?.votes?.[promise.promisorId]
    const ballotTargets = [
      actualTarget,
      ...['__dv2', '__storeExtraVote', '__bellaWill'].map(
        (suffix) => ballotState?.votes?.[`${promise.promisorId}${suffix}`]
      ),
    ].filter((id): id is string => Boolean(id))
    // Cupid ballots are cast for the pair; either partner fulfils the pledge.
    const jointTargets =
      ballotState?.cupidArrow?.status === 'active'
        ? ballotState.cupidArrow.pairs
            .filter((pair) => pair.memberIds.some((id) => ballotTargets.includes(id)))
            .flatMap((pair) => pair.memberIds)
        : []
    const revealed = domain.events.find(
      (event) =>
        event.type === 'CEREMONY_VOTE_CAST' &&
        event.day === day &&
        event.actorId === promise.promisorId
    )
    const canSettlePrivate =
      (promise.status === 'ACTIVE' ||
        (promise.status === 'VOID' &&
          before.social.reality.promises[promise.id]?.status === 'ACTIVE')) &&
      promise.scope.privateBallot !== true &&
      actualTarget &&
      ballotState?.nomineeIds.includes(targetId)
    if (canSettlePrivate) {
      const event = appendRealityEvent(domain, {
        day,
        phase: ballotState!.phase,
        type: 'LIVE_PRIVATE_PROMISE_OUTCOME',
        actorId: promise.promisorId,
        targetIds: [],
        participantIds: [promise.promisorId],
        witnessIds: [],
        visibility: 'PRIVATE',
        outcome: 'SYSTEM',
        reason: 'The player knows whether their own private ballot kept their promise.',
        tags: ['PRIVATE_VOTE'],
        relatedFactIds: [],
        relatedPromiseIds: [promise.id],
        relatedThreadIds: [],
        publicEligible: false,
        juryEligible: false,
      })
      // resolveRealityPromise emits a shared alliance-history event. Delay that
      // public-to-the-pair consequence until an individual ballot is revealed.
      promise.status =
        ballotTargets.includes(targetId) || jointTargets.includes(targetId) ? 'KEPT' : 'BROKEN'
      promise.resolvedAt = { day, phase: ballotState!.phase }
      promise.resolutionEventId = event.id
      promise.scope.privateBallot = true
      promise.scope.resolutionRevealed = false
      for (const beneficiaryId of promise.beneficiaryIds) {
        const edge = domain.relationships[promise.promisorId]?.[beneficiaryId]
        if (edge) edge.activePromiseIds = edge.activePromiseIds.filter((id) => id !== promise.id)
      }
      changed = true
    }
    if (
      revealed &&
      promise.scope.privateBallot === true &&
      promise.scope.resolutionRevealed !== true &&
      (promise.status === 'KEPT' || promise.status === 'BROKEN')
    ) {
      const result = promise.status
      promise.status = 'ACTIVE'
      promise.scope.resolutionRevealed = true
      resolveRealityPromise(
        domain,
        promise.id,
        result,
        { day: revealed.day, phase: revealed.phase },
        revealed.id
      )
      changed = true
    }
    const actor = after.game.players.find((player) => player.id === promise.promisorId)
    const subject = after.game.players.find((player) => player.id === targetId)
    const dayClosed =
      after.game.week > day ||
      (after.game.week === day && ['eviction_results', 'week_end'].includes(after.game.phase)) ||
      after.finale?.isComplete === true
    const removed =
      !actor ||
      !subject ||
      ['evicted', 'jury'].includes(actor.status) ||
      ['evicted', 'jury'].includes(subject.status)
    if (promise.status === 'ACTIVE' && (dayClosed || removed)) {
      const event = appendRealityEvent(domain, {
        day: after.game.week,
        phase: after.game.phase,
        type: 'LIVE_VOTE_PROMISE_VOID',
        actorId: promise.promisorId,
        targetIds: [...promise.beneficiaryIds],
        participantIds: [promise.promisorId, ...promise.beneficiaryIds],
        witnessIds: [],
        visibility: 'PAIR_ONLY',
        outcome: 'SYSTEM',
        reason: 'No eligible voting opportunity remained.',
        tags: ['COMMITMENT'],
        relatedFactIds: [],
        relatedPromiseIds: [promise.id],
        relatedThreadIds: [],
        publicEligible: false,
        juryEligible: false,
      })
      resolveRealityPromise(
        domain,
        promise.id,
        'VOID',
        { day: after.game.week, phase: after.game.phase },
        event.id
      )
      changed = true
    }
  }
  if (changed) dispatch(replaceRealityDomain(finishDraft(domain)))
}

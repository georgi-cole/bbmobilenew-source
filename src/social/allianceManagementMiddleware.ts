import { evaluateAllianceAutonomy } from './reality/allianceAutonomy'
import { createDraft, finishDraft } from 'immer'
import type { Middleware } from '@reduxjs/toolkit'
import type { RootState } from '../store/store'
import {
  allianceManagementContext,
  executeAllianceManagementCommand,
} from './allianceManagementActions'
import { planAiAllianceProposal } from './aiAlliancePlanning'
import { advanceAllianceRequests } from './reality/allianceManagement'
import { isCurrentAlliance } from './reality/allianceIdentity'
import { allianceEventText } from './reality/allianceHistory'
import {
  REPEATED_NOMINATION_BETRAYAL,
  VOLUNTARY_ALLIED_NOMINATION,
} from './reality/relationshipForms'
import { commitRealityDomainUpdate, recordSocialAction } from './socialSlice'
import { hasCanonicalLiveAlliance } from './relationshipSemantics'
import { canSeeAllianceRequest } from './reality/allianceManagement'
import type { RealityAllianceRequest } from './reality/types'
import { getLohDecisionStage } from './lohReplacementWindow'

function allianceRequestUpdateNarrative(
  request: RealityAllianceRequest,
  state: RootState,
  viewerId: string
): string {
  const name = (id: string | undefined) =>
    id ? (state.game.players.find((player) => player.id === id)?.name ?? id) : 'the invitee'
  const allianceName = request.allianceId
    ? (state.social.reality.alliances[request.allianceId]?.name ?? request.name ?? 'the alliance')
    : (request.name ?? 'the alliance')
  const candidateName = name(request.candidateId)
  const viewerIsCandidate = request.candidateId === viewerId
  const voteSummary = viewerIsCandidate ? undefined : request.voteSummary

  if (request.status === 'CONSENT')
    return `${voteSummary ? `${voteSummary} ` : ''}${allianceName} approved inviting ${candidateName}. The invitation is now with ${candidateName}; they have not joined yet.`
  if (request.status === 'ACCEPTED')
    return `${voteSummary ? `${voteSummary} ` : ''}${request.reason ?? `${candidateName} accepted and joined ${allianceName}.`}`
  if (request.status === 'DECLINED')
    return `${voteSummary ? `${voteSummary} ` : ''}${request.reason ?? `The invitation decision for ${candidateName} was declined.`}`.trim()
  if (request.status === 'EXPIRED')
    return `${voteSummary ? `${voteSummary} ` : ''}The invitation decision for ${candidateName} expired. ${request.reason ?? ''}`.trim()
  if (request.status === 'INVALIDATED')
    return `${voteSummary ? `${voteSummary} ` : ''}The invitation to ${candidateName} could not go ahead. ${request.reason ?? ''}`.trim()
  return `${voteSummary ? `${voteSummary} ` : ''}The invitation to ${candidateName} was withdrawn. ${request.reason ?? ''}`.trim()
}

export const allianceManagementMiddleware: Middleware = (api) => (next) => (action) => {
  const beforeState = api.getState() as RootState
  const result = next(action)
  const type = (action as { type?: string }).type
  const stateAfterResult = api.getState() as RootState
  const board = stateAfterResult.game
  const priorBoard = beforeState.game
  const publicSave =
    type === 'game/commitPublicSave' &&
    priorBoard.phase === 'pre_veto_public_save' &&
    board.phase === 'pos_comp_announcement' &&
    Boolean(board.publicSavedNomineeId)
  const completedSafety =
    board.npcPlanning?.reason === 'safety_result' &&
    board.npcPlanning.checkpoint !== priorBoard.npcPlanning?.checkpoint &&
    getLohDecisionStage(board) === 'locked'
  if (type === 'game/advance' || publicSave || completedSafety) {
    const state = stateAfterResult
    const context = {
      ...allianceManagementContext(state),
      officialPlanUpdate: publicSave
        ? ('public_save' as const)
        : completedSafety
          ? ('safety_result' as const)
          : undefined,
    }
    // The in-memory domain has already passed hydration normalization. A draft
    // keeps untouched Reality branches shared while these time-based systems
    // update requests and alliance autonomy, avoiding a full structured clone
    // and a second full normalization on every game advance.
    const domainDraft = createDraft(state.social.reality)
    const requestsChanged = type === 'game/advance' && advanceAllianceRequests(domainDraft, context)
    const autonomyChanged = evaluateAllianceAutonomy(domainDraft, context)
    if (requestsChanged || autonomyChanged) {
      api.dispatch(
        commitRealityDomainUpdate({
          domain: finishDraft(domainDraft),
          projectAllRelationships: true,
        })
      )
    } else {
      finishDraft(domainDraft)
    }
  }
  if (type === 'game/advance') {
    // Re-read after each submission: consent, capacity and money can all change.
    let proposals = 0
    for (const actorId of allianceManagementContext(api.getState() as RootState).activeActorIds) {
      const proposal = planAiAllianceProposal(api.getState() as RootState, actorId)
      if (!proposal) continue
      api.dispatch(executeAllianceManagementCommand(proposal) as never)
      if (++proposals >= 2) break
    }
  }
  if (
    [
      'social/replaceRealityDomain',
      'social/commitRealityOutcome',
      'social/commitRealityDomainUpdate',
      'social/renameRealityAllianceRecord',
      'social/reconcileRealityBattleBackReturn',
      'social/recordRealityCeremony',
    ].includes(type ?? '')
  ) {
    const state = api.getState() as RootState
    api.dispatch({ type: 'game/syncStrategicRelationships', payload: state.social.relationships })
    api.dispatch({
      type: 'game/syncStrategicAlliances',
      payload: Object.values(state.social.reality.alliances)
        .filter(isCurrentAlliance)
        .map((entry) => ({
          id: entry.id,
          memberIds: [...entry.memberIds],
          leaderIds: [...entry.leaderIds],
          status: entry.status,
          cohesion: entry.cohesion,
          fractureRisk: entry.fractureRisk,
          currentTargetIds: [...entry.currentTargetIds],
          fallbackTargetIds: [...entry.fallbackTargetIds],
          memberCommitment: { ...entry.memberCommitment },
          memberPerceivedStatus: { ...entry.memberPerceivedStatus },
          memberPlanBeliefs: { ...entry.memberPlanBeliefs },
          infiltratorIds: [...entry.infiltratorIds],
        })),
    })
    const oldEventIds = new Set(beforeState.social.reality.events.map((entry) => entry.id))
    const newEvents = state.social.reality.events.filter((entry) => !oldEventIds.has(entry.id))
    if (type === 'social/recordRealityCeremony') {
      const human = state.game.players.find((player) => player.isUser)
      const playerName = (id: string) =>
        state.game.players.find((player) => player.id === id)?.name ?? id
      for (const event of newEvents) {
        const ended = event.allianceSnapshot?.endReason === REPEATED_NOMINATION_BETRAYAL
        if (
          !human ||
          !event.participantIds.includes(human.id) ||
          (!ended && !event.tags.includes(VOLUNTARY_ALLIED_NOMINATION))
        )
          continue
        const summary = allianceEventText(state.social.reality, event, human.id, playerName)
        api.dispatch({
          type: 'game/addTvEvent',
          payload: {
            text: summary,
            type: 'social',
            source: 'system',
            channels: ['mainLog'],
            meta: { week: event.day, phase: event.phase, dramaEvent: true },
          },
        })
      }
    }
    const membershipEvent = newEvents.some((entry) =>
      [
        'ALLIANCE_FORMED',
        'ALLIANCE_MEMBER_RECRUITED',
        'ALLIANCE_MEMBER_LEFT',
        'ALLIANCE_MEMBER_EXPELLED',
        'ALLIANCE_ENDED',
      ].includes(entry.type)
    )
    if (membershipEvent) {
      for (const human of state.game.players.filter((player) => player.isUser)) {
        const gained: string[] = []
        const lost: string[] = []
        for (const player of state.game.players) {
          if (player.id === human.id) continue
          const before = hasCanonicalLiveAlliance(beforeState.social.reality, human.id, player.id)
          const after = hasCanonicalLiveAlliance(state.social.reality, human.id, player.id)
          if (!before && after) gained.push(player.id)
          if (before && !after) lost.push(player.id)
        }
        for (const [actionId, targetIds] of [
          ['proposeAlliance', gained],
          ['alliance_membership_ended', lost],
        ] as const) {
          if (!targetIds.length) continue
          api.dispatch(
            recordSocialAction({
              entry: {
                actionId,
                actorId: human.id,
                targetId: targetIds[0],
                targetIds: [...targetIds],
                cost: 0,
                delta: 0,
                outcome: 'success',
                label:
                  actionId === 'alliance_membership_ended'
                    ? 'Alliance membership ended'
                    : undefined,
                newEnergy: state.social.energyBank[human.id] ?? 0,
                timestamp: Date.now(),
                week: state.game.week,
                phase: state.game.phase,
                source: 'system',
                narrative:
                  actionId === 'proposeAlliance'
                    ? 'An agreed alliance commitment is now active.'
                    : 'Your shared alliance membership ended. See its history for who left or ended it.',
              },
            })
          )
        }
      }
    }

    const previousRequests = beforeState.social.reality.allianceManagement?.requests ?? {}
    for (const request of Object.values(state.social.reality.allianceManagement?.requests ?? {})) {
      const previous = previousRequests[request.id]
      if (
        request.kind !== 'ADMIT' ||
        !previous ||
        previous.status === request.status ||
        !['CONSENT', 'ACCEPTED', 'DECLINED', 'EXPIRED', 'INVALIDATED', 'WITHDRAWN'].includes(
          request.status
        )
      )
        continue

      for (const human of state.game.players.filter((player) => player.isUser)) {
        if (!canSeeAllianceRequest(request, human.id)) continue
        const candidateId = request.candidateId ?? request.proposerId
        api.dispatch(
          recordSocialAction({
            entry: {
              actionId: 'alliance_admit_result',
              actorId: human.id,
              targetId: candidateId,
              targetIds: [candidateId],
              cost: 0,
              delta: 0,
              outcome:
                request.status === 'ACCEPTED' || request.status === 'CONSENT'
                  ? 'success'
                  : 'failure',
              label: request.status === 'CONSENT' ? 'Group approved' : 'Decision recorded',
              newEnergy: state.social.energyBank[human.id] ?? 0,
              timestamp: Date.now(),
              week: state.game.week,
              phase: state.game.phase,
              source: 'system',
              narrative: allianceRequestUpdateNarrative(request, state, human.id),
            },
          })
        )
      }
    }
  }
  return result
}

import type { AppDispatch, RootState } from '../../store/store'
import {
  getEligibleNominationTargets,
  getNominationTargetScore,
  getLohDialogueCandidateIds,
  setLohSocialPlan,
} from '../../store/gameSlice'
import { seededUnit } from '../../social/socialStrategyShared'
import { isProtectedSocialAlly } from '../../social/allianceTargetContinuity'
import { adoptLiveConversationNominationTarget } from './conversationState'
import { getLohDecisionKey, getLohDecisionStage } from '../../social/lohReplacementWindow'
import { isCanonicalPlanningDay } from '../../ai/lohNominationPlan'

/** A successful pitch earns consideration; the LOH still weighs their own interests. */
export function reconsiderLiveNominationTarget(input: {
  lohId: string
  subjectId: string
  requesterId: string
  /** The normal Reality action already resolved this pitch as accepted. */
  acceptedPitch?: boolean
}) {
  return (dispatch: AppDispatch, getState: () => RootState) => {
    const state = getState()
    const { game, social } = state
    const plan = game.lohNominationPlan
    const candidate = getEligibleNominationTargets(game, input.lohId).find(
      (player) => player.id === input.subjectId
    )
    const unchanged = (reply: string) => ({ changed: false, accepted: false, reply })
    if (
      !game.liveSeason?.enabled ||
      !isCanonicalPlanningDay(game) ||
      game.lohId !== input.lohId ||
      !['loh_results', 'social_1', 'nominations'].includes(game.phase) ||
      !plan ||
      plan.status !== 'planned' ||
      plan.week !== game.week ||
      !candidate
    )
      return unchanged('That opening nomination decision is no longer available.')
    const name = candidate.name
    if (plan.targetId === candidate.id)
      return {
        changed: false,
        accepted: true,
        reply: `${name} is already my target. My current plan still stands.`,
      }
    const edge = social.reality.relationships[input.lohId]?.[input.requesterId]
    const trust =
      edge?.trust ?? social.relationships[input.lohId]?.[input.requesterId]?.affinity ?? 0
    const loyalty = edge?.loyalty ?? 0
    const oldTarget = game.players.find((player) => player.id === plan.targetId)
    const oldScore = oldTarget ? getNominationTargetScore(game, input.lohId, oldTarget) : 0
    const preference = Math.max(
      -0.25,
      Math.min(0.25, (getNominationTargetScore(game, input.lohId, candidate) - oldScore) / 120)
    )
    const allyResistance = isProtectedSocialAlly(
      social.reality,
      social.relationships,
      input.lohId,
      candidate.id
    )
      ? 0.55
      : 0
    const chance = Math.max(
      0.02,
      Math.min(0.92, 0.32 + trust / 180 + loyalty / 350 + preference - allyResistance)
    )
    if (
      !input.acceptedPitch &&
      seededUnit(
        game.seed,
        `live-pitch:${game.week}:${input.lohId}:${input.requesterId}:${candidate.id}:${plan.revision ?? 1}`
      ) >= chance
    )
      return unchanged(
        `I heard your case against ${name}, but I am keeping my current nomination plan.`
      )
    dispatch(
      adoptLiveConversationNominationTarget({
        lohId: input.lohId,
        subjectId: input.subjectId,
        requesterId: input.requesterId,
        seasonId: game.gameId,
        day: game.week,
        expectedRevision: plan.revision ?? 1,
      })
    )
    const revised = getState().game.lohNominationPlan
    if (revised?.targetId !== candidate.id || revised.revision === plan.revision)
      return unchanged('The nomination situation changed before I could revise the plan.')
    const updatedGame = getState().game
    const socialPlan = updatedGame.lohSocialPlan
    if (socialPlan) {
      const decisionKey = getLohDecisionKey(
        updatedGame,
        revised.targetId,
        getLohDialogueCandidateIds(updatedGame, input.lohId, getLohDecisionStage(updatedGame))
      )
      // This agreement explicitly tells the requester the revised slate. Keep
      // that disclosure for follow-up conversations without revealing it to others.
      dispatch(
        setLohSocialPlan({
          ...socialPlan,
          askCountsByPlayerId: {
            ...socialPlan.askCountsByPlayerId,
            [input.requesterId]: socialPlan.askCountsByPlayerId[input.requesterId] ?? 0,
          },
          disclosedTargetByPlayerId: {
            ...socialPlan.disclosedTargetByPlayerId,
            [input.requesterId]: revised.targetId,
          },
          disclosureOutcomeByPlayerId: {
            ...socialPlan.disclosureOutcomeByPlayerId,
            [input.requesterId]: 'truthful',
          },
          decisionKeyByPlayerId: {
            ...socialPlan.decisionKeyByPlayerId,
            [input.requesterId]: decisionKey,
          },
        })
      )
    }
    const names = revised.initialNomineeIds.map(
      (id) => game.players.find((player) => player.id === id)?.name ?? id
    )
    return {
      changed: true,
      accepted: true,
      reply: `You convinced me. I now plan to nominate ${names.join(' and ')}; ${name} is my target. Safety or new information can still change things.`,
    }
  }
}

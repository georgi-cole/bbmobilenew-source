import type { RootState } from '../../store/store'
import { getLohDialogueCandidateIds } from '../../store/gameSlice'
import { getLohDecisionKey, getLohDecisionStage } from '../../social/lohReplacementWindow'

type DecisionState = {
  game: RootState['game']
  social: Partial<Pick<RootState['social'], 'actionHistory'>>
}

export function isSafetyDecisionOpen(phase: string): boolean {
  return ['pos_results', 'pos_ceremony'].includes(phase)
}

export function lohDecisionKey(state: DecisionState, targetId: string): string {
  const stage = getLohDecisionStage(state.game)
  const plan = state.game.lohSocialPlan
  const currentTarget =
    stage === 'replacement' || stage === 'conditional_replacement'
      ? plan?.backupTargetId
      : plan?.currentTargetId
  return getLohDecisionKey(
    state.game,
    currentTarget ?? null,
    getLohDialogueCandidateIds(state.game, targetId, stage)
  )
}

export function inquiryDecisionKey(
  state: DecisionState,
  targetId: string,
  actionId: string | undefined
): string | undefined {
  if (actionId === 'ask_loh_target' && state.game.lohId === targetId)
    return JSON.stringify([actionId, state.game.week, targetId, lohDecisionKey(state, targetId)])
  if (actionId === 'ask_safety_plan' && state.game.posWinnerId === targetId) {
    const changedRequest = [...(state.social.actionHistory ?? [])]
      .reverse()
      .find(
        (entry) =>
          entry.week === state.game.week &&
          entry.targetId === targetId &&
          ['ask_use_safety', 'ask_hold_safety'].includes(entry.actionId) &&
          entry.outcome === 'success'
      )
    return JSON.stringify([
      actionId,
      state.game.week,
      targetId,
      [...state.game.nomineeIds].sort(),
      state.game.povSavedId ?? null,
      [...(state.game.povProtectedIds ?? [])].sort(),
      isSafetyDecisionOpen(state.game.phase) ? 'open' : 'closed',
      changedRequest?.id ?? null,
    ])
  }
  return undefined
}

/** Canonical LOH intent through the ordinary Safety ceremony; no UI or reducer imports. */
import { isLohAmbushPlan, type LohNominationPlan } from './lohNominationPlan'
import type { LohSafetyAdvice } from './safetyDecision'

export interface LohSocialPlan {
  week: number
  lohId: string
  currentTargetId: string | null
  backupTargetId: string | null
  askCountsByPlayerId: Record<string, number>
  disclosedTargetByPlayerId?: Record<string, string>
  decisionKeyByPlayerId?: Record<string, string>
  disclosureOutcomeByPlayerId?: Record<string, 'truthful' | 'partial' | 'vague' | 'false'>
}

export function canonicalSocialPlanFromRead(
  input: {
    week: number
    nomineeIds: readonly string[]
    replacementNomineeIds?: readonly string[]
    lohSocialPlan?: LohSocialPlan | null
  },
  plan: LohNominationPlan
): LohSocialPlan {
  const disclosureOutcomeByPlayerId = input.lohSocialPlan?.disclosureOutcomeByPlayerId ?? {}
  const decisionKeyByPlayerId = input.lohSocialPlan?.decisionKeyByPlayerId
  if (plan.strategy !== 'backdoor') {
    return {
      week: input.week,
      lohId: plan.lohId,
      currentTargetId: plan.targetId,
      backupTargetId:
        plan.replacementTargetOverrideId ?? plan.replacementTargetId ?? plan.backupTargetId,
      askCountsByPlayerId: input.lohSocialPlan?.askCountsByPlayerId ?? {},
      disclosedTargetByPlayerId: input.lohSocialPlan?.disclosedTargetByPlayerId ?? {},
      disclosureOutcomeByPlayerId,
      decisionKeyByPlayerId,
    }
  }

  if (plan.status === 'executed') {
    return {
      week: input.week,
      lohId: plan.lohId,
      currentTargetId: plan.targetId,
      backupTargetId: plan.backupTargetId,
      askCountsByPlayerId: input.lohSocialPlan?.askCountsByPlayerId ?? {},
      disclosedTargetByPlayerId: input.lohSocialPlan?.disclosedTargetByPlayerId ?? {},
      disclosureOutcomeByPlayerId,
      decisionKeyByPlayerId,
    }
  }

  if (plan.status === 'compromised' || plan.status === 'failed') {
    const liveReplacementId = [...(input.replacementNomineeIds ?? [])]
      .reverse()
      .find((id) => input.nomineeIds.includes(id))
    const fallbackTargetId =
      liveReplacementId ??
      (plan.backupTargetId && input.nomineeIds.includes(plan.backupTargetId)
        ? plan.backupTargetId
        : null) ??
      input.nomineeIds.find((id) => !plan.pawnIds.includes(id)) ??
      input.nomineeIds[0] ??
      null
    return {
      week: input.week,
      lohId: plan.lohId,
      currentTargetId: fallbackTargetId,
      backupTargetId: null,
      askCountsByPlayerId: input.lohSocialPlan?.askCountsByPlayerId ?? {},
      disclosedTargetByPlayerId: input.lohSocialPlan?.disclosedTargetByPlayerId ?? {},
      disclosureOutcomeByPlayerId,
      decisionKeyByPlayerId,
    }
  }

  return {
    week: input.week,
    lohId: plan.lohId,
    currentTargetId: plan.pawnIds[0] ?? null,
    backupTargetId: plan.targetId,
    askCountsByPlayerId: input.lohSocialPlan?.askCountsByPlayerId ?? {},
    disclosedTargetByPlayerId: input.lohSocialPlan?.disclosedTargetByPlayerId ?? {},
    disclosureOutcomeByPlayerId,
    decisionKeyByPlayerId,
  }
}

export interface LohSafetyPitchRead {
  previousPhase: string
  phase: string
  week: number
  lohId: string | null
  holderId: string | null
  players: readonly { id: string; isUser?: boolean; status: string }[]
  nomineeIds: readonly string[]
  plan?: LohNominationPlan | null
  specialVetoActive: boolean
  currentAdvice?: LohSafetyAdvice | null
  targetEligible: boolean
}

/** Returns new advice only; presentation and timestamps remain the caller's responsibility. */
export function getLohSafetyPitchFromRead(input: LohSafetyPitchRead): LohSafetyAdvice | null {
  const plan = input.plan
  if (
    input.previousPhase === input.phase ||
    input.phase !== 'pos_results' ||
    !isLohAmbushPlan(plan) ||
    plan.week !== input.week ||
    plan.lohId !== input.lohId ||
    plan.status !== 'initial_block_set' ||
    input.specialVetoActive
  )
    return null
  const loh = input.players.find((player) => player.id === plan.lohId)
  const holder = input.players.find((player) => player.id === input.holderId)
  if (!loh || loh.isUser || !holder || holder.status === 'evicted' || holder.status === 'jury')
    return null
  if (input.nomineeIds.includes(holder.id) || !input.targetEligible) return null
  if (
    input.currentAdvice?.week === input.week &&
    input.currentAdvice.lohId === loh.id &&
    input.currentAdvice.holderId === holder.id &&
    input.currentAdvice.source === 'ai_ambush_pitch'
  )
    return null
  return {
    week: input.week,
    lohId: loh.id,
    holderId: holder.id,
    advice: 'use',
    source: 'ai_ambush_pitch',
  }
}

export interface LohSafetyReplacementRead {
  week: number
  lohId: string | null
  phase: string
  plan?: LohNominationPlan | null
  missionBackupOverride: boolean
  specialVetoActive: boolean
  savedId: string | null
  holderId: string | null
  nomineeIds: readonly string[]
  previousNomineeIds: readonly string[]
  replacementIds: readonly string[]
  previousReplacementIds: readonly string[]
  protectedIds: readonly string[]
}

export interface LohSafetyReplacementAdapters {
  isEligible: (candidateId: string, blockWithoutBase: readonly string[]) => boolean
  isStoreProtected: (candidateId: string) => boolean
}

/** Resolve the final target before a server emits ceremony effects; browser mutations stay outside. */
export function resolveLohSafetyReplacementFromRead(
  input: LohSafetyReplacementRead,
  adapters: LohSafetyReplacementAdapters
): { baseReplacementId: string; replacementId: string; plan: LohNominationPlan } | null {
  const plan = input.plan
  if (
    input.missionBackupOverride ||
    !isLohAmbushPlan(plan) ||
    plan.week !== input.week ||
    plan.lohId !== input.lohId ||
    plan.status === 'executed' ||
    plan.status === 'failed' ||
    plan.status === 'compromised' ||
    input.specialVetoActive ||
    input.phase !== 'pos_ceremony_results' ||
    !input.savedId
  )
    return null
  const trackedAdded = input.replacementIds.filter(
    (id) => !input.previousReplacementIds.includes(id)
  )
  const blockAdded = input.nomineeIds.filter((id) => !input.previousNomineeIds.includes(id))
  const added = trackedAdded.length > 0 ? trackedAdded : blockAdded
  if (added.length !== 1) return null
  const baseReplacementId = added[0]
  const blockWithoutBase = input.nomineeIds.filter((id) => id !== baseReplacementId)
  const targetEligible = adapters.isEligible(plan.targetId, blockWithoutBase)
  const backupEligible =
    plan.backupTargetId != null && adapters.isEligible(plan.backupTargetId, blockWithoutBase)
  const replacementId = targetEligible
    ? plan.targetId
    : backupEligible && plan.backupTargetId
      ? plan.backupTargetId
      : baseReplacementId
  const nextPlan: LohNominationPlan =
    replacementId === plan.targetId
      ? { ...plan, status: 'executed', revealPending: true }
      : input.holderId === plan.targetId ||
          input.protectedIds.includes(plan.targetId) ||
          adapters.isStoreProtected(plan.targetId)
        ? { ...plan, status: 'compromised', revealPending: false }
        : { ...plan, status: 'failed', revealPending: false }
  return { baseReplacementId, replacementId, plan: nextPlan }
}

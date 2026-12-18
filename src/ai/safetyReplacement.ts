/** Shared replacement arithmetic and legality; adapters retain expansion-specific restrictions. */
import { seededPick } from '../store/rng'
import type { StrategicAllianceDecisionRead } from './competition/allianceMinigameStrategy'
import type { LohNominationPlan } from './lohNominationPlan'
import type { NominationDecisionFactor } from './nominationScoring'
import type { SafetyDecisionBreakdown } from './safetyDecision'

export interface SafetyReplacementRead {
  nomination: SafetyDecisionBreakdown
  relationshipTags: readonly string[]
  allianceRead: StrategicAllianceDecisionRead
  isLohDecision: boolean
  nominationPlan?: LohNominationPlan | null
  canonicalSocialBackupId?: string | null
  candidateId: string
  randomDraw?: number
}

export function getStrategicReplacementNomineeBreakdownFromRead(
  input: SafetyReplacementRead
): SafetyDecisionBreakdown {
  const nomination = input.nomination
  const tags = new Set(input.relationshipTags)
  const allianceRead = input.allianceRead
  const isLohDecision = input.isLohDecision
  const nominationPlan = isLohDecision ? input.nominationPlan : null
  const canonicalReplacementTargetId =
    nominationPlan?.replacementTargetOverrideId ??
    nominationPlan?.replacementTargetId ??
    (isLohDecision ? input.canonicalSocialBackupId : null)
  const canonicalBackupPressure = canonicalReplacementTargetId === input.candidateId ? 78 : 0
  const hiddenAmbushPressure =
    nominationPlan?.strategy === 'backdoor' &&
    nominationPlan.status !== 'executed' &&
    nominationPlan.status !== 'failed' &&
    nominationPlan.status !== 'compromised' &&
    nominationPlan.targetId === input.candidateId
      ? 105
      : 0
  const explicitProtectionPenalty = tags.has('safety_promise')
    ? -48
    : tags.has('protection') || tags.has('shield')
      ? -26
      : 0
  const ambushIntentPressure = allianceRead.betrayalPressure * 88
  const competingAlliancePressure =
    allianceRead.currentTargetPressure * 28 + allianceRead.fallbackTargetPressure * 12
  const boundedVariation = Math.max(0, Math.min(1, input.randomDraw ?? 0)) * 6
  const factors: Record<string, NominationDecisionFactor> = {
    ...nomination.factors,
    canonicalBackupPressure,
    hiddenAmbushPressure,
    explicitProtectionPenalty,
    competingAlliancePressure,
    ambushIntentPressure,
    boundedVariation,
  }
  const total =
    nomination.total +
    canonicalBackupPressure +
    hiddenAmbushPressure +
    explicitProtectionPenalty +
    competingAlliancePressure +
    ambushIntentPressure +
    boundedVariation
  factors.total = total
  return { total, factors }
}

/** Retains roster order, one variation draw per candidate, then the original tie draw. */
export function pickStrategicReplacementNomineeFromRead<P extends { id: string }>(
  candidates: readonly P[],
  rng: () => number,
  breakdown: (candidate: P, randomDraw: number) => SafetyDecisionBreakdown
): {
  chosen: P | null
  scored: Array<{ player: P; total: number; factors: SafetyDecisionBreakdown['factors'] }>
  tiedBestCount: number
} {
  if (candidates.length === 0) return { chosen: null, scored: [], tiedBestCount: 0 }
  const scored = candidates.map((candidate) => {
    const randomDraw = rng()
    return { player: candidate, ...breakdown(candidate, randomDraw) }
  })
  const bestScore = Math.max(...scored.map((entry) => entry.total))
  const tied = scored.filter((entry) => entry.total === bestScore)
  const chosen = seededPick(rng, tied)?.player ?? null
  return { chosen, scored, tiedBestCount: tied.length }
}

export function isSafetyReplacementRoleEligibleFromRead(input: {
  candidateIds: readonly string[]
  lohIds: readonly string[]
  holderIds: readonly string[]
  nomineeIds: readonly string[]
  allowLoh?: boolean
}): boolean {
  return (
    (input.allowLoh === true || input.candidateIds.every((id) => !input.lohIds.includes(id))) &&
    input.candidateIds.every((id) => !input.holderIds.includes(id)) &&
    input.candidateIds.every((id) => !input.nomineeIds.includes(id))
  )
}

export function hasSafetyReplacementProtectionFromRead(
  candidateIds: readonly string[],
  protectedIds: readonly string[]
): boolean {
  return candidateIds.some((id) => protectedIds.includes(id))
}

/** Only ordinary Classic: the caller must reject unsupported twists/protection rules. */
export function selectOrdinarySafetyReplacementCandidates<
  P extends { id: string; status: string },
>(input: {
  players: readonly P[]
  lohId: string | null
  holderId: string | null
  nomineeIds: readonly string[]
  savedId?: string | null
  protectedIds?: readonly string[]
}): P[] {
  const protectedIds = [...(input.protectedIds ?? []), ...(input.savedId ? [input.savedId] : [])]
  return input.players.filter(
    (player) =>
      player.status !== 'evicted' &&
      player.status !== 'jury' &&
      isSafetyReplacementRoleEligibleFromRead({
        candidateIds: [player.id],
        lohIds: input.lohId ? [input.lohId] : [],
        holderIds: input.holderId ? [input.holderId] : [],
        nomineeIds: input.nomineeIds,
      }) &&
      !hasSafetyReplacementProtectionFromRead([player.id], protectedIds)
  )
}

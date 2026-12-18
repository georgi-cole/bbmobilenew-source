/** Shared decisive elimination choices; adapters retain canonical actor-visible reads. */
import { mulberry32 } from '../store/rng'
import { hashGameDecisionString as hashString } from './safetyDecision'
import { getCurrentLohEliminationPriorityIds } from '../social/lohEliminationPriority'
import type { StrategicAllianceDecisionRead } from './competition/allianceMinigameStrategy'
import type { LohNominationPlan } from './lohNominationPlan'
import type { LohSocialPlan } from './lohSafetyIntent'
import type { NominationDecisionFactor } from './nominationScoring'

export interface StrategicEliminationPlayer {
  id: string
  name: string
  isUser?: boolean
  stats?: { lohWins?: number; posWins?: number }
}

/** A narrow decision snapshot, not an arbitrary imported browser save. */
export interface StrategicEliminationState<
  P extends StrategicEliminationPlayer = StrategicEliminationPlayer,
> {
  week: number
  players: readonly P[]
  lohId: string | null
  lohNominationPlan?: LohNominationPlan | null
  lohSocialPlan?: Pick<
    LohSocialPlan,
    | 'week'
    | 'lohId'
    | 'currentTargetId'
    | 'disclosureOutcomeByPlayerId'
    | 'disclosedTargetByPlayerId'
  > | null
  doubleEviction?: { weekActive?: boolean } | null
  dramaSocialMode?: boolean
  currentWeekNominationRecord?: { nomineeIds: readonly string[] } | null
  nomineeIds: readonly string[]
  povSavedId?: string | null
  strategicAlliances?: readonly {
    status: string
    memberIds: readonly string[]
    currentTargetIds: readonly string[]
  }[]
}

export interface StrategicEliminationAdapters<
  P extends StrategicEliminationPlayer = StrategicEliminationPlayer,
> {
  nomination: (
    actorId: string,
    candidate: P
  ) => {
    total: number
    factors: Record<string, NominationDecisionFactor>
  }
  relationshipTags: (actorId: string, targetId: string) => readonly string[]
  allianceRead: (actorId: string, targetId: string) => StrategicAllianceDecisionRead
}

const ELIMINATION_CLOSE_SCORE_MARGIN = 4

export interface StrategicEliminationCandidate {
  id: string
  label: string
  total: number
  factors: Record<string, NominationDecisionFactor>
}

export interface StrategicEliminationChoice {
  selectedIds: string[]
  rankedCandidates: StrategicEliminationCandidate[]
  publicRationale: string | null
}

/**
 * Resolve a decisive elimination choice from the same actor-specific read for
 * ordinary vote ties, double-elimination ties, and the Final Four sole vote.
 * The score uses current relationships, alliance plans, promises, competition
 * threat, and the LOH's persisted plan. Seeded variation only orders candidates
 * whose scores are within a narrow margin.
 */
export function chooseStrategicEliminationCandidatesFromRead<P extends StrategicEliminationPlayer>(
  state: StrategicEliminationState<P>,
  decisionMakerId: string,
  candidateIds: string[],
  selectionCount: number,
  decisionType: 'ordinary_tie' | 'double_tie' | 'final_four',
  gameSeed: number,
  adapters: StrategicEliminationAdapters<P>
): StrategicEliminationChoice {
  const candidates = candidateIds
    .map((id) => state.players.find((player) => player.id === id))
    .filter((player): player is P => Boolean(player))
  const plan =
    state.lohNominationPlan?.week === state.week &&
    state.lohNominationPlan.lohId === decisionMakerId &&
    (state.lohNominationPlan.isDoubleElimination === true) ===
      (state.doubleEviction?.weekActive === true) &&
    !['failed', 'compromised'].includes(state.lohNominationPlan.status)
      ? state.lohNominationPlan
      : null
  const priorities = getCurrentLohEliminationPriorityIds(state, decisionMakerId, candidateIds)
  const scored = candidates.map((candidate) => {
    const nomination = adapters.nomination(decisionMakerId, candidate)
    const allianceRead = adapters.allianceRead(decisionMakerId, candidate.id)
    const tags = new Set(adapters.relationshipTags(decisionMakerId, candidate.id))
    const factors: Record<string, NominationDecisionFactor> = { ...nomination.factors }
    let total = nomination.total

    // Keep a live alliance plan in the model in both classic and Reality saves.
    // Reality mode already includes this pressure in getNominationTargetBreakdown.
    const alliancePlanContribution = state.dramaSocialMode
      ? 0
      : allianceRead.currentTargetPressure * 52 + allianceRead.fallbackTargetPressure * 23
    total += alliancePlanContribution
    factors.alliancePlanContribution = alliancePlanContribution
    factors.sharedAllianceProtection = allianceRead.sharedProtection

    // A current, explicit protection promise weighs heavily, but remains
    // defeasible when stronger threats or betrayal evidence point the other way.
    const taggedPromiseProtection = tags.has('safety_promise') ? -92 : 0
    // The nomination read already includes the wall bargain's honor/betrayal
    // decision. Add only protection not already covered by that bargain.
    const wallDealProtection = Math.min(
      0,
      Number(nomination.factors.holdTheWallDealContribution ?? 0)
    )
    const promiseProtection =
      Math.min(taggedPromiseProtection, wallDealProtection) - wallDealProtection
    total += promiseProtection
    factors.promiseProtection = promiseProtection

    // Preserve the LOH's stated priorities as meaningful evidence, not a forced
    // outcome. A promise, alliance decision, or current threat can still outweigh it.
    let currentPlanContribution = 0
    const priorityIndex = priorities.indexOf(candidate.id)
    if (priorityIndex >= 0) currentPlanContribution = priorityIndex === 0 ? 48 : 34
    if (plan) {
      if (plan.preferredSurvivorId === candidate.id) currentPlanContribution -= 58
      const replacementTargetId =
        plan.replacementTargetOverrideId ?? plan.replacementTargetId ?? plan.backupTargetId
      if (replacementTargetId === candidate.id) currentPlanContribution += 22
    }
    total += currentPlanContribution
    factors.currentPlanContribution = currentPlanContribution
    factors.total = total

    return { id: candidate.id, label: candidate.name, total, factors }
  })

  const scoreOrdered = [...scored].sort(
    (left, right) => right.total - left.total || left.id.localeCompare(right.id)
  )
  const rankedCandidates: StrategicEliminationCandidate[] = []
  for (let index = 0; index < scoreOrdered.length; ) {
    const topScore = scoreOrdered[index].total
    let clusterEnd = index + 1
    while (
      clusterEnd < scoreOrdered.length &&
      topScore - scoreOrdered[clusterEnd].total <= ELIMINATION_CLOSE_SCORE_MARGIN
    ) {
      clusterEnd += 1
    }
    const closeCandidates = scoreOrdered.slice(index, clusterEnd).sort((left, right) => {
      // A marginal score change cannot silently overturn the LOH's current
      // intent. Stronger protection or threat still wins outside this cluster.
      const priorityFor = (candidateId: string) => {
        const priority = priorities.indexOf(candidateId)
        return priority < 0 ? priorities.length : priority
      }
      const priorityDifference = priorityFor(left.id) - priorityFor(right.id)
      if (priorityDifference !== 0) return priorityDifference
      const rankFor = (candidateId: string) =>
        mulberry32(
          (gameSeed ^
            hashString(`${state.week}:${decisionType}:${decisionMakerId}:${candidateId}`)) >>>
            0
        )()
      return rankFor(right.id) - rankFor(left.id) || left.id.localeCompare(right.id)
    })
    rankedCandidates.push(...closeCandidates)
    index = clusterEnd
  }

  const selectedIds = rankedCandidates
    .slice(0, Math.max(0, Math.min(selectionCount, rankedCandidates.length)))
    .map((candidate) => candidate.id)
  const humanId = state.players.find((player) => player.isUser)?.id
  const disclosedTargetId =
    humanId &&
    state.lohSocialPlan?.week === state.week &&
    state.lohSocialPlan.lohId === decisionMakerId &&
    state.lohSocialPlan.disclosureOutcomeByPlayerId?.[humanId] !== 'false'
      ? state.lohSocialPlan.disclosedTargetByPlayerId?.[humanId]
      : undefined
  const publicRationale =
    disclosedTargetId && !selectedIds.includes(disclosedTargetId) && selectedIds.length > 0
      ? buildKnownPlanDepartureRationale(
          state,
          decisionMakerId,
          disclosedTargetId,
          selectedIds[0],
          scored
        )
      : null

  return { selectedIds, rankedCandidates, publicRationale }
}

function buildKnownPlanDepartureRationale(
  state: StrategicEliminationState,
  decisionMakerId: string,
  disclosedTargetId: string,
  selectedId: string,
  candidates: StrategicEliminationCandidate[]
): string | null {
  const previousTarget = state.players.find((player) => player.id === disclosedTargetId)
  const selected = state.players.find((player) => player.id === selectedId)
  const actor = state.players.find((player) => player.id === decisionMakerId)
  const selectedScore = candidates.find((candidate) => candidate.id === selectedId)
  const previousScore = candidates.find((candidate) => candidate.id === disclosedTargetId)
  if (!previousTarget || !selected || !actor || !selectedScore) return null

  const selectedPublicWins = (selected.stats?.lohWins ?? 0) + (selected.stats?.posWins ?? 0)
  const previousPublicWins =
    (previousTarget.stats?.lohWins ?? 0) + (previousTarget.stats?.posWins ?? 0)
  const threatLead =
    Number(selectedScore.factors.threatContribution ?? 0) -
    Number(previousScore?.factors.threatContribution ?? 0)
  if (selectedPublicWins > previousPublicWins && threatLead >= 4) {
    return `${actor.name} changed the earlier call from ${previousTarget.name} to ${selected.name}; ${selected.name}'s stronger competition record weighed in.`
  }

  const originalNomineeIds = new Set(state.currentWeekNominationRecord?.nomineeIds ?? [])
  if (
    state.nomineeIds.includes(selectedId) &&
    !originalNomineeIds.has(selectedId) &&
    state.povSavedId != null
  ) {
    return `${actor.name} changed the earlier call from ${previousTarget.name} to ${selected.name} after Safety changed the block.`
  }

  const humanId = state.players.find((player) => player.isUser)?.id
  const sharedAlliancePlan = (state.strategicAlliances ?? []).some(
    (alliance) =>
      alliance.status !== 'DISSOLVED' &&
      alliance.memberIds.includes(decisionMakerId) &&
      Boolean(humanId && alliance.memberIds.includes(humanId)) &&
      alliance.currentTargetIds.includes(selectedId)
  )
  if (sharedAlliancePlan) {
    return `${actor.name} changed the earlier call from ${previousTarget.name} to ${selected.name} as the shared alliance plan shifted.`
  }

  const scoreGap = Math.abs(selectedScore.total - (previousScore?.total ?? selectedScore.total))
  if (scoreGap <= ELIMINATION_CLOSE_SCORE_MARGIN) {
    return `${actor.name} changed the earlier call from ${previousTarget.name} to ${selected.name}; the tied choices were closely matched.`
  }
  return `${actor.name} changed the earlier call from ${previousTarget.name} to ${selected.name} after reassessing the live nominees.`
}

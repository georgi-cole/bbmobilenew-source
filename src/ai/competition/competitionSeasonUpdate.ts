import { clampCompetitionSeasonState, getCompetitionSeasonState } from './competitionPerception'
import type { CompetitionSeasonState } from './types'

const SEASON_DECAY = {
  form: 0.5,
  confidence: 0.5,
  fatigueRecovery: 0.5,
  fatigueGain: 0.75,
} as const

const SEASON_OUTCOME_BONUSES = {
  winForm: 1,
  winConfidence: 0.5,
  topForm: 0.25,
  topConfidence: 0.25,
  bottomForm: 0.5,
  bottomConfidence: 0.25,
} as const

const SEASON_BAND_RATIO = 0.3

export interface CompetitionSeasonUpdateInput {
  playerIds: string[]
  participants: string[]
  /** Optional scores for placement bonuses; omit when only the winner is known. */
  scores?: Record<string, number>
  winnerId?: string
  /** When false, only winner boosts + fatigue are applied (no placement bonuses). */
  includePlacementBonuses?: boolean
}

function driftTowardZero(value: number, step: number): number {
  if (value > 0) return Math.max(0, value - step)
  if (value < 0) return Math.min(0, value + step)
  return 0
}

export function updateCompetitionSeasonStateByPlayerId(
  seasonStateByPlayerId: Record<string, CompetitionSeasonState> | undefined,
  update: CompetitionSeasonUpdateInput
): Record<string, CompetitionSeasonState> {
  const { playerIds, participants, scores, winnerId, includePlacementBonuses = true } = update
  const participantSet = new Set(participants)
  // When placement bonuses are disabled we ignore scores for placement entirely.
  const scoresOrDefault = scores ?? {}
  const ranked = includePlacementBonuses
    ? participants
        .map((id) => ({ id, score: scoresOrDefault[id] ?? 0 }))
        .sort((a, b) => b.score - a.score)
    : []
  // Without placement bonuses we rely on an explicit winnerId for winner boosts.
  const resolvedWinnerId = includePlacementBonuses ? (winnerId ?? ranked[0]?.id) : winnerId
  // Guard against empty-string or non-participant IDs if a caller passes malformed data.
  const hasWinner =
    typeof resolvedWinnerId === 'string' &&
    resolvedWinnerId.length > 0 &&
    participantSet.has(resolvedWinnerId)
  const bandSize =
    includePlacementBonuses && ranked.length > 0
      ? Math.max(1, Math.ceil(ranked.length * SEASON_BAND_RATIO))
      : 0
  const rankById = includePlacementBonuses
    ? new Map(ranked.map((entry, index) => [entry.id, index]))
    : new Map()

  const next: Record<string, CompetitionSeasonState> = {}
  for (const playerId of playerIds) {
    const current = getCompetitionSeasonState(seasonStateByPlayerId, playerId)
    let form = driftTowardZero(current.form, SEASON_DECAY.form)
    let confidence = driftTowardZero(current.confidence, SEASON_DECAY.confidence)
    let fatigue = current.fatigue
    let observedStrength = current.observedStrength ?? 50
    let recentBottomStreak = current.recentBottomStreak ?? 0
    let sandbagSuspicion = current.sandbagSuspicion ?? 0
    let performanceSamples = current.performanceSamples ?? 0
    let peakRelativePerformance = current.peakRelativePerformance ?? 50

    if (participantSet.has(playerId)) {
      fatigue += SEASON_DECAY.fatigueGain
      if (hasWinner && playerId === resolvedWinnerId) {
        form += SEASON_OUTCOME_BONUSES.winForm
        confidence += SEASON_OUTCOME_BONUSES.winConfidence
      } else if (includePlacementBonuses) {
        const rankIndex = rankById.get(playerId)
        if (rankIndex !== undefined && bandSize > 0) {
          if (rankIndex < bandSize) {
            form += SEASON_OUTCOME_BONUSES.topForm
            confidence += SEASON_OUTCOME_BONUSES.topConfidence
          } else if (rankIndex >= ranked.length - bandSize) {
            form -= SEASON_OUTCOME_BONUSES.bottomForm
            confidence -= SEASON_OUTCOME_BONUSES.bottomConfidence
          }
        }
      }

      if (includePlacementBonuses) {
        const rankIndex = rankById.get(playerId)
        if (rankIndex !== undefined && ranked.length > 0) {
          let relativePerformance = 100
          if (ranked.length > 1) {
            const placementsBelow = ranked.length - 1 - rankIndex
            relativePerformance = (placementsBelow / (ranked.length - 1)) * 100
          }
          const wasBottomStreak = recentBottomStreak
          const isBottomBand = relativePerformance <= 25
          recentBottomStreak = isBottomBand ? recentBottomStreak + 1 : 0
          performanceSamples = Math.min(20, performanceSamples + 1)
          observedStrength = observedStrength * 0.68 + relativePerformance * 0.32

          // Suspicion fades when the pattern stops looking odd, but repeated
          // bottom finishes and sudden danger-time rebounds are observable tells.
          sandbagSuspicion = Math.max(0, sandbagSuspicion - 4)
          if (isBottomBand && recentBottomStreak >= 3) {
            const mismatch = Math.max(0, peakRelativePerformance - relativePerformance - 30)
            sandbagSuspicion += 5 + mismatch * 0.2 + (recentBottomStreak - 3) * 3
          }
          if (relativePerformance >= 70 && wasBottomStreak >= 2) {
            sandbagSuspicion += 18 + Math.min(16, wasBottomStreak * 4)
          }
          peakRelativePerformance = Math.max(peakRelativePerformance, relativePerformance)
        }
      }
    } else {
      fatigue -= SEASON_DECAY.fatigueRecovery
    }

    next[playerId] = clampCompetitionSeasonState({
      form,
      confidence,
      fatigue,
      observedStrength,
      recentBottomStreak,
      sandbagSuspicion,
      performanceSamples,
      peakRelativePerformance,
    })
  }

  return next
}

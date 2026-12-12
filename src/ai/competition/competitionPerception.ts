import type { CompetitionSeasonState, CompetitionSkillProfile } from './types'

export const DEFAULT_SEASON_STATE: CompetitionSeasonState = {
  form: 0,
  confidence: 0,
  fatigue: 0,
  observedStrength: 50,
  recentBottomStreak: 0,
  sandbagSuspicion: 0,
  performanceSamples: 0,
  peakRelativePerformance: 50,
}

const SEASON_STATE_BOUNDS = {
  form: { min: -5, max: 5 },
  confidence: { min: -3, max: 3 },
  fatigue: { min: 0, max: 5 },
  observedStrength: { min: 0, max: 100 },
  recentBottomStreak: { min: 0, max: 8 },
  sandbagSuspicion: { min: 0, max: 100 },
  performanceSamples: { min: 0, max: 20 },
  peakRelativePerformance: { min: 0, max: 100 },
} as const

const BASELINE_SKILL_KEYS: Array<keyof CompetitionSkillProfile> = [
  'physical',
  'mental',
  'precision',
  'nerve',
  'luck',
]

export function getDefaultCompetitionSeasonState(): CompetitionSeasonState {
  return { ...DEFAULT_SEASON_STATE }
}

export function clampCompetitionSeasonState(state: CompetitionSeasonState): CompetitionSeasonState {
  return {
    form: clamp(state.form, SEASON_STATE_BOUNDS.form.min, SEASON_STATE_BOUNDS.form.max),
    confidence: clamp(
      state.confidence,
      SEASON_STATE_BOUNDS.confidence.min,
      SEASON_STATE_BOUNDS.confidence.max
    ),
    fatigue: clamp(state.fatigue, SEASON_STATE_BOUNDS.fatigue.min, SEASON_STATE_BOUNDS.fatigue.max),
    observedStrength: clamp(
      state.observedStrength ?? 50,
      SEASON_STATE_BOUNDS.observedStrength.min,
      SEASON_STATE_BOUNDS.observedStrength.max
    ),
    recentBottomStreak: clamp(
      state.recentBottomStreak ?? 0,
      SEASON_STATE_BOUNDS.recentBottomStreak.min,
      SEASON_STATE_BOUNDS.recentBottomStreak.max
    ),
    sandbagSuspicion: clamp(
      state.sandbagSuspicion ?? 0,
      SEASON_STATE_BOUNDS.sandbagSuspicion.min,
      SEASON_STATE_BOUNDS.sandbagSuspicion.max
    ),
    performanceSamples: clamp(
      state.performanceSamples ?? 0,
      SEASON_STATE_BOUNDS.performanceSamples.min,
      SEASON_STATE_BOUNDS.performanceSamples.max
    ),
    peakRelativePerformance: clamp(
      state.peakRelativePerformance ?? 50,
      SEASON_STATE_BOUNDS.peakRelativePerformance.min,
      SEASON_STATE_BOUNDS.peakRelativePerformance.max
    ),
  }
}

export function getCompetitionSeasonState(
  seasonStateByPlayerId: Record<string, CompetitionSeasonState> | undefined,
  playerId: string
): CompetitionSeasonState {
  const state = seasonStateByPlayerId?.[playerId]
  return clampCompetitionSeasonState({ ...DEFAULT_SEASON_STATE, ...state })
}

export interface CompetitionPerceptionRead {
  observedStrength: number
  recentBottomStreak: number
  sandbagSuspicion: number
  performanceSamples: number
  peakRelativePerformance: number
  perceivedStrength: number
  threatBonus: number
  pawnSuitability: number
}

/**
 * Translate observable competition results into the house's strategic read.
 * Weak results can lower perceived strength, but never become a direct safety
 * bonus: persistent weakness instead increases pawn suitability. Suspicion
 * partially restores threat when a pattern looks deliberately understated.
 */
export function getCompetitionPerceptionRead(
  profile: CompetitionSkillProfile | undefined,
  seasonState: CompetitionSeasonState | undefined
): CompetitionPerceptionRead {
  const current = clampCompetitionSeasonState({ ...DEFAULT_SEASON_STATE, ...seasonState })
  const rawBaseline = profile?.overall ?? (profile ? averageBaselineSkill(profile) : 50)
  const baseline = clamp(rawBaseline, 0, 100)
  const samples = current.performanceSamples ?? 0
  const sampleWeight = Math.min(0.82, samples * 0.18)
  const observedStrength = current.observedStrength ?? 50
  const suspicion = current.sandbagSuspicion ?? 0
  const recentBottomStreak = current.recentBottomStreak ?? 0
  const perceivedStrength = clamp(
    baseline * (1 - sampleWeight) + observedStrength * sampleWeight + suspicion * 0.12,
    0,
    100
  )
  const threatBonus = clamp(Math.max(0, (perceivedStrength - 52) / 8) + suspicion / 25, 0, 8)
  const pawnSuitability = clamp(
    Math.max(0, (45 - perceivedStrength) * 0.45) + recentBottomStreak * 2.5 - suspicion * 0.1,
    0,
    24
  )
  return {
    observedStrength,
    recentBottomStreak,
    sandbagSuspicion: suspicion,
    performanceSamples: samples,
    peakRelativePerformance: current.peakRelativePerformance ?? 50,
    perceivedStrength,
    threatBonus,
    pawnSuitability,
  }
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

export function averageBaselineSkill(profile: CompetitionSkillProfile): number {
  const total = BASELINE_SKILL_KEYS.reduce((sum, key) => sum + (profile[key] ?? 0), 0)
  return total / BASELINE_SKILL_KEYS.length
}

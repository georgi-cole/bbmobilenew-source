/** Canonical Safety decision arithmetic, independent of Redux and browser state. */
import { allianceIdentityBias, type AiGameIdentity } from './aiGameIdentity'
import { mulberry32, seededPick } from '../store/rng'
import type {
  NominationDecisionFactor,
  NominationJealousyRead,
  NominationSocialThreatRead,
} from './nominationScoring'
import type { StrategicAllianceDecisionRead } from './competition/allianceMinigameStrategy'

export interface SafetyDecisionBreakdown {
  total: number
  factors: Record<string, NominationDecisionFactor>
}

export const SAFETY_DECISION_REASONS = [
  'personal_connection',
  'coalition_value',
  'protection_commitment',
  'lower_threat',
  'strategic_trade',
  'outside_advice',
  'close_call',
  'only_option',
  'family',
  'self_preservation',
] as const

export type SafetyDecisionReason = (typeof SAFETY_DECISION_REASONS)[number]

export interface SafetySaveReason {
  targetId: string
  reason: SafetyDecisionReason
}

export interface SafetySaveChoice extends SafetySaveReason {
  day: number
  actorId: string
}

export function getRecordedSafetySaveChoices(
  game: { safetySaveChoices?: readonly SafetySaveChoice[] },
  actorId: string | null | undefined,
  targetIds: readonly string[],
  day: number
): SafetySaveReason[] {
  return (game.safetySaveChoices ?? [])
    .filter(
      (choice) =>
        choice.day === day && choice.actorId === actorId && targetIds.includes(choice.targetId)
    )
    .map(({ targetId, reason }) => ({ targetId, reason }))
}

const REASON_FACTORS = [
  ['protection_commitment', ['safetyPromise', 'protection']],
  ['personal_connection', ['affinity', 'romance']],
  ['coalition_value', ['alliance', 'identityContribution', 'realityAllianceContribution']],
  ['lower_threat', ['threatPenalty', 'threatContribution', 'socialInfluenceThreat']],
  [
    'strategic_trade',
    [
      'expendablePawnPenalty',
      'betrayal',
      'targetOrRivalry',
      'bellaSaveBonus',
      'knownJealousyPenalty',
    ],
  ],
  ['outside_advice', ['lohRecommendation']],
] as const

/** Attribute the choice to the strongest actual advantage over the next-best nominee. */
function explainSafetySave<P extends { id: string }>(
  chosen: P,
  scored: readonly { nominee: P; score: number; factors: SafetyDecisionBreakdown['factors'] }[]
): SafetyDecisionReason {
  const selected = scored.find((entry) => entry.nominee.id === chosen.id)!
  const alternative = scored.reduce<(typeof scored)[number] | undefined>(
    (best, entry) =>
      entry.nominee.id !== chosen.id && (!best || entry.score > best.score) ? entry : best,
    undefined
  )
  if (!alternative) return 'only_option'
  if (selected.score === alternative.score) return 'close_call'

  const factor = (record: SafetyDecisionBreakdown['factors'], key: string) => {
    const value = record[key]
    return typeof value === 'number' && Number.isFinite(value) ? value : 0
  }
  let dominant: SafetyDecisionReason = 'close_call'
  let largestAdvantage = 0
  for (const [reason, keys] of REASON_FACTORS) {
    const advantage = keys.reduce(
      (total, key) => total + factor(selected.factors, key) - factor(alternative.factors, key),
      0
    )
    if (advantage > largestAdvantage) {
      dominant = reason
      largestAdvantage = advantage
    }
  }
  return dominant
}

export interface SafetyScoringRead {
  threat: number
  socialRead?: NominationSocialThreatRead
  relationship?: { affinity: number; tags: readonly string[] } | null
  allianceRead: StrategicAllianceDecisionRead
  hasStrategicAlliances: boolean
  competitionRead: { pawnSuitability: number; sandbagSuspicion: number }
  knownJealousy: NominationJealousyRead
  dramaSocialMode: boolean
  holderIdentity?: AiGameIdentity
  isBella: boolean
}

export interface LohSafetyAdvice {
  week: number
  lohId: string
  holderId: string
  advice: 'use' | 'hold' | 'free'
  targetId?: string
  source?: 'human_loh' | 'ai_ambush_pitch'
}

export interface SafetyAdviceRead {
  week: number
  lohId: string | null | undefined
  holderId: string | null | undefined
  /** Canonical roster order, not the order of the stored nominee block. */
  nomineeIds: readonly string[]
  lohSafetyAdvice?: LohSafetyAdvice | null
}

export interface SafetyUseRead extends SafetyAdviceRead {
  seed: number
  eligibleReplacementIds: readonly string[]
  voxPopuliActive: boolean
  hasBellaNominee: boolean
  replacementCount?: number
}

export interface SafetyUseAdapters {
  safetyScore: (nomineeId: string) => number
  nominationScore: (candidateId: string) => number
  /** The Safety holder's directional relationship to the supplied target. */
  relationship: (
    targetId: string
  ) => { affinity: number; tags: readonly string[] } | null | undefined
}

export interface SafetyUseDiagnostics {
  replacementCount: number
  bestRelationship: number
  currentValue: number
  replacementValue: number
  strategicUpgrade: boolean
  hasStrategicReplacement: boolean
  useChance: number
  randomDraw: number
  lohAdvice: LohSafetyAdvice['advice'] | null
  lohAdviceSource: NonNullable<LohSafetyAdvice['source']> | null
  lohAdviceInfluence: number
}

export function getSafetyRelationshipBreakdownFromRead(
  input: SafetyScoringRead
): SafetyDecisionBreakdown {
  const relationship = input.relationship
  const allianceRead = input.allianceRead
  const threat = input.threat
  const socialRead = input.socialRead
  const socialThreat = socialRead?.score ?? 0
  const competitionThreat = threat - socialThreat
  const competitionRead = input.competitionRead
  const expendablePawnPenalty = competitionRead.pawnSuitability
  const knownJealousy = input.knownJealousy
  const knownJealousyPenalty = -knownJealousy.contribution
  const realityAllianceContribution = input.dramaSocialMode
    ? allianceRead.sharedProtection * 82 -
      allianceRead.currentTargetPressure * 58 -
      allianceRead.fallbackTargetPressure * 28
    : 0

  const bellaSaveBonus = input.isBella ? 18 : 0

  if (!relationship) {
    const total =
      -threat * 3 -
      expendablePawnPenalty +
      realityAllianceContribution +
      bellaSaveBonus +
      knownJealousyPenalty
    return {
      total,
      factors: {
        threatContribution: -competitionThreat * 3,
        socialInfluenceThreat: -socialThreat * 3,
        observedPersuasion: socialRead?.persuasion ?? 0,
        observedNetworkReach: socialRead?.networkReach ?? 0,
        publicStrategicRespect: socialRead?.publicRespect ?? 0,
        estimatedTribunalAppeal: socialRead?.juryAppeal ?? 0,
        expendablePawnPenalty: -expendablePawnPenalty,
        sandbagSuspicion: competitionRead.sandbagSuspicion,
        relationship: 'none',
        realityAllianceContribution,
        bellaSaveBonus,
        knownJealousyPenalty,
        knownRomanticPartnerId: knownJealousy.partnerId,
        jealousyEvidenceDay: knownJealousy.evidenceDay,
        jealousyEvidenceConfidence: knownJealousy.confidence,
        jealousyEvidenceSource: knownJealousy.source,
      },
    }
  }

  const factors: Record<string, NominationDecisionFactor> = {
    affinity: relationship.affinity,
    threatPenalty: -competitionThreat * 3,
    socialInfluenceThreat: -socialThreat * 3,
    observedPersuasion: socialRead?.persuasion ?? 0,
    observedNetworkReach: socialRead?.networkReach ?? 0,
    publicStrategicRespect: socialRead?.publicRespect ?? 0,
    estimatedTribunalAppeal: socialRead?.juryAppeal ?? 0,
    expendablePawnPenalty: -expendablePawnPenalty,
    sandbagSuspicion: competitionRead.sandbagSuspicion,
    tags: relationship.tags.join(', ') || 'none',
    knownJealousyPenalty,
    knownRomanticPartnerId: knownJealousy.partnerId,
    jealousyEvidenceDay: knownJealousy.evidenceDay,
    jealousyEvidenceConfidence: knownJealousy.confidence,
    jealousyEvidenceSource: knownJealousy.source,
  }
  let score =
    relationship.affinity -
    threat * 3 -
    expendablePawnPenalty +
    bellaSaveBonus +
    knownJealousyPenalty
  factors.bellaSaveBonus = bellaSaveBonus
  const identityContribution =
    allianceIdentityBias(input.holderIdentity) * (relationship.tags.includes('alliance') ? 1 : 0.18)
  score += identityContribution
  factors.identityContribution = identityContribution

  if (!input.dramaSocialMode) {
    if (relationship.tags.includes('alliance')) {
      score += 55
      factors.alliance = 55
    }
    if (relationship.tags.includes('protection') || relationship.tags.includes('shield')) {
      score += 25
      factors.protection = 25
    }
    if (relationship.tags.includes('betrayal')) {
      score -= 35
      factors.betrayal = -35
    }
    factors.total = score
    return { total: score, factors }
  }

  const tags = new Set(relationship.tags)
  if (tags.has('betrayal')) {
    score -= 140
    factors.betrayal = -140
  }
  if (tags.has('alliance')) {
    const formalAllianceContribution =
      input.hasStrategicAlliances && allianceRead.sharedAllianceCount > 0
        ? 12 + Math.min(1.2, allianceRead.sharedProtection) * 70
        : input.hasStrategicAlliances
          ? 40
          : 65
    score += formalAllianceContribution
    factors.alliance = formalAllianceContribution
  }
  if (tags.has('romance') || tags.has('bromance')) {
    score += 45
    factors.romance = 45
  }
  if (tags.has('protection') || tags.has('shield')) {
    score += 35
    factors.protection = 35
  }
  if (tags.has('safety_promise')) {
    score += 100
    factors.safetyPromise = 100
  }
  if (tags.has('target') || tags.has('rivalry')) {
    const personalTargetPenalty = allianceRead.currentTargetPressure > 0 ? -18 : -45
    score += personalTargetPenalty
    factors.targetOrRivalry = personalTargetPenalty
  }
  score += realityAllianceContribution
  factors.realityAllianceContribution = realityAllianceContribution
  factors.realityAllianceProtection = allianceRead.sharedProtection
  factors.realityAllianceTargetPressure = allianceRead.currentTargetPressure
  factors.realityAllianceFallbackPressure = allianceRead.fallbackTargetPressure
  factors.total = score
  return { total: score, factors }
}

export function getCurrentLohSafetyAdviceFromRead(input: SafetyAdviceRead): LohSafetyAdvice | null {
  const advice = input.lohSafetyAdvice
  if (
    !advice ||
    advice.week !== input.week ||
    advice.lohId !== input.lohId ||
    advice.holderId !== input.holderId ||
    (advice.advice === 'use' && advice.targetId && !input.nomineeIds.includes(advice.targetId))
  )
    return null
  return advice
}

/** Exact original FNV-1a hash, shared with the browser's other decision seeds. */
export function hashGameDecisionString(s: string): number {
  let hash = 0x811c9dc5 >>> 0
  for (let i = 0; i < s.length; i++) {
    hash ^= s.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash
}

/** The use roll has an independent seed; it never consumes the ceremony RNG stream. */
export function decideAiSafetyUseFromRead(
  input: SafetyUseRead,
  adapters: SafetyUseAdapters
): { usePower: boolean; diagnostics: SafetyUseDiagnostics | null } {
  if (!input.holderId) return { usePower: false, diagnostics: null }
  const replacementCount = Math.max(1, input.replacementCount ?? 1)
  if (input.eligibleReplacementIds.length === 0 || input.nomineeIds.length === 0)
    return { usePower: false, diagnostics: null }
  const bestRelationship = Math.max(...input.nomineeIds.map(adapters.safetyScore))
  if (input.voxPopuliActive)
    return { usePower: bestRelationship < 60 ? false : true, diagnostics: null }
  const currentScores = input.nomineeIds.map(adapters.nominationScore).sort((a, b) => a - b)
  const replacementScores = input.eligibleReplacementIds
    .map(adapters.nominationScore)
    .sort((a, b) => b - a)
  const currentValue = currentScores
    .slice(0, Math.min(replacementCount, currentScores.length))
    .reduce((sum, score) => sum + score, 0)
  const replacementValue = replacementScores
    .slice(0, Math.min(replacementCount, replacementScores.length))
    .reduce((sum, score) => sum + score, 0)
  const hasStrategicReplacement = input.eligibleReplacementIds.some((id) => {
    const relationship = adapters.relationship(id)
    const tags = new Set(relationship?.tags ?? [])
    return (
      (relationship?.affinity ?? 0) <= -20 ||
      tags.has('target') ||
      tags.has('rivalry') ||
      tags.has('betrayal')
    )
  })
  const strategicUpgrade = hasStrategicReplacement && replacementValue > currentValue + 18
  let useChance = strategicUpgrade ? 0.35 : 0.05
  if (input.hasBellaNominee) useChance += 0.15
  if (bestRelationship >= 75) useChance += 0.5
  else if (bestRelationship >= 45) useChance += 0.35
  else if (bestRelationship >= 20) useChance += 0.18
  const lohAdvice = getCurrentLohSafetyAdviceFromRead(input)
  let appliedLohAdviceInfluence = 0
  let appliedLohAdviceSource: 'human_loh' | 'ai_ambush_pitch' | null = null
  if (lohAdvice) {
    const isAiAmbushPitch = lohAdvice.source === 'ai_ambush_pitch'
    const holderViewOfLoh = adapters.relationship(lohAdvice.lohId)
    const holderTags = new Set(holderViewOfLoh?.tags ?? [])
    const holderAffinity = holderViewOfLoh?.affinity ?? 0
    const adviceInfluence = isAiAmbushPitch
      ? holderAffinity >= 45
        ? 0.3
        : 0.12 +
          (holderAffinity >= 20 ? 0.08 : 0) +
          (holderTags.has('alliance') || holderTags.has('protection') ? 0.05 : 0)
      : 0.38
    appliedLohAdviceInfluence = adviceInfluence
    appliedLohAdviceSource = lohAdvice.source ?? null
    if (lohAdvice.advice === 'use') useChance += adviceInfluence
    if (lohAdvice.advice === 'hold') useChance -= adviceInfluence
  }
  useChance = Math.max(0.03, Math.min(0.92, useChance))
  const rng = mulberry32(
    (input.seed ^
      hashGameDecisionString(
        `safety:${input.week}:${input.holderId}:${input.nomineeIds.join('|')}`
      )) >>>
      0
  )
  const randomDraw = rng()
  const usePower = randomDraw < useChance
  return {
    usePower,
    diagnostics: {
      replacementCount,
      bestRelationship,
      currentValue,
      replacementValue,
      strategicUpgrade,
      hasStrategicReplacement,
      useChance,
      randomDraw,
      lohAdvice: lohAdvice?.advice ?? null,
      lohAdviceSource: appliedLohAdviceSource,
      lohAdviceInfluence: appliedLohAdviceInfluence,
    },
  }
}

export function pickSafetySaveTargetFromRead<P extends { id: string }>(
  input: { nominees: readonly P[]; advice: LohSafetyAdvice | null },
  rng: () => number,
  breakdown: (nominee: P) => SafetyDecisionBreakdown
): {
  chosen: P | null
  scored: Array<{ nominee: P; score: number; factors: SafetyDecisionBreakdown['factors'] }>
  tiedBestCount: number
  reason?: SafetyDecisionReason
} {
  if (input.nominees.length === 0) return { chosen: null, scored: [], tiedBestCount: 0 }
  const scored = input.nominees.map((nominee) => {
    const read = breakdown(nominee)
    const adviceBonus =
      input.advice?.advice === 'use' && input.advice.targetId === nominee.id ? 12 : 0
    const score = read.total + adviceBonus
    return {
      nominee,
      score,
      factors: adviceBonus
        ? { ...read.factors, lohRecommendation: adviceBonus, total: score }
        : read.factors,
    }
  })
  const bestScore = Math.max(...scored.map((entry) => entry.score))
  const tied = scored.filter((entry) => entry.score === bestScore)
  const chosen = seededPick(
    rng,
    tied.map((entry) => entry.nominee)
  )
  return {
    chosen,
    scored,
    tiedBestCount: tied.length,
    ...(chosen ? { reason: explainSafetySave(chosen, scored) } : {}),
  }
}

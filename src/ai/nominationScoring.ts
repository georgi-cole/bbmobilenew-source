/** Shared nomination arithmetic. Adapters supply only canonical actor-visible reads. */
import { nominationIdentityBias, type AiGameIdentity, type AiIdentityMode } from './aiGameIdentity'
import type { StrategicAllianceDecisionRead } from './competition/allianceMinigameStrategy'

export type NominationDecisionFactor = number | string | boolean | null

export interface AiThreatRead {
  competitionThreatBonus: number
  observedSocialThreat?: number
  isCurrentLoh: boolean
  hasLohStatus: boolean
  lohWins: number
  posWins: number
  timesNominated: number
  preferLoh?: boolean
}

export interface NominationSocialThreatRead {
  score: number
  persuasion?: number
  networkReach?: number
  publicRespect?: number
  juryAppeal?: number
}

export interface NominationJealousyRead {
  contribution: number
  partnerId: string | null
  evidenceDay: number | null
  confidence: number
  source: string | null
}

export interface NominationScoringRead {
  threat: number
  socialRead?: NominationSocialThreatRead
  relationship?: { affinity: number; tags: readonly string[] } | null
  allianceRead: StrategicAllianceDecisionRead
  /** Distinguishes canonical empty alliance data from legacy saves without the field. */
  hasStrategicAlliances: boolean
  knownJealousy: NominationJealousyRead
  pregnancyBondContribution: number
  dramaSocialMode: boolean
  voxMomentum: number
  identityMode: AiIdentityMode
  actorIdentity?: AiGameIdentity
  candidateIdentity?: AiGameIdentity
  wasRecentlyTargeted: boolean
  /** Supply only for a current deal between this actor and candidate. */
  wallDealDisposition?: 'honor' | 'betray'
}

const AI_LOH_REVENGE_THREAT_WEIGHT = 6
const AI_LOH_BASE_THREAT_WEIGHT = 2
const AI_LOH_WIN_THREAT_WEIGHT = 4
const AI_POS_WIN_THREAT_WEIGHT = 3
const AI_NEVER_NOMINATED_THREAT_WEIGHT = 1
const AI_CURRENT_LOH_POWER_THREAT_WEIGHT = 2
const AI_HOLD_THE_WALL_DEAL_WEIGHT = 108

export function getAiThreatScoreFromRead(input: AiThreatRead): number {
  let score = input.competitionThreatBonus
  score += input.observedSocialThreat ?? 0
  if (input.isCurrentLoh) {
    score += input.preferLoh === true ? AI_LOH_REVENGE_THREAT_WEIGHT : AI_LOH_BASE_THREAT_WEIGHT
  }
  if (input.hasLohStatus) score += AI_CURRENT_LOH_POWER_THREAT_WEIGHT
  score += input.lohWins * AI_LOH_WIN_THREAT_WEIGHT
  score += input.posWins * AI_POS_WIN_THREAT_WEIGHT
  score += input.timesNominated === 0 ? AI_NEVER_NOMINATED_THREAT_WEIGHT : 0
  return score
}

export function getNominationTargetBreakdownFromRead(input: NominationScoringRead): {
  total: number
  factors: Record<string, NominationDecisionFactor>
} {
  const relationship = input.relationship
  const allianceRead = input.allianceRead
  const tags = new Set(relationship?.tags ?? [])
  const affinity = relationship?.affinity ?? 0
  const threat = input.threat
  const socialRead = input.socialRead
  const socialThreat = socialRead?.score ?? 0
  const knownJealousy = input.knownJealousy
  const pregnancyBondContribution = input.pregnancyBondContribution
  const factors: Record<string, NominationDecisionFactor> = {
    threatContribution: (threat - socialThreat) * 4,
    socialInfluenceThreat: socialThreat * 4,
    observedPersuasion: socialRead?.persuasion ?? 0,
    observedNetworkReach: socialRead?.networkReach ?? 0,
    publicStrategicRespect: socialRead?.publicRespect ?? 0,
    estimatedTribunalAppeal: socialRead?.juryAppeal ?? 0,
    affinityPenalty: -affinity,
    tags: [...tags].join(', ') || 'none',
    knownRomanticRivalJealousy: knownJealousy.contribution,
    knownPregnancyBond: pregnancyBondContribution,
    jealousyPartnerId: knownJealousy.partnerId,
    jealousyEvidenceDay: knownJealousy.evidenceDay,
    jealousyEvidenceConfidence: knownJealousy.confidence,
    jealousyEvidenceSource: knownJealousy.source,
  }
  let score = threat * 4 - affinity + knownJealousy.contribution + pregnancyBondContribution
  if (tags.has('betrayal')) {
    score += 125
    factors.betrayal = 125
  }
  if (tags.has('alliance')) {
    const formalProtection =
      input.dramaSocialMode && input.hasStrategicAlliances && allianceRead.sharedAllianceCount > 0
        ? -(12 + Math.min(1.2, allianceRead.sharedProtection) * 105)
        : input.dramaSocialMode && input.hasStrategicAlliances
          ? -65
          : -110
    score += formalProtection
    factors.alliance = formalProtection
  }
  if (tags.has('romance') || tags.has('bromance')) {
    score -= 80
    factors.romance = -80
  }
  if (tags.has('protection') || tags.has('shield')) {
    score -= 45
    factors.protection = -45
  }
  if (tags.has('target')) {
    const directTarget = allianceRead.currentTargetPressure > 0 ? 20 : 55
    score += directTarget
    factors.target = directTarget
  }
  if (input.dramaSocialMode) {
    const alliancePlanPressure =
      allianceRead.currentTargetPressure * 72 + allianceRead.fallbackTargetPressure * 32
    score += alliancePlanPressure
    factors.realityAlliancePlanPressure = alliancePlanPressure
    factors.realityAllianceProtection = allianceRead.sharedProtection
  }
  if (tags.has('rivalry')) {
    score += 45
    factors.rivalry = 45
  }
  if (tags.has('suspicious') || tags.has('unreliable')) {
    score += 18
    factors.suspicion = 18
  }
  const voxMomentum = input.voxMomentum
  score += voxMomentum
  factors.voxMomentum = voxMomentum
  const identityMode = input.identityMode
  const wasRecentlyTargeted = input.wasRecentlyTargeted
  const identityBias = nominationIdentityBias(input.actorIdentity, identityMode, {
    affinity,
    tags: [...tags],
    targetIdentity: input.candidateIdentity,
  })
  score += identityBias
  factors.personalityTargetBias = identityBias
  if (identityMode === 'vox_populi' && input.actorIdentity) {
    // Vox players who care about their public image prefer a house-consensus
    // nomination over a conspicuous personal feud. Media strategists still
    // retain enough threat focus to make opportunistic moves when protected.
    const audienceMomentum = voxMomentum * (0.4 + input.actorIdentity.audienceFocus)
    score += audienceMomentum
    factors.audienceMomentum = audienceMomentum
    if (input.actorIdentity.archetype === 'media_strategist') {
      const mediaThreat = threat * 1.5
      score += mediaThreat
      factors.mediaStrategistThreat = mediaThreat
    }
  }
  if (wasRecentlyTargeted) {
    // A recent nomination creates a grievance, with stronger reactions from
    // volatile or impulsive holders while calm holders stay focused on other reasons.
    const volatility = input.actorIdentity?.emotionalVolatility ?? 0.86
    const impulsiveBoost = input.actorIdentity?.temperament === 'impulsive' ? 6 : 0
    const revenge = Math.round(8 + volatility * 26 + impulsiveBoost)
    score += revenge
    factors.revenge = revenge
  }
  if (input.wallDealDisposition) {
    const disposition = input.wallDealDisposition
    const contribution =
      disposition === 'honor' ? -AI_HOLD_THE_WALL_DEAL_WEIGHT : AI_HOLD_THE_WALL_DEAL_WEIGHT
    score += contribution
    factors.holdTheWallDealDisposition = disposition
    factors.holdTheWallDealContribution = contribution
  }
  factors.total = score
  return { total: score, factors }
}

/** Canonical eviction arithmetic and role gates, independent of Redux and UI state. */
import { allianceIdentityBias, betrayalChanceModifier, type AiGameIdentity } from './aiGameIdentity'
import { mulberry32 } from '../store/rng'
import { hashGameDecisionString as hashString } from './safetyDecision'
import type { RelationshipEntry } from '../social/types'
import type { StrategicAllianceDecisionRead } from './competition/allianceMinigameStrategy'
import type {
  NominationDecisionFactor,
  NominationJealousyRead,
  NominationSocialThreatRead,
} from './nominationScoring'

export interface AiEvictionVoteCandidateRead {
  nomineeId: string
  isHuman?: boolean
  threat: number
  socialRead?: NominationSocialThreatRead
  relationship?: {
    affinity: number
    tags: readonly string[]
    reality?: RelationshipEntry['reality']
  } | null
  allianceRead: StrategicAllianceDecisionRead
  knownJealousy: NominationJealousyRead
  plannedPressure?: number
  knowsOpportunityToCutAlly?: boolean
}

/** Adapters supply canonical, actor-visible reads; this is not a save-file or request parser. */
export interface AiEvictionVoteRead {
  week: number
  voterId: string
  voterIdentity?: AiGameIdentity
  gameSeed: number
  activePlayerCount: number
  dramaSocialMode: boolean
  hasStrategicAlliances: boolean
  executedBackdoorTargetId: string | null
  campaignTargets?: readonly string[]
  /** Preserve the caller's current nominee order, including the zero/one-candidate fast path. */
  candidates: readonly AiEvictionVoteCandidateRead[]
}

export interface AiEvictionVoteCandidate {
  nomineeId: string
  score: number
  factors: Record<string, NominationDecisionFactor>
  backstabRoll: number | null
  backstabChance: number | null
}

export interface AiEvictionVoteChoice {
  selectedId: string | undefined
  rankedCandidates: AiEvictionVoteCandidate[]
}

const EARLY_HUMAN_EVICTION_GRACE_BY_WEEK = [0, 16, 12, 6] as const

function clampStrategicAllianceUnit(value: number): number {
  return Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0))
}

function getEarlyHumanEvictionGrace(
  week: number,
  isHuman: boolean | undefined,
  affinity: number,
  tags: ReadonlySet<string>
): number {
  if (!isHuman || week < 1 || week > 3 || affinity < -15) return 0
  if (tags.has('target') || tags.has('betrayal') || tags.has('rivalry')) return 0
  return EARLY_HUMAN_EVICTION_GRACE_BY_WEEK[week] ?? 0
}

/**
 * Each nominee receives a separate seeded stream; no draw advances the game seed.
 * Loyalty and chaos consume their original conditional draws from that stream.
 */
export function chooseAiEvictionVoteFromRead(input: AiEvictionVoteRead): AiEvictionVoteChoice {
  if (input.candidates.length <= 1) {
    return { selectedId: input.candidates[0]?.nomineeId, rankedCandidates: [] }
  }
  const { voterId, voterIdentity, gameSeed, executedBackdoorTargetId } = input
  const campaignTargets = input.campaignTargets ?? []
  const scored = input.candidates.map((nominee) => {
    const { nomineeId, relationship, allianceRead } = nominee
    const tags = new Set(relationship?.tags ?? [])
    const affinity = relationship?.affinity ?? 0
    const threat = nominee.threat
    const socialRead = nominee.socialRead
    const socialThreat = socialRead?.score ?? 0
    const rng = mulberry32(
      (gameSeed ^ hashString(`vote:${input.week}:${voterId}:${nomineeId}`)) >>> 0
    )
    const randomDraw = rng()

    const grace = getEarlyHumanEvictionGrace(input.week, nominee.isHuman, affinity, tags)
    // An executed backdoor carries the LOH's strategic intent into the vote.
    // It is meaningful pressure, not an automatic eviction: alliance/romance
    // protection and their existing backstab rules are applied afterward and
    // can still outweigh it.
    const backdoorTargetContribution = nomineeId === executedBackdoorTargetId ? 30 : 0
    const factors: Record<string, NominationDecisionFactor> = {
      threatContribution: (threat - socialThreat) * 8,
      socialInfluenceThreat: socialThreat * 8,
      observedPersuasion: socialRead?.persuasion ?? 0,
      observedNetworkReach: socialRead?.networkReach ?? 0,
      publicStrategicRespect: socialRead?.publicRespect ?? 0,
      estimatedTribunalAppeal: socialRead?.juryAppeal ?? 0,
      affinityPenalty: -affinity,
      randomContribution: randomDraw * 4,
      earlyHumanGrace: -grace * 1.35,
      tags: [...tags].join(', ') || 'none',
    }
    const knownJealousy = nominee.knownJealousy
    factors.knownRomanticRivalJealousy = knownJealousy.contribution
    factors.jealousyPartnerId = knownJealousy.partnerId
    factors.jealousyEvidenceDay = knownJealousy.evidenceDay
    factors.jealousyEvidenceConfidence = knownJealousy.confidence
    factors.jealousyEvidenceSource = knownJealousy.source
    if (backdoorTargetContribution > 0) {
      factors.backdoorTargetContribution = backdoorTargetContribution
    }
    const alliancePlanContribution = input.dramaSocialMode
      ? allianceRead.currentTargetPressure * 52 + allianceRead.fallbackTargetPressure * 23
      : 0
    factors.realityAlliancePlanContribution = alliancePlanContribution
    factors.realityAllianceProtection = allianceRead.sharedProtection
    // A private pledge can tip a close ballot while loyalty and other motives
    // still matter to the voter.
    const campaignPledge = campaignTargets.includes(nomineeId) ? 32 : 0
    factors.campaignPledge = campaignPledge
    const plannedPressure = nominee.plannedPressure ?? 0
    const plannedCut =
      nominee.knowsOpportunityToCutAlly === true && allianceRead.sharedAllianceCount > 0
    if (plannedPressure) factors.plannedEviction = plannedPressure
    if (plannedCut) factors.alliedThreatOpportunity = 28
    let score =
      campaignPledge +
      plannedPressure +
      (plannedCut ? 28 : 0) +
      threat * 8 -
      affinity +
      randomDraw * 4 +
      knownJealousy.contribution -
      grace * 1.35 +
      backdoorTargetContribution +
      alliancePlanContribution
    if (tags.has('target')) {
      score += 25
      factors.target = 25
    }
    if (tags.has('betrayal')) {
      score += 35
      factors.betrayal = 35
    }
    if (tags.has('protection') || tags.has('shield')) {
      score -= 20
      factors.protection = -20
    }
    const hasRomanticBond = tags.has('romance') || tags.has('bromance')
    const feelings = relationship?.reality
    const strain = feelings
      ? Math.max(0, 35 - feelings.trust) / 85 +
        feelings.resentment / 140 +
        Math.max(0, feelings.suspicion - 25) / 180
      : Math.max(0, 30 - affinity) / 100
    const competitionPressure = Math.max(0, threat - 6) / 12
    const strategicRomancePressure = hasRomanticBond
      ? Math.max(0, (feelings?.romanticStrategy ?? 0) - (feelings?.romanticSincerity ?? 0)) * 0.7
      : 0
    const endgamePressure =
      input.week >= 7 && input.activePlayerCount <= 6
        ? Math.max(0, betrayalChanceModifier(voterIdentity)) * 1.5
        : 0
    const motivePressure = clampStrategicAllianceUnit(
      strain +
        (tags.has('betrayal') ? 0.6 : 0) +
        allianceRead.currentTargetPressure * 0.8 +
        allianceRead.fallbackTargetPressure * 0.3 +
        (hasRomanticBond
          ? allianceRead.betrayalPressure * 0.25
          : allianceRead.betrayalPressure * 1.2) +
        competitionPressure +
        strategicRomancePressure +
        endgamePressure +
        (plannedCut ? 0.28 : 0) +
        knownJealousy.contribution / 110
    )
    factors.loyaltyConflictPressure = motivePressure
    factors.loyaltyConflictReasons =
      [
        ...(strain > 0.1 ? ['damaged trust'] : []),
        ...(tags.has('betrayal') ? ['unresolved betrayal'] : []),
        ...(allianceRead.currentTargetPressure > 0 ? ['competing alliance plan'] : []),
        ...(competitionPressure > 0 ? ['competition threat'] : []),
        ...(strategicRomancePressure > 0.1 ? ['strategic romance'] : []),
        ...(endgamePressure > 0 ? ['endgame ambition'] : []),
        ...(allianceRead.actorInfiltrator ? ['secondary allegiance'] : []),
        ...(plannedCut ? ['an exposed ally and support for the vote'] : []),
      ].join(', ') || 'no significant loyalty conflict'
    let backstabRoll: number | null = null
    let backstabChance: number | null = null
    if (hasRomanticBond) {
      // Uncertainty can tip an existing conflict; it cannot invent a 250-point
      // reversal in an otherwise healthy romance. Independent pacts still count.
      backstabChance = Math.min(
        0.35,
        motivePressure * (0.18 + Math.max(0, betrayalChanceModifier(voterIdentity)))
      )
      backstabRoll = rng()
      factors.backstabChance = backstabChance
      factors.backstabRoll = backstabRoll
      const romanceProtection =
        -(125 + allianceRead.sharedProtection * 35 + allianceIdentityBias(voterIdentity)) *
        (backstabRoll < backstabChance ? 1 - motivePressure * 0.65 : 1)
      score += romanceProtection
      factors.romanceProtection = romanceProtection
      if (backstabRoll < backstabChance) {
        const contribution = motivePressure * (40 + motivePressure * 70)
        score += contribution
        factors.romanceBackstab = contribution
      }
    } else if (tags.has('alliance') || allianceRead.sharedAllianceCount > 0) {
      if (
        input.dramaSocialMode &&
        input.hasStrategicAlliances &&
        allianceRead.sharedAllianceCount > 0
      ) {
        backstabChance = Math.min(
          0.5,
          motivePressure * (0.32 + Math.max(0, betrayalChanceModifier(voterIdentity)))
        )
        backstabRoll = rng()
        factors.backstabChance = backstabChance
        factors.backstabRoll = backstabRoll
        factors.realityAllianceBetrayalPressure = allianceRead.betrayalPressure
        const allianceProtection =
          (-(25 + Math.min(1.2, allianceRead.sharedProtection) * 95) -
            allianceIdentityBias(voterIdentity) * Math.min(1, allianceRead.sharedProtection)) *
          (plannedCut ? 0.55 : backstabRoll < backstabChance ? 1 - motivePressure * 0.65 : 1)
        score += allianceProtection
        factors.allianceProtection = allianceProtection
        if (backstabRoll < backstabChance) {
          const backstabContribution = motivePressure * (40 + motivePressure * 70)
          score += backstabContribution
          factors.allianceBackstab = backstabContribution
        }
      } else {
        backstabChance = Math.min(
          0.5,
          motivePressure * (0.32 + Math.max(0, betrayalChanceModifier(voterIdentity)))
        )
        backstabRoll = rng()
        factors.backstabChance = backstabChance
        factors.backstabRoll = backstabRoll
        const allianceProtection =
          -(90 + allianceIdentityBias(voterIdentity)) *
          (backstabRoll < backstabChance ? 1 - motivePressure * 0.65 : 1)
        score += allianceProtection
        factors.allianceProtection = allianceProtection
        if (backstabRoll < backstabChance) {
          const contribution = motivePressure * (40 + motivePressure * 70)
          score += contribution
          factors.allianceBackstab = contribution
        }
      }
    }

    if (voterIdentity?.archetype === 'chaos_agent') {
      const chaosDraw = rng()
      score += chaosDraw * 12
      factors.chaosDraw = chaosDraw
      factors.chaosContribution = chaosDraw * 12
    }
    if (voterIdentity?.archetype === 'active_floater') {
      const floaterContribution = -Math.max(0, 7 - threat) * 2
      score += floaterContribution
      factors.floaterContribution = floaterContribution
    }

    return { nomineeId, score, factors, backstabRoll, backstabChance }
  })

  scored.sort((a, b) => b.score - a.score || a.nomineeId.localeCompare(b.nomineeId))
  return { selectedId: scored[0].nomineeId, rankedCandidates: scored }
}

export interface ClassicEvictionRosterRead {
  players?: readonly { id: string; status: string }[]
  nomineeIds: readonly string[]
}

export interface ClassicEvictionVoterRead extends ClassicEvictionRosterRead {
  /** The browser expands co-leaders/Cupid here; ordinary Classic supplies the sitting LOH. */
  leaderRoleIds: readonly string[]
}

export interface ClassicEvictionTieRead extends ClassicEvictionRosterRead {
  lohId?: string | null
  posWinnerId?: string | null
  coLohIds?: readonly string[] | null
  doubleEviction?: { weekActive?: boolean } | null
  publicModeEnabled?: boolean
}

function isActiveEvictionPlayer(state: ClassicEvictionRosterRead, playerId: string): boolean {
  const player = state.players?.find((candidate) => candidate.id === playerId)
  return Boolean(player && player.status !== 'evicted' && player.status !== 'jury')
}

/** Current block membership excludes an ordinary ballot regardless of presentation status. */
export function canCastClassicEvictionVoteFromRead(
  state: ClassicEvictionVoterRead,
  playerId: string
): boolean {
  if (!isActiveEvictionPlayer(state, playerId)) return false
  if (state.nomineeIds.includes(playerId)) return false
  if (state.leaderRoleIds.includes(playerId)) return false
  return true
}

/** Canonical tie authority across existing browser formats; no randomness or phase mutation. */
export function getClassicEvictionTieBreakerIdFromRead(
  state: ClassicEvictionTieRead
): string | null {
  const isDoubleEvictionTie = state.doubleEviction?.weekActive === true
  // A double-elimination tie is decided by the audience when Public Mode is
  // on, otherwise by the sitting LOH. The POS holder is only the fallback if
  // that LOH is ineligible.
  if (isDoubleEvictionTie && state.publicModeEnabled) return null
  const isCoLohDay = Boolean(state.coLohIds && state.coLohIds.length >= 2)
  const primaryCandidateId = isCoLohDay ? state.posWinnerId : state.lohId
  if (
    primaryCandidateId &&
    isActiveEvictionPlayer(state, primaryCandidateId) &&
    !state.nomineeIds.includes(primaryCandidateId)
  ) {
    return primaryCandidateId
  }

  // If the LOH cannot decide (for example, they are a nominee), let an
  // eligible Safety holder break the tie instead of choosing a random exit.
  if (isDoubleEvictionTie && state.lohId) {
    const fallbackId = state.posWinnerId
    if (
      fallbackId &&
      isActiveEvictionPlayer(state, fallbackId) &&
      !state.nomineeIds.includes(fallbackId)
    ) {
      return fallbackId
    }
  }

  // Some shocks (currently Detox) can put the LOH on the block. For an
  // ordinary Classic tie, delegate to an eligible Safety holder in that case.
  if (
    !isDoubleEvictionTie &&
    !isCoLohDay &&
    state.lohId &&
    state.nomineeIds.includes(state.lohId)
  ) {
    const fallbackId = state.posWinnerId
    if (
      fallbackId &&
      isActiveEvictionPlayer(state, fallbackId) &&
      !state.nomineeIds.includes(fallbackId)
    ) {
      return fallbackId
    }
  }

  return null
}

/** Synthetic vote keys still belong to the player who owns the power. */
export function getCanonicalVoterId(voteKey: string): string {
  for (const suffix of ['__dv2', '__bellaWill', '__storeExtraVote'] as const) {
    if (voteKey.endsWith(suffix)) return voteKey.slice(0, -suffix.length)
  }
  return voteKey
}

/** Sanitize and tally existing ballots in insertion order, preserving original synthetic keys. */
export function tallyClassicEvictionVotesFromRead(input: {
  nomineeIds: readonly string[]
  votes?: Readonly<Record<string, string>> | null
  eligibleVoterIds: readonly string[]
}): { voteCounts: Record<string, number>; validVotesByVoterId: Record<string, string> } {
  const voteCounts: Record<string, number> = {}
  const validVotesByVoterId: Record<string, string> = {}
  for (const nomineeId of input.nomineeIds) voteCounts[nomineeId] = 0
  for (const [voteKey, nomineeId] of Object.entries(input.votes ?? {})) {
    const voterId = getCanonicalVoterId(voteKey)
    if (!input.eligibleVoterIds.includes(voterId)) continue
    if (!(nomineeId in voteCounts)) continue
    validVotesByVoterId[voteKey] = nomineeId
    voteCounts[nomineeId]++
  }
  return { voteCounts, validVotesByVoterId }
}

/** Preserve current block order when locating the highest legal tally. */
export function getLeadingEvictionNomineeIdsFromRead(
  nomineeIds: readonly string[],
  voteCounts: Readonly<Record<string, number>>
): string[] {
  let maxVotes = -1
  for (const count of Object.values(voteCounts)) {
    if (count > maxVotes) maxVotes = count
  }
  return nomineeIds.filter((id) => (voteCounts[id] ?? 0) === maxVotes)
}

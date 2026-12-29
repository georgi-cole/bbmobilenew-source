/** Shared deterministic LOH intent, independent of Redux, persistence and presentation. */
import type { AiGameIdentity } from './aiGameIdentity'
import type { CompetitionPerceptionRead } from './competition/competitionPerception'
import type { RelationshipsMap } from '../social/types'

export interface LohPlanningPlayer {
  id: string
  status: string
  isUser?: boolean
  stats?: { lohWins?: number; posWins?: number; timesNominated?: number }
  aiGameIdentity?: AiGameIdentity
}

export interface LohPlanningState<P extends LohPlanningPlayer = LohPlanningPlayer> {
  gameId: string
  week: number
  seed: number
  lohId: string | null
  players: readonly P[]
  strategicRelationships?: RelationshipsMap
  lastWeekNominationRecord?: { nomineeIds: readonly string[] } | null
  mode?: 'classic' | 'survival'
  publicModeEnabled?: boolean
  lastHohCompFinisherId?: string | null
  doubleEviction?: { weekActive?: boolean } | null
  voxPopuli?: { status?: string } | null
  cupidArrow?: { status?: string } | null
  coLohIds?: readonly string[] | null
  democracia?: { active?: boolean; activatedDay?: number | null } | null
  depressionShock?: { activeDay?: number | null } | null
  holdTheWallSafetyDeal?: { week: number; promisorId: string; beneficiaryId: string } | null
}

/** The trusted adapter owns eligibility and observer-visible game reads. */
export interface LohPlanningAdapters<P extends LohPlanningPlayer = LohPlanningPlayer> {
  score: (lohId: string, candidate: P) => number
  competitionRead: (candidate: P) => CompetitionPerceptionRead
  canPlanAgainst: (lohId: string, candidate: P) => boolean
  wallDealDisposition?: () => 'honor' | 'betray'
}

function getWallDealDisposition<P extends LohPlanningPlayer>(adapters: LohPlanningAdapters<P>) {
  if (!adapters.wallDealDisposition)
    throw new Error('Current wall deal requires its canonical disposition')
  return adapters.wallDealDisposition()
}

export type LohNominationStrategy = 'direct' | 'backdoor'
export type LohNominationPlanStatus =
  | 'planned'
  | 'initial_block_set'
  | 'compromised'
  | 'executed'
  | 'failed'

export interface LohNominationPlan {
  week: number
  lohId: string
  /** Increments when this week's pre-nomination plan is rebuilt. */
  revision?: number
  /** The leader's private intention on winning power, before any discussion. */
  openingIntent?: { targetId: string; nomineeIds: string[]; strategy: LohNominationStrategy }
  /** Rule snapshot used to build the opening block. */
  isDoubleElimination?: boolean
  targetId: string
  backupTargetId: string | null
  pawnIds: string[]
  initialNomineeIds: string[]
  /** Ranked elimination preferences; on a double day these are two nominees. */
  eliminationPriorityIds?: string[]
  /** Nominee the LOH most wants to keep safe on a double day. */
  preferredSurvivorId?: string | null
  /** Preferred candidate to fill a seat opened by Safety. */
  replacementTargetId?: string | null
  strategy: LohNominationStrategy
  status: LohNominationPlanStatus
  selectionBasis: 'strategy' | 'cold_start'
  targetScore: number
  backdoorChance: number
  /** A credible human replacement suggestion accepted by the current LOH. */
  replacementTargetOverrideId?: string | null
  /** Everyone alive is allowed to play Safety; retained as an audit snapshot. */
  safetyParticipantIds?: string[]
  revealPending?: boolean
  revealed?: boolean
}

/**
 * A true Ambush is planned before nominations: the real target is deliberately
 * kept off the opening block so the LOH can try to name them only after Safety
 * opens a replacement slot. A normal replacement nomination is not an Ambush.
 */
export function isLohAmbushPlan(
  plan: LohNominationPlan | null | undefined
): plan is LohNominationPlan {
  return Boolean(
    plan &&
    plan.strategy === 'backdoor' &&
    plan.targetId.length > 0 &&
    !plan.initialNomineeIds.includes(plan.targetId)
  )
}

const STRATEGIC_TAGS = new Set([
  'alliance',
  'primary_alliance',
  'ride_or_die',
  'romance',
  'bromance',
  'protection',
  'shield',
  'target',
  'rivalry',
  'betrayal',
  'strategic_threat',
  'unreliable',
])
const ALLY_TAGS = new Set([
  'alliance',
  'primary_alliance',
  'ride_or_die',
  'romance',
  'bromance',
  'protection',
  'shield',
])
const HOSTILE_TAGS = new Set(['target', 'rivalry', 'betrayal', 'strategic_threat', 'unreliable'])
const CONCEALMENT_SENSITIVE_ARCHETYPES = new Set([
  'active_floater',
  'strategic_operator',
  'puppet_master',
  'opportunist',
  'double_agent',
])
const ALWAYS_PUSH_ARCHETYPES = new Set(['aggressive_competitor', 'clutch_competitor'])
const REPEAT_PAWN_PENALTY = 12

function hashStringU32(value: string): number {
  let hash = 0x811c9dc5
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193)
  }
  return hash >>> 0
}

function seededUnit(value: string): number {
  return hashStringU32(value) / 0x1_0000_0000
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

export function getAliveLohPlanningPlayers<P extends LohPlanningPlayer>(
  state: LohPlanningState<P>
): P[] {
  return state.players.filter((player) => player.status !== 'evicted' && player.status !== 'jury')
}

function relationshipTags(state: LohPlanningState, fromId: string, toId: string): string[] {
  return state.strategicRelationships?.[fromId]?.[toId]?.tags ?? []
}

function affinity(state: LohPlanningState, fromId: string, toId: string): number {
  return state.strategicRelationships?.[fromId]?.[toId]?.affinity ?? 0
}

function hasAnyTag(tags: readonly string[], vocabulary: ReadonlySet<string>): boolean {
  return tags.some((tag) => vocabulary.has(tag))
}

function isCanonicalSingleLohDay(state: LohPlanningState): boolean {
  if (state.mode === 'survival') return false
  if (state.voxPopuli?.status === 'active') return false
  if (state.cupidArrow?.status === 'active') return false
  if ((state.coLohIds?.length ?? 0) > 1) return false
  if (state.democracia?.active && state.democracia.activatedDay === state.week) return false
  return true
}

export function isCanonicalPlanningDay(state: LohPlanningState): boolean {
  if (!isCanonicalSingleLohDay(state)) return false
  // In Public Mode the opening plan owns the LOH's seats. The game appends the
  // automatic nominee, whose identity must be available to reserve that seat.
  if (
    state.publicModeEnabled &&
    state.doubleEviction?.weekActive !== true &&
    !state.lastHohCompFinisherId
  )
    return false
  if ((state.depressionShock?.activeDay ?? 0) > 0) return false
  return true
}

function competitionStrength<P extends LohPlanningPlayer>(
  player: P,
  adapters: LohPlanningAdapters<P>
): number {
  const read = adapters.competitionRead(player)
  const wins = (player.stats?.lohWins ?? 0) + (player.stats?.posWins ?? 0)
  return clamp(read.perceivedStrength + Math.min(24, wins * 6), 0, 100)
}

function incomingSocialShield(state: LohPlanningState, candidateId: string): number {
  const alive = getAliveLohPlanningPlayers(state).filter((player) => player.id !== candidateId)
  if (alive.length === 0) return 50
  let evidence = 0
  let total = 0
  for (const observer of alive) {
    const entry = state.strategicRelationships?.[observer.id]?.[candidateId]
    if (!entry) continue
    evidence += 1
    const allyBonus = hasAnyTag(entry.tags, ALLY_TAGS) ? 20 : 0
    total += clamp(50 + entry.affinity / 2 + allyBonus, 0, 100)
  }
  return evidence > 0 ? total / evidence : 50
}

function coldStartVulnerability<P extends LohPlanningPlayer>(
  state: LohPlanningState<P>,
  lohId: string,
  candidate: P,
  adapters: LohPlanningAdapters<P>
): number {
  const comp = competitionStrength(candidate, adapters)
  const shield = incomingSocialShield(state, candidate.id)
  const retaliationAffinity = affinity(state, candidate.id, lohId)
  const retaliationRisk = Math.max(0, -retaliationAffinity) * 0.12
  // Cold-start uncertainty applies identically to human and AI contestants.
  return (100 - comp) * 0.68 + (100 - shield) * 0.32 - retaliationRisk
}

function hasStrategicEvidence(
  state: LohPlanningState,
  lohId: string,
  candidates: readonly LohPlanningPlayer[]
): boolean {
  if (state.week > 1 && state.lastWeekNominationRecord) return true
  return candidates.some((candidate) => {
    const entry = state.strategicRelationships?.[lohId]?.[candidate.id]
    const wins = (candidate.stats?.lohWins ?? 0) + (candidate.stats?.posWins ?? 0)
    return Boolean(
      wins > 0 ||
      (entry && (Math.abs(entry.affinity) >= 12 || hasAnyTag(entry.tags, STRATEGIC_TAGS)))
    )
  })
}

function choosePawns<P extends LohPlanningPlayer>(
  state: LohPlanningState<P>,
  lohId: string,
  candidates: readonly P[],
  excludedIds: ReadonlySet<string>,
  count: number,
  adapters: LohPlanningAdapters<P>
): P[] {
  const ranked = candidates
    .filter((candidate) => !excludedIds.has(candidate.id))
    .map((candidate) => {
      const tags = relationshipTags(state, lohId, candidate.id)
      const allyPenalty =
        hasAnyTag(tags, ALLY_TAGS) || affinity(state, lohId, candidate.id) >= 45 ? 80 : 0
      const hostilePenalty = hasAnyTag(tags, HOSTILE_TAGS) ? 18 : 0
      const competitionRead = adapters.competitionRead(candidate)
      // A low/negative target score means "do not target this player"; it must
      // never turn into a positive pawn bonus. Positive target pressure can
      // still discourage using a strategically dangerous player as camouflage.
      const strategicTargetPressure = Math.max(0, adapters.score(lohId, candidate))
      const repeatPawnPenalty = state.lastWeekNominationRecord?.nomineeIds.includes(candidate.id)
        ? REPEAT_PAWN_PENALTY
        : 0
      const utility =
        incomingSocialShield(state, candidate.id) * 0.42 -
        strategicTargetPressure * 0.34 -
        competitionStrength(candidate, adapters) * 0.12 +
        competitionRead.pawnSuitability * 0.65 -
        allyPenalty -
        hostilePenalty -
        repeatPawnPenalty +
        seededUnit(`${state.gameId}:${state.week}:${lohId}:${candidate.id}:pawn`) * 4
      return { candidate, utility }
    })
    .sort((left, right) => right.utility - left.utility)

  const nonAllies = ranked.filter(({ candidate }) => {
    const tags = relationshipTags(state, lohId, candidate.id)
    return !hasAnyTag(tags, ALLY_TAGS) && affinity(state, lohId, candidate.id) < 45
  })
  const ordered = [...nonAllies, ...ranked.filter((entry) => !nonAllies.includes(entry))]
  const result: P[] = []
  for (const entry of ordered) {
    if (result.some((player) => player.id === entry.candidate.id)) continue
    result.push(entry.candidate)
    if (result.length >= count) break
  }
  return result
}

export function calculateLohAmbushChanceFromRead<P extends LohPlanningPlayer>(
  state: LohPlanningState<P>,
  lohId: string,
  target: P,
  targetScore: number,
  secondScore: number,
  adapters: LohPlanningAdapters<P>
): number {
  const aliveCount = getAliveLohPlanningPlayers(state).length
  // An accepted wall deal can become a genuine same-day ambush if the
  // relationship deteriorates enough for the deterministic betrayal read to flip.
  // Final 4 still has no normal replacement structure, so it cannot be an Ambush.
  if (aliveCount <= 4) return 0
  const wallDeal = state.holdTheWallSafetyDeal
  if (
    wallDeal?.week === state.week &&
    wallDeal.promisorId === lohId &&
    wallDeal.beneficiaryId === target.id &&
    getWallDealDisposition(adapters) === 'betray'
  ) {
    return 1
  }
  // Ordinary Ambushes stay disabled on Day 1.
  if (state.week < 2) return 0

  const tags = relationshipTags(state, lohId, target.id)
  const wins = (target.stats?.lohWins ?? 0) + (target.stats?.posWins ?? 0)
  const comp = competitionStrength(target, adapters)
  const hostility = hasAnyTag(tags, HOSTILE_TAGS) || affinity(state, lohId, target.id) <= -30
  const scoreLead = Math.max(0, targetScore - secondScore)

  // Ambush is reserved for a target the LOH has a reason to conceal. The
  // threshold is intentionally broader than before so a clearly emerging
  // threat can qualify before they have already stacked multiple wins.
  const threatSignals = [comp >= 58, wins > 0, hostility, scoreLead >= 28].filter(Boolean).length
  if (threatSignals === 0) return 0

  // Eligible Ambushes should be noticeable across a season without becoming
  // the default nomination strategy. A single credible threat signal starts
  // around one-in-five; multiple independent signals raise confidence.
  let chance = 0.22 + Math.max(0, threatSignals - 1) * 0.05
  if (comp >= 70) chance += 0.1
  if (comp >= 82) chance += 0.07
  chance += Math.min(0.14, wins * 0.06)
  if (hostility) chance += 0.07
  chance += Math.min(0.1, scoreLead / 180)
  chance += Math.min(0.1, Math.max(0, state.week - 2) * 0.025)

  // Everybody plays Safety in this ruleset. Concealment matters most against
  // contestants who may conserve effort when they are not initially exposed.
  const archetype = target.aiGameIdentity?.archetype
  if (archetype && CONCEALMENT_SENSITIVE_ARCHETYPES.has(archetype)) chance += 0.07
  if (archetype && ALWAYS_PUSH_ARCHETYPES.has(archetype)) chance -= 0.05

  return clamp(chance, 0, 0.64)
}

export function buildLohNominationPlanFromRead<P extends LohPlanningPlayer>(
  state: LohPlanningState<P>,
  adapters: LohPlanningAdapters<P>
): LohNominationPlan | null {
  if (!state.lohId || !isCanonicalPlanningDay(state)) return null
  const loh = state.players.find((player) => player.id === state.lohId)
  if (!loh || loh.isUser) return null

  const automaticNomineeId =
    state.publicModeEnabled && state.doubleEviction?.weekActive !== true
      ? state.lastHohCompFinisherId
      : null
  const candidates = getAliveLohPlanningPlayers(state).filter(
    (candidate) => candidate.id !== automaticNomineeId && adapters.canPlanAgainst(loh.id, candidate)
  )
  if (candidates.length < 2) return null

  const strategic = hasStrategicEvidence(state, loh.id, candidates)
  const ranked = candidates
    .map((candidate) => {
      const strategicScore = adapters.score(loh.id, candidate)
      const fallbackScore = coldStartVulnerability(state, loh.id, candidate, adapters)
      const jitter =
        seededUnit(`${state.gameId}:${state.week}:${state.seed}:${loh.id}:${candidate.id}:target`) *
        3
      return {
        candidate,
        strategicScore,
        selectionScore: (strategic ? strategicScore : fallbackScore) + jitter,
      }
    })
    .sort((left, right) => right.selectionScore - left.selectionScore)

  const target = ranked[0].candidate
  const backupTarget = ranked[1]?.candidate ?? null
  const targetScore = ranked[0].strategicScore
  const secondScore = ranked[1]?.strategicScore ?? targetScore
  const backdoorChance = calculateLohAmbushChanceFromRead(
    state,
    loh.id,
    target,
    targetScore,
    secondScore,
    adapters
  )
  const backdoorRoll = seededUnit(
    `${state.gameId}:${state.week}:${state.seed}:${loh.id}:${target.id}:backdoor`
  )
  const isDoubleElimination = state.doubleEviction?.weekActive === true
  let strategy: LohNominationStrategy = backdoorRoll < backdoorChance ? 'backdoor' : 'direct'
  // A concealed target needs one more eligible person than the opening block.
  // If the roster cannot support that, use a direct three-person plan instead.
  if (candidates.length < (isDoubleElimination ? 4 : 3)) strategy = 'direct'
  const nomineeCount = Math.min(
    isDoubleElimination ? 3 : 2,
    Math.max(1, candidates.length - (strategy === 'backdoor' ? 1 : 0))
  )
  const pawnCount = strategy === 'backdoor' ? nomineeCount : Math.max(0, nomineeCount - 1)
  const pawns = choosePawns(state, loh.id, candidates, new Set([target.id]), pawnCount, adapters)

  if (strategy === 'backdoor' && pawns.length < nomineeCount) return null
  if (strategy === 'direct' && pawns.length < pawnCount) return null

  const initialNomineeIds =
    strategy === 'backdoor'
      ? pawns.map((player) => player.id)
      : [target.id, ...pawns.map((player) => player.id)]

  const nomineesByIntent = initialNomineeIds
    .map((id) => ranked.find((entry) => entry.candidate.id === id))
    .filter((entry): entry is (typeof ranked)[number] => Boolean(entry))
    .sort((left, right) => right.selectionScore - left.selectionScore)
  const eliminationPriorityIds = isDoubleElimination
    ? strategy === 'backdoor'
      ? [
          target.id,
          nomineesByIntent.find((entry) => entry.candidate.id !== target.id)?.candidate.id,
        ].filter((id): id is string => Boolean(id))
      : nomineesByIntent.slice(0, 2).map((entry) => entry.candidate.id)
    : [target.id]
  const preferredSurvivorId = isDoubleElimination
    ? ([...nomineesByIntent]
        .reverse()
        .find((entry) => !eliminationPriorityIds.includes(entry.candidate.id))?.candidate.id ??
      null)
    : null
  const replacementTargetId =
    strategy === 'backdoor'
      ? target.id
      : (ranked.find((entry) => !initialNomineeIds.includes(entry.candidate.id))?.candidate.id ??
        null)

  return {
    week: state.week,
    lohId: loh.id,
    revision: 1,
    openingIntent: { targetId: target.id, nomineeIds: [...initialNomineeIds], strategy },
    isDoubleElimination,
    targetId: target.id,
    backupTargetId: backupTarget?.id ?? null,
    pawnIds: pawns.map((player) => player.id),
    initialNomineeIds,
    eliminationPriorityIds,
    preferredSurvivorId,
    replacementTargetId,
    strategy,
    status: 'planned',
    selectionBasis: strategic ? 'strategy' : 'cold_start',
    targetScore,
    backdoorChance,
  }
}

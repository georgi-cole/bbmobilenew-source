import { getStrategicAllianceDecisionRead } from '../../src/ai/competition/allianceMinigameStrategy'
import { updateCompetitionSeasonStateByPlayerId } from '../../src/ai/competition/competitionSeasonUpdate'
import { canonicalSocialPlanFromRead } from '../../src/ai/lohSafetyIntent'
import { getAiThreatScoreFromRead } from '../../src/ai/nominationScoring'
import {
  decideAiSafetyUseFromRead,
  getCurrentLohSafetyAdviceFromRead,
  getRecordedSafetySaveChoices,
  getSafetyRelationshipBreakdownFromRead,
  pickSafetySaveTargetFromRead,
  SAFETY_DECISION_REASONS,
  type LohSafetyAdvice,
  type SafetySaveChoice,
} from '../../src/ai/safetyDecision'
import {
  getStrategicReplacementNomineeBreakdownFromRead,
  pickStrategicReplacementNomineeFromRead,
  selectOrdinarySafetyReplacementCandidates,
} from '../../src/ai/safetyReplacement'
import { LIVE_VOTE_PITCHES_TEXT } from '../../src/constants/tvEvents'
import type { LiveAuthoritySnapshot, LiveSocialCommand } from '../../src/live/authority'
import {
  buildRpsCompetitionResult,
  type RpsCompetitionResult,
} from '../../src/minigames/socialChallenges/rps/result'
import {
  HANDS,
  advanceTournament,
  canBuyLife,
  createTournament,
  defaultWager,
  playShowdown,
  playWagerWave,
  roundRobinWaves,
  wagerLimits,
  type Hand,
  type Tournament,
} from '../../src/minigames/socialChallenges/rps/rules'
import { socialPreference } from '../../src/minigames/socialChallenges/sharedCore'
import { recordRealityCeremonyOutcome } from '../../src/social/reality/ceremonies'
import { getCanonicalRelationshipTags } from '../../src/social/relationshipSemantics'
import { advanceClassicGameSeed } from '../../src/store/classicNominationEntry'
import { mulberry32 } from '../../src/store/rng'
import {
  LIVE_NOMINATION_PROFILE,
  LIVE_NOMINATION_SCHEMA,
  assertLiveNominationState,
  getLiveClassicDecisionReads,
  hasLiveClassicPendingWork,
  maintainLiveClassicAlliances,
  type LiveClassicPlayerRead,
  type LiveNominationRejection,
  type LiveNominationState,
} from './nominationAuthority'
import {
  deriveLiveOpeningEnergySpend,
  grantLiveExplicitSafetySaveResources,
  grantLiveInitialNominationResources,
  grantLiveReplacementResources,
  grantLiveSafetyCompetitionResources,
  grantLiveSecondWindResources,
} from './safetyResources'

export const LIVE_SAFETY_SCHEMA = 'live-classic-safety/1' as const
export const LIVE_SAFETY_PROFILE = 'classic-day1-safety-paused-schedulers/1' as const
const phases = [
  'nomination_results',
  'pos_comp_announcement',
  'pos_comp',
  'pos_results',
  'pos_ceremony',
  'pos_ceremony_results',
  'social_2',
] as const
export type LiveSafetyPhase = (typeof phases)[number]

export interface LiveSafetyBroadcast {
  id: string
  text: string
  type: 'game' | 'social'
  phase: 'nominations' | LiveSafetyPhase
  templateId: string
  resolved?: boolean
}

/** Fresh eight-contestant ordinary Classic only. This is not a general save importer. */
export interface LiveSafetyState extends Omit<
  LiveNominationState,
  'schema' | 'profile' | 'phase' | 'players' | 'broadcasts'
> {
  schema: typeof LIVE_SAFETY_SCHEMA
  profile: typeof LIVE_SAFETY_PROFILE
  phase: LiveSafetyPhase
  players: LiveClassicPlayerRead[]
  broadcasts: LiveSafetyBroadcast[]
  strategicCheckpoints: 'PAUSED_EMPTY'
  posWinnerId: string | null
  povSavedId: string | null
  /** Private scorer provenance, omitted from the public Safety view. */
  safetySaveChoices?: SafetySaveChoice[]
  povProtectedIds: string[]
  replacementNomineeIds: string[]
  replacementNeeded: boolean
  awaitingPovDecision: boolean
  awaitingPovSaveTarget: boolean
  aiReplacementStep: 0 | 1 | 2
  aiReplacementWaiting: false
  lohSafetyAdvice: LohSafetyAdvice | null
  openingEnergySpend: Record<string, number>
  competition: {
    id: string
    minigameKey: 'rockPaperScissors'
    tournament: Tournament
    result: RpsCompetitionResult | null
  } | null
}

export type LiveSafetyCompetitionInput =
  | { challengeId: string; kind: 'choose'; hand: Hand; wager?: number; buyLife?: boolean }
  | { challengeId: string; kind: 'advance' }
export type LiveSafetyDecisionInput =
  | { kind: 'use'; use: boolean }
  | { kind: 'save' | 'replace'; targetId: string }
export type LiveSafetyResult =
  | { status: 'applied'; gameplay: LiveSafetyState; authority: LiveAuthoritySnapshot }
  | { status: 'rejected'; reason: LiveNominationRejection }

function equalIds(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((id, index) => id === right[index])
}

function rolesFor(game: LiveSafetyState, player: LiveClassicPlayerRead): string[] {
  // Matches humanFlow: the historical holder remains a power holder after the badge expires.
  return [
    ...new Set([
      player.status,
      ...(player.id === game.lohId ? ['loh'] : []),
      ...(player.id === game.posWinnerId ? ['pos'] : []),
    ]),
  ]
}

function syncAuthority(game: LiveSafetyState, authority: LiveAuthoritySnapshot): void {
  authority.context.phase = game.phase
  authority.context.activeActorIds = game.players.map((player) => player.id)
  authority.context.atRiskActorIds = [...game.nomineeIds]
  authority.context.powerHolderIds = [game.lohId, ...(game.posWinnerId ? [game.posWinnerId] : [])]
  delete authority.context.nominationLeaderId
  authority.context.rolesByActor = Object.fromEntries(
    game.players.map((player) => [player.id, rolesFor(game, player)])
  )
  for (const player of game.players) authority.actors[player.id].roles = rolesFor(game, player)
}

function expectedStatus(game: LiveSafetyState, id: string): LiveClassicPlayerRead['status'] {
  const badge = id === game.posWinnerId && game.phase !== 'social_2'
  if (id === game.lohId) return badge ? 'loh+pos' : 'loh'
  if (game.nomineeIds.includes(id)) return badge ? 'nominated+pos' : 'nominated'
  return badge ? 'pos' : 'active'
}

function eligibleReplacements(game: LiveSafetyState) {
  return selectOrdinarySafetyReplacementCandidates({
    players: game.players,
    lohId: game.lohId,
    holderId: game.posWinnerId,
    nomineeIds: game.nomineeIds,
    savedId: game.povSavedId,
    protectedIds: game.povProtectedIds,
  })
}

function validIdList(value: unknown, ids: readonly string[], max: number): value is string[] {
  return (
    Array.isArray(value) &&
    value.length <= max &&
    new Set(value).size === value.length &&
    value.every((id) => typeof id === 'string' && ids.includes(id))
  )
}

/** Rejects unsupported twists, active schedulers, forged status and inconsistent stored results. */
export function assertLiveSafetyState(
  game: LiveSafetyState,
  authority: LiveAuthoritySnapshot
): void {
  const fail = (): never => {
    throw new Error('Unsupported or inconsistent LIVE Safety state')
  }
  const allowed = new Set([
    'schema',
    'profile',
    'gameId',
    'week',
    'phase',
    'seed',
    'lohId',
    'players',
    'nomineeIds',
    'awaitingNominations',
    'pendingNarration',
    'weekendsEnabledForSeason',
    'publicModeEnabled',
    'schedulers',
    'lohNominationPlan',
    'currentWeekNominationRecord',
    'broadcasts',
    'decisionReasons',
    'strategicCheckpoints',
    'posWinnerId',
    'povSavedId',
    'safetySaveChoices',
    'povProtectedIds',
    'replacementNomineeIds',
    'replacementNeeded',
    'awaitingPovDecision',
    'awaitingPovSaveTarget',
    'aiReplacementStep',
    'aiReplacementWaiting',
    'lohSafetyAdvice',
    'openingEnergySpend',
    'competition',
  ])
  if (
    !game ||
    Object.keys(game).some((key) => !allowed.has(key)) ||
    game.schema !== LIVE_SAFETY_SCHEMA ||
    game.profile !== LIVE_SAFETY_PROFILE ||
    !phases.includes(game.phase) ||
    game.strategicCheckpoints !== 'PAUSED_EMPTY' ||
    game.awaitingNominations !== false ||
    !Array.isArray(game.players) ||
    game.players.length !== 8 ||
    game.aiReplacementWaiting !== false ||
    ![0, 1, 2].includes(game.aiReplacementStep) ||
    [game.replacementNeeded, game.awaitingPovDecision, game.awaitingPovSaveTarget].some(
      (value) => typeof value !== 'boolean'
    ) ||
    !game.currentWeekNominationRecord
  )
    fail()
  const ids = game.players.map((player) => player.id)
  const original = game.currentWeekNominationRecord!.nomineeIds
  if (
    !validIdList(original, ids, 2) ||
    original.length !== 2 ||
    !validIdList(game.nomineeIds, ids, 2) ||
    game.nomineeIds.length < 1 ||
    game.nomineeIds.includes(game.lohId) ||
    !validIdList(game.povProtectedIds, original, 1) ||
    !validIdList(game.replacementNomineeIds, ids, 1) ||
    (game.posWinnerId !== null && !ids.includes(game.posWinnerId)) ||
    (game.povSavedId !== null && !game.povProtectedIds.includes(game.povSavedId)) ||
    game.povProtectedIds.some((id) => game.nomineeIds.includes(id)) ||
    game.replacementNomineeIds.some((id) => !game.nomineeIds.includes(id) || original.includes(id))
  )
    fail()
  if (
    game.safetySaveChoices !== undefined &&
    (!Array.isArray(game.safetySaveChoices) ||
      game.safetySaveChoices.length !== 1 ||
      !game.safetySaveChoices.every(
        (choice) =>
          choice &&
          Object.keys(choice).sort().join(',') === 'actorId,day,reason,targetId' &&
          choice.day === game.week &&
          choice.actorId === game.posWinnerId &&
          choice.actorId !== authority.humanActorId &&
          game.povProtectedIds.includes(choice.targetId) &&
          SAFETY_DECISION_REASONS.includes(choice.reason)
      ))
  )
    fail()
  if (
    !equalIds(game.nomineeIds, [
      ...original.filter((id) => !game.povProtectedIds.includes(id)),
      ...game.nomineeIds.filter((id) => !original.includes(id)),
    ]) ||
    (game.nomineeIds.some((id) => !original.includes(id)) && game.povProtectedIds.length !== 1) ||
    (game.povProtectedIds.length > 0 && game.nomineeIds.includes(game.posWinnerId ?? ''))
  )
    fail()
  if (
    !game.openingEnergySpend ||
    Object.keys(game.openingEnergySpend).some((id) => !ids.includes(id)) ||
    Object.values(game.openingEnergySpend).some((spent) => !Number.isFinite(spent) || spent < 0)
  )
    fail()
  if (
    authority.context.phase !== game.phase ||
    !equalIds(authority.context.atRiskActorIds, game.nomineeIds) ||
    !equalIds(authority.context.powerHolderIds, [
      game.lohId,
      ...(game.posWinnerId ? [game.posWinnerId] : []),
    ]) ||
    authority.context.nominationLeaderId !== undefined
  )
    fail()
  for (const player of game.players) {
    const actor = authority.actors[player.id]
    if (
      player.status !== expectedStatus(game, player.id) ||
      !actor ||
      !equalIds(actor.roles, rolesFor(game, player)) ||
      !equalIds(authority.context.rolesByActor[player.id] ?? [], actor.roles) ||
      Object.values(actor.resources).some((value) => !Number.isFinite(value) || value < 0)
    )
      fail()
    if (
      player.stats.gamePRs &&
      (Object.keys(player.stats.gamePRs).some((key) => key !== 'rockPaperScissors') ||
        Object.values(player.stats.gamePRs).some(
          (value) => !Number.isSafeInteger(value) || value < 1 || value > 8
        ))
    )
      fail()
  }
  const awaiting =
    Number(game.awaitingPovDecision) +
    Number(game.awaitingPovSaveTarget) +
    Number(game.replacementNeeded) +
    Number(game.aiReplacementStep > 0)
  if (
    awaiting > 1 ||
    (awaiting > 0 && game.phase !== 'pos_ceremony_results') ||
    ((game.awaitingPovDecision || game.awaitingPovSaveTarget) &&
      (game.posWinnerId !== authority.humanActorId || game.povProtectedIds.length !== 0)) ||
    (game.replacementNeeded && game.lohId !== authority.humanActorId) ||
    (game.aiReplacementStep > 0 && game.lohId === authority.humanActorId) ||
    (game.replacementNeeded || game.aiReplacementStep > 0) !== (game.nomineeIds.length === 1) ||
    (game.phase === 'social_2' && (awaiting > 0 || game.nomineeIds.length !== 2))
  )
    fail()
  const phaseIndex = phases.indexOf(game.phase)
  if (
    phaseIndex >= 3 !== (game.posWinnerId !== null) ||
    (phaseIndex < 5 &&
      (game.povSavedId !== null ||
        game.povProtectedIds.length > 0 ||
        game.replacementNomineeIds.length > 0))
  )
    fail()
  const plan = game.lohNominationPlan
  if (
    plan &&
    (plan.strategy !== 'direct' ||
      plan.status !== 'initial_block_set' ||
      plan.revealPending === true ||
      plan.revealed === true ||
      !equalIds(plan.initialNomineeIds, original) ||
      (plan.safetyParticipantIds && !equalIds(plan.safetyParticipantIds, ids)))
  )
    fail()
  // Reuse the pinned profile's structural, identity, actor and no-romance checks.
  // Only phase-local fields are projected back to the original, immutable block.
  const basePlayers = game.players.map((player) => ({
    ...player,
    status:
      player.id === game.lohId
        ? ('loh' as const)
        : original.includes(player.id)
          ? ('nominated' as const)
          : ('active' as const),
  }))
  const baseActors = Object.fromEntries(
    Object.entries(authority.actors).map(([id, actor]) => [
      id,
      {
        ...actor,
        roles: [
          'active',
          ...(id === game.lohId ? ['loh'] : []),
          ...(original.includes(id) ? ['nominated'] : []),
        ],
      },
    ])
  )
  const base: LiveNominationState = {
    schema: LIVE_NOMINATION_SCHEMA,
    profile: LIVE_NOMINATION_PROFILE,
    gameId: game.gameId,
    week: game.week,
    phase: 'nomination_results',
    seed: game.seed,
    lohId: game.lohId,
    players: basePlayers,
    nomineeIds: [...original],
    awaitingNominations: false,
    pendingNarration: game.pendingNarration,
    weekendsEnabledForSeason: game.weekendsEnabledForSeason,
    publicModeEnabled: game.publicModeEnabled,
    schedulers: game.schedulers,
    lohNominationPlan: plan ? { ...plan, status: 'initial_block_set' } : null,
    currentWeekNominationRecord: game.currentWeekNominationRecord,
    broadcasts: [],
    decisionReasons: game.decisionReasons,
  }
  assertLiveNominationState(base, {
    ...authority,
    actors: baseActors,
    context: {
      ...authority.context,
      phase: 'nomination_results',
      atRiskActorIds: [...original],
      powerHolderIds: [game.lohId],
      rolesByActor: Object.fromEntries(
        Object.entries(baseActors).map(([id, actor]) => [id, actor.roles])
      ),
    },
  })
  if (
    !Array.isArray(game.broadcasts) ||
    game.broadcasts.length > 24 ||
    new Set(game.broadcasts.map((event) => event.id)).size !== game.broadcasts.length ||
    game.broadcasts.some(
      (event) =>
        Object.keys(event).some(
          (key) => !['id', 'text', 'type', 'phase', 'templateId', 'resolved'].includes(key)
        ) ||
        !event.id.startsWith(`${game.gameId}:1:`) ||
        !['game', 'social'].includes(event.type) ||
        !['nominations', ...phases].includes(event.phase) ||
        typeof event.text !== 'string' ||
        event.text.length > 600 ||
        typeof event.templateId !== 'string' ||
        event.templateId.length > 100 ||
        (event.resolved !== undefined && typeof event.resolved !== 'boolean')
    )
  )
    fail()
  // Ambush narration/reveal acknowledgements require a separate profile.
  if (game.lohSafetyAdvice !== null) fail()
  if (phaseIndex < 2) {
    if (game.competition !== null) fail()
    return
  }
  const competition = game.competition!
  if (
    !competition ||
    Object.keys(competition).some(
      (key) => !['id', 'minigameKey', 'tournament', 'result'].includes(key)
    ) ||
    competition.id !== `${game.gameId}:1:rockPaperScissors` ||
    competition.minigameKey !== 'rockPaperScissors'
  )
    fail()
  const tournament = competition.tournament
  if (
    !tournament ||
    Object.keys(tournament).some(
      (key) =>
        ![
          'seed',
          'ids',
          'phase',
          'waves',
          'wave',
          'pairs',
          'bankrolls',
          'lives',
          'wins',
          'losses',
          'eliminated',
          'results',
          'showdownRound',
          'showdownContenders',
          'showdownAdvances',
          'champion',
        ].includes(key)
    ) ||
    !equalIds(tournament.ids, ids) ||
    !Number.isInteger(tournament.seed) ||
    !['wager', 'duel-reveal', 'showdown', 'showdown-reveal', 'finished'].includes(
      tournament.phase
    ) ||
    !Number.isSafeInteger(tournament.wave) ||
    tournament.wave < 0 ||
    tournament.wave >= ids.length - 1 ||
    !Number.isSafeInteger(tournament.showdownRound) ||
    tournament.showdownRound < 0 ||
    !Array.isArray(tournament.waves) ||
    tournament.waves.length !== ids.length - 1 ||
    !Array.isArray(tournament.pairs) ||
    tournament.pairs.some((pair) => !validIdList(pair, ids, 2) || pair.length !== 2) ||
    new Set(tournament.pairs.flat()).size !== tournament.pairs.length * 2 ||
    !validIdList(tournament.showdownContenders, ids, 8) ||
    !validIdList(tournament.showdownAdvances, ids, 8)
  )
    fail()
  for (const values of [tournament.bankrolls, tournament.lives, tournament.wins, tournament.losses])
    if (
      !values ||
      !equalIds(Object.keys(values), ids) ||
      Object.values(values).some((value) => !Number.isSafeInteger(value) || value < 0)
    )
      fail()
  assertTournamentDetails(tournament, game, fail)
  if (
    phaseIndex >= 3 !== (tournament.phase === 'finished') ||
    (tournament.phase === 'finished' &&
      (tournament.champion !== game.posWinnerId ||
        JSON.stringify(competition.result) !==
          JSON.stringify(buildRpsCompetitionResult(tournament, authority.humanActorId)))) ||
    (tournament.phase !== 'finished' &&
      (competition.result !== null || tournament.champion !== null))
  )
    fail()
}

/** Validate every nested public field before projection, including persisted partial rounds. */
function assertTournamentDetails(
  tournament: Tournament,
  game: LiveSafetyState,
  fail: () => never
): void {
  const ids = game.players.map((player) => player.id)
  const exactMap = (
    value: unknown,
    keys: readonly string[],
    valid: (entry: unknown) => boolean
  ): boolean =>
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    equalIds(Object.keys(value), keys) &&
    Object.values(value).every(valid)
  const integer = (value: unknown): boolean =>
    typeof value === 'number' && Number.isSafeInteger(value)
  const nonnegative = (value: unknown): boolean => integer(value) && (value as number) >= 0
  if (
    tournament.seed === undefined ||
    tournament.seed < 0 ||
    tournament.seed > 0xffffffff ||
    ((game.phase === 'pos_comp' || game.phase === 'pos_results') &&
      tournament.seed !== game.seed) ||
    JSON.stringify(tournament.waves) !== JSON.stringify(roundRobinWaves(ids, tournament.seed)) ||
    !Array.isArray(tournament.eliminated) ||
    tournament.eliminated.length > ids.length ||
    tournament.eliminated.some(
      (group) => !validIdList(group, ids, ids.length) || group.length === 0
    ) ||
    !validIdList(tournament.eliminated.flat(), ids, ids.length) ||
    !equalIds(
      [...tournament.eliminated.flat()].sort(),
      ids.filter((id) => tournament.lives[id] === 0).sort()
    ) ||
    Object.values(tournament.lives).some((value) => value > 3) ||
    !Array.isArray(tournament.results) ||
    tournament.results.length > 4
  )
    fail()
  const reveal = tournament.phase === 'duel-reveal' || tournament.phase === 'showdown-reveal'
  if (
    (reveal &&
      (tournament.pairs.length === 0 || tournament.results.length !== tournament.pairs.length)) ||
    (!reveal && tournament.results.length !== 0) ||
    (tournament.phase === 'finished' && tournament.pairs.length !== 0) ||
    (tournament.phase === 'wager' &&
      (!equalIds(
        tournament.pairs.flat(),
        tournament.waves[tournament.wave]
          .filter((pair) => pair.every((id) => tournament.lives[id] > 0))
          .flat()
      ) ||
        tournament.pairs.length === 0)) ||
    (tournament.phase === 'showdown' &&
      (tournament.pairs.length === 0 ||
        tournament.pairs.flat().some((id) => !tournament.showdownContenders.includes(id)))) ||
    (tournament.phase === 'duel-reveal' &&
      tournament.pairs.some(
        (pair) => !tournament.waves[tournament.wave].some((expected) => equalIds(pair, expected))
      ))
  )
    fail()
  for (const [index, result] of tournament.results.entries()) {
    if (
      !result ||
      Object.keys(result).some(
        (key) =>
          ![
            'pair',
            'hands',
            'winner',
            'loser',
            'wagers',
            'bankrollChanges',
            'lifePurchases',
            'loot',
            'knockout',
          ].includes(key)
      ) ||
      !validIdList(result.pair, ids, 2) ||
      result.pair.length !== 2 ||
      !equalIds(result.pair, tournament.pairs[index]) ||
      !Array.isArray(result.hands) ||
      result.hands.length !== 2 ||
      result.hands.some((hand) => !HANDS.includes(hand)) ||
      !exactMap(result.wagers, result.pair, nonnegative) ||
      !exactMap(result.bankrollChanges, result.pair, integer) ||
      !exactMap(result.lifePurchases, result.pair, (value) => typeof value === 'boolean') ||
      !nonnegative(result.loot) ||
      typeof result.knockout !== 'boolean'
    )
      fail()
    const beats: Record<Hand, Hand> = { rock: 'scissors', paper: 'rock', scissors: 'paper' }
    const draw = result.hands[0] === result.hands[1]
    const firstWins = beats[result.hands[0]] === result.hands[1]
    if (
      result.winner !== (draw ? null : result.pair[firstWins ? 0 : 1]) ||
      result.loser !== (draw ? null : result.pair[firstWins ? 1 : 0])
    )
      fail()
  }
}

function guarded(
  game: LiveSafetyState,
  authority: LiveAuthoritySnapshot
): LiveNominationRejection | null {
  try {
    assertLiveSafetyState(game, authority)
  } catch {
    return 'unsupported_snapshot'
  }
  if (authority.controllerMode === 'SIMULATED_LOCAL') return 'local_controller'
  if (hasLiveClassicPendingWork(game, authority)) return 'pending_work'
  return null
}

function broadcast(
  game: LiveSafetyState,
  templateId: string,
  text: string,
  type: 'game' | 'social' = 'game',
  phase: LiveSafetyBroadcast['phase'] = game.phase
): void {
  game.broadcasts.push({
    id: `${game.gameId}:1:${templateId}`,
    templateId,
    text,
    type,
    phase,
  })
}

function finish(
  game: LiveSafetyState,
  authority: LiveAuthoritySnapshot,
  maintain = false
): LiveSafetyResult {
  syncAuthority(game, authority)
  if (maintain) maintainLiveClassicAlliances(game, authority)
  authority.revision += 1
  assertLiveSafetyState(game, authority)
  return { status: 'applied', gameplay: game, authority }
}

/** Explicit transactional v2 promotion. Reads never migrate or grant rewards. */
export function beginLiveSafety(
  nomination: LiveNominationState,
  authority: LiveAuthoritySnapshot
): LiveSafetyResult {
  try {
    assertLiveNominationState(nomination, authority)
  } catch {
    return { status: 'rejected', reason: 'unsupported_snapshot' }
  }
  if (authority.controllerMode === 'SIMULATED_LOCAL')
    return { status: 'rejected', reason: 'local_controller' }
  if (hasLiveClassicPendingWork(nomination, authority))
    return { status: 'rejected', reason: 'pending_work' }
  if (nomination.phase !== 'nomination_results' || nomination.awaitingNominations)
    return { status: 'rejected', reason: 'closed_window' }
  if (
    nomination.players.length !== 8 ||
    (nomination.lohNominationPlan &&
      (nomination.lohNominationPlan.strategy !== 'direct' ||
        nomination.lohNominationPlan.revealPending === true ||
        nomination.lohNominationPlan.revealed === true))
  )
    return { status: 'rejected', reason: 'unsupported_snapshot' }
  const game: LiveSafetyState = {
    ...structuredClone(nomination),
    schema: LIVE_SAFETY_SCHEMA,
    profile: LIVE_SAFETY_PROFILE,
    phase: 'nomination_results',
    strategicCheckpoints: 'PAUSED_EMPTY',
    posWinnerId: null,
    povSavedId: null,
    povProtectedIds: [],
    replacementNomineeIds: [],
    replacementNeeded: false,
    awaitingPovDecision: false,
    awaitingPovSaveTarget: false,
    aiReplacementStep: 0,
    aiReplacementWaiting: false,
    lohSafetyAdvice: null,
    openingEnergySpend: deriveLiveOpeningEnergySpend(authority),
    competition: null,
  }
  const nextAuthority = structuredClone(authority)
  // v2 stopped at nominations before browser event-resource policy; apply exactly once on promotion.
  grantLiveInitialNominationResources(nextAuthority, game.nomineeIds)
  return finish(game, nextAuthority, false)
}

function safetyReads(game: LiveSafetyState, authority: LiveAuthoritySnapshot) {
  const reads = getLiveClassicDecisionReads(game, authority)
  const safetyScore = (candidate: LiveClassicPlayerRead) => {
    const holderId = game.posWinnerId!
    const relationship = reads.relationships[holderId]?.[candidate.id]
    const socialRead = reads.threats[holderId]?.[candidate.id]
    return getSafetyRelationshipBreakdownFromRead({
      threat: getAiThreatScoreFromRead({
        competitionThreatBonus: reads.competitionRead(candidate).threatBonus,
        observedSocialThreat: socialRead?.score,
        isCurrentLoh: candidate.id === game.lohId,
        hasLohStatus: candidate.status === 'loh' || candidate.status === 'loh+pos',
        ...candidate.stats,
      }),
      socialRead,
      relationship,
      allianceRead: getStrategicAllianceDecisionRead(
        reads.alliances,
        holderId,
        candidate.id,
        relationship
      ),
      hasStrategicAlliances: true,
      competitionRead: reads.competitionRead(candidate),
      knownJealousy: {
        contribution: 0,
        partnerId: null,
        evidenceDay: null,
        confidence: 0,
        source: null,
      },
      dramaSocialMode: true,
      holderIdentity: game.players.find((player) => player.id === holderId)?.aiGameIdentity,
      isBella: candidate.id === 'bella',
    })
  }
  const replacementScore = (candidate: LiveClassicPlayerRead, randomDraw: number) => {
    const relationship = reads.relationships[game.lohId]?.[candidate.id]
    return getStrategicReplacementNomineeBreakdownFromRead({
      nomination: reads.breakdown(game.lohId, candidate),
      relationshipTags: relationship?.tags ?? [],
      allianceRead: getStrategicAllianceDecisionRead(
        reads.alliances,
        game.lohId,
        candidate.id,
        relationship
      ),
      isLohDecision: true,
      nominationPlan: game.lohNominationPlan,
      canonicalSocialBackupId: game.lohNominationPlan
        ? canonicalSocialPlanFromRead(game, game.lohNominationPlan).backupTargetId
        : null,
      candidateId: candidate.id,
      randomDraw,
    })
  }
  return { ...reads, safetyScore, replacementScore }
}

function recordSafety(game: LiveSafetyState, authority: LiveAuthoritySnapshot): void {
  const original = game.currentWeekNominationRecord!.nomineeIds
  const saved = original.filter((id) => game.povProtectedIds.includes(id))
  const reads = getLiveClassicDecisionReads(game, authority)
  recordRealityCeremonyOutcome(authority.domain, {
    kind: saved.length ? 'SAFETY_USED' : 'SAFETY_DECLINED',
    day: 1,
    phase: game.phase,
    actorId: game.posWinnerId!,
    targetIds: saved.length ? saved : [...original],
    witnessIds: [...authority.context.activeActorIds],
    safetyEligibleTargetIds: [...original],
    safetyDecisionComplete: true,
    safetySaveChoices: getRecordedSafetySaveChoices(game, game.posWinnerId, saved, game.week),
    automaticTargetIds: [],
    nominationStage: 'INITIAL_NOMINATION',
    acceptedPromiseTargetIds: [],
    relationshipTagsByTarget: Object.fromEntries(
      game.players.map((player) => [
        player.id,
        [
          ...getCanonicalRelationshipTags({
            reality: authority.domain,
            relationships: reads.relationships,
            actorId: game.posWinnerId!,
            targetId: player.id,
          }),
        ],
      ])
    ),
    reason: saved.length
      ? 'The Power of Safety changed the nominations.'
      : 'The Power of Safety was not used.',
    publicEligible: false,
  })
}

function saveNominee(game: LiveSafetyState, targetId: string): void {
  game.nomineeIds = game.nomineeIds.filter((id) => id !== targetId)
  game.povSavedId = targetId
  game.povProtectedIds = [targetId]
  game.players.find((player) => player.id === targetId)!.status =
    targetId === game.posWinnerId ? 'pos' : 'active'
}

function replacementPending(game: LiveSafetyState, authority: LiveAuthoritySnapshot): void {
  if (game.lohId === authority.humanActorId) game.replacementNeeded = true
  else game.aiReplacementStep = 1
}

function enterCeremonyResult(game: LiveSafetyState, authority: LiveAuthoritySnapshot): void {
  const holder = game.players.find((player) => player.id === game.posWinnerId)!
  const loh = game.players.find((player) => player.id === game.lohId)!
  if (game.nomineeIds.includes(holder.id)) {
    saveNominee(game, holder.id)
    if (!holder.isUser) {
      game.safetySaveChoices = [
        { day: game.week, actorId: holder.id, targetId: holder.id, reason: 'self_preservation' },
      ]
    }
    const plural = holder.name.includes('&')
    broadcast(
      game,
      'safety.self-save',
      `${holder.name} ${plural ? 'have' : 'has'} decided to use the Power of Safety on ${plural ? 'themselves' : 'themself'}. ${loh.name} must now name a backup nominee.`
    )
    replacementPending(game, authority)
    if (game.replacementNeeded)
      broadcast(game, 'safety.selecting', `${loh.name} is selecting a backup nominee...`)
  } else if (holder.isUser) {
    game.awaitingPovDecision = true
    broadcast(game, 'safety.choose', `${holder.name}, will you use the Power of Safety? ⚡`)
  } else {
    const reads = safetyReads(game, authority)
    const nominees = game.players.filter((player) => game.nomineeIds.includes(player.id))
    const input = {
      seed: game.seed,
      week: game.week,
      lohId: game.lohId,
      holderId: holder.id,
      nomineeIds: nominees.map((player) => player.id),
      lohSafetyAdvice: game.lohSafetyAdvice,
      eligibleReplacementIds: eligibleReplacements(game).map((player) => player.id),
      voxPopuliActive: false,
      hasBellaNominee: nominees.some((player) => player.id === 'bella'),
    }
    const decision = decideAiSafetyUseFromRead(input, {
      safetyScore: (id) =>
        reads.safetyScore(game.players.find((player) => player.id === id)!).total,
      nominationScore: (id) =>
        reads.breakdown(holder.id, game.players.find((player) => player.id === id)!).total,
      relationship: (id) => reads.relationships[holder.id]?.[id],
    })
    const choice = decision.usePower
      ? pickSafetySaveTargetFromRead(
          { nominees, advice: getCurrentLohSafetyAdviceFromRead(input) },
          mulberry32(game.seed),
          reads.safetyScore
        )
      : null
    if (choice?.chosen) {
      const { chosen, reason } = choice
      saveNominee(game, chosen.id)
      if (reason)
        game.safetySaveChoices = [
          { day: game.week, actorId: holder.id, targetId: chosen.id, reason },
        ]
      broadcast(
        game,
        'safety.used',
        `${holder.name} used the Power of Safety on ${chosen.name}. ⚡`
      )
      replacementPending(game, authority)
    } else
      broadcast(
        game,
        'safety.declined',
        `${holder.name} has decided not to use the Power of Safety. ⚡`
      )
  }
}

function commitReplacement(
  game: LiveSafetyState,
  authority: LiveAuthoritySnapshot,
  baseId: string,
  human: boolean
): void {
  const legal = eligibleReplacements(game).map((player) => player.id)
  const chosenId = baseId
  game.nomineeIds.push(chosenId)
  // Ordinary staged AI replacement only appends to the live block in Classic.
  // Human choice additionally populates this history field.
  game.replacementNomineeIds = human ? [chosenId] : []
  const chosen = game.players.find((player) => player.id === chosenId)!
  chosen.status = 'nominated'
  chosen.stats.timesNominated += 1
  game.replacementNeeded = false
  game.aiReplacementStep = 0
  if (human) game.povSavedId = null
  // On game/advance the browser's inner alliance maintenance precedes the
  // outer replacement ceremony. Explicit human decisions do not run it.
  if (!human) {
    syncAuthority(game, authority)
    maintainLiveClassicAlliances(game, authority)
  }
  const reads = getLiveClassicDecisionReads(game, authority)
  const relationshipTagsByTarget = Object.fromEntries(
    game.players.map((player) => [
      player.id,
      [
        ...getCanonicalRelationshipTags({
          reality: authority.domain,
          relationships: reads.relationships,
          actorId: game.lohId,
          targetId: player.id,
        }),
      ],
    ])
  )
  const lohName = game.players.find((player) => player.id === game.lohId)!.name
  broadcast(game, 'safety.replacement', `${lohName} named ${chosen.name} as the backup nominee. 🎯`)
  grantLiveReplacementResources(authority, chosenId)
  recordRealityCeremonyOutcome(authority.domain, {
    kind: 'NOMINATIONS_LOCKED',
    day: 1,
    phase: game.phase,
    actorId: game.lohId,
    targetIds: [chosenId],
    witnessIds: [...authority.context.activeActorIds],
    reason: 'A replacement nominee was selected.',
    tags: ['replacement_nominee'],
    eligibleAlternativeIds: legal.filter((id) => id !== chosenId),
    automaticTargetIds: [],
    nominationStage: 'REPLACEMENT',
    relationshipTagsByTarget,
    acceptedPromiseTargetIds: [],
    publicEligible: false,
  })
}

/** Caller owns authenticated access, closed-window gates, replay and the atomic store write. */
export function advanceLiveSafety(
  gameplay: LiveSafetyState,
  authority: LiveAuthoritySnapshot
): LiveSafetyResult {
  const blocked = guarded(gameplay, authority)
  if (blocked) return { status: 'rejected', reason: blocked }
  if (gameplay.phase === 'social_2') return { status: 'rejected', reason: 'closed_window' }
  if (
    gameplay.phase === 'pos_comp' ||
    gameplay.awaitingPovDecision ||
    gameplay.awaitingPovSaveTarget ||
    gameplay.replacementNeeded
  )
    return { status: 'rejected', reason: 'pending_work' }
  const game = structuredClone(gameplay)
  const nextAuthority = structuredClone(authority)
  let maintained = false
  game.seed = advanceClassicGameSeed(game.seed)
  if (game.aiReplacementStep === 1) {
    broadcast(
      game,
      'safety.selecting',
      `${game.players.find((player) => player.id === game.lohId)!.name} is selecting a backup nominee...`
    )
    game.aiReplacementStep = 2
  } else if (game.aiReplacementStep === 2) {
    const reads = safetyReads(game, nextAuthority)
    const chosen = pickStrategicReplacementNomineeFromRead(
      eligibleReplacements(game),
      mulberry32(game.seed),
      reads.replacementScore
    ).chosen
    if (!chosen) return { status: 'rejected', reason: 'invalid_target' }
    commitReplacement(game, nextAuthority, chosen.id, false)
    maintained = true
  } else if (game.phase === 'nomination_results') game.phase = 'pos_comp_announcement'
  else if (game.phase === 'pos_comp_announcement') {
    game.phase = 'pos_comp'
    game.competition = {
      id: `${game.gameId}:1:rockPaperScissors`,
      minigameKey: 'rockPaperScissors',
      tournament: createTournament(
        game.players.map((player) => player.id),
        game.seed
      ),
      result: null,
    }
    if (game.lohNominationPlan)
      game.lohNominationPlan.safetyParticipantIds = game.players.map((player) => player.id)
    broadcast(game, 'safety.competition', 'The Power of Safety competition is underway! 🎭')
  } else if (game.phase === 'pos_results') {
    game.phase = 'pos_ceremony'
    broadcast(
      game,
      'safety.ceremony',
      `${game.players.find((player) => player.id === game.posWinnerId)!.name} is holding the Safety Ceremony. ⚡`
    )
  } else if (game.phase === 'pos_ceremony') {
    game.phase = 'pos_ceremony_results'
    enterCeremonyResult(game, nextAuthority)
  } else {
    game.phase = 'social_2'
    for (const player of game.players) player.status = expectedStatus(game, player.id)
    broadcast(game, 'safety.final-pitches', LIVE_VOTE_PITCHES_TEXT, 'social')
    syncAuthority(game, nextAuthority)
    maintainLiveClassicAlliances(game, nextAuthority)
    maintained = true
    recordSafety(game, nextAuthority)
    grantLiveSecondWindResources(nextAuthority, game.openingEnergySpend)
  }
  return finish(game, nextAuthority, !maintained)
}

function completeCompetition(game: LiveSafetyState, authority: LiveAuthoritySnapshot): void {
  const competition = game.competition!
  const result = buildRpsCompetitionResult(competition.tournament, authority.humanActorId)!
  const winnerId = result.completion.authoritativeWinnerId!
  competition.result = result
  game.posWinnerId = winnerId
  game.phase = 'pos_results'
  const winner = game.players.find((player) => player.id === winnerId)!
  winner.status = expectedStatus(game, winnerId)
  winner.stats.posWins += 1
  const season = updateCompetitionSeasonStateByPlayerId(
    Object.fromEntries(
      game.players.flatMap((player) =>
        player.competitionSeason ? [[player.id, player.competitionSeason]] : []
      )
    ),
    {
      playerIds: game.players.map((player) => player.id),
      participants: [...competition.tournament.ids],
      scores: result.completion.rawResults,
      winnerId,
      includePlacementBonuses: false,
    }
  )
  for (const player of game.players) {
    player.competitionSeason = season[player.id]
    const score = Math.round(result.completion.rawResults[player.id])
    player.stats.gamePRs = {
      ...player.stats.gamePRs,
      rockPaperScissors: Math.max(player.stats.gamePRs?.rockPaperScissors ?? score, score),
    }
  }
  grantLiveSafetyCompetitionResources(authority, {
    winnerId,
    lohId: game.lohId,
    rankedGroups: result.completion.authoritativeTiedGroups,
  })
  broadcast(
    game,
    'safety.won',
    `${winner.name} has won the Power of Safety! 🎭`,
    'game',
    'pos_comp'
  )
  // The actual applyMinigameWinner middleware path grants power/resources but
  // does not record POWER_WON. Keep that observed behavior in both runtimes.
}

/** Only the authenticated human's current hand/wager may cross the command boundary. */
export function applyLiveSafetyCompetition(
  gameplay: LiveSafetyState,
  authority: LiveAuthoritySnapshot,
  input: LiveSafetyCompetitionInput
): LiveSafetyResult {
  const blocked = guarded(gameplay, authority)
  if (blocked) return { status: 'rejected', reason: blocked }
  if (gameplay.phase !== 'pos_comp' || !gameplay.competition)
    return { status: 'rejected', reason: 'closed_window' }
  if (
    !input ||
    input.challengeId !== gameplay.competition.id ||
    !['choose', 'advance'].includes(input.kind) ||
    Object.keys(input).some(
      (key) =>
        !(
          input.kind === 'choose'
            ? ['challengeId', 'kind', 'hand', 'wager', 'buyLife']
            : ['challengeId', 'kind']
        ).includes(key)
    )
  )
    return { status: 'rejected', reason: 'invalid_command' }
  const tournament = gameplay.competition.tournament
  const decisionPhase = tournament.phase === 'wager' || tournament.phase === 'showdown'
  const humanPlays =
    decisionPhase && tournament.pairs.some((pair) => pair.includes(authority.humanActorId))
  if ((input.kind === 'choose') !== humanPlays)
    return { status: 'rejected', reason: 'invalid_command' }
  if (input.kind === 'choose') {
    if (
      !HANDS.includes(input.hand) ||
      (input.buyLife !== undefined && typeof input.buyLife !== 'boolean') ||
      (tournament.phase === 'showdown' &&
        (input.wager !== undefined || input.buyLife !== undefined))
    )
      return { status: 'rejected', reason: 'invalid_command' }
    if (tournament.phase === 'wager') {
      const limits = wagerLimits(tournament, authority.humanActorId, input.buyLife)
      if (
        (input.buyLife && !canBuyLife(tournament, authority.humanActorId)) ||
        (input.wager !== undefined &&
          (!Number.isSafeInteger(input.wager) ||
            input.wager < limits.min ||
            input.wager > limits.max))
      )
        return { status: 'rejected', reason: 'invalid_command' }
    }
  }
  const game = structuredClone(gameplay)
  const nextAuthority = structuredClone(authority)
  const choice =
    input.kind === 'choose' ? [{ playerId: authority.humanActorId, hand: input.hand }] : []
  if (tournament.phase === 'wager') {
    const reads = getLiveClassicDecisionReads(game, nextAuthority)
    game.competition!.tournament = playWagerWave(
      tournament,
      input.kind === 'choose'
        ? [
            {
              playerId: authority.humanActorId,
              hand: input.hand,
              wager: input.wager ?? defaultWager(tournament, authority.humanActorId, input.buyLife),
              buyLife: input.buyLife,
            },
          ]
        : [],
      (from, to) =>
        socialPreference(
          { relationships: reads.relationships, alliances: reads.alliances },
          from,
          to
        )
    )
  } else if (tournament.phase === 'showdown')
    game.competition!.tournament = playShowdown(tournament, choice)
  else game.competition!.tournament = advanceTournament(tournament)
  if (game.competition!.tournament.phase === 'finished') completeCompetition(game, nextAuthority)
  // A minigame input/completion is not game/advance in the canonical host.
  return finish(game, nextAuthority)
}

export function applyLiveSafetyDecision(
  gameplay: LiveSafetyState,
  authority: LiveAuthoritySnapshot,
  input: LiveSafetyDecisionInput
): LiveSafetyResult {
  const blocked = guarded(gameplay, authority)
  if (blocked) return { status: 'rejected', reason: blocked }
  if (gameplay.phase !== 'pos_ceremony_results')
    return { status: 'rejected', reason: 'closed_window' }
  if (
    !input ||
    !['use', 'save', 'replace'].includes(input.kind) ||
    Object.keys(input).some(
      (key) => !(input.kind === 'use' ? ['kind', 'use'] : ['kind', 'targetId']).includes(key)
    )
  )
    return { status: 'rejected', reason: 'invalid_command' }
  const game = structuredClone(gameplay)
  const nextAuthority = structuredClone(authority)
  const holder = game.players.find((player) => player.id === game.posWinnerId)!
  if (input.kind === 'use') {
    if (typeof input.use !== 'boolean') return { status: 'rejected', reason: 'invalid_command' }
    if (!game.awaitingPovDecision || !holder.isUser)
      return { status: 'rejected', reason: 'closed_window' }
    game.awaitingPovDecision = false
    game.awaitingPovSaveTarget = input.use
    if (!input.use) {
      broadcast(
        game,
        'safety.declined',
        `${holder.name} ${holder.name.includes('&') ? 'have' : 'has'} decided not to use the Power of Safety. ⚡`
      )
      recordSafety(game, nextAuthority)
    }
  } else if (input.kind === 'save') {
    if (!game.awaitingPovSaveTarget || !holder.isUser)
      return { status: 'rejected', reason: 'closed_window' }
    if (!game.nomineeIds.includes(input.targetId))
      return { status: 'rejected', reason: 'invalid_target' }
    saveNominee(game, input.targetId)
    game.awaitingPovSaveTarget = false
    replacementPending(game, nextAuthority)
    const lohName = game.players.find((player) => player.id === game.lohId)!.name
    const savedName = game.players.find((player) => player.id === input.targetId)!.name
    broadcast(
      game,
      'safety.used',
      `${holder.name} used the Power of Safety on ${savedName}! 🛡️ ${game.replacementNeeded ? `${lohName} must now name a backup nominee. 🎯` : `${lohName} has time to reconsider the replacement after the Safety result. 🎯`}`
    )
    grantLiveExplicitSafetySaveResources(nextAuthority, holder.id, input.targetId)
    recordSafety(game, nextAuthority)
  } else {
    if (!game.replacementNeeded || game.lohId !== authority.humanActorId)
      return { status: 'rejected', reason: 'closed_window' }
    if (!eligibleReplacements(game).some((player) => player.id === input.targetId))
      return { status: 'rejected', reason: 'invalid_target' }
    commitReplacement(game, nextAuthority, input.targetId, true)
  }
  return finish(game, nextAuthority)
}

/** Social authority already applied cost, cooldown, promise and domain effects in this transaction. */
export function noteLiveSafetySocialCommandApplied(
  game: LiveSafetyState,
  before: LiveAuthoritySnapshot,
  after: LiveAuthoritySnapshot,
  command: LiveSocialCommand
): LiveSafetyState {
  assertLiveSafetyState(game, before)
  if (
    after.revision !== before.revision + 1 ||
    !after.receipts[command.requestId] ||
    after.context.phase !== before.context.phase
  )
    throw new Error('Safety social command did not produce its expected receipt')
  assertLiveSafetyState(game, after)
  return structuredClone(game)
}

export function getLiveSafetyView(game: LiveSafetyState, authority: LiveAuthoritySnapshot) {
  assertLiveSafetyState(game, authority)
  const competition = game.competition
  const tournament = competition?.tournament
  const humanChoice = Boolean(
    tournament &&
    ['wager', 'showdown'].includes(tournament.phase) &&
    tournament.pairs.some((pair) => pair.includes(authority.humanActorId))
  )
  return {
    lohId: game.lohId,
    nomineeIds: [...game.nomineeIds],
    posWinnerId: game.posWinnerId,
    savedIds: [...game.povProtectedIds],
    awaitingYourSafetyDecision: game.awaitingPovDecision,
    awaitingYourSafetySave: game.awaitingPovSaveTarget,
    awaitingYourReplacement: game.replacementNeeded,
    eligibleSaveTargetIds: game.awaitingPovSaveTarget ? [...game.nomineeIds] : [],
    eligibleReplacementIds: game.replacementNeeded
      ? eligibleReplacements(game).map((player) => player.id)
      : [],
    broadcasts: game.broadcasts.map((event) => ({
      id: event.id,
      text: event.text,
      type: event.type,
      phase: event.phase,
      templateId: event.templateId,
      ...(event.resolved !== undefined ? { resolved: event.resolved } : {}),
    })),
    competition:
      competition && tournament
        ? {
            id: competition.id,
            minigameKey: competition.minigameKey,
            phase: tournament.phase,
            wave: tournament.wave,
            pairs: tournament.pairs.map((pair) => [...pair]),
            bankrolls: { ...tournament.bankrolls },
            lives: { ...tournament.lives },
            wins: { ...tournament.wins },
            losses: { ...tournament.losses },
            results: tournament.results.map((result) => ({
              pair: [...result.pair],
              hands: [...result.hands],
              winner: result.winner,
              loser: result.loser,
              wagers: { ...result.wagers },
              bankrollChanges: { ...result.bankrollChanges },
              lifePurchases: { ...result.lifePurchases },
              loot: result.loot,
              knockout: result.knockout,
            })),
            champion: tournament.champion,
            standings:
              competition.result?.completion.authoritativeTiedGroups.map((group) => [...group]) ??
              [],
            awaitingYourChoice: humanChoice,
            canAdvance: game.phase === 'pos_comp' && !humanChoice,
            canBuyLife: humanChoice && canBuyLife(tournament, authority.humanActorId),
            wagerLimits:
              humanChoice && tournament.phase === 'wager'
                ? wagerLimits(tournament, authority.humanActorId)
                : null,
          }
        : null,
  }
}

export type LiveSafetyView = ReturnType<typeof getLiveSafetyView>

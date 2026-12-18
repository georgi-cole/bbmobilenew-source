import type { LiveAuthoritySnapshot } from '../../src/live/authority'
import {
  archivePulseChronicleFromRead,
  composeCompletedPulseChronicleFromRead,
} from '../../src/social/pulseChronicle'
import type { PulseChronicle } from '../../src/social/pulseChronicleTypes'
import {
  getEvictedAiIdsReadyForPrivateStatePruning,
  hasEvictedAiPrivateState,
  pruneEvictedAiPrivateState,
} from '../../src/social/reality/evictedAiRetention'
import { projectRealityRelationshipsIntoLegacy } from '../../src/social/reality/legacyRelationshipProjection'
import {
  normalizeSocialParticipation,
  settleFirstSocialParticipationDay,
  type SocialParticipationState,
} from '../../src/social/socialParticipation'
import { DEFAULT_SOCIAL_RUNTIME_CONFIG } from '../../src/social/socialRuntimeConfig'
import type { RelationshipsMap } from '../../src/social/types'
import {
  applyWeekSeedBatchToSocialState,
  prepareWeekSeedBatch,
} from '../../src/social/weekSocialSeedCore'
import {
  getClassicDayStartPlayerStatus,
  projectClassicDayStartReset,
} from '../../src/store/classicDayBoundary'
import { advanceClassicGameSeed } from '../../src/store/classicNominationEntry'
import {
  FALLBACK_WEATHER_CONFIG,
  generateWeatherDay,
  type WeatherDayState,
} from '../../src/weather/weatherGeneration'
import { buildLiveDayActionEvidence, type LiveDayActionEvidence } from './dayCycleEvidence'
import {
  hasLiveClassicPendingWork,
  maintainLiveClassicAlliances,
  type LiveNominationRejection,
} from './nominationAuthority'
import {
  assertLiveVotingState,
  type LiveVotingBroadcast,
  type LiveVotingPlayer,
  type LiveVotingState,
} from './votingAuthority'

export const LIVE_DAY_CYCLE_SCHEMA = 'live-classic-day-cycle/1' as const
export const LIVE_DAY_CYCLE_PROFILE = 'classic-first-day-boundary-paused-schedulers/1' as const
export type LiveDayCyclePhase = 'eviction_results' | 'week_end' | 'week_start'
export interface LiveDayCycleBroadcast extends Omit<LiveVotingBroadcast, 'phase'> {
  phase: LiveVotingBroadcast['phase'] | LiveDayCyclePhase
  day?: 1 | 2
}

/** Fresh first-day boundary only. It stops before the next LOH competition. */
export interface LiveDayCycleState extends Omit<
  LiveVotingState,
  'schema' | 'profile' | 'week' | 'phase' | 'lohId' | 'broadcasts'
> {
  schema: typeof LIVE_DAY_CYCLE_SCHEMA
  profile: typeof LIVE_DAY_CYCLE_PROFILE
  week: 1 | 2
  phase: LiveDayCyclePhase
  lohId: string | null
  broadcasts: LiveDayCycleBroadcast[]
  votingCheckpoint: LiveVotingState
  /** Private, read-only source for exact first-day archive and Day 2 reconstruction. */
  dayEndDomain: LiveAuthoritySnapshot['domain'] | null
  season: 1
  prevHohId: string | null
  lastWeekNominationRecord: LiveVotingState['currentWeekNominationRecord']
  participation: SocialParticipationState
  pulseChronicles: PulseChronicle[]
  day1ActionEvidence: LiveDayActionEvidence[]
  actionEvidenceClock: 'AUTHORITY_REVISION'
  weatherPolicy: 'BUNDLED_SAFE_FALLBACK'
  weatherDays: { day1: WeatherDayState; day2: WeatherDayState | null }
  weekStartRelSnapshot: Record<string, Record<string, number>>
  /** Roster identity remains, but these inactive AI actors have no operational bank/cognition. */
  prunedActorIds: string[]
}

export interface LiveDayCycleView {
  day: 1 | 2
  completedDay: 1 | null
  previousLohId: string | null
  lohId: string | null
  activeActorIds: string[]
  evictedId: string
  playerEliminated: boolean
  canAdvance: boolean
  complete: boolean
  pulseChronicles: Array<
    Pick<
      PulseChronicle,
      'day' | 'episodeKey' | 'episodeLabel' | 'title' | 'paragraphs' | 'note' | 'complete'
    >
  >
  broadcasts: LiveDayCycleBroadcast[]
}

export type LiveDayCycleResult =
  | { status: 'applied'; gameplay: LiveDayCycleState; authority: LiveAuthoritySnapshot }
  | { status: 'rejected'; reason: LiveNominationRejection }

function equal(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right)
}

function active(player: LiveVotingPlayer): boolean {
  return player.status !== 'evicted' && player.status !== 'jury'
}

function roles(
  game: { lohId: string | null; posWinnerId: string | null },
  player: LiveVotingPlayer
) {
  return [
    ...new Set([
      player.status,
      ...(player.id === game.lohId ? ['loh'] : []),
      ...(player.id === game.posWinnerId ? ['pos'] : []),
    ]),
  ]
}

function syncAuthority(game: LiveDayCycleState, authority: LiveAuthoritySnapshot): void {
  authority.context.day = game.week
  authority.context.phase = game.phase
  authority.context.activeActorIds = game.players.filter(active).map((player) => player.id)
  authority.context.atRiskActorIds = [...game.nomineeIds]
  authority.context.powerHolderIds = game.lohId ? [game.lohId] : []
  delete authority.context.nominationLeaderId
  authority.context.rolesByActor = Object.fromEntries(
    game.players.map((player) => [player.id, roles(game, player)])
  )
  for (const player of game.players) {
    authority.actors[player.id].roles = roles(game, player)
    authority.actors[player.id].active = active(player)
  }
}

function originalAuthority(
  checkpoint: LiveVotingState,
  authority: LiveAuthoritySnapshot
): LiveAuthoritySnapshot {
  const actors = Object.fromEntries(
    checkpoint.players.map((player) => [
      player.id,
      {
        ...authority.actors[player.id],
        roles: roles(checkpoint, player),
        active: active(player),
      },
    ])
  )
  return {
    ...authority,
    actors,
    context: {
      ...authority.context,
      day: 1,
      phase: 'eviction_results',
      activeActorIds: checkpoint.players.filter(active).map((player) => player.id),
      atRiskActorIds: [...checkpoint.nomineeIds],
      powerHolderIds: [checkpoint.lohId],
      rolesByActor: Object.fromEntries(
        checkpoint.players.map((player) => [player.id, roles(checkpoint, player)])
      ),
    },
  }
}

function dayBroadcast(gameId: string, start: boolean): LiveDayCycleBroadcast {
  return {
    id: `${gameId}:${start ? 2 : 1}:${start ? 'day_start' : 'day_end'}`,
    day: start ? 2 : 1,
    type: 'game',
    phase: start ? 'week_start' : 'week_end',
    templateId: start ? 'day_start' : 'day_end',
    text: start
      ? 'Day 2 has begun. Get ready.'
      : 'Day 1 has come to an end. A new day begins soon…',
  }
}

function firstDayParticipation(game: LiveDayCycleState, authority: LiveAuthoritySnapshot) {
  return settleFirstSocialParticipationDay({
    game: { ...game.votingCheckpoint, mode: 'classic' },
    social: {
      reality: authority.domain,
      actionHistory: game.day1ActionEvidence,
      incomingInteractions: [],
      commitments: [],
      participation: normalizeSocialParticipation(),
    },
  })
}

function composeDayOne(game: LiveDayCycleState, authority: LiveAuthoritySnapshot) {
  const reality = structuredClone(authority.domain)
  return composeCompletedPulseChronicleFromRead({
    gameId: game.gameId,
    season: 1,
    day: 1,
    humanId: authority.humanActorId,
    players: game.players,
    reality,
    actionHistory: game.day1ActionEvidence,
    weather: game.weatherDays.day1.condition,
    theme: { format: 'classic' },
    episodes: [],
  })
}

/** Preserve the browser's ordered legacy/family writes, then its outer retention. */
function applyDayStartSocial(game: LiveDayCycleState, authority: LiveAuthoritySnapshot) {
  const relationships: RelationshipsMap = {}
  projectRealityRelationshipsIntoLegacy(authority.domain, relationships)
  const batch = prepareWeekSeedBatch(
    {
      game: { players: game.players, week: game.week, seed: game.seed, dramaSocialMode: true },
      social: { relationships, socialMemory: {} },
    },
    { dramaMode: true, familyGroups: DEFAULT_SOCIAL_RUNTIME_CONFIG.familyGroups }
  )
  if (!batch) throw new Error('Unsupported LIVE day-start social source')
  applyWeekSeedBatchToSocialState({ reality: authority.domain, relationships }, batch)
  const snapshot = Object.fromEntries(
    Object.entries(relationships).map(([id, targets]) => [
      id,
      Object.fromEntries(
        Object.entries(targets).map(([targetId, relationship]) => [targetId, relationship.affinity])
      ),
    ])
  )
  const prunedActorIds = getEvictedAiIdsReadyForPrivateStatePruning(game)
  authority.domain = pruneEvictedAiPrivateState(authority.domain, prunedActorIds)
  for (const id of prunedActorIds)
    authority.actors[id].resources = { energy: 0, influence: 0, info: 0 }
  return { snapshot, prunedActorIds }
}

function latestDayOneEventSequence(authority: LiveAuthoritySnapshot): number {
  // Legacy edge updates can consume a sequence without appending an event.
  // This is a lower bound for complete evidence, not a reconstruction of the cursor.
  const events = [
    ...authority.domain.events,
    ...Object.values(authority.domain.alliances).flatMap((alliance) => alliance.history ?? []),
    ...Object.values(authority.domain.allianceManagement.requests).flatMap(
      (request) => request.history ?? []
    ),
  ]
  return Math.max(-1, ...events.filter((event) => event.day === 1).map((event) => event.sequence))
}

/** Validate immutable Day 1 lineage separately from the live Day 2 clock/roles. */
export function assertLiveDayCycleState(
  game: LiveDayCycleState,
  authority: LiveAuthoritySnapshot
): void {
  const fail = (): never => {
    throw new Error('Unsupported or inconsistent LIVE day-cycle state')
  }
  if (
    !game ||
    !game.votingCheckpoint ||
    !['eviction_results', 'week_end', 'week_start'].includes(game.phase)
  )
    fail()
  const checkpoint = game.votingCheckpoint
  if (
    checkpoint.phase !== 'eviction_results' ||
    !checkpoint.evictedId ||
    checkpoint.pendingEviction !== null
  )
    fail()
  if (
    !equal(
      Object.keys(authority.actors).sort(),
      checkpoint.players.map((player) => player.id).sort()
    )
  )
    fail()
  assertLiveVotingState(checkpoint, originalAuthority(checkpoint, authority))
  const extraKeys = [
    'votingCheckpoint',
    'dayEndDomain',
    'season',
    'prevHohId',
    'lastWeekNominationRecord',
    'participation',
    'pulseChronicles',
    'day1ActionEvidence',
    'actionEvidenceClock',
    'weatherPolicy',
    'weatherDays',
    'weekStartRelSnapshot',
    'prunedActorIds',
  ]
  if (
    Object.keys(game).some((key) => !Object.hasOwn(checkpoint, key) && !extraKeys.includes(key)) ||
    extraKeys.some((key) => !Object.hasOwn(game, key)) ||
    game.season !== 1 ||
    game.actionEvidenceClock !== 'AUTHORITY_REVISION' ||
    game.weatherPolicy !== 'BUNDLED_SAFE_FALLBACK'
  )
    fail()
  const started = game.phase === 'week_start'
  const settled = game.phase !== 'eviction_results'
  const reset = projectClassicDayStartReset({
    week: 1,
    enteringDayOne: false,
    lohId: checkpoint.lohId,
    currentWeekNominationRecord: checkpoint.currentWeekNominationRecord,
  })
  const expectedPlayers = checkpoint.players.map((player) =>
    started ? { ...player, status: getClassicDayStartPlayerStatus(player.status) } : player
  )
  const expectedBase = {
    ...checkpoint,
    schema: LIVE_DAY_CYCLE_SCHEMA,
    profile: LIVE_DAY_CYCLE_PROFILE,
    week: started ? 2 : 1,
    phase: game.phase,
    seed: settled
      ? advanceClassicGameSeed(started ? advanceClassicGameSeed(checkpoint.seed) : checkpoint.seed)
      : checkpoint.seed,
    players: expectedPlayers,
    lohId: started ? reset.weekly.lohId : checkpoint.lohId,
    currentWeekNominationRecord: started
      ? reset.weekly.currentWeekNominationRecord
      : checkpoint.currentWeekNominationRecord,
    decisionReasons: started ? reset.weekly.nominationDecisionReasons : checkpoint.decisionReasons,
    lohNominationPlan: started ? null : checkpoint.lohNominationPlan,
    replacementNomineeIds: started
      ? reset.weekly.replacementNomineeIds
      : checkpoint.replacementNomineeIds,
    votes: started ? reset.weekly.votes : checkpoint.votes,
    broadcasts: [
      ...[...checkpoint.broadcasts, ...(settled ? [dayBroadcast(game.gameId, false)] : [])].map(
        (event) => (started ? { ...event, resolved: true } : event)
      ),
      ...(started ? [dayBroadcast(game.gameId, true)] : []),
    ],
  }
  for (const key of Object.keys(checkpoint)) {
    if (
      !equal(game[key as keyof LiveDayCycleState], expectedBase[key as keyof typeof expectedBase])
    )
      fail()
  }
  if (
    game.prevHohId !== (started ? checkpoint.lohId : null) ||
    !equal(
      game.lastWeekNominationRecord,
      started ? checkpoint.currentWeekNominationRecord : null
    ) ||
    (started && checkpoint.evictedId === authority.humanActorId)
  )
    fail()
  if (
    authority.context.day !== game.week ||
    authority.context.phase !== game.phase ||
    authority.context.nominationLeaderId !== undefined ||
    !equal(
      authority.context.activeActorIds,
      expectedPlayers.filter(active).map((player) => player.id)
    ) ||
    !equal(authority.context.atRiskActorIds, []) ||
    !equal(authority.context.powerHolderIds, game.lohId ? [game.lohId] : []) ||
    !equal(
      Object.keys(authority.context.rolesByActor).sort(),
      checkpoint.players.map((player) => player.id).sort()
    )
  )
    fail()
  for (const player of expectedPlayers) {
    const actor = authority.actors[player.id]
    if (
      actor.active !== active(player) ||
      !equal(actor.roles, roles(game, player)) ||
      !equal(authority.context.rolesByActor[player.id], actor.roles)
    )
      fail()
  }
  if (!equal(game.day1ActionEvidence, buildLiveDayActionEvidence(authority))) fail()
  const day1 = generateWeatherDay(game.gameId, 1, null, FALLBACK_WEATHER_CONFIG)
  const day2 = started ? generateWeatherDay(game.gameId, 2, day1, FALLBACK_WEATHER_CONFIG) : null
  if (!equal(game.weatherDays, { day1, day2 })) fail()
  const participation = settled
    ? firstDayParticipation(game, authority)
    : normalizeSocialParticipation()
  if (!participation || !equal(game.participation, participation)) fail()
  if (!Array.isArray(game.pulseChronicles)) fail()
  if (!settled) {
    if (game.pulseChronicles.length !== 0 || game.dayEndDomain !== null) fail()
  } else {
    if (!game.dayEndDomain || game.pulseChronicles.length !== 1) fail()
    if (!started && !equal(game.dayEndDomain, authority.domain)) fail()
    const settledAuthority = { ...authority, domain: game.dayEndDomain! }
    const episode = game.pulseChronicles[0]
    const cursor = episode.capturedThroughRealitySequence
    if (
      !Number.isSafeInteger(cursor) ||
      cursor! < latestDayOneEventSequence(authority) ||
      cursor! >= authority.domain.nextSequence ||
      cursor !== settledAuthority.domain.nextSequence - 1 ||
      !equal(episode, composeDayOne(game, settledAuthority))
    )
      fail()
  }
  if (started) {
    // Final Reality projection alone cannot recover the legacy baseline: ordered
    // twin echoes can leave deliberate affinity differences. Replay the exact source.
    const replay = structuredClone(authority)
    replay.domain = structuredClone(game.dayEndDomain!)
    maintainLiveClassicAlliances(game, replay)
    const entry = applyDayStartSocial(game, replay)
    if (
      !equal(entry.snapshot, game.weekStartRelSnapshot) ||
      !equal(replay.domain, authority.domain)
    )
      fail()
  }
  const pruned = started ? getEvictedAiIdsReadyForPrivateStatePruning(game) : []
  if (
    !equal(game.prunedActorIds, pruned) ||
    (started && hasEvictedAiPrivateState(authority.domain, pruned))
  )
    fail()
  for (const id of pruned)
    if (Object.values(authority.actors[id].resources).some((value) => value !== 0)) fail()
  const snapshot = game.weekStartRelSnapshot
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) fail()
  if (!started && Object.keys(snapshot).length > 0) fail()
  const ids = checkpoint.players.map((player) => player.id)
  for (const [source, targets] of Object.entries(snapshot)) {
    if (
      !ids.includes(source) ||
      !targets ||
      typeof targets !== 'object' ||
      Array.isArray(targets) ||
      Object.entries(targets).some(
        ([target, value]) =>
          !ids.includes(target) ||
          typeof value !== 'number' ||
          !Number.isFinite(value) ||
          value < -100 ||
          value > 100
      )
    )
      fail()
  }
  if (
    started &&
    expectedPlayers
      .filter(active)
      .some((source) =>
        expectedPlayers
          .filter(active)
          .some(
            (target) =>
              source.id !== target.id && typeof snapshot[source.id]?.[target.id] !== 'number'
          )
      )
  )
    fail()
}

function guarded(
  game: LiveDayCycleState,
  authority: LiveAuthoritySnapshot
): LiveNominationRejection | null {
  try {
    assertLiveDayCycleState(game, authority)
  } catch {
    return 'unsupported_snapshot'
  }
  if (authority.controllerMode === 'SIMULATED_LOCAL') return 'local_controller'
  if (hasLiveClassicPendingWork(game, authority)) return 'pending_work'
  return null
}

function finish(gameplay: LiveDayCycleState, authority: LiveAuthoritySnapshot): LiveDayCycleResult {
  syncAuthority(gameplay, authority)
  authority.revision += 1
  assertLiveDayCycleState(gameplay, authority)
  return { status: 'applied', gameplay, authority }
}

/** Explicit promotion only. Historical reads never settle or start a day. */
export function beginLiveDayCycle(
  voting: LiveVotingState,
  authority: LiveAuthoritySnapshot
): LiveDayCycleResult {
  try {
    assertLiveVotingState(voting, authority)
  } catch {
    return { status: 'rejected', reason: 'unsupported_snapshot' }
  }
  if (authority.controllerMode === 'SIMULATED_LOCAL')
    return { status: 'rejected', reason: 'local_controller' }
  if (hasLiveClassicPendingWork(voting, authority))
    return { status: 'rejected', reason: 'pending_work' }
  if (voting.phase !== 'eviction_results' || voting.pendingEviction || !voting.evictedId)
    return { status: 'rejected', reason: 'closed_window' }
  let evidence: LiveDayActionEvidence[]
  try {
    evidence = buildLiveDayActionEvidence(authority)
  } catch {
    return { status: 'rejected', reason: 'unsupported_snapshot' }
  }
  const game: LiveDayCycleState = {
    ...structuredClone(voting),
    schema: LIVE_DAY_CYCLE_SCHEMA,
    profile: LIVE_DAY_CYCLE_PROFILE,
    phase: 'eviction_results',
    votingCheckpoint: structuredClone(voting),
    dayEndDomain: null,
    season: 1,
    prevHohId: null,
    lastWeekNominationRecord: null,
    participation: normalizeSocialParticipation(),
    pulseChronicles: [],
    day1ActionEvidence: evidence,
    actionEvidenceClock: 'AUTHORITY_REVISION',
    weatherPolicy: 'BUNDLED_SAFE_FALLBACK',
    weatherDays: {
      day1: generateWeatherDay(voting.gameId, 1, null, FALLBACK_WEATHER_CONFIG),
      day2: null,
    },
    weekStartRelSnapshot: {},
    prunedActorIds: [],
  }
  return finish(game, structuredClone(authority))
}

export function advanceLiveDayCycle(
  gameplay: LiveDayCycleState,
  authority: LiveAuthoritySnapshot
): LiveDayCycleResult {
  const blocked = guarded(gameplay, authority)
  if (blocked) return { status: 'rejected', reason: blocked }
  if (
    gameplay.phase === 'week_start' ||
    (gameplay.phase === 'week_end' && gameplay.evictedId === authority.humanActorId)
  ) {
    return { status: 'rejected', reason: 'closed_window' }
  }
  const game = structuredClone(gameplay)
  const nextAuthority = structuredClone(authority)
  const enteringStart = game.phase === 'week_end'
  if (!enteringStart) {
    // Participation settles before the game reducer. Day 1 has no pressure penalty/invitation.
    const participation = firstDayParticipation(game, nextAuthority)
    if (!participation) return { status: 'rejected', reason: 'unsupported_snapshot' }
    game.participation = participation
  }
  game.seed = advanceClassicGameSeed(game.seed)
  game.phase = enteringStart ? 'week_start' : 'week_end'
  if (enteringStart) {
    const reset = projectClassicDayStartReset({
      week: game.week,
      enteringDayOne: false,
      lohId: game.lohId,
      currentWeekNominationRecord: game.currentWeekNominationRecord,
    })
    game.prevHohId = reset.rollover!.prevHohId
    game.lastWeekNominationRecord = reset.rollover!.lastWeekNominationRecord
    game.week = 2
    game.currentWeekNominationRecord = reset.weekly.currentWeekNominationRecord
    game.decisionReasons = reset.weekly.nominationDecisionReasons
    game.lohId = reset.weekly.lohId
    game.lohNominationPlan = null
    game.nomineeIds = reset.weekly.nomineeIds
    game.lohSafetyAdvice = reset.weekly.lohSafetyAdvice
    game.posWinnerId = reset.weekly.posWinnerId
    game.replacementNeeded = reset.weekly.replacementNeeded
    game.povSavedId = reset.weekly.povSavedId
    game.replacementNomineeIds = reset.weekly.replacementNomineeIds
    game.povProtectedIds = reset.weekly.povProtectedIds
    game.awaitingNominations = reset.weekly.awaitingNominations
    game.awaitingPovDecision = reset.weekly.awaitingPovDecision
    game.awaitingPovSaveTarget = reset.weekly.awaitingPovSaveTarget
    game.votes = reset.weekly.votes
    game.awaitingHumanVote = reset.weekly.awaitingHumanVote
    game.aiReplacementStep = reset.weekly.aiReplacementStep
    game.aiReplacementWaiting = reset.weekly.aiReplacementWaiting
    game.players = game.players.map((player) => ({
      ...player,
      status: getClassicDayStartPlayerStatus(player.status),
    }))
    game.weatherDays.day2 = generateWeatherDay(
      game.gameId,
      2,
      game.weatherDays.day1,
      FALLBACK_WEATHER_CONFIG
    )
    // The ordinary Day 1 airtime closes when presentation middleware sees the new day.
    game.broadcasts = game.broadcasts.map((event) => ({ ...event, resolved: true }))
  }
  game.broadcasts.push(dayBroadcast(game.gameId, enteringStart))
  syncAuthority(game, nextAuthority)
  // The actual alliance middleware runs after the reducer, before social day-start work.
  maintainLiveClassicAlliances(game, nextAuthority)
  if (enteringStart) {
    // Legacy memory/incoming/commitment queues are empty in the pinned source profile.
    // Ambient pair chemistry and mood still run; pausing generators does not skip them.
    const entry = applyDayStartSocial(game, nextAuthority)
    game.weekStartRelSnapshot = entry.snapshot
    game.prunedActorIds = entry.prunedActorIds
  } else {
    game.dayEndDomain = structuredClone(nextAuthority.domain)
    const episode = composeDayOne(game, nextAuthority)
    if (!episode) return { status: 'rejected', reason: 'unsupported_snapshot' }
    const episodes = archivePulseChronicleFromRead(game.pulseChronicles, 1, episode)
    if (!episodes) return { status: 'rejected', reason: 'unsupported_snapshot' }
    game.pulseChronicles = episodes
  }
  return finish(game, nextAuthority)
}

/** Keep private source checkpoints, journal cursors, cognition and accounting out of the client. */
export function getLiveDayCycleView(
  game: LiveDayCycleState,
  authority: LiveAuthoritySnapshot
): LiveDayCycleView {
  const playerEliminated = game.evictedId === authority.humanActorId
  const complete = game.phase === 'week_start' || (game.phase === 'week_end' && playerEliminated)
  return {
    day: game.week,
    completedDay: game.phase === 'eviction_results' ? null : 1,
    previousLohId: game.prevHohId,
    lohId: game.lohId,
    activeActorIds: game.players.filter(active).map((player) => player.id),
    evictedId: game.evictedId!,
    playerEliminated,
    canAdvance:
      !complete &&
      authority.controllerMode !== 'SIMULATED_LOCAL' &&
      !hasLiveClassicPendingWork(game, authority),
    complete,
    pulseChronicles: game.pulseChronicles.map(
      ({ day, episodeKey, episodeLabel, title, paragraphs, note, complete: done }) => ({
        day,
        episodeKey,
        episodeLabel,
        title,
        paragraphs: [...paragraphs],
        note,
        complete: done,
      })
    ),
    broadcasts: game.broadcasts.map(({ id, text, type, phase, templateId, resolved, day }) => ({
      id,
      text,
      type,
      phase,
      templateId,
      ...(resolved === undefined ? {} : { resolved }),
      ...(day === undefined ? {} : { day }),
    })),
  }
}

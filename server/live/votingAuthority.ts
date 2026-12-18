import { getStrategicAllianceDecisionRead } from '../../src/ai/competition/allianceMinigameStrategy'
import {
  canCastClassicEvictionVoteFromRead,
  chooseAiEvictionVoteFromRead,
  getLeadingEvictionNomineeIdsFromRead,
  tallyClassicEvictionVotesFromRead,
} from '../../src/ai/evictionVoting'
import { getAiThreatScoreFromRead } from '../../src/ai/nominationScoring'
import type { LiveAuthoritySnapshot } from '../../src/live/authority'
import { collectCampaignVoteTargets } from '../../src/social/reality/campaignVotePromises'
import {
  finalizeRealityVote,
  recordRealityCeremonyOutcome,
} from '../../src/social/reality/ceremonies'
import {
  addEarnedEnergy,
  SOCIAL_RESOURCE_CALIBRATION as CAL,
} from '../../src/social/socialResourceCalibration'
import { DEFAULT_SOCIAL_RUNTIME_CONFIG } from '../../src/social/socialRuntimeConfig'
import {
  buildOrdinaryClassicSeasonExitData,
  getClassicEvictedStatus,
  getSeasonExitPlacement,
  type ClassicExitRoundRead,
  type OrdinaryClassicSeasonExitData,
} from '../../src/store/classicEvictionFinalization'
import { advanceClassicGameSeed } from '../../src/store/classicNominationEntry'
import {
  getLiveClassicDecisionReads,
  hasLiveClassicPendingWork,
  maintainLiveClassicAlliances,
  type LiveClassicPlayerRead,
  type LiveNominationRejection,
} from './nominationAuthority'
import {
  assertLiveSafetyState,
  type LiveSafetyBroadcast,
  type LiveSafetyState,
} from './safetyAuthority'

export const LIVE_VOTING_SCHEMA = 'live-classic-voting/1' as const
export const LIVE_VOTING_PROFILE = 'classic-day1-voting-paused-schedulers/1' as const
export type LiveVotingPhase = 'social_2' | 'live_vote' | 'eviction_results'
export interface LiveVotingPlayer extends LiveClassicPlayerRead {
  evictedAtWeek?: number
  seasonPlacement?: number
}
export interface LiveVotingBroadcast extends Omit<LiveSafetyBroadcast, 'phase'> {
  phase: LiveSafetyBroadcast['phase'] | LiveVotingPhase
}
export interface LiveHouseVoteRecord {
  mode: 'classic'
  phase: 'eviction_results'
  nomineeIds: string[]
  voteCounts: Record<string, number>
  playerNamesById: Record<string, string>
  visibility: 'public_result'
}

/** Server-only state. Eight actors, two nominees and five ordinary ballots only. */
export interface LiveVotingState extends Omit<
  LiveSafetyState,
  'schema' | 'profile' | 'phase' | 'players' | 'broadcasts'
> {
  schema: typeof LIVE_VOTING_SCHEMA
  profile: typeof LIVE_VOTING_PROFILE
  phase: LiveVotingPhase
  players: LiveVotingPlayer[]
  broadcasts: LiveVotingBroadcast[]
  safetyCheckpoint: LiveSafetyState
  votes: Record<string, string>
  voteResults: Record<string, number> | null
  awaitingHumanVote: boolean
  pendingEviction: { evicteeId: string; evictionMessage: string } | null
  pendingExitContext: ClassicExitRoundRead | null
  evictedId: string | null
  exitRecord: OrdinaryClassicSeasonExitData | null
  voteResultRecord: LiveHouseVoteRecord | null
  /** The canonical tally is a main-log event, not an additional Faux TV card. */
  voteSummary: { text: string; type: 'vote'; phase: 'eviction_results' } | null
}

export interface LiveVotingView {
  lohId: string
  nomineeIds: string[]
  awaitingYourVote: boolean
  eligibleVoteTargetIds: string[]
  yourVote: string | null
  counts: Record<string, number> | null
  pendingEviction: { evicteeId: string; message: string } | null
  evictedId: string | null
  playerEliminated: boolean
  complete: boolean
  broadcasts: LiveVotingBroadcast[]
  voteSummary: LiveVotingState['voteSummary']
}

export type LiveVotingResult =
  | { status: 'applied'; gameplay: LiveVotingState; authority: LiveAuthoritySnapshot }
  | { status: 'rejected'; reason: LiveNominationRejection }

function equal(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right)
}

function rolesFor(game: Pick<LiveVotingState, 'lohId' | 'posWinnerId'>, player: LiveVotingPlayer) {
  return [
    ...new Set([
      player.status,
      ...(player.id === game.lohId ? ['loh'] : []),
      ...(player.id === game.posWinnerId ? ['pos'] : []),
    ]),
  ]
}

function isActive(player: LiveVotingPlayer): boolean {
  return player.status !== 'evicted' && player.status !== 'jury'
}

function syncAuthority(game: LiveVotingState, authority: LiveAuthoritySnapshot): void {
  authority.context.phase = game.phase
  authority.context.activeActorIds = game.players.filter(isActive).map((player) => player.id)
  authority.context.atRiskActorIds = [...game.nomineeIds]
  authority.context.powerHolderIds = [game.lohId, ...(game.posWinnerId ? [game.posWinnerId] : [])]
  delete authority.context.nominationLeaderId
  authority.context.rolesByActor = Object.fromEntries(
    game.players.map((player) => [player.id, rolesFor(game, player)])
  )
  for (const player of game.players) {
    authority.actors[player.id].roles = rolesFor(game, player)
    authority.actors[player.id].active = isActive(player)
  }
}

function eligibleVoters(game: LiveSafetyState): string[] {
  return game.players
    .filter((player) =>
      canCastClassicEvictionVoteFromRead(
        {
          players: game.players,
          nomineeIds: game.nomineeIds,
          leaderRoleIds: [game.lohId],
        },
        player.id
      )
    )
    .map((player) => player.id)
}

function exitMessage(game: LiveSafetyState, id: string): string {
  return `${game.players.find((player) => player.id === id)!.name}, you have been eliminated from the Hub. 🚪`
}

function houseVoteRecord(
  game: LiveSafetyState,
  counts: Record<string, number>
): LiveHouseVoteRecord {
  return {
    mode: 'classic',
    phase: 'eviction_results',
    nomineeIds: [...game.nomineeIds],
    voteCounts: { ...counts },
    playerNamesById: Object.fromEntries(game.players.map((player) => [player.id, player.name])),
    visibility: 'public_result',
  }
}

function voteSummary(game: LiveSafetyState, counts: Record<string, number>, evicteeId: string) {
  const tallies = Object.entries(counts)
    .map(([id, count]) => ({
      name: game.players.find((player) => player.id === id)!.name,
      count,
    }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
  return {
    text: `Vote results: ${tallies.map(({ name, count }) => `${name} ${count}`).join(', ')}. ${game.players.find((player) => player.id === evicteeId)!.name} was eliminated.`,
    type: 'vote' as const,
    phase: 'eviction_results' as const,
  }
}

function confirmationBroadcast(game: LiveSafetyState, evicteeId: string): LiveVotingBroadcast {
  return {
    id: `${game.gameId}:1:eviction.confirmed`,
    type: 'game',
    phase: 'eviction_results',
    templateId: 'eviction.confirmed',
    text: exitMessage(game, evicteeId),
  }
}

/**
 * Validate the immutable Safety lineage and every supported change. This refuses
 * invented bonus ballots, incomplete tallies, a changed winner or unknown fields.
 * A first exit may remove the human; their authenticated owner can still read/replay.
 */
export function assertLiveVotingState(
  game: LiveVotingState,
  authority: LiveAuthoritySnapshot
): void {
  const fail = (): never => {
    throw new Error('Unsupported or inconsistent LIVE voting state')
  }
  if (
    !game ||
    !game.safetyCheckpoint ||
    !['social_2', 'live_vote', 'eviction_results'].includes(game.phase)
  )
    fail()
  const checkpoint = game.safetyCheckpoint
  if (checkpoint.phase !== 'social_2' || checkpoint.nomineeIds.length !== 2) fail()
  const ids = checkpoint.players.map((player) => player.id)
  if (!equal(Object.keys(authority.actors).sort(), [...ids].sort())) fail()
  for (const id of ids) {
    const resources = authority.actors[id]?.resources
    if (
      !resources ||
      typeof resources !== 'object' ||
      Array.isArray(resources) ||
      !equal(Object.keys(resources).sort(), ['energy', 'influence', 'info']) ||
      [resources.energy, resources.influence, resources.info].some(
        (value) => typeof value !== 'number' || !Number.isFinite(value) || value < 0
      )
    )
      fail()
  }
  // Project only phase-local actor roles back to the validated prior checkpoint.
  // Current roles/active membership are checked separately below, including exit.
  const checkpointActors = Object.fromEntries(
    checkpoint.players.map((player) => [
      player.id,
      {
        ...authority.actors[player.id],
        active: true,
        roles: rolesFor(checkpoint, player),
      },
    ])
  )
  assertLiveSafetyState(checkpoint, {
    ...authority,
    actors: checkpointActors,
    context: {
      ...authority.context,
      phase: 'social_2',
      activeActorIds: [...ids],
      atRiskActorIds: [...checkpoint.nomineeIds],
      powerHolderIds: [
        checkpoint.lohId,
        ...(checkpoint.posWinnerId ? [checkpoint.posWinnerId] : []),
      ],
      rolesByActor: Object.fromEntries(
        checkpoint.players.map((player) => [player.id, rolesFor(checkpoint, player)])
      ),
    },
  })
  const extraKeys = [
    'safetyCheckpoint',
    'votes',
    'voteResults',
    'awaitingHumanVote',
    'pendingEviction',
    'pendingExitContext',
    'evictedId',
    'exitRecord',
    'voteResultRecord',
    'voteSummary',
  ]
  if (
    Object.keys(game).some((key) => !Object.hasOwn(checkpoint, key) && !extraKeys.includes(key)) ||
    extraKeys.some((key) => !Object.hasOwn(game, key)) ||
    (game.evictedId !== null && !checkpoint.nomineeIds.includes(game.evictedId)) ||
    typeof game.awaitingHumanVote !== 'boolean'
  )
    fail()
  const completed = game.evictedId !== null
  const expectedPlayers: LiveVotingPlayer[] = checkpoint.players.map((player) => {
    if (!completed) return player
    if (player.id === game.evictedId)
      return {
        ...player,
        ...getSeasonExitPlacement({ players: checkpoint.players, playerId: player.id, week: 1 })!,
        status: getClassicEvictedStatus({ players: checkpoint.players, startingCastSize: 8 }, {}),
      }
    return { ...player, status: player.id === checkpoint.lohId ? 'loh' : 'active' }
  })
  const expectedBase = {
    ...checkpoint,
    schema: LIVE_VOTING_SCHEMA,
    profile: LIVE_VOTING_PROFILE,
    phase: game.phase,
    seed:
      game.phase === 'social_2'
        ? checkpoint.seed
        : advanceClassicGameSeed(
            game.phase === 'live_vote' ? checkpoint.seed : advanceClassicGameSeed(checkpoint.seed)
          ),
    players: expectedPlayers,
    nomineeIds: completed ? [] : checkpoint.nomineeIds,
    posWinnerId: completed ? null : checkpoint.posWinnerId,
    povSavedId: completed ? null : checkpoint.povSavedId,
    povProtectedIds: completed ? [] : checkpoint.povProtectedIds,
    broadcasts: [
      ...checkpoint.broadcasts,
      ...(completed ? [confirmationBroadcast(checkpoint, game.evictedId!)] : []),
    ],
  }
  for (const key of Object.keys(checkpoint)) {
    if (!equal(game[key as keyof LiveVotingState], expectedBase[key as keyof typeof expectedBase]))
      fail()
  }
  if (
    authority.context.phase !== game.phase ||
    authority.context.nominationLeaderId !== undefined ||
    !equal(
      authority.context.activeActorIds,
      expectedPlayers.filter(isActive).map((player) => player.id)
    ) ||
    !equal(authority.context.atRiskActorIds, game.nomineeIds) ||
    !equal(authority.context.powerHolderIds, [
      game.lohId,
      ...(game.posWinnerId ? [game.posWinnerId] : []),
    ]) ||
    !equal(Object.keys(authority.context.rolesByActor).sort(), [...ids].sort())
  )
    fail()
  for (const player of expectedPlayers) {
    const actor = authority.actors[player.id]
    if (
      actor.active !== isActive(player) ||
      !equal(actor.roles, rolesFor(game, player)) ||
      !equal(authority.context.rolesByActor[player.id], actor.roles) ||
      Object.values(actor.resources).some((value) => !Number.isFinite(value) || value < 0)
    )
      fail()
  }
  if (
    game.evictedId === authority.humanActorId &&
    Object.values(authority.actors[authority.humanActorId].resources).some((value) => value !== 0)
  )
    fail()
  if (!game.votes || typeof game.votes !== 'object' || Array.isArray(game.votes)) fail()
  const voters = eligibleVoters(checkpoint)
  if (
    voters.length !== 5 ||
    Object.entries(game.votes).some(
      ([voter, target]) => !voters.includes(voter) || !checkpoint.nomineeIds.includes(target)
    )
  )
    fail()
  if (game.phase === 'social_2') {
    if (
      Object.keys(game.votes).length ||
      game.awaitingHumanVote ||
      game.voteResults !== null ||
      game.pendingEviction !== null ||
      game.pendingExitContext !== null ||
      completed ||
      game.exitRecord !== null ||
      game.voteResultRecord !== null ||
      game.voteSummary !== null
    )
      fail()
    return
  }
  const awaitingHuman =
    voters.includes(authority.humanActorId) && !Object.hasOwn(game.votes, authority.humanActorId)
  if (
    game.awaitingHumanVote !== awaitingHuman ||
    voters.some((id) => id !== authority.humanActorId && !Object.hasOwn(game.votes, id))
  )
    fail()
  if (game.phase === 'live_vote') {
    if (
      game.voteResults !== null ||
      game.pendingEviction !== null ||
      game.pendingExitContext !== null ||
      completed ||
      game.exitRecord !== null ||
      game.voteResultRecord !== null ||
      game.voteSummary !== null
    )
      fail()
    return
  }
  if (awaitingHuman || Object.keys(game.votes).length !== 5) fail()
  const { voteCounts } = tallyClassicEvictionVotesFromRead({
    nomineeIds: checkpoint.nomineeIds,
    votes: game.votes,
    eligibleVoterIds: voters,
  })
  const leaders = getLeadingEvictionNomineeIdsFromRead(checkpoint.nomineeIds, voteCounts)
  // Five legal ballots over two nominees cannot tie. A tie here is corruption.
  if (leaders.length !== 1 || !equal(game.voteResults, voteCounts)) fail()
  const evicteeId = leaders[0]
  const round: ClassicExitRoundRead = {
    week: 1,
    leaderIds: [game.lohId],
    nomineeIds: [...checkpoint.nomineeIds],
    votesByVoterId: { ...game.votes },
    voteCounts: { ...voteCounts },
  }
  if (
    !equal(game.voteResultRecord, houseVoteRecord(checkpoint, voteCounts)) ||
    !equal(game.voteSummary, voteSummary(checkpoint, voteCounts, evicteeId))
  )
    fail()
  if (!completed) {
    if (
      !equal(game.pendingEviction, {
        evicteeId,
        evictionMessage: exitMessage(checkpoint, evicteeId),
      }) ||
      !equal(game.pendingExitContext, round) ||
      game.exitRecord !== null
    )
      fail()
  } else if (
    game.evictedId !== evicteeId ||
    game.pendingEviction !== null ||
    game.pendingExitContext !== null ||
    !equal(
      game.exitRecord,
      buildOrdinaryClassicSeasonExitData({
        ...checkpoint,
        playerId: evicteeId,
        pendingExitContext: round,
      })
    )
  )
    fail()
}

function guarded(
  game: LiveVotingState,
  authority: LiveAuthoritySnapshot
): LiveNominationRejection | null {
  try {
    assertLiveVotingState(game, authority)
  } catch {
    return 'unsupported_snapshot'
  }
  if (authority.controllerMode === 'SIMULATED_LOCAL') return 'local_controller'
  if (hasLiveClassicPendingWork(game, authority)) return 'pending_work'
  return null
}

function finish(gameplay: LiveVotingState, authority: LiveAuthoritySnapshot): LiveVotingResult {
  syncAuthority(gameplay, authority)
  authority.revision += 1
  assertLiveVotingState(gameplay, authority)
  return { status: 'applied', gameplay, authority }
}

/** Caller owns authenticated access, closed-window admission and transaction/replay. */
export function beginLiveVoting(
  safety: LiveSafetyState,
  authority: LiveAuthoritySnapshot
): LiveVotingResult {
  try {
    assertLiveSafetyState(safety, authority)
  } catch {
    return { status: 'rejected', reason: 'unsupported_snapshot' }
  }
  if (authority.controllerMode === 'SIMULATED_LOCAL')
    return { status: 'rejected', reason: 'local_controller' }
  if (hasLiveClassicPendingWork(safety, authority))
    return { status: 'rejected', reason: 'pending_work' }
  if (safety.phase !== 'social_2') return { status: 'rejected', reason: 'closed_window' }
  const game: LiveVotingState = {
    ...structuredClone(safety),
    schema: LIVE_VOTING_SCHEMA,
    profile: LIVE_VOTING_PROFILE,
    phase: 'social_2',
    safetyCheckpoint: structuredClone(safety),
    votes: {},
    voteResults: null,
    awaitingHumanVote: false,
    pendingEviction: null,
    pendingExitContext: null,
    evictedId: null,
    exitRecord: null,
    voteResultRecord: null,
    voteSummary: null,
  }
  return finish(game, structuredClone(authority))
}

function generateAiBallots(game: LiveVotingState, authority: LiveAuthoritySnapshot): void {
  const reads = getLiveClassicDecisionReads(game, authority)
  const campaigns = collectCampaignVoteTargets(authority.domain, game.week)
  const voters = eligibleVoters(game.safetyCheckpoint)
  for (const voter of game.players) {
    if (voter.isUser || !voters.includes(voter.id)) continue
    const selected = chooseAiEvictionVoteFromRead({
      week: 1,
      voterId: voter.id,
      voterIdentity: voter.aiGameIdentity,
      gameSeed: game.seed,
      activePlayerCount: 8,
      dramaSocialMode: true,
      hasStrategicAlliances: true,
      executedBackdoorTargetId: null,
      campaignTargets: campaigns[voter.id],
      candidates: game.nomineeIds.map((id) => {
        const candidate = game.players.find((player) => player.id === id)!
        const relationship = reads.relationships[voter.id]?.[id]
        const socialRead = reads.threats[voter.id]?.[id]
        return {
          nomineeId: id,
          isHuman: candidate.isUser,
          relationship,
          socialRead,
          threat: getAiThreatScoreFromRead({
            competitionThreatBonus: reads.competitionRead(candidate).threatBonus,
            observedSocialThreat: socialRead?.score,
            isCurrentLoh: id === game.lohId,
            hasLohStatus: candidate.status === 'loh' || candidate.status === 'loh+pos',
            ...candidate.stats,
          }),
          allianceRead: getStrategicAllianceDecisionRead(
            reads.alliances,
            voter.id,
            id,
            relationship
          ),
          knownJealousy: {
            contribution: 0,
            partnerId: null,
            evidenceDay: null,
            confidence: 0,
            source: null,
          },
        }
      }),
    }).selectedId
    if (!selected) throw new Error('Missing LIVE eviction ballot')
    game.votes[voter.id] = selected
  }
  game.awaitingHumanVote = voters.includes(authority.humanActorId)
}

export function advanceLiveVoting(
  gameplay: LiveVotingState,
  authority: LiveAuthoritySnapshot
): LiveVotingResult {
  const blocked = guarded(gameplay, authority)
  if (blocked) return { status: 'rejected', reason: blocked }
  if (gameplay.awaitingHumanVote || gameplay.pendingEviction)
    return { status: 'rejected', reason: 'pending_work' }
  if (gameplay.phase === 'eviction_results') return { status: 'rejected', reason: 'closed_window' }
  const game = structuredClone(gameplay)
  const nextAuthority = structuredClone(authority)
  game.seed = advanceClassicGameSeed(game.seed)
  game.phase = game.phase === 'social_2' ? 'live_vote' : 'eviction_results'
  if (game.phase === 'live_vote') generateAiBallots(game, nextAuthority)
  else {
    const { voteCounts, validVotesByVoterId } = tallyClassicEvictionVotesFromRead({
      nomineeIds: game.nomineeIds,
      votes: game.votes,
      eligibleVoterIds: eligibleVoters(game.safetyCheckpoint),
    })
    const leaders = getLeadingEvictionNomineeIdsFromRead(game.nomineeIds, voteCounts)
    if (leaders.length !== 1) return { status: 'rejected', reason: 'unsupported_snapshot' }
    const evicteeId = leaders[0]
    game.votes = validVotesByVoterId
    game.voteResults = voteCounts
    game.pendingExitContext = {
      week: 1,
      leaderIds: [game.lohId],
      nomineeIds: [...game.nomineeIds],
      votesByVoterId: { ...game.votes },
      voteCounts: { ...voteCounts },
    }
    game.voteResultRecord = houseVoteRecord(game.safetyCheckpoint, voteCounts)
    game.pendingEviction = {
      evicteeId,
      evictionMessage: exitMessage(game.safetyCheckpoint, evicteeId),
    }
    game.voteSummary = voteSummary(game.safetyCheckpoint, voteCounts, evicteeId)
  }
  syncAuthority(game, nextAuthority)
  // Production middleware maintains alliances after the game reducer, before ceremonies.
  maintainLiveClassicAlliances(game, nextAuthority)
  if (game.phase === 'eviction_results') {
    const event = recordRealityCeremonyOutcome(nextAuthority.domain, {
      kind: 'VOTES_REVEALED',
      day: 1,
      phase: game.phase,
      targetIds: [...new Set(Object.values(game.votes))],
      witnessIds: [...nextAuthority.context.activeActorIds],
      reason: 'The Hub vote was locked and revealed.',
      nominationStage: 'INITIAL_NOMINATION',
      publicEligible: false,
    })
    for (const [actorId, targetId] of Object.entries(game.votes)) {
      finalizeRealityVote(
        nextAuthority.domain,
        actorId,
        targetId,
        { day: 1, phase: game.phase },
        event.id,
        [...game.nomineeIds],
        { revealed: false }
      )
    }
  }
  return finish(game, nextAuthority)
}

export function applyLiveVote(
  gameplay: LiveVotingState,
  authority: LiveAuthoritySnapshot,
  targetId: string
): LiveVotingResult {
  const blocked = guarded(gameplay, authority)
  if (blocked) return { status: 'rejected', reason: blocked }
  if (gameplay.phase !== 'live_vote' || !gameplay.awaitingHumanVote)
    return { status: 'rejected', reason: 'closed_window' }
  if (!gameplay.nomineeIds.includes(targetId))
    return { status: 'rejected', reason: 'invalid_target' }
  const game = structuredClone(gameplay)
  const nextAuthority = structuredClone(authority)
  game.votes[authority.humanActorId] = targetId
  game.awaitingHumanVote = false
  finalizeRealityVote(
    nextAuthority.domain,
    authority.humanActorId,
    targetId,
    { day: 1, phase: 'live_vote' },
    `vote:1:${authority.humanActorId}`,
    [...game.nomineeIds],
    { revealed: false }
  )
  return finish(game, nextAuthority)
}

export function confirmLiveEviction(
  gameplay: LiveVotingState,
  authority: LiveAuthoritySnapshot,
  evicteeId: string
): LiveVotingResult {
  const blocked = guarded(gameplay, authority)
  if (blocked) return { status: 'rejected', reason: blocked }
  if (gameplay.phase !== 'eviction_results' || !gameplay.pendingEviction)
    return { status: 'rejected', reason: 'closed_window' }
  if (gameplay.pendingEviction.evicteeId !== evicteeId)
    return { status: 'rejected', reason: 'invalid_target' }
  const game = structuredClone(gameplay)
  const nextAuthority = structuredClone(authority)
  game.exitRecord = buildOrdinaryClassicSeasonExitData({ ...game, playerId: evicteeId })
  const evictee = game.players.find((player) => player.id === evicteeId)!
  Object.assign(
    evictee,
    getSeasonExitPlacement({ players: game.players, playerId: evicteeId, week: 1 })
  )
  evictee.status = getClassicEvictedStatus({ players: game.players, startingCastSize: 8 }, {})
  game.evictedId = evicteeId
  game.pendingEviction = null
  game.pendingExitContext = null
  game.nomineeIds = []
  game.posWinnerId = null
  game.povSavedId = null
  game.povProtectedIds = []
  for (const player of game.players) {
    if (isActive(player)) player.status = player.id === game.lohId ? 'loh' : 'active'
  }
  game.broadcasts.push(confirmationBroadcast(game.safetyCheckpoint, evicteeId))
  syncAuthority(game, nextAuthority)
  recordRealityCeremonyOutcome(nextAuthority.domain, {
    kind: 'EVICTION',
    day: 1,
    phase: game.phase,
    targetIds: [evicteeId],
    witnessIds: [...nextAuthority.context.activeActorIds],
    tags: [],
    reason: 'The Hub vote resulted in an elimination.',
    nominationStage: 'INITIAL_NOMINATION',
    publicEligible: false,
  })
  if (evictee.isUser)
    nextAuthority.actors[evicteeId].resources = { energy: 0, influence: 0, info: 0 }
  for (const survivorId of game.safetyCheckpoint.nomineeIds.filter((id) => id !== evicteeId)) {
    const resources = nextAuthority.actors[survivorId].resources
    const energy = addEarnedEnergy(resources.energy, CAL.survival.normalEnergy, 'drama')
    if (energy !== resources.energy) resources.energy = Math.max(0, Math.round(energy))
    resources.influence = Math.max(
      0,
      Math.min(
        DEFAULT_SOCIAL_RUNTIME_CONFIG.economy.influenceCap,
        Math.round(resources.influence + CAL.survival.normalInfluence)
      )
    )
  }
  // No day-end/Pulse transition or private-AI pruning before the next day adapter exists.
  return finish(game, nextAuthority)
}

/** Explicit public projection: AI ballot identities and private exit records never leave the server. */
export function getLiveVotingView(
  game: LiveVotingState,
  authority: LiveAuthoritySnapshot
): LiveVotingView {
  return {
    lohId: game.lohId,
    nomineeIds: [...game.nomineeIds],
    awaitingYourVote: game.awaitingHumanVote,
    eligibleVoteTargetIds: game.awaitingHumanVote ? [...game.nomineeIds] : [],
    yourVote: game.votes[authority.humanActorId] ?? null,
    counts: game.voteResults
      ? Object.fromEntries(
          game.safetyCheckpoint.nomineeIds.map((id) => [id, game.voteResults![id]])
        )
      : null,
    pendingEviction: game.pendingEviction
      ? { evicteeId: game.pendingEviction.evicteeId, message: game.pendingEviction.evictionMessage }
      : null,
    evictedId: game.evictedId,
    playerEliminated: game.evictedId === authority.humanActorId,
    complete: game.evictedId !== null,
    broadcasts: game.broadcasts.map(({ id, text, type, phase, templateId, resolved }) => ({
      id,
      text,
      type,
      phase,
      templateId,
      ...(resolved === undefined ? {} : { resolved }),
    })),
    voteSummary: game.voteSummary
      ? { text: game.voteSummary.text, type: 'vote', phase: 'eviction_results' }
      : null,
  }
}

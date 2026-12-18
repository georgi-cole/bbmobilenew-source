import { configureStore, type Middleware } from '@reduxjs/toolkit'
import { describe, expect, it, vi } from 'vitest'
import {
  advanceLiveNominations,
  createLiveNominationFixture,
} from '../../../server/live/nominationAuthority'
import { beginLiveSafety } from '../../../server/live/safetyAuthority'
import {
  advanceLiveVoting,
  applyLiveVote,
  beginLiveVoting,
  confirmLiveEviction,
  getLiveVotingView,
  type LiveVotingState,
} from '../../../server/live/votingAuthority'
import {
  createSafetyFixture,
  finishSafetyCeremony,
  playSafetyCompetition,
} from '../../../tests/live/safetyFixture'
import type { LiveAuthoritySnapshot } from '../../live/authority'
import { allianceManagementMiddleware } from '../../social/allianceManagementMiddleware'
import { evictedAiStateRetentionMiddleware } from '../../social/evictedAiStateRetentionMiddleware'
import { intelligenceMiddleware } from '../../social/intelligenceMiddleware'
import { nemesisStoryMiddleware } from '../../social/nemesisStoryMiddleware'
import { realityIntegrityMiddleware } from '../../social/realityIntegrityMiddleware'
import { relationshipResourcePolicyMiddleware } from '../../social/relationshipResourcePolicyMiddleware'
import { socialMiddleware } from '../../social/socialMiddleware'
import socialReducer from '../../social/socialSlice'
import { socialStrategyMiddleware } from '../../social/socialStrategyMiddleware'
import { projectRealityRelationshipsIntoLegacy } from '../../social/reality/legacyRelationshipProjection'
import { buildStrategicThreatSnapshot } from '../../social/strategicThreat'
import type { RelationshipsMap } from '../../social/types'
import type { GameState } from '../../types'
import challengeReducer from '../challengeSlice'
import { eliminatedSeasonResolutionMiddleware } from '../eliminatedSeasonResolutionMiddleware'
import gameReducer, {
  advance,
  createInitialGameState,
  finalizePendingEviction,
  getNominationTargetScore,
  submitHumanVote,
} from '../gameSlice'
import { withLohNominationPlanning } from '../lohNominationPlanning'
import { tribunalEligibilityMiddleware } from '../tribunalEligibilityMiddleware'
import { withImmediateVoxPublicMode } from '../voxPublicModeReducer'

// The provisioned LIVE profile pauses these generators with empty queues.
// Decision reducers, ceremony recording, alliance request maintenance and
// calibrated resource policy remain the real browser implementations.
vi.mock('../../social/incomingInteractionAutonomy', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../social/incomingInteractionAutonomy')>()),
  scheduleIncomingInteractionsForPhase: vi.fn(),
}))
vi.mock('../../social/incomingInteractionScheduler', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../social/incomingInteractionScheduler')>()),
  deliverScheduledIncomingInteractionsForPhase: vi.fn(),
}))
vi.mock('../../social/dramaModeEngine', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../social/dramaModeEngine')>()),
  advanceDramaNetwork: ({ network }: { network: unknown }) => ({
    network,
    relationshipEffects: [],
    publicAnnouncement: null,
  }),
}))
vi.mock('../../social/reality/allianceAutonomy', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../social/reality/allianceAutonomy')>()),
  evaluateAllianceAutonomy: () => false,
}))
vi.mock('../../social/aiAlliancePlanning', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../social/aiAlliancePlanning')>()),
  planAiAllianceProposal: () => null,
}))
vi.mock('../../social/aiFacadeStrategy', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../social/aiFacadeStrategy')>()),
  runAiFacadeNegotiation: vi.fn(),
}))
vi.mock('../../social/socialAIDriver', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../social/socialAIDriver')>()
  return {
    ...actual,
    socialAIDriver: { ...actual.socialAIDriver, runStrategicCheckpoint: vi.fn() },
  }
})

const classicReducer = withImmediateVoxPublicMode(
  withLohNominationPlanning(gameReducer, getNominationTargetScore)
)

function classicState(gameplay: LiveVotingState, authority: LiveAuthoritySnapshot): GameState {
  const state = createInitialGameState({
    gameId: gameplay.gameId,
    seed: gameplay.seed,
    twinShockConsumed: true,
    houseWelcomeCast: false,
  })
  state.mode = 'classic'
  state.cfg = { ...state.cfg, tribunalStartingCastSize: 8, tribunalSize: 5 }
  state.expansionMode = null
  state.week = gameplay.week
  state.phase = gameplay.phase
  state.dramaSocialMode = true
  state.publicModeEnabled = false
  state.pendingPublicModeEnabled = null
  state.weekendsEnabledForSeason = false
  state.weekendsEnabledAtSeasonStart = false
  state.weekendInterlude = null
  state.houseWelcome = undefined
  state.players = gameplay.players.map((player) => ({
    id: player.id,
    name: player.name,
    avatar: '🙂',
    isUser: player.isUser,
    status: player.status,
    stats: { ...player.stats },
    aiGameIdentity: structuredClone(player.aiGameIdentity),
    competitionProfile: structuredClone(player.competitionProfile),
    evictedAtWeek: player.evictedAtWeek,
    seasonPlacement: player.seasonPlacement,
  }))
  state.competitionSeasonStateByPlayerId = Object.fromEntries(
    gameplay.players.flatMap((player) =>
      player.competitionSeason ? [[player.id, structuredClone(player.competitionSeason)]] : []
    )
  )
  state.lohId = gameplay.lohId
  state.nomineeIds = [...gameplay.nomineeIds]
  state.awaitingNominations = gameplay.awaitingNominations
  state.lohNominationPlan = structuredClone(gameplay.lohNominationPlan)
  state.currentWeekNominationRecord = structuredClone(gameplay.currentWeekNominationRecord)
  state.lohSocialPlan = null
  state.lastWeekNominationRecord = null
  state.nominationContext = null
  state.posWinnerId = gameplay.posWinnerId
  state.povSavedId = gameplay.povSavedId
  state.povProtectedIds = [...gameplay.povProtectedIds]
  state.replacementNomineeIds = [...gameplay.replacementNomineeIds]
  state.replacementNeeded = gameplay.replacementNeeded
  state.awaitingPovDecision = gameplay.awaitingPovDecision
  state.awaitingPovSaveTarget = gameplay.awaitingPovSaveTarget
  state.aiReplacementStep = gameplay.aiReplacementStep
  state.aiReplacementWaiting = gameplay.aiReplacementWaiting
  state.lohSafetyAdvice = structuredClone(gameplay.lohSafetyAdvice)
  state.votes = { ...gameplay.votes }
  state.voteResults = structuredClone(gameplay.voteResults)
  state.voteResultsMode = 'house'
  state.awaitingHumanVote = gameplay.awaitingHumanVote
  state.awaitingTieBreak = false
  state.tiedNomineeIds = []
  state.pendingEviction = structuredClone(gameplay.pendingEviction)
  state.pendingExitContext = gameplay.pendingExitContext
    ? {
        week: gameplay.pendingExitContext.week,
        leaderIds: [...gameplay.pendingExitContext.leaderIds],
        nomineeIds: [...gameplay.pendingExitContext.nomineeIds],
        votesByVoterId: { ...gameplay.pendingExitContext.votesByVoterId },
        voteCounts: { ...gameplay.pendingExitContext.voteCounts },
      }
    : null
  state.history = []
  state.storeNominationProtections = []
  state.missionPowers = {}
  state.pregnancyStory = { attempts: [], activePregnancies: {} }
  state.holdTheWallSafetyDeal = null
  state.pendingMinigame = null
  state.pendingForcedShock = null
  state.dayStartShock = null
  state.depressionShock = undefined
  state.twinShockResolution = null
  if (state.cupidArrow) state.cupidArrow.status = 'inactive'
  if (state.voxPopuli) state.voxPopuli.status = 'inactive'
  if (state.bellaWill) {
    state.bellaWill.active = false
    state.bellaWill.inherited = false
  }
  state.tvFeed = []
  state.broadcastQueue = []
  state.activeBroadcastEventId = null
  state.broadcastOverrides = {}
  state.customBroadcasts = []

  const relationships: RelationshipsMap = {}
  projectRealityRelationshipsIntoLegacy(authority.domain, relationships)
  state.strategicRelationships = relationships
  state.strategicThreatReadsByActorId = buildStrategicThreatSnapshot({
    reality: authority.domain,
    players: state.players,
  })
  state.strategicAlliances = Object.values(authority.domain.alliances).map((alliance) => ({
    id: alliance.id,
    memberIds: [...alliance.memberIds],
    leaderIds: [...alliance.leaderIds],
    status: alliance.status,
    cohesion: alliance.cohesion,
    fractureRisk: alliance.fractureRisk,
    currentTargetIds: [...alliance.currentTargetIds],
    fallbackTargetIds: [...alliance.fallbackTargetIds],
    memberCommitment: { ...alliance.memberCommitment },
    memberPerceivedStatus: { ...alliance.memberPerceivedStatus },
    memberPlanBeliefs: Object.fromEntries(
      Object.entries(alliance.memberPlanBeliefs).map(([id, plans]) => [id, [...plans]])
    ),
    infiltratorIds: [...alliance.infiltratorIds],
  }))
  return state
}

function applied<T>(
  result:
    | { status: 'applied'; gameplay: T; authority: LiveAuthoritySnapshot }
    | { status: 'rejected'; reason: string }
) {
  if (result.status !== 'applied') throw new Error(`LIVE rejected: ${result.reason}`)
  return result
}

const pausedSchedulers: Middleware = () => (next) => (action) => {
  const type = (action as { type?: string }).type
  // This includes the post-Safety thank-you scheduler. The LIVE profile keeps
  // this queue empty instead of introducing an undeliverable browser dialogue.
  if (type === 'social/scheduleIncomingInteraction' || type === 'social/pushIncomingInteraction')
    return action
  return next(action)
}

function createBrowser(gameplay: LiveVotingState, authority: LiveAuthoritySnapshot) {
  const social = structuredClone(socialReducer(undefined, { type: '@@init' }))
  social.reality = structuredClone(authority.domain)
  projectRealityRelationshipsIntoLegacy(social.reality, social.relationships)
  for (const actor of Object.values(authority.actors)) {
    social.energyBank[actor.id] = actor.resources.energy
    social.influenceBank[actor.id] = actor.resources.influence
    social.infoBank[actor.id] = actor.resources.info
  }
  return configureStore({
    reducer: { game: classicReducer, social: socialReducer, challenge: challengeReducer },
    preloadedState: { game: classicState(gameplay, authority), social },
    middleware: (getDefaultMiddleware) =>
      getDefaultMiddleware({ serializableCheck: false, immutableCheck: false }).concat(
        pausedSchedulers,
        eliminatedSeasonResolutionMiddleware,
        tribunalEligibilityMiddleware,
        evictedAiStateRetentionMiddleware,
        realityIntegrityMiddleware,
        intelligenceMiddleware,
        socialStrategyMiddleware,
        relationshipResourcePolicyMiddleware,
        socialMiddleware,
        nemesisStoryMiddleware,
        allianceManagementMiddleware
      ),
  })
}

function comparableGame(state: GameState | LiveVotingState) {
  return {
    phase: state.phase,
    week: state.week,
    seed: state.seed,
    lohId: state.lohId,
    nomineeIds: state.nomineeIds,
    currentWeekNominationRecord: state.currentWeekNominationRecord,
    lohNominationPlan: state.lohNominationPlan,
    posWinnerId: state.posWinnerId,
    povSavedId: state.povSavedId,
    povProtectedIds: state.povProtectedIds ?? [],
    replacementNomineeIds: state.replacementNomineeIds ?? [],
    replacementNeeded: state.replacementNeeded,
    awaitingPovDecision: state.awaitingPovDecision,
    awaitingPovSaveTarget: state.awaitingPovSaveTarget,
    aiReplacementStep: state.aiReplacementStep,
    aiReplacementWaiting: state.aiReplacementWaiting,
    votes: state.votes,
    voteResults: state.voteResults,
    awaitingHumanVote: state.awaitingHumanVote,
    pendingEviction: state.pendingEviction,
    pendingExitContext: state.pendingExitContext,
    players: state.players.map((player) => ({
      id: player.id,
      status: player.status,
      stats: player.stats,
      evictedAtWeek: player.evictedAtWeek,
      seasonPlacement: player.seasonPlacement,
    })),
  }
}

function runtime(safety: ReturnType<typeof createSafetyFixture>) {
  let live = applied(beginLiveVoting(safety.gameplay, safety.authority))
  const browser = createBrowser(live.gameplay, live.authority)
  const initialBroadcastCount = live.gameplay.broadcasts.length

  function expectParity() {
    const state = browser.getState()
    expect(comparableGame(live.gameplay)).toEqual(comparableGame(state.game))
    expect(live.authority.domain).toEqual(state.social.reality)
    for (const actor of Object.values(live.authority.actors)) {
      expect(actor.resources, `${actor.id} resources`).toEqual({
        energy: state.social.energyBank[actor.id],
        influence: state.social.influenceBank[actor.id],
        info: state.social.infoBank[actor.id],
      })
    }
    expect(state.social.incomingInteractions).toEqual([])
    expect(state.social.scheduledIncomingInteractions).toEqual([])
    expect(state.game.awaitingTieBreak).toBe(false)
    expect(state.game.tiedNomineeIds ?? []).toEqual([])

    const resultRecords = (state.game.history ?? []).filter(
      (event) => event.type === 'houseVoteResult'
    )
    const exitRecords = (state.game.history ?? []).filter((event) => event.type === 'seasonExit')
    expect(resultRecords.map((event) => event.data)).toEqual(
      live.gameplay.voteResultRecord ? [live.gameplay.voteResultRecord] : []
    )
    expect(exitRecords.map((event) => event.data)).toEqual(
      live.gameplay.exitRecord ? [live.gameplay.exitRecord] : []
    )
    for (const event of live.gameplay.broadcasts.slice(initialBroadcastCount)) {
      const actual = state.game.tvFeed.filter((item) => item.text === event.text)
      expect(actual, event.templateId).toHaveLength(1)
      expect(actual[0].type).toBe(event.type)
      expect(actual[0].meta?.phase).toBe(event.phase)
      expect(actual[0].meta?.week).toBe(1)
    }
    const voteSummaries = state.game.tvFeed.filter((event) => event.meta?.evictionVoteResults)
    if (live.gameplay.voteSummary) {
      expect(voteSummaries).toHaveLength(1)
      expect(voteSummaries[0]).toMatchObject({
        text: live.gameplay.voteSummary.text,
        type: 'vote',
        source: 'system',
        channels: ['mainLog'],
        meta: {
          phase: 'eviction_results',
          week: 1,
          voteCounts: live.gameplay.voteResults,
          voteResultsMode: 'house',
        },
      })
    } else expect(voteSummaries).toEqual([])

    const view = getLiveVotingView(live.gameplay, live.authority)
    for (const privateField of [
      'votes',
      'votesByVoterId',
      'pendingExitContext',
      'exitRecord',
      'safetyCheckpoint',
      'decisionReasons',
    ])
      expect(JSON.stringify(view)).not.toContain(`"${privateField}":`)
    expect(view.counts).toEqual(live.gameplay.voteResults)
    expect(view.yourVote).toBe(live.gameplay.votes[live.authority.humanActorId] ?? null)
  }

  function advanceBoth() {
    live = applied(advanceLiveVoting(live.gameplay, live.authority))
    browser.dispatch(advance())
    expectParity()
  }

  function voteBoth(targetId: string) {
    const seed = live.gameplay.seed
    live = applied(applyLiveVote(live.gameplay, live.authority, targetId))
    browser.dispatch(submitHumanVote(targetId))
    expect(live.gameplay.seed).toBe(seed)
    expectParity()
  }

  function confirmBoth() {
    const seed = live.gameplay.seed
    const evicteeId = live.gameplay.pendingEviction!.evicteeId
    live = applied(confirmLiveEviction(live.gameplay, live.authority, evicteeId))
    browser.dispatch(finalizePendingEviction(evicteeId))
    expect(live.gameplay.seed).toBe(seed)
    expectParity()
    return evicteeId
  }

  expectParity()
  return {
    get live() {
      return live
    },
    browser,
    expectParity,
    advanceBoth,
    voteBoth,
    confirmBoth,
  }
}

function completedSafety(options: Parameters<typeof createSafetyFixture>[0] = {}) {
  return finishSafetyCeremony(playSafetyCompetition(createSafetyFixture(options)), false)
}

/** Select the human before provisioning, then execute every actual nomination/Safety rule. */
function nominatedHumanSafety(seed: number) {
  const fixture = createLiveNominationFixture({ seed })
  const humanId = fixture.gameplay.lohNominationPlan!.initialNomineeIds[0]
  fixture.authority.humanActorId = humanId
  for (const player of fixture.gameplay.players) {
    player.isUser = player.id === humanId
    fixture.authority.actors[player.id].isHuman = player.isUser
  }
  let nomination = applied(advanceLiveNominations(fixture.gameplay, fixture.authority))
  nomination = applied(advanceLiveNominations(nomination.gameplay, nomination.authority))
  const safety = applied(beginLiveSafety(nomination.gameplay, nomination.authority))
  return finishSafetyCeremony(playSafetyCompetition(safety), false)
}

describe('LIVE voting parity with Classic decisions, private votes and actual exit middleware', () => {
  it('requires the eligible human ballot before revealing aggregate results and committing one exit', () => {
    const pair = runtime(completedSafety({ seed: 17 }))
    pair.advanceBoth()
    expect(pair.live.gameplay.phase).toBe('live_vote')
    expect(pair.live.gameplay.awaitingHumanVote).toBe(true)
    expect(Object.keys(pair.live.gameplay.votes)).toHaveLength(4)
    expect(getLiveVotingView(pair.live.gameplay, pair.live.authority).counts).toBeNull()
    const seed = pair.live.gameplay.seed
    const untouchedDomain = structuredClone(pair.live.authority.domain)
    expect(advanceLiveVoting(pair.live.gameplay, pair.live.authority)).toEqual({
      status: 'rejected',
      reason: 'pending_work',
    })
    // The reducer also refuses progression. Legacy middleware has a separate
    // repeat-bonus quirk on this impermissible programmatic advance; the paired
    // runtime compares accepted commands rather than reproducing that reward.
    expect(classicReducer(pair.browser.getState().game, advance())).toEqual(
      pair.browser.getState().game
    )
    pair.expectParity()
    expect(pair.live.gameplay.seed).toBe(seed)
    expect(pair.live.authority.domain).toEqual(untouchedDomain)

    pair.voteBoth(pair.live.gameplay.nomineeIds[0])
    expect(Object.keys(pair.live.gameplay.votes)).toHaveLength(5)
    expect(getLiveVotingView(pair.live.gameplay, pair.live.authority).counts).toBeNull()
    pair.advanceBoth()
    const pending = pair.live.gameplay.pendingEviction!.evicteeId
    expect(pair.live.gameplay.players.find((player) => player.id === pending)!.status).toBe(
      'nominated'
    )
    expect(pair.live.gameplay.exitRecord).toBeNull()
    const finalBallots = structuredClone(pair.live.gameplay.votes)
    const evicteeId = pair.confirmBoth()
    expect(pair.live.gameplay.phase).toBe('eviction_results')
    expect(pair.live.gameplay.players.find((player) => player.id === evicteeId)).toMatchObject({
      status: 'evicted',
      evictedAtWeek: 1,
      seasonPlacement: 8,
    })
    expect(pair.live.gameplay.nomineeIds).toEqual([])
    expect(pair.live.gameplay.posWinnerId).toBeNull()
    expect(pair.live.gameplay.povProtectedIds).toEqual([])
    expect(pair.live.gameplay.votes).toEqual(finalBallots)
    expect(pair.live.gameplay.exitRecord?.votesByVoterId).toEqual(finalBallots)
    expect(pair.live.authority.context.activeActorIds).toHaveLength(7)
    expect(pair.live.authority.domain.contestants[evicteeId]).toBeDefined()
    expect(advanceLiveVoting(pair.live.gameplay, pair.live.authority)).toEqual({
      status: 'rejected',
      reason: 'closed_window',
    })
  })

  it.each([2, 78, 88])(
    'preserves canonical votes and exit effects after Safety branch seed %s',
    (seed) => {
      const pair = runtime(completedSafety({ seed }))
      pair.advanceBoth()
      if (pair.live.gameplay.awaitingHumanVote) pair.voteBoth(pair.live.gameplay.nomineeIds[1])
      pair.advanceBoth()
      expect(
        Object.values(pair.live.gameplay.voteResults!).reduce((sum, count) => sum + count, 0)
      ).toBe(5)
      pair.confirmBoth()
    }
  )

  it('gives a human LOH no ordinary ballot and commits all five AI votes', () => {
    const pair = runtime(completedSafety({ humanLoh: true, seed: 17 }))
    pair.advanceBoth()
    expect(pair.live.gameplay.awaitingHumanVote).toBe(false)
    expect(Object.keys(pair.live.gameplay.votes)).toHaveLength(5)
    expect(pair.live.gameplay.votes[pair.live.authority.humanActorId]).toBeUndefined()
    expect(
      getLiveVotingView(pair.live.gameplay, pair.live.authority).eligibleVoteTargetIds
    ).toEqual([])
    pair.advanceBoth()
    pair.confirmBoth()
  })

  it('finalizes a legally nominated human exit and drains only their social resources', () => {
    const pair = runtime(nominatedHumanSafety(17))
    const humanId = pair.live.authority.humanActorId
    expect(pair.live.gameplay.nomineeIds).toContain(humanId)
    pair.advanceBoth()
    expect(pair.live.gameplay.awaitingHumanVote).toBe(false)
    expect(pair.live.gameplay.votes[humanId]).toBeUndefined()
    pair.advanceBoth()
    expect(pair.live.gameplay.pendingEviction!.evicteeId).toBe(humanId)
    pair.confirmBoth()
    expect(pair.live.authority.actors[humanId].resources).toEqual({
      energy: 0,
      influence: 0,
      info: 0,
    })
    expect(getLiveVotingView(pair.live.gameplay, pair.live.authority)).toMatchObject({
      playerEliminated: true,
      complete: true,
      evictedId: humanId,
    })
    // Canonical finalize has not resolved the rest of the season or advanced its day.
    expect(pair.browser.getState().game.week).toBe(1)
    expect(pair.browser.getState().game.phase).toBe('eviction_results')
    expect(
      (pair.browser.getState().game.history ?? []).filter((event) => event.type === 'seasonExit')
    ).toHaveLength(1)
  })
})

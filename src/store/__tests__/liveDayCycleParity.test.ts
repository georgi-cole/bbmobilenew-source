import { configureStore, type Middleware } from '@reduxjs/toolkit'
import { describe, expect, it, vi } from 'vitest'
import {
  advanceLiveNominations,
  commitLiveNominees,
  createLiveNominationFixture,
} from '../../../server/live/nominationAuthority'
import { beginLiveSafety } from '../../../server/live/safetyAuthority'
import {
  advanceLiveVoting,
  applyLiveVote,
  beginLiveVoting,
  confirmLiveEviction,
  type LiveVotingState,
} from '../../../server/live/votingAuthority'
import { finishSafetyCeremony, playSafetyCompetition } from '../../../tests/live/safetyFixture'
import { applyLiveSocialCommand, type LiveAuthoritySnapshot } from '../../live/authority'
import {
  advanceLiveDayCycle,
  beginLiveDayCycle,
  getLiveDayCycleView,
  type LiveDayCycleState,
} from '../../../server/live/dayCycleAuthority'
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
import type { RelationshipsMap, SocialActionLogEntry } from '../../social/types'
import type { GameState } from '../../types'
import challengeReducer from '../challengeSlice'
import { eliminatedSeasonResolutionMiddleware } from '../eliminatedSeasonResolutionMiddleware'
import gameReducer, {
  advance,
  createInitialGameState,
  getNominationTargetScore,
} from '../gameSlice'
import { withLohNominationPlanning } from '../lohNominationPlanning'
import { presentationConsistencyMiddleware } from '../presentationConsistencyMiddleware'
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
  state.season = 1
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
  state.tvFeed = gameplay.broadcasts.map((event, index) => ({
    id: event.id,
    text: event.text,
    type: event.type,
    timestamp: index + 1,
    source: 'system',
    channels: ['tv', 'mainLog'],
    meta: {
      phase: event.phase,
      week: 1,
      broadcastTemplateId: event.templateId,
      broadcastConsumed: event.resolved === true,
    },
  }))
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

function createBrowser(gameplay: LiveDayCycleState, authority: LiveAuthoritySnapshot) {
  const social = structuredClone(socialReducer(undefined, { type: '@@init' }))
  social.reality = structuredClone(authority.domain)
  // The supported v4 source stores authoritative receipt/event evidence instead
  // of browser display bookkeeping. The shared day readers need only this journal.
  social.actionHistory = structuredClone(gameplay.day1ActionEvidence) as SocialActionLogEntry[]
  social.participation = structuredClone(gameplay.participation)
  projectRealityRelationshipsIntoLegacy(social.reality, social.relationships)
  for (const actor of Object.values(authority.actors)) {
    social.energyBank[actor.id] = actor.resources.energy
    social.influenceBank[actor.id] = actor.resources.influence
    social.infoBank[actor.id] = actor.resources.info
  }
  return configureStore({
    reducer: { game: classicReducer, social: socialReducer, challenge: challengeReducer },
    preloadedState: { game: classicState(gameplay.votingCheckpoint, authority), social },
    middleware: (getDefaultMiddleware) =>
      getDefaultMiddleware({ serializableCheck: false, immutableCheck: false }).concat(
        pausedSchedulers,
        eliminatedSeasonResolutionMiddleware,
        tribunalEligibilityMiddleware,
        evictedAiStateRetentionMiddleware,
        realityIntegrityMiddleware,
        presentationConsistencyMiddleware,
        intelligenceMiddleware,
        socialStrategyMiddleware,
        relationshipResourcePolicyMiddleware,
        socialMiddleware,
        nemesisStoryMiddleware,
        allianceManagementMiddleware
      ),
  })
}

interface FixtureOptions {
  seed?: number
  humanLoh?: boolean
  humanOut?: boolean
  socialActions?: boolean
}

function completedVoting(options: FixtureOptions = {}) {
  const fixture = createLiveNominationFixture({
    seed: options.seed ?? 17,
    humanLoh: options.humanLoh,
  })
  if (options.humanOut) {
    // Choose the human before provisioning; all nominees, competition results,
    // ballots and the final exit are still produced by their canonical rules.
    const humanId = fixture.gameplay.lohNominationPlan!.initialNomineeIds[0]
    fixture.authority.humanActorId = humanId
    for (const player of fixture.gameplay.players) {
      player.isUser = player.id === humanId
      fixture.authority.actors[player.id].isHuman = player.isUser
    }
  }
  if (options.socialActions) {
    for (const actionId of ['compliment', 'protect'] as const) {
      const result = applyLiveSocialCommand(
        fixture.authority,
        { authenticatedAccountId: fixture.authority.ownerAccountId, enabledForAccount: true },
        {
          requestId: `day-one-${actionId}`,
          expectedRevision: fixture.authority.revision,
          actionId,
          targetId: 'lia',
        }
      )
      if (result.status !== 'applied')
        throw new Error(`Social action did not apply: ${result.status}`)
      fixture.authority = result.state
    }
  }
  let nomination = applied(advanceLiveNominations(fixture.gameplay, fixture.authority))
  nomination = applied(advanceLiveNominations(nomination.gameplay, nomination.authority))
  if (nomination.gameplay.awaitingNominations) {
    nomination = applied(
      commitLiveNominees(nomination.gameplay, nomination.authority, ['rae', 'finn'])
    )
  }
  const safety = finishSafetyCeremony(
    playSafetyCompetition(applied(beginLiveSafety(nomination.gameplay, nomination.authority))),
    false
  )
  let voting = applied(beginLiveVoting(safety.gameplay, safety.authority))
  voting = applied(advanceLiveVoting(voting.gameplay, voting.authority))
  if (voting.gameplay.awaitingHumanVote) {
    voting = applied(
      applyLiveVote(voting.gameplay, voting.authority, voting.gameplay.nomineeIds[0])
    )
  }
  voting = applied(advanceLiveVoting(voting.gameplay, voting.authority))
  return applied(
    confirmLiveEviction(
      voting.gameplay,
      voting.authority,
      voting.gameplay.pendingEviction!.evicteeId
    )
  )
}

function comparableGame(state: GameState | LiveDayCycleState) {
  return {
    week: state.week,
    phase: state.phase,
    seed: state.seed,
    lohId: state.lohId,
    prevHohId: state.prevHohId ?? null,
    lohNominationPlan: state.lohNominationPlan,
    currentWeekNominationRecord: state.currentWeekNominationRecord,
    lastWeekNominationRecord: state.lastWeekNominationRecord ?? null,
    nomineeIds: state.nomineeIds,
    posWinnerId: state.posWinnerId,
    povSavedId: state.povSavedId,
    povProtectedIds: state.povProtectedIds ?? [],
    replacementNomineeIds: state.replacementNomineeIds ?? [],
    replacementNeeded: state.replacementNeeded,
    awaitingNominations: state.awaitingNominations,
    awaitingPovDecision: state.awaitingPovDecision,
    awaitingPovSaveTarget: state.awaitingPovSaveTarget,
    awaitingHumanVote: state.awaitingHumanVote,
    aiReplacementStep: state.aiReplacementStep,
    aiReplacementWaiting: state.aiReplacementWaiting,
    votes: state.votes,
    voteResults: state.voteResults,
    pendingEviction: state.pendingEviction,
    players: state.players.map((player) => ({
      id: player.id,
      status: player.status,
      stats: player.stats,
      evictedAtWeek: player.evictedAtWeek,
      seasonPlacement: player.seasonPlacement,
    })),
  }
}

function runtime(options: FixtureOptions = {}) {
  const voting = completedVoting(options)
  let live = applied(beginLiveDayCycle(voting.gameplay, voting.authority))
  const browser = createBrowser(live.gameplay, live.authority)
  const initialSeed = live.gameplay.seed

  function expectParity() {
    const state = browser.getState()
    expect(comparableGame(live.gameplay)).toEqual(comparableGame(state.game))
    expect(live.authority.domain).toEqual(state.social.reality)
    expect(live.gameplay.participation).toEqual(state.social.participation)
    expect(live.gameplay.pulseChronicles).toEqual(state.game.pulseChronicles ?? [])
    expect(live.gameplay.weekStartRelSnapshot).toEqual(state.social.weekStartRelSnapshot)
    for (const actor of Object.values(live.authority.actors)) {
      const pruned = live.gameplay.prunedActorIds.includes(actor.id)
      expect(actor.resources, `${actor.id} resources`).toEqual({
        energy: state.social.energyBank[actor.id] ?? 0,
        influence: state.social.influenceBank[actor.id] ?? 0,
        info: state.social.infoBank[actor.id] ?? 0,
      })
      if (pruned) {
        expect(state.social.energyBank).not.toHaveProperty(actor.id)
        expect(state.social.influenceBank).not.toHaveProperty(actor.id)
        expect(state.social.infoBank).not.toHaveProperty(actor.id)
        expect(live.authority.domain.contestants).not.toHaveProperty(actor.id)
      }
    }
    expect(state.social.incomingInteractions).toEqual([])
    expect(state.social.scheduledIncomingInteractions).toEqual([])
    expect(state.social.socialMemory).toEqual({})
    expect(state.game.weekendInterlude).toBeNull()
    for (const event of live.gameplay.broadcasts) {
      const matches = state.game.tvFeed.filter((item) => item.text === event.text)
      expect(matches, event.templateId).toHaveLength(1)
      expect(matches[0].type).toBe(event.type)
      expect(matches[0].meta?.phase).toBe(event.phase)
      expect(event.resolved === true, `${event.templateId} consumption`).toBe(
        matches[0].meta?.broadcastConsumed === true
      )
    }
    const view = getLiveDayCycleView(live.gameplay, live.authority)
    for (const field of [
      'votingCheckpoint',
      'dayEndDomain',
      'day1ActionEvidence',
      'votesByVoterId',
      'receipts',
      'memoriesByOwner',
      'beliefsByOwner',
    ]) {
      expect(JSON.stringify(view)).not.toContain(`"${field}":`)
    }
  }

  function advanceBoth() {
    const revision = live.authority.revision
    live = applied(advanceLiveDayCycle(live.gameplay, live.authority))
    browser.dispatch(advance())
    expect(live.authority.revision).toBe(revision + 1)
    expectParity()
  }

  expect(live.gameplay.seed).toBe(voting.gameplay.seed)
  expectParity()
  return {
    get live() {
      return live
    },
    browser,
    initialSeed,
    advanceBoth,
    expectParity,
  }
}

describe('LIVE day boundary parity with actual Classic middleware order', () => {
  it('settles Day 1 once and enters Day 2 with canonical ambient state, resets and retention', () => {
    const pair = runtime()
    const source = structuredClone(pair.live)
    const evictedId = pair.live.gameplay.evictedId!
    const originalResources = Object.fromEntries(
      Object.values(pair.live.authority.actors).map((actor) => [actor.id, { ...actor.resources }])
    )
    pair.advanceBoth()
    expect(pair.live.gameplay.phase).toBe('week_end')
    expect(pair.live.gameplay.week).toBe(1)
    expect(pair.live.gameplay.seed).not.toBe(pair.initialSeed)
    expect(pair.live.gameplay.participation.processedDays).toEqual([1])
    expect(pair.live.gameplay.pulseChronicles).toHaveLength(1)
    expect(pair.live.gameplay.pulseChronicles[0]).toMatchObject({
      season: 1,
      day: 1,
      episodeKey: 'day:1',
      complete: true,
    })
    expect(pair.live.gameplay.prunedActorIds).toEqual([])
    expect(pair.live.authority.domain.contestants[evictedId]).toBeDefined()
    const archive = structuredClone(pair.live.gameplay.pulseChronicles)
    const firstSeed = pair.live.gameplay.seed
    pair.advanceBoth()
    expect(pair.live.gameplay.phase).toBe('week_start')
    expect(pair.live.gameplay.week).toBe(2)
    expect(pair.live.gameplay.seed).not.toBe(firstSeed)
    expect(pair.live.gameplay.prevHohId).toBe(source.gameplay.lohId)
    expect(pair.live.gameplay.lastWeekNominationRecord).toEqual(
      source.gameplay.currentWeekNominationRecord
    )
    expect(pair.live.gameplay.currentWeekNominationRecord).toBeNull()
    expect(pair.live.gameplay.lohNominationPlan).toBeNull()
    expect(pair.live.gameplay.lohId).toBeNull()
    expect(pair.live.gameplay.votes).toEqual({})
    expect(pair.live.gameplay.voteResults).toEqual(source.gameplay.voteResults)
    expect(pair.live.gameplay.pulseChronicles).toEqual(archive)
    expect(pair.live.gameplay.prunedActorIds).toEqual([evictedId])
    expect(pair.live.authority.domain.relationships[evictedId]).toEqual(
      source.authority.domain.relationships[evictedId]
    )
    for (const actor of Object.values(pair.live.authority.actors)) {
      if (actor.id !== evictedId) expect(actor.resources).toEqual(originalResources[actor.id])
    }
    expect(pair.live.authority.context.activeActorIds).toHaveLength(7)
    expect(pair.live.authority.context.powerHolderIds).toEqual([])
    expect(pair.live.authority.context.atRiskActorIds).toEqual([])
    expect(pair.live.authority.domain.relationships.lia.ali.lastAmbientFamiliarityDay).toBe(2)
    const oldBroadcasts = pair.browser
      .getState()
      .game.tvFeed.filter((event) => event.meta?.week === 1)
    expect(oldBroadcasts.length).toBeGreaterThan(0)
    expect(oldBroadcasts.every((event) => event.meta?.broadcastConsumed === true)).toBe(true)
    expect(advanceLiveDayCycle(pair.live.gameplay, pair.live.authority)).toEqual({
      status: 'rejected',
      reason: 'closed_window',
    })
  })

  it('credits real manual evidence and archives its player-visible Pulse once', () => {
    const pair = runtime({ socialActions: true })
    const humanId = pair.live.authority.humanActorId
    expect(pair.live.gameplay.day1ActionEvidence.map((entry) => entry.actionId)).toEqual([
      'compliment',
      'protect',
    ])
    pair.advanceBoth()
    expect(pair.live.gameplay.participation.recordsByActor[humanId][0]).toMatchObject({
      day: 1,
      credits: 2,
      contacts: ['lia'],
    })
    expect(pair.live.gameplay.pulseChronicles[0].capturedThroughTimestamp).toBeGreaterThan(0)
    const archive = structuredClone(pair.live.gameplay.pulseChronicles)
    pair.advanceBoth()
    expect(pair.live.gameplay.pulseChronicles).toEqual(archive)
  })

  it('retires the outgoing human LOH without granting the next social allowance', () => {
    const pair = runtime({ humanLoh: true })
    const humanId = pair.live.authority.humanActorId
    const resources = { ...pair.live.authority.actors[humanId].resources }
    pair.advanceBoth()
    expect(pair.live.gameplay.participation.recordsByActor[humanId][0].competitionWin).toBe(true)
    pair.advanceBoth()
    expect(pair.live.gameplay.prevHohId).toBe(humanId)
    expect(pair.live.gameplay.players.find((player) => player.id === humanId)!.status).toBe(
      'active'
    )
    expect(pair.live.authority.actors[humanId].resources).toEqual(resources)
  })

  it('closes the legally evicted human’s Day 1 and keeps the ordinary terminal boundary', () => {
    const pair = runtime({ humanOut: true })
    const humanId = pair.live.authority.humanActorId
    expect(pair.live.gameplay.evictedId).toBe(humanId)
    pair.advanceBoth()
    expect(pair.live.gameplay.phase).toBe('week_end')
    expect(pair.live.gameplay.pulseChronicles).toHaveLength(1)
    expect(pair.live.gameplay.participation.recordsByActor).not.toHaveProperty(humanId)
    expect(pair.live.authority.actors[humanId].active).toBe(false)
    expect(pair.live.authority.actors[humanId].resources).toEqual({
      energy: 0,
      influence: 0,
      info: 0,
    })
    expect(pair.live.gameplay.prunedActorIds).toEqual([])
    const before = structuredClone(pair.live)
    // Browser completion also closes Day 1; its normal pre-jury modal offers a
    // new season or home. LIVE refuses an invented spectator continuation.
    expect(advanceLiveDayCycle(pair.live.gameplay, pair.live.authority)).toEqual({
      status: 'rejected',
      reason: 'closed_window',
    })
    expect(pair.live).toEqual(before)
  })
})

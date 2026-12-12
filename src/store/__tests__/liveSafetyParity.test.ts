import { configureStore, type Middleware } from '@reduxjs/toolkit'
import { describe, expect, it, vi } from 'vitest'
import {
  advanceLiveNominations,
  createLiveNominationFixture,
} from '../../../server/live/nominationAuthority'
import {
  advanceLiveSafety,
  applyLiveSafetyCompetition,
  applyLiveSafetyDecision,
  beginLiveSafety,
  getLiveSafetyView,
  type LiveSafetyState,
} from '../../../server/live/safetyAuthority'
import { createSafetyFixture } from '../../../tests/live/safetyFixture'
import type { LiveAuthoritySnapshot } from '../../live/authority'
import { getGame } from '../../minigames/registry'
import {
  playShowdown,
  playWagerWave,
  wagerLimits,
  type Hand,
} from '../../minigames/socialChallenges/rps/rules'
import { allianceManagementMiddleware } from '../../social/allianceManagementMiddleware'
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
import challengeReducer, {
  clearChallengeIfCurrent,
  completeChallenge,
  setPendingChallenge,
} from '../challengeSlice'
import gameReducer, {
  advance,
  applyMinigameWinner,
  createInitialGameState,
  getNominationTargetScore,
  setReplacementNominee,
  submitPovDecision,
  submitPovSaveTarget,
  updateGamePRs,
} from '../gameSlice'
import { withLohNominationPlanning } from '../lohNominationPlanning'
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

function classicState(gameplay: LiveSafetyState, authority: LiveAuthoritySnapshot): GameState {
  const state = createInitialGameState({
    gameId: gameplay.gameId,
    seed: gameplay.seed,
    twinShockConsumed: true,
    houseWelcomeCast: false,
  })
  state.mode = 'classic'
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

function createBrowser(gameplay: LiveSafetyState, authority: LiveAuthoritySnapshot) {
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

function comparableGame(state: GameState | LiveSafetyState) {
  return {
    phase: state.phase,
    week: state.week,
    seed: state.seed,
    lohId: state.lohId,
    nomineeIds: state.nomineeIds,
    currentWeekNominationRecord: state.currentWeekNominationRecord,
    lohNominationPlan: state.lohNominationPlan,
    lohSafetyAdvice: state.lohSafetyAdvice ?? null,
    posWinnerId: state.posWinnerId,
    povSavedId: state.povSavedId,
    povProtectedIds: state.povProtectedIds ?? [],
    replacementNomineeIds: state.replacementNomineeIds ?? [],
    replacementNeeded: state.replacementNeeded,
    awaitingPovDecision: state.awaitingPovDecision,
    awaitingPovSaveTarget: state.awaitingPovSaveTarget,
    aiReplacementStep: state.aiReplacementStep,
    aiReplacementWaiting: state.aiReplacementWaiting,
    players: state.players.map((player) => ({
      id: player.id,
      status: player.status,
      stats: player.stats,
    })),
    competitionSeason:
      'schema' in state
        ? Object.fromEntries(
            state.players.flatMap((player) =>
              player.competitionSeason ? [[player.id, player.competitionSeason]] : []
            )
          )
        : state.competitionSeasonStateByPlayerId,
  }
}

let runSequence = 0

function runtime(start: ReturnType<typeof createSafetyFixture>) {
  let live = start
  const browser = createBrowser(live.gameplay, live.authority)
  const initialBroadcastCount = live.gameplay.broadcasts.length
  const runId = `runtime-parity:${++runSequence}`

  function expectParity() {
    const state = browser.getState()
    expect(comparableGame(live.gameplay)).toEqual(comparableGame(state.game))
    expect(live.authority.domain).toEqual(state.social.reality)
    for (const actor of Object.values(live.authority.actors)) {
      expect(actor.resources).toEqual({
        energy: state.social.energyBank[actor.id],
        influence: state.social.influenceBank[actor.id],
        info: state.social.infoBank[actor.id],
      })
    }
    expect(state.social.incomingInteractions).toEqual([])
    expect(state.social.scheduledIncomingInteractions).toEqual([])
    for (const event of live.gameplay.broadcasts.slice(initialBroadcastCount)) {
      const actual = state.game.tvFeed.filter((item) => item.text === event.text)
      expect(actual, event.templateId).toHaveLength(1)
      expect(actual[0].type, event.templateId).toBe(event.type)
      expect(actual[0].meta?.phase, event.templateId).toBe(event.phase)
      expect(actual[0].meta?.week, event.templateId).toBe(1)
    }
  }

  function advanceBoth() {
    live = applied(advanceLiveSafety(live.gameplay, live.authority))
    browser.dispatch(advance())
    expectParity()
  }

  function decision(command: Parameters<typeof applyLiveSafetyDecision>[2]) {
    const seed = live.gameplay.seed
    live = applied(applyLiveSafetyDecision(live.gameplay, live.authority, command))
    if (command.kind === 'use') browser.dispatch(submitPovDecision(command.use))
    else if (command.kind === 'save') browser.dispatch(submitPovSaveTarget(command.targetId))
    else browser.dispatch(setReplacementNominee(command.targetId))
    expect(live.gameplay.seed).toBe(seed)
    expectParity()
  }

  function competition(policy: 'rock' | 'win' = 'rock') {
    advanceBoth()
    advanceBoth()
    expect(live.gameplay.phase).toBe('pos_comp')
    const seed = live.gameplay.seed
    const participants = live.gameplay.players.map((player) => player.id)
    browser.dispatch(
      setPendingChallenge({
        id: runId,
        game: getGame('rockPaperScissors')!,
        seed,
        participants,
        phase: 'playing',
        aiScores: {},
        prizeType: 'POS',
        origin: { gameId: live.gameplay.gameId, week: 1, phase: 'pos_comp' },
      })
    )
    for (let step = 0; step < 500 && live.gameplay.phase === 'pos_comp'; step += 1) {
      const view = getLiveSafetyView(live.gameplay, live.authority).competition!
      let hand: Hand = 'rock'
      let wager: number | undefined
      if (view.awaitingYourChoice && policy === 'win') {
        // Test-only omniscient policy to reach the mandatory human self-save
        // case through real legal commands. Production exposes no seed/hands.
        const tournament = live.gameplay.competition!.tournament
        const preview =
          tournament.phase === 'wager' ? playWagerWave(tournament) : playShowdown(tournament)
        const pair = preview.results.find((result) =>
          result.pair.includes(live.authority.humanActorId)
        )!
        const opponentHand = pair.hands[pair.pair[0] === live.authority.humanActorId ? 1 : 0]
        hand = ({ rock: 'paper', paper: 'scissors', scissors: 'rock' } as const)[opponentHand]
        if (tournament.phase === 'wager')
          wager = wagerLimits(tournament, live.authority.humanActorId).max
      }
      live = applied(
        applyLiveSafetyCompetition(
          live.gameplay,
          live.authority,
          view.awaitingYourChoice
            ? {
                challengeId: view.id,
                kind: 'choose',
                hand,
                ...(wager !== undefined ? { wager } : {}),
              }
            : { challengeId: view.id, kind: 'advance' }
        )
      )
      expect(live.gameplay.seed).toBe(seed)
    }
    expect(live.gameplay.phase).toBe('pos_results')
    const result = live.gameplay.competition!.result!.completion
    // The production host calls the actual completion thunk, records PRs, and
    // then commits the already-authoritative winner after its visual ceremony.
    const winnerId = browser.dispatch(
      completeChallenge(
        participants.map((playerId) => ({ playerId, rawValue: result.rawResults[playerId] })),
        {
          authoritativeWinnerId: result.authoritativeWinnerId,
          authoritativeRankedIds: result.authoritativeRankedIds,
          keepPending: true,
        }
      ) as never
    )
    expect(winnerId).toBe(result.authoritativeWinnerId)
    browser.dispatch(
      updateGamePRs({
        gameKey: 'rockPaperScissors',
        scores: result.rawResults,
        lowerIsBetter: false,
      })
    )
    browser.dispatch(
      applyMinigameWinner({
        winnerId: result.authoritativeWinnerId!,
        participants,
        scores: result.rawResults,
        placements: result.authoritativeRankedIds,
        lastPlaceId: result.authoritativeLastPlaceId,
        lastPlaceType: result.lastPlaceType,
        runId,
        gameKey: 'rockPaperScissors',
        includePlacementBonuses: false,
        skipSeasonUpdate: true,
      })
    )
    browser.dispatch(clearChallengeIfCurrent(runId))
    expectParity()
  }

  return {
    get live() {
      return live
    },
    browser,
    expectParity,
    advanceBoth,
    decision,
    competition,
  }
}

function humanNomineeFixture(seed: number) {
  const fixture = createLiveNominationFixture({ seed })
  const humanId = fixture.gameplay.lohNominationPlan!.initialNomineeIds[0]
  fixture.authority.humanActorId = humanId
  for (const player of fixture.gameplay.players) {
    player.isUser = player.id === humanId
    fixture.authority.actors[player.id].isHuman = player.isUser
  }
  let nomination = applied(advanceLiveNominations(fixture.gameplay, fixture.authority))
  nomination = applied(advanceLiveNominations(nomination.gameplay, nomination.authority))
  return applied(beginLiveSafety(nomination.gameplay, nomination.authority))
}

describe('LIVE Safety parity with the real Classic reducer and ceremony/resource middleware', () => {
  it('keeps the AI hold path and clears Safety badges at the final social window', () => {
    const pair = runtime(createSafetyFixture({ seed: 17 }))
    pair.competition()
    expect(pair.live.gameplay.posWinnerId).toBe('finn')
    pair.advanceBoth()
    pair.advanceBoth()
    expect(pair.live.gameplay.povProtectedIds).toEqual([])
    pair.advanceBoth()
    expect(pair.live.gameplay.phase).toBe('social_2')
    expect(pair.live.gameplay.players.find((player) => player.id === 'finn')!.status).toBe('active')
  })

  it('forces a nominated AI to save themself and uses two distinct replacement RNG checkpoints', () => {
    const pair = runtime(createSafetyFixture({ seed: 2 }))
    pair.competition()
    expect(pair.live.gameplay.posWinnerId).toBe('rae')
    pair.advanceBoth()
    pair.advanceBoth()
    expect(pair.live.gameplay.povProtectedIds).toEqual(['rae'])
    expect(pair.live.gameplay.aiReplacementStep).toBe(1)
    const seedBefore = pair.live.gameplay.seed
    pair.advanceBoth()
    expect(pair.live.gameplay.aiReplacementStep).toBe(2)
    expect(pair.live.gameplay.seed).not.toBe(seedBefore)
    const seedSelecting = pair.live.gameplay.seed
    pair.advanceBoth()
    expect(pair.live.gameplay.aiReplacementStep).toBe(0)
    expect(pair.live.gameplay.seed).not.toBe(seedSelecting)
    expect(pair.live.gameplay.nomineeIds).toHaveLength(2)
    pair.advanceBoth()
    expect(pair.live.gameplay.phase).toBe('social_2')
  })

  it.each([
    { seed: 78, holderId: 'aria' },
    { seed: 88, holderId: 'lia' },
  ])('preserves a voluntary AI save and the replacement at seed $seed', ({ seed, holderId }) => {
    const pair = runtime(createSafetyFixture({ seed }))
    pair.competition()
    expect(pair.live.gameplay.posWinnerId).toBe(holderId)
    expect(pair.live.gameplay.nomineeIds).not.toContain(holderId)
    pair.advanceBoth()
    pair.advanceBoth()
    expect(pair.live.gameplay.povProtectedIds).toEqual(['rae'])
    expect(pair.live.gameplay.aiReplacementStep).toBe(1)
    pair.advanceBoth()
    pair.advanceBoth()
    expect(pair.live.gameplay.nomineeIds).toContain('mimi')
    expect(pair.live.gameplay.replacementNomineeIds).toEqual([])
    pair.advanceBoth()
    expect(pair.live.gameplay.phase).toBe('social_2')
    if (holderId === pair.live.gameplay.lohId) {
      expect(pair.live.gameplay.players.find((player) => player.id === holderId)!.status).toBe(
        'loh'
      )
    }
  })

  it.each([false, true])('waits for the human Safety decision (use=%s)', (use) => {
    const pair = runtime(createSafetyFixture({ seed: 24 }))
    pair.competition()
    expect(pair.live.gameplay.posWinnerId).toBe(pair.live.authority.humanActorId)
    pair.advanceBoth()
    pair.advanceBoth()
    expect(pair.live.gameplay.awaitingPovDecision).toBe(true)
    const stalled = advanceLiveSafety(pair.live.gameplay, pair.live.authority)
    expect(stalled).toEqual({ status: 'rejected', reason: 'pending_work' })
    pair.browser.dispatch(advance())
    pair.expectParity()
    pair.decision({ kind: 'use', use })
    if (use) {
      expect(pair.live.gameplay.awaitingPovSaveTarget).toBe(true)
      pair.decision({ kind: 'save', targetId: pair.live.gameplay.nomineeIds[0] })
      expect(pair.live.gameplay.aiReplacementStep).toBe(1)
      pair.advanceBoth()
      pair.advanceBoth()
    }
    pair.advanceBoth()
    expect(pair.live.gameplay.phase).toBe('social_2')
  })

  it('accepts a human LOH backup choice without a seed draw and keeps the saved player protected', () => {
    const pair = runtime(createSafetyFixture({ humanLoh: true, seed: 17 }))
    pair.competition()
    expect(pair.live.gameplay.posWinnerId).toBe('finn')
    pair.advanceBoth()
    pair.advanceBoth()
    expect(pair.live.gameplay.replacementNeeded).toBe(true)
    const view = getLiveSafetyView(pair.live.gameplay, pair.live.authority)
    pair.decision({ kind: 'replace', targetId: view.eligibleReplacementIds[0] })
    expect(pair.live.gameplay.povSavedId).toBeNull()
    expect(pair.live.gameplay.povProtectedIds).toEqual(['finn'])
    pair.advanceBoth()
    expect(pair.live.gameplay.phase).toBe('social_2')
  })

  it('forces the nominated human Safety holder to save themself', () => {
    const fixture = humanNomineeFixture(2)
    const pair = runtime(fixture)
    pair.competition('win')
    expect(pair.live.gameplay.posWinnerId).toBe(pair.live.authority.humanActorId)
    pair.advanceBoth()
    pair.advanceBoth()
    expect(pair.live.gameplay.awaitingPovDecision).toBe(false)
    expect(pair.live.gameplay.awaitingPovSaveTarget).toBe(false)
    expect(pair.live.gameplay.povProtectedIds).toEqual([pair.live.authority.humanActorId])
    pair.advanceBoth()
    pair.advanceBoth()
    pair.advanceBoth()
    expect(pair.live.gameplay.phase).toBe('social_2')
  })
})

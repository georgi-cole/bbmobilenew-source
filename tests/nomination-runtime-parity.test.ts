import { describe, expect, it } from 'vitest'
import {
  advanceLiveNominations,
  commitLiveNominees,
  createLiveNominationFixture,
  type LiveNominationResult,
  type LiveNominationState,
} from '../server/live/nominationAuthority'
import type { LiveAuthoritySnapshot } from '../src/live/authority'
import { recordSocialCeremony } from '../src/social/ceremonyRecorder'
import { recordRealityCeremonyOutcome } from '../src/social/reality/ceremonies'
import { projectRealityRelationshipsIntoLegacy } from '../src/social/reality/legacyRelationshipProjection'
import { recordRealityCeremony } from '../src/social/socialSlice'
import { buildStrategicThreatSnapshot } from '../src/social/strategicThreat'
import type { RelationshipsMap } from '../src/social/types'
import gameReducer, {
  advance,
  commitNominees,
  createInitialGameState,
  getEligibleNominationTargets,
  getNominationTargetScore,
} from '../src/store/gameSlice'
import {
  buildLohNominationPlan,
  withLohNominationPlanning,
} from '../src/store/lohNominationPlanning'
import { withImmediateVoxPublicMode } from '../src/store/voxPublicModeReducer'
import type { GameState } from '../src/types'

const classicReducer = withImmediateVoxPublicMode(
  withLohNominationPlanning(gameReducer, getNominationTargetScore)
)

function applied(result: LiveNominationResult) {
  expect(result.status).toBe('applied')
  if (result.status !== 'applied') throw new Error(`LIVE command rejected: ${result.reason}`)
  return result
}

/**
 * Match the provisioned Day 1 profile, not an arbitrary Classic save. Incoming
 * and Drama scheduling are paused with empty queues in this LIVE prototype;
 * the browser oracle exercises its actual game reducer and ceremony adapter.
 */
function classicState(gameplay: LiveNominationState, authority: LiveAuthoritySnapshot): GameState {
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

function comparableGame(state: GameState | LiveNominationState) {
  return {
    phase: state.phase,
    week: state.week,
    seed: state.seed,
    lohId: state.lohId,
    nomineeIds: state.nomineeIds,
    awaitingNominations: state.awaitingNominations,
    players: state.players.map((player) => ({
      id: player.id,
      status: player.status,
      stats: player.stats,
    })),
    currentWeekNominationRecord: state.currentWeekNominationRecord,
    lohNominationPlan: state.lohNominationPlan,
  }
}

function expectBroadcastParity(gameplay: LiveNominationState, browser: GameState) {
  for (const broadcast of gameplay.broadcasts) {
    const events = browser.tvFeed.filter((event) => event.text === broadcast.text)
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({
      type: broadcast.type,
      meta: { phase: broadcast.phase, week: gameplay.week },
    })
    if (broadcast.templateId === 'nominations.preparing') {
      expect(events[0].meta?.broadcastTemplateId).toBe(broadcast.templateId)
    }
    if (broadcast.templateId === 'nominations.choose') {
      expect(events[0].meta?.broadcastConsumed === true).toBe(broadcast.resolved === true)
    }
  }
}

function expectCanonicalCeremonyParity(
  before: LiveAuthoritySnapshot,
  after: LiveAuthoritySnapshot,
  browser: GameState
) {
  const reality = structuredClone(before.domain)
  const relationships: RelationshipsMap = {}
  projectRealityRelationshipsIntoLegacy(reality, relationships)
  let recordedCeremonies = 0
  recordSocialCeremony(
    {
      getState: () => ({ game: browser, social: { reality, relationships, commitments: [] } }),
      dispatch: (action) => {
        expect(recordRealityCeremony.match(action)).toBe(true)
        if (recordRealityCeremony.match(action)) {
          recordedCeremonies += 1
          expect(action.payload.publicEligible).toBe(false)
          expect(action.payload.eligibleAlternativeIds).toHaveLength(5)
          expect(action.payload.eligibleAlternativeIds).not.toEqual(
            expect.arrayContaining(browser.nomineeIds)
          )
          recordRealityCeremonyOutcome(reality, action.payload)
        }
        return action
      },
    },
    'NOMINATIONS_LOCKED',
    {
      actorId: browser.lohId,
      targetIds: browser.nomineeIds,
      reason: 'The nominations were made official.',
    }
  )
  expect(recordedCeremonies).toBe(1)
  expect(after.domain).toEqual(reality)
}

describe('LIVE nomination runtime parity with Classic', () => {
  it.each([0, 17, 42, 0xffffffff])(
    'keeps the canonical AI plan, seed, block and ceremony for seed %i',
    (seed) => {
      const fixture = createLiveNominationFixture({ seed })
      const browserStart = classicState(fixture.gameplay, fixture.authority)
      const original = structuredClone(fixture)
      const plan = fixture.gameplay.lohNominationPlan
      expect(plan).not.toBeNull()
      expect(buildLohNominationPlan(browserStart, getNominationTargetScore)).toEqual(plan)
      expect(getEligibleNominationTargets(browserStart, fixture.gameplay.lohId)).toHaveLength(7)

      const entered = applied(advanceLiveNominations(fixture.gameplay, fixture.authority))
      const browserEntered = classicReducer(browserStart, advance())
      expect(comparableGame(entered.gameplay)).toEqual(comparableGame(browserEntered))
      expect(entered.gameplay.phase).toBe('nominations')
      expect(entered.gameplay.lohNominationPlan).toEqual(plan)
      expect(entered.gameplay.nomineeIds).toEqual([])
      expectBroadcastParity(entered.gameplay, browserEntered)

      const locked = applied(advanceLiveNominations(entered.gameplay, entered.authority))
      const browserLocked = classicReducer(browserEntered, advance())
      expect(comparableGame(locked.gameplay)).toEqual(comparableGame(browserLocked))
      expect(locked.gameplay.phase).toBe('nomination_results')
      expect(locked.gameplay.nomineeIds).toEqual(plan!.initialNomineeIds)
      expect(locked.gameplay.lohNominationPlan?.status).toBe('initial_block_set')
      expectBroadcastParity(locked.gameplay, browserLocked)
      expectCanonicalCeremonyParity(entered.authority, locked.authority, browserLocked)
      expect(fixture).toEqual(original)
    }
  )

  it('waits for the human LOH and commits their block without advancing the seed', () => {
    const fixture = createLiveNominationFixture({ humanLoh: true, seed: 17 })
    const browserStart = classicState(fixture.gameplay, fixture.authority)
    expect(getEligibleNominationTargets(browserStart, fixture.gameplay.lohId)).toHaveLength(7)

    const entered = applied(advanceLiveNominations(fixture.gameplay, fixture.authority))
    const browserEntered = classicReducer(browserStart, advance())
    expect(comparableGame(entered.gameplay)).toEqual(comparableGame(browserEntered))
    expectBroadcastParity(entered.gameplay, browserEntered)

    const awaiting = applied(advanceLiveNominations(entered.gameplay, entered.authority))
    const browserAwaiting = classicReducer(browserEntered, advance())
    expect(comparableGame(awaiting.gameplay)).toEqual(comparableGame(browserAwaiting))
    expect(awaiting.gameplay.awaitingNominations).toBe(true)
    expect(awaiting.gameplay.nomineeIds).toEqual([])
    expect(awaiting.authority.context.nominationLeaderId).toBeUndefined()
    expectBroadcastParity(awaiting.gameplay, browserAwaiting)
    expect(advanceLiveNominations(awaiting.gameplay, awaiting.authority)).toEqual({
      status: 'rejected',
      reason: 'pending_work',
    })
    expect(comparableGame(classicReducer(browserAwaiting, advance()))).toEqual(
      comparableGame(browserAwaiting)
    )

    // Choosing an existing pact member exercises the real betrayal/relationship
    // consequences, not only an otherwise empty ceremony event.
    const nomineeIds = ['lia', 'rae']
    const locked = applied(commitLiveNominees(awaiting.gameplay, awaiting.authority, nomineeIds))
    const browserLocked = classicReducer(browserAwaiting, commitNominees(nomineeIds))
    expect(comparableGame(locked.gameplay)).toEqual(comparableGame(browserLocked))
    expect(locked.gameplay.seed).toBe(awaiting.gameplay.seed)
    expect(locked.gameplay.nomineeIds).toEqual(nomineeIds)
    expect(locked.gameplay.awaitingNominations).toBe(false)
    expect(locked.authority.context.nominationLeaderId).toBeUndefined()
    expectBroadcastParity(locked.gameplay, browserLocked)
    expectCanonicalCeremonyParity(awaiting.authority, locked.authority, browserLocked)
  })
})

// Integration tests for the socialAIDriver multi-resource affordability fix.
//
// Validates:
//  1. canAfford correctly gates action selection in the driver.
//  2. When an AI player has energy but lacks influence/info for an action,
//     the driver skips that action (actionsExecuted stays 0).
//  3. When all resources are available the driver executes the action normally.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { configureStore } from '@reduxjs/toolkit'
import socialReducer, {
  applyRealityRelationshipDelta,
  setEnergyBankEntry,
  setInfluenceBankEntry,
  setInfoBankEntry,
  initializeRealitySimulation,
} from '../../src/social/socialSlice'
import { initManeuvers, canAfford } from '../../src/social/SocialManeuvers'
import { normalizeActionCosts } from '../../src/social/smExecNormalize'
import { getActionById } from '../../src/social/SocialManeuvers'
import {
  setStore,
  start,
  stop,
  getStatus,
  runCurrentPhaseSynchronously,
} from '../../src/social/socialAIDriver'
import { socialConfig } from '../../src/social/socialConfig'
import * as SocialPolicy from '../../src/social/SocialPolicy'
import * as DramaPolicy from '../../src/social/dramaAIPolicy'

// ── Helpers ────────────────────────────────────────────────────────────────

function makeStore() {
  return configureStore({ reducer: { social: socialReducer } })
}

function makeFullStore(phase = 'social_1', targetIsUser = true) {
  // Include a minimal game slice so the driver can read players
  return configureStore({
    reducer: {
      social: socialReducer,
      game: (
        state: {
          players: Array<{ id: string; status: string; isUser?: boolean }>
          seed: number
          week: number
        } = {
          players: [
            { id: 'ai1', status: 'active', isUser: false },
            { id: 'p_human', status: 'active', isUser: targetIsUser },
            { id: 'ai2', status: 'active', isUser: false },
          ],
          seed: 42,
          week: 1,
          phase,
        }
      ) => state,
    },
  })
}

function makeRealityAiStore(houseStoryVersion?: 2) {
  return configureStore({
    reducer: {
      social: socialReducer,
      settings: (
        state = {
          gameUX: {
            dramaMode: true,
            romanceStorylines: true,
          },
        }
      ) => state,
      game: (
        state = {
          players: [
            { id: 'ai1', name: 'AI 1', status: 'active', isUser: false },
            { id: 'ai2', name: 'AI 2', status: 'active', isUser: false },
            { id: 'human', name: 'Human', status: 'active', isUser: true },
          ],
          seed: 42,
          gameId: 'live-social',
          week: 1,
          phase: 'social_1',
          mode: 'classic' as const,
          publicModeEnabled: false,
          lohId: null,
          posWinnerId: null,
          nomineeIds: [],
          povProtectedIds: [],
          ...(houseStoryVersion
            ? {
                liveSeason: { enabled: true, houseStoryVersion, version: 1, appliedReplyIds: [] },
              }
            : {}),
        }
      ) => state,
    },
  })
}

// ── canAfford unit tests (driver-context) ──────────────────────────────────

describe('canAfford – multi-resource combinations', () => {
  it('returns true when all costs are 0 and no banks are set', () => {
    const store = makeStore()
    initManeuvers(store)
    expect(canAfford('ai1', { energy: 0, influence: 0, info: 0 })).toBe(true)
  })

  it('returns false when influence is required but bank is empty', () => {
    const store = makeStore()
    initManeuvers(store)
    store.dispatch(setEnergyBankEntry({ playerId: 'ai1', value: 10 }))
    // influenceBank not set → 0
    expect(canAfford('ai1', { energy: 1, influence: 1, info: 0 })).toBe(false)
  })

  it('returns false when info is required but bank is empty', () => {
    const store = makeStore()
    initManeuvers(store)
    store.dispatch(setEnergyBankEntry({ playerId: 'ai1', value: 10 }))
    // infoBank not set → 0
    expect(canAfford('ai1', { energy: 1, influence: 0, info: 1 })).toBe(false)
  })

  it('returns true after provisioning all three resources', () => {
    const store = makeStore()
    initManeuvers(store)
    store.dispatch(setEnergyBankEntry({ playerId: 'ai1', value: 5 }))
    store.dispatch(setInfluenceBankEntry({ playerId: 'ai1', value: 2 }))
    store.dispatch(setInfoBankEntry({ playerId: 'ai1', value: 3 }))
    expect(canAfford('ai1', { energy: 5, influence: 2, info: 3 })).toBe(true)
  })
})

// ── AI driver skips unaffordable multi-resource actions ───────────────────

describe('socialAIDriver – canAfford gating', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    stop()
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('executes 0 actions when chosen action requires influence but player has none', () => {
    const store = makeFullStore()
    initManeuvers(store)
    setStore(store)

    // Give the AI player energy but no influence
    store.dispatch(setEnergyBankEntry({ playerId: 'ai1', value: 5 }))
    // influenceBank left empty (0)

    // Force the AI to always choose vote_rally ({ energy:2, influence:50 })
    vi.spyOn(SocialPolicy, 'chooseActionFor').mockReturnValue('vote_rally')

    start()
    vi.advanceTimersByTime(socialConfig.tickIntervalMs)

    expect(getStatus().actionsExecuted).toBe(0)
  })

  it('executes 0 actions when chosen action requires info but player has none', () => {
    const store = makeFullStore()
    initManeuvers(store)
    setStore(store)

    // Give the AI player energy but no info
    store.dispatch(setEnergyBankEntry({ playerId: 'ai1', value: 5 }))
    // infoBank left empty (0)

    // Force the AI to always choose rumor ({ energy:2, info:100 })
    vi.spyOn(SocialPolicy, 'chooseActionFor').mockReturnValue('rumor')

    start()
    vi.advanceTimersByTime(socialConfig.tickIntervalMs)

    expect(getStatus().actionsExecuted).toBe(0)
  })

  it('executes actions when all resources are available', () => {
    const store = makeFullStore()
    initManeuvers(store)
    setStore(store)

    // Give the AI player all resources needed for ally (energy=3, no influence/info required)
    store.dispatch(setEnergyBankEntry({ playerId: 'ai1', value: 5 }))

    // Force the AI to choose ally (plain energy cost only)
    vi.spyOn(SocialPolicy, 'chooseActionFor').mockReturnValue('ally')
    vi.spyOn(SocialPolicy, 'chooseTargetsFor').mockReturnValue(['p_human'])

    start()
    vi.advanceTimersByTime(socialConfig.tickIntervalMs)

    expect(getStatus().actionsExecuted).toBeGreaterThan(0)
    expect(store.getState().social.scheduledIncomingInteractions).toHaveLength(1)
    expect(store.getState().social.energyBank.ai1).toBe(2)
  })
})

describe('socialAIDriver – Reality resource settlement', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    stop()
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('settles and records Information and Influence earned by a resolved AI Reality action', () => {
    const store = makeRealityAiStore()
    initManeuvers(store as never)
    setStore(store as never)
    store.dispatch(setEnergyBankEntry({ playerId: 'ai1', value: 10 }))
    store.dispatch(setEnergyBankEntry({ playerId: 'ai2', value: 0 }))
    store.dispatch(setInfoBankEntry({ playerId: 'ai1', value: 0 }))
    store.dispatch(initializeRealitySimulation({ seed: 1, force: true }))

    vi.spyOn(DramaPolicy, 'chooseUtilityDramaAIMove').mockReturnValue(null)
    vi.spyOn(SocialPolicy, 'chooseActionFor').mockReturnValue('observe')

    start()
    vi.advanceTimersByTime(socialConfig.tickIntervalMs)

    expect(getStatus().actionsExecuted).toBe(1)
    expect(store.getState().social.energyBank.ai1).toBe(8)
    expect(store.getState().social.infoBank.ai1).toBe(100)
    expect(store.getState().social.influenceBank.ai1).toBe(1)
    expect(store.getState().social.actionHistory.at(-1)?.yieldsApplied).toEqual({
      influence: 1,
      info: 100,
    })
  })
})

// ── normalizeActionCosts integration with canAfford ───────────────────────

describe('normalizeActionCosts + canAfford integration', () => {
  it('a personal pact is affordable with two Energy and empty Influence and Information banks', () => {
    const store = makeStore()
    initManeuvers(store)
    store.dispatch(setEnergyBankEntry({ playerId: 'p1', value: 2 }))

    const action = getActionById('proposeAlliance')!
    const costs = normalizeActionCosts(action)
    expect(costs).toEqual({ energy: 2, influence: 0, info: 0 })
    expect(canAfford('p1', costs)).toBe(true)
  })

  it('a personal pact still requires enough Energy even when auxiliary banks are funded', () => {
    const store = makeStore()
    initManeuvers(store)
    store.dispatch(setEnergyBankEntry({ playerId: 'p1', value: 1 }))
    store.dispatch(setInfluenceBankEntry({ playerId: 'p1', value: 20 }))
    store.dispatch(setInfoBankEntry({ playerId: 'p1', value: 200 }))

    const action = getActionById('proposeAlliance')!
    const costs = normalizeActionCosts(action)
    expect(canAfford('p1', costs)).toBe(false)
  })

  it('rumor is unaffordable without info (costs info:100)', () => {
    const store = makeStore()
    initManeuvers(store)
    store.dispatch(setEnergyBankEntry({ playerId: 'p1', value: 10 }))

    const action = getActionById('rumor')!
    const costs = normalizeActionCosts(action)
    expect(costs).toEqual({ energy: 2, influence: 0, info: 100 })
    expect(canAfford('p1', costs)).toBe(false)
  })

  it('favor_request is affordable once denominated influence is provisioned (20+ pts)', () => {
    const store = makeStore()
    initManeuvers(store)
    store.dispatch(setEnergyBankEntry({ playerId: 'p1', value: 10 }))
    store.dispatch(setInfluenceBankEntry({ playerId: 'p1', value: 20 }))

    const action = getActionById('favor_request')!
    const costs = normalizeActionCosts(action)
    expect(costs).toEqual({ energy: 1, influence: 20, info: 0 })
    expect(canAfford('p1', costs)).toBe(true)
  })
})

describe('headless production social driver', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => {
    stop()
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('drains bounded AI work without timers and does not repeat completed actions', () => {
    const store = makeFullStore('social_1', false)
    initManeuvers(store)
    setStore(store)
    for (const playerId of ['ai1', 'p_human']) {
      store.dispatch(setEnergyBankEntry({ playerId, value: 100 }))
    }
    vi.spyOn(SocialPolicy, 'chooseActionFor').mockReturnValue('compliment')
    vi.spyOn(SocialPolicy, 'chooseTargetsFor').mockImplementation((id) => [
      id === 'ai1' ? 'p_human' : 'ai1',
    ])
    const count = runCurrentPhaseSynchronously()
    expect(count).toBeGreaterThan(0)
    expect(count).toBeLessThanOrEqual(2 * socialConfig.maxActionsPerPlayer)
    expect(getStatus().running).toBe(false)
    expect(vi.getTimerCount()).toBe(0)
    expect(runCurrentPhaseSynchronously()).toBe(0)
  })

  it('stops after bounded attempts when no candidate can execute', () => {
    const store = makeFullStore()
    initManeuvers(store)
    setStore(store)
    store.dispatch(setEnergyBankEntry({ playerId: 'ai1', value: 10 }))
    vi.spyOn(SocialPolicy, 'chooseActionFor').mockReturnValue('idle')
    expect(runCurrentPhaseSynchronously()).toBe(0)
    expect(getStatus().tickCount).toBeLessThanOrEqual(socialConfig.maxTicksPerPhase)
    expect(getStatus().running).toBe(false)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('lets new LIVE housemates open up in the background without player input or power cost', () => {
    const store = makeRealityAiStore(2)
    initManeuvers(store)
    setStore(store)
    store.dispatch(initializeRealitySimulation({ seed: 42 }))
    store.dispatch(setEnergyBankEntry({ playerId: 'ai1', value: 3 }))
    store.dispatch(setEnergyBankEntry({ playerId: 'human', value: 7 }))
    store.dispatch(
      applyRealityRelationshipDelta({
        sourceId: 'ai1',
        targetId: 'ai2',
        deltas: { warmth: 35, trust: 45 },
        day: 1,
        phase: 'social_1',
        eventId: 'earlier-support',
      })
    )
    runCurrentPhaseSynchronously()
    const { social } = store.getState()
    const conversation = social.reality.events.find((event) =>
      event.tags.includes('BACKGROUND_EXCHANGE')
    )
    expect(conversation).toMatchObject({
      actorId: 'ai1',
      actionId: 'share_personal_story',
      targetIds: ['ai2'],
      visibility: 'PAIR_ONLY',
    })
    expect(social.energyBank.ai1).toBeLessThan(3)
    expect(social.energyBank.human).toBe(7)
    expect(social.incomingInteractions).toEqual([])
    expect(social.reality.threads[conversation!.relatedThreadIds[0]].houseStoryBeats).toHaveLength(
      1
    )
  })

  it('cleans up when a candidate planner throws', () => {
    const store = makeFullStore()
    initManeuvers(store)
    setStore(store)
    store.dispatch(setEnergyBankEntry({ playerId: 'ai1', value: 10 }))
    vi.spyOn(SocialPolicy, 'chooseActionFor').mockImplementation(() => {
      throw Error('planner failure')
    })
    expect(() => runCurrentPhaseSynchronously()).toThrow('planner failure')
    expect(getStatus().running).toBe(false)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('does not run social work in a ceremony phase', () => {
    const store = makeFullStore('nominations')
    initManeuvers(store)
    setStore(store)
    store.dispatch(setEnergyBankEntry({ playerId: 'ai1', value: 10 }))
    expect(runCurrentPhaseSynchronously()).toBe(0)
    expect(store.getState().social.energyBank.ai1).toBe(10)
    expect(vi.getTimerCount()).toBe(0)
  })
})

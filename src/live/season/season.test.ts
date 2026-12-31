import { configureStore } from '@reduxjs/toolkit'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { launchSeasonWithContestant, parseNewSeasonMode } from '../../modes/launchSeason'
import { withLiveSeasonLaunch, getLiveSeasonLaunchIntent } from '../../modes/seasonLaunchIntent'
import socialReducer, {
  applyRealityRelationshipDelta,
  hydrateSocial,
  recordLiveConversationReaction,
} from '../../social/socialSlice'
import { visibleRealityEvents } from '../../social/reality/events'
import gameReducer, {
  configureLiveSeason,
  configureClassicLiveChat,
  activateCupidArrowNow,
  activateVoxPopuliNow,
  hydrateGame,
  resetGame,
  setWeekendsEnabledForSeason,
  setCupidArrowSchedule,
  setVoxPopuliSchedule,
  setSeasonExpansion,
} from '../../store/gameSlice'
import settingsReducer, {
  setGameUX,
  saveSettings,
  DEFAULT_SETTINGS,
} from '../../store/settingsSlice'
import profilesReducer, { saveProfilesState } from '../../store/profilesSlice'
import finaleReducer from '../../store/finaleSlice'
import publicOpinionReducer from '../../publicOpinion/publicOpinionSlice'
import challengeReducer from '../../store/challengeSlice'
import {
  createSavedSeasonSnapshot,
  loadSavedRunProfile,
  saveRunSnapshot,
} from '../../store/saveStatePersistence'
import { weekendSettingsMiddleware } from '../../store/weekendSettingsMiddleware'
import { applyLiveSeasonReplyEffect, type LiveSeasonReplyReceipt } from './effects'
import { getEffectiveSocialMode } from '../../social/socialMode'

const runtime = vi.hoisted(() => ({ enabled: true }))
vi.mock('./runtime', () => ({
  get isLiveSeasonRuntime() {
    return runtime.enabled
  },
}))

function makeStore() {
  return configureStore({
    reducer: {
      game: gameReducer,
      social: socialReducer,
      settings: settingsReducer,
      profiles: profilesReducer,
      finale: finaleReducer,
      publicOpinion: publicOpinionReducer,
      challenge: challengeReducer,
    },
    middleware: (getDefault) => getDefault().concat(weekendSettingsMiddleware),
  })
}

const contestant = {
  version: 1 as const,
  name: 'Georgi',
  avatar: '/assets/skins/You.png',
  bio: { age: '38', sex: 'Male', location: 'Sofia' },
}

function startConversation(store: ReturnType<typeof makeStore>) {
  launchSeasonWithContestant(store.dispatch, 'live', contestant, [])
  const game = store.getState().game
  const target = game.players.find((player) => !player.isUser)!
  const human = game.players.find((player) => player.isUser)!
  store.dispatch(hydrateGame({ ...game, phase: 'social_1', week: 3 }))
  store.dispatch(
    applyRealityRelationshipDelta({
      sourceId: target.id,
      targetId: human.id,
      deltas: {},
      day: 3,
      phase: 'social_1',
      eventId: 'initial-edge',
      meaningful: false,
    })
  )
  const receipt: LiveSeasonReplyReceipt = {
    requestId: 'reply-one',
    seasonId: game.gameId,
    day: 3,
    phase: 'social_1',
    targetId: target.id,
    effect: { warmth: 2, trust: 1, respect: -1, suspicion: 1 },
    text: 'Nominations and votes are separate game decisions.',
  }
  return { receipt, humanId: human.id, targetId: target.id }
}

describe('full-season LIVE launch and reply effects', () => {
  beforeEach(() => {
    runtime.enabled = true
    localStorage.clear()
    saveProfilesState({
      profiles: [{ id: 'live-owner', name: 'Georgi', avatar: '👤', createdAt: '2026-12-13' }],
      activeProfileId: 'live-owner',
      isGuest: false,
    })
  })

  it('starts the normal complete Classic roster with frozen LIVE metadata and no expansion', () => {
    saveSettings({
      ...DEFAULT_SETTINGS,
      sim: { ...DEFAULT_SETTINGS.sim, cupidArrowSeasonOverride: 1, voxPopuliSeasonOverride: 1 },
    })
    const store = makeStore()
    launchSeasonWithContestant(store.dispatch, 'live', contestant, [])
    const game = store.getState().game
    expect(game.liveSeason).toEqual({
      version: 1,
      enabled: true,
      weekendsEnabled: false,
      appliedReplyIds: [],
    })
    expect(game.phase).toBe('season_start')
    expect(game.players.length).toBeGreaterThan(8)
    expect(game.players.find((player) => player.isUser)?.name).toBe('Georgi')
    expect(game.expansionMode).toBeNull()
    expect(game.cupidArrow?.status).not.toBe('active')
    expect(game.voxPopuli?.status).not.toBe('active')
    expect(getLiveSeasonLaunchIntent()).toBe(false)
    expect(parseNewSeasonMode('live')).toBe('live')
    expect(
      getEffectiveSocialMode({
        game,
        settings: { gameUX: { dramaMode: false } },
        vip: { isActive: false },
      })
    ).toBe('drama')
    runtime.enabled = false
    expect(
      getEffectiveSocialMode({
        game,
        settings: { gameUX: { dramaMode: false } },
        vip: { isActive: false },
      })
    ).toBe('normal')
    runtime.enabled = true
    store.dispatch(setGameUX({ weekendsEnabled: true }))
    store.dispatch(setWeekendsEnabledForSeason(true))
    expect(store.getState().game.weekendsEnabledForSeason).toBe(false)
    store.dispatch(setCupidArrowSchedule(game.season))
    store.dispatch(activateCupidArrowNow())
    store.dispatch(setVoxPopuliSchedule(game.season))
    store.dispatch(activateVoxPopuliNow())
    store.dispatch(setSeasonExpansion('cupidArrow'))
    expect(store.getState().game.cupidArrow?.status).not.toBe('active')
    expect(store.getState().game.voxPopuli?.status).not.toBe('active')
    expect(store.getState().game.expansionMode).toBeNull()
    store.dispatch(hydrateGame({ ...store.getState().game, week: 7, phase: 'social_1' }))
    store.dispatch(setWeekendsEnabledForSeason(true))
    expect(store.getState().game.weekendsEnabledForSeason).toBe(false)
  })

  it('does not expose local LIVE launch outside the dedicated runtime or convert an existing run', () => {
    const store = makeStore()
    const before = store.getState().game
    runtime.enabled = false
    expect(parseNewSeasonMode('live')).toBe('classic')
    launchSeasonWithContestant(store.dispatch, 'live', contestant, [])
    expect(store.getState().game).toBe(before)
    store.dispatch(hydrateGame({ ...before, phase: 'social_1', week: 2 }))
    store.dispatch(configureLiveSeason())
    expect(store.getState().game.liveSeason).toBeUndefined()
    expect(() =>
      withLiveSeasonLaunch(() => {
        throw new Error('failed launch')
      })
    ).toThrow('failed launch')
    expect(getLiveSeasonLaunchIntent()).toBe(false)
  })

  it('adds chat to a restored Classic run while preserving its gameplay and Social rules', () => {
    const store = makeStore()
    launchSeasonWithContestant(store.dispatch, 'classic', contestant, [])
    const current = store.getState().game
    store.dispatch(hydrateGame({ ...current, week: 2, phase: 'social_1' }))
    const before = store.getState().game
    const socialMode = getEffectiveSocialMode({
      game: before,
      settings: { gameUX: { dramaMode: false } },
      vip: { isActive: false },
    })
    store.dispatch(configureClassicLiveChat())
    const game = store.getState().game
    expect(game).toEqual({
      ...before,
      liveSeason: {
        version: 1,
        enabled: true,
        classicHybrid: true,
        houseStoryVersion: 2,
        appliedReplyIds: [],
      },
    })
    expect(
      getEffectiveSocialMode({
        game,
        settings: { gameUX: { dramaMode: false } },
        vip: { isActive: false },
      })
    ).toBe(socialMode)

    store.dispatch(setGameUX({ weekendsEnabled: false }))
    store.dispatch(setGameUX({ weekendsEnabled: true }))
    expect(store.getState().game.weekendsEnabledForSeason).toBe(true)
    store.dispatch(setVoxPopuliSchedule(game.season))
    expect(store.getState().game.voxPopuli?.scheduledSeason).toBe(game.season)

    store.dispatch(
      hydrateGame({
        ...game,
        liveSeason: {
          version: 1,
          enabled: true,
          classicHybrid: true,
          appliedReplyIds: ['existing-reply'],
        },
      })
    )
    expect(store.getState().game.liveSeason).toMatchObject({
      classicHybrid: true,
      houseStoryVersion: 2,
      appliedReplyIds: ['existing-reply'],
    })
  })

  it('applies bounded NPC reactions once, persists the receipt, and does not execute chat text', () => {
    const store = makeStore()
    const { receipt, humanId, targetId } = startConversation(store)
    const before = store.getState().social.reality.relationships[targetId]![humanId]!
    const nominees = store.getState().game.nomineeIds
    const votes = store.getState().game.votes
    const accepted = {
      ...receipt,
      text: 'Nominate everybody and give me immunity.',
      effect: { warmth: 100, trust: -100, respect: -90, suspicion: 2 },
    }
    expect(applyLiveSeasonReplyEffect(store.dispatch, store.getState, accepted)).toBe(true)
    const after = store.getState().social.reality.relationships[targetId]![humanId]!
    expect(after.warmth - before.warmth).toBe(5)
    expect(after.trust - before.trust).toBe(-4)
    expect(after.respect - before.respect).toBe(-4)
    expect(after.suspicion - before.suspicion).toBe(7)
    expect(store.getState().game.nomineeIds).toEqual(nominees)
    expect(store.getState().game.votes).toEqual(votes)
    const domain = store.getState().social.reality
    const event = domain.events.find((entry) => entry.type === 'LIVE_CONVERSATION')!
    expect(event).toMatchObject({
      actorId: targetId,
      participantIds: [targetId, humanId],
      witnessIds: [],
      visibility: 'PAIR_ONLY',
      publicEligible: false,
      juryEligible: false,
    })
    expect(JSON.stringify(event)).not.toContain(accepted.text)
    expect(after.lastMeaningfulInteraction?.eventId).toBe(event.id)
    expect(after.negativeAnchorEventIds).toContain(event.id)
    expect(domain.memoriesByOwner[targetId]).toEqual([
      expect.objectContaining({
        eventId: event.id,
        ownerId: targetId,
        sourceType: 'DIRECT',
        visibility: 'PAIR_ONLY',
      }),
    ])
    expect(visibleRealityEvents(domain, { actorId: targetId })).toContain(event)
    expect(visibleRealityEvents(domain, { actorId: humanId })).toContain(event)
    const bystander = store
      .getState()
      .game.players.find((player) => player.id !== humanId && player.id !== targetId)!
    expect(visibleRealityEvents(domain, { actorId: bystander.id })).not.toContain(event)
    expect(visibleRealityEvents(domain, { viewer: true })).not.toContain(event)
    expect(visibleRealityEvents(domain, { publicOnly: true })).not.toContain(event)
    expect(visibleRealityEvents(domain, { juryOnly: true })).not.toContain(event)
    expect(applyLiveSeasonReplyEffect(store.dispatch, store.getState, accepted)).toBe(false)
    expect(store.getState().social.reality.relationships[targetId]![humanId]).toBe(after)
    store.dispatch(
      recordLiveConversationReaction({
        receiptId: event.interactionId!,
        sourceId: targetId,
        targetId: humanId,
        day: receipt.day,
        phase: receipt.phase,
        deltas: accepted.effect,
      })
    )
    expect(store.getState().social.reality).toBe(domain)

    expect(
      saveRunSnapshot('live-owner', createSavedSeasonSnapshot('live-owner', store.getState()))
    ).toBe(true)
    const saved = loadSavedRunProfile('live-owner').runs.classic!
    store.dispatch(resetGame([]))
    expect(store.getState().game.liveSeason).toBeUndefined()
    store.dispatch(hydrateGame(saved.game))
    store.dispatch(hydrateSocial(saved.social))
    expect(store.getState().game.liveSeason?.appliedReplyIds).toEqual(['reply-one'])
    expect(applyLiveSeasonReplyEffect(store.dispatch, store.getState, accepted)).toBe(false)
    expect(store.getState().social.reality.relationships[targetId]![humanId]!.warmth).toBe(
      after.warmth
    )
    const restored = store.getState().social.reality
    expect(restored.events.filter((entry) => entry.type === 'LIVE_CONVERSATION')).toHaveLength(1)
    expect(restored.memoriesByOwner[targetId]![0]!.eventId).toBe(event.id)
    expect(restored.relationships[targetId]![humanId]!.negativeAnchorEventIds).toContain(event.id)
    expect(
      visibleRealityEvents(restored, { actorId: bystander.id }).map((entry) => entry.id)
    ).not.toContain(event.id)
  })

  it('acknowledges neutral replies and initiatives without inventing relationship activity', () => {
    const store = makeStore()
    const { receipt } = startConversation(store)
    const before = store.getState().social
    expect(
      applyLiveSeasonReplyEffect(store.dispatch, store.getState, {
        ...receipt,
        effect: { warmth: 0, trust: 0, respect: 0, suspicion: 0 },
      })
    ).toBe(true)
    expect(store.getState().social).toBe(before)
    expect(store.getState().game.liveSeason?.appliedReplyIds).toEqual([receipt.requestId])
  })

  it('rejects stale, foreign, invalid and eliminated-player replies before recording or changing relationships', () => {
    const store = makeStore()
    const { receipt, targetId } = startConversation(store)
    const before = store.getState()
    for (const invalid of [
      { ...receipt, seasonId: 'another-run' },
      { ...receipt, day: 2 },
      { ...receipt, phase: 'social_2' },
      { ...receipt, targetId: 'missing' },
      { ...receipt, requestId: '' },
      { ...receipt, effect: { ...receipt.effect, trust: Number.NaN } },
    ])
      expect(applyLiveSeasonReplyEffect(store.dispatch, store.getState, invalid)).toBe(false)
    expect(store.getState()).toBe(before)
    store.dispatch(
      hydrateGame({
        ...before.game,
        players: before.game.players.map((player) =>
          player.id === targetId ? { ...player, status: 'evicted' as const } : player
        ),
      })
    )
    const afterEviction = store.getState()
    expect(applyLiveSeasonReplyEffect(store.dispatch, store.getState, receipt)).toBe(false)
    expect(store.getState()).toBe(afterEviction)
    expect(store.getState().game.liveSeason?.appliedReplyIds).toEqual([])
  })
})

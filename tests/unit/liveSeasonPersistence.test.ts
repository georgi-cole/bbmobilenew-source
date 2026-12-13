import { configureStore } from '@reduxjs/toolkit'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  installLiveSeasonPersistence,
  LIVE_GUEST_CHECKPOINT_KEY,
  LIVE_GUEST_PROFILE_ID,
} from '../../src/live/season/persistence'
import { applyLiveSeasonReplyEffect } from '../../src/live/season/effects'
import {
  markLiveConversationCommandPending,
  recordLiveConversationEntry,
  upsertLiveConversationTask,
} from '../../src/live/season/conversationState'
import gameReducer, {
  createInitialGameState,
  hydrateGame,
  resetGame,
} from '../../src/store/gameSlice'
import socialReducer, { setEnergyBankEntry } from '../../src/social/socialSlice'
import profilesReducer, {
  createProfile,
  saveProfilesState,
  type ProfilesState,
} from '../../src/store/profilesSlice'
import finaleReducer, { hydrateFinale } from '../../src/store/finaleSlice'
import challengeReducer, { hydrateChallenge } from '../../src/store/challengeSlice'
import publicOpinionReducer, {
  hydratePublicOpinion,
} from '../../src/publicOpinion/publicOpinionSlice'
import { loadSeasonSnapshot } from '../../src/store/saveStatePersistence'

const cleanup: Array<() => void> = []

function makeStore(guest = true) {
  const profiles: ProfilesState = guest
    ? { profiles: [], activeProfileId: null, isGuest: true }
    : {
        profiles: [{ id: 'profile-georgi', name: 'Georgi', avatar: '👤', createdAt: '2026-12-13' }],
        activeProfileId: 'profile-georgi',
        isGuest: false,
      }
  saveProfilesState(profiles)
  return configureStore({
    reducer: {
      game: gameReducer,
      social: socialReducer,
      profiles: profilesReducer,
      finale: finaleReducer,
      challenge: challengeReducer,
      publicOpinion: publicOpinionReducer,
      // Session configuration is deliberately outside the saved campaign slices.
      privateSession: (state = { providerCredential: 'TEST_SECRET_MUST_NOT_BE_SAVED' }) => state,
    },
    preloadedState: { profiles },
  })
}

function install(store: ReturnType<typeof makeStore>, enabled = true) {
  // The test store includes all persisted slices; unrelated UI slices are omitted.
  const dispose = installLiveSeasonPersistence(
    store as unknown as Parameters<typeof installLiveSeasonPersistence>[0],
    enabled
  )
  cleanup.push(dispose)
  return dispose
}

function startLive(store: ReturnType<typeof makeStore>, id = 'guest-live-season') {
  const game = createInitialGameState({ seed: 42 })
  game.gameId = id
  game.week = 3
  game.phase = 'social_1'
  game.liveSeason = { version: 1, enabled: true, weekendsEnabled: false, appliedReplyIds: [] }
  game.weekendsEnabledForSeason = false
  store.dispatch(hydrateGame(game))
  return {
    humanId: game.players.find((player) => player.isUser)!.id,
    actorId: game.players.find((player) => !player.isUser)!.id,
  }
}

describe('local LIVE Guest campaign persistence', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.useFakeTimers()
  })

  afterEach(() => {
    cleanup.splice(0).forEach((dispose) => dispose())
    vi.useRealTimers()
  })

  it('resumes the same season, challenge state and once-only private reaction after reload', async () => {
    const store = makeStore()
    const dispose = install(store)
    const { humanId, actorId } = startLive(store)
    store.dispatch(setEnergyBankEntry({ playerId: humanId, value: 7 }))
    store.dispatch(hydrateChallenge({ ...store.getState().challenge, nextNonce: 13 }))
    store.dispatch(hydratePublicOpinion({ ...store.getState().publicOpinion, lastUpdatedWeek: 3 }))
    store.dispatch(
      hydrateFinale({ ...store.getState().finale, juryScorecards: { [actorId]: { [humanId]: 5 } } })
    )
    const receipt = {
      requestId: 'saved-live-reply',
      seasonId: store.getState().game.gameId,
      day: 3,
      phase: 'social_1',
      targetId: actorId,
      effect: { warmth: 2, trust: 1, respect: 0, suspicion: 0 },
    }
    expect(applyLiveSeasonReplyEffect(store.dispatch, store.getState, receipt)).toBe(true)
    store.dispatch(
      markLiveConversationCommandPending({
        seasonId: 'guest-live-season',
        requestId: 'saved-action',
      })
    )
    store.dispatch(
      recordLiveConversationEntry({
        seasonId: 'guest-live-season',
        entry: {
          id: 'saved-action',
          requestId: 'saved-action',
          targetId: actorId,
          day: 3,
          phase: 'social_1',
          createdAt: 1,
          source: 'guided',
          reply: 'The current plan is recorded.',
          status: 'completed',
          intent: { kind: 'social', actionId: 'ask_loh_target' },
          decisionKey: 'saved-decision',
        },
      })
    )
    store.dispatch(
      upsertLiveConversationTask({
        seasonId: 'guest-live-season',
        task: {
          id: 'saved-task',
          requesterId: humanId,
          actorId,
          contactId: 'dex',
          topic: 'nomination_plan',
          day: 3,
          phase: 'social_1',
          status: 'scheduled',
          decisionKey: 'saved-decision',
        },
      })
    )
    await Promise.resolve()
    const snapshot = loadSeasonSnapshot(LIVE_GUEST_CHECKPOINT_KEY)!
    expect(snapshot.profileId).toBe(LIVE_GUEST_PROFILE_ID)
    expect(snapshot.game).toMatchObject({ gameId: 'guest-live-season', week: 3, phase: 'social_1' })
    expect(snapshot.game.liveSeason?.appliedReplyIds).toEqual([receipt.requestId])
    expect(snapshot.game.liveSeason?.commandIds).toEqual(['saved-action'])
    expect(JSON.stringify(snapshot)).not.toContain('TEST_SECRET_MUST_NOT_BE_SAVED')
    dispose()

    const restored = makeStore()
    install(restored)
    expect(restored.getState().game).toMatchObject({
      gameId: 'guest-live-season',
      week: 3,
      phase: 'social_1',
      weekendsEnabledForSeason: false,
    })
    expect(restored.getState().social.energyBank[humanId]).toBe(7)
    expect(restored.getState().game.liveSeason?.conversationEntries).toEqual(
      snapshot.game.liveSeason?.conversationEntries
    )
    expect(restored.getState().game.liveSeason?.tasks).toEqual(snapshot.game.liveSeason?.tasks)
    expect(restored.getState().game.liveSeason?.commandIds).toEqual(['saved-action'])
    expect(restored.getState().challenge.nextNonce).toBe(13)
    expect(restored.getState().publicOpinion.lastUpdatedWeek).toBe(3)
    expect(restored.getState().finale.juryScorecards).toEqual({ [actorId]: { [humanId]: 5 } })
    const domain = restored.getState().social.reality
    const event = domain.events.find((entry) => entry.type === 'LIVE_CONVERSATION')!
    expect(domain.memoriesByOwner[actorId]![0]!.eventId).toBe(event.id)
    expect(domain.relationships[actorId]![humanId]!.lastMeaningfulInteraction?.eventId).toBe(
      event.id
    )
    expect(applyLiveSeasonReplyEffect(restored.dispatch, restored.getState, receipt)).toBe(false)
    expect(restored.getState().social.reality).toBe(domain)
  })

  it('flushes social changes on page exit and clears replaced Guest runs instead of resurrecting them', async () => {
    const store = makeStore()
    install(store)
    const { humanId } = startLive(store)
    await Promise.resolve()
    store.dispatch(setEnergyBankEntry({ playerId: humanId, value: 4 }))
    window.dispatchEvent(new Event('pagehide'))
    expect(loadSeasonSnapshot(LIVE_GUEST_CHECKPOINT_KEY)!.social.energyBank[humanId]).toBe(4)
    store.dispatch(resetGame([]))
    expect(store.getState().game.liveSeason).toBeUndefined()
    expect(loadSeasonSnapshot(LIVE_GUEST_CHECKPOINT_KEY)).toBeNull()
    await vi.advanceTimersByTimeAsync(1000)
    expect(loadSeasonSnapshot(LIVE_GUEST_CHECKPOINT_KEY)).toBeNull()
    const restored = makeStore()
    install(restored)
    expect(restored.getState().game.liveSeason).toBeUndefined()
  })

  it('leaves ordinary profiles and nonlocal runtimes outside Guest checkpoint restoration or writes', async () => {
    const guest = makeStore()
    const dispose = install(guest)
    startLive(guest)
    await Promise.resolve()
    dispose()
    const saved = loadSeasonSnapshot(LIVE_GUEST_CHECKPOINT_KEY)!

    const profile = makeStore(false)
    const ordinaryGame = profile.getState().game
    install(profile)
    expect(profile.getState().game).toBe(ordinaryGame)
    startLive(profile, 'profile-live-season')
    await vi.advanceTimersByTimeAsync(1000)
    expect(loadSeasonSnapshot(LIVE_GUEST_CHECKPOINT_KEY)).toEqual(saved)

    const disabled = makeStore()
    const originalGame = disabled.getState().game
    install(disabled, false)
    expect(disabled.getState().game).toBe(originalGame)
    startLive(disabled, 'disabled-live-season')
    window.dispatchEvent(new Event('pagehide'))
    await vi.advanceTimersByTimeAsync(1000)
    expect(loadSeasonSnapshot(LIVE_GUEST_CHECKPOINT_KEY)).toEqual(saved)
  })

  it('saves pending Guest progress before switching to a profile without mixing the next campaign into it', async () => {
    const store = makeStore()
    install(store)
    const { humanId, actorId } = startLive(store)
    await Promise.resolve()
    store.dispatch(setEnergyBankEntry({ playerId: humanId, value: 3 }))
    const receipt = {
      requestId: 'just-before-profile-switch',
      seasonId: 'guest-live-season',
      day: 3,
      phase: 'social_1',
      targetId: actorId,
      effect: { warmth: 1, trust: 0, respect: 0, suspicion: 0 },
    }
    expect(applyLiveSeasonReplyEffect(store.dispatch, store.getState, receipt)).toBe(true)
    // The debounce has not fired when this real profile action leaves Guest mode.
    store.dispatch(createProfile({ id: 'new-profile', name: 'Georgi', avatar: '👤' }))
    startLive(store, 'new-profile-season')
    store.dispatch(setEnergyBankEntry({ playerId: humanId, value: 19 }))
    await vi.advanceTimersByTimeAsync(1000)

    const guestSave = loadSeasonSnapshot(LIVE_GUEST_CHECKPOINT_KEY)!
    expect(guestSave.profileId).toBe(LIVE_GUEST_PROFILE_ID)
    expect(guestSave.game.gameId).toBe('guest-live-season')
    expect(guestSave.game.liveSeason?.appliedReplyIds).toEqual([receipt.requestId])
    expect(guestSave.social.energyBank[humanId]).toBe(3)
    expect(
      guestSave.social.reality.events.some((event) => event.type === 'LIVE_CONVERSATION')
    ).toBe(true)

    const returningGuest = makeStore()
    install(returningGuest)
    expect(returningGuest.getState().game.gameId).toBe('guest-live-season')
    expect(returningGuest.getState().social.energyBank[humanId]).toBe(3)
    expect(
      applyLiveSeasonReplyEffect(returningGuest.dispatch, returningGuest.getState, receipt)
    ).toBe(false)
  })
})

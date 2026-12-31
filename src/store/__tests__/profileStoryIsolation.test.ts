import { configureStore } from '@reduxjs/toolkit'
import { beforeEach, describe, expect, it } from 'vitest'
import { bellaProgressMiddleware } from '../../features/twists/bellaProgressMiddleware'
import { withSeasonLaunchIntent } from '../../modes/seasonLaunchIntent'
import type { GameState } from '../../types'
import gameReducer, { createInitialGameState, resetGame } from '../gameSlice'
import { profileAppearanceMiddleware } from '../profileAppearanceMiddleware'
import profilesReducer, {
  createProfile,
  deleteProfile,
  loadProfilesState,
  mergePlayerAccountProfiles,
  saveProfilesState,
  selectActiveProfile,
  setLiveChatConsent,
  type ProfilesState,
} from '../profilesSlice'
import { withRunAutosaveSuspended } from '../runAutosaveGate'

const oldProfile = {
  id: 'previous-owner',
  name: 'Previous player',
  avatar: '👤',
  createdAt: '2026-11-01',
  bellaProgress: {
    twinShockConsumedEver: true,
    unlocked: false,
    hasAppeared: false,
    mandatorySkipConsumed: false,
  },
}
const newProfile = {
  id: 'new-owner',
  name: 'New player',
  avatar: '👤',
  appearanceSelection: { kind: 'catalog' as const, lookId: 'pc-002', revision: 1 as const },
}

it('keeps LIVE consent on the selected local profile across seasons and reloads', () => {
  const store = makeStore({
    activeProfileId: oldProfile.id,
    isGuest: false,
    profiles: [oldProfile, { ...newProfile, createdAt: '2026-12-01' }],
  })
  expect(loadProfilesState().profiles[0].liveChatConsent).toBeUndefined()
  store.dispatch(setLiveChatConsent({ profileId: oldProfile.id, choice: 'allowed' }))
  withSeasonLaunchIntent('classic', () => store.dispatch(resetGame([])))
  expect(loadProfilesState().profiles[0].liveChatConsent).toBe('allowed')
  store.dispatch(selectActiveProfile(newProfile.id))
  store.dispatch(setLiveChatConsent({ profileId: oldProfile.id, choice: 'off' }))
  expect(loadProfilesState().profiles[0].liveChatConsent).toBe('allowed')
  expect(loadProfilesState().profiles[1].liveChatConsent).toBeUndefined()

  store.dispatch(selectActiveProfile(oldProfile.id))
  store.dispatch(setLiveChatConsent({ profileId: oldProfile.id, choice: 'off' }))
  withSeasonLaunchIntent('classic', () => store.dispatch(resetGame([])))
  expect(loadProfilesState().profiles[0].liveChatConsent).toBe('off')
  store.dispatch(
    mergePlayerAccountProfiles({
      accountId: 'account',
      profiles: [
        { ...oldProfile, liveChatConsent: 'allowed' },
        { ...newProfile, id: 'from-backup', createdAt: '2026-12-01', liveChatConsent: 'allowed' },
      ],
    })
  )
  expect(loadProfilesState().profiles[0].liveChatConsent).toBe('off')
  expect(
    loadProfilesState().profiles.find(({ id }) => id === 'from-backup')?.liveChatConsent
  ).toBeUndefined()
})

function makeStore(profiles: ProfilesState, priorGame?: GameState) {
  saveProfilesState(profiles)
  const game = priorGame ?? {
    ...createInitialGameState({ seed: 33, twinShockConsumed: true, seasonArchives: [] }),
    season: 7,
    twinShockConsumed: true,
    twinShockActivatedSeason: 1,
    twinShockResolution: 'discovered' as const,
    twinShockResolvedDay: 4,
    twinShockDiscoveredByUser: true,
  }
  const store = configureStore({
    reducer: { game: gameReducer, profiles: profilesReducer },
    preloadedState: { game, profiles },
    middleware: (get) =>
      get({ serializableCheck: false, immutableCheck: false }).concat(
        profileAppearanceMiddleware,
        bellaProgressMiddleware
      ),
  })
  // Match the production immediate profile persistence used by resetGame's factory.
  store.subscribe(() => saveProfilesState(store.getState().profiles))
  return store
}

function expectFreshOpening(game: GameState) {
  expect(game).toMatchObject({
    season: 1,
    twinShockConsumed: false,
    twinShockActivatedSeason: null,
    twinShockResolution: null,
    twinShockResolvedDay: null,
    twinShockDiscoveredByUser: false,
    liaForcedUntilTwinShockResolved: true,
    houseWelcome: { version: 2, beat: 'arrival', guestIds: ['lia', 'finn', 'rae'] },
  })
  expect(game.players.some((player) => player.id === 'bella')).toBe(false)
  expect(game.firstSeasonReality).toBeUndefined()
}

describe('profile story isolation before the first Classic opening', () => {
  beforeEach(() => localStorage.clear())

  it('deletes the previous profile and creates a fresh Classic with no inherited Twin Shock', () => {
    const store = makeStore({
      profiles: [oldProfile],
      activeProfileId: oldProfile.id,
      isGuest: false,
    })
    withRunAutosaveSuspended(() => {
      store.dispatch(deleteProfile(oldProfile.id))
      store.dispatch(resetGame([]))
    })
    withRunAutosaveSuspended(() => {
      store.dispatch(createProfile(newProfile))
      store.dispatch(resetGame([]))
    })
    withRunAutosaveSuspended(() => {
      withSeasonLaunchIntent('classic', () => store.dispatch(resetGame([])))
    })

    expectFreshOpening(store.getState().game)
    expect(store.getState().profiles.profiles[0].bellaProgress?.twinShockConsumedEver).not.toBe(
      true
    )
    expect(loadProfilesState().profiles[0].bellaProgress).toBeUndefined()
  })

  it('does not migrate the deleted profile story onto the next selected profile', () => {
    const survivor = { ...newProfile, createdAt: '2026-12-10' }
    const store = makeStore({
      profiles: [oldProfile, survivor],
      activeProfileId: oldProfile.id,
      isGuest: false,
    })

    store.dispatch(deleteProfile(oldProfile.id))

    expect(store.getState().profiles.activeProfileId).toBe(survivor.id)
    expect(store.getState().profiles.profiles[0].bellaProgress).toBeUndefined()
    withSeasonLaunchIntent('classic', () => store.dispatch(resetGame([])))
    expectFreshOpening(store.getState().game)
  })

  it('does not migrate a transient guest game during the nested first-appearance action', () => {
    const store = makeStore({ profiles: [], activeProfileId: null, isGuest: true })
    const oldGameId = store.getState().game.gameId
    withRunAutosaveSuspended(() => {
      store.dispatch(createProfile(newProfile))
      // Registration applies the first look in a nested dispatch before the fresh reset.
      expect(store.getState().game.gameId).toBe(oldGameId)
      expect(store.getState().game.players.find((player) => player.isUser)?.appearance).toEqual(
        newProfile.appearanceSelection
      )
      expect(store.getState().profiles.profiles[0].bellaProgress).toBeUndefined()
      store.dispatch(resetGame([]))
    })
    withSeasonLaunchIntent('classic', () => store.dispatch(resetGame([])))

    expectFreshOpening(store.getState().game)
    expect(store.getState().profiles.profiles[0].bellaProgress?.twinShockConsumedEver).not.toBe(
      true
    )
  })

  it('still records legitimate story progress after adopting an existing guest game', () => {
    const store = makeStore({ profiles: [], activeProfileId: null, isGuest: true })
    const gameId = store.getState().game.gameId
    withRunAutosaveSuspended(() => store.dispatch(createProfile(newProfile)))

    // The guest game is deliberately adopted, so the first action after the atomic
    // profile handoff may migrate its real history onto its new owner.
    store.dispatch({ type: 'test/settledProfileHandoff' })

    expect(store.getState().game.gameId).toBe(gameId)
    expect(store.getState().game.twinShockConsumed).toBe(true)
    expect(store.getState().profiles.profiles[0].bellaProgress?.twinShockConsumedEver).toBe(true)
    expect(loadProfilesState().profiles[0].bellaProgress?.twinShockConsumedEver).toBe(true)
  })
})

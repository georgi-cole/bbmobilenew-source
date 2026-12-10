import { configureStore } from '@reduxjs/toolkit'
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import challengeReducer from '../../store/challengeSlice'
import finaleReducer from '../../store/finaleSlice'
import gameReducer, { createInitialGameState, hydrateGame } from '../../store/gameSlice'
import profilesReducer, {
  saveProfilesState,
  selectActiveProfile,
  type ProfilesState,
} from '../../store/profilesSlice'
import socialReducer from '../../social/socialSlice'
import publicOpinionReducer from '../../publicOpinion/publicOpinionSlice'
import * as durable from '../../store/durablePersistence'
import {
  openingRecoveryBackupKey,
  openingRecoveryDismissalKey,
} from '../../store/openingRecoveryStorage'
import { clearProfileSaveStorage } from '../../store/saveStatePersistence'
import { seasonTutorialCompletionStorageKey } from '../../onboarding/seasonTutorialPreference'
import {
  isTutorialGuidePending,
  setTutorialReplayEnabled,
} from '../../onboarding/tutorialGuidePreference'
import {
  canRecoverMissingOpening,
  keepOpeningSeason,
  recoverMissingOpening,
  restoreOpeningRecoveryBackup,
  saveRecoveredOpening,
} from './openingRecovery'

const profile = {
  id: 'affected-profile',
  name: 'Georgi',
  avatar: '👤',
  createdAt: '2026-12-10',
  playerAccountId: 'apple-account',
  appearanceSelection: { kind: 'catalog' as const, lookId: 'pc-002', revision: 1 as const },
  eyeoleans: 1200,
  eyeoleanInventory: { extra_vote: 2 },
  bellaProgress: {
    twinShockConsumedEver: true,
    unlocked: true,
    hasAppeared: true,
    mandatorySkipConsumed: false,
  },
}

function makeStore(entitled = true) {
  const profiles: ProfilesState = {
    profiles: [profile, { ...profile, id: 'other' }],
    activeProfileId: profile.id,
    isGuest: false,
  }
  saveProfilesState(profiles)
  const game = {
    ...createInitialGameState({ seed: 33, seasonArchives: [] }),
    gameId: 'existing-first-season',
    firstSeasonReality: entitled ? (true as const) : undefined,
    dramaSocialMode: entitled,
  }
  const store = configureStore({
    reducer: {
      game: gameReducer,
      profiles: profilesReducer,
      social: socialReducer,
      finale: finaleReducer,
      challenge: challengeReducer,
      publicOpinion: publicOpinionReducer,
    },
    preloadedState: { game, profiles },
    middleware: (get) => get({ serializableCheck: false, immutableCheck: false }),
  })
  store.subscribe(() => saveProfilesState(store.getState().profiles))
  return store
}

describe('explicit first-opening recovery', () => {
  beforeEach(() => {
    localStorage.clear()
    sessionStorage.clear()
    vi.spyOn(durable, 'flushDurablePersistence').mockResolvedValue(true)
  })
  afterEach(() => vi.restoreAllMocks())

  it.each([true, false])(
    'backs up the original before rebuilding, retaining existing access=%s and purchases',
    async (entitled) => {
      const store = makeStore(entitled)
      const before = store.getState()
      expect(canRecoverMissingOpening(before)).toBe(true)
      setTutorialReplayEnabled(profile.id, false, false)
      sessionStorage.setItem(
        seasonTutorialCompletionStorageKey(profile.id, before.game.gameId),
        'done'
      )
      const checkpoint = vi.fn(async () => {
        expect(durable.getDurableItem(openingRecoveryBackupKey(profile.id))).not.toBeNull()
        return true
      })
      expect(await recoverMissingOpening(store, checkpoint)).toBe('saved')
      const after = store.getState()
      expect(after.game).toMatchObject({
        gameId: before.game.gameId,
        firstSeasonReality: entitled ? true : undefined,
        dramaSocialMode: entitled,
        twinShockConsumed: false,
        houseWelcome: { version: 2, beat: 'arrival', guideStep: 'play' },
      })
      expect(after.game.players.slice(1, 4).map((player) => player.id)).toEqual([
        'lia',
        'finn',
        'rae',
      ])
      expect(after.game.seasonContestant).toEqual(before.game.seasonContestant)
      expect(after.game.players.find((player) => player.isUser)?.appearance).toEqual(
        before.game.players.find((player) => player.isUser)?.appearance
      )
      expect(after.profiles.profiles[0]).toEqual({ ...profile, bellaProgress: undefined })
      expect(after.profiles.profiles[1]).toEqual(before.profiles.profiles[1])
      const backup = JSON.parse(durable.getDurableItem(openingRecoveryBackupKey(profile.id))!)
      expect(backup.profile).toEqual(profile)
      expect(backup.state.game).toEqual(before.game)
      expect(backup.state.social).toEqual(before.social)
      expect(isTutorialGuidePending(profile.id, false, 'game')).toBe(true)
      expect(isTutorialGuidePending(profile.id, false, 'social')).toBe(true)
      expect(
        sessionStorage.getItem(seasonTutorialCompletionStorageKey(profile.id, before.game.gameId))
      ).toBeNull()
      expect(await recoverMissingOpening(store, checkpoint)).toBe('changed')
      expect(checkpoint).toHaveBeenCalledOnce()
    }
  )

  it('does not mutate the run or profile when backup persistence fails', async () => {
    const store = makeStore()
    const before = store.getState()
    vi.mocked(durable.flushDurablePersistence).mockResolvedValue(false)
    const checkpoint = vi.fn(async () => true)
    expect(await recoverMissingOpening(store, checkpoint)).toBe('backup-failed')
    expect(store.getState()).toBe(before)
    expect(checkpoint).not.toHaveBeenCalled()
  })

  it('rechecks the selected profile after awaiting the backup', async () => {
    const store = makeStore()
    vi.mocked(durable.flushDurablePersistence).mockImplementation(async () => {
      store.dispatch(selectActiveProfile('other'))
      return true
    })
    const checkpoint = vi.fn(async () => true)
    expect(await recoverMissingOpening(store, checkpoint)).toBe('changed')
    expect(store.getState().profiles.profiles[0].bellaProgress).toEqual(profile.bellaProgress)
    expect(store.getState().game.houseWelcome).toBeUndefined()
    expect(checkpoint).not.toHaveBeenCalled()
  })

  it('can retry a failed final save without rerolling or overwriting the original', async () => {
    const store = makeStore()
    const identity = { profileId: profile.id, gameId: store.getState().game.gameId }
    expect(await recoverMissingOpening(store, async () => false)).toBe('save-failed')
    const rebuilt = store.getState().game
    const originalBackup = durable.getDurableItem(openingRecoveryBackupKey(profile.id))
    expect(await saveRecoveredOpening(store, identity, async () => true)).toBe('saved')
    expect(store.getState().game).toBe(rebuilt)
    expect(durable.getDurableItem(openingRecoveryBackupKey(profile.id))).toBe(originalBackup)
  })

  it('offers an actual restoration of the previous story and all saved slices', async () => {
    const store = makeStore()
    const before = store.getState()
    const identity = { profileId: profile.id, gameId: before.game.gameId }
    await recoverMissingOpening(store, async () => false)
    expect(await restoreOpeningRecoveryBackup(store, identity, async () => true)).toBe(true)
    expect(store.getState().profiles.profiles[0]).toEqual(before.profiles.profiles[0])
    expect(store.getState().game.gameId).toBe(before.game.gameId)
    expect(store.getState().game.players).toEqual(before.game.players)
    expect(store.getState().game.houseWelcome).toBeUndefined()
    expect(store.getState().game.twinShockConsumed).toBe(true)
    expect(store.getState().finale).toEqual(before.finale)
    expect(store.getState().challenge).toEqual(before.challenge)
  })

  it('excludes progressed, expansion and already-presented seasons', () => {
    const store = makeStore()
    const initial = store.getState().game
    for (const changes of [
      { week: 2 },
      { phase: 'week_start' as const },
      { season: 2 },
      { expansionMode: 'voxPopuli' as const },
      { isLive: true },
      {
        houseWelcome: {
          version: 2 as const,
          beat: 'done' as const,
          guestIds: ['lia', 'finn', 'rae'] as [string, string, string],
        },
      },
    ]) {
      store.dispatch(hydrateGame({ ...initial, ...changes }))
      expect(canRecoverMissingOpening(store.getState())).toBe(false)
    }
  })

  it('keeps a decline across reload and removes personal recovery records on profile deletion', async () => {
    const store = makeStore()
    const identity = { profileId: profile.id, gameId: store.getState().game.gameId }
    await recoverMissingOpening(store, async () => true)
    await keepOpeningSeason(identity)
    expect(durable.getDurableItem(openingRecoveryDismissalKey(profile.id))).toBe(identity.gameId)
    clearProfileSaveStorage(profile.id)
    expect(durable.getDurableItem(openingRecoveryBackupKey(profile.id))).toBeNull()
    expect(durable.getDurableItem(openingRecoveryDismissalKey(profile.id))).toBeNull()
  })
})

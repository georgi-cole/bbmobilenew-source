import type { Store, UnknownAction } from '@reduxjs/toolkit'
import type { RootState } from '../../store/store'
import { hydrateGame } from '../../store/gameSlice'
import { hydrateFinale } from '../../store/finaleSlice'
import { hydrateSocial } from '../../social/socialSlice'
import { hydrateChallenge } from '../../store/challengeSlice'
import { hydratePublicOpinion } from '../../publicOpinion/publicOpinionSlice'
import {
  clearSeasonSnapshot,
  createSavedSeasonSnapshot,
  flushSavePersistence,
  loadSeasonSnapshot,
  saveSeasonSnapshot,
} from '../../store/saveStatePersistence'
import { withRunAutosaveSuspended } from '../../store/runAutosaveGate'
import { isLiveSeasonRuntime } from './runtime'

export const LIVE_GUEST_CHECKPOINT_KEY = 'bbmobilenew:savedSeason:local-live-guest:v1'
export const LIVE_GUEST_PROFILE_ID = 'live-local-guest'

/** Ordinary profiles keep their ordinary saves. Only this local playtest makes Guest resumable. */
export function installLiveSeasonPersistence(
  store: Pick<Store<RootState, UnknownAction>, 'getState' | 'dispatch' | 'subscribe'>,
  enabled = isLiveSeasonRuntime
): () => void {
  if (!enabled) return () => undefined
  if (store.getState().profiles.isGuest) {
    const snapshot = loadSeasonSnapshot(LIVE_GUEST_CHECKPOINT_KEY)
    if (snapshot?.profileId === LIVE_GUEST_PROFILE_ID && snapshot.game.liveSeason?.enabled) {
      withRunAutosaveSuspended(() => {
        store.dispatch(hydrateGame(snapshot.game))
        store.dispatch(hydrateFinale(snapshot.finale))
        store.dispatch(hydrateSocial(snapshot.social))
        if (snapshot.publicOpinion) store.dispatch(hydratePublicOpinion(snapshot.publicOpinion))
        if (snapshot.challenge) store.dispatch(hydrateChallenge(snapshot.challenge))
      })
    }
  }
  let previous = store.getState()
  let timer: ReturnType<typeof setTimeout> | undefined
  let dirty = false
  const flushState = (state: RootState) => {
    if (timer !== undefined) clearTimeout(timer)
    timer = undefined
    if (!dirty) return
    dirty = false
    if (state.profiles.isGuest && state.game.liveSeason?.enabled) {
      saveSeasonSnapshot(
        LIVE_GUEST_CHECKPOINT_KEY,
        createSavedSeasonSnapshot(LIVE_GUEST_PROFILE_ID, state)
      )
      void flushSavePersistence()
    }
  }
  const flush = () => flushState(store.getState())
  const unsubscribe = store.subscribe(() => {
    const state = store.getState()
    const old = previous
    previous = state
    if (!state.profiles.isGuest) {
      // Profile selection can precede hydration of its campaign. Persist the
      // last complete Guest state, not the new profile paired with an old game.
      if (old.profiles.isGuest) flushState(old)
      return
    }
    if (!state.game.liveSeason?.enabled) {
      if (
        old.profiles.isGuest &&
        old.game.liveSeason?.enabled &&
        old.game.gameId !== state.game.gameId
      ) {
        dirty = false
        clearSeasonSnapshot(LIVE_GUEST_CHECKPOINT_KEY)
      }
      return
    }
    if (
      state.game === old.game &&
      state.social === old.social &&
      state.finale === old.finale &&
      state.challenge === old.challenge &&
      state.publicOpinion === old.publicOpinion
    )
      return
    dirty = true
    const boundary =
      state.game.gameId !== old.game.gameId ||
      state.game.phase !== old.game.phase ||
      state.game.week !== old.game.week
    // Let synchronous nested Redux transitions finish before materializing a save.
    if (boundary) queueMicrotask(flush)
    else if (timer === undefined) timer = setTimeout(flush, 800)
  })
  const onVisibility = () => {
    if (document.visibilityState === 'hidden') flush()
  }
  window.addEventListener('pagehide', flush)
  window.addEventListener('beforeunload', flush)
  document.addEventListener('visibilitychange', onVisibility)
  return () => {
    flush()
    unsubscribe()
    window.removeEventListener('pagehide', flush)
    window.removeEventListener('beforeunload', flush)
    document.removeEventListener('visibilitychange', onVisibility)
  }
}

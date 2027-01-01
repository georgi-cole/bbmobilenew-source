import { exitTracker } from './cinematic/ceremonies/runtime.mjs'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import './styles/gameDesignSystem.css'
import './styles/gameAccessibility.css'
import './styles/minigameModernisation.css'
import './styles/minigameViewportSafety.css'
import './styles/_ios-standalone-fixes.css'
import './styles/_introhub-buttons.css'
import './styles/voxCupidFauxTvPolish.css'
import './compat/legacySpectatorAdapter.js'
import { applyDisplayModeClasses } from './utils/displayMode'
import { applyVisualFreezeState } from './utils/visualFreeze'
import { installButtonFeedback } from './utils/buttonFeedback'
import { applyViewportMeta } from './components/layout/viewportMeta'
import { store } from './store/store'
import { initializeDurablePersistence } from './store/durablePersistence'
import { setAudio } from './store/settingsSlice'
import { SocialEngine } from './social/SocialEngine'
import { syncRuntimeAudioSettings } from './services/sound/audioSettingsSync'
import { installAudioVisualSync } from './services/sound/audioVisualSync'
import { SoundManager } from './services/sound/SoundManager'
import { canShowAd, clearPendingAdRewards, initAdBridge } from './services/ads/adsService'
import { installAdMobBridge, invalidateAdMobRequests } from './services/ads/admobBridge'
import { installE2EStateProbe } from './testSupport/e2eStateProbe'
import { isPlayerSignInConfigured, PLAYER_ACCOUNT_PATH } from './services/backend/config'
import { router } from './routes'
import { advance, resetGame } from './store/gameSlice'
import { isPracticeDayRuntime } from './onboarding/practiceDayRuntime'
import App from './App.tsx'

const BUILD_ID = import.meta.env.VITE_BUILD_ID ?? 'local'

// Only non-sensitive build identifiers are exposed to the opt-in player feedback form.
Object.assign(window, {
  __bigEyeFeedbackBuild: {
    version: import.meta.env.VITE_APP_VERSION ?? 'unknown',
    buildId: BUILD_ID,
  },
})

// The lazy-chunk recovery helper adds a one-time query parameter to force a
// fresh GitHub Pages entry bundle. Remove it once this document has started so
// it never leaks into copied links or normal route URLs.
const recoveryUrl = new URL(window.location.href)
if (recoveryUrl.searchParams.has('bbmobile-recovery')) {
  recoveryUrl.searchParams.delete('bbmobile-recovery')
  window.history.replaceState(window.history.state, '', recoveryUrl)
}

// Layout diagnostics are a development-only facility. Clear both activation
// paths before React mounts so a stale browser flag or copied debug URL can
// never expose the responsive-layout overlay in a production build.
if (!import.meta.env.DEV && !isPracticeDayRuntime) {
  try {
    localStorage.removeItem('bbmobile:debugLayout')
  } catch {
    // Storage may be blocked; the URL guard below still removes the other path.
  }
  const url = new URL(window.location.href)
  if (url.searchParams.has('debugLayout')) {
    url.searchParams.delete('debugLayout')
    window.history.replaceState(window.history.state, '', url)
  }
}

// Apply html class flags (is-standalone, is-webkit, is-chrome-android) as
// early as possible so CSS selectors in _ios-standalone-fixes.css and
// _introhub-buttons.css are active before the first paint.
applyDisplayModeClasses()

// The premium gameplay chrome is the shipped default. Apply its class before
// React mounts so a lazy route can never paint the legacy five-label action
// bar for one frame while LiveOpsController is still mounting. LiveOps keeps
// ownership afterwards and may deliberately remove it for a control override.
document.body.classList.add('experiment-game-chrome-refined')

// Visual QA freeze mode is route-driven and lets Playwright load a stable
// screenshot-friendly version of the app without waiting on animations.
applyVisualFreezeState()

const stopButtonFeedback = installButtonFeedback(document, () => {
  const { display, gameUX } = store.getState().settings
  return { reduceMotion: display.reduceMotion, animations: gameUX.animations }
})
if (import.meta.hot) import.meta.hot.dispose(stopButtonFeedback)

// Bind one-shot ceremony cues to the visual animations they describe before
// React mounts any phase overlays.
installAudioVisualSync()

applyViewportMeta(store.getState().settings.visual?.enableZoom ?? false)
// Initialize the Social Engine with the Redux store so it can dispatch actions
// and read state throughout the session.
SocialEngine.init(store)

// Register the window.onAdRewardGranted callback so native Android/iOS wrappers
// can complete rewarded ad flows.
if (!isPracticeDayRuntime) {
  initAdBridge()
  installAdMobBridge((placement) => canShowAd(placement, store.getState()))
}
let adRunId = store.getState().game.gameId
store.subscribe(() => {
  const nextRunId = store.getState().game.gameId
  if (nextRunId !== adRunId) {
    adRunId = nextRunId
    invalidateAdMobRequests()
    clearPendingAdRewards()
  }
})

// Browser journeys may observe a detached state snapshot in development, but
// never receive the mutable Redux store or dispatch. The explicit flag is set
// by the shared Playwright fixture before any application code runs.
if (import.meta.env.DEV) {
  installE2EStateProbe(window, store.getState, true)
}

// Expose legacy-safe helpers for intro hub chip interactions.
// These are called from js/ui/introHub.js and are safe to attach before the
// SoundManager is fully initialised (calls are no-ops until init resolves).
declare global {
  interface Window {
    _introhubMusicOn?: boolean
    _introhubSfxOn?: boolean
    toggleIntroHubMusic?: () => void
    toggleIntroHubSfx?: () => void
  }
}
const MUSIC_STORAGE_KEY = 'introhub_music_on'
const SFX_STORAGE_KEY = 'introhub_sfx_on'

const initAudio = store.getState().settings.audio

// Initialise audio runtime state from canonical Redux settings so that stale
// intro-hub localStorage flags can never silently mute the game on startup.
syncRuntimeAudioSettings(initAudio)

window.toggleIntroHubSfx = function () {
  // The Intro Hub is intentionally exempt from the invisible AudioGate, so
  // this tap must also count as the mobile user gesture that unlocks audio.
  SoundManager.unlockFromGesture()
  const nextSfxOn = !store.getState().settings.audio.sfxOn
  try {
    localStorage.setItem(SFX_STORAGE_KEY, String(nextSfxOn))
  } catch (err) {
    console.warn('[introHub] Failed to persist SFX toggle state:', err)
  }
  console.debug('[introHub] toggleIntroHubSfx ->', nextSfxOn)
  // Dispatch to Redux so the store subscriber syncs all SFX categories and
  // persists the new value — Redux is the canonical source of truth.
  store.dispatch(setAudio({ sfxOn: nextSfxOn }))
}

window.toggleIntroHubMusic = function () {
  // Android Chrome/WebView will reject playback until a real tap unlocks it.
  // The music chip is a real tap, so use it as the unlock gesture before
  // applying the new preference and syncing the desired track.
  SoundManager.unlockFromGesture()
  const nextMusicOn = !store.getState().settings.audio.musicOn
  try {
    localStorage.setItem(MUSIC_STORAGE_KEY, String(nextMusicOn))
  } catch (err) {
    console.warn('[introHub] Failed to persist music toggle state:', err)
  }
  console.debug('[introHub] toggleIntroHubMusic ->', nextMusicOn)
  store.dispatch(setAudio({ musicOn: nextMusicOn }))
}

exitTracker.update(store.getState().game)
store.subscribe(() => exitTracker.update(store.getState().game))

const rootElement = document.getElementById('root')!
rootElement.dataset.buildId = BUILD_ID

async function mountApp() {
  if (isPracticeDayRuntime) {
    store.dispatch(resetGame([]))
    store.dispatch(advance())
  } else {
    await initializeDurablePersistence()
    if (import.meta.env.VITE_LIVE_SEASON_LOCAL === 'true') {
      const { installLiveSeasonPersistence } = await import('./live/season/persistence')
      const stopLivePersistence = installLiveSeasonPersistence(store)
      if (import.meta.hot) import.meta.hot.dispose(stopLivePersistence)
    }
  }
  if (!isPracticeDayRuntime && isPlayerSignInConfigured()) {
    void import('./services/backend/playerSignInRedirects')
      .then(({ registerPlayerSignInRedirects }) =>
        registerPlayerSignInRedirects((signInError, previewReturnTo) => {
          if (previewReturnTo && !signInError) {
            if (router.state.location.pathname !== previewReturnTo) {
              void router.navigate(previewReturnTo, { replace: true })
            }
            return
          }
          void router.navigate(PLAYER_ACCOUNT_PATH, {
            replace: true,
            state: {
              // A native OAuth callback otherwise discards the in-game account
              // screen's return destination and strands the player in Profile.
              ...(router.state.location.pathname === PLAYER_ACCOUNT_PATH &&
                router.state.location.state?.entryFrom === '/game' && {
                  entryFrom: '/game',
                  ...(router.state.location.state?.liveChat === true && {
                    liveChat: true,
                    liveChatSignInSucceeded: !signInError,
                  }),
                }),
              signInError,
              ...(previewReturnTo && { entryFrom: previewReturnTo, realityPreview: true }),
            },
          })
        })
      )
      .then((stop) => {
        if (stop && import.meta.hot) import.meta.hot.dispose(stop)
      })
      .catch(() => undefined)
  }
  createRoot(rootElement).render(
    <StrictMode>
      <App />
    </StrictMode>
  )
}

void mountApp()

import VipAmbushDirector from './cinematic/ceremonies/ambush'
/**
 * App.tsx — root component.
 *
 * Wraps the entire app in:
 *   <Provider store>  – Redux store provider
 *   <I18nProvider>     – resolved language, messages, and locale formatting
 *   <RouterProvider>  – React Router v6 browser router
 *
 * To add global providers (auth, theme, etc.) wrap them here.
 */
import { useEffect, useSyncExternalStore } from 'react'
import { Provider } from 'react-redux'
import { RouterProvider } from 'react-router/dom'
import { store } from './store/store'
import { router } from './routes'
import { setupRouteAnalytics } from './services/backend/routeAnalytics'
import { SoundManager } from './services/sound/SoundManager'
import AudioStateSync from './services/sound/AudioStateSync'
import RouteLoopAudioSync from './services/sound/RouteLoopAudioSync'
import { getAudioRouteHash, subscribeToAudioRoute } from './services/sound/audioRouteLocation'
import AudioGate from './components/AudioGate/AudioGate'
import { loadRemoteConfig } from './remoteConfig/remoteConfigSlice'
import { refreshSeasonDirectorPlan } from './store/gameSlice'
import {
  applyStoryIconRotation,
  resetStoryIconRotationForNextActivation,
} from './services/storyIconRotation'
import { installGameDiagnostics } from './services/diagnostics/gameDiagnostics'
import LiveOpsController from './components/LiveOpsController/LiveOpsController'
import VipEntitlementSync from './components/VipEntitlementSync/VipEntitlementSync'
import RealityModePreviewProvider from './vip/RealityModePreviewProvider'
import { PLAYER_ACCOUNT_PATH } from './services/backend/config'
import CinematicPackController from './components/CinematicPackController/CinematicPackController'
import DepressionShockController from './components/DepressionShockController/DepressionShockController'
import WeatherController from './weather/WeatherController'
import WeatherBulletinOverlay from './weather/WeatherBulletinOverlay'
import WeatherRosterReveal from './weather/WeatherRosterReveal'
import SeasonStartOnboardingController from './onboarding/SeasonStartOnboardingController'
import FauxTvProgrammingController from './broadcasting/FauxTvProgrammingController'
import { I18nProvider } from './i18n'
import { isPracticeDayRuntime } from './onboarding/practiceDayRuntime'
import LiveSeasonController from './live/season/LiveSeasonController'
import './styles/gameCopyPolish.css'
import './styles/performanceOverrides.css'
import './styles/majorityRulesFinalDuel.css'

const IS_PUBLIC_QA_BUILD = import.meta.env.VITE_VIP_DEV_ENTITLEMENT === 'true'

if (import.meta.env.DEV) {
  console.log(
    '[router] bundle:',
    import.meta.url,
    '| pathname:',
    window.location.pathname,
    '| hash:',
    window.location.hash
  )
}

export default function App() {
  // The router commits in-app navigation with history.pushState, which does
  // not fire `hashchange`. Subscribe to the router itself so audio always sees
  // the same location as the rendered screen.
  const hash = useSyncExternalStore(
    (notify) => subscribeToAudioRoute(router, notify),
    () => getAudioRouteHash(router.state.location),
    () => '#/'
  )

  useEffect(() => {
    if (!IS_PUBLIC_QA_BUILD) return undefined
    const meta = document.createElement('meta')
    meta.name = 'robots'
    meta.content = 'noindex, nofollow, noarchive'
    document.head.appendChild(meta)
    return () => meta.remove()
  }, [])

  useEffect(() => {
    if (isPracticeDayRuntime) {
      void SoundManager.init()
      return undefined
    }
    const stopRouteAnalytics = setupRouteAnalytics({
      getPathname: () => router.state.location.pathname,
      getProfileId: () => {
        const profiles = store.getState().profiles
        return profiles.isGuest ? null : profiles.activeProfileId
      },
      subscribeRoute: (listener) => router.subscribe(listener),
      subscribeProfile: store.subscribe,
    })
    installGameDiagnostics()
    void SoundManager.init()
    let remoteConfigReady = false
    let rotationEnabled = true
    let wasVisible = document.visibilityState === 'visible'

    const rotateIconIfReady = () => {
      if (!remoteConfigReady || document.visibilityState !== 'visible') return
      void applyStoryIconRotation(rotationEnabled)
    }

    const refreshRemoteConfig = async () => {
      await store.dispatch(loadRemoteConfig())
      rotationEnabled = store.getState().remoteConfig.config?.iconRotation?.enabled !== false
      remoteConfigReady = true
      rotateIconIfReady()
      // A fresh install creates the initial Season 1 state before the async
      // live-config request returns. Attach the Director only while that season
      // is still untouched; active/saved seasons keep their original snapshot.
      store.dispatch(refreshSeasonDirectorPlan())
    }

    const handleVisibilityChange = () => {
      const isVisible = document.visibilityState === 'visible'
      if (isVisible === wasVisible) return
      wasVisible = isVisible

      if (isVisible) {
        if (remoteConfigReady) {
          void refreshRemoteConfig()
        } else {
          rotateIconIfReady()
        }
      } else {
        resetStoryIconRotationForNextActivation()
      }
    }

    document.addEventListener('visibilitychange', handleVisibilityChange)
    void refreshRemoteConfig()
    const refreshId = window.setInterval(
      () => {
        void refreshRemoteConfig()
      },
      5 * 60 * 1000
    )
    return () => {
      stopRouteAnalytics()
      window.clearInterval(refreshId)
      document.removeEventListener('visibilitychange', handleVisibilityChange)
    }
  }, [])

  if (isPracticeDayRuntime) {
    return (
      <Provider store={store}>
        <I18nProvider>
          <FauxTvProgrammingController />
          <AudioStateSync hash={hash} />
          <RouteLoopAudioSync hash={hash} />
          <AudioGate />
          <RouterProvider router={router} />
        </I18nProvider>
      </Provider>
    )
  }

  return (
    <Provider store={store}>
      <I18nProvider>
        <VipAmbushDirector />
        {IS_PUBLIC_QA_BUILD && (
          <div className="public-qa-banner" role="status">
            QA
          </div>
        )}
        <LiveOpsController />
        <LiveSeasonController
          active={/^#\/game(?:[/?]|$)/.test(hash)}
          confessionalActive={/^#\/diary-room(?:[/?]|$)/.test(hash)}
        />
        <FauxTvProgrammingController />
        <WeatherController />
        <WeatherBulletinOverlay />
        <WeatherRosterReveal active={/^#\/game(?:[/?]|$)/.test(hash)} />
        <SeasonStartOnboardingController />
        <DepressionShockController />
        <AudioStateSync hash={hash} />
        <RouteLoopAudioSync hash={hash} />
        <VipEntitlementSync />
        <CinematicPackController hash={hash} />
        <AudioGate />
        <RealityModePreviewProvider
          path={router.state.location.pathname}
          onSignIn={(entryFrom) =>
            void router.navigate(PLAYER_ACCOUNT_PATH, {
              state: { entryFrom, realityPreview: true },
            })
          }
        >
          <RouterProvider router={router} />
        </RealityModePreviewProvider>
      </I18nProvider>
    </Provider>
  )
}

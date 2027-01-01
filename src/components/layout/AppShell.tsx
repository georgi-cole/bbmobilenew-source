import { Suspense, useEffect, useLayoutEffect, useRef, useSyncExternalStore } from 'react'
import { Outlet, useLocation } from 'react-router'
import NavBar from './NavBar'
import { useAppSelector } from '../../store/hooks'
import { selectFinale } from '../../store/finaleSlice'
import { selectSettings } from '../../store/settingsSlice'
import { selectRemoteBroadcast, selectRemoteConfig } from '../../remoteConfig/remoteConfigSlice'
import useGameMode from '../../hooks/useGameMode'
import { applyViewportMeta } from './viewportMeta'
import PortraitOrientationGuard from './PortraitOrientationGuard'
import SaveRecoveryNotice from '../SaveRecoveryNotice/SaveRecoveryNotice'
import PhonePreviewSystemChrome from './PhonePreviewSystemChrome'
import { lazyWithChunkRecovery } from '../../utils/lazyWithChunkRecovery'
import { IS_RELEASE_BUILD } from '../../config/buildTarget'
import { isDebugAccessGranted } from '../../utils/debugMode'
import {
  inheritPracticeDayDisplay,
  isPracticeDayRuntime,
  PRACTICE_DAY_PATH,
} from '../../onboarding/practiceDayRuntime'
import './AppShell.css'

const lazy = lazyWithChunkRecovery

const THEME_PRESETS = ['midnight', 'neon', 'sunset', 'ocean', 'surveyeval']
const GAME_FRAME_ROUTES = new Set([
  '/',
  '/game',
  '/diary-room',
  '/settings',
  '/profile',
  '/profile/account',
  '/profile-picker',
  '/rules',
  '/vox-populi-rules',
  '/leaderboard',
  '/store',
  '/credits',
])
const includeQaTools = import.meta.env.VITE_CINEMATIC_PACK_EXTERNAL !== 'true'
const DebugPanel = includeQaTools ? lazy(() => import('../DebugPanel/DebugPanel')) : null
const QaManagerShortcuts = includeQaTools
  ? lazy(() => import('../DebugPanel/QaManagerShortcuts'))
  : null
const FinalFaceoff = lazy(() => import('../FinalFaceoff/FinalFaceoff'))
const SeasonFinaleOverlay = lazy(() => import('../SeasonFinale/SeasonFinaleOverlay'))
const VoxPopuliFinaleOverlay = lazy(() => import('../VoxPopuliFinale/VoxPopuliFinaleOverlay'))
const LANDSCAPE_FRIENDLY_MINIGAMES = new Set([
  'castleRescue',
  'castleRescueRemastered',
  'castleRescue2',
  'castleRescue2Remastered',
])

function subscribeToDisplaySize(onChange: () => void) {
  const viewport = window.visualViewport
  window.addEventListener('resize', onChange)
  viewport?.addEventListener('resize', onChange)
  return () => {
    window.removeEventListener('resize', onChange)
    viewport?.removeEventListener('resize', onChange)
  }
}

function hasRoomForWideLayout() {
  const width = Math.min(
    window.visualViewport?.width ?? window.innerWidth,
    document.documentElement.clientWidth || window.innerWidth
  )
  return width >= 720
}

function hasRoomForLandscape() {
  const { width, height } = window.screen
  return Math.min(width, height) >= 600 || (window.innerWidth >= 720 && window.innerHeight >= 560)
}

/**
 * AppShell — persistent wrapper around every screen.
 *
 * Layout:
 *   ┌─────────────────────────┐
 *   │   <Outlet />  (screen)  │  ← fills remaining height
 *   ├─────────────────────────┤
 *   │   <NavBar />            │  ← always visible bottom bar
 *   └─────────────────────────┘
 *
 * The FinalFaceoff overlay is rendered above all screens (z-index 7000)
 * when the game reaches the jury phase.
 *
 * To add a new screen: register a route in src/routes.tsx.
 * The nav bar automatically picks it up from its own LINKS array.
 */
export default function AppShell() {
  const location = useLocation()
  const practiceDayOpen = location.pathname === PRACTICE_DAY_PATH
  const searchParams = new URLSearchParams(location.search)
  const phonePreview =
    searchParams.get('phonePreview') === 'true' || window.name.startsWith('phone-preview:')
  const supportsAdaptiveLayout = !phonePreview && !isPracticeDayRuntime && !practiceDayOpen
  const wideViewport = useSyncExternalStore(
    subscribeToDisplaySize,
    hasRoomForWideLayout,
    () => false
  )
  const canUseWideLayout = supportsAdaptiveLayout && wideViewport
  const wideDisplay = useSyncExternalStore(subscribeToDisplaySize, hasRoomForLandscape, () => false)
  const debugToolsVisible =
    !IS_RELEASE_BUILD &&
    !isPracticeDayRuntime &&
    !practiceDayOpen &&
    !phonePreview &&
    ((window as Window & { __E2E__?: boolean }).__E2E__ === true ||
      isDebugAccessGranted(searchParams, window.location.hostname))
  const mainRef = useRef<HTMLElement>(null)
  const phase = useAppSelector((s) => s.game.phase)
  const gameMode = useAppSelector((s) => s.game.mode)
  const presentationRunKey = useAppSelector(
    (s) =>
      `${s.profiles?.activeProfileId ?? 'guest'}:${s.game.gameId || `${s.game.seed}:${s.game.season}`}`
  )
  const seasonFinale = useAppSelector((s) => s.game.seasonFinale)
  const voxPopuliActive = useAppSelector((s) => s.game.voxPopuli?.status === 'active')
  const finale = useAppSelector(selectFinale)
  const settings = useAppSelector(selectSettings)
  const { display } = settings
  const remoteConfig = useAppSelector(selectRemoteConfig)
  const remoteBroadcast = useAppSelector(selectRemoteBroadcast)
  const pendingMinigameKey = useAppSelector((s) => s.game.pendingMinigame?.key)
  const pendingChallengeKey = useAppSelector((s) => s.challenge.pending?.game.key)
  const allowsLandscape =
    !practiceDayOpen &&
    ((pendingMinigameKey != null && LANDSCAPE_FRIENDLY_MINIGAMES.has(pendingMinigameKey)) ||
      (pendingChallengeKey != null && LANDSCAPE_FRIENDLY_MINIGAMES.has(pendingChallengeKey)))
  const activePlay = location.pathname === '/game' || practiceDayOpen
  const usesGameFrame = GAME_FRAME_ROUTES.has(location.pathname)
  const allowLandscapeDisplay = allowsLandscape || (supportsAdaptiveLayout && wideDisplay)

  // Gameplay owns the full native display. Menus restore the phone controls;
  // measured cutout and gesture insets still protect interactive content.
  useGameMode(activePlay, allowLandscapeDisplay)

  useLayoutEffect(() => {
    if (isPracticeDayRuntime) return inheritPracticeDayDisplay()
  }, [])

  // React Router keeps this persistent scroll container mounted between
  // screens. Reset it before the next screen paints so a long form (notably
  // Profile Picker) cannot leave Profile or the fixed gameplay surface panned.
  useLayoutEffect(() => {
    const main = mainRef.current
    if (main) {
      main.scrollTop = 0
      main.scrollLeft = 0
    }
    document.documentElement.scrollTop = 0
    document.documentElement.scrollLeft = 0
    document.body.scrollTop = 0
    document.body.scrollLeft = 0
  }, [location.key])

  // Apply theme preset and accessibility classes to document.body
  useEffect(() => {
    THEME_PRESETS.forEach((t) => document.body.classList.remove(`theme-${t}`))
    document.body.classList.add(`theme-${display.themePreset}`)
  }, [display.themePreset])

  useEffect(() => {
    document.body.classList.toggle('mode-surveyeval', gameMode === 'survival')
    return () => document.body.classList.remove('mode-surveyeval')
  }, [gameMode])

  // Keep viewport-fit=cover attached to every runtime viewport meta rewrite.
  useEffect(() => {
    const syncViewport = () => applyViewportMeta(settings.visual?.enableZoom ?? false)
    syncViewport()
    const id = window.setTimeout(syncViewport, 0)
    return () => window.clearTimeout(id)
  }, [settings.visual?.enableZoom])

  // Apply remote theme CSS custom properties (overrides the preset class values).
  // Properties are cleared when the remote config has no theme section.
  useEffect(() => {
    const theme = remoteConfig?.season?.theme
    if (theme?.accent) {
      document.body.style.setProperty('--color-accent', theme.accent)
    } else {
      document.body.style.removeProperty('--color-accent')
    }
    if (theme?.accent2) {
      document.body.style.setProperty('--color-accent-2', theme.accent2)
    } else {
      document.body.style.removeProperty('--color-accent-2')
    }
    if (theme?.background) {
      document.body.style.setProperty('--color-bg', theme.background)
    } else {
      document.body.style.removeProperty('--color-bg')
    }
    return () => {
      document.body.style.removeProperty('--color-accent')
      document.body.style.removeProperty('--color-accent-2')
      document.body.style.removeProperty('--color-bg')
    }
  }, [remoteConfig?.season?.theme])

  useEffect(() => {
    document.body.classList.toggle('reduce-motion', display.reduceMotion)
  }, [display.reduceMotion])

  useEffect(() => {
    document.body.classList.toggle('high-contrast', display.highContrast)
  }, [display.highContrast])

  useEffect(() => {
    document.body.classList.toggle('no-animations', !settings.gameUX.animations)
  }, [settings.gameUX.animations])

  return (
    <div
      className={`app-shell${canUseWideLayout ? ' app-shell--wide-player' : ''}${canUseWideLayout && usesGameFrame ? ' app-shell--wide-game' : ''}${allowsLandscape ? ' app-shell--landscape-game' : ''}`}
    >
      {!practiceDayOpen && remoteBroadcast && (
        <aside
          className={`app-shell__broadcast app-shell__broadcast--${remoteBroadcast.priority ?? 'normal'}`}
          role="status"
          aria-label={remoteBroadcast.title ?? 'Broadcast announcement'}
        >
          {remoteBroadcast.title && <strong>{remoteBroadcast.title}</strong>}
          <span>{remoteBroadcast.message}</span>
        </aside>
      )}
      <main
        ref={mainRef}
        className={`app-shell__main${practiceDayOpen ? ' app-shell__main--practice' : ''}`}
      >
        <Outlet context={canUseWideLayout} />
      </main>
      <NavBar />
      {debugToolsVisible && DebugPanel && QaManagerShortcuts && (
        <Suspense fallback={null}>
          <DebugPanel />
          <QaManagerShortcuts />
        </Suspense>
      )}
      {/* Mount FinalFaceoff when entering jury so it can initialise the finale.
          Also remount it for the rare recovery case where jury voting already
          completed but the season finale overlay has not started yet. */}
      {location.pathname === '/game' &&
        phase === 'jury' &&
        seasonFinale == null &&
        (finale.isActive || !finale.hasStarted || finale.isComplete) && (
          <Suspense fallback={null}>
            <FinalFaceoff key={presentationRunKey} />
          </Suspense>
        )}
      {location.pathname === '/game' && seasonFinale && (
        <Suspense fallback={null}>
          <SeasonFinaleOverlay key={presentationRunKey} />
        </Suspense>
      )}
      {location.pathname === '/game' && !seasonFinale && voxPopuliActive && (
        <Suspense fallback={null}>
          <VoxPopuliFinaleOverlay key={presentationRunKey} />
        </Suspense>
      )}
      {!allowLandscapeDisplay && <PortraitOrientationGuard />}
      {!practiceDayOpen && <SaveRecoveryNotice />}
      <PhonePreviewSystemChrome immersive={activePlay} />
    </div>
  )
}

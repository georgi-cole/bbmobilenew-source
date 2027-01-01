import {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react'
import { useLocation, useNavigate, useOutletContext, type NavigateFunction } from 'react-router'
import { useAppSelector, useAppDispatch } from '../../store/hooks'
import {
  resetGame,
  hydrateGame,
  activateCupidArrowNow,
  activateVoxPopuliNow,
  configureLiveSeason,
  setCupidArrowSchedule,
  setVoxPopuliSchedule,
  setSeasonExpansion,
} from '../../store/gameSlice'
import { loadSeasonArchives } from '../../store/archivePersistence'
import { withLiveSeasonLaunch, withSeasonLaunchIntent } from '../../modes/seasonLaunchIntent'
import { isLiveSeasonRuntime, isLocalLiveSeasonRuntime } from '../../live/season/runtime'
import { hydrateFinale } from '../../store/finaleSlice'
import { hydrateSocial } from '../../social/socialSlice'
import { hydratePublicOpinion } from '../../publicOpinion/publicOpinionSlice'
import { hydrateChallenge } from '../../store/challengeSlice'
import {
  archiveKeyForProfile,
  enterGuestMode,
  selectActiveProfileId,
  selectAllProfiles,
  selectCurrentProfile,
  selectIsGuest,
} from '../../store/profilesSlice'
import {
  getAccountProfileSyncStatus,
  subscribeAccountProfileSync,
} from '../../services/backend/playerAccountProfiles'
import {
  clearSavedRun,
  flushSavePersistence,
  loadSavedRunProfile,
  type SavedSeasonSnapshot,
} from '../../store/saveStatePersistence'
import { createSurvivorRun, isSurvivorRunTerminal } from '../../modes/survivorRun'
import {
  canOfferSurpriseMe,
  getActiveFiniteSeason,
  getEligibleSeasonRulesets,
  getPlayableLastRun,
  pickSurpriseRuleset,
  rulesetExpansion,
  rulesetLabel,
  type SeasonRuleset,
} from '../../modes/seasonRulesets'
import { withRunAutosaveSuspended } from '../../store/runAutosaveGate'
import { persistCurrentRunSnapshot } from '../../store/store'
import { gameWithInitialProfileAppearance } from '../../appearance/initialSeasonAppearance'
import useBackgroundTheme from '../../hooks/useBackgroundTheme'
import KolequantSplash from '../../components/KolequantSplash/KolequantSplash'
import RouteLoadingScreen from '../../components/RouteLoadingScreen/RouteLoadingScreen'
import AssetPreloaderOverlay from '../../components/AssetPreloaderOverlay/AssetPreloaderOverlay'
import ConfirmExitModal from '../../components/ConfirmExitModal/ConfirmExitModal'
import { useTranslate } from '../../i18n'
import { RealityModePreviewContext } from '../../vip/realityModePreviewContext'
import { getCurrentPlayerAccount } from '../../services/backend/playerSignIn'
import { isPlayerSignInConfigured, isPlayerSignInPreview } from '../../services/backend/config'
import { canUseAdultServices } from '../../safety/playerSafety'
import {
  prepareClassicWelcomeSeason,
  recordClassicWelcomeSeasonStarted,
} from '../../vip/classicWelcomeSeason'
import SurvivorRulesModal from '../../components/ConfirmExitModal/SurvivorRulesModal'
import { SoundManager } from '../../services/sound/SoundManager'
import { beginGameplayAudioExit } from '../../services/sound/audioRouteOwnership'
import { PRACTICE_DAY_PATH } from '../../onboarding/practiceDayRuntime'
import { trackProductEvent } from '../../services/liveOps/productTelemetry'
import {
  getAnalyticsGameMode,
  getAnalyticsGameModeForRuleset,
} from '../../services/backend/analyticsGameMode'
import { startCreditsSoundtrackFromGesture } from '../../cinematic/audio/creditsSoundtrack'
import GameButton, { type GameButtonVariant } from '../../components/GameButton/GameButton'
import HousematesBioCinematic from '../../components/HousematesBioCinematic/HousematesBioCinematic'
import StoreProductIcon from '../../components/StoreProductModal/StoreProductIcon'
import { MYSTERY_WILDCARD_BIOS } from '../../components/HousematesBioCinematic/housematesBioData'
import useHomeHubAssets from '../../hooks/useHomeHubAssets'
import GameBackButton from '../../components/ui/GameBackButton/GameBackButton'
import useIntroHubBackground from '../../hooks/useIntroHubBackground'
import { preloadImage } from '../../utils/preload'
import { getHolidayTheme } from '../../utils/backgroundTheme'
import {
  deferWeatherPermissionRationale,
  shouldShowWeatherPermissionRationale,
} from '../../services/locationAccess'
import {
  hasShownHomeHubSplashThisSession,
  markHomeHubSplashSeenForGame,
} from './homeHubSplashSession'
import { hasSeenSurvivorRules, markSurvivorRulesSeen } from './survivorRulesSeen'
import {
  selectRemoteIntroHubBg,
  selectRemoteIntroHubOverlay,
} from '../../remoteConfig/remoteConfigSlice'
import { buildAchievementSummary } from '../../store/achievementSummary'
import {
  selectHasCupidArrowAccess,
  selectHasSurvivalModeAccess,
  selectOwnsDramaMode,
  selectHasVoxPopuliAccess,
} from '../../store/vipSlice'
import { selectDebugExpansionUnlocks } from '../../store/uiSlice'
import { getTabletHomeHubArtwork, isTabletHomeHubArtwork } from './tabletHomeHubArtwork'
import './HomeHub.css'
import './HomeHubUtilities.css'

const BASE = import.meta.env.BASE_URL.replace(/\/$/, '')

type HomeHubIconName =
  | 'play'
  | 'rules'
  | 'profile'
  | 'hall_of_fame'
  | 'market'
  | 'credits'
  | 'campaign'
  | 'survival'
  | 'housemates'
  | 'back'

function HomeHubButtonIcon({ name }: { name: HomeHubIconName }) {
  return (
    <img
      className="home-hub__button-icon"
      src={`${BASE}/assets/intro_hub_icons/${name}.svg`}
      alt=""
      draggable={false}
    />
  )
}

const HUB_BUTTONS = [
  { to: '/game', label: 'Play', icon: 'play', variant: 'primary_large' },
  { to: '/?menu=how-to-play', label: 'How to play', icon: 'rules', variant: 'secondary_medium' },
  { to: '/profile/account', label: 'Profile', icon: 'profile', variant: 'secondary_medium' },
  { to: '/housemates', label: 'Hubmates', icon: 'housemates', variant: 'secondary_wide' },
  { to: '/store', label: 'Market', icon: 'market', variant: 'secondary_wide' },
  { to: '/credits', label: 'Credits', icon: 'credits', variant: 'secondary_small' },
] as const satisfies ReadonlyArray<{
  to: string
  label: string
  icon?: HomeHubIconName
  variant: GameButtonVariant
}>

type SurvivorPrompt = 'resume-or-new' | 'ended' | 'confirm-new' | null
type ExpansionSelection = 'cupidArrow' | 'voxPopuli'

interface HubAssetState {
  ready: boolean
  progress: number
  status: string
}

interface HomeHubBackgroundState {
  currentUrl: string | null
  previousUrl: string | null
  currentVisible: boolean
  ready: boolean
}

interface HubMenuButton {
  key: string
  label: string
  description?: string
  icon: ReactNode
  badge?: ReactNode
  className?: string
  variant: GameButtonVariant
  onClick: () => void
}

interface HomeHubAssetLayerProps {
  splashDone: boolean
  menuVisible: boolean
  backgroundReady: boolean
  holidayTheme: ReturnType<typeof getHolidayTheme>
  submenu?: { label: string; buttons: HubMenuButton[] }
  onPlay: () => void
  onOpenHousemates: () => void
  onNavigate: NavigateFunction
  onAssetStateChange: (state: HubAssetState) => void
}

function HomeHubAssetLayer({
  splashDone,
  menuVisible,
  backgroundReady,
  holidayTheme,
  submenu,
  onPlay,
  onOpenHousemates,
  onNavigate,
  onAssetStateChange,
}: HomeHubAssetLayerProps) {
  const {
    ready: homeHubReady,
    progress: homeHubLoadProgress,
    status: homeHubLoadStatus,
  } = useHomeHubAssets(null, splashDone)
  const assetReady = backgroundReady && homeHubReady
  const status = backgroundReady ? homeHubLoadStatus : 'Choosing the right house exterior...'
  const progress = backgroundReady ? homeHubLoadProgress : Math.min(20, homeHubLoadProgress)

  useEffect(() => {
    onAssetStateChange({
      ready: assetReady,
      progress,
      status,
    })
  }, [assetReady, onAssetStateChange, progress, status])

  return (
    <>
      <div className="homehub-content home-hub">
        {menuVisible && (
          <nav
            className={`home-hub__buttons ${submenu ? 'home-hub__buttons--submenu' : 'home-hub__buttons--main'}`}
            aria-label={submenu?.label ?? 'Main menu'}
          >
            {submenu ? (
              submenu.buttons.map(
                ({ key, label, description, icon, badge, className, variant, onClick }) => (
                  <GameButton
                    key={key}
                    label={label}
                    ariaLabel={description ? label : undefined}
                    description={description}
                    icon={icon}
                    badge={badge}
                    className={className}
                    variant={variant}
                    onClick={onClick}
                  />
                )
              )
            ) : (
              <>
                {HUB_BUTTONS.map(({ to, label, icon, variant }) => (
                  <GameButton
                    key={to}
                    label={label}
                    className={to === '/game' ? 'home-hub__play' : undefined}
                    icon={icon ? <HomeHubButtonIcon name={icon} /> : undefined}
                    variant={variant}
                    holidayTheme={to === '/game' ? holidayTheme : null}
                    onClick={
                      to === '/game'
                        ? onPlay
                        : to === '/housemates'
                          ? onOpenHousemates
                          : to === '/credits'
                            ? () => {
                                SoundManager.unlockFromGesture()
                                void startCreditsSoundtrackFromGesture().catch(() => {
                                  // The muted video still starts immediately if a browser rejects
                                  // soundtrack playback during route navigation.
                                })
                                onNavigate(to)
                              }
                            : to === '/store'
                              ? () => onNavigate(to, { state: { returnTo: '/' } })
                              : () =>
                                  onNavigate(
                                    to,
                                    to === '/profile/account'
                                      ? { state: { entryFrom: '/' } }
                                      : undefined
                                  )
                    }
                  />
                ))}
              </>
            )}
          </nav>
        )}
      </div>
    </>
  )
}

export default function HomeHub() {
  const t = useTranslate()
  const realityPreview = useContext(RealityModePreviewContext)
  const location = useLocation()
  const routeState = location.state as {
    autoStartGame?: boolean
  } | null
  const autoStartGame = routeState?.autoStartGame === true
  const navigate = useNavigate()
  const tabletLayout = useOutletContext<boolean>() === true
  const dispatch = useAppDispatch()
  const gameId = useAppSelector((state) => state.game.gameId)
  const season = useAppSelector((state) => state.game.season)
  const week = useAppSelector((state) => state.game.week)
  const phase = useAppSelector((state) => state.game.phase)
  const twinShockRevealed = useAppSelector((state) => state.game.twinShockConsumed === true)
  const bellaInCurrentCast = useAppSelector((state) =>
    state.game.players.some((player) => player.id === 'bella')
  )
  const introHubPlayer = useAppSelector(
    (state) => state.game.players.find((player) => player.isUser) ?? null
  )
  const seasonArchives = useAppSelector((state) => state.game.seasonArchives ?? [])
  const ownsCupidArrow = useAppSelector(selectHasCupidArrowAccess)
  const ownsRealityMode = useAppSelector(selectOwnsDramaMode)
  const ownsSurvivalMode = useAppSelector(selectHasSurvivalModeAccess)
  const ownsVoxPopuli = useAppSelector(selectHasVoxPopuliAccess)
  const debugExpansionUnlocks = useAppSelector(selectDebugExpansionUnlocks)
  const cupidArrowAvailable = ownsCupidArrow || debugExpansionUnlocks.cupidArrow
  const voxPopuliAvailable = ownsVoxPopuli || debugExpansionUnlocks.voxPopuli
  const eligibleSeasonRulesets = useMemo(
    () =>
      getEligibleSeasonRulesets({
        cupidArrow: cupidArrowAvailable,
        voxPopuli: voxPopuliAvailable,
      }),
    [cupidArrowAvailable, voxPopuliAvailable]
  )
  const dayCount = week
  const activeProfileId = useAppSelector(selectActiveProfileId)
  const currentProfile = useAppSelector(selectCurrentProfile)
  const isGuest = useAppSelector(selectIsGuest)
  const localLiveGuestActive = useAppSelector(
    (state) =>
      isLiveSeasonRuntime &&
      state.profiles.isGuest &&
      state.game.liveSeason?.enabled === true &&
      state.game.status !== 'completed' &&
      state.game.status !== 'failed' &&
      state.game.seasonFinale?.phase !== 'seasonComplete' &&
      !state.game.players.some((player) => player.isWinner)
  )
  const hasProfiles = useAppSelector(selectAllProfiles).length > 0
  const accountProfileSync = useSyncExternalStore(
    subscribeAccountProfileSync,
    getAccountProfileSyncStatus
  )
  const awaitingRestoredProfiles = !hasProfiles && accountProfileSync === 'syncing'
  const needsProfileEntry = !isGuest && !currentProfile && (hasProfiles || awaitingRestoredProfiles)
  const {
    url: bgUrl,
    key: backgroundTheme,
    ambientKey,
    requestWeatherLocation,
  } = useBackgroundTheme()
  const playButtonHolidayTheme = getHolidayTheme(new Date())
  const remoteBgUrl = useAppSelector(selectRemoteIntroHubBg)
  const remoteOverlayOpacity = useAppSelector(selectRemoteIntroHubOverlay)
  const { url: introHubBgUrl } = useIntroHubBackground(remoteBgUrl, bgUrl)
  const achievementSummary = useMemo(
    () =>
      buildAchievementSummary({
        userPlayer: introHubPlayer,
        seasonArchives,
        day: dayCount,
        phase,
      }),
    [dayCount, introHubPlayer, phase, seasonArchives]
  )
  const fallbackBgUrl = introHubBgUrl ?? remoteBgUrl ?? bgUrl
  const tabletBgUrl =
    tabletLayout && fallbackBgUrl === bgUrl
      ? getTabletHomeHubArtwork(ambientKey ?? backgroundTheme)
      : null
  const effectiveBgUrl = tabletBgUrl ?? fallbackBgUrl
  useEffect(() => {
    // Warm just the next Profile scene after the hub has painted, never all looks.
    const timer = window.setTimeout(() => {
      void preloadImage(`${import.meta.env.BASE_URL}assets/dressing-room/profile-podium.webp`)
      void preloadImage(`${import.meta.env.BASE_URL}assets/dressing-room/profile-scene.webp`)
    }, 1500)
    return () => window.clearTimeout(timer)
  }, [])
  const [backgroundLayers, setBackgroundLayers] = useState<HomeHubBackgroundState>({
    currentUrl: null,
    previousUrl: null,
    currentVisible: false,
    ready: false,
  })
  const hubFrame = useRef<HTMLDivElement>(null)
  const displayedBackgroundUrl = useRef<string | null>(null)
  const revealBackgroundTimer = useRef<number | undefined>(undefined)
  const clearPreviousBackgroundTimer = useRef<number | undefined>(undefined)

  useEffect(() => {
    if (!effectiveBgUrl) return

    let cancelled = false
    const loadBackground = async () => {
      const preferred = await preloadImage(effectiveBgUrl)
      if (!cancelled && preferred.status !== 'loaded' && tabletBgUrl && fallbackBgUrl) {
        return preloadImage(fallbackBgUrl)
      }
      return preferred
    }

    void loadBackground().then((result) => {
      if (cancelled || result.status !== 'loaded') return

      const { url } = result
      const previousUrl = displayedBackgroundUrl.current
      if (previousUrl === url) return

      displayedBackgroundUrl.current = url
      setBackgroundLayers({
        currentUrl: url,
        previousUrl,
        currentVisible: previousUrl == null,
        ready: true,
      })

      if (previousUrl) {
        window.clearTimeout(revealBackgroundTimer.current)
        if (clearPreviousBackgroundTimer.current != null) {
          window.clearTimeout(clearPreviousBackgroundTimer.current)
        }
        revealBackgroundTimer.current = window.setTimeout(() => {
          if (displayedBackgroundUrl.current !== url) return
          setBackgroundLayers((current) => ({ ...current, currentVisible: true }))
          revealBackgroundTimer.current = undefined
        }, 16)
        clearPreviousBackgroundTimer.current = window.setTimeout(() => {
          if (displayedBackgroundUrl.current !== url) return
          setBackgroundLayers((current) => ({ ...current, previousUrl: null }))
          clearPreviousBackgroundTimer.current = undefined
        }, 440)
      }
    })

    return () => {
      cancelled = true
    }
  }, [effectiveBgUrl, fallbackBgUrl, tabletBgUrl])

  useEffect(
    () => () => {
      window.clearTimeout(revealBackgroundTimer.current)
      if (clearPreviousBackgroundTimer.current != null) {
        window.clearTimeout(clearPreviousBackgroundTimer.current)
      }
    },
    []
  )
  const [isInitialAppSplash] = useState(() => !hasShownHomeHubSplashThisSession())
  const [splashExitRequested, setSplashExitRequested] = useState(!isInitialAppSplash)
  const [hubAssetState, setHubAssetState] = useState<HubAssetState>({
    ready: false,
    progress: 0,
    status: 'Opening the house doors.',
  })
  const splashDone = splashExitRequested && hubAssetState.ready
  const [weatherPermissionOpen, setWeatherPermissionOpen] = useState(false)
  const [weatherPermissionBusy, setWeatherPermissionBusy] = useState(false)
  const menuVisible = splashDone && !weatherPermissionOpen
  const [preloading, setPreloading] = useState(autoStartGame)
  const [welcomeDialog, setWelcomeDialog] = useState<'offer' | 'confirm' | 'failed'>()
  const [welcomeRuleset, setWelcomeRuleset] = useState<SeasonRuleset>('classic')
  const welcomeChecking = useRef(false)
  const requestedMenu = new URLSearchParams(location.search).get('menu')
  const [playSelectionOpen, setPlaySelectionOpen] = useState(requestedMenu === 'play')
  const [housematesBioOpen, setHousematesBioOpen] = useState(false)
  const [newsOpen, setNewsOpen] = useState(false)
  const [survivorPrompt, setSurvivorPrompt] = useState<SurvivorPrompt>(null)
  const [survivorRulesOpen, setSurvivorRulesOpen] = useState(false)
  const survivorRulesDismissed = hasSeenSurvivorRules(activeProfileId)
  const gameRoute = '/game'

  const handleRequestWeatherPermission = useCallback(async () => {
    if (weatherPermissionBusy) return
    setWeatherPermissionBusy(true)
    try {
      await requestWeatherLocation()
    } catch (error) {
      console.warn('[HomeHub] local weather permission request failed', error)
    } finally {
      setWeatherPermissionBusy(false)
      setWeatherPermissionOpen(false)
    }
  }, [requestWeatherLocation, weatherPermissionBusy])

  const handleDeferWeatherPermission = useCallback(() => {
    deferWeatherPermissionRationale()
    setWeatherPermissionOpen(false)
  }, [])

  const savedRuns = useMemo(
    () => (!isGuest && activeProfileId ? loadSavedRunProfile(activeProfileId) : null),
    [activeProfileId, isGuest]
  )
  const activeSeason = useMemo(() => getActiveFiniteSeason(savedRuns), [savedRuns])
  const activeSeasonSnapshot = activeSeason?.snapshot ?? null
  const bellaUnlocked =
    currentProfile?.bellaProgress?.unlocked === true ||
    seasonArchives.some((archive) => archive.bellaCast === true) ||
    (Boolean(activeSeasonSnapshot) && bellaInCurrentCast)
  const survivorSnapshot = savedRuns?.runs.survival ?? null
  const lastSnapshot = useMemo(() => getPlayableLastRun(savedRuns), [savedRuns])
  const hasEndedSurvivorRecord =
    !survivorSnapshot && (savedRuns?.stats.maxSurvivorDaysSurvived ?? 0) > 0

  useEffect(() => {
    const gameWindow = window as Window & { game?: Record<string, unknown> }
    gameWindow.game = gameWindow.game ?? {}
    Object.assign(gameWindow.game, {
      season,
      day: dayCount,
      week,
      phase,
      players: introHubPlayer ? [introHubPlayer] : [],
      seasonArchives,
      achievementSummary,
      twinShockConsumed: twinShockRevealed,
      bellaUnlocked,
      mysteryWildcards: MYSTERY_WILDCARD_BIOS,
      assetBase: import.meta.env.BASE_URL || '/',
    })
  }, [
    achievementSummary,
    dayCount,
    season,
    week,
    phase,
    introHubPlayer,
    seasonArchives,
    twinShockRevealed,
    bellaUnlocked,
  ])

  useEffect(() => {
    if (!autoStartGame) return
    navigate('/', { replace: true })
  }, [autoStartGame, navigate])

  useEffect(() => {
    if (!splashDone) return undefined
    const container = document.getElementById('intro-hub')
    if (!container) return undefined

    let boundNewsButton: HTMLButtonElement | null = null
    const handleNewsClick = () => setNewsOpen(true)

    const repurposeAchievementChip = (): boolean => {
      const existingNews = container.querySelector<HTMLButtonElement>('[data-hub-id="news"]')
      if (existingNews) {
        existingNews.addEventListener('click', handleNewsClick)
        boundNewsButton = existingNews
        return true
      }

      const achievementsButton = container.querySelector<HTMLButtonElement>(
        '[data-hub-id="achievements"]'
      )
      if (!achievementsButton) return false

      const newsButton = achievementsButton.cloneNode(true) as HTMLButtonElement
      newsButton.dataset.hubId = 'news'
      newsButton.setAttribute('aria-label', 'News')
      newsButton.setAttribute('title', 'News')
      const icon = newsButton.querySelector<HTMLElement>('.hub-chip__icon')
      icon?.classList.remove('hub-chip__icon--achievements')
      icon?.classList.add('hub-chip__icon--news')
      newsButton.addEventListener('click', handleNewsClick)
      achievementsButton.replaceWith(newsButton)
      boundNewsButton = newsButton
      return true
    }

    if (repurposeAchievementChip()) {
      return () => boundNewsButton?.removeEventListener('click', handleNewsClick)
    }

    const observer = new MutationObserver(() => {
      if (repurposeAchievementChip()) observer.disconnect()
    })
    observer.observe(container, { childList: true, subtree: true })

    return () => {
      observer.disconnect()
      boundNewsButton?.removeEventListener('click', handleNewsClick)
    }
  }, [splashDone])

  useEffect(() => {
    if (!splashDone) return undefined
    const container = document.getElementById('intro-hub')
    if (!container) return undefined

    let replacement: HTMLButtonElement | null = null
    const replaceStoreUtility = (): boolean => {
      const current = container.querySelector<HTMLButtonElement>(
        '[data-hub-id="store"], [data-hub-id="leaderboard"]'
      )
      if (!current || current === replacement) return Boolean(replacement)

      const chip = current.cloneNode(true) as HTMLButtonElement
      chip.dataset.hubId = 'leaderboard'
      chip.setAttribute('aria-label', 'Hall of Fame')
      chip.setAttribute('title', 'Hall of Fame')
      const icon = chip.querySelector<HTMLElement>('.hub-chip__icon')
      if (icon) {
        icon.className = icon.className
          .split(/\s+/)
          .filter((className) => className && !className.startsWith('hub-chip__icon--'))
          .join(' ')
        icon.classList.add('hub-chip__icon--hall_of_fame')
        icon.style.backgroundImage = `url("${BASE}/assets/side_utilities_button/hall_of_fame_v2.svg")`
      }
      chip.addEventListener('click', () => navigate('/leaderboard'))
      current.replaceWith(chip)
      replacement = chip
      return true
    }

    if (replaceStoreUtility()) return undefined
    const observer = new MutationObserver(() => {
      if (replaceStoreUtility()) observer.disconnect()
    })
    observer.observe(container, { childList: true, subtree: true })
    return () => observer.disconnect()
  }, [navigate, splashDone])

  function hydrateSnapshot(snapshot: SavedSeasonSnapshot) {
    if (isSurvivorRunTerminal(snapshot.game)) {
      setSurvivorPrompt('ended')
      setPlaySelectionOpen(true)
      return
    }

    if (!isGuest && activeProfileId)
      trackProductEvent(
        'game_mode_selected',
        getAnalyticsGameMode(snapshot.game.mode, snapshot.game.expansionMode),
        activeProfileId
      )
    beginGameplayAudioExit()
    const resumedGame = gameWithInitialProfileAppearance(
      snapshot,
      !isGuest && snapshot.profileId === activeProfileId ? currentProfile : null
    )
    withRunAutosaveSuspended(() => {
      dispatch(hydrateGame(resumedGame))
      dispatch(hydrateFinale(snapshot.finale))
      dispatch(hydrateSocial(snapshot.social))
      if (snapshot.publicOpinion) dispatch(hydratePublicOpinion(snapshot.publicOpinion))
      if (snapshot.challenge) dispatch(hydrateChallenge(snapshot.challenge))
    })
    if (resumedGame !== snapshot.game) persistCurrentRunSnapshot()
    navigate(gameRoute)
  }

  async function startSeasonRun(mode: SeasonRuleset | 'live', standard = false) {
    const live = mode === 'live'
    if (live && !isLocalLiveSeasonRuntime) return
    const ruleset = live ? 'classic' : mode
    SoundManager.unlockFromGesture()

    if (localLiveGuestActive) {
      beginGameplayAudioExit()
      navigate(gameRoute)
      return
    }

    if (ruleset === 'cupidArrow' && !cupidArrowAvailable) {
      openStoreFromPlayMenu()
      return
    }
    if (ruleset === 'voxPopuli' && !voxPopuliAvailable) {
      openStoreFromPlayMenu()
      return
    }
    if (activeSeasonSnapshot) {
      hydrateSnapshot(activeSeasonSnapshot)
      return
    }

    if (welcomeChecking.current) return
    const archives =
      !isGuest && activeProfileId
        ? (loadSeasonArchives(archiveKeyForProfile(activeProfileId)) ?? [])
        : seasonArchives
    let welcomeAccountId: string | undefined
    let welcomeSeasonId: string | undefined
    if (
      !live &&
      !standard &&
      !ownsRealityMode &&
      isPlayerSignInConfigured() &&
      !isPlayerSignInPreview() &&
      canUseAdultServices()
    ) {
      setWelcomeRuleset(ruleset)
      welcomeChecking.current = true
      try {
        const account = await getCurrentPlayerAccount()
        if (!account) {
          setWelcomeDialog(ruleset === 'classic' && archives.length === 0 ? 'offer' : 'confirm')
          return
        }
        if (ruleset === 'classic' && archives.length === 0) {
          if (isGuest || !activeProfileId) {
            navigate('/profile/account', { state: { classicWelcome: true } })
            return
          }
          welcomeAccountId = account.id
          welcomeSeasonId = await prepareClassicWelcomeSeason(account.id)
        }
      } catch {
        setWelcomeDialog('failed')
        return
      } finally {
        welcomeChecking.current = false
      }
    }

    beginGameplayAudioExit()
    // resetGame creates the new run ID. Keep reset + ruleset selection inside a
    // single autosave-suspended operation so an expansion never briefly saves a
    // second Classic slot before expansionMode is applied. The transient launch
    // intent also lets reset-time schedulers distinguish Classic from Vox/Cupid.
    withRunAutosaveSuspended(() =>
      withSeasonLaunchIntent(
        ruleset,
        () => {
          if (!isGuest && !activeProfileId) dispatch(enterGuestMode())
          const savedArchives = !isGuest && activeProfileId ? archives : undefined
          if (live) {
            withLiveSeasonLaunch(() => {
              dispatch(resetGame(savedArchives))
              dispatch(configureLiveSeason({ houseStories: true, houseStoryVersion: 2 }))
            })
            return
          }
          dispatch(resetGame(savedArchives))

          const expansion = rulesetExpansion(ruleset)
          dispatch(setSeasonExpansion(expansion))
          if (expansion === 'cupidArrow') {
            dispatch(setVoxPopuliSchedule(null))
            dispatch(activateCupidArrowNow())
          } else if (expansion === 'voxPopuli') {
            dispatch(setCupidArrowSchedule(null))
            dispatch(activateVoxPopuliNow())
          }
        },
        welcomeSeasonId
      )
    )
    if (welcomeAccountId && welcomeSeasonId) {
      persistCurrentRunSnapshot()
      if (await flushSavePersistence()) recordClassicWelcomeSeasonStarted(welcomeAccountId)
    }

    setWelcomeDialog(undefined)
    setPlaySelectionOpen(false)
    setPreloading(true)
  }

  function signInForSeason() {
    navigate('/profile/account', {
      state: { classicWelcome: welcomeRuleset === 'classic', entryFrom: '/?menu=play' },
    })
  }

  function openExpansion(expansion: ExpansionSelection, unlocked: boolean) {
    SoundManager.unlockFromGesture()
    if (!unlocked) {
      openStoreFromPlayMenu()
      return
    }
    startSeasonRun(expansion)
  }

  function startSurpriseSeason() {
    const ruleset = pickSurpriseRuleset(eligibleSeasonRulesets)
    if (!ruleset) return
    startSeasonRun(ruleset)
  }

  function openStoreFromPlayMenu() {
    navigate('/store', { state: { returnTo: '/?menu=play' } })
  }

  function resumeActiveSeason() {
    SoundManager.unlockFromGesture()
    if (!activeSeasonSnapshot) return
    hydrateSnapshot(activeSeasonSnapshot)
  }

  function startSurvivorRun() {
    beginGameplayAudioExit()
    const analyticsProfileId = !isGuest ? (activeProfileId ?? undefined) : undefined
    const selectedGameMode = getAnalyticsGameModeForRuleset('survival')
    if (analyticsProfileId)
      trackProductEvent('game_mode_selected', selectedGameMode, analyticsProfileId)
    if (!isGuest && activeProfileId) {
      clearSavedRun(activeProfileId, 'survival')
    }
    setSurvivorPrompt(null)
    setPlaySelectionOpen(false)
    dispatch(hydrateGame(createSurvivorRun()))
    if (analyticsProfileId)
      trackProductEvent(
        'season_started',
        { ...selectedGameMode, week: 0, day: 0, phase: 'survival' },
        analyticsProfileId
      )
    setPreloading(true)
  }

  function requestSurvivorRunStart() {
    if (!survivorRulesDismissed) {
      setSurvivorRulesOpen(true)
      return
    }
    startSurvivorRun()
  }

  function handleSurvivorRulesContinue(dontShowAgain: boolean) {
    if (dontShowAgain) {
      markSurvivorRulesSeen(activeProfileId)
    }
    setSurvivorRulesOpen(false)
    startSurvivorRun()
  }

  function resumeSurvivorRun() {
    if (!survivorSnapshot) {
      setSurvivorPrompt('ended')
      return
    }
    if (!isGuest && activeProfileId)
      trackProductEvent(
        'game_mode_selected',
        getAnalyticsGameMode(survivorSnapshot.game.mode, survivorSnapshot.game.expansionMode),
        activeProfileId
      )
    setSurvivorPrompt(null)
    hydrateSnapshot(survivorSnapshot)
  }

  function openSurvivorMode() {
    SoundManager.unlockFromGesture()
    if (survivorSnapshot) {
      setSurvivorPrompt('resume-or-new')
      return
    }
    if (hasEndedSurvivorRecord) {
      setSurvivorPrompt('ended')
      return
    }
    requestSurvivorRunStart()
  }

  function continueLastRun() {
    SoundManager.unlockFromGesture()
    if (lastSnapshot?.profileId === activeProfileId) {
      try {
        hydrateSnapshot(lastSnapshot)
        return
      } catch {
        setPlaySelectionOpen(true)
      }
    }
  }

  function openPlayProfileEntry() {
    if (awaitingRestoredProfiles) {
      navigate('/profile/account', { state: { entryFrom: '/' } })
    } else {
      navigate('/profile-picker', { state: { from: '/' } })
    }
  }

  const playProfileButton: HubMenuButton = {
    key: 'choose-profile',
    label: awaitingRestoredProfiles ? 'Account' : 'Choose Profile',
    icon: <HomeHubButtonIcon name="profile" />,
    variant: 'secondary_wide',
    onClick: openPlayProfileEntry,
  }
  const playBackButton: HubMenuButton = {
    key: 'back',
    label: 'Back',
    icon: <HomeHubButtonIcon name="back" />,
    variant: 'secondary_medium',
    onClick: () => setPlaySelectionOpen(false),
  }
  const playSelectionButtons = hasProfiles && !currentProfile ? [playProfileButton] : []
  if (localLiveGuestActive) {
    playSelectionButtons.push({
      key: 'continue-live-local',
      label: 'Continue Last',
      icon: <HomeHubButtonIcon name="play" />,
      variant: 'primary_large',
      onClick: () => {
        SoundManager.unlockFromGesture()
        beginGameplayAudioExit()
        navigate(gameRoute)
      },
    })
  } else if (lastSnapshot) {
    playSelectionButtons.push({
      key: 'continue-last',
      label: 'Continue Last',
      icon: <HomeHubButtonIcon name="play" />,
      variant: 'primary_large',
      onClick: continueLastRun,
    })
  }

  if (activeSeason) {
    const activeRunId = activeSeasonSnapshot?.game.runId ?? activeSeasonSnapshot?.game.gameId
    const lastRunId = lastSnapshot?.game.runId ?? lastSnapshot?.game.gameId
    if (!lastSnapshot || activeRunId !== lastRunId) {
      playSelectionButtons.push({
        key: 'active-season',
        label: rulesetLabel(activeSeason.ruleset),
        icon: <HomeHubButtonIcon name="campaign" />,
        variant: 'secondary_wide',
        onClick: resumeActiveSeason,
      })
    }
  } else if (!localLiveGuestActive) {
    if (isLocalLiveSeasonRuntime) {
      playSelectionButtons.push({
        key: 'live',
        label: 'LIVE',
        icon: <HomeHubButtonIcon name="campaign" />,
        variant: 'secondary_wide',
        onClick: () => startSeasonRun('live'),
      })
    }
    playSelectionButtons.push(
      {
        key: 'classic',
        label: 'Classic',
        icon: <HomeHubButtonIcon name="campaign" />,
        variant: 'secondary_wide',
        onClick: () => startSeasonRun('classic'),
      },
      {
        key: 'vox-populi',
        label: 'Vox Populi',
        icon: <StoreProductIcon name="voxPopuli" className="home-hub__expansion-icon" />,
        badge: voxPopuliAvailable ? undefined : <StoreProductIcon name="vip" />,
        variant: 'secondary_wide',
        className: 'home-hub__mode-button home-hub__mode-button--vox',
        onClick: () => openExpansion('voxPopuli', voxPopuliAvailable),
      },
      {
        key: 'cupid-arrow',
        label: "Cupid's Arrow",
        icon: <StoreProductIcon name="cupidArrow" className="home-hub__expansion-icon" />,
        badge: cupidArrowAvailable ? undefined : <StoreProductIcon name="vip" />,
        variant: 'secondary_wide',
        className: 'home-hub__mode-button home-hub__mode-button--cupid',
        onClick: () => openExpansion('cupidArrow', cupidArrowAvailable),
      }
    )

    if (canOfferSurpriseMe(eligibleSeasonRulesets)) {
      playSelectionButtons.push({
        key: 'surprise-me',
        label: 'Surprise Me',
        icon: <HomeHubButtonIcon name="campaign" />,
        variant: 'secondary_wide',
        className: 'home-hub__mode-button',
        onClick: startSurpriseSeason,
      })
    }
  }

  if (realityPreview && (realityPreview.canClaim || realityPreview.expiresAt !== null)) {
    playSelectionButtons.push({
      key: 'reality-preview',
      label: t('realityPreview.button'),
      icon: <HomeHubButtonIcon name="market" />,
      variant: 'secondary_wide',
      onClick: realityPreview.open,
    })
  }
  playSelectionButtons.push(
    {
      key: 'survival',
      label: 'Surveyeval',
      icon: <HomeHubButtonIcon name="survival" />,
      badge: ownsSurvivalMode ? undefined : <StoreProductIcon name="vip" />,
      variant: 'secondary_wide',
      className: 'home-hub__mode-button home-hub__mode-button--surveyeval',
      onClick: () => {
        SoundManager.unlockFromGesture()
        if (!ownsSurvivalMode) {
          openStoreFromPlayMenu()
          return
        }
        openSurvivorMode()
      },
    },
    playBackButton
  )

  const handlePlay = () => {
    SoundManager.unlockFromGesture()
    if (needsProfileEntry) openPlayProfileEntry()
    else setPlaySelectionOpen(true)
  }

  const handleHubAssetStateChange = useCallback((nextState: HubAssetState) => {
    setHubAssetState((current) => {
      if (
        current.ready === nextState.ready &&
        current.progress === nextState.progress &&
        current.status === nextState.status
      ) {
        return current
      }
      return nextState
    })
  }, [])

  const handleSplashFinish = useCallback(() => {
    setWeatherPermissionOpen(shouldShowWeatherPermissionRationale())
    setSplashExitRequested(true)
  }, [])

  useEffect(() => {
    if (!hubAssetState.ready) return
    // Make a best-effort start as soon as Intro Hub loading reaches 100%.
    // Native builds and permissive browser sessions start immediately; if a
    // browser rejects autoplay, SoundManager retains its first-gesture retry.
    SoundManager.unlockOnUserGesture()
  }, [hubAssetState.ready])

  useEffect(() => {
    if (!splashDone) return
    markHomeHubSplashSeenForGame(gameId)
  }, [gameId, splashDone])

  return (
    <>
      {!splashDone &&
        (isInitialAppSplash ? (
          <KolequantSplash
            duration={5000}
            ready={hubAssetState.ready}
            progress={hubAssetState.progress}
            status={hubAssetState.status}
            introHub={{
              frame: hubFrame,
              url:
                backgroundLayers.currentVisible && !backgroundLayers.previousUrl
                  ? backgroundLayers.currentUrl
                  : null,
            }}
            onFinish={handleSplashFinish}
          />
        ) : (
          <RouteLoadingScreen />
        ))}

      {preloading && <AssetPreloaderOverlay destination={gameRoute} />}

      <ConfirmExitModal
        open={splashDone && weatherPermissionOpen}
        title="Local weather"
        description="Match the Home Hub background to your local weather. Your location is sent to Open-Meteo only to look up weather for the background."
        confirmLabel={weatherPermissionBusy ? 'Checking location…' : 'Enable local weather'}
        cancelLabel="Not now"
        busy={weatherPermissionBusy}
        onConfirm={() => void handleRequestWeatherPermission()}
        onCancel={handleDeferWeatherPermission}
      />

      <ConfirmExitModal
        open={welcomeDialog !== undefined}
        title={t(
          welcomeDialog === 'confirm' ? 'classicWelcome.confirmTitle' : 'classicWelcome.title'
        )}
        description={t(
          welcomeDialog === 'confirm'
            ? 'classicWelcome.confirm'
            : welcomeDialog === 'failed'
              ? 'classicWelcome.failed'
              : 'classicWelcome.offer'
        )}
        confirmLabel={t(
          welcomeDialog === 'confirm'
            ? 'classicWelcome.standard'
            : welcomeDialog === 'failed'
              ? 'classicWelcome.retry'
              : 'realityPreview.signIn'
        )}
        secondaryLabel={t(
          welcomeDialog === 'confirm' ? 'realityPreview.signIn' : 'classicWelcome.standard'
        )}
        cancelLabel={t('classicWelcome.cancel')}
        onConfirm={() => {
          if (welcomeDialog === 'confirm') void startSeasonRun(welcomeRuleset, true)
          else if (welcomeDialog === 'failed') void startSeasonRun(welcomeRuleset)
          else signInForSeason()
        }}
        onSecondary={() => {
          if (welcomeDialog === 'confirm') signInForSeason()
          else if (welcomeDialog === 'offer') setWelcomeDialog('confirm')
          else void startSeasonRun(welcomeRuleset, true)
        }}
        onCancel={() => setWelcomeDialog(undefined)}
      />

      {housematesBioOpen && (
        <HousematesBioCinematic onComplete={() => setHousematesBioOpen(false)} />
      )}

      {newsOpen && (
        <div className="homehub-news">
          <ConfirmExitModal
            open
            title="News"
            description="No new updates right now. New features, modes, and major game changes will appear here."
            confirmLabel="Close"
            showCancel={false}
            onConfirm={() => setNewsOpen(false)}
            onCancel={() => setNewsOpen(false)}
          />
        </div>
      )}

      <ConfirmExitModal
        open={survivorPrompt === 'resume-or-new'}
        title="Surveyeval Mode"
        description="Resume your saved run or start over?"
        confirmLabel="Resume"
        secondaryLabel="Start New"
        cancelLabel="Cancel"
        onConfirm={resumeSurvivorRun}
        onSecondary={() => setSurvivorPrompt('confirm-new')}
        onCancel={() => setSurvivorPrompt(null)}
      />

      <ConfirmExitModal
        open={survivorPrompt === 'ended'}
        title="Surveyeval Mode"
        description="Your previous Surveyeval run has ended."
        confirmLabel="Start New"
        cancelLabel="Cancel"
        onConfirm={requestSurvivorRunStart}
        onCancel={() => {
          setSurvivorPrompt(null)
          setPlaySelectionOpen(false)
        }}
      />

      <ConfirmExitModal
        open={survivorPrompt === 'confirm-new'}
        title="Start new Surveyeval run?"
        description="This will replace your saved Surveyeval run only. Your active season will not be affected."
        confirmLabel="Start New"
        cancelLabel="Cancel"
        onConfirm={requestSurvivorRunStart}
        onCancel={() => setSurvivorPrompt('resume-or-new')}
      />

      {survivorRulesOpen && (
        <SurvivorRulesModal
          open={survivorRulesOpen}
          onContinue={handleSurvivorRulesContinue}
          onCancel={() => setSurvivorRulesOpen(false)}
        />
      )}

      <div className="homehub-shell">
        <div
          ref={hubFrame}
          className={`homehub-frame${tabletLayout ? ' homehub-frame--tablet' : ''}`}
        >
          {backgroundLayers.previousUrl && (
            <div
              className={`homehub-intro-bg homehub-intro-bg--previous${isTabletHomeHubArtwork(backgroundLayers.previousUrl) ? ' homehub-intro-bg--landscape' : ''}${backgroundLayers.currentVisible ? ' homehub-intro-bg--fading' : ''}`}
              style={{ backgroundImage: `url("${backgroundLayers.previousUrl}")` }}
              aria-hidden="true"
            >
              <img className="homehub-intro-bg__art" src={backgroundLayers.previousUrl} alt="" />
            </div>
          )}
          {backgroundLayers.currentUrl && (
            <div
              className={`homehub-intro-bg homehub-intro-bg--active${isTabletHomeHubArtwork(backgroundLayers.currentUrl) ? ' homehub-intro-bg--landscape' : ''}${backgroundLayers.currentVisible ? ' homehub-intro-bg--visible' : ''}`}
              style={{ backgroundImage: `url("${backgroundLayers.currentUrl}")` }}
              aria-hidden="true"
            >
              <img className="homehub-intro-bg__art" src={backgroundLayers.currentUrl} alt="" />
            </div>
          )}

          {remoteOverlayOpacity != null && remoteOverlayOpacity > 0 && (
            <div
              className="homehub-remote-overlay"
              style={{ opacity: remoteOverlayOpacity }}
              aria-hidden="true"
            />
          )}

          <HomeHubAssetLayer
            splashDone={splashDone}
            menuVisible={menuVisible}
            backgroundReady={backgroundLayers.ready}
            holidayTheme={playButtonHolidayTheme}
            submenu={
              requestedMenu === 'how-to-play'
                ? {
                    label: 'How to play menu',
                    buttons: [
                      {
                        key: 'tutorial',
                        label: 'Day 1 tutorial',
                        icon: <HomeHubButtonIcon name="play" />,
                        variant: 'primary_large',
                        onClick: () => navigate(PRACTICE_DAY_PATH),
                      },
                      {
                        key: 'rules',
                        label: 'Read the rules',
                        icon: <HomeHubButtonIcon name="rules" />,
                        variant: 'secondary_wide',
                        onClick: () => navigate('/rules'),
                      },
                      {
                        key: 'back',
                        label: 'Back',
                        icon: <HomeHubButtonIcon name="back" />,
                        variant: 'secondary_medium',
                        onClick: () => navigate('/', { replace: true }),
                      },
                    ],
                  }
                : playSelectionOpen
                  ? {
                      label: 'Play menu',
                      buttons: needsProfileEntry
                        ? [playProfileButton, playBackButton]
                        : playSelectionButtons,
                    }
                  : undefined
            }
            onPlay={handlePlay}
            onOpenHousemates={() => {
              SoundManager.unlockFromGesture()
              setHousematesBioOpen(true)
            }}
            onNavigate={navigate}
            onAssetStateChange={handleHubAssetStateChange}
          />

          <div id="intro-hub" role="group" aria-label="Home utilities" hidden={!menuVisible} />
          {/* The legacy Players sheet clones these controls into its DOM. */}
          <div id="intro-hub-players-controls" hidden>
            <GameBackButton label="Back to Intro Hub" data-players-back="home" />
            <GameBackButton label="Back to Players" data-players-back="list" showLabel />
          </div>
        </div>
      </div>
    </>
  )
}

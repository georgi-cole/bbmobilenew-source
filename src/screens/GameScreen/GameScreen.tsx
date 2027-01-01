import { playDecisionHaptic } from '../../platform/interactionFeedback'
import { runtimeCompetitionProfile } from '../../ai/competition/seasonAiDifficulty'
import { SeasonAiContext } from '../../ai/competition/SeasonAiContext'
import { LEGACY_QUICK_TAP_AI_TUNING } from '../../ai/competition/quickTapAiTuning'
import { useVipPresentation } from '../../cinematic/ceremonies/presentation'
import {
  Suspense,
  useEffect,
  useMemo,
  useState,
  useCallback,
  useContext,
  useRef,
  useSyncExternalStore,
} from 'react'
import { getVoxCompetitionTitle } from '../../features/twists/voxPopuli'
import { startNewVoxPopuliSeason } from '../../modes/seasonContinuation'
import { withSeasonLaunchIntent } from '../../modes/seasonLaunchIntent'
import { lazyWithChunkRecovery } from '../../utils/lazyWithChunkRecovery'
import { getTribunalMembers } from '../../rules/tribunalPolicy'
import { LayoutGroup, AnimatePresence } from 'framer-motion'
import { useStore } from 'react-redux'
import { isPracticeDayRuntime } from '../../onboarding/practiceDayRuntime'
import { useAppDispatch, useAppSelector } from '../../store/hooks'
import { RealityModePreviewContext } from '../../vip/realityModePreviewContext'
import { gameScreenGameEquality } from './gameScreenGameEquality'
import FirstHouseWelcome from './FirstHouseWelcome'
import MissingOpeningRecovery from './MissingOpeningRecovery'
import { hasHouseWelcomeSafety } from '../../features/houseWelcome'
import { getPresentedRosterPlayers } from '../../features/reserveEntrants/wildcardReplacement'
import {
  addTvEvent,
  advance,
  chooseTribunalInvitation,
  completeTribunalArrival,
  finalizeFinal4Eviction,
  finalizeFinal3Eviction,
  selectAlivePlayers,
  selectF3Part1PredictedWinnerId,
  selectF3Part3PredictedWinnerId,
  selectF3Part2PredictedWinnerId,
  submitPovDecision,
  submitCoupReplacement,
  submitVipSecondUseDecision,
  submitDemocraciaVote,
  submitCoLohNomination,
  submitHumanVote,
  resolvePendingVoxAudienceVote,
  resetGame,
  revealVoxTemporaryAudienceVote,
  submitVoxFinalThreeAppeal,
  startVoxFinalVote,
} from '../../store/gameSlice'
import { setPendingMusicVariant, setPendingPhase } from '../../store/challengeSlice'
import { selectLastSocialReport } from '../../social/socialSlice'
import { useLocation, useNavigate, useSearchParams } from 'react-router'
import { selectActiveProfileId, selectIsGuest } from '../../store/profilesSlice'
import {
  clearSavedRun,
  getSavedRunSlot,
  clearSeasonSnapshot,
  savedStateKeyForProfile,
  flushSavePersistence,
} from '../../store/saveStatePersistence'
import { withRunAutosaveSuspended } from '../../store/runAutosaveGate'
import { selectSocialSummaryOpen } from '../../store/uiSlice'
import TvZone from '../../components/ui/TvZone'
import TVLog from '../../components/TVLog/TVLog'
import HouseguestGrid from '../../components/HouseguestGrid/HouseguestGrid'
import HouseguestInfoDialog from '../../components/HouseguestGrid/HouseguestInfoDialog'
import TvDecisionModal from '../../components/TvDecisionModal/TvDecisionModal'
import TvMultiSelectModal from '../../components/TvDecisionModal/TvMultiSelectModal'
import TvBinaryDecisionModal from '../../components/TvBinaryDecisionModal/TvBinaryDecisionModal'
import QuickTapRace from '../../components/QuickTapRace/QuickTapRace'
import PressurePlank from '../../components/PressurePlank/PressurePlank'
import { resolveAiOnlyChallenge } from '../../store/resolveAiOnlyChallenge'
import BullseyeBlitz from '../../components/BullseyeBlitz/BullseyeBlitz'
import TravelingDots from '../../components/TravelingDots/TravelingDots'
import MinigameHost from '../../components/MinigameHost/MinigameHost'
import type { HostPhase, MinigameParticipant } from '../../components/MinigameHost/MinigameHost'
import type { MusicMinigameVariant } from '../../services/sound/musicConfig'
import {
  PRESENTATION_PRIORITY,
  usePresentationOwner,
} from '../../services/presentation/presentationOwnership'
import FloatingActionBar from '../../components/FloatingActionBar/FloatingActionBar'
import { useHouseStoryLog } from '../../components/TVLog/useHouseStoryLog'
import { getSpotlightLeader, shouldRenderGameControlDock } from './gameScreenUiGuards'
import WeekendPartyAtmosphere from '../../components/WeekendPartyAtmosphere/WeekendPartyAtmosphere'
import { resolveWeekendVisualTheme } from '../../utils/weekendVisualTheme'
import FinaleQualifierTransition from '../../components/FinalThreeCompetitionBroadcast/FinaleQualifierTransition'
import SpotlightEvictionOverlay from '../../cinematic/ceremonies/exit.jsx'
import SurveyevalTileEvictionEffect from '../../components/Eviction/SurveyevalTileEvictionEffect'
import DayStartShockPopup from '../../cinematic/ceremonies/day-shock.jsx'
import CeremonyOverlay from '../../cinematic/ceremonies/ceremony.jsx'
import { shouldPlayCinematic } from '../../cinematic/ceremonies/runtime.mjs'
import { usePresentationReducedMotion } from '../../services/presentation/usePresentationReducedMotion'
import WinnerTileLiftAnimation from '../../cinematic/ceremonies/winner.jsx'
import ChatOverlay from '../../components/ChatOverlay/ChatOverlay'
import Final4PublicVotePanel from './Final4PublicVotePanel'
import PlayerAvatar from '../../components/PlayerAvatar/PlayerAvatar'
import SocialPanel from '../../components/SocialPanel/SocialPanel'
import SocialPanelV2 from '../../components/SocialPanelV2/SocialPanelV2'
import IncomingInteractionsInbox from '../../components/IncomingInteractionsInbox/IncomingInteractionsInbox'
import SurvivorAchievementCelebration from '../../components/SurvivorAchievementCelebration'
import { FEATURE_SOCIAL_V2, FEATURE_SPECTATOR_REACT } from '../../config/featureFlags'
import {
  isTribunalHighlightsEligible,
  tribunalRequiresLiveShow,
  tribunalHighlightsEnabled,
} from '../../features/tribunal/tribunalHighlights'
import SocialSummaryPopup from '../../components/SocialSummary/SocialSummaryPopup'
import SpectatorView from '../../components/ui/SpectatorView'
import Capitalization from '../../components/Capitalization/Capitalization'
import ConfirmExitModal from '../../components/ConfirmExitModal/ConfirmExitModal'
import Final3Ceremony from '../../components/Final3Ceremony/Final3Ceremony'
import TribunalCinematicLoading from '../../components/TribunalDecisionCinematic/TribunalCinematicLoading'
import PublicFavoriteLoading from '../../components/PublicFavoriteOverlay/PublicFavoriteLoading'
import FinalThreeBlockReveal from '../../components/FinalPowerBattle/FinalThreeBlockReveal'
import FinalPowerBattleIntro from '../../components/FinalPowerBattle/FinalPowerBattleIntro'
import FinalThreeCompetitionBroadcast from '../../components/FinalThreeCompetitionBroadcast/FinalThreeCompetitionBroadcast'
import VoxFinalThreeAppeal from '../../components/VoxFinalThreeAppeal/VoxFinalThreeAppeal'
import VoxFinalThreeCeremony from '../../components/VoxFinalThreeCeremony/VoxFinalThreeCeremony'
import { useVoxFinalThreeCeremony } from '../../components/VoxFinalThreeCeremony/useVoxFinalThreeCeremony'
import { getProfilePhotoAvatarId, resolveAvatar } from '../../utils/avatar'
import { statusBadgeImageSrc } from '../../utils/statusBadges'
import type { Player } from '../../types'
import { isSurvivorRunTerminal } from '../../modes/survivorRun'
import { getImmediateAutoNomineeId } from './autoNomineeBadge'
const PublicFavoriteOverlay = lazyWithChunkRecovery(
  () => import('../../components/PublicFavoriteOverlay/PublicFavoriteOverlay')
)

import JuryPhaseRevealOverlay from '../../components/JuryPhaseRevealOverlay/JuryPhaseRevealOverlay'
import TwinShockRevealOverlay from '../../components/TwinShockRevealOverlay/TwinShockRevealOverlay'
import TwinShockIntroCinematic from '../../components/TwinShockIntroCinematic/TwinShockIntroCinematic'
import type { PlayerPublicProfile } from '../../publicOpinion/types'
import { selectSettings } from '../../store/settingsSlice'
import { selectHasPublicModeAccess, selectIsVipActive } from '../../store/vipSlice'
import type { RootState } from '../../store/store'

import { selectAdsState, clearLastCompLastPlace } from '../../store/adsSlice'
import AdPrompt from '../../components/AdPrompt/AdPrompt'
import { requestRewardedPrompt } from './rewardedPromptRequest'
import type { Announcement } from '../../components/ui/TvAnnouncementOverlay/TvAnnouncementOverlay'
import {
  getBlockedSocialModuleAnnouncementMessage,
  type SocialModuleAvailability,
} from '../../social/socialModuleAvailability'
import { isPublicModeEnabled, isSocialModeEnabled } from '../../modes/gameModes'
import {
  showRewarded,
  canShowAd,
  SOCIAL_ENERGY_RECHARGE_REWARD,
} from '../../services/ads/adsService'
import {
  getAdAvailabilityMessage,
  subscribeAdAvailability,
} from '../../services/ads/adAvailability'
import { useAutomaticAdBreak } from './useAutomaticAdBreak'
import {
  AUDIENCE_INSIGHT_PROMPT_DESCRIPTION,
  DISLIKED_MAX_APPROVAL,
  buildAudienceInsight,
  shouldShowAudienceInsightPrompt,
} from './audienceInsight'
import { usePersistedPromptDate } from './gameScreenPersistence'
import { requestFavoriteAudienceSurge } from './favoriteAudienceSurgeRequest'
import { useResponsiveGameLayout } from './useResponsiveGameLayout'
import { useGameCinematicFrame } from './useGameCinematicFrame'
import GameScreenSpotlight from './GameScreenSpotlight'
import { getCeremonyTileElement, getCeremonyTileRect } from './ceremonyTileMeasurement'
import { useRefinedGameChrome } from '../../hooks/useRefinedGameChrome'
import { useGameScreenImagePreloads } from './useGameScreenImagePreloads'
import {
  hasSeenVoxNominationRevealIntro,
  loadVoxNominationReveal,
  markVoxNominationRevealIntroSeen,
  saveVoxNominationReveal,
} from '../../features/voxNominationRevealStorage'

import {
  getConfessionalDecisionKey,
  selectActiveConfessionalDecision,
} from '../../store/confessionalDecisionSelectors'
import { shouldAutomaticallyAdvanceAfterConfessionalVote } from './confessionalReturnResume'
import { useCompetitionFlow } from './flows/useCompetitionFlow'
import { coordinateGameFlows } from './flows/gameFlowCoordinator'
import { selectCompetitionStarting } from '../../broadcasting/fauxTvPresentation'
import { useEndgameFlow } from './flows/useEndgameFlow'
import { useEvictionFlow } from './flows/useEvictionFlow'
import { useLohFlow } from './flows/useLohFlow'
import { useSafetyFlow } from './flows/useSafetyFlow'
import { useReplacementSequence } from './flows/useReplacementSequence'
import ReplacementDecisionSequence from '../../cinematic/ceremonies/ReplacementDecisionSequence'
import { useTwistFlow } from './flows/useTwistFlow'
import {
  expandCupidIds,
  getCupidPartnerId,
  isCupidArrowActive,
} from '../../features/twists/cupidArrow'
export {
  POST_EVICTION_VOTE_BREAKDOWN_PROMPT_DELAY_MS,
  POST_VOTE_ANNOUNCEMENT_MS,
} from './flows/useEvictionFlow'
import './GameScreen.css'

const TribunalHighlights = lazyWithChunkRecovery(
  () => import('../../components/TribunalHighlights/TribunalHighlights')
)
const TribunalDecisionCinematic = lazyWithChunkRecovery(
  () => import('../../components/TribunalDecisionCinematic/TribunalDecisionCinematic')
)

const LOH_BADGE_SRC = statusBadgeImageSrc('loh')
const NOMINATION_BADGE_SRC = statusBadgeImageSrc('nominated')
const EMPTY_PUBLIC_PROFILES: Record<string, PlayerPublicProfile> = {}
const CONFESSIONAL_TV_PROMPT_MESSAGE =
  'The Big Eye requires your decision. Head to the Confessional to complete your action before the game can continue.'
const SOCIAL_MODULE_UNAVAILABLE_ANNOUNCEMENT_MS = 3000

// Exported only as a pure regression-test seam; it does not participate in Fast Refresh state.
// eslint-disable-next-line react-refresh/only-export-components
export function buildTieBreakPitch(relationship: number, playerId: string, week: number): string {
  const alternate =
    Math.abs(`${playerId}:${week}`.split('').reduce((sum, char) => sum + char.charCodeAt(0), 0)) %
      2 ===
    0
  if (relationship >= 45)
    return alternate
      ? 'We have protected each other before. Keep me, and I will return it.'
      : 'Our relationship is real. Do not let one tied vote end it.'
  if (relationship >= 15)
    return alternate
      ? 'I can still be a number for you after tonight. Give me that chance.'
      : 'Keep me and you keep an option in the Hub? Not another enemy.'
  if (relationship <= -20)
    return alternate
      ? 'We are not close, but eliminating me only finishes someone else?s move.'
      : 'You do not have to trust me to see I am useful as a shield.'
  return alternate
    ? 'Give me one more day and judge me by what I do with it.'
    : 'This decision is yours. I am asking you not to make me the easy answer.'
}

/**
 * GameScreen — main gameplay view.
 *
 * Layout:
 *   ┌─────────────────────────┐
 *   │  TvZone (TV action area) │
 *   ├─────────────────────────┤
 *   │  HouseguestGrid          │
 *   │  (alive + evicted tiles) │
 *   └─────────────────────────┘
 *
 * Interactions:
 *   - Tap avatar → logs diary event for the human player
 *   - Evicted houseguests remain in grid with grayscale + red cross overlay
 *
 * To extend: add new sections between TvZone and the roster,
 * or add action buttons by dispatching events via useAppDispatch().
 */
export default function GameScreen() {
  const highlightsGameId = useAppSelector(({ game }) =>
    tribunalHighlightsEnabled() &&
    isTribunalHighlightsEligible(game) &&
    game.tribunalViewingMode !== 'full' &&
    !tribunalRequiresLiveShow(game)
      ? game.gameId
      : null
  )
  return highlightsGameId ? (
    <Suspense fallback={<TribunalCinematicLoading />}>
      <TribunalHighlights key={highlightsGameId} />
    </Suspense>
  ) : (
    <FullGameScreen />
  )
}

function FullGameScreen() {
  const storyEntries = useHouseStoryLog()
  const vipPresentationActive = useVipPresentation()
  const location = useLocation()
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const dispatch = useAppDispatch()
  const handleMinigameHostPhaseChange = useCallback(
    (hostPhase: HostPhase) => dispatch(setPendingPhase(hostPhase)),
    [dispatch]
  )
  const handleMinigameMusicVariantChange = useCallback(
    (variant: MusicMinigameVariant) => dispatch(setPendingMusicVariant(variant)),
    [dispatch]
  )
  const store = useStore<RootState>()
  const gameScreenRef = useRef<HTMLDivElement | null>(null)
  const handledConfessionalReturnKeyRef = useRef<string | null>(null)
  const refinedGameChrome = useRefinedGameChrome()
  const storeRef = useRef(store)
  const isMountedRef = useRef(true)
  useEffect(() => {
    storeRef.current = store
  }, [store])
  const alivePlayers = useAppSelector(selectAlivePlayers)
  const game = useAppSelector((s) => s.game, gameScreenGameEquality)
  const publicFavoriteSetup = game.seasonFinale?.phase === 'publicFavoriteSetup'
  useEffect(() => {
    if (!publicFavoriteSetup) return
    // Prepare only this late-season screen while the host is still speaking.
    // The lazy render retains chunk recovery if this speculative request fails.
    void PublicFavoriteOverlay.preload().catch(() => undefined)
  }, [publicFavoriteSetup])
  const presentedRosterPlayers = useMemo(() => getPresentedRosterPlayers(game), [game])
  const activeProfileId = useAppSelector(selectActiveProfileId)
  const [socialCueHost, setSocialCueHost] = useState<HTMLDivElement | null>(null)
  const presentationRunKey = `${activeProfileId ?? 'guest'}:${game.gameId || `${game.seed}:${game.season}`}`
  const isGuest = useAppSelector(selectIsGuest)
  const settings = useAppSelector(selectSettings)
  const hasPublicModeAccess = useAppSelector(selectHasPublicModeAccess)
  const vipActive = useAppSelector(selectIsVipActive)
  const reducedPresentationMotion = usePresentationReducedMotion()
  const compactVipBadges =
    !reducedPresentationMotion && shouldPlayCinematic({ game, settings }, vipActive)
  const replacementSequence = useReplacementSequence(game, compactVipBadges)
  // ── Confessional ceremony decision routing ─────────────────────────────────
  // When non-null, a required player ceremony decision is pending that must be
  // resolved inside the Confessional.  The in-game decision modals are hidden
  // and a main-TV guidance banner is shown instead.
  const selectedConfessionalDecision = useAppSelector(selectActiveConfessionalDecision)
  const activeConfessionalDecision = game.mode === 'survival' ? null : selectedConfessionalDecision
  useEffect(() => {
    if (handledConfessionalReturnKeyRef.current === location.key) return
    if (
      !shouldAutomaticallyAdvanceAfterConfessionalVote(
        location.state,
        game,
        activeConfessionalDecision !== null
      )
    ) {
      return
    }

    // Consume the one-shot navigation cue before advancing so revisiting this
    // history entry cannot replay the ballot or skip a later broadcast.
    handledConfessionalReturnKeyRef.current = location.key
    navigate(`${location.pathname}${location.search}${location.hash}`, {
      replace: true,
      state: null,
    })
    dispatch(advance())
  }, [activeConfessionalDecision, dispatch, game, location, navigate])
  const publicOpinionProfiles = useAppSelector(
    (s: RootState): Record<string, PlayerPublicProfile> =>
      s.publicOpinion?.profiles ?? EMPTY_PUBLIC_PROFILES
  )
  const lastSocialReport = useAppSelector(selectLastSocialReport)
  const socialSummaryOpen = useAppSelector(selectSocialSummaryOpen)
  const f3Part1PredictedWinnerId = useAppSelector(selectF3Part1PredictedWinnerId)
  const f3Part3PredictedWinnerId = useAppSelector(selectF3Part3PredictedWinnerId)
  const f3Part2PredictedWinnerId = useAppSelector(selectF3Part2PredictedWinnerId)
  const adsState = useAppSelector(selectAdsState)
  const [previewPlayer, setPreviewPlayer] = useState<Player | null>(null)
  const [rosterLogOpen, setRosterLogOpen] = useState(false)
  const [wideStatusHost, setWideStatusHost] = useState<HTMLDivElement | null>(null)

  // ── Ad prompt visibility state ─────────────────────────────────────────
  const [showEnergyRechargePrompt, setShowEnergyRechargePrompt] = useState(false)
  const [showAudienceInsightPrompt, setShowAudienceInsightPrompt] = useState(false)
  const [showVoxNominationRevealPrompt, setShowVoxNominationRevealPrompt] = useState(false)
  const [showVoxAudiencePreviewPrompt, setShowVoxAudiencePreviewPrompt] = useState(false)
  const [showVoxAudiencePreviewReveal, setShowVoxAudiencePreviewReveal] = useState(false)
  const [voxAudienceChipSpotlight, setVoxAudienceChipSpotlight] = useState(false)
  const audienceChipSeenWeeksRef = useRef(new Set<number>())
  // Tracks whether a rewarded ad request has been sent (prevents double-tap).
  const [adPending, setAdPending] = useState(false)
  const [competitionRetryMessage, setCompetitionRetryMessage] = useState<string | null>(null)
  const adAvailabilityMessage = useSyncExternalStore(
    subscribeAdAvailability,
    getAdAvailabilityMessage
  )
  const [audienceInsightAnnouncement, setAudienceInsightAnnouncement] =
    useState<Announcement | null>(null)
  const [socialModuleUnavailableAnnouncement, setSocialModuleUnavailableAnnouncement] =
    useState<Announcement | null>(null)
  useEffect(() => {
    if (
      !game.voxPopuli?.awaitingPublicVote ||
      game.voxPopuli.publicVoteContext === 'final3' ||
      showVoxAudiencePreviewPrompt ||
      adPending
    ) {
      return
    }
    const audienceCountTimer = window.setTimeout(() => {
      dispatch(resolvePendingVoxAudienceVote())
    }, 5_000)
    return () => window.clearTimeout(audienceCountTimer)
  }, [
    adPending,
    dispatch,
    game.voxPopuli?.awaitingPublicVote,
    game.voxPopuli?.publicVoteContext,
    game.week,
    showVoxAudiencePreviewPrompt,
  ])

  useEffect(() => {
    if (!game.voxPopuli?.awaitingPublicVote) return
    const handlePlay = (event: Event) => {
      if (
        event.defaultPrevented ||
        document.querySelector(
          '[aria-label="Final appeal to the audience"], [data-vox-final-three-presentation]'
        )
      ) {
        event.preventDefault()
        return
      }
      dispatch(resolvePendingVoxAudienceVote())
    }
    window.addEventListener('ui:playPressed', handlePlay)
    return () => window.removeEventListener('ui:playPressed', handlePlay)
  }, [dispatch, game.voxPopuli?.awaitingPublicVote])

  useEffect(() => {
    if (game.voxPopuli?.finaleStage !== 'ready') return
    const handlePlay = (event: Event) => {
      if (
        event.defaultPrevented ||
        document.querySelector(
          '[aria-label="Final appeal to the audience"], [data-vox-final-three-presentation]'
        )
      ) {
        event.preventDefault()
        return
      }
      dispatch(startVoxFinalVote())
    }
    window.addEventListener('ui:playPressed', handlePlay)
    return () => window.removeEventListener('ui:playPressed', handlePlay)
  }, [dispatch, game.voxPopuli?.finaleStage])
  const activeConfessionalDecisionKey = getConfessionalDecisionKey(activeConfessionalDecision, game)
  useGameScreenImagePreloads({
    activeConfessionalDecisionKey,
    activeConfessionalDecisionType: activeConfessionalDecision?.type,
    finaleWeekendActive: Boolean(
      game.weekendInterlude?.active && game.weekendInterlude.finaleWeekend
    ),
    phase: game.phase,
  })

  const [storedConfessionalPrompt, setStoredConfessionalPrompt] = useState<{
    decisionKey: string | null
    triggered: boolean
    visible: boolean
  }>(() => ({ decisionKey: activeConfessionalDecisionKey, triggered: false, visible: false }))
  const confessionalPrompt =
    storedConfessionalPrompt.decisionKey === activeConfessionalDecisionKey
      ? storedConfessionalPrompt
      : { decisionKey: activeConfessionalDecisionKey, triggered: false, visible: false }
  const dismissConfessionalTvPrompt = useCallback(() => {
    setStoredConfessionalPrompt((current) => ({
      decisionKey: activeConfessionalDecisionKey,
      triggered: current.decisionKey === activeConfessionalDecisionKey ? current.triggered : false,
      visible: false,
    }))
  }, [activeConfessionalDecisionKey])

  useEffect(() => {
    // React StrictMode runs an effect setup → cleanup → setup cycle in development.
    // Re-arm the mounted flag on every setup so delayed post-eviction prompts are
    // not permanently suppressed after StrictMode's simulated cleanup.
    isMountedRef.current = true
    return () => {
      isMountedRef.current = false
    }
  }, [])

  useEffect(() => {
    if (!activeConfessionalDecisionKey) return

    const handlePlayPressed = () => {
      setStoredConfessionalPrompt({
        decisionKey: activeConfessionalDecisionKey,
        triggered: true,
        visible: true,
      })
    }

    window.addEventListener('ui:playPressed', handlePlayPressed)
    return () => window.removeEventListener('ui:playPressed', handlePlayPressed)
  }, [activeConfessionalDecisionKey])

  const humanPlayer = game.players.find((p) => p.isUser)
  const [spectatingAfterElimination, setSpectatingAfterElimination] = useState(false)
  const [finalThreeCeremonyPlayAvailable, setFinalThreeCeremonyPlayAvailable] = useState(false)
  const [finaleSpectatorPlayAvailable, setFinaleSpectatorPlayAvailable] = useState(true)
  const handleFinalThreeCeremonyPlayAvailability = useCallback(
    (available: boolean) => setFinalThreeCeremonyPlayAvailable(available),
    []
  )
  const humanPlayerEliminated = humanPlayer?.status === 'evicted' || humanPlayer?.status === 'jury'
  const isVoxPopuli = game.voxPopuli?.status === 'active'
  const showVoxFinalThreeAppeal =
    isVoxPopuli &&
    game.phase === 'final3_decision' &&
    game.voxPopuli?.awaitingPublicVote === true &&
    game.voxPopuli.publicVoteContext === 'final3' &&
    game.voxPopuli.finalThreeAppealUsed !== true &&
    Boolean(humanPlayer && game.nomineeIds.includes(humanPlayer.id))
  const isVoxThirdPlace = isVoxPopuli && humanPlayer?.seasonPlacement === 3
  const preJuryGameOver =
    game.mode !== 'survival' &&
    humanPlayer?.status === 'evicted' &&
    !isVoxThirdPlace &&
    !spectatingAfterElimination
  const isVoxFinalFour = isVoxPopuli && alivePlayers.length === 4
  const voxAudiencePreviewWindow =
    isVoxPopuli &&
    game.nomineeIds.length >= 2 &&
    [
      'nomination_results',
      'pos_comp_announcement',
      'pos_results',
      'pos_ceremony',
      'pos_ceremony_results',
      'social_2',
      'live_vote',
    ].includes(game.phase) &&
    game.voteResults == null
  const voxAudiencePreviewUsed = game.voxPopuli?.audiencePreviewWeek === game.week

  useEffect(() => {
    if (!voxAudiencePreviewWindow || voxAudiencePreviewUsed) return
    if (audienceChipSeenWeeksRef.current.has(game.week)) return
    audienceChipSeenWeeksRef.current.add(game.week)
    const startTimer = window.setTimeout(() => setVoxAudienceChipSpotlight(true), 0)
    const endTimer = window.setTimeout(() => setVoxAudienceChipSpotlight(false), 2_350)
    return () => {
      window.clearTimeout(startTimer)
      window.clearTimeout(endTimer)
    }
  }, [game.week, voxAudiencePreviewUsed, voxAudiencePreviewWindow])

  const voxAudiencePreviewAction = voxAudiencePreviewWindow
    ? {
        disabled: voxAudiencePreviewUsed,
        spotlight: voxAudienceChipSpotlight,
        onClick: () => {
          if (!voxAudiencePreviewUsed) setShowVoxAudiencePreviewPrompt(true)
        },
      }
    : null

  const voxAudiencePreviewReveal = useMemo(() => {
    if (!showVoxAudiencePreviewReveal) return null
    const nomineeIds = game.voxPopuli?.audiencePreviewNomineeIds ?? []
    const percentages = game.voxPopuli?.audiencePreviewPercentages ?? {}
    const players = nomineeIds.flatMap((id) => {
      const player = game.players.find((candidate) => candidate.id === id)
      return player ? [player] : []
    })
    if (players.length < 2) return null
    return { players, percentages }
  }, [game.players, game.voxPopuli, showVoxAudiencePreviewReveal])

  const handleVoxAudiencePreviewComplete = useCallback(
    (reason: 'auto' | 'play') => {
      setShowVoxAudiencePreviewReveal(false)
      if (reason === 'auto') dispatch(advance())
    },
    [dispatch]
  )

  const voxBallotCount = Object.keys(game.voxPopuli?.nominationBallots ?? {}).length
  const unlockVoxNominationReveal = useCallback(() => {
    const current = loadVoxNominationReveal()
    saveVoxNominationReveal(
      current?.week === game.week
        ? { ...current, status: 'revealed' }
        : {
            week: game.week,
            ballots: { ...(game.voxPopuli?.nominationBallots ?? {}) },
            status: 'revealed',
          }
    )
    setShowVoxNominationRevealPrompt(false)
    setAdPending(false)
    dispatch(
      addTvEvent({
        text: 'The Big Eye has unsealed today’s secret ballots. Visit the Confessional before the day ends to see the full nomination trail.',
        type: 'diary',
        meta: { major: 'vox_nomination_reveal_unlocked' },
      })
    )
  }, [dispatch, game.voxPopuli?.nominationBallots, game.week])
  const declineVoxNominationReveal = useCallback(() => {
    const current = loadVoxNominationReveal()
    saveVoxNominationReveal(
      current?.week === game.week
        ? { ...current, status: 'declined' }
        : {
            week: game.week,
            ballots: { ...(game.voxPopuli?.nominationBallots ?? {}) },
            status: 'declined',
          }
    )
    setShowVoxNominationRevealPrompt(false)
    setAdPending(false)
  }, [game.voxPopuli?.nominationBallots, game.week])
  const unlockVoxAudiencePreview = useCallback(() => {
    dispatch(revealVoxTemporaryAudienceVote())
    setShowVoxAudiencePreviewReveal(true)
    setShowVoxAudiencePreviewPrompt(false)
    setAdPending(false)
  }, [dispatch])
  const clearEliminatedRun = useCallback(() => {
    if (isGuest || !activeProfileId) return
    clearSavedRun(activeProfileId, getSavedRunSlot(game))
    clearSeasonSnapshot(savedStateKeyForProfile(activeProfileId))
  }, [activeProfileId, game, isGuest])
  const handleStartNewSeason = useCallback(() => {
    clearEliminatedRun()
    const continueVoxPopuli =
      game.voxPopuli?.status === 'active' || game.expansionMode === 'voxPopuli'
    if (continueVoxPopuli) {
      startNewVoxPopuliSeason(dispatch)
    } else {
      withSeasonLaunchIntent('classic', () => dispatch(resetGame()))
    }
    dispatch({ type: 'challenge/setPendingChallenge', payload: null })
    navigate('/', { replace: true, state: { autoStartGame: true } })
  }, [clearEliminatedRun, dispatch, game.expansionMode, game.voxPopuli?.status, navigate])
  const handlePreJuryReturnHome = useCallback(() => {
    clearEliminatedRun()
    dispatch({ type: 'challenge/setPendingChallenge', payload: null })
    navigate('/', { replace: true })
  }, [clearEliminatedRun, dispatch, navigate])
  const confessionalTvAnnouncement =
    activeConfessionalDecisionKey && confessionalPrompt.triggered && confessionalPrompt.visible
      ? {
          key: 'confessional_required',
          title: 'Confessional Required',
          subtitle: CONFESSIONAL_TV_PROMPT_MESSAGE,
          isLive: false,
          autoDismissMs: 3500,
        }
      : null
  const tribunalPlayers = useMemo(() => getTribunalMembers(game.players), [game.players])

  // Combine compile-time flag with runtime cfg override.
  // game.cfg?.enableSpectatorReact defaults to true when omitted.
  const spectatorReactEnabled = FEATURE_SPECTATOR_REACT && game.cfg?.enableSpectatorReact !== false

  // ── Tile position lookup for CeremonyOverlay ──────────────────────────────
  // Queries the houseguest grid's data-player-id items and centers only scroll
  // roster targets before measurement, keeping normal/compact rosters fixed.
  const getTileRect = useCallback((playerId: string): DOMRect | null => {
    return getCeremonyTileRect(playerId)
  }, [])
  const {
    humanIsHoH,
    aliveIds,
    hohCompParticipants,
    humanIsOutgoingHoh,
    showOutgoingHohWarning,
    setOutgoingHohWarningDismissedWeek,
    advanceHohCeremonyEligible,
    handleAdvanceHohCeremonyDone,
    showHumanNomAnim,
    showNomAnim,
    showNominationDangerSignals,
    nominationDangerLockedIds,
    nomAnimPlayers,
    lohCeremonyTileId,
    shouldShowNominationCeremony,
    showNominationsModal,
    nomineeOptions,
    autoNomineeOptionId,
    autoNomineeLabel,
    handleCommitNominees,
    handleNomAnimDone,
    handleAiNomAnimDone,
    nominationLabels,
    canUsePublicNomineeRule,
    publicAutoNomineeId,
    isQaMode,
    handleDevPlayNomAnim,
    humanCoLohId,
    showCoLohNominationModal,
    coLohNomOptions,
  } = useLohFlow({
    game,
    alivePlayers,
    humanPlayer,
    activeConfessionalDecision,
    searchParams,
    dispatch,
  })

  const voxNominationRevealReady =
    isVoxPopuli &&
    game.phase === 'nomination_results' &&
    !game.awaitingNominations &&
    !showNomAnim &&
    !humanPlayerEliminated &&
    voxBallotCount > 0 &&
    game.nomineeIds.length > 0

  // Preserve every completed ballot as soon as the nomination ceremony has
  // finished. The first season introduces the reward on the main screen; all
  // later days wait for the player to ask The Big Eye in the Confessional.
  useEffect(() => {
    if (!voxNominationRevealReady) return
    const existing = loadVoxNominationReveal()
    if (existing?.week === game.week) return
    saveVoxNominationReveal({
      week: game.week,
      ballots: { ...(game.voxPopuli?.nominationBallots ?? {}) },
      status: 'ready',
    })
  }, [game.voxPopuli?.nominationBallots, game.week, voxNominationRevealReady])

  useEffect(() => {
    if (!voxNominationRevealReady || hasSeenVoxNominationRevealIntro()) return
    const handlePlayPressed = () => {
      if (hasSeenVoxNominationRevealIntro()) return
      markVoxNominationRevealIntroSeen()
      setShowVoxNominationRevealPrompt(true)
    }
    window.addEventListener('ui:playPressed', handlePlayPressed)
    return () => window.removeEventListener('ui:playPressed', handlePlayPressed)
  }, [voxNominationRevealReady])

  const {
    pendingChallenge,
    pendingWinnerCeremony,
    pendingFinalThreeTransition,
    handleFinalThreeTransitionDone,
    handleWinnerCeremonyDone,
    handleChallengeDone,
    spectatorLegacyPayload,
    spectatorLegacyActive,
    handleSpectatorLegacyDone,
  } = useCompetitionFlow({
    game,
    humanPlayer,
    aliveIds,
    hohCompParticipants,
    humanIsOutgoingHoh,
    spectatorReactEnabled,
    spectatorMode: settings.gameUX.spectatorMode,
    dispatch,
  })
  const competitionStarting = selectCompetitionStarting({
    phase: game.phase,
    hasPendingChallenge: pendingChallenge != null,
    humanIsOutgoingHoh,
    pendingWinnerCeremony: pendingWinnerCeremony != null,
    democraciaOverridesLoh:
      game.phase === 'loh_comp' &&
      game.democracia?.active === true &&
      game.democracia.activatedDay === game.week,
    participantCount: game.phase === 'loh_comp' ? hohCompParticipants.length : aliveIds.length,
  })
  const showAdvanceHohCeremony = advanceHohCeremonyEligible && pendingWinnerCeremony == null

  // ── Track last report ID so re-renders don't trigger duplicate effects ────
  // Social summaries are posted exclusively to the Diary Room via
  // SocialSummaryBridge.dispatchSocialSummary → game/addSocialSummary (type 'diary').
  // We do NOT post a TV feed event here; social summaries remain DR-only.
  const prevReportIdRef = useRef<string | null>(lastSocialReport?.id ?? null)
  useEffect(() => {
    if (lastSocialReport && lastSocialReport.id !== prevReportIdRef.current) {
      prevReportIdRef.current = lastSocialReport.id
    }
  }, [lastSocialReport])

  function handleAvatarSelect(player: Player) {
    setPreviewPlayer(null)
    // Demo: log selection to TV feed when you tap your own avatar
    if (player.isUser) {
      dispatch(
        addTvEvent({ text: `${player.name} checks their alliance status 🤫`, type: 'diary' })
      )
    }
  }

  function playerToHouseguest(p: Player) {
    const isEvicted = p.status === 'evicted' || p.status === 'jury'
    const parts: string[] = []
    const povProtectedIds = new Set(game.povProtectedIds ?? [])
    if ((game.lohId === p.id || p.status.includes('loh')) && !isVoxFinalFour) {
      parts.push(isVoxPopuli ? 'immune' : 'loh')
    }
    if (game.posWinnerId === p.id || p.status.includes('pos')) parts.push('pos')
    if (povProtectedIds.has(p.id)) parts.push('veto_safe')
    if (!isEvicted && hasHouseWelcomeSafety(game, p.id) && !parts.includes('immune'))
      parts.push('immune')
    // The last-place auto-nominee is already determined when competition
    // results are committed, even though the full nominee list is not finalized
    // until nominations. Reflect that rule immediately on the results screen.
    const earlyAutoNomineeId = getImmediateAutoNomineeId({
      phase: game.phase,
      isVoxPopuli,
      publicAutoNomineeId,
      voxAutoNomineeId: game.voxPopuli?.autoNomineeId,
      lastHohCompFinisherId: game.lastHohCompFinisherId,
    })
    const isEarlyAutoNominee = !isEvicted && earlyAutoNomineeId === p.id
    // Suppress permanent nomination badge while the nomination animation is
    // playing — otherwise AI-LOH nominees (already in game.nomineeIds) would
    // show the permanent ❓ badge before the animated badge lands.
    const isAnimatingNominee = showNomAnim && nomAnimPlayers.some((n) => n.id === p.id)
    const isAnimatingSaveTarget = pendingSaveCeremony
      ? expandCupidIds(game, [pendingSaveCeremony.savedId]).includes(p.id)
      : false
    const isPublicSaveWinner = pendingPublicSaveResult
      ? expandCupidIds(game, [pendingPublicSaveResult.savedId]).includes(p.id)
      : false
    const isAnimatingReplacementNominee = activeReplacementAnimationTargetIds.some(
      (replacementId) => expandCupidIds(game, [replacementId]).includes(p.id)
    )
    const isAnimatingAwardWinner =
      (pendingWinnerCeremony
        ? expandCupidIds(game, [pendingWinnerCeremony.winnerId]).includes(p.id)
        : false) ||
      (showAdvanceHohCeremony && game.lohId
        ? expandCupidIds(game, [game.lohId]).includes(p.id)
        : false)
    if (
      Array.isArray(game.nomineeIds) &&
      game.nomineeIds.includes(p.id) &&
      !isAnimatingNominee &&
      !isAnimatingSaveTarget &&
      !isPublicSaveWinner &&
      !isAnimatingReplacementNominee
    ) {
      parts.push('nominated')
    }
    if (isEarlyAutoNominee && !parts.includes('nominated')) parts.push('nominated')
    if (p.status === 'jury') parts.push('jury')
    // When suppressing the nominated badge, also guard the p.status fallback so
    // that players whose p.status is already 'nominated' (AI-committed nominees)
    // don't have that status leak through when parts is empty.
    const suppressFallbackStatus =
      isAnimatingNominee ||
      isAnimatingSaveTarget ||
      isPublicSaveWinner ||
      isAnimatingReplacementNominee
    // Nomination is rendered exclusively from game.nomineeIds above. Player.status
    // can briefly retain a provisional nomination while the strategic LOH planner
    // replaces the block, so never allow a stale "nominated" fragment to leak back
    // through this fallback (especially while the real nominees are animating).
    const fallbackStatus =
      (p.status ?? 'active')
        .split('+')
        .filter((status) => status !== 'nominated')
        .join('+') || 'active'
    const statuses =
      parts.length > 0
        ? parts.join('+')
        : suppressFallbackStatus
          ? 'active'
          : isVoxFinalFour && (p.id === game.lohId || p.status.includes('loh'))
            ? 'active'
            : fallbackStatus
    const isReturning = battleBackReturnId === p.id
    const nominationCeremonyState: 'loh' | 'danger' | 'locked' | undefined =
      !isEvicted && showNominationDangerSignals
        ? game.lohId === p.id
          ? 'loh'
          : nominationDangerLockedIds.includes(p.id)
            ? 'locked'
            : 'danger'
        : undefined
    return {
      id: p.id,
      name: p.name,
      avatarUrl: getProfilePhotoAvatarId(p.avatar) ? p.avatar : resolveAvatar(p),
      statuses,
      finalRank: (p.finalRank ?? null) as 1 | 2 | 3 | null,
      isEvicted,
      isYou: p.isUser,
      // The landing badge is the only award badge visible during a winner
      // ceremony. This also covers the outgoing-LOH path, where the reducer has
      // already committed the winner before the overlay starts.
      showPermanentBadge: !isAnimatingNominee && !isAnimatingAwardWinner,
      nominationCeremonyState,
      layoutId: `avatar-tile-${p.id}`,
      isEvicting:
        (game.mode !== 'survival' &&
          ((showEvictionSplash && pendingEvictionPlayer?.id === p.id) ||
            game.evictionOverlayPlayerId === p.id)) ||
        isReturning,
      isSurveyevalEvicting:
        game.mode === 'survival' &&
        !isReturning &&
        ((showEvictionSplash && pendingEvictionPlayer?.id === p.id) ||
          game.evictionOverlayPlayerId === p.id),
      onClick: () => handleAvatarSelect(p),
      onHoldPreviewStart: () => setPreviewPlayer(p),
      onHoldPreviewEnd: () =>
        setPreviewPlayer((current) => (current?.id === p.id ? null : current)),
    }
  }

  const rosterNamesRevealed =
    game.mode === 'survival' ||
    game.phase !== 'season_start' ||
    game.tvFeed.some((event) => event.meta?.seasonOnboardingFlavor === true)

  const {
    replacementOptions,
    humanIsPosHolder,
    activeSpecialVeto,
    specialVetoName,
    showPovDecisionModal,
    pendingSaveCeremony,
    awaitingSaveCeremony,
    handleSaveCeremonyDone,
    handlePovSaveTarget,
    showPovSaveModal,
    povSaveOptions,
    showVipSecondUseModal,
    showDiamondReplacementModal,
    showCoupReplacementModal,
    pendingReplacementCeremony,
    handleReplacementCeremonyDone,
    handleReplacementNominee,
    handleDiamondReplacementNominee,
    showReplacementModal,
    holderReplacementOptions,
    coupReplacementOptions,
    showAiReplacementAnim,
    activeReplacementAnimationTargetIds,
    handleAiReplacementDone,
    replacementOutcome,
  } = useSafetyFlow({
    game,
    alivePlayers,
    humanPlayer,
    humanIsHoH,
    activeConfessionalDecision,
    getTileRect,
    dispatch,
    sequenceHandled: replacementSequence.handled,
    sequenceActive: replacementSequence.active,
    saveHandledBySequence: replacementSequence.presentedSaveIds.includes(game.povSavedId ?? ''),
  })
  const {
    finalPowerBattleIntroActive,
    handleFinalPowerBattleIntroDone,
    spectatorF3Part1Active,
    spectatorF3Part1Key,
    spectatorF3Part1CompetitorIds,
    handleSpectatorF3Part1Done,
    finalThreeBlockRevealActive,
    finalThreeBlockPlayer,
    finalThreeBlockCompetitors,
    handleFinalThreeBlockRevealDone,
    spectatorF3Active,
    spectatorF3Key,
    spectatorF3CompetitorIds,
    handleSpectatorF3Done,
    spectatorF3Part2Active,
    spectatorF3Part2Key,
    spectatorF3Part2CompetitorIds,
    handleSpectatorF3Part2Done,
    final4Stage,
    setFinal4Stage,
    final4PleaLines,
    final4AnnounceLines,
    showFinal4Chat,
    showFinal4PublicVote,
    showFinal4AnnounceChat,
    final4Options,
    handleFinal4PleaComplete,
    handleFinal4AnnounceComplete,
    showFinal3Modal,
    final3Options,
    handleEnterJuryVote,
  } = useEndgameFlow({
    game,
    alivePlayers,
    humanPlayer,
    humanIsPosHolder,
    spectatorReactEnabled,
    spectatorMode: settings.gameUX.spectatorMode,
    dispatch,
  })

  const {
    twinShockReveal,
    twinShockSequenceKey,
    completedTwinShockIntroKey,
    handleTwinShockIntroDone,
    handleTwinShockRevealDone,
    pendingPublicSaveResult,
    showPublicSaveReveal,
    publicSaveApprovals,
    publicSaveWinnerId,
    publicSaveTieBreakUsed,
    publicSaveResultAnnouncement,
    showPublicSaveCeremony,
    handlePublicSaveReveal,
    handlePublicSaveDone,
    handlePublicSaveResultDismiss,
    handlePublicSaveCeremonyDone,
    publicSaveNominees,
    showDemocraciaVoteModal,
    democraciaVoteOptions,
    democraciaResultDisplay,
    showDemocraciaResults,
    democraciaResultsParticipants,
    handleDemocraciaResultsDone,
    democraciaVoteRecorded,
    dayStartShock,
    dayStartShockPlayer,
    handleDayStartShockConfirm,
    battleBackReturnId,
    battleBackReturnAnnouncement,
    battleBackAttemptIndex,
    battleBackAttemptSeed,
    battleBackCandidateIds,
    battleBackCapitalizationParticipants,
    showBattleBack,
    showBattleBackOverlay,
    battleBackWinnerId,
    battleBackVariant,
    useBattleBackMinigame,
    battleBackRetryCount,
    battleBackRetryLimit,
    battleBackRetryOfferWinnerId,
    battleBackRetryOfferWinner,
    showBattleBackReturn,
    handleBattleBackComplete,
    handleBattleBackRetryGranted,
    handleBattleBackRetryDeclined,
    handleBattleBackReturnDone,
    handleBattleBackReturnAnnouncementDismiss,
    favoritePlayer,
    showFavoriteVoting,
    handleFavoriteComplete,
    handleForecastAward,
  } = useTwistFlow({
    game,
    alivePlayers,
    humanPlayer,
    publicOpinionProfiles,
    dispatch,
  })

  const {
    showVoteBreakdownPrompt,
    voteBreakdownPromptIsPostEviction,
    handleVoteBreakdownSkip,
    postEvictionVoteBreakdown,
    setPostEvictionVoteBreakdown,
    postVoteAnnouncement,
    aiTiebreakStage,
    showVoteResults,
    handleVoteResultsDone,
    voteResultsTallies,
    voteResultsEvicteeIds,
    showVoteDeductionOffer,
    handleVoteDeductionAccept,
    handleVoteDeductionDecline,
    unlockVoteBreakdown,
    postEvictionVoteBreakdownRows,
    voteResultsEvictee,
    aiTiebreakAnnouncement,
    handleTiebreakerRequired,
    handleAiTiebreakAnnouncementDismiss,
    publicEvictionTiebreak,
    handlePublicEvictionTiebreakResolved,
    showAiSecondTieBreakOverlay,
    pendingEvictionPlayer,
    showEvictionSplash,
    evictionPresentationSettling,
    handleEvictionSplashDone,
    handleEvictionPresentationSettled,
    handlePostVoteAnnouncementDismiss,
  } = useEvictionFlow({
    game,
    humanPlayerEliminated,
    humanIsHoH,
    final4Stage,
    setFinal4Stage,
    publicOpinionProfiles,
    isMountedRef,
    setAdPending,
    dispatch,
  })
  const voxFinalThreeCeremony = useVoxFinalThreeCeremony(handleVoteResultsDone)

  // Flow-specific orchestration is owned by the dedicated controllers above.

  const handleFavoriteAudienceSurgeRequest = useCallback(
    (playerId: string) => {
      return requestFavoriteAudienceSurge({
        playerId,
        adPending,
        dispatch,
        getState: () => storeRef.current.getState(),
        isMounted: () => isMountedRef.current,
        setAdPending,
      })
    },
    [adPending, dispatch]
  )
  // Shown when a LOH or POS competition is in progress and the human player
  // is a participant. The Continue button is hidden while the overlay is active.
  const pendingMinigame = game.pendingMinigame
  const humanIsParticipant =
    !!pendingMinigame && !!humanPlayer && pendingMinigame.participants.includes(humanPlayer.id)
  // MinigameHost takes priority over native LOH minigame overlays when a challenge
  // is pending and the human player is a participant in that challenge.
  const humanIsChallengeParticipant =
    !!pendingChallenge && !!humanPlayer && pendingChallenge.participants.includes(humanPlayer.id)
  // Release the gameplay presentation owner before the lower-priority winner
  // award starts. The accepted result remains in the pending challenge until
  // the ceremony commits the winner.
  const showMinigameHost =
    humanIsChallengeParticipant &&
    pendingWinnerCeremony == null &&
    pendingFinalThreeTransition == null
  const aiOnlyChallengeResolvedRef = useRef<string | null>(null)
  useEffect(() => {
    const isClassicCompetitionPhase =
      game.mode !== 'survival' && (game.phase === 'loh_comp' || game.phase === 'pos_comp')
    if (
      !isClassicCompetitionPhase ||
      !pendingChallenge ||
      humanIsChallengeParticipant ||
      pendingChallenge.participants.length === 0 ||
      aiOnlyChallengeResolvedRef.current === pendingChallenge.id
    ) {
      return
    }

    aiOnlyChallengeResolvedRef.current = pendingChallenge.id
    dispatch(resolveAiOnlyChallenge(pendingChallenge.id))
  }, [dispatch, game.mode, game.phase, humanIsChallengeParticipant, pendingChallenge])
  /** True whenever a native React LOH/POS minigame overlay should be displayed. */
  const showLohMinigame = !showMinigameHost && humanIsParticipant
  const { isOwner: nativeGameplayIsOwner } = usePresentationOwner(
    'timed-gameplay',
    PRESENTATION_PRIORITY.gameplay,
    showLohMinigame
  )
  const showPressurePlank =
    nativeGameplayIsOwner && showLohMinigame && pendingMinigame?.key === 'pressurePlank'
  const showBullseyeBlitz =
    nativeGameplayIsOwner && showLohMinigame && pendingMinigame?.key === 'targetPractice'
  // TravelingDots is key-gated to its specific overlay component.
  const showTravelingDots =
    nativeGameplayIsOwner && showLohMinigame && pendingMinigame?.key === 'travelingDots'
  // QuickTapRace handles the 'quickTap' key AND acts as a safe fallback for any
  // unrecognised pendingMinigame key so the human is never left with no UI.
  const showQuickTapRace =
    nativeGameplayIsOwner &&
    showLohMinigame &&
    !showPressurePlank &&
    !showBullseyeBlitz &&
    !showTravelingDots

  // ── Ad hook: competition_retry ─────────────────────────────────────────────
  // Retry now lives in the MinigameHost results UI itself, so GameScreen only
  // consumes the legacy last-place marker and never shows a separate popup.
  const isFinal3Week = alivePlayers.length <= 3
  const competitionRetryInResultsEnabled = useMemo(() => {
    if (isPracticeDayRuntime || !pendingChallenge) return false
    const prizeType = pendingChallenge.prizeType ?? (game.phase === 'pos_comp' ? 'POS' : 'LOH')
    if (prizeType !== 'LOH' && prizeType !== 'POS') return false
    // Keep the offer visible when advertising needs setup; the request itself
    // still requires the player's consent and a completed rewarded ad.
    return !isFinal3Week
  }, [pendingChallenge, game.phase, isFinal3Week])
  const [lastAudienceInsightPromptDate, setLastAudienceInsightPromptDate] = usePersistedPromptDate(
    'public_meter_audience_insight'
  )
  useEffect(() => {
    if (!adsState?.lastCompLastPlaceType) return
    if (import.meta.env.DEV) {
      console.log(
        '[ads] competition_retry standalone prompt removed; relying on minigame results UI',
        { lastCompLastPlaceType: adsState.lastCompLastPlaceType, phase: game.phase, isFinal3Week }
      )
    }
    dispatch(clearLastCompLastPlace())
  }, [adsState?.lastCompLastPlaceType, game.phase, isFinal3Week, dispatch])

  // Keep gameplay paused through both the break announcement and native ad dismissal.
  const getAdState = useCallback(() => storeRef.current.getState(), [])
  const {
    announcement: preAdAnnouncement,
    dismissAnnouncement: handlePreAdAnnouncementDismiss,
    active: automaticAdBreakActive,
  } = useAutomaticAdBreak({
    game,
    dispatch,
    getState: getAdState,
    presentationBlocked:
      game.mode === 'survival' &&
      Boolean(
        showEvictionSplash ||
        showVoteResults ||
        game.pendingEviction ||
        game.evictionOverlayPlayerId ||
        (game.modeSpecific?.kind === 'survival' &&
          (game.modeSpecific.replacementPending || game.modeSpecific.replacementTransition))
      ),
  })

  /* eslint-disable react-hooks/set-state-in-effect -- Preserve established synchronous ad-prompt timing during the orchestration extraction. */

  // ── Ad hook: social_energy_recharge ──────────────────────────────────────
  // Offer another recharge when energy reaches zero and today's ad allowance remains.
  // Guards: week is not 1, not final-3 week, phase is social_1 or social_2.
  const userEnergy = useAppSelector((s: RootState) =>
    humanPlayer ? (s.social?.energyBank?.[humanPlayer.id] ?? 0) : 0
  )
  useEffect(() => {
    if (!humanPlayer || game.mode === 'survival' || !isSocialModeEnabled(game.mode)) {
      setShowEnergyRechargePrompt(false)
      return
    }
    const energyIsZero = userEnergy === 0
    const inSocialPhase = game.phase === 'social_1' || game.phase === 'social_2'
    if (
      !humanPlayerEliminated &&
      energyIsZero &&
      game.week !== 1 &&
      !isFinal3Week &&
      inSocialPhase
    ) {
      const state = storeRef.current.getState()
      const eligible = canShowAd('social_energy_recharge', state)
      if (eligible) {
        if (import.meta.env.DEV) {
          console.log(
            '[ads] social_energy_recharge prompt shown — week:',
            game.week,
            '| phase:',
            game.phase
          )
        }
      }
      setShowEnergyRechargePrompt(eligible)
    } else {
      if (import.meta.env.DEV && energyIsZero) {
        console.log(
          '[ads] social_energy_recharge suppressed — week:',
          game.week,
          '| phase:',
          game.phase,
          '| isFinal3Week:',
          isFinal3Week,
          '| inSocialPhase:',
          inSocialPhase
        )
      }
      setShowEnergyRechargePrompt(false)
    }
  }, [
    userEnergy,
    humanPlayer,
    humanPlayerEliminated,
    game.mode,
    game.week,
    game.phase,
    isFinal3Week,
  ])

  // ── Ad hook: public_meter_audience_insight ────────────────────────────────
  // When approval is disliked or worse, offer one real audience-model insight
  // at most once per day. The reward explains the model; it never changes approval.
  const userApproval = useAppSelector((state: RootState) =>
    humanPlayer ? (state.publicOpinion?.profiles?.[humanPlayer.id]?.approval ?? 100) : 100
  )
  useEffect(() => {
    if (!humanPlayer || game.mode === 'survival' || game.publicModeEnabled !== true) {
      setShowAudienceInsightPrompt(false)
      return
    }
    const todayIsoDate = new Date().toISOString().slice(0, 10)
    if (
      !humanPlayerEliminated &&
      shouldShowAudienceInsightPrompt(userApproval, lastAudienceInsightPromptDate, todayIsoDate)
    ) {
      const state = storeRef.current.getState()
      if (canShowAd('public_meter_audience_insight', state)) {
        setLastAudienceInsightPromptDate(todayIsoDate)
        setShowAudienceInsightPrompt(true)
      }
    }
    if (userApproval > DISLIKED_MAX_APPROVAL) {
      setShowAudienceInsightPrompt(false)
    }
  }, [
    adsState?.dailyUsage?.public_meter_audience_insight,
    humanPlayer,
    humanPlayerEliminated,
    game.mode,
    game.publicModeEnabled,
    lastAudienceInsightPromptDate,
    setLastAudienceInsightPromptDate,
    userApproval,
  ])

  /* eslint-enable react-hooks/set-state-in-effect */
  // ── Social phase panel ────────────────────────────────────────────────────
  // Show Social while the human player is alive, including while a live ballot
  // is waiting to be cast or resolved. The eviction presentation stays locked.
  const SOCIAL_INTERACTION_PHASES = new Set<string>([
    'week_start',
    'loh_comp_announcement',
    'loh_results',
    'social_1',
    'nominations',
    'nomination_results',
    'pre_veto_public_save',
    'pos_comp_announcement',
    'pos_results',
    'pos_ceremony',
    'pos_ceremony_results',
    'social_2',
    'live_vote',
  ])
  // Vox Populi relies heavily on the social game before the endgame, but the
  // Final Three is a closed ceremony. Do not surface fresh social actions or
  // inbox requests once only three housemates remain.
  const isSocialPhase =
    (isVoxPopuli && alivePlayers.length > 3) ||
    (!isVoxPopuli && SOCIAL_INTERACTION_PHASES.has(game.phase))
  const showSocialPanel = isSocialPhase && !!humanPlayer && isSocialModeEnabled(game.mode)

  // The individual controllers publish presentation signals; this coordinator
  // provides one canonical answer for dock visibility and active flow priority.
  const showWinnerCeremony = pendingWinnerCeremony !== null
  const showReplacementCeremony =
    pendingReplacementCeremony !== null || showAiReplacementAnim || replacementSequence.active
  const showSaveCeremony = pendingSaveCeremony !== null
  const safetySavePresentationActive =
    !activeSpecialVeto &&
    ((game.phase === 'pos_ceremony_results' && awaitingSaveCeremony) ||
      showSaveCeremony ||
      replacementSequence.playing?.actionHistory.some(({ kind }) => kind === 'save'))
  const showFinal3Ceremony =
    !isVoxPopuli &&
    (game.awaitingFinal3Plea === true || game.awaitingFinal3Eviction === true) &&
    game.phase === 'final3_decision' &&
    !!game.lohId
  const finaleOverlayActive =
    finalPowerBattleIntroActive ||
    finalThreeBlockRevealActive ||
    spectatorF3Part1Active ||
    spectatorF3Active ||
    spectatorF3Part2Active ||
    showFinal3Ceremony
  const finalePlayAvailable =
    finalPowerBattleIntroActive ||
    finalThreeBlockRevealActive ||
    ((spectatorF3Part1Active || spectatorF3Active || spectatorF3Part2Active) &&
      finaleSpectatorPlayAvailable) ||
    (showFinal3Ceremony && finalThreeCeremonyPlayAvailable)
  const survivorTerminalActive = game.mode === 'survival' && isSurvivorRunTerminal(game)

  // Present the one-time Tribunal invitation only after all eviction and return
  // presentations settle. Never steal the screen from a playable Battle Back.
  const showTribunalInvitation =
    !vipPresentationActive &&
    !voxFinalThreeCeremony.active &&
    game.mode !== 'survival' &&
    humanPlayer?.status === 'jury' &&
    game.tribunalInvitationAcknowledged !== true &&
    !game.pendingEviction &&
    !game.doubleEviction?.pendingSecondEviction &&
    !evictionPresentationSettling &&
    !game.battleBack?.active &&
    !game.battleBack?.returnAnimationPending &&
    !showBattleBackReturn &&
    !battleBackReturnAnnouncement &&
    !showBattleBackOverlay &&
    !showEvictionSplash &&
    !showVoteResults &&
    !showVoteBreakdownPrompt &&
    !postEvictionVoteBreakdown &&
    !postVoteAnnouncement &&
    !aiTiebreakAnnouncement &&
    !showFinal4Chat &&
    !showFinal4AnnounceChat &&
    !finaleOverlayActive &&
    !showPublicSaveReveal &&
    !game.weekendInterlude?.active &&
    !game.dayStartShock &&
    !game.seasonFinale &&
    game.phase !== 'jury' &&
    game.phase !== 'jury_announcement' &&
    game.phase !== 'jury_cinematic'

  // Condition-driven prompts (approval, energy, unlocked reveals, etc.) must
  // never cover a ceremony or cinematic that is already active or queued by
  // the game state. Keeping their state pending lets them appear immediately
  // after that presentation completes, rather than losing the prompt.
  const deferConditionPromptsForPresentation =
    vipPresentationActive ||
    replacementSequence.active ||
    finaleOverlayActive ||
    voxFinalThreeCeremony.active ||
    shouldShowNominationCeremony ||
    showWinnerCeremony ||
    showAdvanceHohCeremony ||
    pendingReplacementCeremony !== null ||
    showAiReplacementAnim ||
    showPublicSaveCeremony ||
    showSaveCeremony ||
    showEvictionSplash ||
    dayStartShock !== null ||
    twinShockReveal !== null ||
    showPublicSaveReveal ||
    showDemocraciaResults ||
    showVoteResults ||
    showAiSecondTieBreakOverlay ||
    showFinal4Chat ||
    showFinal4AnnounceChat ||
    showFinal3Ceremony ||
    game.phase === 'jury_announcement' ||
    game.phase === 'jury_cinematic' ||
    showBattleBackOverlay ||
    showBattleBackReturn ||
    showFavoriteVoting ||
    showMinigameHost ||
    pendingFinalThreeTransition != null ||
    showTribunalInvitation ||
    showQuickTapRace ||
    showPressurePlank ||
    showBullseyeBlitz ||
    showTravelingDots

  const realityPreview = useContext(RealityModePreviewContext)
  const openRealityPreview = realityPreview?.open
  const waitingForEvictionRecap =
    Boolean(game.pendingEviction) ||
    evictionPresentationSettling ||
    showVoteResults ||
    Boolean(postVoteAnnouncement) ||
    showVoteBreakdownPrompt ||
    Boolean(postEvictionVoteBreakdown)
  const shouldOpenRealityPreview =
    realityPreview?.shouldOfferAfterEviction === true &&
    !waitingForEvictionRecap &&
    !deferConditionPromptsForPresentation
  useEffect(() => {
    if (shouldOpenRealityPreview) openRealityPreview?.()
  }, [openRealityPreview, shouldOpenRealityPreview])

  const flowCoordination = coordinateGameFlows({
    hasStartedGame: game.status === 'active',
    allowControlsWhenInactive: survivorTerminalActive,
    flows: {
      loh: {
        awaitingDecision: [
          showOutgoingHohWarning,
          showNominationsModal,
          showNomAnim,
          showAdvanceHohCeremony,
        ],
      },
      safety: {
        awaitingDecision: [
          showReplacementModal,
          showReplacementCeremony,
          showSaveCeremony,
          showPovDecisionModal,
          showPovSaveModal,
        ],
      },
      competition: {
        awaitingDecision: [
          showMinigameHost,
          pendingFinalThreeTransition != null,
          showWinnerCeremony,
          showQuickTapRace,
          showBullseyeBlitz,
          showTravelingDots,
          spectatorLegacyActive,
        ],
        blocksControls: [showPressurePlank, competitionStarting],
      },
      twist: {
        awaitingDecision: [
          showPublicSaveReveal,
          showDemocraciaResults,
          showBattleBackReturn,
          showBattleBack,
          showFavoriteVoting,
        ],
        blocksControls: [
          showPublicSaveCeremony,
          showBattleBackOverlay,
          battleBackRetryOfferWinnerId !== null,
        ],
      },
      eviction: {
        awaitingDecision: [
          showVoteResults,
          game.mode === 'survival' && game.phase === 'live_vote' && Boolean(game.awaitingHumanVote),
          showVoteDeductionOffer,
          showEvictionSplash,
          aiTiebreakStage !== null,
        ],
        blocksControls: [
          showVoteBreakdownPrompt,
          postEvictionVoteBreakdown !== null,
          showVoxNominationRevealPrompt,
        ],
      },
      endgame: {
        awaitingDecision: [
          finalPowerBattleIntroActive,
          finalThreeBlockRevealActive,
          spectatorF3Part1Active,
          showFinal4Chat,
          showFinal4AnnounceChat,
          showFinal3Modal,
          showFinal3Ceremony,
          voxFinalThreeCeremony.active,
          game.phase === 'jury_announcement',
          game.phase === 'jury_cinematic',
          spectatorF3Active,
        ],
        blocksControls: [spectatorF3Part2Active],
      },
      presentation: {
        blocksControls: [
          vipPresentationActive,
          Boolean(game.tribunalInvitationTransition),
          showEnergyRechargePrompt,
          showAudienceInsightPrompt,
          audienceInsightAnnouncement !== null,
          automaticAdBreakActive,
          socialModuleUnavailableAnnouncement !== null,
          socialSummaryOpen,
        ],
      },
    },
  })
  const { showGameControlDock, awaitingHumanDecision } = flowCoordination
  const gameControlDockVisible =
    shouldRenderGameControlDock(showGameControlDock, Boolean(game.seasonFinale)) &&
    (!finaleOverlayActive || finalePlayAvailable)
  const weekendInterludeActive = game.weekendInterlude?.active === true
  const weekendVisualTheme = resolveWeekendVisualTheme(game.weekendInterlude)

  function handlePublicMeterBlocked() {
    if (hasPublicModeAccess || settings.sim.publicModeAdminOverride) {
      setSocialModuleUnavailableAnnouncement({
        key: 'public_mode_settings',
        title: 'Public Mode is switched off',
        subtitle: 'To activate Public Mode, open Settings and switch it on.',
        isLive: false,
        autoDismissMs: SOCIAL_MODULE_UNAVAILABLE_ANNOUNCEMENT_MS,
      })
      return
    }
    navigate('/store', { state: { returnTo: '/game' } })
  }

  function handleSocialModuleBlocked(availability: SocialModuleAvailability) {
    const message = getBlockedSocialModuleAnnouncementMessage(availability)
    if (!message) return

    setSocialModuleUnavailableAnnouncement({
      key: 'social_module_unavailable',
      title: message,
      subtitle: '',
      isLive: false,
      autoDismissMs: SOCIAL_MODULE_UNAVAILABLE_ANNOUNCEMENT_MS,
    })
  }

  useGameCinematicFrame(gameScreenRef)
  const responsiveGameLayout = useResponsiveGameLayout(gameScreenRef, {
    hasDock: gameControlDockVisible,
    unifiedActionRail: true,
    playerCount: presentedRosterPlayers.length,
    userCompactRoster: settings.gameUX.compactRoster,
    inlineLogVisible: !refinedGameChrome || game.mode === 'survival' || settings.gameUX.houseFeed,
    freezeLayout: flowCoordination.activeFlow !== null,
    presentationKey: pendingChallenge?.id ?? 'hub',
  })
  const wideLayout = responsiveGameLayout.sideBySide
  const leaderAwaitingReveal =
    showAdvanceHohCeremony ||
    (game.phase === 'loh_comp' && pendingWinnerCeremony?.winnerId === game.lohId)
  const spotlightLeader = wideLayout
    ? getSpotlightLeader(game, alivePlayers, leaderAwaitingReveal)
    : undefined
  const spotlightPlayer = spotlightLeader ?? humanPlayer
  const gameTvLogRows = responsiveGameLayout.tvLogRows
  // An inline log beneath the Faux TV is the House Feed presentation. It owns
  // the activity affordance and the occupancy count, so the roster must not
  // render a duplicate row beside its title.
  const inlineHouseFeedVisible = !wideLayout && gameTvLogRows > 0
  const housemateOccupancyLabel = `${alivePlayers.length}/${game.mode === 'survival' ? 8 + (game.modeSpecific?.kind === 'survival' ? (game.modeSpecific.totalRoboContestantsEvicted ?? 0) : 0) : presentedRosterPlayers.length}`
  const showSurveyevalVoteModal =
    game.mode === 'survival' && game.phase === 'live_vote' && game.awaitingHumanVote
  const surveyevalVoteOptions = game.nomineeIds
    .map((id) => game.players.find((player) => player.id === id))
    .filter((player): player is Player => Boolean(player))
  const rosterOccupancyChip =
    inlineHouseFeedVisible || responsiveGameLayout.rosterHeaderMode === 'tv-chip'
      ? {
          label: housemateOccupancyLabel,
          ariaLabel: `Hubmates ${alivePlayers.length} of ${presentedRosterPlayers.length}`,
        }
      : null

  const tribunalInvitationAnnouncement = showTribunalInvitation
    ? {
        key: 'tribunal_invitation',
        title: "You've earned a spot in the Tribunal",
        subtitle:
          "If you agree to stay, you'll help choose this season's winner alongside the other Tribunal members. If you choose to exit, your season ends here.",
        isLive: false,
        autoDismissMs: null,
      }
    : null
  const finishTribunalDecision = async () => {
    if (game.tribunalInvitationTransition === 'sequester') {
      dispatch(completeTribunalArrival())
      return true
    }
    // Use the same durable-slot retirement as Abandon Season. Queued autosaves
    // cannot resurrect a run after this explicit Exit choice.
    clearEliminatedRun()
    if (!isGuest && activeProfileId && !(await flushSavePersistence())) return false
    dispatch({ type: 'challenge/setPendingChallenge', payload: null })
    withRunAutosaveSuspended(() => dispatch(resetGame()))
    navigate('/', { replace: true })
    return true
  }

  return (
    <LayoutGroup id="game-layout">
      <div
        ref={gameScreenRef}
        className={`game-screen game-screen-shell${responsiveGameLayout.compactRoster ? ' game-screen--compact-roster-balance' : ''}${game.weekendInterlude?.active && game.weekendInterlude.finaleWeekend ? ' game-screen--finale-weekend' : ''}${isCupidArrowActive(game) ? ' game-screen--cupid-active' : ''}${game.cupidArrow?.visualsRevealed ? ' game-screen--cupid-revealed' : ''}${game.cupidArrow?.status === 'broken' ? ' game-screen--cupid-broken' : ''}${game.depressionShock?.activeDay === 2 ? ' game-screen--depression-day-two' : ''}${['live_vote', 'eviction_results'].includes(game.phase) ? ' game-screen--eviction-atmosphere' : ''}`}
        style={responsiveGameLayout.cssVars}
        data-layout-size={responsiveGameLayout.layoutSize}
        data-roster-mode={responsiveGameLayout.rosterMode}
        data-roster-header={responsiveGameLayout.rosterHeaderMode}
        data-layout-revision={responsiveGameLayout.revision}
        data-active-flow={flowCoordination.activeFlow ?? undefined}
        data-game-mode={game.mode ?? 'classic'}
        data-game-phase={game.phase}
        data-weekend-theme={weekendVisualTheme ?? undefined}
      >
        {wideLayout && (
          <div className="game-wide-brand">
            <img src={`${import.meta.env.BASE_URL}favicon.svg`} alt="" />
            <span>The Big Eye</span>
          </div>
        )}
        <WeekendPartyAtmosphere
          active={weekendInterludeActive && game.weekendInterlude?.episode === 'party'}
          animate={settings.gameUX.animations && !settings.display.reduceMotion}
          theme={weekendVisualTheme}
        />
        {showPublicSaveReveal && publicSaveWinnerId ? (
          <TvZone
            key={game.gameId}
            publicSaveReveal={{
              nominees: publicSaveNominees,
              approvals: publicSaveApprovals,
              savedId: publicSaveWinnerId,
              tieBreakUsed: publicSaveTieBreakUsed,
              pairs: isCupidArrowActive(game) ? game.cupidArrow?.pairs : undefined,
            }}
            onPublicSaveReveal={handlePublicSaveReveal}
            onPublicSaveDone={handlePublicSaveDone}
            priorityAnnouncement={confessionalTvAnnouncement}
            onPriorityAnnouncementDismiss={dismissConfessionalTvPrompt}
            externalAnnouncement={
              socialModuleUnavailableAnnouncement ??
              audienceInsightAnnouncement ??
              preAdAnnouncement
            }
            onExternalAnnouncementDismiss={
              socialModuleUnavailableAnnouncement
                ? () => setSocialModuleUnavailableAnnouncement(null)
                : audienceInsightAnnouncement
                  ? () => setAudienceInsightAnnouncement(null)
                  : handlePreAdAnnouncementDismiss
            }
            mainLogMaxVisible={gameTvLogRows}
            widePresentation={wideLayout}
            wideStatusHost={wideStatusHost}
            houseFeedEnabled={settings.gameUX.houseFeed}
            rosterLogLauncher={responsiveGameLayout.rosterHeaderMode === 'persistent'}
            occupancyChip={rosterOccupancyChip}
            audiencePreviewAction={voxAudiencePreviewAction}
            audiencePreviewReveal={
              voxAudiencePreviewReveal
                ? { ...voxAudiencePreviewReveal, onComplete: handleVoxAudiencePreviewComplete }
                : null
            }
          />
        ) : showDemocraciaResults && democraciaResultDisplay ? (
          <TvZone
            key={game.gameId}
            democraciaResultsReveal={{
              mode: democraciaResultDisplay.mode,
              title: democraciaResultDisplay.title,
              subtitle: democraciaResultDisplay.subtitle,
              participants: democraciaResultsParticipants,
            }}
            priorityAnnouncement={confessionalTvAnnouncement}
            onPriorityAnnouncementDismiss={dismissConfessionalTvPrompt}
            externalAnnouncement={
              socialModuleUnavailableAnnouncement ??
              audienceInsightAnnouncement ??
              preAdAnnouncement
            }
            onExternalAnnouncementDismiss={
              socialModuleUnavailableAnnouncement
                ? () => setSocialModuleUnavailableAnnouncement(null)
                : audienceInsightAnnouncement
                  ? () => setAudienceInsightAnnouncement(null)
                  : handlePreAdAnnouncementDismiss
            }
            mainLogMaxVisible={gameTvLogRows}
            widePresentation={wideLayout}
            wideStatusHost={wideStatusHost}
            houseFeedEnabled={settings.gameUX.houseFeed}
            rosterLogLauncher={responsiveGameLayout.rosterHeaderMode === 'persistent'}
            occupancyChip={rosterOccupancyChip}
            audiencePreviewAction={voxAudiencePreviewAction}
            audiencePreviewReveal={
              voxAudiencePreviewReveal
                ? { ...voxAudiencePreviewReveal, onComplete: handleVoxAudiencePreviewComplete }
                : null
            }
          />
        ) : showVoteResults && !voxFinalThreeCeremony.active ? (
          <TvZone
            key={game.gameId}
            voteResultsReveal={{
              nominees: voteResultsTallies,
              resultMode: game.voteResultsMode,
              evictee: voteResultsEvictee,
              evicteeIds: voteResultsEvicteeIds,
              onTiebreakerRequired: handleTiebreakerRequired,
              publicTiebreak: publicEvictionTiebreak,
              onPublicTiebreakResolved: handlePublicEvictionTiebreakResolved,
              onDone: handleVoteResultsDone,
            }}
            keepVoteSpotlightForVerdict={
              !game.awaitingVoteDeductionPrompt &&
              game.players.some((player) => player.id === game.pendingEviction?.evicteeId)
            }
            priorityAnnouncement={confessionalTvAnnouncement}
            onPriorityAnnouncementDismiss={dismissConfessionalTvPrompt}
            externalAnnouncement={
              socialModuleUnavailableAnnouncement ??
              audienceInsightAnnouncement ??
              preAdAnnouncement
            }
            onExternalAnnouncementDismiss={
              socialModuleUnavailableAnnouncement
                ? () => setSocialModuleUnavailableAnnouncement(null)
                : audienceInsightAnnouncement
                  ? () => setAudienceInsightAnnouncement(null)
                  : handlePreAdAnnouncementDismiss
            }
            mainLogMaxVisible={gameTvLogRows}
            widePresentation={wideLayout}
            wideStatusHost={wideStatusHost}
            houseFeedEnabled={settings.gameUX.houseFeed}
            rosterLogLauncher={responsiveGameLayout.rosterHeaderMode === 'persistent'}
            occupancyChip={rosterOccupancyChip}
            audiencePreviewAction={voxAudiencePreviewAction}
            audiencePreviewReveal={
              voxAudiencePreviewReveal
                ? { ...voxAudiencePreviewReveal, onComplete: handleVoxAudiencePreviewComplete }
                : null
            }
          />
        ) : (
          <TvZone
            key={game.gameId}
            onSocialCueHostChange={setSocialCueHost}
            playOwnedExternally={
              finalPowerBattleIntroActive ||
              finalThreeBlockRevealActive ||
              spectatorF3Part1Active ||
              spectatorF3Part2Active ||
              spectatorF3Active ||
              voxFinalThreeCeremony.active
            }
            competitionStarting={competitionStarting}
            ambushPresentationBlocked={showReplacementCeremony || safetySavePresentationActive}
            viewportMessageOverride={
              showBattleBackOverlay
                ? 'Back 2 the Game is in progress. The return showdown is underway.'
                : democraciaVoteRecorded
                  ? 'Vote recorded. Press Play to reveal the results.'
                  : safetySavePresentationActive
                    ? 'The Safety Ceremony is underway. ⚡'
                    : null
            }
            priorityAnnouncement={tribunalInvitationAnnouncement ?? confessionalTvAnnouncement}
            onPriorityAnnouncementDismiss={
              tribunalInvitationAnnouncement ? undefined : dismissConfessionalTvPrompt
            }
            onTribunalInvitationChoice={(choice) => dispatch(chooseTribunalInvitation(choice))}
            externalAnnouncement={
              socialModuleUnavailableAnnouncement ??
              battleBackReturnAnnouncement ??
              aiTiebreakAnnouncement ??
              postVoteAnnouncement ??
              publicSaveResultAnnouncement ??
              audienceInsightAnnouncement ??
              preAdAnnouncement
            }
            voteSpotlightVerdict={
              postVoteAnnouncement?.keepInSpotlight ? postVoteAnnouncement : null
            }
            onExternalAnnouncementDismiss={
              socialModuleUnavailableAnnouncement
                ? () => setSocialModuleUnavailableAnnouncement(null)
                : battleBackReturnAnnouncement
                  ? handleBattleBackReturnAnnouncementDismiss
                  : aiTiebreakAnnouncement
                    ? handleAiTiebreakAnnouncementDismiss
                    : postVoteAnnouncement
                      ? handlePostVoteAnnouncementDismiss
                      : publicSaveResultAnnouncement
                        ? handlePublicSaveResultDismiss
                        : audienceInsightAnnouncement
                          ? () => setAudienceInsightAnnouncement(null)
                          : handlePreAdAnnouncementDismiss
            }
            mainLogMaxVisible={gameTvLogRows}
            widePresentation={wideLayout}
            wideStatusHost={wideStatusHost}
            houseFeedEnabled={settings.gameUX.houseFeed}
            rosterLogLauncher={responsiveGameLayout.rosterHeaderMode === 'persistent'}
            occupancyChip={rosterOccupancyChip}
            audiencePreviewAction={voxAudiencePreviewAction}
            audiencePreviewReveal={
              voxAudiencePreviewReveal
                ? { ...voxAudiencePreviewReveal, onComplete: handleVoxAudiencePreviewComplete }
                : null
            }
          />
        )}

        {/* ── Outgoing LOH ineligibility warning ──────────────────────────── */}
        {responsiveGameLayout.debugEnabled && (
          <output className="game-screen__layout-debug" aria-live="polite">
            {responsiveGameLayout.debugLabel}
          </output>
        )}

        {showOutgoingHohWarning && (
          <div
            className="tv-binary-modal"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="outgoing-hoh-title"
          >
            <div className="tv-binary-modal__card">
              <header className="tv-binary-modal__header">
                <h2 className="tv-binary-modal__title" id="outgoing-hoh-title">
                  👑 LOH Competition
                </h2>
                <p className="tv-binary-modal__subtitle">
                  {isCupidArrowActive(game)
                    ? `As the outgoing LOH pair, you and ${game.players.find((player) => player.id === getCupidPartnerId(game, humanPlayer?.id))?.name ?? 'your partner'} are not eligible to compete.`
                    : 'As outgoing LOH, you are not eligible to compete.'}
                </p>
              </header>
              <div className="tv-binary-modal__body">
                <button
                  className="tv-binary-modal__option tv-binary-modal__option--yes"
                  onClick={() => setOutgoingHohWarningDismissedWeek(game.week)}
                  type="button"
                >
                  Got it
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ── Human LOH nomination modal (single multi-select step) ──────── */}
        {showNominationsModal && (
          <TvMultiSelectModal
            title="Nomination Ceremony"
            subtitle={
              game.doubleEviction?.weekActive
                ? `${humanPlayer?.name}, choose THREE players to nominate — Double Elimination tonight!`
                : isCupidArrowActive(game)
                  ? `${humanPlayer?.name}, choose two pairs to nominate for elimination.`
                  : `${humanPlayer?.name}, choose two players to nominate for elimination.`
            }
            options={nomineeOptions}
            maxSelect={game.doubleEviction?.weekActive ? 3 : 2}
            onConfirm={handleCommitNominees}
            autoNomineeId={canUsePublicNomineeRule ? autoNomineeOptionId : undefined}
            autoNomineeLabel={autoNomineeLabel}
          />
        )}

        {showSurveyevalVoteModal && (
          <TvDecisionModal
            title="Live Elimination Vote"
            subtitle={`${humanPlayer?.name}, select the synthetic player you want removed from the board.`}
            options={surveyevalVoteOptions}
            onSelect={(playerId) => dispatch(submitHumanVote(playerId))}
            danger
            confirmLabel="Lock vote"
            stingerMessage="VOTE RECORDED"
          />
        )}

        {/* ── Nomination ceremony — spotlight cutout with ❓ badges ─────────── */}
        {/* Shown for BOTH human LOH (deferred commit) and AI LOH (already committed). */}
        {shouldShowNominationCeremony && (
          <CeremonyOverlay
            actorIds={nomAnimPlayers.map((p) => p.id)}
            tiles={[]}
            layoutSignal={responsiveGameLayout.revision}
            resolveTiles={() => {
              const sourceId = isVoxPopuli ? null : lohCeremonyTileId
              const sourceRect = sourceId ? getTileRect(sourceId) : null
              return [
                ...(sourceRect
                  ? [
                      {
                        rect: sourceRect,
                        glowTone: 'gold' as const,
                      },
                    ]
                  : []),
                ...nomAnimPlayers.map((p) => {
                  const isAutoNominee =
                    nominationLabels[p.id] === 'Last in LOH Comp' ||
                    nominationLabels[p.id] === 'Automatic — Last Place'
                  return {
                    rect: getTileRect(p.id),
                    badge: '❓',
                    badgeImageSrc: NOMINATION_BADGE_SRC,
                    label: nominationLabels[p.id],
                    glowTone: 'danger' as const,
                    badgeStart:
                      isVoxPopuli || isAutoNominee || !sourceRect
                        ? ('center' as const)
                        : sourceRect,
                    badgeLabel: `${p.name} nominated`,
                  }
                }),
              ]
            }}
            caption={
              nomAnimPlayers.length === 1
                ? `${nomAnimPlayers[0].name} has been nominated`
                : nomAnimPlayers.length >= 3
                  ? `${nomAnimPlayers.map((n) => n.name).join(', ')} have been nominated`
                  : `${nomAnimPlayers.map((n) => n.name).join(' & ')} have been nominated`
            }
            subtitle={
              isVoxPopuli
                ? '🗳️ The secret nominations have been counted'
                : nominationLabels[nomAnimPlayers[nomAnimPlayers.length - 1]?.id ?? ''] ===
                    'Last in LOH Comp'
                  ? '🎯 Nominations are set — including the LOH comp last-place finisher'
                  : '🎯 Nominations are set'
            }
            onDone={showHumanNomAnim ? handleNomAnimDone : handleAiNomAnimDone}
            ariaLabel={`Nomination ceremony: ${nomAnimPlayers.map((n) => n.name).join(' and ')}`}
          />
        )}

        <ReplacementDecisionSequence
          sequence={replacementSequence}
          onRequestDecision={() => {
            replacementSequence.onDecisionPresented()
            navigate('/diary-room', {
              replace: true,
              state: {
                requiredConfessional: true,
                origin: '/game',
                cinematicCeremony: {
                  gameId: game.gameId ?? `season-${game.season}`,
                  week: game.week,
                  receiptCount: replacementSequence.decisionReceiptCount,
                },
              },
            })
          }}
        >
          {/* ── Human POS holder Yes/No decision ────────────────────────────── */}
          {showPovDecisionModal && (
            <TvBinaryDecisionModal
              title={specialVetoName ?? 'Power of Safety Ceremony'}
              subtitle={
                activeSpecialVeto === 'vip'
                  ? `${humanPlayer?.name}, will you use Double Trouble? You may use it twice this ceremony.`
                  : activeSpecialVeto === 'diamond'
                    ? `${humanPlayer?.name}, will you use Halo Exchange and name the replacement yourself?`
                    : activeSpecialVeto === 'coup'
                      ? `${humanPlayer?.name}, will you use Detox and replace both nominees yourself?`
                      : `${humanPlayer?.name}, will you use the Power of Safety?`
              }
              yesLabel={
                activeSpecialVeto === 'vip'
                  ? '👑 Yes — use Double Trouble'
                  : activeSpecialVeto === 'diamond'
                    ? '😇 Yes — use Halo Exchange'
                    : activeSpecialVeto === 'coup'
                      ? '⚡ Yes — use Detox'
                      : '✅ Yes — use the Power'
              }
              noLabel={
                activeSpecialVeto === 'vip'
                  ? '❌ No — leave the block as is'
                  : activeSpecialVeto === 'diamond'
                    ? '❌ No — leave nominations the same'
                    : activeSpecialVeto === 'coup'
                      ? '❌ No — keep both nominees up'
                      : '❌ No — keep nominations the same'
              }
              onYes={() => dispatch(submitPovDecision(true))}
              onNo={() => dispatch(submitPovDecision(false))}
            />
          )}

          {showVipSecondUseModal && (
            <TvBinaryDecisionModal
              title="Double Trouble"
              subtitle={`${humanPlayer?.name}, would you like to use Double Trouble a second time?`}
              yesLabel="👑 Yes — save another nominee"
              noLabel="❌ No — keep nominations as they are"
              onYes={() => dispatch(submitVipSecondUseDecision(true))}
              onNo={() => dispatch(submitVipSecondUseDecision(false))}
            />
          )}

          {/* ── Human POS holder picks who to save ──────────────────────────── */}
          {showPovSaveModal && (
            <TvDecisionModal
              title={
                game.specialVeto?.awaitingVipSecondSaveTarget
                  ? 'Double Trouble — Second Save'
                  : specialVetoName
                    ? `${specialVetoName} — Save a Nominee`
                    : 'Power of Safety — Save a Nominee'
              }
              subtitle={
                activeSpecialVeto === 'diamond'
                  ? `${humanPlayer?.name}, choose one nominee to save with Halo Exchange.`
                  : activeSpecialVeto === 'spotlight'
                    ? `${humanPlayer?.name}, Force Majeure must be used. Choose a nominee to save.`
                    : game.specialVeto?.awaitingVipSecondSaveTarget
                      ? `${humanPlayer?.name}, choose the second nominee to save with Double Trouble.`
                      : `${humanPlayer?.name}, choose which nominee to save.`
              }
              options={povSaveOptions}
              onSelect={handlePovSaveTarget}
              stingerMessage={
                activeSpecialVeto === 'vip'
                  ? 'DOUBLE TROUBLE'
                  : activeSpecialVeto === 'diamond'
                    ? 'HALO EXCHANGE'
                    : activeSpecialVeto === 'coup'
                      ? 'DETOX'
                      : activeSpecialVeto === 'spotlight'
                        ? 'FORCE MAJEURE'
                        : 'SAFETY USED'
              }
            />
          )}

          {/* ── Human LOH replacement picker ────────────────────────────────── */}
          {showReplacementModal && (
            <TvDecisionModal
              title="Name a Backup Nominee"
              subtitle={`${humanPlayer?.name}, you must name a backup nominee.`}
              options={replacementOptions}
              onSelect={handleReplacementNominee}
              stingerMessage="NOMINATIONS SET"
            />
          )}

          {showDiamondReplacementModal && (
            <TvDecisionModal
              title="Halo Exchange — Name the Replacement"
              subtitle={`${humanPlayer?.name}, choose the backup nominee.`}
              options={holderReplacementOptions}
              onSelect={handleDiamondReplacementNominee}
              stingerMessage="HALO EXCHANGE"
            />
          )}

          {showCoupReplacementModal && (
            <TvDecisionModal
              title="Detox — Name Replacement Nominees"
              subtitle={
                game.specialVeto?.awaitingCoupReplacement1
                  ? `${humanPlayer?.name}, choose the first backup nominee.`
                  : `${humanPlayer?.name}, choose the second backup nominee.`
              }
              options={coupReplacementOptions}
              onSelect={(id) => dispatch(submitCoupReplacement(id))}
              stingerMessage="DETOX"
            />
          )}
        </ReplacementDecisionSequence>
        {/* ── Democracia vote modal ──────────────────────────────────────────── */}
        {showDemocraciaVoteModal && (
          <TvDecisionModal
            title="🗳️ Democracia — Cast Your Vote"
            subtitle={`${humanPlayer?.name}, vote for the hubmate you want to become Leader of the Hub. You cannot vote for yourself.`}
            options={democraciaVoteOptions}
            onSelect={(id) => dispatch(submitDemocraciaVote(id))}
          />
        )}

        {/* ── Co-LOH nomination modal ────────────────────────────────────────── */}
        {showCoLohNominationModal && humanCoLohId && (
          <TvDecisionModal
            title="Co-LOH Nomination"
            subtitle={`${humanPlayer?.name}, as co-Leader of the Hub, nominate one hubmate for elimination. You cannot nominate yourself or the other co-LOH.`}
            options={coLohNomOptions}
            onSelect={(id) =>
              dispatch(submitCoLohNomination({ coLohId: humanCoLohId, nomineeId: id }))
            }
            danger
            stingerMessage="NOMINATION LOCKED IN"
          />
        )}

        {/* ── Final 4 plea chat overlay (all players) ─────────────────────── */}
        {finalThreeBlockRevealActive && finalThreeBlockPlayer && (
          <FinalThreeBlockReveal
            blockPlayer={finalThreeBlockPlayer}
            competitors={finalThreeBlockCompetitors}
            mode={isVoxPopuli ? 'vox_populi' : 'classic'}
          />
        )}

        {finalPowerBattleIntroActive && (
          <FinalPowerBattleIntro
            finalists={alivePlayers}
            mode={isVoxPopuli ? 'vox_populi' : 'classic'}
          />
        )}

        {/* ── Final 4 plea chat overlay (all players) ─────────────────────── */}
        {showFinal4Chat && (
          <ChatOverlay
            lines={final4PleaLines}
            skippable
            skipToCompletion={humanIsPosHolder}
            skipLabel={humanIsPosHolder ? 'Skip to decision' : 'Skip'}
            backdropVariant="finale-elimination"
            header={{
              title: 'Final 4 🏡',
              subtitle: humanIsPosHolder
                ? 'Hear the pleas, then make your choice in front of the Hub.'
                : 'Hear from the nominees before the vote.',
            }}
            avatarRenderer={(player) => (
              <PlayerAvatar player={player} size="sm" showEvictedStyle={false} />
            )}
            onComplete={handleFinal4PleaComplete}
            completionContent={
              showFinal4PublicVote ? (
                <Final4PublicVotePanel
                  nominees={final4Options}
                  onSelect={(id) => {
                    const before = store.getState().game
                    dispatch(finalizeFinal4Eviction(id))
                    if (store.getState().game !== before) {
                      playDecisionHaptic(store.getState().settings.gameUX.useHaptics)
                    }
                  }}
                />
              ) : undefined
            }
            ariaLabel="Final 4 plea chat"
          />
        )}

        {/* ── Final 4 eviction announcement overlay ────────────────────────── */}
        {showFinal4AnnounceChat && (
          <ChatOverlay
            lines={final4AnnounceLines}
            skippable
            backdropVariant="finale-elimination"
            header={{ title: 'Final 4 🚪', subtitle: 'The decision has been made.' }}
            avatarRenderer={(player) => (
              <PlayerAvatar player={player} size="sm" showEvictedStyle={false} />
            )}
            onComplete={handleFinal4AnnounceComplete}
            ariaLabel="Final 4 elimination announcement"
          />
        )}

        {/* ── Final 3 eviction fallback (human Final Power holder) ────────── */}
        {showFinal3Modal && !showFinal3Ceremony && (
          <TvDecisionModal
            title="Final Power Decision"
            subtitle={`${humanPlayer?.name}, you hold the power to set the Final Two.`}
            options={final3Options}
            onSelect={(id) => dispatch(finalizeFinal3Eviction(id))}
            danger
            stingerMessage="VOTE RECORDED"
          />
        )}

        {/* ── Final 3 Ceremony (AI LOH: coronation → pleas → eviction) ────── */}
        {showFinal3Ceremony && (
          <Final3Ceremony onPlayAvailabilityChange={handleFinalThreeCeremonyPlayAvailability} />
        )}

        {voxFinalThreeCeremony.sceneProps && (
          <VoxFinalThreeCeremony
            key={voxFinalThreeCeremony.sceneProps.sceneId}
            {...voxFinalThreeCeremony.sceneProps}
          />
        )}

        {showVoxFinalThreeAppeal && humanPlayer && !voxFinalThreeCeremony.active && (
          <VoxFinalThreeAppeal
            player={humanPlayer}
            onSelect={(appeal) => dispatch(submitVoxFinalThreeAppeal(appeal))}
          />
        )}

        {/* ── Jury phase reveal: cinematic full-screen overlay ──────────────── */}
        <JuryPhaseRevealOverlay
          open={game.phase === 'jury_announcement'}
          jurors={tribunalPlayers}
          onEnterVote={handleEnterJuryVote}
        />

        {/* ── MinigameHost (challenge flow) ────────────────────────────────── */}
        {showMinigameHost && pendingChallenge && (
          <MinigameHost
            key={pendingChallenge.id}
            game={pendingChallenge.game}
            gameOptions={{
              // The host uses this ID as the lifecycle boundary. It must be
              // distinct even when the configured game key intentionally
              // repeats for LOH, POS, or a later week.
              sessionId: pendingChallenge.id,
              seed: pendingChallenge.seed,
              // Use the prize type stored on the pending challenge (set at creation time
              // from game.phase). This is stable even if game.phase changes later.
              // Fall back to deriving from current game.phase for backward compatibility.
              prizeType: pendingChallenge.prizeType ?? (game.phase === 'pos_comp' ? 'POS' : 'LOH'),
              competitionTitle:
                game.phase === 'loh_comp' ? getVoxCompetitionTitle(game) : undefined,
              // Keep vote-changing Battery Low cells out of incompatible formats.
              voteEffectsEnabled:
                (game.phase === 'loh_comp' || game.phase === 'pos_comp') &&
                game.mode !== 'survival' &&
                game.voxPopuli?.status !== 'active' &&
                game.cupidArrow?.status !== 'active' &&
                game.doubleEviction?.weekActive !== true,
            }}
            onPhaseChange={handleMinigameHostPhaseChange}
            onMusicVariantChange={handleMinigameMusicVariantChange}
            onOpenPremiumMarketplace={
              isPracticeDayRuntime
                ? undefined
                : (competitionReturn) =>
                    navigate('/store', { state: { competitionReturn, shelf: 'all-access' } })
            }
            competitionRetry={{
              enabled: competitionRetryInResultsEnabled,
              pending: adPending,
              message: competitionRetryMessage ?? adAvailabilityMessage,
              onConfigureAds: () => navigate('/player-privacy', { state: { returnTo: '/game' } }),
              onWatch: (onReward) => {
                if (adPending) return
                const state = storeRef.current.getState()
                if (!canShowAd('competition_retry', state, { isFinal3Week })) {
                  setCompetitionRetryMessage(
                    getAdAvailabilityMessage() ?? 'Ad rewards are unavailable right now.'
                  )
                  return
                }
                setCompetitionRetryMessage(null)
                setAdPending(true)
                let rewarded = false
                const requested = showRewarded(
                  'competition_retry',
                  state,
                  dispatch,
                  () => {
                    rewarded = true
                    if (import.meta.env.DEV) {
                      console.log('[ads] competition_retry reward granted in minigame results')
                    }
                    onReward()
                    setAdPending(false)
                  },
                  {
                    isFinal3Week,
                    onDismissed: () => {
                      setAdPending(false)
                      if (!rewarded)
                        setCompetitionRetryMessage(
                          getAdAvailabilityMessage() ??
                            'The ad did not complete. You can try again or continue with this result.'
                        )
                    },
                  }
                )
                if (!requested) {
                  setAdPending(false)
                  setCompetitionRetryMessage(
                    getAdAvailabilityMessage() ??
                      'An ad is unavailable right now. You can try again or continue with this result.'
                  )
                }
              },
            }}
            aiRuntime={pendingChallenge.aiRuntime}
            quickTapAiTuning={pendingChallenge.quickTapAiTuning ?? LEGACY_QUICK_TAP_AI_TUNING}
            participants={pendingChallenge.participants.map((id): MinigameParticipant => {
              const player = game.players.find((p) => p.id === id)
              const aiScore = pendingChallenge.aiScores[id] ?? 0
              return {
                id,
                name: player?.name ?? id,
                isHuman: !!player?.isUser,
                avatar:
                  pendingChallenge.game.key === 'lastLight' &&
                  player &&
                  !getProfilePhotoAvatarId(player.avatar)
                    ? resolveAvatar(player)
                    : player?.avatar,
                competitionProfile: pendingChallenge.aiRuntime
                  ? runtimeCompetitionProfile(
                      pendingChallenge.aiRuntime,
                      id,
                      player?.competitionProfile,
                      pendingChallenge.game.key
                    )
                  : undefined,
                precomputedScore: aiScore,
                previousPR: player?.stats?.gamePRs?.[pendingChallenge.game.key] ?? null,
              }
            })}
            onDone={handleChallengeDone}
          />
        )}

        {/* ── Native LOH/POS minigame overlays (routed by session key) ────────── */}
        {showQuickTapRace && pendingMinigame && (
          <QuickTapRace session={pendingMinigame} players={game.players} />
        )}
        {showPressurePlank && pendingMinigame && (
          <PressurePlank session={pendingMinigame} players={game.players} />
        )}

        {/* ── BullseyeBlitz minigame overlay ───────────────────────────────── */}
        {showBullseyeBlitz && pendingMinigame && (
          <BullseyeBlitz session={pendingMinigame} players={game.players} />
        )}

        {/* ── TravelingDots minigame overlay ───────────────────────────────── */}
        {showTravelingDots && pendingMinigame && (
          <TravelingDots session={pendingMinigame} players={game.players} />
        )}

        {/* ── Winner tile lift — LOH / POS result without coordinate-space cutouts ── */}
        {pendingFinalThreeTransition && (
          <FinaleQualifierTransition
            key={pendingFinalThreeTransition.runId}
            onComplete={handleFinalThreeTransitionDone}
          />
        )}
        {showWinnerCeremony && pendingWinnerCeremony && (
          <WinnerTileLiftAnimation
            key={`${presentationRunKey}:winner:${pendingWinnerCeremony.targetIds.join(',')}`}
            targetIds={pendingWinnerCeremony.targetIds}
            voxLastPlaceId={pendingWinnerCeremony.voxLastPlaceId}
            tiles={pendingWinnerCeremony.tiles}
            caption={pendingWinnerCeremony.caption}
            subtitle={pendingWinnerCeremony.subtitle}
            onDone={handleWinnerCeremonyDone}
            ariaLabel={pendingWinnerCeremony.ariaLabel}
            resolveTarget={getCeremonyTileElement}
          />
        )}

        {/* ── CeremonyOverlay — advance()-picked LOH winner (outgoing LOH) ──── */}
        {/* When the human was outgoing LOH and skipped the minigame, advance()    */}
        {/* picks the winner directly. This overlay shows the 👑 ceremony.         */}
        {showAdvanceHohCeremony && game.lohId && (
          <CeremonyOverlay
            tiles={[]}
            layoutSignal={responsiveGameLayout.revision}
            resolveTiles={() => {
              const winnerId = game.lohId!
              return expandCupidIds(game, [winnerId]).map((roleWinnerId) => {
                const winnerPlayer = game.players.find((p) => p.id === roleWinnerId)
                return {
                  rect: getTileRect(roleWinnerId),
                  badge: isVoxFinalFour ? '🏆' : isVoxPopuli ? '🛡️' : '👑',
                  badgeImageSrc: isVoxPopuli ? undefined : LOH_BADGE_SRC,
                  badgeVariant:
                    !isVoxPopuli && isCupidArrowActive(game) ? ('cupid-kiss' as const) : undefined,
                  badgeStart: 'center' as const,
                  badgeLabel: `${winnerPlayer?.name ?? roleWinnerId} wins ${
                    isVoxFinalFour
                      ? 'the Final 4 competition'
                      : isVoxPopuli
                        ? 'immunity'
                        : 'Leader of the Hub'
                  }`,
                }
              })
            }}
            caption={`${expandCupidIds(game, [game.lohId])
              .map((id) => game.players.find((player) => player.id === id)?.name)
              .filter(Boolean)
              .join(' & ')} ${!isVoxPopuli && isCupidArrowActive(game) ? 'win' : 'wins'} ${
              isVoxFinalFour
                ? 'the Final 4 competition!'
                : isVoxPopuli
                  ? 'immunity!'
                  : 'Leader of the Hub!'
            }`}
            subtitle={
              isVoxFinalFour ? '🏆 NO IMMUNITY AWARDED' : isVoxPopuli ? '🛡️ IMMUNE TODAY' : '👑'
            }
            onDone={handleAdvanceHohCeremonyDone}
            ariaLabel={`${game.players.find((p) => p.id === game.lohId)?.name ?? 'A player'} wins ${
              isVoxFinalFour
                ? 'the Final 4 competition'
                : isVoxPopuli
                  ? 'immunity'
                  : 'Leader of the Hub'
            }`}
          />
        )}

        {/* ── CeremonyOverlay — Replacement nominee (human LOH deferred) ──── */}
        {pendingReplacementCeremony && (
          <CeremonyOverlay
            tiles={[]}
            layoutSignal={responsiveGameLayout.revision}
            resolveTiles={pendingReplacementCeremony.resolveTiles}
            caption={pendingReplacementCeremony.caption}
            subtitle={pendingReplacementCeremony.subtitle}
            onDone={handleReplacementCeremonyDone}
            ariaLabel={pendingReplacementCeremony.caption}
            badgeOnly={compactVipBadges}
            showDim={!compactVipBadges}
            showCaption={!compactVipBadges}
          />
        )}

        {/* ── CeremonyOverlay — AI replacement nominee animation ─────────── */}
        {/* Only the replacement nominee (last in nomineeIds, pushed by store) gets */}
        {/* a badge. The badge flies from the LOH tile → replacement tile.          */}
        {showAiReplacementAnim && activeReplacementAnimationTargetIds.length > 0 && (
          <CeremonyOverlay
            replacementOutcome={
              replacementSequence.handled ? undefined : (replacementOutcome ?? undefined)
            }
            tiles={[]}
            layoutSignal={responsiveGameLayout.revision}
            resolveTiles={() => {
              const replacementId = activeReplacementAnimationTargetIds[0]
              const sourceId = replacementOutcome
                ? replacementOutcome.chooserId
                : isVoxPopuli
                  ? null
                  : game.specialVeto?.activeType === 'diamond'
                    ? game.posWinnerId
                    : game.lohId
              const sourceRect = sourceId ? getTileRect(sourceId) : null
              const replacementIds = replacementOutcome
                ? replacementOutcome.replacementIds
                : isVoxPopuli
                  ? activeReplacementAnimationTargetIds
                  : expandCupidIds(game, [replacementId])
              const sourceIsDistinct =
                sourceRect != null && sourceId != null && sourceId !== replacementId
              return [
                ...(sourceIsDistinct
                  ? [
                      {
                        rect: sourceRect,
                        glowTone: 'gold' as const,
                      },
                    ]
                  : []),
                ...replacementIds.map((id) => ({
                  rect: getTileRect(id),
                  badge: '❓',
                  badgeImageSrc: NOMINATION_BADGE_SRC,
                  badgeStart: sourceIsDistinct ? sourceRect : ('center' as const),
                  badgeLabel: isVoxPopuli
                    ? `${game.players.find((player) => player.id === id)?.name ?? id}, next-highest secret ballot with ${game.voxPopuli?.nominationVoteCounts[id] ?? 0} votes`
                    : `${game.players.find((player) => player.id === id)?.name ?? id} named backup nominee`,
                  glowTone: 'danger' as const,
                })),
              ]
            }}
            caption={
              isVoxPopuli
                ? `${activeReplacementAnimationTargetIds
                    .map((id) => {
                      const name = game.players.find((player) => player.id === id)?.name ?? id
                      const votes = game.voxPopuli?.nominationVoteCounts[id] ?? 0
                      return `${name} (${votes} vote${votes === 1 ? '' : 's'})`
                    })
                    .join(' & ')} ${
                    activeReplacementAnimationTargetIds.length === 1 ? 'joins' : 'join'
                  } the block`
                : 'Backup nominee named'
            }
            subtitle={
              isVoxPopuli
                ? 'Next-highest secret-ballot rank'
                : game.specialVeto?.activeType === 'diamond'
                  ? '😇 Halo Exchange names the backup nominee'
                  : '🎯 Nominations are set'
            }
            onDone={handleAiReplacementDone}
            ariaLabel="Backup nominee ceremony"
            badgeOnly={compactVipBadges}
            showDim={!compactVipBadges}
            showCaption={!compactVipBadges}
          />
        )}

        {showPublicSaveCeremony && pendingPublicSaveResult && (
          <CeremonyOverlay
            tiles={[]}
            layoutSignal={responsiveGameLayout.revision}
            resolveTiles={() =>
              expandCupidIds(game, [pendingPublicSaveResult.savedId]).map((savedId) => ({
                rect: getTileRect(savedId),
                badge: '❓',
                badgeImageSrc: NOMINATION_BADGE_SRC,
                badgeLabel: `${game.players.find((player) => player.id === savedId)?.name ?? 'A player'} public save extraction`,
                badgeMotion: 'extract' as const,
                glowTone: 'success' as const,
              }))
            }
            caption={`${expandCupidIds(game, [pendingPublicSaveResult.savedId])
              .map((id) => game.players.find((player) => player.id === id)?.name)
              .filter(Boolean)
              .join(' & ')} ${isCupidArrowActive(game) ? 'are' : 'is'} safe!`}
            onDone={handlePublicSaveCeremonyDone}
            ariaLabel={`Public save ceremony: ${expandCupidIds(game, [
              pendingPublicSaveResult.savedId,
            ])
              .map((id) => game.players.find((player) => player.id === id)?.name)
              .filter(Boolean)
              .join(' and ')} ${isCupidArrowActive(game) ? 'are' : 'is'} safe`}
            showDim={false}
            showCaption={false}
            badgeOnly={compactVipBadges}
          />
        )}

        {/* ── CeremonyOverlay — POS save ceremony (human POS holder) ────── */}
        {showSaveCeremony && pendingSaveCeremony && (
          <CeremonyOverlay
            actorIds={expandCupidIds(game, [pendingSaveCeremony.savedId])}
            tiles={[]}
            layoutSignal={responsiveGameLayout.revision}
            resolveTiles={pendingSaveCeremony.resolveTiles}
            caption={pendingSaveCeremony.caption}
            subtitle={pendingSaveCeremony.subtitle}
            onDone={handleSaveCeremonyDone}
            ariaLabel={pendingSaveCeremony.caption}
            showDim={!showReplacementCeremony}
            showCaption={!showReplacementCeremony}
            announce={!showReplacementCeremony}
            hiddenGlowTones={showReplacementCeremony ? ['gold'] : []}
          />
        )}

        {/* ── PR 3: voteDeduction Big Eye offer (overlays results popup) ───── */}
        {showVoteDeductionOffer && (
          <TvBinaryDecisionModal
            title="📺 The Big Eye — Secret Power"
            subtitle={`${humanPlayer?.name}, you have a stored Vote Deduction power. Use it to remove 1 vote cast against you?`}
            yesLabel="🪄 Yes — remove 1 vote"
            noLabel="❌ No — keep results as they are"
            onYes={handleVoteDeductionAccept}
            onNo={handleVoteDeductionDecline}
          />
        )}

        {/* ── AI double-eviction tie-break choreography overlay ─────────────── */}
        {showAiSecondTieBreakOverlay && (
          <div
            className="tv-binary-modal"
            style={{ zIndex: 8600 }}
            role="status"
            aria-live="assertive"
            aria-label="LOH is breaking the tie"
          >
            <div className="tv-binary-modal__card">
              <header className="tv-binary-modal__header">
                <h2 className="tv-binary-modal__title">⚖️ It&rsquo;s a Tie!</h2>
                <p className="tv-binary-modal__subtitle">👑 LOH is breaking the tie&hellip;</p>
              </header>
            </div>
          </div>
        )}

        {/* ── Eviction cinematic (pendingEviction-driven, shared layout match-cut) ── */}
        <AnimatePresence onExitComplete={handleEvictionPresentationSettled}>
          {showEvictionSplash &&
            pendingEvictionPlayer &&
            (game.mode === 'survival' ? (
              <SurveyevalTileEvictionEffect
                key={`${presentationRunKey}:${pendingEvictionPlayer.id}`}
                evicteeId={pendingEvictionPlayer.id}
                onDone={handleEvictionSplashDone}
              />
            ) : (
              <SpotlightEvictionOverlay
                key={`${presentationRunKey}:${pendingEvictionPlayer.id}`}
                evictee={pendingEvictionPlayer}
                contextLabel={`Season ${game.season} · Day ${game.week}`}
                onDone={handleEvictionSplashDone}
                layoutId={`avatar-tile-${pendingEvictionPlayer.id}`}
                devSkip={import.meta.env.DEV || import.meta.env.CI === 'true'}
                soundtrackContinuation={voxFinalThreeCeremony.soundtrackContinuation}
              />
            ))}
        </AnimatePresence>
        <AnimatePresence>
          {dayStartShock && dayStartShockPlayer && (
            <DayStartShockPopup
              key={`${dayStartShock.templateId}-${dayStartShock.triggeredWeek}-${dayStartShock.source}`}
              player={dayStartShockPlayer}
              reason={dayStartShock.reason}
              onConfirm={handleDayStartShockConfirm}
            />
          )}
        </AnimatePresence>
        <AnimatePresence>
          {twinShockReveal && completedTwinShockIntroKey !== twinShockSequenceKey && (
            <TwinShockIntroCinematic
              landscape={wideLayout}
              key={`${presentationRunKey}:intro-${twinShockSequenceKey}`}
              reveal={twinShockReveal}
              onComplete={handleTwinShockIntroDone}
            />
          )}
          {twinShockReveal && (
            <TwinShockRevealOverlay
              key={`${presentationRunKey}:avatar-${twinShockSequenceKey}`}
              active={completedTwinShockIntroKey === twinShockSequenceKey}
              reveal={twinShockReveal}
              getTile={getCeremonyTileElement}
              onDone={handleTwinShockRevealDone}
            />
          )}
        </AnimatePresence>
        <SurvivorAchievementCelebration />

        {/* ── Back 2 the Game / Jury Return twist overlay ──────────────────── */}
        {showBattleBackOverlay && useBattleBackMinigame && (
          <div
            className="game-screen__battle-back-minigame"
            aria-label="Back 2 the Game competition"
          >
            <SeasonAiContext.Provider value={game.battleBack?.aiRuntime}>
              <Capitalization
                key={`${battleBackCandidateIds.join('-')}-bb-cap-${battleBackAttemptIndex}`}
                context="battleBack"
                participantIds={battleBackCandidateIds}
                participants={battleBackCapitalizationParticipants}
                seed={battleBackAttemptSeed}
                onFinish={(_value, _tiebreakerMs, completion) => {
                  handleBattleBackComplete(completion?.authoritativeWinnerId ?? null)
                }}
              />
            </SeasonAiContext.Provider>
          </div>
        )}
        {showBattleBackOverlay && !useBattleBackMinigame && (
          <SpectatorView
            key={`${battleBackCandidateIds.join('-')}-bb-${battleBackAttemptIndex}`}
            competitorIds={battleBackCandidateIds}
            variant={battleBackVariant}
            expectedWinnerId={battleBackWinnerId}
            roundLabel="Back 2 the Game"
            placement="fullscreen"
            onDone={() => handleBattleBackComplete()}
          />
        )}
        <ConfirmExitModal
          open={
            preJuryGameOver &&
            !waitingForEvictionRecap &&
            !shouldOpenRealityPreview &&
            !realityPreview?.isOpen
          }
          title="Your season is over"
          description={
            isVoxPopuli
              ? 'The audience eliminated you. You can keep watching the season as a spectator, return home, or begin a new season.'
              : 'You were eliminated before the Tribunal began, so you cannot return to the game or cast a finale vote.'
          }
          confirmLabel="Start New Season"
          cancelLabel={isVoxPopuli ? 'Keep Spectating' : 'Return Home'}
          secondaryLabel={isVoxPopuli ? 'Return Home' : undefined}
          onConfirm={handleStartNewSeason}
          onCancel={
            isVoxPopuli ? () => setSpectatingAfterElimination(true) : handlePreJuryReturnHome
          }
          onSecondary={isVoxPopuli ? handlePreJuryReturnHome : undefined}
        />

        {/* ── Public's Favorite Player voting overlay ───────────────────────── */}
        {isPublicModeEnabled(game.mode) && showFavoriteVoting && favoritePlayer && (
          <Suspense fallback={<PublicFavoriteLoading />}>
            <PublicFavoriteOverlay
              candidates={game.players.filter((p) =>
                (favoritePlayer.candidates ?? []).includes(p.id)
              )}
              seed={game.seed}
              awardAmount={favoritePlayer.awardAmount}
              onComplete={handleFavoriteComplete}
              onAudienceSurgeRequest={handleFavoriteAudienceSurgeRequest}
              onForecastAward={handleForecastAward}
              canBankEyeoleans={!isGuest && Boolean(activeProfileId)}
              forecastEventScope={game.gameId ?? `season-${game.season}-${game.seed}`}
            />
          </Suspense>
        )}

        {/* ── Social Phase Panel (human player actions) ────────────────────── */}
        {!FEATURE_SOCIAL_V2 && showSocialPanel && humanPlayer && (
          <SocialPanel actorId={humanPlayer.id} />
        )}

        {/* ── Social Phase Panel V2 (modal overlay skeleton) ───────────────── */}
        {isSocialModeEnabled(game.mode) && <SocialPanelV2 />}

        {/* ── Incoming interactions inbox ─────────────────────────────────── */}
        {isSocialModeEnabled(game.mode) && <IncomingInteractionsInbox />}

        {/* ── Social Summary Popup (shown after social phase ends) ─────────── */}
        {isSocialModeEnabled(game.mode) && socialSummaryOpen && <SocialSummaryPopup />}

        {/* ── Ad Prompts ───────────────────────────────────────────────────── */}
        {!deferConditionPromptsForPresentation && showVoteBreakdownPrompt && (
          <AdPrompt
            icon="🗳️"
            title="Peek Behind the Curtain?"
            description={
              voteBreakdownPromptIsPostEviction
                ? 'Watch a short ad to unlock the vote reveal showing who voted for whom after this live elimination.'
                : 'Watch a short ad to unlock the Confessional reveal showing who voted for whom after this live elimination.'
            }
            watchLabel="Watch Ad to Unlock Vote Reveal"
            skipLabel="Continue"
            onWatch={() => {
              if (adPending) return
              requestRewardedPrompt({
                placement: 'eviction_vote_breakdown',
                state: storeRef.current.getState(),
                dispatch,
                onReward: unlockVoteBreakdown,
                setPending: setAdPending,
              })
            }}
            onSkip={handleVoteBreakdownSkip}
            pending={adPending}
          />
        )}

        {!deferConditionPromptsForPresentation && showVoxNominationRevealPrompt && (
          <AdPrompt
            icon="🗳️"
            title="Reveal the Secret Ballots?"
            description="Watch a short ad to see which two hubmates every player nominated in the Confessional."
            watchLabel="Watch Ad to Reveal Nominations"
            skipLabel="Keep the Ballots Secret"
            onWatch={() => {
              if (adPending) return
              requestRewardedPrompt({
                placement: 'vox_nomination_breakdown',
                state: storeRef.current.getState(),
                dispatch,
                onReward: unlockVoxNominationReveal,
                setPending: setAdPending,
              })
            }}
            onSkip={declineVoxNominationReveal}
            pending={adPending}
          />
        )}

        {!deferConditionPromptsForPresentation &&
          showVoxAudiencePreviewPrompt &&
          voxAudiencePreviewWindow && (
            <AdPrompt
              icon="📡"
              title="See How the Vote Is Going?"
              description="Watch a short ad to see how the audience has voted so far. If the numbers look dangerous, there is still time to change the story before the vote closes."
              watchLabel="Show Me the Vote"
              skipLabel="Not Yet"
              onWatch={() => {
                if (adPending) return
                requestRewardedPrompt({
                  placement: 'vox_audience_preview',
                  state: storeRef.current.getState(),
                  dispatch,
                  onReward: unlockVoxAudiencePreview,
                  setPending: setAdPending,
                })
              }}
              onSkip={() => {
                setShowVoxAudiencePreviewPrompt(false)
                setAdPending(false)
              }}
              pending={adPending}
            />
          )}

        {!deferConditionPromptsForPresentation && postEvictionVoteBreakdown && (
          <div
            className="ad-prompt__backdrop"
            role="dialog"
            aria-modal="true"
            aria-label="Vote Breakdown"
          >
            <div className="ad-prompt__card game-screen__vote-breakdown-card">
              <div className="game-screen__vote-breakdown-header">
                <span className="game-screen__vote-breakdown-eyebrow">Vote Breakdown</span>
                <strong>Who voted for whom</strong>
              </div>
              <div
                className="game-screen__vote-breakdown-table"
                role="table"
                aria-label="Elimination vote breakdown"
              >
                {postEvictionVoteBreakdownRows.map((row) => (
                  <div key={row.voterKey} className="game-screen__vote-breakdown-row" role="row">
                    <span className="game-screen__vote-breakdown-cell" role="cell">
                      {row.voterName}
                    </span>
                    <span className="game-screen__vote-breakdown-arrow" aria-hidden="true">
                      →
                    </span>
                    <span
                      className="game-screen__vote-breakdown-cell game-screen__vote-breakdown-cell--target"
                      role="cell"
                    >
                      {row.targetName}
                    </span>
                  </div>
                ))}
              </div>
              <div className="game-screen__vote-breakdown-actions">
                <button
                  type="button"
                  className="ad-prompt__btn ad-prompt__btn--watch"
                  onClick={() => setPostEvictionVoteBreakdown(null)}
                >
                  Continue
                </button>
              </div>
            </div>
          </div>
        )}

        {/* social_energy_recharge: rewarded prompt when energy hits 0 */}
        {!deferConditionPromptsForPresentation && showEnergyRechargePrompt && humanPlayer && (
          <AdPrompt
            icon="⚡"
            title="Out of Energy!"
            description={`Watch a short ad for +${SOCIAL_ENERGY_RECHARGE_REWARD} Social Energy for the rest of this game day.`}
            watchLabel={`Watch Ad for +${SOCIAL_ENERGY_RECHARGE_REWARD} Energy`}
            onWatch={() => {
              if (adPending) return
              requestRewardedPrompt({
                placement: 'social_energy_recharge',
                state: storeRef.current.getState(),
                dispatch,
                onReward: () => setShowEnergyRechargePrompt(false),
                setPending: setAdPending,
              })
            }}
            onSkip={() => setShowEnergyRechargePrompt(false)}
            pending={adPending}
          />
        )}

        {/* public_meter_audience_insight: insight only; never changes approval */}
        {!deferConditionPromptsForPresentation && showAudienceInsightPrompt && humanPlayer && (
          <AdPrompt
            icon="📊"
            title="Audience Focus Group"
            description={AUDIENCE_INSIGHT_PROMPT_DESCRIPTION}
            watchLabel="Watch Ad for Audience Insight"
            onWatch={() => {
              if (adPending) return
              requestRewardedPrompt({
                placement: 'public_meter_audience_insight',
                state: storeRef.current.getState(),
                dispatch,
                onReward: () => {
                  const latestState = storeRef.current.getState()
                  const profile = latestState.publicOpinion?.profiles?.[humanPlayer.id]
                  if (profile) {
                    const playerNames = Object.fromEntries(
                      latestState.game.players.map((player) => [player.id, player.name])
                    )
                    setAudienceInsightAnnouncement({
                      key: `audience_focus_group_${game.week}_${Date.now()}`,
                      title: 'FOCUS GROUP',
                      subtitle: buildAudienceInsight({
                        profile,
                        feed: latestState.publicOpinion?.feed ?? [],
                        playerId: humanPlayer.id,
                        playerNames,
                      }),
                      isLive: false,
                      autoDismissMs: 6500,
                    })
                  }
                  setShowAudienceInsightPrompt(false)
                },
                setPending: setAdPending,
              })
            }}
            onSkip={() => setShowAudienceInsightPrompt(false)}
            pending={adPending}
          />
        )}

        {!deferConditionPromptsForPresentation && battleBackRetryOfferWinnerId && (
          <AdPrompt
            icon="⚡"
            title="Second Chance?"
            description={`Watch a short ad to rerun Back 2 the Game before ${battleBackRetryOfferWinner?.name ?? 'the winner'} returns. Retries left: ${battleBackRetryLimit - battleBackRetryCount}.`}
            watchLabel="Watch Ad to Replay Back 2 the Game"
            skipLabel="Continue"
            onWatch={() => {
              if (adPending) return
              requestRewardedPrompt({
                placement: 'competition_retry',
                state: storeRef.current.getState(),
                dispatch,
                onReward: handleBattleBackRetryGranted,
                setPending: setAdPending,
                isFinal3Week,
              })
            }}
            onSkip={handleBattleBackRetryDeclined}
            pending={adPending}
          />
        )}

        {/* Every nonplaying Final Three role uses the same result-bound broadcast. */}
        {spectatorF3Part1Active && spectatorReactEnabled && (
          <FinalThreeCompetitionBroadcast
            key={`${presentationRunKey}:${spectatorF3Part1Key}`}
            part={1}
            competitorIds={spectatorF3Part1CompetitorIds}
            expectedWinnerId={f3Part1PredictedWinnerId ?? undefined}
            onPlayAvailabilityChange={setFinaleSpectatorPlayAvailable}
            onDone={handleSpectatorF3Part1Done}
          />
        )}
        {spectatorF3Part2Active && spectatorReactEnabled && (
          <FinalThreeCompetitionBroadcast
            key={`${presentationRunKey}:${spectatorF3Part2Key}`}
            part={2}
            competitorIds={spectatorF3Part2CompetitorIds}
            expectedWinnerId={f3Part2PredictedWinnerId ?? undefined}
            onPlayAvailabilityChange={setFinaleSpectatorPlayAvailable}
            onDone={handleSpectatorF3Part2Done}
          />
        )}
        {spectatorF3Active && spectatorReactEnabled && (
          <FinalThreeCompetitionBroadcast
            key={`${presentationRunKey}:${spectatorF3Key}`}
            part={3}
            competitorIds={spectatorF3CompetitorIds}
            expectedWinnerId={f3Part3PredictedWinnerId ?? undefined}
            onPlayAvailabilityChange={setFinaleSpectatorPlayAvailable}
            onDone={handleSpectatorF3Done}
          />
        )}

        {/* ── SpectatorView — legacy spectator:show event ───────────────────── */}
        {/* key forces a full remount when the competitor list or minigame changes,
          because useSpectatorSimulation initialises once per mount (see progressEngine). */}
        {spectatorLegacyPayload && spectatorReactEnabled && (
          <SpectatorView
            key={`${spectatorLegacyPayload.competitorIds.join('-')}-${spectatorLegacyPayload.minigameId ?? ''}`}
            competitorIds={spectatorLegacyPayload.competitorIds}
            variant={spectatorLegacyPayload.variant}
            minigameId={spectatorLegacyPayload.minigameId}
            initialWinnerId={spectatorLegacyPayload.winnerId}
            onDone={handleSpectatorLegacyDone}
          />
        )}

        {/* ── QA: trigger nomination animation (enabled with qa=1) ─────────── */}
        {isQaMode && !awaitingHumanDecision && !weekendInterludeActive && (
          <button
            className="dev-nom-anim-btn"
            onClick={handleDevPlayNomAnim}
            type="button"
            aria-label="QA: Play Nomination Animation"
          >
            🎬 QA: Play Nomination Animation
          </button>
        )}

        {/* ── Floating Action Bar ───────────────────────────────────────────── */}
        {gameControlDockVisible && (
          <FloatingActionBar
            socialCueHost={socialCueHost}
            tribunalDecisionPending={showTribunalInvitation}
            onPublicMeterBlocked={handlePublicMeterBlocked}
            onSocialModuleBlocked={handleSocialModuleBlocked}
            finaleOverlayActive={finaleOverlayActive}
            finaleInlinePlayActive={finalPowerBattleIntroActive || finalThreeBlockRevealActive}
            onFinalePlay={
              finalPowerBattleIntroActive
                ? handleFinalPowerBattleIntroDone
                : finalThreeBlockRevealActive
                  ? handleFinalThreeBlockRevealDone
                  : undefined
            }
            finalePlayAvailable={finalePlayAvailable}
            finaleDockOnTop={finaleOverlayActive && finalePlayAvailable}
            democraciaVoteRecorded={democraciaVoteRecorded}
            onDemocraciaResultsDone={handleDemocraciaResultsDone}
          />
        )}

        {/* ── Houseguest grid (alive + evicted in one grid) ────────────────── */}
        {wideLayout && spotlightPlayer && (
          <GameScreenSpotlight
            key={`${spotlightPlayer.id}:${spotlightPlayer.avatar ?? ''}`}
            player={spotlightPlayer}
            isLeader={Boolean(spotlightLeader)}
            onOpenProfile={() => setPreviewPlayer(spotlightPlayer)}
          />
        )}
        {wideLayout && <div ref={setWideStatusHost} className="game-wide-status" />}
        <HouseguestGrid
          houseguests={presentedRosterPlayers.map(playerToHouseguest)}
          overlaySelector=".game-control-dock"
          compact={responsiveGameLayout.compactRoster}
          rosterMode={responsiveGameLayout.rosterMode}
          headerMode={responsiveGameLayout.rosterHeaderMode}
          heading={wideLayout ? 'Hubmates' : undefined}
          occupancyLabel={inlineHouseFeedVisible ? undefined : housemateOccupancyLabel}
          returningPlayerId={battleBackReturnId}
          onReturnAnimationDone={handleBattleBackReturnDone}
          showRosterLogLauncher={
            responsiveGameLayout.rosterHeaderMode === 'persistent' &&
            !wideLayout &&
            !inlineHouseFeedVisible &&
            !showVoteResults &&
            !showPublicSaveReveal &&
            !showDemocraciaResults
          }
          onOpenGameLog={() => setRosterLogOpen(true)}
          showNames={rosterNamesRevealed}
        />
        <TVLog
          entries={game.tvFeed}
          storyEntries={storyEntries}
          launcherSuppressed
          forceOpen={rosterLogOpen}
          onLogOpenChange={setRosterLogOpen}
        />
        {previewPlayer && (
          <HouseguestInfoDialog player={previewPlayer} onClose={() => setPreviewPlayer(null)} />
        )}
      </div>
      <MissingOpeningRecovery key={presentationRunKey}>
        <FirstHouseWelcome />
      </MissingOpeningRecovery>
      {game.tribunalInvitationTransition && humanPlayer && (
        <Suspense fallback={<TribunalCinematicLoading />}>
          <TribunalDecisionCinematic
            key={`${presentationRunKey}:${game.tribunalInvitationTransition}`}
            destination={game.tribunalInvitationTransition}
            player={humanPlayer}
            members={tribunalPlayers}
            history={game.history ?? []}
            onComplete={finishTribunalDecision}
          />
        </Suspense>
      )}
    </LayoutGroup>
  )
}

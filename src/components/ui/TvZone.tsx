/* eslint-disable react-hooks/preserve-manual-memoization -- this legacy controller intentionally coordinates stable callbacks with external game state. */
import {
  useState,
  useCallback,
  useMemo,
  useEffect,
  useLayoutEffect,
  useRef,
  useId,
  startTransition,
  useSyncExternalStore,
  type CSSProperties,
} from 'react'
import { createPortal } from 'react-dom'
import type { BroadcastOverride, CupidArrowPair, Phase, Player } from '../../types'
import { useStore } from 'react-redux'
import { useAppDispatch, useAppSelector } from '../../store/hooks'
import { useHouseStoryLog } from '../TVLog/useHouseStoryLog'
import { isGuestSaveReminderEvent } from '../../store/guestSaveReminder'
import { createGameFieldEquality } from '../../store/gameFieldEquality'
import {
  advance,
  consumeBroadcastEvent,
  claimActiveBroadcastEvent,
  claimPresentationEvent,
  finishCupidArrowVisualReturn,
  revealCupidArrowVisuals,
  selectAlivePlayers,
  syncPhaseBroadcasts,
} from '../../store/gameSlice'
import {
  createSavedSeasonSnapshot,
  flushSavePersistence,
  retrySavePersistenceWrites,
  saveRunSnapshot,
} from '../../store/saveStatePersistence'
import { DEFAULT_SETTINGS, setAudio } from '../../store/settingsSlice'
import { setMusicMix } from '../../store/uiSlice'
import type { RootState } from '../../store/store'
import { normalizePlayerFacingCopy } from '../../utils/playerFacingCopy'

const tvZoneGameEquality = createGameFieldEquality([
  'activeBroadcastEventId',
  'battleBack',
  'broadcastOverrides',
  'broadcastQueue',
  'cupidArrow',
  'customBroadcasts',
  'democracia',
  'depressionShock',
  'evictionOverlayPlayerId',
  'gameId',
  'isLive',
  'lastPlainBroadcastEventId',
  'mode',
  'pendingEviction',
  'phase',
  'players',
  'presentationEventClaims',
  'season',
  'seasonFinale',
  'tvFeed',
  'twistActive',
  'voxPopuli',
  'voteResults',
  'week',
  'weekendInterlude',
])
import GameTopChip from '../GameTopChip/GameTopChip'
import TvZoneViewport from './TvZoneViewport'
import LiveVoteSpotlight from './LiveVoteSpotlight'
import TVLog from '../TVLog/TVLog'
import TvAnnouncementOverlay, {
  type Announcement,
} from './TvAnnouncementOverlay/TvAnnouncementOverlay'
import TvAnnouncementModal from './TvAnnouncementModal/TvAnnouncementModal'
import ConfirmExitModal from '../ConfirmExitModal/ConfirmExitModal'
import AnimatedVoteResultsModal from '../../cinematic/ceremonies/vote-results.jsx'
import {
  type PublicEvictionTiebreakDisplay,
  type VoteTally,
} from '../AnimatedVoteResultsModal/AnimatedVoteResultsModal'
import {
  calculateEvictionVoteRevealIntervalMs,
  EVICTION_PUBLIC_ESTIMATE_STEPS,
  getEvictionVotingAudioDurationMs,
} from '../../services/sound/publicVotingAudioTiming'
import PublicSaveReveal from '../PublicSaveReveal/PublicSaveReveal'
import { isVisibleInMainLog, isVisibleOnTv } from '../../services/activityService'
import type { TvEvent } from '../../types'
import TopUtilityButton from '../TopUtilityButton/TopUtilityButton'
import { tribunalHighlightsEnabled } from '../../features/tribunal/tribunalHighlights'
import TribunalHighlightsChip from '../TribunalHighlights/TribunalHighlightsChip'
import { getViewportMessageKey } from './tvZoneKeys'
import {
  getPresentationOwner,
  usePresentationForeground,
  usePresentationOwnerGroup,
} from '../../services/presentation/presentationOwnership'
import {
  createPresentationEventClaim,
  hasPresentationEventClaim,
  getPhaseBroadcastCopy,
  isUnrevealedVoteOutcome,
  isPendingDetoxEvent,
  isPendingRequiredTvEvent,
  selectCurrentBroadcastEvents,
  selectFauxTvFrame,
} from '../../broadcasting/fauxTvPresentation'
import { getTvPresentationBroadcastLevel } from './tvZoneBroadcastGuards'
import { getPhaseCardTemplate } from '../../broadcasting/broadcastTemplateCatalog'
import { getBroadcastEditorialMetadata } from '../../broadcasting/broadcastEditorialPolicy'
import {
  getBroadcastAnnouncementPresentation,
  isBroadcastPlayThroughAnnouncementKey,
  isBroadcastShockAnnouncementKey,
  isRecognizedBroadcastMajorKey,
} from '../../broadcasting/broadcastPresentationRegistry'
import { getDailyAtmosphere, getDailyTransitionTitle } from '../../broadcasting/dailyMoodSystem'
import { getBellaWillGuidance } from '../../features/twists/bellasWill'
import {
  formatCycleAriaLabel,
  formatCycleLabel,
  formatSurveyevalCycleLabel,
  formatPhaseLabel,
} from '../../utils/gameStatusLanguage'
import ShockIntroOverlay from '../../cinematic/ceremonies/shock'
import ConfessionalSpotlightOverlay from '../FloatingActionBar/ConfessionalSpotlightOverlay'
import DemocraciaResultsReveal from './DemocraciaResultsReveal/DemocraciaResultsReveal'
import VoxAudiencePulseReveal, {
  type VoxAudiencePulseExit,
} from '../VoxAudiencePulseReveal/VoxAudiencePulseReveal'
import WeekendInterludeOverlay from '../WeekendInterludeOverlay/WeekendInterludeOverlay'
import { WeekendArtworkCover } from '../WeekendPartyAtmosphere/WeekendPartyAtmosphere'
import { resolveWeekendVisualTheme } from '../../utils/weekendVisualTheme'
import './TvZone.css'
import './TvZoneEnhancements.css'
import './WeekendTvAtmosphere.css'
import './ShockDangerMode.css'
import {
  decorateDepressionShockFauxTvText,
  getDepressionShockVisualSnapshot,
  subscribeDepressionShockVisualPhase,
  type DepressionShockVisualPhase,
} from '../../features/twists/depressionShock'

const NOOP = () => {}
const normalizeHubCopy = normalizePlayerFacingCopy
const normalizeAnnouncementCopy = (announcement: Announcement | null): Announcement | null =>
  announcement
    ? {
        ...announcement,
        title: normalizeHubCopy(announcement.title),
        subtitle: normalizeHubCopy(announcement.subtitle),
      }
    : null
const dismissedCriticalBroadcastEventIds = new Set<string>()

// i18n-ignore: Canonical in-world winner announcement copy
const AUDIENCE_WINNER_SUBTITLE = 'The audience has spoken. The season champion is official.'
// i18n-ignore: Canonical in-world winner announcement copy
const TRIBUNAL_WINNER_SUBTITLE = 'The Tribunal has spoken. The season champion is official.'

/**
 * Extract the major key from a TvEvent using explicit meta.major or ev.major
 * fields. Battle Back is the one allowed text heuristic fallback (legacy twist
 * events without a major key can still trigger the Battle Back announcement).
 */
function extractMajorKey(ev: TvEvent): string | null {
  const key = ev.meta?.major ?? ev.major ?? null
  const hasBattleBackCopy = ev.type === 'twist' && /battle back|back 2 the game/i.test(ev.text)

  // Legacy Battle Back events may still be tagged as a generic twist (or missing a major).
  if ((key === 'twist' || !key) && hasBattleBackCopy) return 'battle_back'
  if (isRecognizedBroadcastMajorKey(key)) return key
  return isPendingRequiredTvEvent(ev) ? 'custom_major' : null
}

function isFinalThreeResultAnnouncement(event: TvEvent): boolean {
  return ['final3_part1_result', 'final3_part2_result', 'vox_final3_result'].includes(
    extractMajorKey(event) ?? ''
  )
}

function isSeasonStartExpansionActivation(event: TvEvent | null | undefined): boolean {
  if (!event || event.meta?.phase !== 'season_start' || event.meta?.week !== 1) return false
  const key = extractMajorKey(event)
  return key === 'vox_populi' || key === 'cupid_arrow'
}

/** Build an Announcement object for the given major key and event. */
function buildAnnouncement(
  key: string,
  ev: TvEvent,
  phase?: Phase,
  overrides?: Record<string, BroadcastOverride>
): Announcement {
  const meta = getBroadcastAnnouncementPresentation(key) ?? {
    title: key.replace(/_/g, ' ').toUpperCase(),
    subtitle: ev.text,
    isLive: false,
    autoDismissMs: 4500,
  }
  const eventTitle = ev.meta?.announcementTitle
  const eventSubtitle = ev.meta?.announcementSubtitle
  const finalFourWinnerMatch =
    key === 'vox_final4_immunity_comp'
      ? ev.text.match(/^(.+?) wins the Final 4 competition\b/i)
      : null
  const migratedFinalFourTitle = finalFourWinnerMatch
    ? `${finalFourWinnerMatch[1]} Wins the Final 4 Competition`
    : null
  const migratedFinalFourSubtitle = finalFourWinnerMatch
    ? 'There is no immunity today. Last place begins on the block, and the other three hubmates will each cast one secret vote.'
    : null
  const registryTemplate = phase ? getPhaseCardTemplate(phase, key) : undefined
  const registryOverride = registryTemplate ? overrides?.[registryTemplate.id] : undefined
  return {
    key,
    ...meta,
    ...(isPendingRequiredTvEvent(ev) ? { autoDismissMs: null } : {}),
    title:
      typeof eventTitle === 'string' && eventTitle.trim()
        ? eventTitle
        : (registryOverride?.title ??
          migratedFinalFourTitle ??
          registryTemplate?.title ??
          meta.title),
    subtitle:
      migratedFinalFourSubtitle ??
      (typeof eventSubtitle === 'string' && eventSubtitle.trim()
        ? eventSubtitle
        : (registryOverride?.text ??
          registryTemplate?.text ??
          (isPendingRequiredTvEvent(ev) ? ev.text : meta.subtitle))),
  }
}

/**
 * Derive an announcement key from the current game phase and alive player count.
 * Only the phases explicitly listed here will trigger an overlay — all others
 * (week_start, loh_comp, pos_comp, final3_comp1/2/3, …) remain normal text.
 * Note: loh_comp_announcement and pos_comp_announcement DO trigger overlays;
 * loh_comp and pos_comp themselves do not (they enter the actual minigame flow).
 */
function getPhaseAnnouncementKey(
  phase: Phase,
  aliveCount: number,
  doubleEvictionActive: boolean,
  voxPopuliActive: boolean
): string | null {
  if (phase === 'loh_comp_announcement')
    return voxPopuliActive
      ? aliveCount === 4
        ? 'vox_final4_immunity_comp'
        : 'vox_immunity_comp'
      : 'loh_comp_announcement'
  // Democracia already has its single critical shock card at the LOH
  // announcement phase. Entering the ballot must open the voting UI directly,
  // never replay that same shock as a second full-screen card.
  if (phase === 'democracia_vote') return null
  if (phase === 'pos_comp_announcement') return 'pos_comp_announcement'
  if (phase === 'pos_ceremony')
    return voxPopuliActive ? 'vox_safety_ceremony' : aliveCount === 4 ? 'final4' : 'veto_ceremony'
  if (phase === 'nominations' && voxPopuliActive) return 'vox_nominations'
  if (phase === 'nominations')
    return doubleEvictionActive ? 'double_eviction' : 'nomination_ceremony'
  // Vox's audience verdict card at the end of voting carries this information.
  // Do not repeat it as a pre-vote card when the audience is about to vote.
  if (phase === 'live_vote') return voxPopuliActive ? null : 'live_eviction'
  if (phase === 'final3')
    // Classic has a dedicated, Play-paced guide overlay for the final week.
    // Replaying the same information as a Faux TV card behind it was redundant.
    return aliveCount === 3 && voxPopuliActive ? 'vox_final3' : null
  if (phase === 'final3_decision') return voxPopuliActive ? null : 'final_hoh'
  if (phase === 'jury') return 'jury'
  return null
}

// Duration (ms) the main viewport text stays faded after an announcement is dismissed,
// preventing jarring text transitions between the overlay disappearing and new text.
const DOUBLE_EVICTION_SPOTLIGHT_MS = 1700
const LIVE_VOTE_CUTOUT_PADDING = 12
const LIVE_VOTE_CUTOUT_BOTTOM_PADDING = 0
const LIVE_VOTE_CUTOUT_RADIUS = 18
const DETOX_MESSAGE_HOLD_MS = 2600
const VOTE_RESULTS_POST_REVEAL_MS = 1000
const VOTE_RESULTS_OUTCOME_MS = 3000
const LEGACY_DAY_END_EVENT = /^Day \d+ has come to an end\. A new day begins soon…(?: ✨)?$/
const LEGACY_DAY_START_EVENT =
  /^Day \d+ (?:has begun\. Get ready\.|begins! 🏠 It's time for the LOH competition\.)$/

function getDailyTransitionPhase(event: TvEvent): Phase | null {
  if (event.meta?.key === 'day_start') return 'week_start'
  if (event.meta?.key === 'day_end') return 'week_end'
  // Saved games created before the phase tags were introduced keep their
  // original history, but should not replay a previous day's transition copy.
  if (LEGACY_DAY_START_EVENT.test(event.text)) return 'week_start'
  if (LEGACY_DAY_END_EVENT.test(event.text)) return 'week_end'
  return null
}

function compactPhaseLabel(phase: Phase): string {
  if (phase.startsWith('loh_')) return 'LOH'
  if (phase.startsWith('pos_') || phase === 'pre_veto_public_save') return 'Safety'
  if (phase.startsWith('nomination')) return 'Noms'
  if (phase.startsWith('social')) return 'Social'
  if (phase.startsWith('final3') || phase === 'final4_eviction') return 'Finale'
  if (phase.startsWith('jury')) return 'Tribunal'
  const labels: Partial<Record<Phase, string>> = {
    season_start: 'Season',
    week_start: 'Day',
    week_end: 'Day End',
    live_vote: 'Vote',
    eviction_results: 'Results',
    democracia_vote: 'Vote',
    democracia_results: 'Results',
  }
  return labels[phase] ?? formatPhaseLabel(phase)
}

type QueuedShockAnnouncement = {
  announcement: Announcement
  eventId: string
}

type TvZonePublicSaveReveal = {
  nominees: Player[]
  approvals: Record<string, number>
  savedId: string
  tieBreakUsed?: boolean
  pairs?: CupidArrowPair[]
}

type TvZoneVoteResultsReveal = {
  nominees: VoteTally[]
  resultMode?: 'house' | 'public'
  evictee?: Player | null
  evicteeIds?: string[]
  onTiebreakerRequired?: (tiedNomineeIds: string[]) => void
  publicTiebreak?: PublicEvictionTiebreakDisplay | null
  onPublicTiebreakResolved?: (evicteeIds: string[]) => void
  onDone: () => void
}

type TvZoneDemocraciaResultsReveal = {
  mode: 'winner' | 'tie' | 'message'
  title: string
  subtitle: string
  participants: Array<{
    player: Player
    voteCount: number
  }>
}

type LiveVoteBackdropMetrics = {
  viewportWidth: number
  viewportHeight: number
  cutout: {
    x: number
    y: number
    w: number
    h: number
  }
}

type TvZoneProps = {
  /** A full-screen sequence owns the shared Play press outside the Faux TV. */
  playOwnedExternally?: boolean
  /** Synchronously owns the Faux TV during the phase-to-rules challenge handoff. */
  competitionStarting?: boolean
  onSocialCueHostChange?: (host: HTMLDivElement | null) => void
  /**
   * Temporarily owns the viewport copy while a full-screen flow is in progress.
   * This keeps an older feed item from showing through a dimmed game background.
   */
  viewportMessageOverride?: string | null
  publicSaveReveal?: TvZonePublicSaveReveal | null
  onPublicSaveReveal?: () => void
  onPublicSaveDone?: () => void
  voteResultsReveal?: TvZoneVoteResultsReveal | null
  democraciaResultsReveal?: TvZoneDemocraciaResultsReveal | null
  mainLogMaxVisible?: number
  widePresentation?: boolean
  wideStatusHost?: HTMLDivElement | null
  ambushPresentationBlocked?: boolean
  /** Whether the separate House Feed is enabled; weather hides duplicate controls only when false. */
  houseFeedEnabled?: boolean
  rosterLogLauncher?: boolean
  priorityAnnouncement?: Announcement | null
  onPriorityAnnouncementDismiss?: () => void
  onTribunalInvitationChoice?: (choice: 'agree' | 'exit') => void
  externalAnnouncement?: Announcement | null
  keepVoteSpotlightForVerdict?: boolean
  voteSpotlightVerdict?: Announcement | null
  onExternalAnnouncementDismiss?: () => void
  /** Compact board occupancy chip shown when the roster header yields space to the board. */
  occupancyChip?: {
    label: string
    ariaLabel: string
  } | null
  audiencePreviewAction?: {
    disabled: boolean
    spotlight?: boolean
    onClick: () => void
  } | null
  audiencePreviewReveal?: {
    players: Player[]
    percentages: Record<string, number>
    onComplete: (reason: VoxAudiencePulseExit) => void
  } | null
}

/**
 * TvZone — the central "TV-like" action zone.
 *
 * Structure:
 *   ┌──────────────────────────────┐
 *   │  tvHead: phase pill | timer | DR btn
 *   ├──────────────────────────────┤
 *   │  tvViewport: latest event   │
 *   │  (scanlines + vignette)     │
 *   └──────────────────────────────┘
 *   │  tvFeed: scrollable log     │
 *
 * To inject new content: dispatch addTvEvent() action via useAppDispatch().
 */
export default function TvZone({ onSocialCueHostChange, ...props }: TvZoneProps) {
  const storyEntries = useHouseStoryLog()
  const dispatch = useAppDispatch()
  const { onPriorityAnnouncementDismiss, onExternalAnnouncementDismiss } = props
  const gameState = useAppSelector((s) => s.game, tvZoneGameEquality)
  const alivePlayers = useAppSelector(selectAlivePlayers)
  const doubleEvictionActive = useAppSelector((s) => s.game.doubleEviction?.weekActive ?? false)
  const isGuest = useAppSelector((s: RootState) => s.profiles.isGuest)
  const activeProfileId = useAppSelector((s: RootState) => s.profiles.activeProfileId)
  const hasPendingChallenge = useAppSelector((s: RootState) => s.challenge.pending != null)
  const reduxStore = useStore<RootState>()
  const presentationForeground = usePresentationForeground()
  const tvAnnouncementOwnsPresentation = usePresentationOwnerGroup('tv-announcement')
  const audioSettings = useAppSelector((s) => s.settings?.audio ?? DEFAULT_SETTINGS.audio)
  const depressionShockPhase: DepressionShockVisualPhase = useSyncExternalStore(
    subscribeDepressionShockVisualPhase,
    getDepressionShockVisualSnapshot,
    (): DepressionShockVisualPhase => 'inactive'
  )
  const depressionShockRainyTv = depressionShockPhase === 'day1' || depressionShockPhase === 'day2'
  const depressionShockSunnyTv = depressionShockPhase === 'sunbreak'

  const isRedundantVoxVoteIntro = useCallback(
    (event: TvEvent) =>
      gameState.voxPopuli?.status === 'active' &&
      (event.meta?.broadcastTemplateId === 'card.vox-public-vote' ||
        extractMajorKey(event) === 'vox_public_vote'),
    [gameState.voxPopuli?.status]
  )
  const voteOutcomePending = gameState.voteResults != null || Boolean(props.voteResultsReveal)
  // The post-vote result is the canonical Vox verdict card. Hide the earlier
  // generic intro from both live TV and the compact log while Vox is active.
  const tvVisibleFeed = useMemo(
    () =>
      gameState.tvFeed.filter(
        (event) =>
          isVisibleOnTv(event) &&
          !isRedundantVoxVoteIntro(event) &&
          !isUnrevealedVoteOutcome(event, gameState.week, voteOutcomePending)
      ),
    [gameState.tvFeed, gameState.week, isRedundantVoxVoteIntro, voteOutcomePending]
  )
  // Filter entries for the main-screen log strip (excludes DR-only events and
  // the redundant Vox pre-vote card).
  const mainLogFeed = useMemo(
    () =>
      gameState.tvFeed.filter(
        (event) =>
          isVisibleInMainLog(event) &&
          !isRedundantVoxVoteIntro(event) &&
          !isUnrevealedVoteOutcome(event, gameState.week, voteOutcomePending)
      ),
    [gameState.tvFeed, gameState.week, isRedundantVoxVoteIntro, voteOutcomePending]
  )
  const isBroadcastRelevant = useCallback(
    (event: TvEvent) => {
      if (typeof event.meta?.gameId === 'string' && event.meta.gameId !== gameState.gameId) {
        return false
      }
      if (
        isPendingRequiredTvEvent(event) &&
        (isUnrevealedVoteOutcome(event, gameState.week, voteOutcomePending) ||
          (event.type === 'vote' &&
            event.meta?.week === gameState.week &&
            gameState.phase === 'live_vote'))
      )
        return false
      const templateId = event.meta?.broadcastTemplateId
      if (typeof templateId === 'string' && gameState.broadcastOverrides?.[templateId]?.disabled) {
        return false
      }
      const customId = event.meta?.customBroadcastId
      if (
        typeof customId === 'string' &&
        !gameState.customBroadcasts?.some((message) => message.id === customId && message.enabled)
      ) {
        return false
      }
      if (gameState.phase === 'season_start' && isFinalThreeResultAnnouncement(event)) return false
      const transitionPhase = getDailyTransitionPhase(event)
      return (
        (transitionPhase === null || transitionPhase === gameState.phase) &&
        !(
          extractMajorKey(event) === 'vox_populi_final_three_vote' &&
          (alivePlayers.length !== 3 || gameState.voxPopuli?.publicVoteContext !== 'final3')
        )
      )
    },
    [
      alivePlayers.length,
      gameState.broadcastOverrides,
      gameState.customBroadcasts,
      gameState.gameId,
      gameState.phase,
      gameState.voxPopuli?.publicVoteContext,
      gameState.week,
      voteOutcomePending,
    ]
  )
  const currentQueuedBroadcastEvents = useMemo(
    () =>
      selectCurrentBroadcastEvents(
        gameState.broadcastQueue,
        gameState.tvFeed,
        gameState.phase,
        gameState.week,
        gameState.activeBroadcastEventId,
        (event) =>
          isVisibleOnTv(event) &&
          !isRedundantVoxVoteIntro(event) &&
          isBroadcastRelevant(event) &&
          (!props.competitionStarting || getTvPresentationBroadcastLevel(event) !== 'minor')
      ),
    [
      gameState.activeBroadcastEventId,
      gameState.broadcastQueue,
      gameState.phase,
      gameState.tvFeed,
      gameState.week,
      isRedundantVoxVoteIntro,
      isBroadcastRelevant,
      props.competitionStarting,
    ]
  )
  const queuedBroadcastEvent = currentQueuedBroadcastEvents[0] ?? null
  const ambushQueuedFirst = queuedBroadcastEvent?.meta?.major === 'backdoor'
  const requiredBroadcastQueued =
    queuedBroadcastEvent !== null && isPendingRequiredTvEvent(queuedBroadcastEvent)
  const pinnedQueuedBroadcastEvent =
    gameState.activeBroadcastEventId === queuedBroadcastEvent?.id ? queuedBroadcastEvent : null
  // Season-start expansion activations must outrank the onboarding welcome in
  // presentation even when an older/persisted queue was seeded in template
  // order. They remain normal managed events and are consumed normally after
  // the player presses Play.
  const seasonStartExpansionEvent = useMemo(() => {
    if (gameState.phase !== 'season_start' || gameState.week !== 1) return null
    return (
      tvVisibleFeed.find((event) => {
        const key = extractMajorKey(event)
        return (
          (key === 'vox_populi' || key === 'cupid_arrow') &&
          event.meta?.broadcastConsumed !== true &&
          isBroadcastRelevant(event) &&
          event.meta?.phase === gameState.phase &&
          event.meta?.week === gameState.week
        )
      }) ?? null
    )
  }, [gameState.phase, gameState.week, isBroadcastRelevant, tvVisibleFeed])
  const queuedBroadcastLevel = getTvPresentationBroadcastLevel(queuedBroadcastEvent)
  const queuedBroadcastIsCard =
    queuedBroadcastLevel === 'major' || queuedBroadcastLevel === 'critical'
  const lastPlainBroadcastEvent = useMemo(() => {
    const id = gameState.lastPlainBroadcastEventId
    if (!id) return null
    const event = gameState.tvFeed.find((candidate) => candidate.id === id)
    if (
      !event ||
      !isVisibleOnTv(event) ||
      event.meta?.phase !== gameState.phase ||
      event.meta?.week !== gameState.week
    )
      return null
    return isBroadcastRelevant(event) ? event : null
  }, [
    gameState.lastPlainBroadcastEventId,
    gameState.phase,
    gameState.tvFeed,
    gameState.week,
    isBroadcastRelevant,
  ])
  const mainLogMaxVisible = props.mainLogMaxVisible ?? 2
  const houseFeedEnabled = props.houseFeedEnabled ?? false
  const occupancyChip = props.occupancyChip ?? null

  const latestEvent = tvVisibleFeed[0]
  // Final Three result cards stay in history but cannot own the Faux TV once a
  // fresh season starts, where they otherwise overshadow the season welcome.
  const latestExplicitMajorEvent =
    latestEvent &&
    latestEvent.meta?.phase === gameState.phase &&
    latestEvent.meta?.week === gameState.week &&
    isBroadcastRelevant(latestEvent) &&
    extractMajorKey(latestEvent) &&
    extractMajorKey(latestEvent) !== 'backdoor' &&
    latestEvent.meta?.broadcastConsumed !== true &&
    !(gameState.phase === 'season_start' && isFinalThreeResultAnnouncement(latestEvent))
      ? latestEvent
      : null
  const announcementPrerollEvent = useMemo(() => {
    const prerollId = latestEvent?.meta?.announcementPrerollEventId
    if (typeof prerollId !== 'string') return null
    return (
      tvVisibleFeed.find(
        (event) =>
          event.id === prerollId &&
          event.meta?.broadcastConsumed !== true &&
          event.meta?.phase === gameState.phase &&
          event.meta?.week === gameState.week &&
          isBroadcastRelevant(event)
      ) ?? null
    )
  }, [latestEvent, tvVisibleFeed, gameState.phase, gameState.week, isBroadcastRelevant])
  const publicSaveRevealActive = Boolean(props.publicSaveReveal)
  const voteResults = props.voteResultsReveal
  const voteResultsRevealActive = Boolean(voteResults)
  const voteUsesAudiencePresentation =
    voteResults?.resultMode === 'public' || Boolean(voteResults?.publicTiebreak)
  const voteSpotlightAnchor = useRef<HTMLDivElement>(null)
  const [voteResultsAudioDurationMs, setVoteResultsAudioDurationMs] = useState<number | null>(null)
  const democraciaResultsRevealActive = Boolean(props.democraciaResultsReveal)
  const priorityAnnouncement = props.priorityAnnouncement ?? null
  const externalAnnouncement = props.externalAnnouncement ?? null

  useEffect(() => {
    if (!voteResultsRevealActive) {
      return
    }
    let cancelled = false
    void getEvictionVotingAudioDurationMs().then((durationMs) => {
      if (!cancelled) setVoteResultsAudioDurationMs(durationMs)
    })
    return () => {
      cancelled = true
    }
  }, [voteResultsRevealActive])

  // ── Development logging ─────────────────────────────────────────────────────
  useEffect(() => {
    if (import.meta.env.DEV) {
      console.log('TvZone latestEvent:', latestEvent)
    }
  }, [latestEvent])

  // ── Announcement state ──────────────────────────────────────────────────────
  const [modalOpen, setModalOpen] = useState(false)
  // Keep the modal key alive independently so the modal stays open even if
  // the overlay dismisses (e.g. via auto-dismiss) while the user is reading.
  const [modalAnnouncement, setModalAnnouncement] = useState<{
    key: string
    bellaWillGuidance?: string
  } | null>(null)
  // Track which event the user has manually dismissed so the overlay doesn't
  // reappear for the same event after dismissal.
  const [dismissedEventId, setDismissedEventId] = useState<string | null>(null)
  // Track which phase was dismissed to avoid re-showing within the same phase.
  const [, setDismissedPhase] = useState<Phase | null>(null)
  // Phase-triggered announcement (set on phase transition, cleared on dismiss or non-popup phase).
  const [phaseAnnouncement, setPhaseAnnouncement] = useState<Announcement | null>(null)
  // Short-lived TV spotlight effect for Double Eviction special announcements.
  const [deSpotlightActive, setDeSpotlightActive] = useState(false)
  const [tribunalBackdropHost, setTribunalBackdropHost] = useState<Element | null>(null)
  const [cupidOutlinePulseActive, setCupidOutlinePulseActive] = useState(false)
  const [saveStatus, setSaveStatus] = useState<null | 'saved' | 'error'>(null)
  // Save feedback dialog — shows a mobile-friendly confirmation after save.
  const [saveFeedbackOpen, setSaveFeedbackOpen] = useState(false)
  const [saveFeedbackIsError, setSaveFeedbackIsError] = useState(false)
  const [dismissedPriorityEventIds, setDismissedPriorityEventIds] = useState<Set<string>>(
    () => new Set(dismissedCriticalBroadcastEventIds)
  )

  // A single reducer action can append the shock activation and its practical
  // consequence (for example a Force Majeure replacement) at once. Keep the
  // shock broadcast in a small FIFO so the consequence never hides its stinger.
  const [shockAnnouncementQueue, setShockAnnouncementQueue] = useState<QueuedShockAnnouncement[]>(
    []
  )
  const deSpotlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const cupidOutlinePulseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const saveStatusTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const detoxMessageTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const shockSequenceLatestIdRef = useRef<string | null>(null)
  const seenShockEventIdsRef = useRef(new Set<string>())
  // Tracks the previous phase to detect phase transitions.
  // Stable ref so phase-transition effect always reads the latest latestEvent.
  const latestEventRef = useRef(latestEvent)
  // Update the ref after each render so the phase-transition effect always has
  // the freshest value without needing latestEvent in its own dependency array.
  const tvZoneRef = useRef<HTMLElement | null>(null)
  const liveVoteBackdropMaskId = useId().replace(/:/g, '-') + '-live-vote-mask'
  const [liveVoteBackdropMetrics, setLiveVoteBackdropMetrics] =
    useState<LiveVoteBackdropMetrics | null>(null)

  useLayoutEffect(() => {
    latestEventRef.current = latestEvent
  })

  useLayoutEffect(() => {
    if (!voteUsesAudiencePresentation) return

    const updateBackdropMetrics = () => {
      const zone = tvZoneRef.current
      if (!zone || typeof window === 'undefined') return

      const rect = zone.getBoundingClientRect()
      const viewportWidth =
        window.innerWidth || document.documentElement.clientWidth || Math.ceil(rect.right)
      const viewportHeight =
        window.innerHeight || document.documentElement.clientHeight || Math.ceil(rect.bottom)

      setLiveVoteBackdropMetrics({
        viewportWidth,
        viewportHeight,
        cutout: {
          x: rect.left - LIVE_VOTE_CUTOUT_PADDING,
          y: rect.top - LIVE_VOTE_CUTOUT_PADDING,
          w: rect.width + LIVE_VOTE_CUTOUT_PADDING * 2,
          // Do not extend the transparent cutout below the TV zone. That
          // space belongs to the grid and must remain under the vote mask.
          h: rect.height + LIVE_VOTE_CUTOUT_PADDING + LIVE_VOTE_CUTOUT_BOTTOM_PADDING,
        },
      })
    }

    updateBackdropMetrics()
    const handleViewportChange = () => updateBackdropMetrics()
    window.addEventListener('resize', handleViewportChange)
    window.addEventListener('scroll', handleViewportChange, true)

    const observer =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(handleViewportChange) : null
    if (observer && tvZoneRef.current) observer.observe(tvZoneRef.current)

    return () => {
      window.removeEventListener('resize', handleViewportChange)
      window.removeEventListener('scroll', handleViewportChange, true)
      observer?.disconnect()
    }
  }, [voteUsesAudiencePresentation])

  // A stream beat is a normal queued event. Completing it advances the durable
  // cursor, so route changes and saves cannot skip or restart completed beats.
  const activeDetoxEvent =
    !queuedBroadcastIsCard &&
    queuedBroadcastEvent &&
    isPendingDetoxEvent(queuedBroadcastEvent, gameState)
      ? queuedBroadcastEvent
      : undefined
  const activeDetoxEventId = activeDetoxEvent?.id
  // A critical broadcast is a single viewing experience: once the player has
  // dismissed its major card, do not immediately replay the identical copy as
  // the ordinary "Now" message beneath it. It remains available in the log.
  const latestRelevantEvent = useMemo(
    () =>
      tvVisibleFeed.find(
        (event) =>
          isBroadcastRelevant(event) &&
          (event.meta?.major ?? event.major) !== 'backdoor' &&
          event.meta?.broadcastConsumed !== true &&
          (!props.competitionStarting || getTvPresentationBroadcastLevel(event) !== 'minor') &&
          event.meta?.phase === gameState.phase &&
          event.meta?.week === gameState.week &&
          (event.meta?.broadcastManaged !== true ||
            event.meta?.forceOnTv === true ||
            getBroadcastEditorialMetadata(event)?.presentationMode === 'ambient') &&
          !(event.meta?.broadcastPriority === 'critical' && dismissedPriorityEventIds.has(event.id))
      ) ?? null,
    [
      dismissedPriorityEventIds,
      gameState.phase,
      gameState.week,
      isBroadcastRelevant,
      props.competitionStarting,
      tvVisibleFeed,
    ]
  )
  // Once a phase card has been acknowledged it leaves the announcement queue,
  // but its copy remains the canonical content for that phase. Include every
  // current-phase source here (not only Minor sources) so dismissing a Major
  // card can never reveal an empty screen.
  const latestCurrentPhaseMessage = useMemo(
    () =>
      tvVisibleFeed.find(
        (event) =>
          (event.meta?.major ?? event.major) !== 'backdoor' &&
          (event.meta?.broadcastConsumed !== true ||
            (getTvPresentationBroadcastLevel(event) !== 'minor' &&
              getTvPresentationBroadcastLevel(event) !== 'critical' &&
              event.meta?.broadcastPriority !== 'critical')) &&
          (!props.competitionStarting || getTvPresentationBroadcastLevel(event) !== 'minor') &&
          event.meta?.phase === gameState.phase &&
          event.meta?.week === gameState.week &&
          isBroadcastRelevant(event)
      ) ?? null,
    [gameState.phase, gameState.week, isBroadcastRelevant, props.competitionStarting, tvVisibleFeed]
  )
  const priorityBroadcastEvent = useMemo(
    () =>
      [...tvVisibleFeed]
        .reverse()
        .find(
          (event) =>
            event.meta?.broadcastPriority === 'critical' &&
            event.meta?.broadcastConsumed !== true &&
            event.meta?.broadcastManaged !== true &&
            event.meta?.phase === gameState.phase &&
            event.meta?.week === gameState.week &&
            isBroadcastRelevant(event) &&
            !dismissedPriorityEventIds.has(event.id)
        ) ?? null,
    [dismissedPriorityEventIds, gameState.phase, gameState.week, isBroadcastRelevant, tvVisibleFeed]
  )
  const displayedEvent =
    activeDetoxEvent ??
    (!queuedBroadcastIsCard ? queuedBroadcastEvent : null) ??
    priorityBroadcastEvent ??
    latestRelevantEvent ??
    lastPlainBroadcastEvent ??
    latestCurrentPhaseMessage
  // Older guest reminders may already be in a browser's persisted TV feed
  // without the marker added for the branded TV treatment. Recognize that
  // copy too, so a player who has already reached the reminder sees the new
  // presentation after updating rather than replaying the plain-text version.
  const guestSaveReminderQueued = Boolean(
    isGuest &&
    displayedEvent &&
    isGuestSaveReminderEvent(displayedEvent) &&
    displayedEvent.meta?.broadcastConsumed !== true
  )
  // The weather bulletin has its own full-viewport card. Do not briefly mount
  // the older day-start/day-end transition card underneath it while the
  // bulletin portal resolves its TV target.
  const weatherBulletinIsActive = queuedBroadcastEvent?.meta?.weatherBulletin === true
  // A consumed bulletin remains in history. Only the currently queued one may
  // own the viewport; otherwise it would incorrectly suppress Day Complete.
  const weatherBulletinIsQueued = weatherBulletinIsActive
  const voxFinaleReady = gameState.voxPopuli?.finaleStage === 'ready'
  // During social_2 the weather controller publishes its dedicated bulletin
  // immediately after the preceding social beat is consumed. There is one
  // queue-empty render between those two updates; do not let the generic
  // latest-event fallback replay an older Day Start/Day End card in that gap.
  // This guard is scoped to social_2 so the normal daily transition cards keep
  // their original presentation everywhere else.
  const dailyTransitionPhase =
    weatherBulletinIsQueued || voxFinaleReady || gameState.phase === 'social_2' || !displayedEvent
      ? null
      : getDailyTransitionPhase(displayedEvent)
  const weekendDayTransitionActive =
    gameState.weekendInterlude?.active === true &&
    gameState.weekendInterlude.stage === 'day_transition'
  // A weekend uses the existing Day End weather system, but never changes the
  // numbered game day. This gives the Day 1 → Day 2 handoff a familiar beat.
  const visualDailyTransitionPhase: Phase | null = weekendDayTransitionActive
    ? 'week_end'
    : dailyTransitionPhase
  const dailyAtmosphere = visualDailyTransitionPhase
    ? getDailyAtmosphere(
        gameState.gameId,
        gameState.week,
        visualDailyTransitionPhase,
        gameState.depressionShock
      )
    : null
  const presentedDailyAtmosphere =
    depressionShockSunnyTv &&
    (!visualDailyTransitionPhase || visualDailyTransitionPhase === 'week_start')
      ? 'sunny'
      : dailyAtmosphere
  // Both the inline daily card and the portal-based weather bulletin cover
  // the Faux-TV viewport. The controls must be suppressed for either one;
  // otherwise the older LOG/occupancy controls remain visible behind the
  // full weather bulletin.
  const weatherCardActive = Boolean(
    weatherBulletinIsActive || (visualDailyTransitionPhase && presentedDailyAtmosphere)
  )
  const dailyMoonPhase = (['crescent', 'half', 'gibbous', 'full'] as const)[
    Math.max(0, gameState.week - 1) % 4
  ]
  const dailyTransitionTitle = getDailyTransitionTitle({
    atmosphere: presentedDailyAtmosphere,
    phase: visualDailyTransitionPhase ?? gameState.phase,
    week: gameState.week,
  })
  const voteResultsTotal =
    props.voteResultsReveal?.nominees.reduce(
      (sum, nominee) => sum + Math.max(0, Math.round(nominee.voteCount)),
      0
    ) ?? 0
  const syncedVoteRevealIntervalMs =
    props.voteResultsReveal?.resultMode === 'public' &&
    voteResultsAudioDurationMs &&
    voteResultsTotal > 0
      ? calculateEvictionVoteRevealIntervalMs(
          voteResultsAudioDurationMs,
          EVICTION_PUBLIC_ESTIMATE_STEPS,
          VOTE_RESULTS_POST_REVEAL_MS,
          VOTE_RESULTS_OUTCOME_MS
        )
      : undefined
  const detoxMessageActive = Boolean(activeDetoxEvent)

  // ── Shock announcement sequence state ────────────────────────────────────────
  // Phase A: full-screen shock stinger (ShockIntroOverlay).
  const [shockIntroActive, setShockIntroActive] = useState(false)
  const startedShockSequenceRef = useRef<string | null>(null)
  const [cupidIntroAcknowledged, setCupidIntroAcknowledged] = useState(false)
  // Phase C: info-button spotlight (ConfessionalSpotlightOverlay reused).
  const [shockInfoSpotlightActive, setShockInfoSpotlightActive] = useState(false)
  // Ref forwarded to the TvAnnouncementOverlay info button for spotlight targeting.
  const announcementInfoButtonRef = useRef<HTMLButtonElement | null>(null)
  // ── Phase-transition announcement detection ──────────────────────────────────
  // Fires whenever the game phase or alive-player count changes.
  // Also allows an in-place upgrade for nomination-phase overlays when
  // Double Eviction activates after the phase has already been entered.
  useLayoutEffect(() => {
    const currentPhase = gameState.phase
    const democraciaPreVoteActive =
      currentPhase === 'loh_comp_announcement' && gameState.democracia?.active === true
    const cardMajor = democraciaPreVoteActive
      ? 'democracia'
      : getPhaseAnnouncementKey(
          currentPhase,
          alivePlayers.length,
          doubleEvictionActive,
          gameState.voxPopuli?.status === 'active'
        )
    dispatch(syncPhaseBroadcasts({ phase: currentPhase, cardMajor }))
    startTransition(() => {
      setPhaseAnnouncement(null)
      setDismissedPhase(null)
    })
  }, [
    dispatch,
    gameState.phase,
    gameState.week,
    gameState.democracia?.active,
    alivePlayers.length,
    doubleEvictionActive,
    gameState.voxPopuli?.status,
    gameState.broadcastOverrides,
    gameState.customBroadcasts,
  ])

  // Event-based announcement: only explicit meta.major / ev.major (no text heuristics).
  const eventAnnouncement = useMemo<Announcement | null>(() => {
    // The Day 1 guest reminder is a regular on-air segment. Let it use the TV
    // message stage before the competition title card takes over.
    if (guestSaveReminderQueued) return null
    if (pinnedQueuedBroadcastEvent && !queuedBroadcastIsCard) return null
    const announcementEvent =
      (pinnedQueuedBroadcastEvent && queuedBroadcastIsCard ? pinnedQueuedBroadcastEvent : null) ??
      seasonStartExpansionEvent ??
      (queuedBroadcastIsCard ? queuedBroadcastEvent : null) ??
      announcementPrerollEvent ??
      priorityBroadcastEvent ??
      latestExplicitMajorEvent ??
      latestRelevantEvent
    if (!announcementEvent) return null
    // A phase card can dismiss its own event id while a newer critical Final 3
    // broadcast is waiting. Never let that incidental dismissal bury the
    // waiting broadcast; it must receive its own faux-TV card first.
    const isUndismissedCriticalBroadcast =
      announcementEvent.meta?.broadcastPriority === 'critical' &&
      !dismissedPriorityEventIds.has(announcementEvent.id)
    if (
      announcementEvent !== queuedBroadcastEvent &&
      announcementEvent.id === dismissedEventId &&
      !isUndismissedCriticalBroadcast
    )
      return null
    const majorKey = extractMajorKey(announcementEvent)
    // A completed Back 2 the Game showdown can leave its original shock event
    // in the historical feed. Once a winner is recorded, never promote that
    // old event into a new fullscreen/faux-TV announcement after the game
    // phase changes.
    if (majorKey === 'battle_back' && gameState.battleBack?.winnerId) return null
    return majorKey ? buildAnnouncement(majorKey, announcementEvent) : null
  }, [
    announcementPrerollEvent,
    guestSaveReminderQueued,
    pinnedQueuedBroadcastEvent,
    seasonStartExpansionEvent,
    queuedBroadcastIsCard,
    priorityBroadcastEvent,
    latestExplicitMajorEvent,
    latestRelevantEvent,
    dismissedEventId,
    dismissedPriorityEventIds,
    queuedBroadcastEvent,
    gameState.battleBack?.winnerId,
  ])
  const eventAnnouncementSource =
    pinnedQueuedBroadcastEvent ??
    seasonStartExpansionEvent ??
    (queuedBroadcastIsCard ? queuedBroadcastEvent : null) ??
    announcementPrerollEvent ??
    priorityBroadcastEvent ??
    latestExplicitMajorEvent ??
    latestRelevantEvent

  // Capture shock events that are no longer the latest feed item by the time
  // React renders. This is common when a special veto immediately creates a
  // replacement-nominee event in the same state update.
  useEffect(() => {
    const latestVisibleId = tvVisibleFeed[0]?.id ?? null
    const previousLatestId = shockSequenceLatestIdRef.current
    shockSequenceLatestIdRef.current = latestVisibleId

    if (previousLatestId === null || latestVisibleId === previousLatestId) {
      if (previousLatestId === null && latestVisibleId) {
        const initialKey = extractMajorKey(tvVisibleFeed[0])
        if (initialKey && isBroadcastShockAnnouncementKey(initialKey)) {
          seenShockEventIdsRef.current.add(latestVisibleId)
        }
      }
      return
    }

    const previousIndex = tvVisibleFeed.findIndex((event) => event.id === previousLatestId)
    const newEventCount = previousIndex === -1 ? 1 : previousIndex
    const newEvents = tvVisibleFeed.slice(0, newEventCount)
    const queued = [...newEvents].reverse().flatMap((event) => {
      // Managed items already use the durable queue. This compatibility FIFO
      // must never create a second owner or revive an off-phase saved shock.
      if (
        event.meta?.broadcastManaged === true ||
        event.meta?.broadcastConsumed === true ||
        event.meta?.phase !== gameState.phase ||
        event.meta?.week !== gameState.week ||
        !isBroadcastRelevant(event)
      )
        return []
      const key = extractMajorKey(event)
      if (!key || !isBroadcastShockAnnouncementKey(key)) return []
      // Phase-card branches used to emit a second legacy major event beside
      // the card. The manager-controlled card is now the sole presentation
      // source, so do not also enqueue that legacy event as another shock.
      if (getPhaseCardTemplate(gameState.phase, key)) return []
      if (seenShockEventIdsRef.current.has(event.id)) return []
      seenShockEventIdsRef.current.add(event.id)

      // The top event is already visible through the normal event path.
      // Queue only a shock that was immediately followed by another event.
      if (event.id === latestVisibleId) return []
      return [{ announcement: buildAnnouncement(key, event), eventId: event.id }]
    })

    if (queued.length === 0) return
    startTransition(() => {
      setShockAnnouncementQueue((current) => [...current, ...queued])
    })
  }, [gameState.phase, gameState.week, isBroadcastRelevant, tvVisibleFeed])

  // The core game phase remains jury while the post-finale sequence plays.
  // Replace its stale Tribunal Votes card with the resolved winner on the
  // main screen, through the interview and Public Favorite handoff.
  const winnerBroadcast = useMemo(() => {
    const finale = gameState.seasonFinale
    if (finale && ['winnerInterview', 'publicFavoriteSetup'].includes(finale.phase)) {
      return gameState.players.find((player) => player.id === finale.winnerId) ?? null
    }
    // finalizeGame marks the winner before the post-finale overlay is created.
    // During that handoff the game route is briefly visible and still reports
    // the Tribunal phase, so use the resolved player record instead of falling
    // back to the stale Tribunal Votes card.
    if (gameState.phase === 'jury') {
      return gameState.players.find((player) => player.isWinner || player.finalRank === 1) ?? null
    }
    return null
  }, [gameState.phase, gameState.players, gameState.seasonFinale])

  const queuedShockAnnouncement =
    shockAnnouncementQueue.find((candidate) => {
      const event = tvVisibleFeed.find((item) => item.id === candidate.eventId)
      return (
        event &&
        event.meta?.broadcastConsumed !== true &&
        event.meta?.phase === gameState.phase &&
        event.meta?.week === gameState.week &&
        isBroadcastRelevant(event)
      )
    }) ?? null
  const managedEventAnnouncement =
    (queuedBroadcastIsCard && eventAnnouncementSource?.id === queuedBroadcastEvent?.id) ||
    eventAnnouncementSource?.id === seasonStartExpansionEvent?.id
      ? eventAnnouncement
      : null
  const cupidFauxTvAnnouncement = eventAnnouncement?.key === 'cupid_arrow'
  const cupidFollowUpVisible = cupidFauxTvAnnouncement && cupidIntroAcknowledged
  const cupidFollowUpAnnouncement: Announcement = {
    key: 'cupid_arrow',
    // Keep an accessible announcement name even though the faux-TV handoff
    // intentionally hides the visual title. The authored activation text is
    // the actual faux-TV instruction beat, including the live pair names.
    title: "Cupid's Arrow",
    subtitle:
      (typeof eventAnnouncementSource?.meta?.announcementSubtitle === 'string'
        ? eventAnnouncementSource.meta.announcementSubtitle
        : null) ??
      eventAnnouncementSource?.text ??
      'Cupid just made his love concoction.\nCheers to the newly formed couples.\nEvery pair now shares one fate.\nPower, danger, votes, and exits belong to two.\nThe Big Eye is watching. 💘',
    isLive: true,
    autoDismissMs: null,
  }
  const eventAnnouncementHasShockPriority =
    eventAnnouncement != null &&
    (managedEventAnnouncement
      ? isSeasonStartExpansionActivation(eventAnnouncementSource) ||
        queuedBroadcastLevel === 'critical'
      : isBroadcastShockAnnouncementKey(eventAnnouncement.key))

  // A shock event must finish its fullscreen → Faux TV → info spotlight sequence
  // before a simultaneous phase card (for example the first LOH competition)
  // is allowed to take over the TV.
  const activeAnnouncement =
    queuedShockAnnouncement?.announcement ??
    (eventAnnouncementHasShockPriority ? eventAnnouncement : null) ??
    priorityAnnouncement ??
    externalAnnouncement ??
    managedEventAnnouncement ??
    phaseAnnouncement ??
    eventAnnouncement
  const displayedAnnouncement = normalizeAnnouncementCopy(activeAnnouncement)
  const activeAnnouncementSequenceId =
    queuedShockAnnouncement?.eventId ??
    (activeAnnouncement === eventAnnouncement ? eventAnnouncementSource?.id : null) ??
    activeAnnouncement?.key ??
    ''
  const isShockAnnouncement =
    activeAnnouncement != null &&
    (activeAnnouncement === managedEventAnnouncement
      ? isSeasonStartExpansionActivation(eventAnnouncementSource) ||
        queuedBroadcastLevel === 'critical'
      : isBroadcastShockAnnouncementKey(activeAnnouncement.key))
  const audiencePreviewRevealActive = Boolean(props.audiencePreviewReveal)
  const broadcastPresentationCovered = Boolean(
    props.playOwnedExternally ||
    hasPendingChallenge ||
    gameState.weekendInterlude?.active ||
    winnerBroadcast ||
    weatherBulletinIsActive ||
    publicSaveRevealActive ||
    voteResultsRevealActive ||
    democraciaResultsRevealActive ||
    audiencePreviewRevealActive ||
    (requiredBroadcastQueued &&
      (gameState.pendingEviction ||
        gameState.evictionOverlayPlayerId ||
        props.viewportMessageOverride))
  )
  const ambushCardSelected =
    ambushQueuedFirst &&
    activeAnnouncement != null &&
    activeAnnouncement === managedEventAnnouncement
  const showInlineAnnouncement =
    !broadcastPresentationCovered &&
    activeAnnouncement != null &&
    (!ambushCardSelected || !props.ambushPresentationBlocked) &&
    !(shockIntroActive && isShockAnnouncement) &&
    !(cupidFauxTvAnnouncement && !cupidIntroAcknowledged) &&
    !publicSaveRevealActive &&
    !voteResultsRevealActive &&
    !democraciaResultsRevealActive &&
    !audiencePreviewRevealActive
  const focusedVoteVerdict =
    showInlineAnnouncement && activeAnnouncement === props.voteSpotlightVerdict
      ? displayedAnnouncement
      : null
  const ambushCardVisible =
    ambushCardSelected &&
    showInlineAnnouncement &&
    presentationForeground &&
    tvAnnouncementOwnsPresentation
  const queuedBroadcastPresentationId =
    queuedBroadcastEvent &&
    (!ambushQueuedFirst || ambushCardVisible) &&
    (displayedEvent?.id === queuedBroadcastEvent.id ||
      eventAnnouncementSource?.id === queuedBroadcastEvent.id)
      ? queuedBroadcastEvent.id
      : null
  const requiredBroadcastCovered =
    requiredBroadcastQueued &&
    (broadcastPresentationCovered || (queuedBroadcastIsCard && !showInlineAnnouncement))

  useLayoutEffect(() => {
    if (
      queuedBroadcastPresentationId &&
      !broadcastPresentationCovered &&
      !requiredBroadcastCovered &&
      gameState.activeBroadcastEventId !== queuedBroadcastPresentationId
    ) {
      dispatch(claimActiveBroadcastEvent(queuedBroadcastPresentationId))
    }
  }, [
    dispatch,
    gameState.activeBroadcastEventId,
    broadcastPresentationCovered,
    queuedBroadcastPresentationId,
    requiredBroadcastCovered,
  ])
  // Keep the Safety Ceremony bed present through the title card, then duck it
  // under voting and reveal audio until the next phase resumes normal volume.
  useEffect(() => {
    const liveVoteTitleCardActive =
      showInlineAnnouncement &&
      (activeAnnouncement?.key === 'live_eviction' || activeAnnouncement?.key === 'vox_public_vote')
    const shouldDuckSafetyMusic =
      (gameState.phase === 'live_vote' && !liveVoteTitleCardActive) ||
      gameState.phase === 'eviction_results'

    dispatch(setMusicMix(shouldDuckSafetyMusic ? 'ducked' : 'normal'))
  }, [activeAnnouncement?.key, dispatch, gameState.phase, showInlineAnnouncement])

  const showOccupancyChip =
    !gameState.weekendInterlude?.active &&
    occupancyChip != null &&
    (!weatherCardActive || houseFeedEnabled) &&
    !cupidFollowUpVisible &&
    (!showInlineAnnouncement || cupidFollowUpVisible) &&
    winnerBroadcast == null
  const viewportMessageOverride =
    props.viewportMessageOverride?.trim() ||
    (voxFinaleReady && !activeAnnouncement
      ? 'Ready for the Finale? Make your move.'
      : props.competitionStarting
        ? 'Your competition is getting ready.'
        : null)
  // Existing saved seasons can still hold the former default welcome copy.
  // Normalize that exact legacy phrase until those broadcasts are regenerated.
  const displayedEventText = displayedEvent?.text?.trim()
    ? decorateDepressionShockFauxTvText(
        normalizeHubCopy(displayedEvent.text),
        depressionShockPhase,
        `${gameState.gameId}|${gameState.week}|${displayedEvent.id}`
      )
    : undefined
  const viewportEventText = guestSaveReminderQueued
    ? 'Guest mode. Create a profile to keep your season.'
    : cupidFollowUpVisible
      ? cupidFollowUpAnnouncement.subtitle
      : (dailyTransitionTitle ?? displayedEventText)
  const fauxTvFrame = selectFauxTvFrame({
    foregroundOwnerVisible: Boolean(
      // Keep the current-state message painted under external films and games.
      // Their last frame can disappear before the pending challenge is cleared.
      // Only a replacement rendered inside this viewport may hide the underlay.
      (showInlineAnnouncement &&
        !cupidFollowUpVisible &&
        (!ambushCardSelected || ambushCardVisible)) ||
      winnerBroadcast != null ||
      weatherBulletinIsActive ||
      publicSaveRevealActive ||
      voteResultsRevealActive ||
      democraciaResultsRevealActive ||
      audiencePreviewRevealActive ||
      gameState.weekendInterlude?.active === true
    ),
    override: viewportMessageOverride,
    eventText: viewportEventText,
    stateFallback: getPhaseBroadcastCopy(gameState.phase),
  })
  const hideViewportMessage = !fauxTvFrame.visible
  const viewportDisplayText = fauxTvFrame.text ?? undefined
  const baseViewportMessageKey = getViewportMessageKey(displayedEvent ?? undefined)
  const viewportMessageKey = viewportMessageOverride
    ? `override-${viewportMessageOverride}`
    : baseViewportMessageKey
  let mainTvMessage: string | undefined
  if (viewportMessageOverride) {
    mainTvMessage = viewportMessageOverride
  } else if (winnerBroadcast) {
    mainTvMessage = `${winnerBroadcast.name} won Season ${gameState.season} of The Big Eye`
  } else if (activeAnnouncement) {
    mainTvMessage =
      cupidFauxTvAnnouncement && cupidIntroAcknowledged
        ? cupidFollowUpAnnouncement.subtitle
        : activeAnnouncement.title
  } else {
    mainTvMessage = guestSaveReminderQueued
      ? 'Guest mode. Create a profile to keep your season. Open More, then Profile, then Create Profile.'
      : (viewportDisplayText ?? getPhaseBroadcastCopy(gameState.phase))
  }

  useEffect(() => {
    if (detoxMessageTimerRef.current !== null) {
      clearTimeout(detoxMessageTimerRef.current)
      detoxMessageTimerRef.current = null
    }
    if (!activeDetoxEventId) return
    if (broadcastPresentationCovered || showInlineAnnouncement || winnerBroadcast) return
    detoxMessageTimerRef.current = setTimeout(() => {
      const game = reduxStore.getState().game
      const event = game.tvFeed.find((item) => item.id === activeDetoxEventId)
      if (game.gameId === gameState.gameId && event && isPendingDetoxEvent(event, game)) {
        dispatch(consumeBroadcastEvent(event.id))
      }
      detoxMessageTimerRef.current = null
    }, DETOX_MESSAGE_HOLD_MS)

    return () => {
      if (detoxMessageTimerRef.current !== null) {
        clearTimeout(detoxMessageTimerRef.current)
        detoxMessageTimerRef.current = null
      }
    }
  }, [
    activeDetoxEventId,
    dispatch,
    gameState.gameId,
    gameState.phase,
    gameState.week,
    reduxStore,
    broadcastPresentationCovered,
    showInlineAnnouncement,
    winnerBroadcast,
  ])

  const handleDismiss = useCallback(() => {
    const currentAnnouncement = activeAnnouncement
    if (
      ambushCardSelected &&
      (!ambushCardVisible || getPresentationOwner()?.groupId !== 'tv-announcement')
    )
      return
    if (requiredBroadcastCovered && currentAnnouncement === managedEventAnnouncement) return
    // This is a season decision; only its Agree/Exit controls can resolve it.
    if (currentAnnouncement?.key === 'tribunal_invitation') return
    // Cupid's opening proclamation can only progress through its own OK
    // button. A central Play press must never consume it before the faux-TV
    // handoff has been shown.
    if (currentAnnouncement?.key === 'cupid_arrow' && !cupidIntroAcknowledged) return
    if (
      currentAnnouncement &&
      priorityBroadcastEvent &&
      extractMajorKey(priorityBroadcastEvent) === currentAnnouncement.key
    ) {
      dismissedCriticalBroadcastEventIds.add(priorityBroadcastEvent.id)
      // A shock can be visible through both the priority and ordinary event
      // selectors. Mark the source dismissed as well, otherwise Play clears
      // the fullscreen layer and immediately re-promotes the same shock.
      setDismissedEventId(priorityBroadcastEvent.id)
      setDismissedPriorityEventIds((current) => {
        const next = new Set(current)
        next.add(priorityBroadcastEvent.id)
        return next
      })
    }
    if (queuedShockAnnouncement) {
      setDismissedEventId(queuedShockAnnouncement.eventId)
      dispatch(consumeBroadcastEvent(queuedShockAnnouncement.eventId))
      setShockAnnouncementQueue((queue) =>
        queue.filter((item) => item.eventId !== queuedShockAnnouncement.eventId)
      )
    } else if (managedEventAnnouncement && currentAnnouncement === managedEventAnnouncement) {
      const eventId = eventAnnouncementSource?.id
      if (eventId) {
        setDismissedEventId(eventId)
        dispatch(consumeBroadcastEvent(eventId))
      }
    } else if (priorityAnnouncement) {
      onPriorityAnnouncementDismiss?.()
    } else if (externalAnnouncement) {
      // External announcements are used as one-off pre-roll overlays (e.g. ad
      // break copy) for the *current* phase. If an internal phase/event
      // announcement was queued behind the same render, clear it too so the TV
      // does not immediately show a second overlay after the break message.
      if (phaseAnnouncement) {
        setDismissedPhase(gameState.phase)
        setPhaseAnnouncement(null)
      } else if (eventAnnouncementSource) {
        setDismissedEventId(eventAnnouncementSource.id)
      }
      onExternalAnnouncementDismiss?.()
    } else if (eventAnnouncementHasShockPriority && eventAnnouncementSource) {
      // Runtime Safety shocks are announced at the end of the competition,
      // before the ceremony phase begins. Older saves can therefore hold this
      // event outside the active managed queue. Dismissing it only in local UI
      // state lets it return after Play advances or the screen remounts. Mark
      // the source consumed as well so every shock has one complete cinematic
      // → Faux-TV presentation, regardless of when the save was created.
      setDismissedEventId(eventAnnouncementSource.id)
      dispatch(consumeBroadcastEvent(eventAnnouncementSource.id))
    } else if (phaseAnnouncement) {
      setDismissedPhase(gameState.phase)
      setPhaseAnnouncement(null)
    } else if (eventAnnouncementSource) {
      setDismissedEventId(eventAnnouncementSource.id)
      dispatch(consumeBroadcastEvent(eventAnnouncementSource.id))
    }
  }, [
    activeAnnouncement,
    ambushCardSelected,
    ambushCardVisible,
    dispatch,
    queuedShockAnnouncement,
    managedEventAnnouncement,
    priorityAnnouncement,
    externalAnnouncement,
    eventAnnouncementHasShockPriority,
    eventAnnouncementSource,
    phaseAnnouncement,
    gameState.phase,
    onPriorityAnnouncementDismiss,
    onExternalAnnouncementDismiss,
    priorityBroadcastEvent,
    cupidIntroAcknowledged,
    requiredBroadcastCovered,
  ])

  useEffect(() => {
    return () => {
      if (saveStatusTimerRef.current !== null) clearTimeout(saveStatusTimerRef.current)
    }
  }, [])

  // Play a short TV-only spotlight intro for Double Eviction announcements,
  // then return the surrounding UI to normal while keeping the announcement visible.
  useEffect(() => {
    const isSpecialAnnouncement =
      activeAnnouncement?.key === 'double_eviction' ||
      activeAnnouncement?.key === 'vip_veto' ||
      activeAnnouncement?.key === 'diamond_pov' ||
      activeAnnouncement?.key === 'coup_detat' ||
      activeAnnouncement?.key === 'spotlight_veto' ||
      activeAnnouncement?.key === 'tribunal_invitation'

    if (!isSpecialAnnouncement || !showInlineAnnouncement) {
      startTransition(() => {
        setDeSpotlightActive(false)
      })
      if (deSpotlightTimerRef.current !== null) {
        clearTimeout(deSpotlightTimerRef.current)
        deSpotlightTimerRef.current = null
      }
      return
    }

    const spotlightHost = tvZoneRef.current?.closest('.game-screen-shell') ?? document.body
    startTransition(() => {
      setTribunalBackdropHost(spotlightHost)
      setDeSpotlightActive(true)
    })
    if (deSpotlightTimerRef.current !== null) clearTimeout(deSpotlightTimerRef.current)
    deSpotlightTimerRef.current = setTimeout(() => {
      startTransition(() => {
        setDeSpotlightActive(false)
      })
      deSpotlightTimerRef.current = null
    }, DOUBLE_EVICTION_SPOTLIGHT_MS)

    return () => {
      if (deSpotlightTimerRef.current !== null) {
        clearTimeout(deSpotlightTimerRef.current)
        deSpotlightTimerRef.current = null
      }
    }
  }, [activeAnnouncement?.key, showInlineAnnouncement])

  // Cupid's post-OK message uses the standard TV stage. Give that handoff the
  // same brief outline pulse as Double Elimination, but in Cupid rose-pink.
  useEffect(() => {
    if (!cupidFollowUpVisible) {
      startTransition(() => setCupidOutlinePulseActive(false))
      if (cupidOutlinePulseTimerRef.current !== null) {
        clearTimeout(cupidOutlinePulseTimerRef.current)
        cupidOutlinePulseTimerRef.current = null
      }
      return
    }

    startTransition(() => setCupidOutlinePulseActive(true))
    if (cupidOutlinePulseTimerRef.current !== null) clearTimeout(cupidOutlinePulseTimerRef.current)
    cupidOutlinePulseTimerRef.current = setTimeout(() => {
      setCupidOutlinePulseActive(false)
      cupidOutlinePulseTimerRef.current = null
    }, DOUBLE_EVICTION_SPOTLIGHT_MS)

    return () => {
      if (cupidOutlinePulseTimerRef.current !== null) {
        clearTimeout(cupidOutlinePulseTimerRef.current)
        cupidOutlinePulseTimerRef.current = null
      }
    }
  }, [cupidFollowUpVisible])

  // ── Shock intro sequence ──────────────────────────────────────────────────────
  // Fires whenever the active announcement key changes.
  // - Shock key  → start the stinger (phase A); spotlight cleared.
  // - Non-shock  → clear both phases (handles dismissal mid-sequence).
  useLayoutEffect(() => {
    const key = activeAnnouncement?.key ?? null
    const isShock = key !== null && isBroadcastShockAnnouncementKey(key)
    if (isShock && broadcastPresentationCovered) return
    const sequence = `${gameState.gameId}|${activeAnnouncementSequenceId}|${key}`
    if (startedShockSequenceRef.current === sequence) return
    startedShockSequenceRef.current = sequence
    const sourceEventId =
      queuedShockAnnouncement?.eventId ??
      (activeAnnouncement === eventAnnouncement ? eventAnnouncementSource?.id : null) ??
      null
    const sourceEvent = sourceEventId
      ? gameState.tvFeed.find((event) => event.id === sourceEventId)
      : undefined
    const legacyIntroClaim = {
      gameId: gameState.gameId,
      runId: `shock-intro:${gameState.week}`,
      eventId: `shock:${key}`,
    }
    const shockIntroKey = `${gameState.week}:${key}`
    const claim = sourceEvent
      ? createPresentationEventClaim(gameState.gameId, sourceEvent)
      : legacyIntroClaim
    const claims = reduxStore.getState().game.presentationEventClaims
    const alreadyClaimed = Boolean(
      isShock &&
      key !== 'cupid_arrow_broken' &&
      (hasPresentationEventClaim(claims, claim) ||
        hasPresentationEventClaim(claims, legacyIntroClaim) ||
        claims?.some(
          (receipt) =>
            receipt.gameId === gameState.gameId && receipt.shockIntroKey === shockIntroKey
        ))
    )

    if (isShock && !alreadyClaimed) {
      dispatch(claimPresentationEvent({ ...claim, shockIntroKey }))
    }

    startTransition(() => {
      setShockIntroActive(isShock && !alreadyClaimed)
      setShockInfoSpotlightActive(false)
      if (alreadyClaimed && key === 'cupid_arrow') setCupidIntroAcknowledged(true)
    })
  }, [
    activeAnnouncementSequenceId,
    activeAnnouncement,
    activeAnnouncement?.key,
    dispatch,
    eventAnnouncementSource,
    eventAnnouncement,
    gameState.gameId,
    gameState.week,
    gameState.tvFeed,
    queuedShockAnnouncement,
    reduxStore,
    broadcastPresentationCovered,
    winnerBroadcast,
  ])

  useEffect(() => {
    if (activeAnnouncement?.key !== 'cupid_arrow') {
      startTransition(() => setCupidIntroAcknowledged(false))
    }
  }, [activeAnnouncementSequenceId, activeAnnouncement?.key])

  // Recovery for saves made while the older Cupid flow could consume the
  // announcement before reaching Play. A normal new Cupid activation retains
  // its active announcement until Play, so it still waits for the full reveal.
  useEffect(() => {
    if (
      gameState.cupidArrow?.status === 'active' &&
      !gameState.cupidArrow.visualsRevealed &&
      activeAnnouncement?.key !== 'cupid_arrow' &&
      !shockIntroActive
    ) {
      dispatch(revealCupidArrowVisuals())
    }
  }, [
    activeAnnouncement?.key,
    dispatch,
    gameState.cupidArrow?.status,
    gameState.cupidArrow?.visualsRevealed,
    shockIntroActive,
  ])

  const handleShockIntroComplete = useCallback(() => {
    startTransition(() => {
      setShockIntroActive(false)
      if (activeAnnouncement?.key === 'vox_populi' || activeAnnouncement?.key === 'democracia') {
        // Vox has a deliberate faux-TV handoff. Democracia immediately hands
        // control to the ballot modal. Neither flow should start the generic
        // info-button spotlight after the fullscreen stinger; for Democracia
        // that target sits behind the voting decision modal.
        setShockInfoSpotlightActive(false)
      } else if (activeAnnouncement?.key === 'cupid_arrow') {
        // Cupid follows the same three-beat structure. Acknowledging the
        // fullscreen cinematic exposes its live pair message on the faux TV;
        // only the next Play consumes it and advances to the welcome.
        setShockInfoSpotlightActive(false)
        setCupidIntroAcknowledged(true)
      } else if (activeAnnouncement?.key === 'cupid_arrow_broken') {
        // The break reveal is acknowledged first; only then expose the roster
        // and play the one-shot return to the original black-gold portraits.
        // Consume this broadcast now: unlike Cupid's opening, it has no second
        // faux-TV handoff and must not be rendered again as an inline card.
        setShockInfoSpotlightActive(false)
        document.body.classList.add('body--cupid-returning')
        handleDismiss()
        dispatch(finishCupidArrowVisualReturn())
        window.setTimeout(() => document.body.classList.remove('body--cupid-returning'), 1780)
      } else if (activeAnnouncement?.key === 'depression_shock_start') {
        // The roster transformation belongs to the Faux-TV handoff. Trigger it
        // only after the standard shock stinger has cleared, so it cannot play
        // unseen beneath the fullscreen introduction.
        setShockInfoSpotlightActive(false)
        window.requestAnimationFrame(() => {
          window.dispatchEvent(new Event('depression-shock:thunder-presented'))
        })
      } else {
        setShockInfoSpotlightActive(true)
      }
    })
  }, [activeAnnouncement?.key, dispatch, handleDismiss])

  const handleShockSpotlightComplete = useCallback(() => {
    startTransition(() => setShockInfoSpotlightActive(false))
  }, [])

  // When the user opens the info modal during the spotlight, complete the spotlight cleanly.
  const handleInfo = useCallback(() => {
    if (shockInfoSpotlightActive) {
      startTransition(() => setShockInfoSpotlightActive(false))
    }
    if (activeAnnouncement) {
      const { key } = activeAnnouncement
      setModalAnnouncement({
        key,
        bellaWillGuidance:
          key === 'bellas_will'
            ? getBellaWillGuidance(reduxStore.getState().game.bellaWill)
            : undefined,
      })
      setModalOpen(true)
    }
  }, [activeAnnouncement, reduxStore, shockInfoSpotlightActive])

  // Listen for central FAB 'tv:announcement-dismiss' events
  useEffect(() => {
    const handler = () => {
      if (!focusedVoteVerdict) handleDismiss()
    }
    window.addEventListener('tv:announcement-dismiss', handler)
    return () => window.removeEventListener('tv:announcement-dismiss', handler)
  }, [focusedVoteVerdict, handleDismiss])

  // The Cupid-break broadcast is deliberately persistent through its full
  // cinematic and TV handoff. Once the player presses Play, clear that one
  // card so the next Safety/shock announcement can take the screen.
  useEffect(() => {
    const handlePlay = (event: Event) => {
      if (focusedVoteVerdict) {
        event.preventDefault()
        return
      }
      // A full-screen sequence owns Play; don't also consume an older TV card.
      if (props.playOwnedExternally) return
      if (
        ambushQueuedFirst &&
        (!activeAnnouncement || ambushCardSelected) &&
        (!ambushCardVisible || getPresentationOwner()?.groupId !== 'tv-announcement')
      ) {
        event.preventDefault()
        return
      }
      if (activeDetoxEventId && !activeAnnouncement) {
        event.preventDefault()
        return
      }
      if (props.competitionStarting || hasPendingChallenge) {
        event.preventDefault()
        return
      }
      // A callback from the previous render must not advance or consume the
      // next item after its own source has already been acknowledged.
      if (
        queuedBroadcastEvent &&
        reduxStore.getState().game.tvFeed.find((item) => item.id === queuedBroadcastEvent.id)?.meta
          ?.broadcastConsumed === true
      ) {
        event.preventDefault()
        return
      }
      // A final appeal is a modal decision.  The global Play button must not
      // dismiss a TV card or advance the season underneath it.
      if (document.querySelector('[aria-label="Final appeal to the audience"]')) {
        event.preventDefault()
        return
      }
      if (activeAnnouncement?.key === 'cupid_arrow_broken' && shockIntroActive) {
        event.preventDefault()
        return
      }
      if (queuedBroadcastEvent && (!activeAnnouncement || managedEventAnnouncement)) {
        if (
          requiredBroadcastCovered &&
          (!activeAnnouncement || activeAnnouncement === managedEventAnnouncement)
        )
          return
        if (managedEventAnnouncement) {
          // A season-expansion instruction is always the middle beat of the
          // opening sequence. Its Play may consume the instruction, but must
          // never also advance the game before the Big Eye welcome has had a
          // chance to occupy the faux TV (even if a persisted queue was
          // missing that welcome id).
          if (
            requiredBroadcastQueued ||
            isSeasonStartExpansionActivation(eventAnnouncementSource) ||
            activeAnnouncement?.key === 'vox_populi_finale_ready' ||
            currentQueuedBroadcastEvents.length > 1
          ) {
            event.preventDefault()
          }
          if (activeAnnouncement?.key === 'depression_shock_chocolates') {
            window.dispatchEvent(new Event('depression-shock:chocolate-presented'))
          }
          handleDismiss()
        } else {
          // A plain message needs to block Play only when another eligible TV
          // item follows it. Acknowledging the final plain message and moving
          // into the next phase should happen on the same button press.
          if (requiredBroadcastQueued || currentQueuedBroadcastEvents.length > 1)
            event.preventDefault()
          dispatch(consumeBroadcastEvent(queuedBroadcastEvent.id))
        }
        return
      }
      if (activeAnnouncement) {
        if (activeAnnouncement.key === 'tribunal_invitation') {
          event.preventDefault()
          return
        }
        if (activeAnnouncement.key === 'cupid_arrow' && !cupidFollowUpVisible) {
          event.preventDefault()
          return
        }
        if (activeAnnouncement.key === 'cupid_arrow' && cupidFollowUpVisible) {
          // Hold the Play action for the complete avatar storm and cap landing;
          // Day 1 is generated only after the reveal has finished.
          event.preventDefault()
          dispatch(revealCupidArrowVisuals())
          window.setTimeout(() => {
            handleDismiss()
            dispatch(advance())
          }, 2200)
          return
        }
        if (!isBroadcastPlayThroughAnnouncementKey(activeAnnouncement.key)) {
          event.preventDefault()
        }
        if (activeAnnouncement.key === 'depression_shock_chocolates') {
          window.dispatchEvent(new Event('depression-shock:chocolate-presented'))
        }
        handleDismiss()
        return
      }
      if (priorityBroadcastEvent) {
        event.preventDefault()
        dismissedCriticalBroadcastEventIds.add(priorityBroadcastEvent.id)
        setDismissedPriorityEventIds((current) => {
          const next = new Set(current)
          next.add(priorityBroadcastEvent.id)
          return next
        })
      }
    }
    window.addEventListener('ui:playPressed', handlePlay, { capture: true })
    return () => window.removeEventListener('ui:playPressed', handlePlay, { capture: true })
  }, [
    activeDetoxEventId,
    activeAnnouncement,
    focusedVoteVerdict,
    ambushCardSelected,
    ambushCardVisible,
    ambushQueuedFirst,
    dispatch,
    handleDismiss,
    managedEventAnnouncement,
    priorityBroadcastEvent,
    queuedBroadcastEvent,
    eventAnnouncementSource,
    currentQueuedBroadcastEvents.length,
    requiredBroadcastCovered,
    requiredBroadcastQueued,
    cupidFollowUpVisible,
    shockIntroActive,
    props.playOwnedExternally,
    props.competitionStarting,
    hasPendingChallenge,
    reduxStore,
  ])

  const handleModalClose = useCallback(() => setModalOpen(false), [])

  // ── Shock danger-mode body classes ───────────────────────────────────────────
  // body--shock-active: applied for the full shock pipeline duration, shifts the
  //   app theme from purple to dark-red danger mode.
  // app--shock-shake: added briefly at stinger start on <html> to drive the
  //   CSS shake animation on .game-screen-shell; removed after 600 ms (longer
  //   than the 480 ms animation so the class is always present for the full shake).
  const shockShakeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const cupidShockKey =
    activeAnnouncement?.key === 'cupid_arrow' || activeAnnouncement?.key === 'cupid_arrow_broken'

  useEffect(() => {
    const shockSequenceActive = shockIntroActive || shockInfoSpotlightActive || detoxMessageActive
    if ((shockSequenceActive || cupidFauxTvAnnouncement) && cupidShockKey) {
      document.body.classList.add('body--cupid-shock')
      document.body.classList.remove('body--shock-active')
    } else if (shockSequenceActive) {
      document.body.classList.add('body--shock-active')
      document.body.classList.remove('body--cupid-shock')
    } else {
      document.body.classList.remove('body--shock-active')
      document.body.classList.remove('body--cupid-shock')
    }
    return () => {
      document.body.classList.remove('body--shock-active')
      document.body.classList.remove('body--cupid-shock')
    }
  }, [
    cupidFauxTvAnnouncement,
    cupidShockKey,
    shockIntroActive,
    shockInfoSpotlightActive,
    detoxMessageActive,
  ])

  useEffect(() => {
    if (!shockIntroActive) return
    // Add shake class; animation is 480 ms — remove after 600 ms.
    document.documentElement.classList.add('app--shock-shake')
    if (shockShakeTimerRef.current !== null) clearTimeout(shockShakeTimerRef.current)
    shockShakeTimerRef.current = setTimeout(() => {
      document.documentElement.classList.remove('app--shock-shake')
      shockShakeTimerRef.current = null
    }, 600)
  }, [shockIntroActive])

  // Clean up shake class and danger mode on unmount.
  useEffect(() => {
    return () => {
      if (shockShakeTimerRef.current !== null) clearTimeout(shockShakeTimerRef.current)
      if (detoxMessageTimerRef.current !== null) clearTimeout(detoxMessageTimerRef.current)
      document.documentElement.classList.remove('app--shock-shake')
      document.body.classList.remove('body--shock-active')
      document.body.classList.remove('body--cupid-shock')
    }
  }, [])

  const activeWeekend = gameState.weekendInterlude
  const weekendVisualTheme = resolveWeekendVisualTheme(activeWeekend)
  const phaseLabel = guestSaveReminderQueued
    ? 'HUB UPDATE'
    : voxFinaleReady
      ? 'FINALE READY'
      : activeWeekend?.active
        ? 'WEEKEND'
        : gameState.voxPopuli?.status === 'active' && gameState.phase === 'final3_decision'
          ? 'Final Audience Vote'
          : gameState.voxPopuli?.status === 'active' && gameState.phase.startsWith('final3_comp')
            ? 'Final Immunity'
            : formatPhaseLabel(gameState.phase)
  const shortPhaseLabel = guestSaveReminderQueued
    ? 'UPDATE'
    : voxFinaleReady
      ? 'FINALE'
      : activeWeekend?.active
        ? 'WEEKEND'
        : compactPhaseLabel(gameState.phase)
  const headerRef = useRef<HTMLDivElement>(null)
  const headerPillsRef = useRef<HTMLUListElement>(null)
  const headerActionsRef = useRef<HTMLDivElement>(null)
  const phaseMeasureRef = useRef<HTMLSpanElement>(null)
  const [compactPhaseChip, setCompactPhaseChip] = useState(false)

  useLayoutEffect(() => {
    if (props.widePresentation) return
    const header = headerRef.current
    const pills = headerPillsRef.current
    const actions = headerActionsRef.current
    const phaseMeasure = phaseMeasureRef.current
    if (!header || !pills || !actions || !phaseMeasure) return

    let frameId = 0
    const measure = () => {
      // Full phase text + chip padding, status-chip content, action controls,
      // header padding and inter-column gaps. Shorten only if that real total
      // cannot fit; viewport width alone is deliberately not used.
      const fullPhaseWidth = phaseMeasure.getBoundingClientRect().width + 14
      const requiredWidth = fullPhaseWidth + pills.scrollWidth + actions.offsetWidth + 20
      const shouldCompact = requiredWidth > header.clientWidth + 0.5
      setCompactPhaseChip((current) => (current === shouldCompact ? current : shouldCompact))
    }
    const scheduleMeasurement = () => {
      window.cancelAnimationFrame(frameId)
      frameId = window.requestAnimationFrame(measure)
    }
    // Settle the first layout before paint; later observer notifications can
    // share a frame without shifting the roster during its entrance animation.
    measure()
    const observer = new ResizeObserver(scheduleMeasurement)
    observer.observe(header)
    observer.observe(pills)
    observer.observe(actions)
    observer.observe(phaseMeasure)
    for (const item of [...pills.children, ...actions.children]) observer.observe(item)
    const contentObserver = new MutationObserver(scheduleMeasurement)
    for (const container of [pills, actions]) {
      contentObserver.observe(container, { childList: true, subtree: true, characterData: true })
    }
    return () => {
      window.cancelAnimationFrame(frameId)
      observer.disconnect()
      contentObserver.disconnect()
    }
  }, [phaseLabel, props.widePresentation, shortPhaseLabel])
  const isAtGameStart =
    gameState.week === 1 && (gameState.phase === 'season_start' || gameState.phase === 'week_start')
  const debugWeekendPreviewActive = gameState.weekendInterlude?.debug === true
  const canSave =
    !isGuest &&
    Boolean(activeProfileId) &&
    !isAtGameStart &&
    !hasPendingChallenge &&
    !debugWeekendPreviewActive
  const saveChipAriaLabel = isGuest
    ? 'Save (unavailable in guest mode)'
    : !activeProfileId
      ? 'Save (no active profile selected)'
      : hasPendingChallenge
        ? 'Save (unavailable during competition)'
        : debugWeekendPreviewActive
          ? 'Save (weekend previews do not change your saved season)'
          : isAtGameStart
            ? 'Save (nothing to save yet)'
            : saveStatus === 'saved'
              ? 'Saved!'
              : saveStatus === 'error'
                ? 'Save failed'
                : 'Save game'
  const saveChipTitle = isGuest
    ? 'Save unavailable in guest mode'
    : !activeProfileId
      ? 'No active profile selected'
      : hasPendingChallenge
        ? 'Save unavailable during competition'
        : debugWeekendPreviewActive
          ? 'Weekend previews do not change your saved season'
          : isAtGameStart
            ? 'Nothing to save yet'
            : saveStatus === 'saved'
              ? 'Saved!'
              : saveStatus === 'error'
                ? 'Save failed — try again'
                : 'Save game'

  // Distinguish the double-eviction spotlight from the live-vote focus state.
  const isDeSpotlight = deSpotlightActive
  const isTribunalSpotlight = isDeSpotlight && activeAnnouncement?.key === 'tribunal_invitation'
  const spotlightBackdropClass = isTribunalSpotlight
    ? 'tv-zone-de-backdrop tv-zone-de-backdrop--tribunal'
    : 'tv-zone-de-backdrop'
  const isCupidOutlinePulse = cupidOutlinePulseActive
  // Mounting the Day 1 → Day 2 weather handoff starts this one-shot CSS pulse.
  const isWeekendElectricPulse = weekendDayTransitionActive
  const isLiveVoteFocus = voteUsesAudiencePresentation

  const voteResultsKey = voteResults?.nominees
    .map(({ nominee, voteCount }) => `${nominee.id}:${voteCount}`)
    .join('|')

  const voteResultsPresentation = voteResults && {
    ...voteResults,
    revealIntervalMs: syncedVoteRevealIntervalMs,
    postRevealDelayMs: VOTE_RESULTS_POST_REVEAL_MS,
    countdownMs: VOTE_RESULTS_OUTCOME_MS,
    variant: 'tv' as const,
  }

  const handleSave = useCallback(async () => {
    if (!canSave || !activeProfileId) return

    retrySavePersistenceWrites()
    const currentState = reduxStore.getState()
    const accepted = saveRunSnapshot(
      activeProfileId,
      createSavedSeasonSnapshot(activeProfileId, currentState)
    )
    const ok = accepted && (await flushSavePersistence())
    setSaveStatus(ok ? 'saved' : 'error')
    setSaveFeedbackIsError(!ok)
    setSaveFeedbackOpen(true)

    if (saveStatusTimerRef.current !== null) clearTimeout(saveStatusTimerRef.current)
    saveStatusTimerRef.current = setTimeout(() => setSaveStatus(null), 2000)
  }, [activeProfileId, canSave, reduxStore, setSaveFeedbackIsError, setSaveFeedbackOpen])

  const statusChips = (
    <>
      {/* Left: pinned phase chip */}
      <div className="tv-zone__head-phase">
        <span ref={phaseMeasureRef} className="tv-zone__phase-measure" aria-hidden="true">
          {phaseLabel}
        </span>
        <GameTopChip
          label={phaseLabel}
          compactLabel={shortPhaseLabel}
          ariaLabel={phaseLabel}
          tone="accent"
          className="tv-zone__head-chip tv-zone__phase-chip"
        />
      </div>

      {/* Center: scrollable single-row status chips */}
      <ul ref={headerPillsRef} className="tv-zone__head-pills" aria-label="Game status chips">
        <li>
          <GameTopChip
            label={
              gameState.weekendInterlude?.active
                ? gameState.weekendInterlude.weekendDay === 1
                  ? 'SAT'
                  : 'SUN'
                : gameState.mode === 'survival'
                  ? formatSurveyevalCycleLabel(gameState.week)
                  : formatCycleLabel(gameState.season, gameState.week)
            }
            ariaLabel={
              gameState.weekendInterlude?.active
                ? gameState.weekendInterlude.weekendDay === 1
                  ? 'Saturday'
                  : 'Sunday'
                : gameState.mode === 'survival'
                  ? `Day ${gameState.week}`
                  : formatCycleAriaLabel(gameState.season, gameState.week)
            }
            tone="neutral"
            className="tv-zone__head-chip"
          />
        </li>
        {props.audiencePreviewAction && (
          <li>
            <button
              type="button"
              className={[
                'tv-zone__audience-preview-chip',
                props.audiencePreviewAction.spotlight
                  ? 'tv-zone__audience-preview-chip--spotlight'
                  : '',
              ]
                .filter(Boolean)
                .join(' ')}
              onClick={props.audiencePreviewAction.onClick}
              disabled={props.audiencePreviewAction.disabled}
            >
              <span aria-hidden="true">◉</span>
              {props.audiencePreviewAction.disabled ? 'Checked' : 'Check vote'}
            </button>
          </li>
        )}
      </ul>
    </>
  )

  return (
    <section
      className={[
        'tv-zone',
        gameState.weekendInterlude?.active && gameState.weekendInterlude.episode === 'party'
          ? 'tv-zone--party-led'
          : '',
        weekendVisualTheme ? `tv-zone--weekend-${weekendVisualTheme}` : '',
        gameState.weekendInterlude?.active &&
        gameState.weekendInterlude.stage === 'finale_battle_ready'
          ? 'tv-zone--finale-power-ready'
          : '',
        isDeSpotlight && !isTribunalSpotlight ? 'tv-zone--de-spotlight' : '',
        isTribunalSpotlight ? 'tv-zone--tribunal-spotlight' : '',
        activeAnnouncement?.key === 'tribunal_invitation' ? 'tv-zone--tribunal-choice' : '',
        isCupidOutlinePulse ? 'tv-zone--cupid-outline-pulse' : '',
        isWeekendElectricPulse ? 'tv-zone--weekend-electric-pulse' : '',
        isLiveVoteFocus ? 'tv-zone--live-vote-focus' : '',
        detoxMessageActive ? 'tv-zone--detox-stream' : '',
      ]
        .filter(Boolean)
        .join(' ')}
      ref={tvZoneRef}
      aria-label="Game action zone"
      style={
        {
          '--de-spotlight-ms': `${DOUBLE_EVICTION_SPOTLIGHT_MS}ms`,
          '--cupid-outline-pulse-ms': `${DOUBLE_EVICTION_SPOTLIGHT_MS}ms`,
          '--weekend-electric-pulse-ms': `${DOUBLE_EVICTION_SPOTLIGHT_MS}ms`,
        } as CSSProperties
      }
    >
      {/* ── Double Eviction spotlight backdrop (portal to body) ──────────── */}
      {isDeSpotlight &&
        createPortal(
          <div className={spotlightBackdropClass} aria-hidden="true" />,
          // The game shell is isolated: a body-level backdrop would also dim
          // the TV, regardless of the TV's own elevated z-index.
          isTribunalSpotlight ? (tribunalBackdropHost ?? document.body) : document.body
        )}
      {isLiveVoteFocus &&
        liveVoteBackdropMetrics &&
        createPortal(
          <div className="tv-zone-live-vote-backdrop" aria-hidden="true">
            <svg
              className="tv-zone-live-vote-backdrop__svg"
              xmlns="http://www.w3.org/2000/svg"
              viewBox={`0 0 ${liveVoteBackdropMetrics.viewportWidth} ${liveVoteBackdropMetrics.viewportHeight}`}
              preserveAspectRatio="none"
            >
              <defs>
                <mask
                  id={liveVoteBackdropMaskId}
                  maskUnits="userSpaceOnUse"
                  maskContentUnits="userSpaceOnUse"
                >
                  <rect
                    x={0}
                    y={0}
                    width={liveVoteBackdropMetrics.viewportWidth}
                    height={liveVoteBackdropMetrics.viewportHeight}
                    fill="white"
                  />
                  <rect
                    x={liveVoteBackdropMetrics.cutout.x}
                    y={liveVoteBackdropMetrics.cutout.y}
                    width={liveVoteBackdropMetrics.cutout.w}
                    height={liveVoteBackdropMetrics.cutout.h}
                    rx={LIVE_VOTE_CUTOUT_RADIUS}
                    ry={LIVE_VOTE_CUTOUT_RADIUS}
                    fill="black"
                  />
                </mask>
                <linearGradient id={`${liveVoteBackdropMaskId}-shade`} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#030812" stopOpacity="0.38" />
                  <stop offset="100%" stopColor="#02060c" stopOpacity="0.56" />
                </linearGradient>
                <radialGradient id={`${liveVoteBackdropMaskId}-glow`} cx="50%" cy="34%" r="70%">
                  <stop offset="0%" stopColor="#78a8ff" stopOpacity="0.08" />
                  <stop offset="16%" stopColor="#78a8ff" stopOpacity="0.04" />
                  <stop offset="30%" stopColor="#000000" stopOpacity="0" />
                </radialGradient>
              </defs>
              <rect
                x={0}
                y={0}
                width={liveVoteBackdropMetrics.viewportWidth}
                height={liveVoteBackdropMetrics.viewportHeight}
                fill={`url(#${liveVoteBackdropMaskId}-glow)`}
                mask={`url(#${liveVoteBackdropMaskId})`}
              />
              <rect
                x={0}
                y={0}
                width={liveVoteBackdropMetrics.viewportWidth}
                height={liveVoteBackdropMetrics.viewportHeight}
                fill={`url(#${liveVoteBackdropMaskId}-shade)`}
                mask={`url(#${liveVoteBackdropMaskId})`}
              />
            </svg>
          </div>,
          document.body
        )}

      {/* ── Head bar ────────────────────────────────────────────────────── */}
      {props.widePresentation &&
        props.wideStatusHost &&
        createPortal(statusChips, props.wideStatusHost)}
      <div
        ref={headerRef}
        className={`tv-zone__head${compactPhaseChip ? ' tv-zone__head--compact-phase' : ''}`}
      >
        {props.widePresentation ? (
          <h3 className="tv-zone__wide-title">Live Stream</h3>
        ) : (
          statusChips
        )}
        <div ref={headerActionsRef} className="tv-zone__head-actions">
          {gameState.isLive && (
            <span className="tv-zone__live-badge" aria-live="polite">
              LIVE
            </span>
          )}
          {/* Alive/total moved to the Housemates occupancy chip so this header can host direct audio toggles. */}
          {tribunalHighlightsEnabled() && <TribunalHighlightsChip />}
          <TopUtilityButton
            icon="music"
            ariaLabel="Music"
            pressed={audioSettings.musicOn}
            title={audioSettings.musicOn ? 'Music on' : 'Music off'}
            onClick={() => dispatch(setAudio({ musicOn: !audioSettings.musicOn }))}
          />
          <TopUtilityButton
            icon="sound"
            ariaLabel="Sound effects"
            pressed={audioSettings.sfxOn}
            title={audioSettings.sfxOn ? 'Sound effects on' : 'Sound effects off'}
            onClick={() => dispatch(setAudio({ sfxOn: !audioSettings.sfxOn }))}
          />
          <TopUtilityButton
            icon="save"
            ariaLabel={saveChipAriaLabel}
            title={saveChipTitle}
            onClick={handleSave}
            disabled={!canSave}
          />
        </div>
      </div>

      {/* ── Bezel + Viewport ────────────────────────────────────────────────── */}
      <TvZoneViewport
        bezelRef={voteSpotlightAnchor}
        occupancyChip={showOccupancyChip ? occupancyChip : null}
        className={[
          visualDailyTransitionPhase || depressionShockRainyTv || depressionShockSunnyTv
            ? 'tv-zone__viewport--daily-transition'
            : '',
          visualDailyTransitionPhase && presentedDailyAtmosphere
            ? `tv-zone__viewport--${visualDailyTransitionPhase === 'week_start' ? 'day-start' : 'day-end'}-${presentedDailyAtmosphere}`
            : '',
          depressionShockRainyTv ? 'tv-zone__viewport--day-start-rainy' : '',
          depressionShockSunnyTv ? 'tv-zone__viewport--day-start-sunny' : '',
          voteResultsRevealActive ? 'tv-zone__viewport--vote-results' : '',
          gameState.weekendInterlude?.active ? 'tv-zone__viewport--weekend' : '',
          gameState.weekendInterlude?.episode === 'party' ? 'tv-zone__viewport--weekend-party' : '',
          weekendDayTransitionActive ? 'tv-zone__viewport--weekend-day-transition' : '',
          props.voteResultsReveal?.resultMode === 'public'
            ? 'tv-zone__viewport--public-results'
            : '',
        ]
          .filter(Boolean)
          .join(' ')}
      >
        {gameState.weekendInterlude?.active && <WeekendInterludeOverlay />}
        {gameState.weekendInterlude?.active && weekendVisualTheme === 'fireside' && (
          <WeekendArtworkCover artwork="fireside-tv" surface="tv" />
        )}
        {gameState.weekendInterlude?.active && weekendVisualTheme === 'reunion' && (
          <WeekendArtworkCover artwork="reunion-tv" surface="tv" />
        )}
        {gameState.weekendInterlude?.active && weekendVisualTheme === 'fireside' && (
          <div className="tv-zone__firelight" aria-hidden="true" />
        )}
        {((visualDailyTransitionPhase && presentedDailyAtmosphere) ||
          depressionShockRainyTv ||
          depressionShockSunnyTv) && (
          <div
            className={`tv-zone__daily-atmosphere tv-zone__daily-atmosphere--${depressionShockRainyTv ? 'rainy' : depressionShockSunnyTv ? 'sunny' : presentedDailyAtmosphere}`}
            data-moon-phase={
              !depressionShockRainyTv &&
              !depressionShockSunnyTv &&
              presentedDailyAtmosphere === 'starry'
                ? dailyMoonPhase
                : undefined
            }
            aria-hidden="true"
          >
            <span className="tv-zone__daily-fog" />
            <span className="tv-zone__daily-orb" />
            <span className="tv-zone__daily-cloud tv-zone__daily-cloud--one" />
            <span className="tv-zone__daily-cloud tv-zone__daily-cloud--two" />
            <span className="tv-zone__daily-cloud tv-zone__daily-cloud--three" />
            <span className="tv-zone__daily-rain" />
          </div>
        )}
        <div
          className={[
            'tv-zone__message-stage',
            depressionShockRainyTv
              ? 'tv-zone__daily-card tv-zone__daily-card--rainy'
              : depressionShockSunnyTv
                ? 'tv-zone__daily-card tv-zone__daily-card--sunny'
                : visualDailyTransitionPhase && presentedDailyAtmosphere
                  ? `tv-zone__daily-card tv-zone__daily-card--${presentedDailyAtmosphere}`
                  : '',
          ]
            .filter(Boolean)
            .join(' ')}
        >
          {guestSaveReminderQueued ? (
            <section
              key={viewportMessageKey}
              className={`tv-zone__guest-save${hideViewportMessage ? ' tv-zone__guest-save--hidden' : ''}`}
              aria-label="Guest mode save reminder"
              role="status"
            >
              <div className="tv-zone__guest-save-kicker">
                <span aria-hidden="true" /> THE BIG EYE <i aria-hidden="true">/</i> HUB UPDATE
              </div>
              <h2 className="tv-zone__guest-save-title">Keep your season</h2>
              <p className="tv-zone__guest-save-copy">
                You’re playing as a guest, so your progress won’t be saved.
              </p>
              <p className="tv-zone__guest-save-route">
                Create a profile from <strong>More</strong> to save your season.
              </p>
            </section>
          ) : (
            <p
              key={viewportMessageKey}
              aria-hidden={hideViewportMessage}
              className={[
                'tv-zone__now',
                cupidFollowUpVisible ? 'tv-zone__now--cupid-follow-up' : '',
                depressionShockRainyTv ? 'tv-zone__now--depression-shock' : '',
                !detoxMessageActive && displayedEvent ? 'tv-zone__now--quick-transition' : '',
                detoxMessageActive ? 'tv-zone__now--detox-stream' : '',
                hideViewportMessage ? 'tv-zone__now--hidden' : '',
              ]
                .filter(Boolean)
                .join(' ')}
              style={hideViewportMessage ? { opacity: 0 } : undefined}
            >
              {viewportDisplayText}
            </p>
          )}
          {onSocialCueHostChange &&
            !hideViewportMessage &&
            !viewportMessageOverride &&
            !broadcastPresentationCovered &&
            !guestSaveReminderQueued &&
            !cupidFollowUpVisible &&
            !detoxMessageActive && (
              <div
                key={`social-cue:${gameState.gameId}:${gameState.week}:${gameState.phase}:${viewportMessageKey}`}
                className="tv-zone__social-cue-slot"
                ref={onSocialCueHostChange}
              />
            )}
        </div>

        {/* Twist badge — broadcast-style corner ribbon anchored to the viewport */}
        {props.audiencePreviewReveal && (
          <VoxAudiencePulseReveal
            players={props.audiencePreviewReveal.players}
            percentages={props.audiencePreviewReveal.percentages}
            onComplete={props.audiencePreviewReveal.onComplete}
          />
        )}

        {(gameState.twistActive || depressionShockRainyTv) &&
          !gameState.weekendInterlude?.active && (
            <div className="tv-zone__twist-badge" aria-hidden="true">
              <span>🌀</span>
              SHOCK
            </div>
          )}

        {winnerBroadcast && (
          <TvAnnouncementOverlay
            announcement={{
              key: 'season_winner',
              // i18n-ignore: Canonical in-world winner announcement title
              title: `${winnerBroadcast.name} Won Season ${gameState.season} of The Big Eye`,
              subtitle:
                gameState.voxPopuli?.winnerId === winnerBroadcast.id
                  ? AUDIENCE_WINNER_SUBTITLE
                  : TRIBUNAL_WINNER_SUBTITLE,
              isLive: true,
              autoDismissMs: null,
            }}
            showInfoButton={false}
          />
        )}

        {/* Cupid hands back to the standard faux-TV message stage after OK.
                Other announcements keep their established title-card overlay. */}
        {showInlineAnnouncement &&
          activeAnnouncement &&
          !focusedVoteVerdict &&
          !cupidFollowUpVisible && (
            <TvAnnouncementOverlay
              key={`${gameState.gameId}-${activeAnnouncementSequenceId || `${activeAnnouncement.key}-${activeAnnouncement.title}`}`}
              announcement={
                cupidFollowUpVisible ? cupidFollowUpAnnouncement : displayedAnnouncement!
              }
              onInfo={handleInfo}
              onDismiss={handleDismiss}
              onTribunalChoice={props.onTribunalInvitationChoice}
              paused={modalOpen}
              infoButtonRef={announcementInfoButtonRef}
              hideTitle={cupidFollowUpVisible}
              showInfoButton={
                activeAnnouncement.key !== 'tribunal_invitation' &&
                (cupidFollowUpVisible || activeAnnouncement.key !== 'cupid_arrow')
              }
              // The pair reveal belongs to the avatar storm. Keeping the
              // follow-up copy short prevents the TV body from colliding
              // with the roster below it.
              cupidPairs={cupidFollowUpVisible ? [] : (gameState.cupidArrow?.pairs ?? [])}
              cupidPlayers={gameState.players}
              // ShockIntroOverlay already owns the only full-screen
              // presentation for this sequence. The inline card is the
              // deliberate faux-TV handoff, so it must never replay the
              // legacy full-screen prelude after OK.
              playShockPrelude={false}
            />
          )}

        {cupidFollowUpVisible && (
          <button
            type="button"
            className="tv-zone__cupid-info-btn"
            onClick={handleInfo}
            aria-label="More info about Cupid's Arrow"
            ref={announcementInfoButtonRef}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M2.75 12s3.2-5.35 9.25-5.35S21.25 12 21.25 12 18.05 17.35 12 17.35 2.75 12 2.75 12Z" />
              <circle cx="12" cy="12" r="2.25" />
              <path d="M12 3.3v1.15M12 19.55v1.15" />
            </svg>
          </button>
        )}

        {props.publicSaveReveal && (
          <PublicSaveReveal
            nominees={props.publicSaveReveal.nominees}
            approvals={props.publicSaveReveal.approvals}
            savedId={props.publicSaveReveal.savedId}
            tieBreakUsed={props.publicSaveReveal.tieBreakUsed}
            pairs={props.publicSaveReveal.pairs}
            onReveal={props.onPublicSaveReveal}
            onDone={props.onPublicSaveDone ?? NOOP}
          />
        )}

        {props.democraciaResultsReveal && (
          <DemocraciaResultsReveal
            mode={props.democraciaResultsReveal.mode}
            title={props.democraciaResultsReveal.title}
            subtitle={props.democraciaResultsReveal.subtitle}
            participants={props.democraciaResultsReveal.participants}
          />
        )}
        {voteUsesAudiencePresentation && voteResultsPresentation && (
          <AnimatedVoteResultsModal key={voteResultsKey} {...voteResultsPresentation} />
        )}
      </TvZoneViewport>
      {((voteResultsPresentation && !voteUsesAudiencePresentation) || focusedVoteVerdict) && (
        <LiveVoteSpotlight
          anchorRef={voteSpotlightAnchor}
          result={voteResultsPresentation}
          resultKey={voteResultsKey}
          keepForVerdict={props.keepVoteSpotlightForVerdict}
          verdict={
            focusedVoteVerdict
              ? { announcement: focusedVoteVerdict, onDismiss: handleDismiss }
              : null
          }
        />
      )}

      {/* ── Event log (TVLog with duplicate suppression, compact two-line mobile feed) ──── */}
      <TVLog
        entries={mainLogFeed}
        storyEntries={storyEntries}
        mainTVMessage={mainTvMessage}
        maxVisible={mainLogMaxVisible}
        mobileTwoLineMode={mainLogMaxVisible <= 2}
        inlineVisible={mainLogMaxVisible > 0}
        expandedInline={props.widePresentation}
        launcherSuppressed={publicSaveRevealActive || activeAnnouncement != null}
        launcherHidden={
          gameState.phase === 'week_start' ||
          gameState.phase === 'week_end' ||
          Boolean(props.rosterLogLauncher) ||
          (weatherCardActive && !houseFeedEnabled)
        }
        suppressLauncher={Boolean(props.voteResultsReveal)}
      />

      {/* ── Phase-info modal ─────────────────────────────────────────────── */}
      {modalAnnouncement && (
        <TvAnnouncementModal
          announcementKey={modalAnnouncement.key}
          bellaWillGuidance={modalAnnouncement.bellaWillGuidance}
          open={modalOpen}
          onClose={handleModalClose}
        />
      )}

      {/* ── Shock announcement sequence ───────────────────────────────────── */}
      {/* Phase A: full-screen cinematic stinger */}
      <ShockIntroOverlay
        key={activeAnnouncementSequenceId}
        active={shockIntroActive}
        shockKey={activeAnnouncement?.key ?? ''}
        announcement={displayedAnnouncement}
        cupidPairs={gameState.cupidArrow?.pairs ?? []}
        onComplete={handleShockIntroComplete}
      />
      {/* Phase C: info-button spotlight — reuses the same visual language as the
           confessional prompt spotlight. The target ref is forwarded to the ℹ️
           button inside TvAnnouncementOverlay. */}
      <ConfessionalSpotlightOverlay
        active={shockInfoSpotlightActive && gameState.phase !== 'democracia_vote'}
        targetRef={announcementInfoButtonRef}
        onComplete={handleShockSpotlightComplete}
      />

      {/* ── Save feedback dialog ──────────────────────────────────────────── */}
      <ConfirmExitModal
        open={saveFeedbackOpen}
        title={saveFeedbackIsError ? 'Save failed' : 'Saved'}
        description={
          saveFeedbackIsError ? 'Please try again.' : 'Your season is ready to resume later.'
        }
        confirmLabel="OK"
        showCancel={false}
        onConfirm={() => setSaveFeedbackOpen(false)}
        onCancel={() => setSaveFeedbackOpen(false)}
      />
    </section>
  )
}

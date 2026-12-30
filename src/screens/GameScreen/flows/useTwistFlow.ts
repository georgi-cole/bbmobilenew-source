import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { runtimeCompetitionProfile } from '../../../ai/competition/seasonAiDifficulty'
import { useSelector, useStore } from 'react-redux'
import {
  advance,
  awardFavoritePrize,
  commitPublicSave,
  publishPublicSaveResult,
  completeBattleBack,
  acceptBattleBackRetry,
  clearBattleBackRetryOffer,
  offerBattleBackRetry,
  completeTwinShockRevealAnimation,
  confirmDayStartShock,
  dismissBattleBack,
  dismissDemocraciaResultDisplay,
  expireMissionReward,
  openBattleBackCompetition,
  openFavoritePlayerVoting,
  resolveDemocraciaPublicBreaker,
  resolveFavoritePlayerWinner,
  resumeAfterPublicFavorite,
  tryActivateDayStartShock,
  tryActivateDepressionShock,
  tryActivateDemocracia,
  tryActivateDoubleEviction,
  tryActivatePendingForcedDayStartShock,
  tryActivatePendingForcedDepressionShock,
  tryActivatePendingForcedDemocracia,
  tryActivatePendingForcedDoubleEviction,
  tryActivatePendingForcedSpecialVeto,
  tryActivateSecretMission,
  tryActivateSpecialVeto,
} from '../../../store/gameSlice'
import type { AppDispatch, RootState } from '../../../store/store'
import type { Announcement } from '../../../components/ui/TvAnnouncementOverlay/TvAnnouncementOverlay'
import type { Player } from '../../../types'
import type { PlayerPublicProfile } from '../../../publicOpinion/types'
import { resolvePublicSaveNominee } from '../../../publicOpinion/PublicSaveService'
import { isPublicModeEnabled } from '../../../modes/gameModes'
import { simulateBattleBackCompetition } from '../../../features/twists/battleBackCompetition'
import {
  BATTLE_BACK_RETRY_LIMIT,
  getStoredBattleBackCandidates,
} from '../../../features/twists/battleBackRules'
import {
  getCompetitionSeasonState,
  getDefaultCompetitionProfile,
  getMinigameAiModel,
  simulateMinigameAiScore,
} from '../../../ai/competition'
import {
  expandCupidIds,
  getCupidPartnerId,
  isCupidArrowActive,
} from '../../../features/twists/cupidArrow'
import { isBattleBackReplayEligible, shouldUseBattleBackMinigame } from '../battleBackFlow'
import { usePersistedGameScreenKey } from '../gameScreenPersistence'
import { awardPublicFavoriteForecast } from '../../../store/profilesSlice'

const PUBLIC_SAVE_RESULT_DELAY_MS = 5000
const EMPTY_PLAYER_IDS: string[] = []
export { BATTLE_BACK_RETRY_LIMIT } from '../../../features/twists/battleBackRules'

function formatPlayerNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? ''
  if (names.length === 2) return `${names[0]} and ${names[1]}`
  return `${names.slice(0, -1).join(', ')}, and ${names[names.length - 1]}`
}

export interface PendingPublicSaveResult {
  savedId: string
  supportPercent?: number
}

interface UseTwistFlowOptions {
  game: RootState['game']
  alivePlayers: Player[]
  humanPlayer: Player | undefined
  publicOpinionProfiles: Record<string, PlayerPublicProfile>
  dispatch: AppDispatch
}

/**
 * Owns cross-week twist activation and presentation state. The reducers remain
 * authoritative; this hook coordinates phase-entry triggers, public-save and
 * Democracia presentation, Back 2 the Game, Twin Shock, and Public Favorite.
 */
export function useTwistFlow({
  game,
  alivePlayers,
  humanPlayer,
  publicOpinionProfiles,
  dispatch,
}: UseTwistFlowOptions) {
  const store = useStore<RootState>()

  // ── Twin Shock reveal choreography ───────────────────────────────────────
  const twinShockReveal = game.twinShock?.pendingRevealAnimation ?? null
  const twinShockSequenceKey = twinShockReveal
    ? `${game.gameId || game.seed}-${game.season}-${game.week}-${twinShockReveal.type}-${twinShockReveal.type === 'combined' ? twinShockReveal.playerId : twinShockReveal.incomingPlayerId}`
    : null
  const [completedTwinShockIntroKey, setCompletedTwinShockIntroKey] = useState<string | null>(null)
  const handleTwinShockIntroDone = useCallback(() => {
    if (store.getState().game.gameId !== game.gameId) return
    if (twinShockSequenceKey) setCompletedTwinShockIntroKey(twinShockSequenceKey)
  }, [game.gameId, store, twinShockSequenceKey])
  const handleTwinShockRevealDone = useCallback(() => {
    if (store.getState().game.gameId !== game.gameId) return
    dispatch(completeTwinShockRevealAnimation())
  }, [dispatch, game.gameId, store])

  // ── Twist activation on canonical phase boundaries ──────────────────────
  const doubleEvictionActivationKeyRef = useRef<string | null>(null)
  useEffect(() => {
    if (game.phase !== 'nominations') return
    const activationKey = `${game.week}:${game.pendingForcedShock?.type ?? 'none'}:${game.pendingForcedShock?.earliestWeek ?? 'none'}`
    if (doubleEvictionActivationKeyRef.current === activationKey) return
    doubleEvictionActivationKeyRef.current = activationKey
    if (dispatch(tryActivatePendingForcedDoubleEviction())) return
    dispatch(tryActivateDoubleEviction())
  }, [
    game.phase,
    game.week,
    game.pendingForcedShock?.type,
    game.pendingForcedShock?.earliestWeek,
    dispatch,
  ])

  const specialVetoActivationKeyRef = useRef<string | null>(null)
  useEffect(() => {
    if (game.phase !== 'pos_results') return
    const activationKey = `${game.week}:${game.pendingForcedShock?.type ?? 'none'}:${game.pendingForcedShock?.earliestWeek ?? 'none'}`
    if (specialVetoActivationKeyRef.current === activationKey) return
    specialVetoActivationKeyRef.current = activationKey
    if (dispatch(tryActivatePendingForcedSpecialVeto())) return
    dispatch(tryActivateSpecialVeto())
  }, [
    game.phase,
    game.week,
    game.pendingForcedShock?.type,
    game.pendingForcedShock?.earliestWeek,
    dispatch,
  ])

  const weekStartActivationWeekRef = useRef<number | null>(null)
  const weekStartActivationResolvedRef = useRef(false)
  useEffect(() => {
    if (game.phase !== 'week_start') return
    if (game.pendingEviction || game.dayStartShock) return
    if (weekStartActivationWeekRef.current !== game.week) {
      weekStartActivationWeekRef.current = game.week
      weekStartActivationResolvedRef.current = false
    }
    if (weekStartActivationResolvedRef.current) return

    if (dispatch(tryActivatePendingForcedDepressionShock())) {
      weekStartActivationResolvedRef.current = true
      return
    }
    if (dispatch(tryActivateDepressionShock())) {
      weekStartActivationResolvedRef.current = true
      return
    }
    if (dispatch(tryActivatePendingForcedDayStartShock())) {
      weekStartActivationResolvedRef.current = true
      return
    }
    if (dispatch(tryActivateDayStartShock())) {
      weekStartActivationResolvedRef.current = true
      return
    }
    if (dispatch(tryActivateSecretMission())) {
      weekStartActivationResolvedRef.current = true
    }
  }, [
    game.dayStartShock,
    game.pendingEviction,
    game.pendingForcedShock?.earliestWeek,
    game.pendingForcedShock?.type,
    game.phase,
    game.week,
    dispatch,
  ])

  const democraciaActivationKeyRef = useRef<string | null>(null)
  useLayoutEffect(() => {
    if (game.phase !== 'loh_comp_announcement') return
    const activationKey = `${game.week}:${game.pendingForcedShock?.type ?? 'none'}:${game.pendingForcedShock?.earliestWeek ?? 'none'}`
    if (democraciaActivationKeyRef.current === activationKey) return
    democraciaActivationKeyRef.current = activationKey
    if (dispatch(tryActivatePendingForcedDemocracia())) return
    dispatch(tryActivateDemocracia())
  }, [
    game.phase,
    game.week,
    game.pendingForcedShock?.type,
    game.pendingForcedShock?.earliestWeek,
    dispatch,
  ])

  useEffect(() => {
    if (!game.democracia?.awaitingPublicBreaker) return
    const candidateIds = game.democracia.candidateIds
    if (candidateIds.length === 0) return
    const { savedId: winnerId } = resolvePublicSaveNominee({
      nomineeIds: candidateIds,
      profiles: publicOpinionProfiles,
    })
    if (!winnerId) {
      if (import.meta.env.DEV) {
        console.warn('[democracia] public tie-break resolver returned no winner', { candidateIds })
      }
      return
    }
    dispatch(resolveDemocraciaPublicBreaker({ winnerId }))
  }, [
    game.democracia?.awaitingPublicBreaker,
    game.democracia?.candidateIds,
    publicOpinionProfiles,
    dispatch,
  ])

  const final4ExpiryFiredRef = useRef<number | null>(null)
  useEffect(() => {
    if (game.phase !== 'final4_eviction') return
    if (final4ExpiryFiredRef.current === game.seed) return
    final4ExpiryFiredRef.current = game.seed
    dispatch(expireMissionReward())
  }, [game.phase, game.seed, dispatch])

  // ── Pre-veto public save ─────────────────────────────────────────────────
  const [pendingPublicSaveResult, setPendingPublicSaveResult] =
    useState<PendingPublicSaveResult | null>(null)
  const [publicSaveCeremonyConsumedKey, setPublicSaveCeremonyConsumedKey] =
    usePersistedGameScreenKey('public-save-ceremony', `${game.gameId}:${game.season}`)

  const showPublicSaveReveal =
    isPublicModeEnabled(game.mode) &&
    game.phase === 'pre_veto_public_save' &&
    Boolean(game.awaitingPublicSave) &&
    game.nomineeIds.length === (isCupidArrowActive(game) ? 6 : 3) &&
    !pendingPublicSaveResult

  const publicOpinionFeed = useSelector((state: RootState) => state.publicOpinion.feed)

  const publicSaveBaseApprovals = useMemo(() => {
    const out: Record<string, number> = {}
    game.nomineeIds.forEach((id) => {
      const partnerId = getCupidPartnerId(game, id)
      const ownApproval = publicOpinionProfiles[id]?.approval ?? 50
      const partnerApproval = partnerId
        ? (publicOpinionProfiles[partnerId]?.approval ?? 50)
        : ownApproval
      out[id] = Math.round((ownApproval + partnerApproval) / 2)
    })
    return out
  }, [game, publicOpinionProfiles])

  const pairAdjustedPublicProfiles = useMemo(() => {
    if (!isCupidArrowActive(game)) return publicOpinionProfiles
    const adjusted = { ...publicOpinionProfiles }
    game.nomineeIds.forEach((id) => {
      const base = publicOpinionProfiles[id]
      adjusted[id] = {
        playerId: id,
        approval: publicSaveBaseApprovals[id] ?? 50,
        previousApproval: base?.previousApproval ?? publicSaveBaseApprovals[id] ?? 50,
        seasonApprovals: base?.seasonApprovals ?? [],
        completedDirectionCount: base?.completedDirectionCount ?? 0,
        cumulativePositiveDelta: base?.cumulativePositiveDelta ?? 0,
      }
    })
    return adjusted
  }, [game, publicOpinionProfiles, publicSaveBaseApprovals])

  const publicSaveResolution = useMemo(() => {
    if (!showPublicSaveReveal) return null
    return resolvePublicSaveNominee({
      nomineeIds: game.nomineeIds,
      profiles: pairAdjustedPublicProfiles,
      context: {
        seed: game.seed ?? 0,
        week: game.week,
        feed: publicOpinionFeed,
        nominationCounts: Object.fromEntries(
          game.players.map((player) => [player.id, player.stats?.timesNominated ?? 0])
        ),
      },
    })
  }, [
    showPublicSaveReveal,
    game.nomineeIds,
    game.players,
    game.seed,
    game.week,
    pairAdjustedPublicProfiles,
    publicOpinionFeed,
  ])
  const publicSaveApprovals = publicSaveResolution?.voteShareByPlayerId ?? publicSaveBaseApprovals
  const publishedPublicSave = game.publishedResults?.find(
    ({ day, kind }) => day === game.week && kind === 'public_save'
  )
  const publicSaveWinnerId =
    publishedPublicSave?.targetIds.find((id) => game.nomineeIds.includes(id)) ??
    (publicSaveResolution?.savedId || null)
  const publicSaveTieBreakUsed = publicSaveResolution?.tieBreakUsed ?? false

  const publicSaveResultAnnouncement = useMemo<Announcement | null>(() => {
    if (!pendingPublicSaveResult) return null
    const savedPlayer = game.players.find((player) => player.id === pendingPublicSaveResult.savedId)
    if (!savedPlayer) return null
    const savedIds = new Set(expandCupidIds(game, [pendingPublicSaveResult.savedId]))
    const savedNames = [...savedIds]
      .map((id) => game.players.find((player) => player.id === id)?.name)
      .filter((name): name is string => Boolean(name))
    const remainingNomineeNames = game.nomineeIds
      .filter((id) => !savedIds.has(id))
      .map((id) => game.players.find((player) => player.id === id)?.name)
      .filter((name): name is string => Boolean(name))
    const savedLabel = savedNames.join(' and ') || savedPlayer.name
    const subtitle = `${savedLabel} ${savedNames.length > 1 ? 'were' : 'was'} saved${
      pendingPublicSaveResult.supportPercent != null
        ? ` with ${Math.round(pendingPublicSaveResult.supportPercent)}% of the public support`
        : ' by the public'
    }. ${formatPlayerNames(remainingNomineeNames)} are still in danger.`
    return {
      key: 'public_save_result',
      title: 'Public Save Result',
      subtitle,
      isLive: true,
      autoDismissMs: PUBLIC_SAVE_RESULT_DELAY_MS,
    }
  }, [game, pendingPublicSaveResult])

  const publicSaveCeremonyKey = pendingPublicSaveResult
    ? `w${game.week}-public-save-${pendingPublicSaveResult.savedId}`
    : ''
  const showPublicSaveCeremony =
    isPublicModeEnabled(game.mode) &&
    publicSaveCeremonyKey !== '' &&
    publicSaveCeremonyKey !== publicSaveCeremonyConsumedKey

  const handlePublicSaveReveal = useCallback(() => {
    if (!publicSaveWinnerId) return
    dispatch(
      publishPublicSaveResult({ gameId: game.gameId, day: game.week, savedId: publicSaveWinnerId })
    )
  }, [dispatch, game.gameId, game.week, publicSaveWinnerId])

  const handlePublicSaveDone = useCallback(() => {
    if (!publicSaveWinnerId) return
    const savedUnitIds = expandCupidIds(game, [publicSaveWinnerId])
    const supportPercent = savedUnitIds.reduce(
      (sum, id) => sum + (publicSaveResolution?.voteShareByPlayerId[id] ?? 0),
      0
    )
    setPendingPublicSaveResult({
      savedId: publicSaveWinnerId,
      supportPercent,
    })
  }, [game, publicSaveResolution, publicSaveWinnerId])

  const handlePublicSaveResultDismiss = useCallback(() => {
    if (!pendingPublicSaveResult) return
    dispatch(commitPublicSave({ savedId: pendingPublicSaveResult.savedId }))
    setPendingPublicSaveResult(null)
  }, [dispatch, pendingPublicSaveResult])

  const handlePublicSaveCeremonyDone = useCallback(() => {
    if (!publicSaveCeremonyKey) return
    setPublicSaveCeremonyConsumedKey(publicSaveCeremonyKey)
  }, [publicSaveCeremonyKey, setPublicSaveCeremonyConsumedKey])

  const publicSaveNominees = useMemo(
    () =>
      game.nomineeIds
        .map((id) => game.players.find((player) => player.id === id))
        .filter((player): player is Player => player != null),
    [game.nomineeIds, game.players]
  )

  // ── Democracia presentation ─────────────────────────────────────────────
  const showDemocraciaVoteModal =
    game.phase === 'democracia_vote' &&
    Boolean(game.democracia?.awaitingHumanVote) &&
    !game.democracia?.resultDisplay &&
    humanPlayer != null &&
    Boolean(game.democracia?.eligibleVoterIds?.includes(humanPlayer.id))
  const democraciaVoteOptions = alivePlayers.filter(
    (player) =>
      player.id !== humanPlayer?.id && (game.democracia?.candidateIds ?? []).includes(player.id)
  )

  const democraciaResultDisplay = game.democracia?.resultDisplay ?? null
  const showDemocraciaResults = democraciaResultDisplay !== null
  const democraciaVoteRecorded = Boolean(
    game.phase === 'democracia_vote' &&
    humanPlayer &&
    game.democracia?.votesByVoterId[humanPlayer.id] &&
    !game.democracia.awaitingHumanVote &&
    !game.democracia.resultDisplay &&
    !game.democracia.awaitingPublicBreaker
  )
  const democraciaResultsParticipants = useMemo(
    () =>
      (democraciaResultDisplay?.participantIds ?? [])
        .map((id) => {
          const player = game.players.find((entry) => entry.id === id)
          if (!player) return null
          return {
            player,
            voteCount: democraciaResultDisplay?.voteCountsByCandidateId[id] ?? 0,
          }
        })
        .filter((entry): entry is { player: Player; voteCount: number } => entry !== null),
    [democraciaResultDisplay, game.players]
  )
  const handleDemocraciaResultsDone = useCallback(() => {
    dispatch(dismissDemocraciaResultDisplay())
    if (game.phase === 'democracia_results') dispatch(advance())
  }, [dispatch, game.phase])

  // ── Day-start shock ──────────────────────────────────────────────────────
  const handleDayStartShockConfirm = useCallback(() => {
    dispatch(confirmDayStartShock())
  }, [dispatch])
  // Older saves may omit this field; presentation guards use null for inactivity.
  const dayStartShock = game.dayStartShock ?? null
  const dayStartShockPlayer = useMemo(() => {
    if (!dayStartShock) return null
    return game.players.find((player) => player.id === dayStartShock.targetId) ?? null
  }, [dayStartShock, game.players])

  // ── Back 2 the Game ──────────────────────────────────────────────────────
  const battleBack = game.battleBack
  const battleBackActive = battleBack?.active === true
  const battleBackCompetitionActive = battleBack?.competitionActive === true
  const battleBackConfiguredCandidateIds = battleBack?.candidates ?? EMPTY_PLAYER_IDS
  const [battleBackReturnId, setBattleBackReturnId] = useState<string | null>(null)
  const [battleBackReturnAnnouncement, setBattleBackReturnAnnouncement] =
    useState<Announcement | null>(null)
  // Retry state is authoritative Redux state so reload/remount cannot silently
  // reset a consumed rewarded attempt.
  const battleBackAttemptIndex = battleBack?.attemptIndex ?? 0
  const battleBackRetryCount = battleBack?.retryCount ?? 0
  const battleBackRetryLimit = battleBack?.retryLimit ?? BATTLE_BACK_RETRY_LIMIT
  const battleBackRetryOfferWinnerId = battleBack?.pendingRetryWinnerId ?? null

  const showBattleBack = battleBackActive && battleBackCompetitionActive
  const battleBackAttemptSeed = useMemo(
    () => (game.seed + Math.imul(battleBackAttemptIndex, 0x9e3779b1)) >>> 0,
    [battleBackAttemptIndex, game.seed]
  )
  const battleBackCandidates = useMemo(
    () =>
      battleBack?.active
        ? getStoredBattleBackCandidates(game.players, battleBack.candidates ?? [])
        : [],
    [battleBack, game.players]
  )
  const battleBackCandidateIds = useMemo(
    () => battleBackCandidates.map((player) => player.id),
    [battleBackCandidates]
  )
  const humanBattleBackCandidateId = useMemo(() => {
    if (!humanPlayer?.id) return null
    return battleBackCandidateIds.includes(humanPlayer.id) ? humanPlayer.id : null
  }, [battleBackCandidateIds, humanPlayer])
  const useBattleBackMinigame = useMemo(
    () => shouldUseBattleBackMinigame(humanBattleBackCandidateId, battleBackCandidateIds),
    [battleBackCandidateIds, humanBattleBackCandidateId]
  )
  const capitalizationAiModel = useMemo(() => getMinigameAiModel('capitalization'), [])
  const battleBackCapitalizationParticipants = useMemo(
    () =>
      battleBackCandidates.map((player, index) => ({
        id: player.id,
        name: player.name,
        isHuman: !!player.isUser,
        avatar: player.avatar,
        precomputedScore: player.isUser
          ? 0
          : simulateMinigameAiScore({
              gameKey: 'capitalization',
              minigameModel: capitalizationAiModel,
              seed: battleBackAttemptSeed,
              playerId: player.id,
              participantIndex: index,
              profile:
                runtimeCompetitionProfile(
                  game.battleBack?.aiRuntime,
                  player.id,
                  player.competitionProfile,
                  'capitalization'
                ) ?? getDefaultCompetitionProfile(),
              seasonState: getCompetitionSeasonState(
                game.competitionSeasonStateByPlayerId,
                player.id
              ),
            }),
        previousPR: player.stats?.gamePRs?.capitalization ?? null,
      })),
    [
      battleBackAttemptSeed,
      battleBackCandidates,
      capitalizationAiModel,
      game.battleBack?.aiRuntime,
      game.competitionSeasonStateByPlayerId,
    ]
  )
  const showBattleBackOverlay =
    showBattleBack && battleBackCandidates.length > 0 && !battleBackRetryOfferWinnerId

  const battleBackSpectatorResult = useMemo(() => {
    if (!showBattleBackOverlay || useBattleBackMinigame || battleBackCandidates.length === 0) {
      return null
    }
    return simulateBattleBackCompetition(
      battleBackCandidates.map((player) => ({
        id: player.id,
        profile:
          runtimeCompetitionProfile(
            game.battleBack?.aiRuntime,
            player.id,
            player.competitionProfile
          ) ?? getDefaultCompetitionProfile(),
        seasonState: getCompetitionSeasonState(game.competitionSeasonStateByPlayerId, player.id),
      })),
      battleBackAttemptSeed
    )
  }, [
    battleBackAttemptSeed,
    battleBackCandidates,
    game.battleBack?.aiRuntime,
    game.competitionSeasonStateByPlayerId,
    showBattleBackOverlay,
    useBattleBackMinigame,
  ])
  const battleBackWinnerId = battleBackSpectatorResult?.winnerId

  const battleBackRetryOfferWinner = useMemo(
    () =>
      battleBackRetryOfferWinnerId
        ? (game.players.find((player) => player.id === battleBackRetryOfferWinnerId) ?? null)
        : null,
    [battleBackRetryOfferWinnerId, game.players]
  )
  const battleBackReturnDisplayId =
    battleBackReturnId ??
    (battleBack && !battleBack.active && battleBack.returnAnimationPending
      ? battleBack.winnerId
      : null)
  const showBattleBackReturn = battleBackReturnDisplayId !== null
  const battleBackVariant = battleBackSpectatorResult?.variant ?? 'holdwall'

  const handleBattleBackAnnouncementPlay = useCallback(() => {
    if (!battleBackActive || battleBackCompetitionActive) return
    // The fullscreen shock already explains the return and its rules. Do not
    // stack a second, third, and fourth announcement before the showdown.
    dispatch(openBattleBackCompetition())
  }, [battleBackActive, battleBackCompetitionActive, dispatch])

  useEffect(() => {
    if (!battleBackActive || battleBackCompetitionActive) return
    window.addEventListener('ui:playPressed', handleBattleBackAnnouncementPlay)
    return () => window.removeEventListener('ui:playPressed', handleBattleBackAnnouncementPlay)
  }, [battleBackActive, battleBackCompetitionActive, handleBattleBackAnnouncementPlay])

  useEffect(() => {
    if (!battleBackActive) return
    if (battleBackCandidates.length > 0) return
    dispatch(dismissBattleBack())
    dispatch(advance())
  }, [battleBackActive, battleBackCandidates.length, dispatch])

  const finalizeBattleBackOutcome = useCallback(
    (winnerId?: string | null) => {
      if (!winnerId) {
        dispatch(dismissBattleBack())
        dispatch(advance())
        return
      }
      dispatch(completeBattleBack(winnerId))
      const updatedBattleBack = store.getState().game.battleBack
      if (updatedBattleBack?.active === false && updatedBattleBack.winnerId === winnerId) {
        setBattleBackReturnId(winnerId)
        return
      }
      dispatch(dismissBattleBack())
      dispatch(advance())
    },
    [dispatch, store]
  )

  const handleBattleBackComplete = useCallback(
    (winnerId?: string | null) => {
      const resolvedWinnerId = winnerId ?? battleBackWinnerId
      if (!resolvedWinnerId) {
        finalizeBattleBackOutcome()
        return
      }
      const canReplayBattleBack = isBattleBackReplayEligible(
        resolvedWinnerId,
        humanPlayer?.id ?? null,
        battleBackConfiguredCandidateIds,
        battleBackRetryCount,
        battleBackRetryLimit
      )
      if (canReplayBattleBack) {
        dispatch(offerBattleBackRetry(resolvedWinnerId))
        return
      }
      finalizeBattleBackOutcome(resolvedWinnerId)
    },
    [
      battleBackConfiguredCandidateIds,
      battleBackRetryCount,
      battleBackRetryLimit,
      battleBackWinnerId,
      dispatch,
      finalizeBattleBackOutcome,
      humanPlayer,
    ]
  )

  const handleBattleBackRetryGranted = useCallback(() => {
    dispatch(acceptBattleBackRetry())
  }, [dispatch])

  const handleBattleBackRetryDeclined = useCallback(() => {
    const winnerId = battleBackRetryOfferWinnerId
    dispatch(clearBattleBackRetryOffer())
    finalizeBattleBackOutcome(winnerId)
  }, [battleBackRetryOfferWinnerId, dispatch, finalizeBattleBackOutcome])

  const handleBattleBackReturnDone = useCallback(() => {
    const returningPlayer = game.players.find((player) => player.id === battleBackReturnDisplayId)
    setBattleBackReturnId(null)
    dispatch({ type: 'game/consumeBattleBackReturn' })
    if (!returningPlayer) {
      dispatch(advance())
      return
    }
    const variants = [
      `${returningPlayer.name} has won the right to rejoin the game. Revenge or repentance—the hub is about to find out.`,
      `${returningPlayer.name} fought back from elimination and reclaimed a place in the game. Old scores are waiting.`,
      `${returningPlayer.name} is back. A second chance has entered the hub, carrying unfinished business.`,
    ]
    const variantIndex =
      Array.from(returningPlayer.id).reduce((sum, char) => sum + char.charCodeAt(0), 0) %
      variants.length
    setBattleBackReturnAnnouncement({
      key: `battle_back_return_${returningPlayer.id}`,
      title: `${returningPlayer.name} Returns`,
      subtitle: variants[variantIndex],
      isLive: true,
      autoDismissMs: null,
    })
  }, [battleBackReturnDisplayId, dispatch, game.players])

  const handleBattleBackReturnAnnouncementDismiss = useCallback(() => {
    setBattleBackReturnAnnouncement(null)
    dispatch(advance())
  }, [dispatch])

  // ── Public Favorite ──────────────────────────────────────────────────────
  const favoritePlayer = game.favoritePlayer
  // The host already introduces this vote. Own the viewport as soon as it is
  // active, including restored saves that still carry the old announcement flag.
  const showFavoriteVoting = favoritePlayer?.active === true
  useEffect(() => {
    if (!favoritePlayer?.active || favoritePlayer.votingStarted) return
    dispatch(openFavoritePlayerVoting())
  }, [dispatch, favoritePlayer?.active, favoritePlayer?.votingStarted])

  const handleFavoriteComplete = useCallback(
    (winnerId: string) => {
      dispatch(resolveFavoritePlayerWinner(winnerId))
      dispatch(awardFavoritePrize())
      dispatch(resumeAfterPublicFavorite({ winnerId }))
    },
    [dispatch]
  )

  const handleForecastAward = useCallback(
    (eventId: string) => dispatch(awardPublicFavoriteForecast({ eventId })),
    [dispatch]
  )

  return {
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
    democraciaVoteRecorded,
    democraciaResultsParticipants,
    handleDemocraciaResultsDone,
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
  }
}

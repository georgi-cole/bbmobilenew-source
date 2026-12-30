import { useCallback, useEffect, useRef, useState } from 'react'
import { useStore } from 'react-redux'
import { isPracticeDayRuntime } from '../../../onboarding/practiceDayRuntime'
import {
  applyF3MinigameWinner,
  applyMinigameWinner,
  registerBatteryLowVoteEffects,
  updateGamePRs,
} from '../../../store/gameSlice'
import {
  acceptChallengeResult,
  checkpointChallengeResult,
  clearChallengeIfCurrent,
  completeChallenge,
  isUnstartedOnlineAttempt,
  noteDemocraciaSkippedLoh,
  replaceUnavailableOnlineChallenge,
  selectPendingChallenge,
  startChallenge,
} from '../../../store/challengeSlice'
import { useAppSelector } from '../../../store/hooks'
import {
  persistCompetitionCheckpoint,
  type AppDispatch,
  type RootState,
} from '../../../store/store'
import type { CeremonyTile } from '../../../components/CeremonyOverlay/CeremonyOverlay'
import type { ReactMinigameCompletion } from '../../../components/MinigameHost/MinigameHost'
import type { SpectatorVariant } from '../../../components/ui/SpectatorView'
import type { Player } from '../../../types'
import { isPlacementRankingGame } from '../../../minigames/registry'
import { loadOnlineMinigameCatalog, USE_ONLINE_MINIGAMES } from '../../../minigames/onlineRotation'
import type { OnlineMinigameCatalog } from '../../../content/onlineMinigameCatalog'
import { statusBadgeImageSrc } from '../../../utils/statusBadges'
import { expandCupidIds, isCupidArrowActive } from '../../../features/twists/cupidArrow'
import { updateRelationship } from '../../../social/socialSlice'
import {
  createAbandonedChallengeResult,
  isCurrentChallengeResolution,
  rankChallengeResults,
  recoverCommittedChallengeResult,
} from '../../../store/challengeResults'

const LOH_BADGE_SRC = statusBadgeImageSrc('loh')
const POS_BADGE_SRC = statusBadgeImageSrc('pos')
const NOMINATION_BADGE_SRC = statusBadgeImageSrc('nominated')
const EXITED_PLAYER_SORT_VALUE = Number.NEGATIVE_INFINITY

function competitionScope(state: RootState): string {
  const profile = state.profiles?.activeProfileId ?? (state.profiles?.isGuest ? 'guest' : 'none')
  const game = state.game
  return `${profile}:${game.gameId || `${game.seed}:${game.season}`}:${game.week}`
}

interface UseCompetitionFlowOptions {
  game: RootState['game']
  humanPlayer: Player | undefined
  aliveIds: string[]
  hohCompParticipants: string[]
  humanIsOutgoingHoh: boolean
  spectatorReactEnabled: boolean
  spectatorMode: boolean
  dispatch: AppDispatch
}

/**
 * Owns challenge startup, result normalization, winner ceremonies, and legacy
 * spectator routing. Feature reducers remain authoritative for game outcomes.
 */
export function useCompetitionFlow({
  game,
  humanPlayer,
  aliveIds,
  hohCompParticipants,
  humanIsOutgoingHoh,
  spectatorReactEnabled,
  spectatorMode,
  dispatch,
}: UseCompetitionFlowOptions) {
  const store = useStore<RootState>()
  const pendingChallenge = useAppSelector(selectPendingChallenge)
  const scope = useAppSelector(competitionScope)
  // ── Lifted-tile reveal — deferred LOH / POS winner commit ────────────────
  // When MinigameHost reports a winner, the live roster tile is cloned into a
  // fixed animation layer, awarded its badge, and returned to its newly measured
  // roster position. Only then do we dispatch applyMinigameWinner. If the live
  // tile is unavailable (tests / headless), the store mutation continues safely.
  //
  // pendingWinnerDispatchRef stores the deferred thunk so handleCeremonyDone
  // can call it without stale-closure issues.
  const [pendingWinnerState, setPendingWinnerCeremony] = useState<{
    scope: string
    runId: string
    winnerId: string
    voxLastPlaceId?: string
    targetIds: string[]
    tiles: CeremonyTile[]
    caption: string
    subtitle?: string
    ariaLabel: string
  } | null>(null)
  const pendingWinnerCeremony = pendingWinnerState?.scope === scope ? pendingWinnerState : null
  const [finalThreeTransition, setFinalThreeTransition] = useState<{
    scope: string
    runId: string
  } | null>(null)
  const pendingFinalThreeTransition =
    finalThreeTransition?.scope === scope ? finalThreeTransition : null
  const previousScope = useRef(scope)
  const pendingWinnerDispatchRef = useRef<{ id: string; commit: () => void } | null>(null)
  const acceptedRecoveryRef = useRef<string | null>(null)

  useEffect(() => {
    if (previousScope.current === scope) return
    previousScope.current = scope
    pendingWinnerDispatchRef.current = null
  }, [scope])

  const commitPendingWinner = useCallback((expectedId?: string) => {
    const pending = pendingWinnerDispatchRef.current
    if (!pending || (expectedId !== undefined && pending.id !== expectedId)) return false
    // Clear before dispatch so navigation or re-entrant updates cannot award twice.
    pendingWinnerDispatchRef.current = null
    pending.commit()
    return true
  }, [])

  const handleWinnerCeremonyDone = useCallback(() => {
    const id = pendingWinnerCeremony?.runId
    if (id && commitPendingWinner(id)) setPendingWinnerCeremony(null)
  }, [commitPendingWinner, pendingWinnerCeremony?.runId])

  const handleFinalThreeTransitionDone = useCallback(() => {
    if (pendingFinalThreeTransition && commitPendingWinner(pendingFinalThreeTransition.runId)) {
      setFinalThreeTransition(null)
    }
  }, [commitPendingWinner, pendingFinalThreeTransition])

  // Continue has accepted this result. Leaving during its visual reveal must
  // keep that accepted outcome rather than schedule a fresh competition.
  useEffect(
    () => () => {
      commitPendingWinner()
    },
    [commitPendingWinner]
  )

  // Democracia substitutes the entire LOH competition. Persist only the skipped
  // day and its would-be LOH roster size so next day's eligible signature
  // games may receive a priority boost (no deferred minigame is queued).
  useEffect(() => {
    if (game.democracia?.active && game.democracia.activatedDay === game.week) {
      dispatch(
        noteDemocraciaSkippedLoh({
          day: game.week,
          playerCount: hohCompParticipants.length || aliveIds.length,
        })
      )
    }
  }, [
    game.democracia?.active,
    game.democracia?.activatedDay,
    game.week,
    hohCompParticipants.length,
    aliveIds.length,
    dispatch,
  ])

  useEffect(() => {
    if (USE_ONLINE_MINIGAMES && !isPracticeDayRuntime) void loadOnlineMinigameCatalog()
  }, [])

  // ── Auto-start challenge on competition phase transitions ─────────────────
  // The challenge system (startChallenge / MinigameHost) is the sole owner of
  // game selection for LOH and POS competitions. It picks a random game from
  // the registry, pre-computes AI scores appropriate for that game's metric kind,
  // and handles the rules modal → countdown → game → results flow.
  //
  // LOH eligibility rule: the outgoing LOH (prevHohId) cannot compete in the
  // next week's LOH competition. They are excluded from the participant list.
  // When the human player is the outgoing LOH, no challenge is started at all
  // (the winner is determined randomly via advance() instead).
  const democraciaOverridesLoh =
    game.phase === 'loh_comp' &&
    game.democracia?.active === true &&
    game.democracia.activatedDay === game.week
  const canStartOrdinaryChallenge =
    (game.phase === 'loh_comp' || game.phase === 'pos_comp') &&
    !democraciaOverridesLoh &&
    !pendingChallenge &&
    !humanIsOutgoingHoh &&
    !pendingWinnerCeremony
  const ordinaryParticipants = game.phase === 'loh_comp' ? hohCompParticipants : aliveIds
  const waitingForOnlineCatalog =
    canStartOrdinaryChallenge &&
    USE_ONLINE_MINIGAMES &&
    !isPracticeDayRuntime &&
    aliveIds.length > 3 &&
    humanPlayer !== undefined &&
    ordinaryParticipants.includes(humanPlayer.id) &&
    globalThis.navigator?.onLine !== false

  useEffect(() => {
    if (!canStartOrdinaryChallenge) return
    const prizeType = game.phase === 'pos_comp' ? 'POS' : 'LOH'
    const launch = (onlineCatalog?: OnlineMinigameCatalog | null) =>
      dispatch(startChallenge(game.seed, ordinaryParticipants, { prizeType, onlineCatalog }))
    if (!waitingForOnlineCatalog) {
      launch()
      return
    }

    let current = true
    void loadOnlineMinigameCatalog().then((catalog) => {
      const latest = store.getState()
      if (
        current &&
        !latest.challenge.pending &&
        latest.game.phase === game.phase &&
        competitionScope(latest) === scope
      ) {
        launch(catalog)
      }
    })
    return () => {
      current = false
    }
  }, [
    canStartOrdinaryChallenge,
    game.phase,
    game.seed,
    dispatch,
    ordinaryParticipants,
    scope,
    store,
    waitingForOnlineCatalog,
  ])

  // ── Auto-start challenge for Final 3 minigame phases ─────────────────────
  // When advance() sets phase to final3_comp*_minigame (because a human is
  // participating), start the challenge system so MinigameHost renders.
  const isF3MinigamePhase =
    game.phase === 'final3_comp1_minigame' ||
    game.phase === 'final3_comp2_minigame' ||
    game.phase === 'final3_comp3_minigame'

  useEffect(() => {
    if (!isF3MinigamePhase || !game.minigameContext) return
    const { phaseKey, seed, participants } = game.minigameContext
    // Replace only an untouched Part 3 challenge saved by a previous build.
    const replaceUnstartedDuel =
      phaseKey === 'final3_comp3' &&
      pendingChallenge?.origin?.phase === game.phase &&
      pendingChallenge.origin.gameId === game.gameId &&
      pendingChallenge.origin.week === game.week &&
      pendingChallenge.phase === 'rules' &&
      pendingChallenge.attempt?.status === 'ready' &&
      pendingChallenge.attempt.number === 0 &&
      pendingChallenge.game.key !== 'downMemoryLane' &&
      !store.getState().challenge.debug.forceGameKey
    if (!pendingChallenge || replaceUnstartedDuel) {
      dispatch(startChallenge(seed, participants))
    }
  }, [
    isF3MinigamePhase,
    game.phase,
    game.gameId,
    game.week,
    pendingChallenge,
    game.minigameContext,
    dispatch,
    store,
  ])

  // ── Legacy 'spectator:show' event listener ─────────────────────────────────
  // The legacySpectatorAdapter dispatches this event when window.Spectator.show()
  // is called by legacy minigame code. The full event payload (variant, minigameId,
  // winnerId) is stored in state so repeated events update the mounted overlay.
  const [spectatorLegacyPayload, setSpectatorLegacyPayload] = useState<{
    competitorIds: string[]
    variant?: SpectatorVariant
    minigameId?: string
    winnerId?: string
  } | null>(null)
  const spectatorLegacyActive = spectatorLegacyPayload !== null

  // Keep a ref to the current players list so the event handler always validates
  // against up-to-date player IDs without needing to re-register on every change.
  const playersRef = useRef(game.players)
  useEffect(() => {
    playersRef.current = game.players
  }, [game.players])

  // Keep a ref to spectatorMode so the event handler reads the current value
  // without needing to re-register on every settings change.
  const spectatorModeRef = useRef(spectatorMode)
  useEffect(() => {
    spectatorModeRef.current = spectatorMode
  }, [spectatorMode])

  useEffect(() => {
    if (!spectatorReactEnabled) return
    function handleSpectatorShow(e: Event) {
      if (!spectatorModeRef.current) return
      const detail = (
        e as CustomEvent<{
          competitorIds?: string[]
          variant?: string
          minigameId?: string
          winnerId?: string
        }>
      ).detail
      const rawIds = detail?.competitorIds ?? []
      // Validate IDs against the current players list (via ref to avoid stale closure).
      const validIds = rawIds.filter((id) => playersRef.current.some((p) => p.id === id))
      if (!validIds.length) return
      const variant = (['holdwall', 'trivia', 'maze'] as SpectatorVariant[]).includes(
        detail?.variant as SpectatorVariant
      )
        ? (detail.variant as SpectatorVariant)
        : undefined
      setSpectatorLegacyPayload({
        competitorIds: validIds,
        variant,
        minigameId: detail?.minigameId ?? undefined,
        winnerId: detail?.winnerId ?? undefined,
      })
    }
    window.addEventListener('spectator:show', handleSpectatorShow)
    return () => window.removeEventListener('spectator:show', handleSpectatorShow)
  }, [spectatorReactEnabled]) // re-registers if the feature flag is toggled; players accessed via ref above

  const handleSpectatorLegacyDone = useCallback(() => {
    setSpectatorLegacyPayload(null)
  }, [])

  const handleChallengeDone = useCallback(
    (rawValue: number, partial?: boolean, reactCompletion?: ReactMinigameCompletion) => {
      if (!pendingChallenge) return

      const current = store.getState()
      const livePending = current.challenge.pending
      if (!livePending || livePending.id !== pendingChallenge.id) return
      if ((livePending.attempt?.number ?? 0) !== (pendingChallenge.attempt?.number ?? 0)) return
      if (livePending.attempt?.status === 'accepted' && !livePending.restored) return
      if (
        pendingChallenge.origin &&
        (pendingChallenge.origin.gameId !== current.game.gameId ||
          pendingChallenge.origin.week !== current.game.week)
      )
        return
      const recoveringAccepted =
        livePending.restored === true && livePending.attempt?.status === 'accepted'
      const alreadyRecorded = current.challenge.history.some(
        (run) => run.id === pendingChallenge.id
      )

      // Capture challenge fields now — completeChallenge() will clear
      // pendingChallenge from Redux, but this closure still holds it.
      const capturedParticipants = pendingChallenge.participants
      const capturedGameKey = pendingChallenge.game.key
      const scheduledWinnerId =
        partial && !isPracticeDayRuntime && pendingChallenge.forcedWinnerId === humanPlayer?.id
          ? undefined
          : pendingChallenge.forcedWinnerId
      // prizeType was recorded at challenge-start and is reliable even
      // after the phase advances (feature thunks can transition
      // loh_comp → loh_results before this callback fires).
      // For backward compatibility with older saves where prizeType may be
      // missing, fall back to deriving from the current game.phase using
      // the same logic as MinigameHost gameOptions.
      const capturedPrizeType =
        pendingChallenge.prizeType ?? (game.phase === 'pos_comp' ? 'POS' : 'LOH')

      // Build raw results for all challenge participants using pre-computed
      // AI scores (appropriate for the selected game's metric kind).
      const rankingOnlyGame = isPlacementRankingGame(pendingChallenge.game)
      const rawResults =
        partial && rankingOnlyGame && !reactCompletion?.rawResults
          ? capturedParticipants
              .map((id) => ({
                playerId: id,
                sortValue:
                  id === humanPlayer?.id
                    ? EXITED_PLAYER_SORT_VALUE
                    : (pendingChallenge.aiScores[id] ?? 0),
              }))
              .sort((a, b) => b.sortValue - a.sortValue)
              .map((entry, index, ordered) => ({
                playerId: entry.playerId,
                rawValue: ordered.length - index,
              }))
          : capturedParticipants.map((id) => ({
              playerId: id,
              rawValue:
                reactCompletion?.rawResults?.[id] ??
                (id === humanPlayer?.id ? rawValue : (pendingChallenge.aiScores[id] ?? rawValue)),
              // Forward time-based tiebreaker: human's comes from the minigame
              // (via reactCompletion.tiebreakerMs); AI tiebreakers are pre-simulated
              // in startChallenge and stored alongside aiScores.
              ...(id === humanPlayer?.id
                ? reactCompletion?.tiebreakerMs != null
                  ? { tiebreaker: reactCompletion.tiebreakerMs }
                  : {}
                : pendingChallenge.aiTiebreakers?.[id] != null
                  ? { tiebreaker: pendingChallenge.aiTiebreakers[id] }
                  : {}),
            }))
      const reportedWinnerId =
        reactCompletion?.authoritativeWinnerId != null &&
        capturedParticipants.includes(reactCompletion.authoritativeWinnerId)
          ? reactCompletion.authoritativeWinnerId
          : null
      const reportedWinnerIds = (reactCompletion?.authoritativeWinnerIds ?? []).filter((id) =>
        capturedParticipants.includes(id)
      )
      const reportedLastPlaceId =
        reactCompletion?.authoritativeLastPlaceId != null &&
        capturedParticipants.includes(reactCompletion.authoritativeLastPlaceId) &&
        reactCompletion.authoritativeLastPlaceId !== reportedWinnerId
          ? reactCompletion.authoritativeLastPlaceId
          : null
      const ranked = rankChallengeResults(pendingChallenge, rawResults, {
        partial,
        humanId: humanPlayer?.id,
        authoritativeRankedIds: reactCompletion?.authoritativeRankedIds,
      })
      const pressurePlankRanking = capturedGameKey === 'pressurePlank' ? ranked : null
      const explicitWinnerId = partial
        ? (reportedWinnerId ?? ranked[0]?.playerId)
        : (pressurePlankRanking?.[0]?.playerId ?? reportedWinnerId)
      const explicitLastPlaceId =
        pressurePlankRanking?.[pressurePlankRanking.length - 1]?.playerId ?? reportedLastPlaceId
      // An abandoned placement competition has no component-owned completion
      // payload because the game was unmounted. The pre-ranked partial results
      // are authoritative for that exit: the human is last and the best
      // remaining competitor wins. Never let the generic participant[0]
      // fallback turn an exit into a victory (especially in Final 3).
      const abandonedPlacementWinnerId =
        partial && rankingOnlyGame
          ? (rawResults.find((result) => result.playerId !== humanPlayer?.id)?.playerId ?? null)
          : null
      const authoritativeWinnerId = explicitWinnerId ?? abandonedPlacementWinnerId

      const expectedPhase = capturedPrizeType === 'POS' ? 'pos_comp' : 'loh_comp'
      const featureAlreadyResolved = isCurrentChallengeResolution(pendingChallenge, current.game)

      dispatch(
        acceptChallengeResult({
          id: pendingChallenge.id,
          number: livePending.attempt?.number ?? 0,
          result: {
            rawValue,
            partial: partial === true,
            ...(reactCompletion ? { completion: reactCompletion } : {}),
          },
        })
      )
      // Save the accepted result before any campaign reducer can advance the week.
      void persistCompetitionCheckpoint()
      const measuredWinnerIdForOverride = authoritativeWinnerId ?? ranked[0]?.playerId
      const winnerOverride =
        scheduledWinnerId &&
        measuredWinnerIdForOverride &&
        scheduledWinnerId !== measuredWinnerIdForOverride
          ? {
              configuredWinnerId: scheduledWinnerId,
              measuredWinnerId: measuredWinnerIdForOverride,
            }
          : undefined

      if (import.meta.env.DEV) {
        console.log('[LOH_CROWN] MinigameHost onDone — challenge completion', {
          capturedGameKey,
          capturedParticipants,
          rawValue: rawResults.find((r) => r.playerId === humanPlayer?.id)?.rawValue,
          rawResults,
          reactCompletion,
          explicitWinnerId,
          abandonedPlacementWinnerId,
          partial,
          pendingChallengeAiScores: pendingChallenge.aiScores,
        })
      }

      const scoreWinnerId = dispatch(
        completeChallenge(rawResults, {
          authoritativeWinnerId: scheduledWinnerId ?? authoritativeWinnerId,
          partial: partial === true,
          keepPending: true,
          skipSeasonUpdate: featureAlreadyResolved,
          authoritativeRankedIds: reactCompletion?.authoritativeRankedIds,
          ...(winnerOverride ? { winnerOverride } : {}),
        })
      ) as string | null

      if (
        !alreadyRecorded &&
        !partial &&
        capturedGameKey === 'batteryLow' &&
        reactCompletion?.batteryLowVoteEffects &&
        Object.keys(reactCompletion.batteryLowVoteEffects).length > 0
      ) {
        dispatch(registerBatteryLowVoteEffects(reactCompletion.batteryLowVoteEffects))
      }
      if (!alreadyRecorded && !partial && capturedGameKey === 'mysticChamber') {
        const playerIds = new Set(current.game.players.map((player) => player.id))
        for (const effect of reactCompletion?.mysticChamberRelationships ?? []) {
          if (playerIds.has(effect.source) && playerIds.has(effect.target)) {
            dispatch(
              updateRelationship({
                ...effect,
                actionSource: 'system',
                realityMeaningful: true,
              })
            )
          }
        }
      }

      if (import.meta.env.DEV) {
        console.log('[LOH_CROWN] completeChallenge returned scoreWinnerId', {
          scoreWinnerId,
          capturedGameKey,
        })
      }
      // Only record personal records for valid (non-early-exit) completions.
      // A partial=true exit uses rawValue=0 for the human and would
      // incorrectly set a "best" 0-score for lowerBetter games.
      if (!alreadyRecorded && !partial) {
        dispatch(
          updateGamePRs({
            gameKey: capturedGameKey,
            scores: Object.fromEntries(rawResults.map((r) => [r.playerId, Math.round(r.rawValue)])),
            lowerIsBetter: pendingChallenge.game.scoringAdapter === 'lowerBetter',
          })
        )
      }

      // ── Final 3 minigame completion ──────────────────────────────────
      // Apply the winner to the Final 3 part (no ceremony overlay for F3 parts).
      const originIsFinalThree = /^final3_comp[123]_minigame$/.test(
        pendingChallenge.origin?.phase ?? ''
      )
      if (isF3MinigamePhase || originIsFinalThree) {
        const acceptedScope = competitionScope(current)
        const commitFinalThree = () => {
          const latest = store.getState()
          if (competitionScope(latest) !== acceptedScope) return
          if (
            latest.challenge.pending?.id !== pendingChallenge.id ||
            (latest.challenge.pending.attempt?.number ?? 0) !==
              (pendingChallenge.attempt?.number ?? 0)
          )
            return
          if (!originIsFinalThree || latest.game.phase === pendingChallenge.origin?.phase) {
            dispatch(applyF3MinigameWinner(scoreWinnerId ?? capturedParticipants[0]))
          }
          dispatch(clearChallengeIfCurrent(pendingChallenge.id))
          void persistCompetitionCheckpoint()
        }
        if (recoveringAccepted) {
          commitFinalThree()
        } else {
          pendingWinnerDispatchRef.current = { id: pendingChallenge.id, commit: commitFinalThree }
          setFinalThreeTransition({ scope: acceptedScope, runId: pendingChallenge.id })
        }
        return
      }

      // ── LOH / POS completion (ceremony overlay) ──────────────────────
      // Use prize type captured at challenge-start; game.phase may have
      // already advanced if a feature thunk (e.g. resolveHoldTheWallOutcome,
      // resolveGlassBridgeOutcome) applied the winner synchronously before
      // this callback fires.
      const isHohComp = capturedPrizeType === 'LOH'
      const isVoxComp = isHohComp && game.voxPopuli?.status === 'active'
      const isVoxFinalFourComp = isVoxComp && aliveIds.length === 4
      const isVoxImmunityComp = isVoxComp && !isVoxFinalFourComp
      const winSymbol = isVoxFinalFourComp
        ? '🏆'
        : isVoxImmunityComp
          ? '🛡️'
          : isHohComp
            ? '👑'
            : '🛡️'
      const winLabel = isVoxFinalFourComp
        ? 'the Final 4 Competition'
        : isVoxImmunityComp
          ? 'Immunity'
          : isHohComp
            ? 'Leader of the Hub'
            : 'Power of Safety'
      const winBadgeCode = isVoxFinalFourComp
        ? undefined
        : isVoxImmunityComp
          ? 'immune'
          : isHohComp
            ? 'loh'
            : 'pos'

      // Prefer the canonical winner already committed to the store by the
      // game's feature thunk.  storeRef gives the live Redux state — not
      // the React-render closure — so same-event dispatches (e.g. the
      // "Claim Prize" button that calls resolveCompetitionOutcome() and
      // onComplete() in the same handler) are also captured correctly.
      const liveState = store.getState()
      const featureAppliedWinner = isHohComp ? liveState.game.lohId : liveState.game.posWinnerId
      const finalWinnerId =
        (featureAlreadyResolved ? featureAppliedWinner : null) ??
        scheduledWinnerId ??
        explicitWinnerId ??
        (featureAppliedWinner && capturedParticipants.includes(featureAppliedWinner)
          ? featureAppliedWinner
          : (scoreWinnerId ?? capturedParticipants[0]))

      const missionRanked = ranked
      const missionScores = Object.fromEntries(
        missionRanked.map((result) => [result.playerId, result.score])
      )
      const missionPlacements = missionRanked.map((result) => result.playerId)
      // The host has the only complete result table for this flow. Preserve it
      // through the ceremony handoff so mission tracking reads the displayed
      // outcome rather than reconstructing it from a winner-only payload.
      const missionReceipt = {
        participants: capturedParticipants,
        scores: missionScores,
        placements: missionPlacements,
        runId: pendingChallenge.id,
        gameKey: capturedGameKey,
        gameId: pendingChallenge.origin?.gameId,
        originPhase: pendingChallenge.origin?.phase,
        attemptNumber: livePending.attempt?.number ?? 0,
        prizeType: capturedPrizeType,
        ...(scheduledWinnerId && explicitWinnerId && scheduledWinnerId !== explicitWinnerId
          ? {
              winnerOverride: {
                configuredWinnerId: scheduledWinnerId,
                measuredWinnerId: explicitWinnerId,
              },
            }
          : {}),
      }

      if (import.meta.env.DEV) {
        console.log('[LOH_CROWN] winner resolution in GameScreen', {
          capturedGameKey,
          capturedPrizeType,
          capturedParticipants,
          rawResults,
          explicitWinnerId,
          featureAppliedWinner,
          scoreWinnerId,
          finalWinnerId,
          fallbackWasCapturedParticipants0:
            !explicitWinnerId && !featureAppliedWinner && !scoreWinnerId,
          liveHohId: liveState.game.lohId,
          livePhase: liveState.game.phase,
        })
      }

      // Compute the last-place finisher for this competition.
      // For LOH: also used by applyMinigameWinner for the third-nominee rule
      // (the worst LOH finisher becomes an eligible third nominee).
      // For POS: needed by adsMiddleware to detect competition_retry eligibility.
      // Note: for feature-managed games (holdTheWall, glassBridge, etc.)
      // the feature thunk has already called applyMinigameWinner with its own lastPlaceId,
      // so the idempotency guard will skip this call.
      const compLastPlaceId = (() => {
        if (partial && humanPlayer?.id && capturedParticipants.includes(humanPlayer.id)) {
          if (import.meta.env.DEV) {
            console.log('[ads] competition_retry last place forced to human due to early exit', {
              humanId: humanPlayer.id,
              capturedGameKey,
              capturedPrizeType,
            })
          }
          return humanPlayer.id
        }
        if (explicitLastPlaceId) return explicitLastPlaceId
        // ranked is sorted best → worst (highest canonical score first).
        // Reverse to find the last non-winner (worst finisher).
        const confirmedWinners = new Set(
          reportedWinnerIds.length > 1 ? reportedWinnerIds : [finalWinnerId]
        )
        const lastNonWinner = [...missionRanked]
          .reverse()
          .find((result) => !confirmedWinners.has(result.playerId))
        return lastNonWinner?.playerId ?? null
      })()

      const winnerIds = expandCupidIds(
        game,
        scheduledWinnerId
          ? [finalWinnerId]
          : reportedWinnerIds.length > 1
            ? reportedWinnerIds
            : [finalWinnerId]
      )
      const winnerPlayers = winnerIds
        .map((id) => game.players.find((player) => player.id === id))
        .filter((player): player is Player => Boolean(player))
      if (winnerPlayers.length === 0) {
        // Defensive fallback: an invalid winner cannot produce a ceremony.
        const latest = store.getState()
        if (latest.game.phase === expectedPhase && !featureAlreadyResolved) {
          dispatch(
            applyMinigameWinner({
              winnerId: finalWinnerId,
              ...(reportedWinnerIds.length > 1 ? { coWinnerIds: reportedWinnerIds } : {}),
              lastPlaceId: compLastPlaceId,
              lastPlaceType: reactCompletion?.lastPlaceType,
              skipSeasonUpdate: true,
              ...missionReceipt,
            })
          )
        }
        dispatch(clearChallengeIfCurrent(pendingChallenge.id))
        void persistCompetitionCheckpoint()
        return
      }
      // Defer the store mutation until after the CeremonyOverlay completes.
      if (import.meta.env.DEV) {
        console.log('[LOH_CROWN] LOH_CROWN_ANIM_STARTED', {
          winnerId: finalWinnerId,
          label: winLabel,
          screen: 'GameScreen',
          storeHohId: liveState.game.lohId,
          phase: liveState.game.phase,
          capturedGameKey,
        })
      } else {
        console.log('LOH_CROWN_ANIM_STARTED', {
          winnerId: finalWinnerId,
          label: winLabel,
          screen: 'GameScreen',
        })
      }
      const winnerTileMetadata: CeremonyTile[] = winnerPlayers.map((winnerPlayer) => ({
        rect: null,
        badge: winSymbol,
        badgeImageSrc: !isVoxComp ? (isHohComp ? LOH_BADGE_SRC : POS_BADGE_SRC) : undefined,
        badgeCode: winBadgeCode,
        badgeVariant:
          !isVoxComp && isCupidArrowActive(game)
            ? isHohComp
              ? 'cupid-kiss'
              : 'cupid-hug'
            : undefined,
        badgeStart: 'center',
        badgeLabel: `${winnerPlayer.name} wins ${winLabel}`,
      }))
      const voxLastPlace =
        isVoxImmunityComp && compLastPlaceId && !winnerIds.includes(compLastPlaceId)
          ? game.players.find((player) => player.id === compLastPlaceId)
          : undefined
      const voxLastPlaceId = voxLastPlace?.id
      const ceremonyTargetIds = voxLastPlaceId ? [...winnerIds, voxLastPlaceId] : winnerIds
      const ceremonyTiles: CeremonyTile[] = voxLastPlace
        ? [
            ...winnerTileMetadata,
            {
              rect: null,
              badge: '❓',
              badgeImageSrc: NOMINATION_BADGE_SRC,
              badgeCode: 'nominated',
              badgeStart: 'center',
              badgeLabel: `${voxLastPlace.name} is nominated for finishing last`,
              glowTone: 'danger',
            },
          ]
        : winnerTileMetadata
      const winnerNames = winnerPlayers.map((player) => player.name).join(' & ')
      const managerOverrideCopy =
        scheduledWinnerId && explicitWinnerId && scheduledWinnerId !== explicitWinnerId
          ? isPracticeDayRuntime
            ? ' Practice power awarded for the tutorial.'
            : ' Game Manager override.'
          : ''
      const voxLastPlaceCopy = voxLastPlace
        ? ` ${voxLastPlace.name} finishes last and is nominated.`
        : ''
      const acceptedScope = competitionScope(liveState)
      const acceptedRunId = pendingChallenge.id
      const commitWinner = () => {
        const latest = store.getState()
        if (latest.challenge.pending?.id !== pendingChallenge.id) return
        if (
          (latest.challenge.pending.attempt?.number ?? 0) !==
          (pendingChallenge.attempt?.number ?? 0)
        )
          return
        if (
          pendingChallenge.origin &&
          (pendingChallenge.origin.gameId !== latest.game.gameId ||
            pendingChallenge.origin.week !== latest.game.week)
        )
          return
        if (latest.game.phase === expectedPhase && !featureAlreadyResolved) {
          dispatch(
            applyMinigameWinner({
              winnerId: finalWinnerId,
              ...(reportedWinnerIds.length > 1 ? { coWinnerIds: reportedWinnerIds } : {}),
              lastPlaceId: compLastPlaceId,
              lastPlaceType: reactCompletion?.lastPlaceType,
              skipSeasonUpdate: true,
              ...missionReceipt,
            })
          )
        }
        dispatch(clearChallengeIfCurrent(pendingChallenge.id))
        void persistCompetitionCheckpoint()
      }
      if (recoveringAccepted) {
        commitWinner()
        return
      }
      pendingWinnerDispatchRef.current = {
        id: acceptedRunId,
        commit: () => {
          if (competitionScope(store.getState()) !== acceptedScope) return
          commitWinner()
        },
      }
      void persistCompetitionCheckpoint()
      setPendingWinnerCeremony({
        scope: acceptedScope,
        runId: acceptedRunId,
        winnerId: finalWinnerId,
        ...(voxLastPlaceId ? { voxLastPlaceId } : {}),
        targetIds: ceremonyTargetIds,
        // Geometry is deliberately absent: the lift animation resolves and
        // snapshots the live roster element after MinigameHost has unmounted.
        tiles: ceremonyTiles,
        caption: `${winnerNames} ${isCupidArrowActive(game) ? 'win' : 'wins'} ${winLabel}!${voxLastPlaceCopy}${managerOverrideCopy}`,
        subtitle: winSymbol,
        ariaLabel: `${winnerNames} ${isCupidArrowActive(game) ? 'win' : 'wins'} ${winLabel}.${voxLastPlaceCopy}${managerOverrideCopy}`,
      })
    },
    [aliveIds.length, dispatch, game, humanPlayer, isF3MinigamePhase, pendingChallenge, store]
  )

  useEffect(() => {
    if (!pendingChallenge) return
    const origin = pendingChallenge.origin
    if (origin && (origin.gameId !== game.gameId || origin.week !== game.week)) {
      dispatch(clearChallengeIfCurrent(pendingChallenge.id))
      return
    }
    if (!pendingChallenge.restored || !pendingChallenge.attempt) return
    if (pendingChallenge.attempt.status === 'playing') {
      const { id, attempt } = pendingChallenge
      if (
        isUnstartedOnlineAttempt(pendingChallenge) &&
        dispatch(replaceUnavailableOnlineChallenge({ id, number: attempt.number }))
      ) {
        void persistCompetitionCheckpoint()
        return
      }
      const result =
        recoverCommittedChallengeResult(pendingChallenge, store.getState().game) ??
        createAbandonedChallengeResult(pendingChallenge, humanPlayer?.id)
      dispatch(
        checkpointChallengeResult({
          id: pendingChallenge.id,
          number: pendingChallenge.attempt.number,
          result,
        })
      )
      void persistCompetitionCheckpoint()
    } else if (pendingChallenge.attempt.status === 'accepted') {
      const { rawValue, partial, completion } = pendingChallenge.attempt.result
      const attemptNumber = pendingChallenge.attempt.number
      const recoveryToken = `${pendingChallenge.id}:${attemptNumber}`
      if (acceptedRecoveryRef.current === recoveryToken) return
      acceptedRecoveryRef.current = recoveryToken
      queueMicrotask(() => {
        const latest = store.getState().challenge.pending
        if (
          latest?.id !== pendingChallenge.id ||
          latest.attempt?.number !== attemptNumber ||
          latest.attempt.status !== 'accepted' ||
          latest.restored !== true
        )
          return
        handleChallengeDone(rawValue, partial, completion)
      })
    }
  }, [
    dispatch,
    game.gameId,
    game.week,
    handleChallengeDone,
    humanPlayer?.id,
    pendingChallenge,
    store,
  ])

  return {
    pendingChallenge,
    waitingForOnlineCatalog,
    isF3MinigamePhase,
    pendingWinnerCeremony,
    pendingFinalThreeTransition,
    handleFinalThreeTransitionDone,
    handleWinnerCeremonyDone,
    handleChallengeDone,
    spectatorLegacyPayload,
    spectatorLegacyActive,
    handleSpectatorLegacyDone,
  }
}

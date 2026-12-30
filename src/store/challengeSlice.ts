import {
  captureSeasonAiRuntime,
  runtimeCompetitionProfile,
  type SeasonAiRuntime,
} from '../ai/competition/seasonAiDifficulty'
import { getMissionOutgoingIds } from '../bb/missionPowers'
// MODULE: src/store/challengeSlice.ts
// Orchestrates the full challenge flow:
//   pickGame → rules modal → 3s countdown → run game → compute scores → apply winner
//
// Uses the existing gameSlice actions (launchMinigame, completeMinigame, etc.)
// and the new minigame registry / scoring modules.

import { createSlice, type PayloadAction } from '@reduxjs/toolkit'
import type { RootState, AppDispatch } from './store'
import { mulberry32 } from './rng'
import { isRemovedMinigameKey, removeObsoleteChallengeData } from './removedMinigameCleanup'
import {
  getCompetitionSeasonState,
  getDefaultCompetitionProfile,
  getMinigameAiModelForGame,
  simulateMinigameAiScore,
} from '../ai/competition'
import { selectNextCompetitionGame } from '../ai/competition/scheduling'
import {
  CLASSIC_CAMPAIGN_ELIGIBLE_GAME_KEYS,
  CLASSIC_CAMPAIGN_GAME_MIN_DAY,
  getClassicCampaignPoolForContext,
  getFinalThreeCompetitionGameKey,
} from '../ai/competition/bracketTemplate'
import { pickCompetitionDirectorGame } from '../ai/competition/competitionDirector'
import { applyCompetitionSeasonUpdate, hydrateGame, selectAlivePlayers } from './gameSlice'
import { hasEffectiveStoreEntitlement } from '../vip/effectiveEntitlements'
import { simulateQuickTapVipAiRace } from '../minigames/quickTapRace/vip/quickTapVipLogic'
import { isSocialChallengeGameKey } from '../minigames/socialChallenges/shared'
import { simulateSocialChallengeScores } from '../minigames/socialChallenges/simulation'
import {
  CURRENT_QUICK_TAP_AI_TUNING,
  LEGACY_QUICK_TAP_AI_TUNING,
  type QuickTapAiTuningVersion,
} from '../ai/competition/quickTapAiTuning'
import {
  pickRandomGame,
  getGame,
  getPoolByFilter,
  supportsPlayerCount,
} from '../minigames/registry'
import type { GameRegistryEntry, GameCategory } from '../minigames/registry'
import { pickOnlineMinigame } from '../minigames/onlineRotation'
import type { OnlineMinigameCatalog } from '../content/onlineMinigameCatalog'
import { isPracticeDayRuntime } from '../onboarding/practiceDayRuntime'
import type { RawResult } from '../minigames/scoring'
import type { CompetitionAttempt, CompetitionResult } from '../minigames/competitionResult'
import { rankChallengeResults } from './challengeResults'
import type { CwgoPrizeType } from '../features/cwgo/cwgoCompetitionSlice'
import { TWIN_SHOCK_LIA_ID } from '../bb/twinShock'
import type { MusicMinigameVariant } from '../services/sound/musicConfig'
import { resolveGameManagerRule } from '../gameManager/gameManager'
import {
  applyCompetitionIntentToScore,
  decideCompetitionIntent,
  type CompetitionIntent,
} from '../social/intelligenceSystem'

// ─── Helpers ──────────────────────────────────────────────────────────────────

/** Simple DJB2 string hash, returns an unsigned 32-bit integer. */
function hashStringU32(s: string): number {
  let h = 5381
  for (let i = 0; i < s.length; i++) {
    h = ((h << 5) + h + s.charCodeAt(i)) >>> 0
  }
  return h
}

function shouldForceTwinShockHintGame(
  state: RootState,
  prizeType?: CwgoPrizeType | string
): boolean {
  const game = state.game
  const isLohChallenge = prizeType === 'LOH' || (prizeType == null && game.phase === 'loh_comp')
  return (
    isLohChallenge &&
    game.week === 5 &&
    game.twinShockResolution == null &&
    game.players.some((player) => player.id === TWIN_SHOCK_LIA_ID && player.status === 'active')
  )
}
// ─── State ────────────────────────────────────────────────────────────────────

export interface ChallengeRun {
  id: string
  gameKey: string
  seed: number
  participants: string[]
  /** Per-player raw values keyed by player ID. */
  rawScores: Record<string, number>
  /** Per-player canonical higher-is-better scores used for ranking; usually 0-1000, but unbounded raw games may exceed it. */
  canonicalScores: Record<string, number>
  ranking?: string[]
  winnerId: string
  timestamp: number
  /** Whether the winner was determined by the game authoritatively. */
  authoritative: boolean
  /** Keep a configured winner distinct from the measured minigame result. */
  winnerOverride?: { configuredWinnerId: string; measuredWinnerId: string }
  /** True when the human dismissed the challenge before it completed. */
  partial?: boolean
  /** Hidden AI intent captured for intelligence and reproducible score analysis. */
  competitionIntents?: Record<string, CompetitionIntent>
}

export interface ChallengeState {
  /** Currently pending challenge (shown to UI). */
  pending: PendingChallenge | null
  /** Telemetry log of completed runs (for reproducibility). */
  history: ChallengeRun[]
  /** Monotonically-increasing nonce used to differentiate per-invocation seeds. */
  nextNonce: number
  /** Last skipped Democracia LOH day and its eligible roster size (one-day priority only). */
  democraciaCarry?: { day: number; playerCount: number }
  /** Debug overrides. */
  debug: {
    forceGameKey?: string
    forceSeed?: number
    skipRules?: boolean
    fastForwardCountdown?: boolean
  }
}

export interface PendingChallenge {
  /** Unique ID for this challenge invocation. */
  id: string
  game: GameRegistryEntry
  seed: number
  participants: string[]
  phase: 'rules' | 'demo' | 'countdown' | 'playing' | 'results' | 'done'
  musicVariant?: MusicMinigameVariant
  /** Pre-simulated deterministic scores for every non-human participant. */
  aiScores: Record<string, number>
  aiRuntime?: SeasonAiRuntime
  quickTapAiTuning?: QuickTapAiTuningVersion
  /**
   * Pre-simulated tiebreaker times (ms) for non-human participants.
   * Only populated for games whose AI model defines `tiebreakerMaxMs`.
   * Lower value = faster = better rank when canonical scores are equal.
   */
  aiTiebreakers?: Record<string, number>
  /** Prize type captured at challenge creation (LOH or POS). */
  prizeType?: CwgoPrizeType | string
  /** A valid producer-selected winner, resolved when this challenge was scheduled. */
  forcedWinnerId?: string
  /** Hidden intention chosen before scores are simulated. */
  competitionIntents?: Record<string, CompetitionIntent>
  /** Durable state for the current play attempt. */
  attempt?: CompetitionAttempt
  /** The online frame confirmed it started this specific attempt. */
  onlineStartedAttempt?: number
  /** Campaign boundary captured when the challenge is scheduled. */
  origin?: { gameId: string; week: number; phase: string }
  /** True only while hydrating an attempt that had already started. */
  restored?: boolean
  /** Acknowledgement at the ready screen. Retained when leaving for Marketplace. */
  premiumOffer?: { attempt: number; decision: 'declined' | 'marketplace' }
}

export interface ChallengeAttemptReference {
  id: string
  number: number
}

export function isUnstartedOnlineAttempt(pending: PendingChallenge): boolean {
  return (
    pending.game.online !== undefined &&
    pending.attempt?.status === 'playing' &&
    pending.onlineStartedAttempt !== pending.attempt.number
  )
}

export function matchReadyChallengeAttempt(
  pending: PendingChallenge | null,
  attempt: ChallengeAttemptReference,
  game: Pick<RootState['game'], 'gameId' | 'week' | 'phase'>
): pending is PendingChallenge {
  return (
    pending?.id === attempt.id &&
    (pending.attempt?.number ?? 0) === attempt.number &&
    (!pending.attempt || pending.attempt.status === 'ready') &&
    (!pending.origin ||
      (pending.origin.gameId === game.gameId &&
        pending.origin.week === game.week &&
        pending.origin.phase === game.phase))
  )
}

const initialState: ChallengeState = {
  pending: null,
  history: [],
  nextNonce: 1,
  debug: {},
}

const LATE_SEASON_PLAYER_THRESHOLD = 6
// Keep a modest history buffer in case the scheduler window expands.
const RECENT_HISTORY_LIMIT = 10

// ─── Slice ───────────────────────────────────────────────────────────────────

const challengeSlice = createSlice({
  name: 'challenge',
  initialState,
  reducers: {
    setPendingChallenge(state, action: PayloadAction<PendingChallenge | null>) {
      state.pending = action.payload
    },
    markOnlineChallengeStarted(state, action: PayloadAction<ChallengeAttemptReference>) {
      const pending = state.pending
      if (
        pending?.id === action.payload.id &&
        pending.game.online &&
        pending.attempt?.status === 'playing' &&
        pending.attempt.number === action.payload.number
      ) {
        pending.onlineStartedAttempt = action.payload.number
      }
    },

    setPendingPhase(state, action: PayloadAction<PendingChallenge['phase']>) {
      if (state.pending && state.pending.attempt?.status !== 'accepted') {
        state.pending.phase = action.payload
        if (action.payload !== 'playing') state.pending.musicVariant = 'normal'
      }
    },

    setPendingMusicVariant(state, action: PayloadAction<MusicMinigameVariant>) {
      if (state.pending) state.pending.musicVariant = action.payload
    },
    answerChallengePremiumOffer(
      state,
      action: PayloadAction<ChallengeAttemptReference & { decision: 'declined' | 'marketplace' }>
    ) {
      const pending = state.pending
      const { id, number, decision } = action.payload
      if (
        pending?.id !== id ||
        (pending.attempt?.number ?? 0) !== number ||
        (pending.attempt && pending.attempt.status !== 'ready')
      )
        return
      pending.premiumOffer = { attempt: number, decision }
    },
    setPendingQuickTapPremiumScores(
      state,
      action: PayloadAction<ChallengeAttemptReference & { aiScores: Record<string, number> }>
    ) {
      const pending = state.pending
      const { id, number, aiScores } = action.payload
      if (
        pending?.id !== id ||
        (pending.attempt?.number ?? 0) !== number ||
        (pending.attempt && pending.attempt.status !== 'ready')
      )
        return
      pending.aiScores = aiScores
      pending.aiTiebreakers = undefined
      pending.forcedWinnerId = undefined
    },

    noteDemocraciaSkippedLoh(state, action: PayloadAction<{ day: number; playerCount: number }>) {
      if (state.democraciaCarry?.day !== action.payload.day) {
        state.democraciaCarry = action.payload
      }
    },

    incrementNonce(state) {
      state.nextNonce = (state.nextNonce + 1) >>> 0 || 1
    },

    recordRun(state, action: PayloadAction<ChallengeRun>) {
      if (isRemovedMinigameKey(action.payload.gameKey)) return
      if (state.history.some((run) => run.id === action.payload.id)) return
      // Keep at most 50 runs for telemetry.
      state.history = [action.payload, ...state.history].slice(0, 50)
    },

    setDebugOverrides(state, action: PayloadAction<ChallengeState['debug']>) {
      state.debug = { ...state.debug, ...action.payload }
    },

    clearDebugOverrides(state) {
      state.debug = {}
    },
    beginChallengeAttempt(state, action: PayloadAction<{ id: string; number: number }>) {
      const pending = state.pending
      if (!pending || pending.id !== action.payload.id) return
      if (pending.attempt && pending.attempt.number !== action.payload.number) return
      if (pending.attempt?.status === 'finished' || pending.attempt?.status === 'accepted') return
      pending.attempt = { number: action.payload.number, status: 'playing' }
      pending.restored = false
    },
    checkpointChallengeResult(
      state,
      action: PayloadAction<{ id: string; number: number; result: CompetitionResult }>
    ) {
      const pending = state.pending
      if (!pending || pending.id !== action.payload.id) return
      if (pending.attempt && pending.attempt.number !== action.payload.number) return
      if (pending.attempt?.status === 'finished' || pending.attempt?.status === 'accepted') return
      pending.attempt = {
        number: action.payload.number,
        status: 'finished',
        result: action.payload.result,
      }
      pending.restored = false
    },
    acceptChallengeResult(
      state,
      action: PayloadAction<{ id: string; number: number; result: CompetitionResult }>
    ) {
      const pending = state.pending
      if (!pending || pending.id !== action.payload.id) return
      if (pending.attempt && pending.attempt.number !== action.payload.number) return
      pending.attempt = {
        number: action.payload.number,
        status: 'accepted',
        result: action.payload.result,
      }
      pending.restored = false
      pending.phase = 'done'
    },
    prepareChallengeRetry(state, action: PayloadAction<{ id: string; number: number }>) {
      const pending = state.pending
      if (
        !pending ||
        pending.id !== action.payload.id ||
        pending.attempt?.number !== action.payload.number ||
        pending.attempt.status !== 'finished'
      ) {
        return
      }
      pending.attempt = { number: action.payload.number + 1, status: 'ready' }
      pending.phase = 'rules'
      pending.restored = false
    },
    clearChallengeIfCurrent(state, action: PayloadAction<string>) {
      if (state.pending?.id === action.payload) state.pending = null
    },
    hydrateChallenge(_state, action: PayloadAction<ChallengeState>) {
      const restored = removeObsoleteChallengeData(action.payload)
      const saved = restored.pending
      const consumed = saved?.attempt && saved.attempt.status !== 'ready'
      const pending = saved
        ? {
            ...saved,
            phase:
              saved.attempt?.status === 'accepted'
                ? ('done' as const)
                : saved.attempt?.status === 'finished'
                  ? ('results' as const)
                  : ('rules' as const),
            musicVariant: 'normal' as const,
            restored: Boolean(consumed),
          }
        : null
      return {
        ...restored,
        pending,
      }
    },
  },
  extraReducers: (builder) => {
    // A game reset always starts a distinct campaign. Keeping a pending
    // challenge is unsafe because player IDs are reused by the fresh roster,
    // allowing GameScreen to mount and resolve the previous campaign's
    // competition before the new campaign reaches a competition phase.
    builder.addMatcher(
      (action) => action.type === 'game/resetGame',
      () => ({ ...initialState, history: [], debug: {} })
    )
  },
})

export const {
  setPendingChallenge,
  setPendingPhase,
  setPendingMusicVariant,
  answerChallengePremiumOffer,
  setPendingQuickTapPremiumScores,
  incrementNonce,
  noteDemocraciaSkippedLoh,
  recordRun,
  setDebugOverrides,
  clearDebugOverrides,
  hydrateChallenge,
  beginChallengeAttempt,
  markOnlineChallengeStarted,
  checkpointChallengeResult,
  acceptChallengeResult,
  prepareChallengeRetry,
  clearChallengeIfCurrent,
} = challengeSlice.actions

export default challengeSlice.reducer

// ─── Selectors ────────────────────────────────────────────────────────────────

export const selectPendingChallenge = (s: RootState) => s.challenge?.pending ?? null
export const selectChallengeHistory = (s: RootState) => s.challenge?.history ?? []
export const selectChallengeDebug = (s: RootState) => s.challenge?.debug ?? {}

/** Recompute the ready Quick Tap field when Marketplace changed its rules. */
export const preparePurchasedQuickTapChallenge =
  (attempt: ChallengeAttemptReference) => (dispatch: AppDispatch, getState: () => RootState) => {
    const state = getState()
    const pending = state.challenge.pending
    if (
      !matchReadyChallengeAttempt(pending, attempt, state.game) ||
      pending.premiumOffer?.decision !== 'marketplace' ||
      pending.premiumOffer.attempt !== attempt.number ||
      (pending.game.key !== 'quickTap' && pending.game.key !== 'quickTapSeasons') ||
      !hasEffectiveStoreEntitlement(state.vip, 'premiumChallenges')
    )
      return

    const humanId = state.game.players.find((player) => player.isUser)?.id
    const aiScores = Object.fromEntries(
      pending.participants
        .filter((playerId) => playerId !== humanId)
        .map((playerId) => {
          const player = state.game.players.find((candidate) => candidate.id === playerId)
          return [
            playerId,
            simulateQuickTapVipAiRace({
              seed: pending.seed,
              playerId,
              profile:
                runtimeCompetitionProfile(
                  pending.aiRuntime,
                  playerId,
                  player?.competitionProfile,
                  pending.game.key
                ) ?? getDefaultCompetitionProfile(),
              mode: pending.game.key === 'quickTapSeasons' ? 'seasons' : 'race',
              tuning: pending.quickTapAiTuning ?? LEGACY_QUICK_TAP_AI_TUNING,
            }).score,
          ]
        })
    )
    dispatch(setPendingQuickTapPremiumScores({ ...attempt, aiScores }))
  }

// ─── Thunks ───────────────────────────────────────────────────────────────────

/**
 * Pick a minigame from the registry (deterministically), set up the pending
 * challenge, and return the selected game entry.
 *
 * This does NOT start the rules modal; the UI component (MinigameHost) reads
 * `pending` from state and controls the modal/countdown itself.
 *
 * @param seed - Base seed for this challenge; per-game seed is derived from it.
 * @param participants - Player IDs that will compete.
 * @param opts.category - Optional category filter.
 * @param opts.excludeKeys - Games to exclude from the pool.
 * @param opts.prizeType - Prize type for CWGO competitions (LOH or POS).
 */
export const startChallenge =
  (
    seed: number,
    participants: string[],
    opts: {
      category?: GameCategory
      excludeKeys?: string[]
      forceGameKey?: string
      prizeType?: CwgoPrizeType | string
      onlineCatalog?: OnlineMinigameCatalog | null
      attemptNumber?: number
    } = {}
  ) =>
  (dispatch: AppDispatch, getState: () => RootState): GameRegistryEntry => {
    const state = getState()
    const debugState = state.challenge?.debug ?? {}

    // Resolve which game to use.
    const finaleGameKey = getFinalThreeCompetitionGameKey(state.game.phase)
    const forceKey = opts.forceGameKey ?? debugState.forceGameKey ?? finaleGameKey
    const forceSeed = debugState.forceSeed
    const gameSeed = forceSeed !== undefined ? forceSeed : seed
    const nextNonce = state.challenge?.nextNonce ?? 1
    // Vary game selection by both run and invocation. Using only the season
    // seed made every Survival run follow the same apparent playlist.
    const selectionSeed =
      forceSeed !== undefined
        ? gameSeed
        : deriveSeed(
            (gameSeed ^ nextNonce) >>> 0,
            `${state.game.runId ?? state.game.gameId ?? 'game'}:${nextNonce}`
          )

    const allHistoryGameKeys = (state.challenge?.history ?? []).map((run) => run.gameKey)
    const historyGameKeys = allHistoryGameKeys.slice(0, RECENT_HISTORY_LIMIT)
    // Late-season bias is based on active competitors (jury members no longer play comps).
    const alivePlayers = selectAlivePlayers(state)
    const activeCompetitorCount = alivePlayers.length
    const survival = state.game.modeSpecific?.kind === 'survival' ? state.game.modeSpecific : null
    const resolvedParticipants =
      state.game.mode === 'survival'
        ? alivePlayers.slice(0, survival?.startingCastSize ?? 8).map((player) => player.id)
        : participants
    const isLohChallenge =
      opts.prizeType === 'LOH' || (opts.prizeType == null && state.game.phase === 'loh_comp')
    const outgoing = isLohChallenge ? getMissionOutgoingIds(state.game) : []
    const eligibleParticipants = resolvedParticipants.filter((id) => !outgoing.includes(id))
    const finalParticipants =
      eligibleParticipants.length > 0 ? eligibleParticipants : resolvedParticipants
    const scheduledPlayerCount = finalParticipants.length || activeCompetitorCount
    const competitionType = opts.prizeType === 'POS' ? 'POS' : 'LOH'
    const remoteChallenge = state.remoteConfig?.config?.challenge
    const compSel = state.settings?.gameUX?.compSelection
    const mode = remoteChallenge?.weeklyMode ?? compSel?.mode ?? 'unique'
    const managerConfig =
      state.remoteConfig?.config?.gameManager ?? state.settings?.gameUX?.gameManager
    const managerRule = resolveGameManagerRule(managerConfig, {
      day: state.game.week,
      playerCount: scheduledPlayerCount,
      competition: competitionType,
    })
    const eligibleForRoster = (game: GameRegistryEntry) =>
      supportsPlayerCount(game, scheduledPlayerCount)
    const lateSeasonBias =
      activeCompetitorCount > 0 && activeCompetitorCount <= LATE_SEASON_PLAYER_THRESHOLD
    const selectFromPool = (pool: GameRegistryEntry[]) =>
      selectNextCompetitionGame({
        seed: selectionSeed,
        games: pool,
        recentGameKeys: historyGameKeys,
        lateSeasonBias,
      })
    const pickFromRegistry = (category?: GameCategory, excludeKeys?: string[]) => {
      const pool = getPoolByFilter({ retired: false, category, excludeKeys }).filter(
        eligibleForRoster
      )
      if (pool.length > 0) return selectFromPool(pool)
      return pickRandomGame(gameSeed, { category, excludeKeys })
    }
    const pickFromCompetitionMap = (category?: GameCategory, excludeKeys?: string[]) => {
      const excluded = new Set(excludeKeys ?? [])
      // Preserve the emergency roster fallback for the rest of the competition map.
      if (state.game.week < (CLASSIC_CAMPAIGN_GAME_MIN_DAY.holdWall ?? 1)) excluded.add('holdWall')
      const pool = CLASSIC_CAMPAIGN_ELIGIBLE_GAME_KEYS.map((key) => getGame(key)).filter(
        (game): game is GameRegistryEntry =>
          game !== undefined && !game.retired && !excluded.has(game.key) && eligibleForRoster(game)
      )
      if (pool.length === 0) {
        throw new Error(
          `[challengeSlice] No in-map minigame supports ${scheduledPlayerCount} competitors`
        )
      }
      const categoryPool = category ? pool.filter((game) => game.category === category) : pool
      const eligiblePool = categoryPool.length > 0 ? categoryPool : pool
      const played = new Set(allHistoryGameKeys)
      const unusedPool = eligiblePool.filter((game) => !played.has(game.key))
      return selectFromPool(unusedPool.length > 0 ? unusedPool : eligiblePool)
    }
    const pickSurvivorGame = (category?: GameCategory, excludeKeys?: string[]) => {
      const modeSpecific =
        state.game.modeSpecific?.kind === 'survival' ? state.game.modeSpecific : null
      if (!modeSpecific) return pickFromRegistry(category, excludeKeys)

      // Surveyeval keeps the broad active-game rotation. The Classic/Cupid/Vox
      // campaign map must not constrain it; active finale games
      // and retired games explicitly marked for Surveyeval join when roster-safe.
      const availablePool = [
        ...getPoolByFilter({ retired: false, excludeKeys }),
        ...(['finalThreeCircuit', 'downMemoryLane'] as const)
          .map((key) => getGame(key))
          .filter(
            (game): game is GameRegistryEntry =>
              game !== undefined && !game.retired && !excludeKeys?.includes(game.key)
          ),
        ...getPoolByFilter({ retired: true, excludeKeys }).filter(
          (game) => game.survivalModeEligible
        ),
      ].filter(eligibleForRoster)
      // Rescue the King is retired from the Surveyeval competition rotation
      // only. It remains available to every other mode and to direct tests.
      const surveyevalPool = availablePool.filter((game) => game.key !== 'rescueTheKing')
      const pool = category
        ? surveyevalPool.filter((game) => game.category === category)
        : surveyevalPool
      const selectionPool = pool.length > 0 ? pool : surveyevalPool
      if (selectionPool.length === 0) {
        throw new Error('[challengeSlice] No eligible Survival games are available')
      }

      const usedKeys = modeSpecific.competitionRotation.usedKeys ?? []
      const used = new Set(usedKeys)
      let available = selectionPool.filter((game) => !used.has(game.key))
      let nextUsedKeys = usedKeys
      let nextRound = modeSpecific.competitionRotation.round ?? 1

      if (available.length === 0) {
        available = selectionPool
        nextUsedKeys = []
        nextRound += 1
      }

      const selected = selectFromPool(available)
      dispatch(
        hydrateGame({
          ...state.game,
          modeSpecific: {
            ...modeSpecific,
            competitionRotation: {
              usedKeys: [...nextUsedKeys, selected.key],
              round: nextRound,
            },
          },
          lastPlayedAt: Date.now(),
        })
      )
      return selected
    }
    const getBracketTemplatePool = (excludeKeys?: string[]) => {
      const bracketCompType =
        opts.prizeType === 'LOH' || opts.prizeType === 'POS'
          ? opts.prizeType
          : finaleGameKey
            ? 'LOH'
            : undefined
      if (!bracketCompType) return []

      const bracketPlayerCount =
        activeCompetitorCount > 0 ? activeCompetitorCount : participants.length
      const bracketKeys = getClassicCampaignPoolForContext({
        day: state.game.week,
        playerCount: bracketPlayerCount,
        compType: bracketCompType,
        phase: state.game.phase,
        playedGameKeys: allHistoryGameKeys,
      })
      if (bracketKeys.length === 0) return []

      const excluded = new Set(excludeKeys ?? [])
      return bracketKeys
        .map((k) => getGame(k))
        .filter(
          (g): g is GameRegistryEntry =>
            g !== undefined && !g.retired && !excluded.has(g.key) && eligibleForRoster(g)
        )
    }

    let gameEntry: GameRegistryEntry
    if (forceKey) {
      const found = getGame(forceKey)
      if (!found) throw new Error(`[challengeSlice] Unknown game key: ${forceKey}`)
      gameEntry = found
    } else if (managerRule?.selection === 'game') {
      const configured = managerRule.gameKey ? getGame(managerRule.gameKey) : undefined
      gameEntry =
        configured &&
        !configured.retired &&
        eligibleForRoster(configured) &&
        !(state.game.mode === 'survival' && configured.key === 'rescueTheKing')
          ? configured
          : state.game.mode === 'survival'
            ? pickSurvivorGame()
            : pickFromRegistry()
    } else if (managerRule?.selection === 'category' && managerRule.category) {
      gameEntry =
        state.game.mode === 'survival'
          ? pickSurvivorGame(managerRule.category, opts.excludeKeys)
          : pickFromRegistry(managerRule.category)
    } else if (state.game.mode === 'survival') {
      gameEntry = pickSurvivorGame(opts.category, opts.excludeKeys)
    } else {
      // Remote live-config weekly mode takes priority over user settings.
      switch (mode) {
        case 'single-game': {
          // Remote key takes priority over the user's selectedGameId.
          const key = remoteChallenge?.weeklyGameKey ?? compSel?.selectedGameId
          const found = key ? getGame(key) : undefined
          if (found && !found.retired && eligibleForRoster(found)) {
            gameEntry = found
          } else {
            // Unknown or missing key — fall back to random selection.
            gameEntry = pickFromRegistry(opts.category, opts.excludeKeys)
          }
          break
        }

        case 'user-selection': {
          // Remote weeklyGameKeys pool takes priority over the user's selectedGameIds.
          const keys = remoteChallenge?.weeklyGameKeys ?? compSel?.selectedGameIds ?? []
          const pool = keys
            .map((k) => getGame(k))
            .filter(
              (g): g is GameRegistryEntry => g !== undefined && !g.retired && eligibleForRoster(g)
            )
          if (pool.length > 0) {
            gameEntry = selectFromPool(pool)
          } else {
            gameEntry = pickFromRegistry(opts.category, opts.excludeKeys)
          }
          break
        }

        case 'arcade-only':
          gameEntry = pickFromRegistry('arcade', opts.excludeKeys)
          break

        case 'trivia-only':
          gameEntry = pickFromRegistry('trivia', opts.excludeKeys)
          break

        case 'endurance-only':
          gameEntry = pickFromRegistry('endurance', opts.excludeKeys)
          break

        case 'logic-only':
          gameEntry = pickFromRegistry('logic', opts.excludeKeys)
          break

        case 'retired': {
          const retiredPool = getPoolByFilter({ retired: true })
          if (retiredPool.length > 0) {
            gameEntry = selectFromPool(retiredPool)
          } else {
            gameEntry = pickFromRegistry(opts.category, opts.excludeKeys)
          }
          break
        }

        case 'misc': {
          // "Misc" — intended for games with no category or multiple categories.
          // The registry currently assigns a single GameCategory to every entry
          // (there is no 'none' or 'misc' category), so this mode currently falls
          // back to the standard scheduler-based selection via pickFromRegistry.
          // Future registry expansions that add uncategorised entries should filter
          // them here with getPoolByFilter instead of using the scheduler.
          gameEntry = pickFromRegistry(opts.category, opts.excludeKeys)
          break
        }

        case 'unique': {
          const recentKeys = new Set(historyGameKeys)
          const seasonUsedKeys = new Set(allHistoryGameKeys)
          const bracketPool = getBracketTemplatePool(opts.excludeKeys)
          // Classic campaign selection is without replacement across both LOH
          // and POS. Only repeat after every game in the current eligible pool
          // has already appeared this season.
          const uniqueBracketPool = bracketPool.filter((game) => !seasonUsedKeys.has(game.key))
          if (uniqueBracketPool.length > 0) {
            gameEntry = selectFromPool(uniqueBracketPool)
            break
          }
          if (bracketPool.length > 0) {
            gameEntry = selectFromPool(bracketPool)
            break
          }

          const exclude = Array.from(new Set([...recentKeys, ...(opts.excludeKeys ?? [])]))
          const uniquePool = getPoolByFilter({
            retired: false,
            category: opts.category,
            excludeKeys: exclude,
          }).filter(eligibleForRoster)
          if (uniquePool.length > 0) {
            gameEntry = selectFromPool(uniquePool)
          } else {
            gameEntry = pickFromRegistry(opts.category, opts.excludeKeys)
          }
          break
        }

        case 'bracket-template': {
          const bracketPool = getBracketTemplatePool(opts.excludeKeys)
          if (bracketPool.length > 0) {
            const seasonUsedKeys = new Set(allHistoryGameKeys)
            const unusedPool = bracketPool.filter((game) => !seasonUsedKeys.has(game.key))
            gameEntry = selectFromPool(unusedPool.length > 0 ? unusedPool : bracketPool)
            break
          }
          gameEntry = pickFromCompetitionMap(opts.category, opts.excludeKeys)
          break
        }

        case 'competition-map': {
          // Final 3 uses phase-owned pools from the retained competition map.
          const isFinale = state.game.phase.startsWith('final3_')
          if (isFinale) {
            const finalePool = getBracketTemplatePool(opts.excludeKeys)
            gameEntry = finalePool[0] ?? pickFromCompetitionMap(opts.category, opts.excludeKeys)
            break
          }
          const picked = pickCompetitionDirectorGame(
            {
              day: state.game.week,
              playerCount: scheduledPlayerCount,
              compType: competitionType,
              playedGameKeys: allHistoryGameKeys,
              democraciaCarry: state.challenge?.democraciaCarry,
            },
            selectionSeed,
            historyGameKeys
          )
          gameEntry = picked ?? pickFromCompetitionMap(opts.category, opts.excludeKeys)
          break
        }

        case 'random-games':
        default:
          gameEntry = pickFromRegistry(opts.category, opts.excludeKeys)
          break
      }
    }

    const isTwinShockHint = shouldForceTwinShockHintGame(state, opts.prizeType)
    if (isTwinShockHint) {
      const twinHintGame = getGame('castleRescue')
      if (twinHintGame) gameEntry = twinHintGame
    }
    // Final Surveyeval eligibility guard. This also covers forced/debug keys
    // and any future scheduler branch added above.
    if (state.game.mode === 'survival' && gameEntry.key === 'rescueTheKing') {
      gameEntry = pickSurvivorGame(opts.category, [...(opts.excludeKeys ?? []), 'rescueTheKing'])
    }
    if (
      isSocialChallengeGameKey(gameEntry.key) &&
      !supportsPlayerCount(gameEntry, finalParticipants.length)
    ) {
      const excluded = [...(opts.excludeKeys ?? []), gameEntry.key]
      gameEntry =
        state.game.mode === 'survival'
          ? pickSurvivorGame(opts.category, excluded)
          : pickFromCompetitionMap(opts.category, excluded)
    }

    const humanId = state.game.players.find((player) => player.isUser)?.id
    if (
      opts.onlineCatalog &&
      !isPracticeDayRuntime &&
      !forceKey &&
      !managerRule &&
      !isTwinShockHint &&
      (state.game.phase === 'loh_comp' || state.game.phase === 'pos_comp') &&
      activeCompetitorCount > 3 &&
      humanId &&
      finalParticipants.includes(humanId) &&
      mode !== 'single-game' &&
      mode !== 'user-selection' &&
      mode !== 'retired'
    ) {
      const categoryByMode: Partial<Record<typeof mode, GameCategory>> = {
        'arcade-only': 'arcade',
        'trivia-only': 'trivia',
        'endurance-only': 'endurance',
        'logic-only': 'logic',
      }
      gameEntry = pickOnlineMinigame({
        catalog: opts.onlineCatalog,
        seed: selectionSeed,
        bundled: gameEntry,
        category: categoryByMode[mode] ?? opts.category,
        excludedKeys: opts.excludeKeys,
        playedKeys: allHistoryGameKeys,
        participantCount: finalParticipants.length,
      })
    }
    // Derive a per-challenge seed from the base seed + game key hash.
    const challengeSeed = deriveSeed(gameSeed, gameEntry.key)

    // Derive a per-invocation seed so repeated challenges with the same base
    // seed (same week) still get varied question order / AI behaviour.
    // debug.forceSeed bypasses this for reproducibility.
    const perChallengeSeed =
      forceSeed !== undefined
        ? challengeSeed
        : (mulberry32((challengeSeed ^ nextNonce) >>> 0)() * 0x100000000) >>> 0
    dispatch(incrementNonce())

    const latestState = getState()
    const gameState = latestState.game
    const aiRuntime = captureSeasonAiRuntime(
      gameState,
      gameState.players.filter((p) => finalParticipants.includes(p.id))
    )
    const vipQuickTap =
      (gameEntry.key === 'quickTap' || gameEntry.key === 'quickTapSeasons') &&
      hasEffectiveStoreEntitlement(latestState.vip, 'premiumChallenges')
    const forcedWinnerId = vipQuickTap
      ? undefined
      : managerRule?.outcome === 'player' &&
          managerRule.winnerId &&
          finalParticipants.includes(managerRule.winnerId)
        ? managerRule.winnerId
        : managerRule?.outcome === 'random' && finalParticipants.length > 0
          ? finalParticipants[
              Math.floor(
                mulberry32((selectionSeed ^ 0x6d2b79f5) >>> 0)() * finalParticipants.length
              )
            ]
          : undefined

    // Pre-compute AI scores for all non-human participants.
    const aiScores: Record<string, number> = {}
    const minigameModel = getMinigameAiModelForGame(gameEntry)
    const socialScores = simulateSocialChallengeScores(
      gameEntry.key,
      finalParticipants,
      perChallengeSeed,
      { relationships: latestState.social?.relationships, alliances: gameState.strategicAlliances }
    )
    const timeLimitMs = gameEntry.timeLimitMs > 0 ? gameEntry.timeLimitMs : undefined
    const identityMode =
      gameState.mode === 'survival'
        ? 'survival'
        : gameState.voxPopuli?.status === 'active'
          ? 'vox_populi'
          : gameState.cupidArrow?.status === 'active'
            ? 'cupid'
            : 'classic'
    const competitionIntents: Record<string, CompetitionIntent> = {}
    finalParticipants.forEach((pid, index) => {
      if (pid !== humanId) {
        const player = gameState?.players?.find((p) => p.id === pid)
        const intent = decideCompetitionIntent(perChallengeSeed, pid, player?.aiGameIdentity, {
          mode: identityMode,
          day: gameState.week,
          phase: gameState.phase,
          prizeType: opts.prizeType,
          playerStatus: player?.status,
          forcedWinner: !vipQuickTap && forcedWinnerId === pid,
        })
        competitionIntents[pid] = intent
        if (socialScores?.[pid] !== undefined) {
          aiScores[pid] = socialScores[pid]
        } else if (vipQuickTap) {
          aiScores[pid] = simulateQuickTapVipAiRace({
            seed: perChallengeSeed,
            playerId: pid,
            profile:
              runtimeCompetitionProfile(
                aiRuntime,
                pid,
                player?.competitionProfile,
                finalParticipants.includes(humanId ?? '') ? gameEntry.key : undefined
              ) ?? getDefaultCompetitionProfile(),
            mode: gameEntry.key === 'quickTapSeasons' ? 'seasons' : 'race',
          }).score
        } else {
          const simulatedScore = simulateMinigameAiScore({
            gameKey: gameEntry.key,
            minigameModel,
            seed: perChallengeSeed,
            playerId: pid,
            participantIndex: index,
            profile:
              runtimeCompetitionProfile(
                aiRuntime,
                pid,
                player?.competitionProfile,
                finalParticipants.includes(humanId ?? '') ? gameEntry.key : undefined
              ) ?? getDefaultCompetitionProfile(),
            seasonState: getCompetitionSeasonState(
              gameState?.competitionSeasonStateByPlayerId,
              pid
            ),
            aiGameIdentity: player?.aiGameIdentity,
            identityMode,
            timeLimitMs,
            timeLimitSeconds: timeLimitMs ? timeLimitMs / 1000 : undefined,
          })
          aiScores[pid] = applyCompetitionIntentToScore(
            simulatedScore,
            minigameModel,
            intent,
            perChallengeSeed,
            pid
          )
        }
      }
    })

    // Pre-compute AI tiebreakers for games whose model defines tiebreakerMaxMs.
    // Better score → shorter simulated elapsed time; includes minor RNG jitter.
    let aiTiebreakers: Record<string, number> | undefined
    if (typeof minigameModel.tiebreakerMaxMs === 'number' && minigameModel.tiebreakerMaxMs > 0) {
      const minScore = minigameModel.minScore ?? 0
      const maxScore = minigameModel.maxScore ?? 100
      const scoreRange = Math.max(1, maxScore - minScore)
      const maxMs = minigameModel.tiebreakerMaxMs
      aiTiebreakers = {}
      finalParticipants.forEach((pid) => {
        if (pid === humanId || aiScores[pid] == null) return
        // Seed the jitter RNG differently from the score RNG by XOR-ing a fixed salt.
        const rng = mulberry32(
          ((perChallengeSeed >>> 0) ^ (hashStringU32(pid) ^ 0xbeef_cafe)) >>> 0
        )
        const normalizedScore = Math.max(0, Math.min(1, (aiScores[pid] - minScore) / scoreRange))
        // jitter in [-0.1, +0.1] of maxMs
        const jitter = (rng() - 0.5) * 0.2 * maxMs
        // Better score → fraction closer to 0.15 (fast); worse score → closer to 0.95 (slow)
        const fraction = 0.15 + (1 - normalizedScore) * 0.8
        aiTiebreakers![pid] = Math.round(
          Math.max(maxMs * 0.05, Math.min(maxMs * 0.99, fraction * maxMs + jitter))
        )
      })
    }

    const id = `challenge-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
    const pending: PendingChallenge = {
      id,
      game: gameEntry,
      seed: perChallengeSeed,
      participants: finalParticipants,
      phase: 'rules',
      musicVariant: 'normal',
      aiScores,
      aiRuntime,
      ...(gameEntry.key === 'quickTap' || gameEntry.key === 'quickTapSeasons'
        ? { quickTapAiTuning: CURRENT_QUICK_TAP_AI_TUNING }
        : {}),
      aiTiebreakers,
      prizeType: opts.prizeType,
      forcedWinnerId,
      competitionIntents,
      attempt: { number: opts.attemptNumber ?? 0, status: 'ready' },
      origin: { gameId: gameState.gameId, week: gameState.week, phase: gameState.phase },
    }

    dispatch(setPendingChallenge(pending))
    return gameEntry
  }

export const replaceUnavailableOnlineChallenge =
  ({ id, number }: ChallengeAttemptReference) =>
  (dispatch: AppDispatch, getState: () => RootState): boolean => {
    const { challenge, game } = getState()
    const pending = challenge.pending
    if (
      pending?.id !== id ||
      !pending.game.online ||
      !pending.attempt ||
      pending.attempt.number !== number ||
      pending.attempt.status !== 'playing' ||
      pending.origin?.gameId !== game.gameId ||
      pending.origin.week !== game.week ||
      pending.origin.phase !== game.phase
    ) {
      return false
    }

    dispatch(
      startChallenge(game.seed, pending.participants, {
        forceGameKey: getGame(pending.game.online.fallbackGameKey)?.key,
        prizeType: pending.prizeType,
        attemptNumber: number,
      })
    )
    return true
  }

/**
 * Complete the current challenge with the raw results from each participant.
 * Computes canonical scores, determines the winner, and records telemetry.
 *
 * Returns the winner's player ID.
 */
export const completeChallenge =
  (
    rawResults: RawResult[],
    options?: {
      authoritativeWinnerId?: string | null
      partial?: boolean
      keepPending?: boolean
      skipSeasonUpdate?: boolean
      authoritativeRankedIds?: string[]
      winnerOverride?: { configuredWinnerId: string; measuredWinnerId: string }
    }
  ) =>
  (dispatch: AppDispatch, getState: () => RootState): string | null => {
    const state = getState()
    const pending = state.challenge?.pending
    if (!pending) return null

    const recorded = state.challenge.history.find((run) => run.id === pending.id)
    if (recorded) {
      if (!options?.keepPending) dispatch(clearChallengeIfCurrent(pending.id))
      return recorded.winnerId
    }

    const { game, seed, participants } = pending
    const humanId = state.game.players.find((player) => player.isUser)?.id
    const ranked = rankChallengeResults(pending, rawResults, {
      partial: options?.partial,
      humanId,
      authoritativeRankedIds: options?.authoritativeRankedIds,
    })

    const canonicalScores: Record<string, number> = {}
    for (const r of ranked) canonicalScores[r.playerId] = r.score

    // Guard: prefer a winner with a positive canonical score. If all scored <= 0,
    // fall back to the first ranked entry, then the first participant.
    const positiveWinner = ranked.find((r) => r.score > 0)
    const winner = positiveWinner ?? ranked[0]
    const explicitWinnerId =
      (game.key !== 'pressurePlank' || options?.partial) &&
      options?.authoritativeWinnerId &&
      !(options.partial && options.authoritativeWinnerId === humanId) &&
      participants.includes(options.authoritativeWinnerId)
        ? options.authoritativeWinnerId
        : null
    const scheduledWinnerId =
      pending.forcedWinnerId &&
      !(options?.partial && pending.forcedWinnerId === humanId) &&
      participants.includes(pending.forcedWinnerId)
        ? pending.forcedWinnerId
        : null
    const winnerId =
      scheduledWinnerId ?? explicitWinnerId ?? winner?.playerId ?? participants[0] ?? ''

    const run: ChallengeRun = {
      id: pending.id,
      gameKey: game.key,
      seed,
      participants,
      rawScores: Object.fromEntries(rawResults.map((r) => [r.playerId, r.rawValue])),
      canonicalScores,
      ranking: ranked.map((result) => result.playerId),
      winnerId,
      timestamp: Date.now(),
      authoritative:
        game.key === 'pressurePlank' ||
        scheduledWinnerId !== null ||
        explicitWinnerId !== null ||
        winner?.authoritativeWinner === true,
      ...(options?.winnerOverride ? { winnerOverride: { ...options.winnerOverride } } : {}),
      partial: options?.partial === true,
      competitionIntents: pending.competitionIntents,
    }

    dispatch(recordRun(run))
    if (options?.skipSeasonUpdate) {
      // Stateful minigames may already have applied their campaign effects.
    } else if (scheduledWinnerId || explicitWinnerId) {
      // An authoritative React minigame winner may not align with the generic
      // challenge-score ranking, so apply only the winner boost here and avoid
      // placement bonuses based on fallback scores.
      dispatch(
        applyCompetitionSeasonUpdate({
          participants,
          winnerId,
          includePlacementBonuses: false,
          competitionIntents: pending.competitionIntents,
          gameKey: game.key,
        })
      )
    } else {
      dispatch(
        applyCompetitionSeasonUpdate({
          participants,
          scores: canonicalScores,
          winnerId,
          includePlacementBonuses: true,
          competitionIntents: pending.competitionIntents,
          gameKey: game.key,
        })
      )
    }
    if (!options?.keepPending) dispatch(clearChallengeIfCurrent(pending.id))

    return winnerId
  }

// ─── Helpers ──────────────────────────────────────────────────────────────────

/** Derive a deterministic seed from a base seed and a string key. */
function deriveSeed(base: number, key: string): number {
  let hash = base
  for (let i = 0; i < key.length; i++) {
    hash = Math.imul(hash ^ key.charCodeAt(i), 0x9e3779b9) >>> 0
  }
  return (mulberry32(hash)() * 0x100000000) >>> 0
}

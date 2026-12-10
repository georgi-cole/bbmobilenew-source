// ─────────────────────────────────────────────────────────────────────────────
// Core domain types for bbmobilenew
// Add new fields here; consumers only break if they depend on removed fields.
// ─────────────────────────────────────────────────────────────────────────────

import type { CompetitionSeasonState, CompetitionSkillProfile } from '../ai/competition/types'
import type { SocialState } from '../social/types'
import type { ActivityChannel, ActivitySource } from '../services/activityService'
import type { SeasonArchive } from '../store/seasonArchive'
import type { AiGameIdentity } from '../ai/aiGameIdentity'
import type { PregnancyStoryState } from '../social/reality/pregnancy'
import type { SeasonContestant } from '../appearance/seasonContestant'

export type PlayerStatus =
  | 'active'
  | 'nominated'
  | 'loh'
  | 'pos'
  | 'loh+pos'
  | 'nominated+pos'
  | 'evicted'
  | 'jury'

export interface Player {
  id: string
  name: string
  /** Emoji or URL used as avatar face */
  avatar: string
  /** Captured when this season starts; changing the profile look does not alter this cast. */
  appearance?: import('../appearance/catalog').AppearanceSelection
  /** Optional cast metadata used by twists that prefer mixed-gender pairings. */
  sex?: string
  /** Canonical age used by adult-only Reality relationship actions. */
  age?: number
  /** Optional explicit reproductive capabilities for inclusive pregnancy rules. */
  reproductiveProfile?: {
    canBecomePregnant?: boolean
    canCausePregnancy?: boolean
  }
  /** Gameplay day this contestant joined; absent means they entered on Day 1. */
  enteredAtDay?: number
  status: PlayerStatus
  /** False when the player left outside a standard eviction and cannot join the Tribunal. */
  tribunalEligible?: boolean
  /** Confessional moderation is scoped to a season and persists with the run. */
  confessionalMisconduct?: {
    season: number
    strikes: number
    lastViolation?: 'too_long' | 'duplicate' | 'flood' | 'gibberish' | 'profanity'
    administrativelyRemoved?: boolean
  }
  isUser?: boolean
  /** Optional competition skill profile for AI simulations. */
  competitionProfile?: CompetitionSkillProfile
  /** Hidden season-long behavioural identity for simulated contestants. */
  aiGameIdentity?: AiGameIdentity
  stats?: {
    lohWins: number
    posWins: number
    timesNominated: number
    /** Number of times this player won a Battle Back competition and returned to the house. */
    battleBackWins?: number
    /** True when this player won the Final LOH (Part 3 of the Final 3 competition). */
    wonFinalHoh?: boolean
    /** True when this player survived at least one double-eviction week. */
    survivedDoubleEviction?: boolean
    /** Personal-record tap count for TapRace competitions. */
    tapRacePR?: number
    /** Per-game personal-record scores keyed by game key (raw rounded score reported by the game). */
    gamePRs?: Record<string, number>
  }
  /**
   * The game week number when this player was most recently evicted.
   * Undefined for active players and cleared when a Battle Back winner returns.
   */
  evictedAtWeek?: number
  /** First exit week retained for recap/history when a Battle Back winner returns. */
  firstEvictedAtWeek?: number
  /**
   * Explicit current/final placement captured at elimination time.
   * Cleared on Battle Back return so a later second eviction can stamp the
   * contestant's true final placement.
   */
  seasonPlacement?: number
  /** First exit placement retained separately from the final season placement. */
  firstExitPlacement?: number
  /** Set to 1 for the winner, 2 for runner-up after finale. */
  finalRank?: number
  /** True once the player is confirmed season winner. */
  isWinner?: boolean
  /** Twin Shock: Lia keeps her id but plays as the combined Lia & Ali contestant. */
  twinMode?: 'combined'
  /** True for housemates inserted after the starting roster. */
  lateEntrant?: boolean
}

// ─── Minigame types ───────────────────────────────────────────────────────────

/** Authoritative result of a completed minigame. Scores are raw minigame values. */
export interface MinigameResult {
  seedUsed: number
  /** Raw scores keyed by player ID. Higher = better for TapRace. */
  scores: Record<string, number>
  winnerId: string
  /** Players whose score beat their previous personal record this run. */
  personalRecords?: Record<string, number>
  /**
   * Canonical last-place finisher derived from the authoritative outcome.
   * When set, this takes priority over score-based derivation in the store.
   */
  lastPlaceId?: string
  /**
   * Full placement order (best → worst) derived from the authoritative outcome.
   * Empty or absent = not yet determined (falls back to score-based ranking).
   */
  placements?: string[]
  /** Hidden AI intention used by the intelligence system. */
  competitionIntents?: Record<string, import('../social/intelligenceSystem').CompetitionIntent>
}

/** Canonical terminal record retained for mission/audit consumers. */
export interface CompetitionResolution {
  runId: string
  gameKey: string
  week: number
  /** Campaign game boundary captured when this competition was scheduled. */
  gameId?: string
  originPhase?: string
  /** Attempt number distinguishes rewarded retries of the same game. */
  attemptNumber?: number
  prizeType?: 'LOH' | 'POS' | string
  /** Measured result retained when an explicit manager override determines the award. */
  winnerOverride?: { configuredWinnerId: string; measuredWinnerId: string }
  participants: string[]
  status: 'completed' | 'quit' | 'skipped' | 'interrupted'
  humanId?: string
  humanScore?: number
  winnerId?: string
  lastPlaceId?: string | null
  placements?: string[]
}

/**
 * Payload for the `completeMinigame` action.
 * Replaces the legacy single-number payload to enable canonical outcome data.
 */
export interface CompleteMinigamePayload {
  /** The human player's final effective score (after any multipliers). */
  humanScore: number
  /**
   * Canonical winner ID derived by the game component itself.
   * When provided this is preferred over the store's score-based derivation
   * so the results UI and final applied winner always stay aligned.
   */
  winnerId?: string
  /**
   * Canonical last-place player ID derived by the game component itself.
   * When provided this is preferred over the store's score-based derivation
   * so the results UI and nomination logic share the same authoritative source.
   */
  lastPlaceId?: string
  /** Actual per-player values reported by games with round-based outcomes. */
  rawResults?: Record<string, number>
  /** Best-to-worst tournament order when placement differs from score order. */
  authoritativeRankedIds?: string[]
}

/** Active minigame session stored in game state while waiting for player input. */
export interface MinigameSession {
  aiRuntime?: import('../ai/competition/seasonAiDifficulty').SeasonAiRuntime
  key: string
  participants: string[]
  seed: number
  options: { timeLimit: number }
  /** Quick Tap / Seasons implementation selected when this session was created. */
  quickTapVariant?: 'classic' | 'vip'
  quickTapAiTuning?: import('../ai/competition/quickTapAiTuning').QuickTapAiTuningVersion
  /**
   * Pre-simulated deterministic scores for every non-human participant.
   * Empty (`{}`) for sessions created by the hybrid resolver path
   * (`hybridResolveOnComplete: true`).
   */
  aiScores: Record<string, number>
  /**
   * When true, AI scores are NOT precomputed. Instead, `completeMinigame`
   * calls the central hybrid score resolver after the human score is known.
   * Set by `startMinigame` for all score-based (non-endurance) games with a
   * human participant. Legacy sessions and test fixtures that pre-supply
   * `aiScores` via `launchMinigame` leave this false/undefined.
   */
  hybridResolveOnComplete?: boolean
  /** Hidden intention chosen before AI scores are produced. */
  competitionIntents?: Record<string, import('../social/intelligenceSystem').CompetitionIntent>
}

/**
 * Context stored in game state while a Final 3 part minigame is running.
 * Set when a human participant is detected in a Final 3 competition phase.
 */
export interface MinigameContext {
  /** Which Final 3 part this minigame belongs to. */
  phaseKey: 'final3_comp1' | 'final3_comp2' | 'final3_comp3'
  /** Player IDs competing in this part. */
  participants: string[]
  /** Seed at the time the minigame was launched (for the challenge system). */
  seed: number
}

/** Persisted lifecycle for the three-part Final Three competition. */
export type FinalThreeStage = 'part1' | 'part2' | 'part3' | 'decision' | 'ceremony' | 'complete'

export interface FinalThreePartOutcome {
  participantIds: string[]
  winnerId: string | null
  seed: number | null
}

/**
 * Durable Final Three record. It is the authoritative resume point for each
 * competition result and the final eviction, while legacy fields remain for
 * existing UI and saved-season compatibility.
 */
export interface FinalThreeState {
  mode: 'classic' | 'vox_populi'
  stage: FinalThreeStage
  /** The narrated Final Power Battle introduction has been acknowledged. */
  openingSeen: boolean
  /** The Part 3 block setup has been shown after Part 2 is resolved. */
  blockRevealSeen: boolean
  /** The Part 3 spectator broadcast already showed its full-screen power-holder reveal. */
  spectatorFinalPowerRevealSeen?: boolean
  participantIds: string[]
  part1: FinalThreePartOutcome | null
  part2: FinalThreePartOutcome | null
  part3: FinalThreePartOutcome | null
  finalPowerHolderId: string | null
  nomineeIds: string[]
  evicteeId: string | null
}

// Canonical weekly-game phase list (in execution order)
export type Phase =
  /** One-time opening phase before Day 1 begins. */
  | 'season_start'
  | 'week_start'
  /** Pre-competition TV announcement before the LOH competition begins. */
  | 'loh_comp_announcement'
  | 'loh_comp'
  | 'loh_results'
  /**
   * Democracia twist: active houseguests vote to elect the LOH.
   * Entered instead of loh_comp when Democracia is active for this day.
   * Loops back to itself during ballotage rounds.
   */
  | 'democracia_vote'
  /**
   * Democracia twist: vote results resolved; transitions to social_1.
   * Entered after a winner (single or co-LOH) is determined.
   */
  | 'democracia_results'
  | 'social_1'
  | 'nominations'
  | 'nomination_results'
  /**
   * Pre-veto public save phase (normal weeks only).
   * The public saves one nominee through a contextual audience ballot informed
   * by approval, audience profile, momentum and the current season story,
   * reducing the block from 3 back down to 2 before the veto competition.
   * Skipped transparently during Double Eviction weeks.
   */
  | 'pre_veto_public_save'
  /** Pre-competition TV announcement before the POS competition begins. */
  | 'pos_comp_announcement'
  | 'pos_comp'
  | 'pos_results'
  | 'pos_ceremony'
  | 'pos_ceremony_results'
  | 'social_2'
  | 'live_vote'
  | 'eviction_results'
  | 'week_end'
  /** Special: entered from pos_results when aliveCount === 4 (skips ceremony). */
  | 'final4_eviction'
  /** Special: entered after Final 4 eviction; announces the Final 3. */
  | 'final3'
  /** Final 3 Part 1: all 3 houseguests compete; winner advances to Part 3. */
  | 'final3_comp1'
  /** Minigame sub-phase: human is competing in Final 3 Part 1. */
  | 'final3_comp1_minigame'
  /** Final 3 Part 2: the 2 Part-1 losers compete; winner advances to Part 3. */
  | 'final3_comp2'
  /** Minigame sub-phase: human is competing in Final 3 Part 2. */
  | 'final3_comp2_minigame'
  /** Final 3 Part 3: Part-1 winner vs Part-2 winner → Final LOH crowned. */
  | 'final3_comp3'
  /** Minigame sub-phase: human is competing in Final 3 Part 3. */
  | 'final3_comp3_minigame'
  /** Final LOH evicts one of the 2 remaining houseguests directly (no vote). */
  | 'final3_decision'
  /** Intermediate: announcement modal shown before the jury cinematic intro. */
  | 'jury_announcement'
  /** Intermediate: cinematic juror intro sequence before jury voting begins. */
  | 'jury_cinematic'
  /** Jury phase: the Final 2 faces the jury for votes; finale overlay active. */
  | 'jury'

export interface TvEvent {
  id: string
  text: string
  type: 'game' | 'social' | 'vote' | 'twist' | 'diary'
  timestamp: number
  /** Optional metadata for announcement classification. */
  meta?: { major?: string; week?: number; [key: string]: unknown }
  /** Shorthand major key (alternative to meta.major). */
  major?: string
  /**
   * Destination channels for this event (activity routing).
   * When absent the event is treated as a legacy event visible everywhere.
   * Use activityService predicates (isVisibleInMainLog, isVisibleInDr, etc.)
   * to check visibility rather than inspecting this field directly.
   */
  channels?: ActivityChannel[]
  /**
   * Origin of the event: 'manual' for user-initiated actions, 'system' for
   * background / AI-driven events. Required when channels includes 'dr'.
   */
  source?: ActivitySource
}

export interface PresentationEventClaim {
  gameId: string
  runId: string
  eventId: string
  /** Shared by the shock's phase intro and its eventual managed broadcast. */
  shockIntroKey?: string
}

export type BroadcastLevel = 'minor' | 'major' | 'critical'

/** Campaign filter used by the Broadcast Manager. Undefined means shared by every campaign. */
export type BroadcastCampaign = 'classic' | 'survival' | 'cupid' | 'vox_populi' | 'depression_shock'

/** Per-save changes to a built-in broadcast definition. */
export interface BroadcastOverride {
  text?: string
  title?: string
  type?: TvEvent['type']
  level?: BroadcastLevel
  major?: string | null
  disabled?: boolean
  /** Put this message on the faux TV. This does not change its visual level. */
  forceOnTv?: boolean
  /** Author-defined position within its phase. Lower values appear first. */
  order?: number
}

/** A user-authored line that is emitted whenever its assigned phase is entered. */
export interface CustomBroadcastMessage {
  id: string
  /** Human-readable authoring key shown in the manager and emitted metadata. */
  key?: string
  phase: Phase
  /** Limit this authored message to one campaign. Omit it to use the message everywhere. */
  campaign?: BroadcastCampaign
  text: string
  title?: string
  type: TvEvent['type']
  level: BroadcastLevel
  major?: string
  enabled: boolean
  forceOnTv?: boolean
  order?: number
}

// ─── Spectator overlay ────────────────────────────────────────────────────────

/**
 * Metadata stored in GameState while the SpectatorView overlay is active.
 * Set by openSpectator; cleared by closeSpectator. While truthy, advance()
 * returns early so the overlay drives phase progression.
 */
export interface SpectatorActiveState {
  /** Optional minigame identifier for debugging / analytics. */
  minigameId?: string
  /** Player IDs visible in the overlay. */
  competitorIds: string[]
  /** Visual variant rendered by SpectatorView. */
  variant?: 'holdwall' | 'trivia' | 'maze'
  /**
   * Pre-computed authoritative winner ID — must be resolved before opening the
   * spectator so the reveal always matches the announced winner.
   */
  expectedWinnerId?: string
  /**
   * Render placement: 'fullscreen' uses a portal to document.body; 'embed'
   * renders the spectator inline within the current DOM node (minigame panel).
   * Default: 'fullscreen'.
   */
  placement?: 'fullscreen' | 'embed'
  /** Unix timestamp (ms) recorded when the overlay was opened. */
  startedAt: number
}

// ─── Battle Back / Jury Return twist ─────────────────────────────────────────

/**
 * State for the one-time-per-season "Jury Return / Battle Back" twist.
 * Stored in GameState.battleBack; undefined when the twist has never been
 * attempted (first-time lazy initialisation).
 */
export interface BattleBackState {
  aiRuntime?: import('../ai/competition/seasonAiDifficulty').SeasonAiRuntime
  /** True once this Battle Back session has resolved. */
  used: boolean
  /**
   * True while the twist is active (blocks advance()).
   * Set to true when the twist triggers; cleared by completeBattleBack/dismissBattleBack.
   */
  active: boolean
  /**
   * True once the competition overlay should be shown.
   * The twist first shows an announcement on the TV filler; only when this is
   * true is the full-screen competition overlay rendered.
   */
  competitionActive: boolean
  /** Week number when the twist was decided (week the eviction happened). Null before decided. */
  weekDecided: number | null
  /** IDs of Tribunal members locked into this Battle Back session. */
  candidates: string[]
  /** Why this Battle Back session was created. */
  activationSource?: 'human-guarantee' | 'ai-director' | 'legacy-random' | 'forced-debug' | 'manual'
  /** Zero-based run index. Incremented only after a rewarded replay is granted. */
  attemptIndex?: number
  /** Number of rewarded retries already consumed by the human this session. */
  retryCount?: number
  /** Persisted product cap; currently three rewarded retries. */
  retryLimit?: number
  /** Losing winner held while the user decides whether to spend a rewarded retry. */
  pendingRetryWinnerId?: string | null
  /** ID of the winning juror who returns to the house; null before the competition resolves. */
  winnerId: string | null
  /** Persisted handoff marker so Continue Last can replay the return animation. */
  returnAnimationPending?: boolean
}

// ─── Double Eviction twist ────────────────────────────────────────────────────

/**
 * Season-level state for the Double Eviction twist.
 * Stored in GameState.doubleEviction; undefined when the game state was created
 * before this feature was added (backwards-compatible).
 */
export interface DoubleEvictionState {
  /**
   * How many times Double Eviction has fired this season.
   * Used to enforce per-band caps (max 2 in the 13-16 band, max 2 in the 10-12 band).
   */
  usedCount: number
  /**
   * True while the current week is a Double Eviction week.
   * Set by `activateDoubleEviction`; cleared after both evictions resolve.
   */
  weekActive: boolean
  /**
   * When `weekActive` is true and the first eviction has been queued, this holds
   * the second eviction payload. After `finalizePendingEviction` handles the first
   * evictee, this is promoted to `pendingEviction`. Null when not applicable.
   */
  pendingSecondEviction: { evicteeId: string; evictionMessage: string } | null
}

export type SpecialVetoType = 'vip' | 'diamond' | 'coup' | 'spotlight'

// ─── Democracia twist ─────────────────────────────────────────────────────────

/**
 * State for the Democracia twist — a seasonal event where active houseguests
 * vote to elect the Leader of the House instead of a competition.
 *
 * Replaces the LOH competition on eligible days (5, 7, or 9, odd alive count,
 * hard cutoff day 10).  Supports single-winner, ballotage, and co-LOH outcomes.
 */
export interface DemocraciaState {
  /** True once Democracia has been activated/used this season. */
  usedThisSeason: boolean
  /** True while the Democracia vote flow is active for the current day. */
  active: boolean
  /** The day (week) Democracia was activated, or null before activation. */
  activatedDay: number | null
  /** Current voting round (1 = initial vote, 2+ = ballotage). */
  round: number
  /** IDs of players eligible to become LOH this round. */
  candidateIds: string[]
  /** IDs of players who may vote this round. */
  eligibleVoterIds: string[]
  /** Maps voter player ID → chosen candidate ID for the current round. */
  votesByVoterId: Record<string, string>
  /** True when the human player must cast a Democracia vote before advance() continues. */
  awaitingHumanVote: boolean
  /** True after a ballotage final tie when public-mode is ON and the UI must pick by approval. */
  awaitingPublicBreaker: boolean
  /** Transient TV payload used to reveal Democracia vote outcomes before play continues. */
  resultDisplay: DemocraciaResultDisplay | null
}

export interface DemocraciaResultDisplay {
  mode: 'winner' | 'tie' | 'message'
  participantIds: string[]
  voteCountsByCandidateId: Record<string, number>
  title: string
  subtitle: string
}

export interface CupidArrowPair {
  id: string
  memberIds: [string, string]
  /** Stable visual token shared by both partner tiles. */
  color: string
}

/**
 * Season-level state for Cupid's Arrow. Pairs remain recorded after the spell
 * breaks so social history and season presentation can still reference them.
 */
export interface CupidArrowState {
  scheduledSeason: number | null
  status: 'inactive' | 'scheduled' | 'active' | 'broken'
  activatedSeason: number | null
  activatedWeek: number | null
  pairs: CupidArrowPair[]
  eliminatedPairCount: number
  /** Second half of a pair waiting for the shared elimination cinematic. */
  pendingPartnerEvictionId: string | null
  /** Set only after the player presses Play through Cupid's potion reveal. */
  visualsRevealed: boolean
}

export interface VoxPopuliState {
  /** Season selected for this full-season format shock. */
  scheduledSeason: number | null
  status: 'inactive' | 'scheduled' | 'active' | 'complete'
  activatedSeason: number | null
  activatedWeek: number | null
  /** Secret nomination ballots keyed by voter ID. Ballots are never exposed in the house feed. */
  nominationBallots: Record<string, string[]>
  /** Aggregate nomination totals used for ties and POS backup nominees. */
  nominationVoteCounts: Record<string, number>
  /** Days on which each housemate faced the block, used for short-lived nomination momentum. */
  nominationDaysByPlayerId?: Record<string, number[]>
  /** Days on which each housemate remained on the final public ballot. */
  audienceVoteDaysByPlayerId?: Record<string, number[]>
  /** Number of Safety saves received during this Vox season. */
  safetySaveCounts?: Record<string, number>
  /** Backup nominees actually added after the latest Safety save. Empty means no replacement occurred. */
  lastReplacementNomineeIds: string[]
  /** Daily competition winner. They are immune, but hold no nomination or eviction power. */
  immunityWinnerId: string | null
  /** Last-place competition finisher, placed on the block for the day. */
  autoNomineeId: string | null
  /** The audience vote is resolved outside the game reducer from Public Opinion profiles. */
  awaitingPublicVote: boolean
  publicVoteContext: 'eviction' | 'final3' | null
  publicVotePercentages: Record<string, number> | null
  /** Once-per-day rewarded snapshot of the audience mood before the vote closes. */
  audiencePreviewWeek?: number | null
  audiencePreviewNomineeIds?: string[]
  audiencePreviewPercentages?: Record<string, number> | null
  /** Vox finale sequence. A legacy pre-vote recap may resume from older saves. */
  finaleStage: 'showcase' | 'ready' | 'recap' | 'final_vote' | null
  finalistIds: string[]
  winnerId: string | null
  /** Finale interludes already shown; stored so repeated taps cannot skip their pacing beats. */
  finalThreePacingSeen?: string[]
  /** The active user's one final message to the audience before the Final Three vote. */
  finalThreeAppeal?: 'underdog' | 'loyalty' | 'resume' | null
  /** Prevents a Final Three nominee from submitting more than one final appeal. */
  finalThreeAppealUsed?: boolean
}

export interface SpecialVetoState {
  /** Whether any special veto has been used this season (once true, no more can activate). */
  seasonUsed: boolean
  /** Active veto type for the current week, or null if none. */
  activeType: SpecialVetoType | null
  /** The week the special veto was activated, or null. */
  activatedWeek: number | null

  /**
   * VIP veto use stage:
   *  0  = ceremony not started
   *  1  = first use in progress (save done, awaiting first replacement)
   *  2  = first replacement done, awaiting second-use decision
   *  3  = second use decided yes, awaiting second replacement
   * -1  = ceremony complete (no second use taken or all done)
   */
  vipUseStage: number

  /** Diamond: human POS holder picks their own replacement. */
  awaitingHolderReplacement: boolean
  /** Coup: human POS holder picks first replacement. */
  awaitingCoupReplacement1: boolean
  /** Coup: human POS holder picks second replacement. */
  awaitingCoupReplacement2: boolean
  /** Coup: stores the first replacement ID between the two picks. */
  coupReplacement1Id: string | null
  /** VIP: human POS holder decides whether to use the veto a second time. */
  awaitingVipSecondUseDecision: boolean
  /** VIP: human POS holder picks which nominee to save on second use. */
  awaitingVipSecondSaveTarget: boolean
}

export type ForcedShockType =
  | 'doubleEviction'
  | 'battleBack'
  | SpecialVetoType
  | 'democracia'
  | 'dayStartShock'
  | 'twinShock'
  | 'depressionShock'

export interface ForcedShockState {
  /** Shock that should be triggered from the debug menu at the next safe chance. */
  type: ForcedShockType
  /** Week when the debug force request was queued. */
  requestedWeek: number
  /** Earliest week when the shock is allowed to begin. */
  earliestWeek: number
}

/**
 * State for the day-start elimination shock popup.
 * When set, the game is waiting for the user to confirm the eviction before
 * the standard eviction animation can take over.
 */
export interface DayStartShockState {
  /** ID of the active housemate who will be eliminated. */
  targetId: string
  /** Dramatic broadcast-style reason shown in the popup. */
  reason: string
  /** Template identifier used to generate the reason. */
  templateId: string
  /** Week when the shock was activated. */
  triggeredWeek: number
  /** Whether the shock was triggered by the random roll or the debug queue. */
  source: 'random' | 'debug'
}

/**
 * One seasonal, weather-driven social shock. It is rolled once from the
 * season seed, starts on the next clear day from Day 5 onward, and persists
 * for two full game days.
 */
export interface DepressionShockState {
  /** A season has either passed or failed its single 25% activation roll. */
  rollResolved: boolean
  /** A successful roll is waiting for a day with no other shock. */
  pendingActivation: boolean
  /** Day the first storm day began, or null before activation. */
  activatedWeek: number | null
  /** 1 or 2 while the house is depressed; 0 when inactive. */
  activeDay: 0 | 1 | 2
  /** Day the sunshine-and-rainbow recovery card should appear. */
  recoveryWeek: number | null
  /** Prevents any later activation during this season. */
  completed: boolean
}

export type TwinShockStatus =
  | 'inactive'
  | 'day4_pending'
  | 'day4_asked_no_correct_guess'
  | 'resolved_discovered'
  | 'resolved_mission_success'
  | 'resolved_secret_lost'
  | 'cancelled_pre_day4_eviction'

export type TwinShockPromptStage =
  | 'day4_initial'
  | 'day4_detail'
  | 'day5_final'
  | 'day5_give_up'
  | 'secret_lost'

export type TwinShockResolution = 'discovered' | 'mission_success' | 'secret_lost'

export type TwinShockRevealAnimation =
  | {
      type: 'combined'
      playerId: string
      fromName: string
      fromAvatar: string
      toName: string
      toAvatar: string
    }
  | {
      type: 'ali_enters'
      replacedPlayerId: string
      replacedPlayerName: string
      replacedPlayerAvatar: string
      incomingPlayerId: string
      incomingName: string
      incomingAvatar: string
    }

export interface TwinShockState {
  status: TwinShockStatus
  promptStage: TwinShockPromptStage | null
  queuedDay: number | null
  retryCount: number
  cluesShownDays: number[]
  pendingRevealAnimation?: TwinShockRevealAnimation | null
}

// ─── Public's Favorite voting twist ──────────────────────────────────────────

/**
 * State for the optional "Public's Favorite Player" vote shown after the
 * finale winner announcement. Feature-gated via settings.sim.enableFavoritePlayer.
 */
export interface FavoritePlayerState {
  /** True while the twist is active (blocks navigation to game-over). */
  active: boolean
  /**
   * True once the full-screen voting overlay should be shown.
   * When `active && !votingStarted`, the TV filler shows the announcement.
   * When `votingStarted = true`, GameScreen renders the voting overlay.
   */
  votingStarted: boolean
  /** IDs of all candidates eligible for the vote (all season players by default). */
  candidates: string[]
  /** IDs eliminated from voting so far, in elimination order. */
  eliminated: string[]
  /** Simulated public vote percentages keyed by candidate ID (integers, sum ≈ 100). */
  votes: Record<string, number>
  /** ID of the winner once voting completes; null while in progress. */
  winnerId: string | null
  /** Eyeolean award amount for the Public Favorite winner. */
  awardAmount: number
}

export type FinalePhase =
  | 'winnerCinematic'
  | 'winnerInterview'
  | 'publicFavoriteSetup'
  | 'publicFavoriteFlow'
  | 'goodbyeSequence'
  | 'lightsOffTransition'
  | 'seasonComplete'

export interface SeasonFinaleState {
  phase: FinalePhase
  winnerId: string
  publicFavoriteWinnerId?: string
  interviewIndex: number
  goodbyeIndex: number
  isChatOpen: boolean
  isLightsOffAnimating: boolean
  publicFavoriteEnabled: boolean
}

// ─── Game history (immutable event log) ──────────────────────────────────────

/**
 * A single entry in the game-level history log.
 * Twist decisions and major events are appended here for persistence and
 * post-season display.
 */
export interface GameHistoryEvent {
  /** Discriminant type for easy filtering. */
  type: 'battleBack' | 'favoritePlayer' | string
  /** Week number when this event occurred. */
  week: number
  /** Arbitrary per-type payload. */
  data: Record<string, unknown>
  /** Unix timestamp (ms) when the event was recorded. */
  timestamp: number
}

export interface StrategicAllianceSnapshot {
  id: string
  memberIds: string[]
  leaderIds: string[]
  status: import('../social/reality/types').RealityAllianceStatus
  cohesion: number
  fractureRisk: number
  currentTargetIds: string[]
  fallbackTargetIds: string[]
  memberCommitment: Record<string, number>
  memberPerceivedStatus: Record<string, 'CORE' | 'REGULAR' | 'PERIPHERAL'>
  memberPlanBeliefs: Record<string, string[]>
  infiltratorIds: string[]
}

export type WeekendEpisode = 'hub_says' | 'party' | 'season_so_far'

export interface WeekendResourceWallet {
  energy: number
  influence: number
  info: number
}

export interface HubSaysQuestionResult {
  questionId: string
  humanVoteTargetId: string
  winnerId: string
  voteCounts: Record<string, number>
}

export type WeekendPartyBeatKind =
  | 'secret_spill'
  | 'opinion_spill'
  | 'romance_moment'
  | 'bromance_moment'
  | 'rivalry_moment'
  | 'betrayal_moment'
  | 'alliance_huddle'

export interface WeekendPartyBeat {
  id: string
  weekendDay: 1 | 2
  kind: WeekendPartyBeatKind
  text: string
  visibility: 'private' | 'house'
  speakerId?: string
  subjectIds: string[]
  /** Grounding pointers used when a private spill teaches the human real information. */
  secretId?: string
  factId?: string
}

export interface WeekendSeasonFact {
  playerId: string
  kind:
    | 'battle_back'
    | 'double_eviction'
    | 'hub_says'
    | 'nomination_survivor'
    | 'loh_record'
    | 'pos_record'
    | 'power_record'
    | 'never_nominated'
    | 'late_entrant'
    | 'still_here'
  text: string
}

export interface WeekendTribunalSpeech {
  speakerId?: string
  speakerName: string
  stance?: 'defend' | 'challenge' | 'neutral'
  text: string
}

export interface WeekendInterludeState {
  active: true
  /** Numbered gameplay day when the interlude starts. The weekend never increments it. */
  afterDay: number
  /** Stable episode identity; it is independent of the numbered day for the finale weekend. */
  weekendNumber?: 1 | 2 | 3
  /** The final weekend runs between the Final Four eviction and Final Three opening. */
  finaleWeekend?: true
  /** Presentation-only day inside the interlude. It is deliberately not GameState.week. */
  weekendDay: 1 | 2
  /** A preview launched from Settings. It returns to the current game state when finished. */
  debug?: true
  /** Player status temporarily restored for an eliminated player's debug preview. */
  debugOriginalHumanStatus?: PlayerStatus
  episode: WeekendEpisode
  /**
   * TV beats are intentionally separate from the social days so the regular
   * dock can pace each reveal. `day_transition` is the weather-card handoff
   * between Weekend Day 1 and Weekend Day 2.
   */
  stage:
    | 'intro'
    | 'instructions'
    | 'day_two_intro'
    | 'hub_says'
    | 'party'
    | 'season_so_far'
    | 'social'
    | 'day_transition'
    | 'finale_reunion'
    | 'finale_reunion_social'
    | 'finale_sequester_announcement'
    | 'tribunal_invitation'
    | 'finale_battle_ready'
    /** Legacy persisted stage; now rendered as the invitation rather than TV dialogue. */
    | 'tribunal_glimpse'
  wallet: WeekendResourceWallet
  hubSays?: {
    questionIds: string[]
    currentQuestionIndex: number
    /** `question` and `choice` are separate Faux TV beats; older saves default to question. */
    beat?: 'question' | 'choice' | 'result'
    selectedPlayerId?: string | null
    results: HubSaysQuestionResult[]
  }
  party?: {
    beats: WeekendPartyBeat[]
  }
  seasonSoFar?: {
    facts: WeekendSeasonFact[]
    /** Zero-based TV-card index. Older saves begin at the first fact. */
    currentFactIndex?: number
  }
  /** Short, presentation-only predictions shown between the Final Four and Final Three. */
  tribunalGlimpse?: {
    speeches: WeekendTribunalSpeech[]
    opened?: boolean
  }
  /** Temporary visitor identities used only by the reversible reunion QA preview. */
  reunionPreview?: {
    guestIds: string[]
    finalistIds: string[]
  }
  /** Prevents the Sunday roster return from replaying after its isolated QA preview ends. */
  reunionPreviewEnded?: true
  /** The returning roster tiles are animating out before the Tribunal opens. */
  reunionDepartureActive?: true
  /** All eliminated players have left the reunion before the finale competition. */
  reunionDeparted?: true
}

/** Persisted, player-visible script for a single in-game day. */
export interface PulseChronicle {
  season: number
  day: number
  /** Stable within a season; weekdays and weekend days can share a game day. */
  episodeKey?: string
  episodeLabel?: string
  /** Latest social-action timestamp included when this episode was finalized. */
  capturedThroughTimestamp?: number
  /** Latest Reality event sequence included when this episode was finalized. */
  capturedThroughRealitySequence?: number
  title: string
  paragraphs: string[]
  note: string
  sourceEventIds: string[]
  complete: boolean
}

export interface TribunalHighlight {
  id: string
  week: number
  lohId: string | null
  posWinnerId: string | null
  nomineeIds: string[]
  savedId: string | null
  evicteeIds: string[]
  voteCounts: Record<string, number> | null
  kind: 'eviction' | 'final_four' | 'final_three' | 'shock'
}

export interface GameState {
  /** Optional experimental juror presentation; does not change season rules. */
  tribunalViewingMode?: 'highlights' | 'full'
  /** Onboarding belongs to this season, independently of earlier profile tours. */
  tribunalSequesterGuideSeen?: boolean
  tribunalHighlightsShortcutSeen?: boolean
  tribunalHighlights?: TribunalHighlight[]
  /** Saved for the first Classic season's playable welcome. */
  houseWelcome?: import('../features/houseWelcome').HouseWelcome
  /** Full-season Reality access attached to the eligible Classic run. */
  firstSeasonReality?: true
  /** Contestant selected at launch. Profile edits never rewrite this run identity. */
  seasonContestant?: SeasonContestant
  /** Stable unique identifier for this game instance. */
  gameId: string
  season: number
  week: number
  phase: Phase
  /** Weekend interludes are opt-in per season so legacy saves keep their original schedule. */
  weekendsEnabledForSeason?: boolean
  /** Numbered days whose weekend interlude has already been completed. */
  completedWeekendDays?: number[]
  /** Whether the one-time weekend between the Final Four and Final Three has completed. */
  finaleWeekendCompleted?: boolean
  /** One saved season-level reserve chance, waiting for a qualifying exit event. */
  wildcardOpportunity?: {
    status: 'selected' | 'none' | 'pending' | 'admitted' | 'cancelled'
    playerId?: string
    reason?: string
    triggerType?: 'double_elimination' | 'morning_shock' | 'self_elimination' | 'qa'
    triggerDay?: number
    arrivalDay?: number
    qaForced?: boolean
  }
  /** New participants and the eliminated roster slots they visually occupy. */
  wildcardAdmissions?: Array<{
    playerId: string
    displacedPlayerId: string
    rosterIndex: number
    enteredAtDay: number
    forcedByQa?: boolean
  }>
  /** Active non-numbered weekend interlude between numbered gameplay beats. */
  weekendInterlude?: WeekendInterludeState | null
  players: Player[]
  /** Persisted Reality pregnancy attempts and resolved pregnancies. */
  pregnancyStory?: PregnancyStoryState
  /**
   * Temporary per-season competition modifiers keyed by player ID.
   * Uses neutral defaults when missing to keep simulations safe.
   */
  competitionSeasonStateByPlayerId?: Record<string, CompetitionSeasonState>
  tvFeed: TvEvent[]
  /** Completed My Pulse reality-TV episodes, kept independently from rolling event logs. */
  pulseChronicles?: PulseChronicle[]
  /** Ordered event IDs waiting to be presented by the faux-TV player. */
  broadcastQueue?: string[]
  /** Unread event whose presentation has begun and must remain at the queue head. */
  activeBroadcastEventId?: string | null
  /** Durable one-shot media claims, keyed by game, run, and source event. */
  presentationEventClaims?: PresentationEventClaim[]
  /** Last consumed plain faux-TV message, retained until another message replaces it. */
  lastPlainBroadcastEventId?: string | null
  /** Editable built-in broadcast copy, keyed by the stable registry ID. */
  broadcastOverrides?: Record<string, BroadcastOverride>
  /** Additional phase messages authored in the Broadcast Manager. */
  customBroadcasts?: CustomBroadcastMessage[]
  isLive: boolean
  /** One-time per-season tutorial flag for the confessional FAB spotlight. */
  hasSeenConfessionalSpotlight?: boolean
  /** Mulberry32 seed – advances on each outcome computation for reproducibility. */
  seed: number
  /** Player ID of the current Leader of the House, or null between weeks. */
  lohId: string | null
  /**
   * A final-two Hold the Wall bargain that traded the competition win for
   * same-day nomination safety. It expires at the next Day Start.
   */
  holdTheWallSafetyDeal?: {
    week: number
    promisorId: string
    beneficiaryId: string
    source: 'hold_the_wall'
    affinityAtDeal: number
    tagsAtDeal: string[]
  } | null
  /**
   * A disclosed LOH plan is persisted so conversation intel and the eventual
   * ceremony cannot contradict one another. Cleared at the next week start.
   */
  lohSocialPlan?: {
    week: number
    lohId: string
    currentTargetId: string | null
    backupTargetId: string | null
    askCountsByPlayerId: Record<string, number>
    /** Last target name actually disclosed to each asker this week. */
    disclosedTargetByPlayerId?: Record<string, string>
    /** Decision context associated with the last answer and ask count. */
    decisionKeyByPlayerId?: Record<string, string>
    /** Whether an LOH answer was candid, partial, deliberately noncommittal, or a decoy. */
    disclosureOutcomeByPlayerId?: Record<string, 'truthful' | 'partial' | 'vague' | 'false'>
  } | null
  /**
   * The original nomination ceremony is remembered separately from the live
   * block so Safety changes do not erase who initially put whom in danger.
   */
  currentWeekNominationRecord?: {
    week: number
    lohId: string
    nomineeIds: string[]
  } | null
  /** Previous week's original nominations, used as one moderate strategic memory. */
  lastWeekNominationRecord?: {
    week: number
    lohId: string
    nomineeIds: string[]
  } | null
  /** Immutable-at-decision receipts used to explain an AI nomination later. */
  nominationDecisionReasons?: Record<
    string,
    {
      week: number
      lohId: string
      nomineeId: string
      stage: 'INITIAL' | 'REPLACEMENT'
      primaryReason:
        | 'FORCED_BY_RULES'
        | 'BETRAYAL'
        | 'COMPETITION_THREAT'
        | 'ALLIANCE_TARGET'
        | 'LOW_TRUST'
        | 'BACKDOOR_PLAN'
        | 'STRATEGIC_BUFFER'
      factors: Record<string, number | string | boolean | null>
      targetScoreAtDecision: number
      eligibleAlternativeIds: string[]
      strongerProtectedIds: string[]
      forcedChoice: boolean
      relationshipTier?:
        | 'RIDE_OR_DIE'
        | 'ROMANCE'
        | 'PRIMARY_ALLIANCE'
        | 'ALLIANCE'
        | 'BROMANCE'
        | 'ORDINARY'
      relationshipTagsAtDecision?: string[]
      trustAtDecision?: number
      lohArchetype?: string
      lohTemperament?: string
    }
  >
  /**
   * Advice delivered to the current Safety holder before the ceremony. A human
   * LOH can set this through social play; an AI LOH can pitch an active Ambush.
   */
  lohSafetyAdvice?: {
    week: number
    lohId: string
    holderId: string
    advice: 'use' | 'hold' | 'free'
    targetId?: string
    source?: 'human_loh' | 'ai_ambush_pitch'
  } | null
  /**
   * Player ID of the outgoing (previous week's) Leader of the House.
   * Set at the start of each new week so the outgoing LOH can be excluded
   * from the LOH competition. Null in Week 1 and during the Final 3.
   */
  prevHohId: string | null
  /** Player IDs currently nominated for eviction. */
  nomineeIds: string[]
  /**
   * Feature flag snapshot for the current season. When true, normal weeks use
   * the public-influence ruleset (3 nominees pre-veto + public save).
   */
  publicModeEnabled?: boolean
  /**
   * A requested Public Mode change made while a weekly cycle is already in
   * progress. It is applied at the next safe Day Start so an active block,
   * safety ceremony, or vote can never be rewritten mid-flow.
   */
  pendingPublicModeEnabled?: boolean | null
  /** Player ID of the current Power of Safety holder, or null. */
  posWinnerId: string | null
  /**
   * When true, the human LOH must pick a replacement nominee (after a POS auto-save).
   * The Continue button is hidden and a replacement picker is shown instead.
   */
  replacementNeeded?: boolean
  /**
   * The ID of the player who was saved by the Power of Safety this week.
   * Excluded from the replacement nominee pool so the saved player cannot be
   * immediately re-nominated as the replacement.
   * Cleared after the replacement nominee is confirmed.
   */
  povSavedId?: string | null
  /** Nominees actually added after the Safety ceremony this week. This is
   * distinct from the original nomination block and powers truthful social
   * follow-ups about replacement nominations. */
  replacementNomineeIds?: string[]
  /**
   * All players protected by a veto/safety effect for the current cycle.
   * Used to keep previously saved nominees ineligible for re-nomination later
   * in the same ceremony (for example Double Trouble second-use flows).
   * Cleared on the next week reset / phase reset.
   */
  povProtectedIds?: string[]
  /**
   * Player ID of the houseguest who finished last in the LOH competition.
   * Used by the third-nominee rule: in normal weeks, this player is automatically
   * added as the third nominee after the LOH selects two.
   * Cleared at the start of each new week.
   */
  lastHohCompFinisherId?: string | null
  /**
   * Competition type for the LOH comp that produced lastHohCompFinisherId.
   * 'scored'   → ranked/scored game (label: "Lowest Score")
   * 'survival' → last-player-standing game (label: "First out")
   * null       → unknown / not set (UI falls back to "Lowest Score")
   * Cleared at the start of each new week alongside lastHohCompFinisherId.
   */
  lastHohCompFinisherType?: 'scored' | 'survival' | null
  /**
   * Player ID of the nominee saved by the public during the pre-veto public
   * save phase (normal weeks only). Null until the phase resolves; cleared on
   * week reset.
   */
  publicSavedNomineeId?: string | null
  /**
   * Metadata distinguishing LOH-selected nominees from the auto-added third
   * nominee. Used by the nomination reveal UI and nomination context.
   * Null when not applicable (double eviction weeks or before nominations).
   */
  nominationContext?: {
    /** IDs selected directly by the LOH. */
    hohNomineeIds: string[]
    /** ID of the player auto-added as 3rd nominee (last LOH comp finisher). */
    autoNomineeId: string | null
    /** True once the pre-veto public save has resolved for this week. */
    publicSaveApplied: boolean
  } | null
  /**
   * When true, the pre-veto public save phase is waiting for the UI to
   * resolve which nominee to save. advance() is blocked until
   * commitPublicSave() clears this flag.
   */
  awaitingPublicSave?: boolean
  /**
   * When true, the human LOH must pick two nominees in the `nomination_results` phase.
   * The Continue button is hidden and a two-step nominee picker is shown instead.
   */
  awaitingNominations?: boolean
  /**
   * The first nominee chosen by the human LOH during the two-step nomination flow.
   * Set by `selectNominee1`; cleared after `finalizeNominations`.
   */
  pendingNominee1Id?: string | null
  /**
   * When true, the human POS holder must decide whether to use the veto
   * in the `pos_ceremony_results` phase (not applicable when they are a nominee,
   * since nominees always self-save).
   * The Continue button is hidden and a Yes/No binary modal is shown.
   */
  awaitingPovDecision?: boolean
  /**
   * When true, the human POS holder chose to use the veto and must now pick
   * which nominee to save. The Continue button is hidden and a player picker
   * showing current nominees is rendered.
   */
  awaitingPovSaveTarget?: boolean
  /**
   * Vote accumulator for the live eviction vote.
   * Maps voter player ID → nominee player ID.
   * Populated during `live_vote` transition (AI votes) and by `submitHumanVote`.
   */
  votes?: Record<string, string>
  /**
   * Battery Low modifier waiting for the next ordinary eviction ballot the holder
   * could actually cast. It expires after two ordinary eviction cycles.
   */
  batteryLowVoteEffects?: Record<
    string,
    { type: 'doubleVote' | 'skipVote'; cyclesRemaining: number }
  >
  /**
   * When true, the human player is an eligible voter during `live_vote` and must
   * cast their eviction vote via a blocking modal before `advance()` continues.
   */
  awaitingHumanVote?: boolean
  /**
   * When true, the live vote ended in a tie and the human LOH must break it.
   * The Continue button is hidden and a tie-break modal is shown.
   */
  awaitingTieBreak?: boolean
  /**
   * The subset of nominees that are tied in the live eviction vote.
   * Populated when `awaitingTieBreak` is set; shown in the tie-break modal.
   */
  tiedNomineeIds?: string[] | null
  /**
   * When true, the human Final LOH must directly evict one of the 2 remaining
   * houseguests in the `final3_decision` phase.
   * The Continue button is hidden and a TvDecisionModal is shown instead.
   */
  awaitingFinal3Eviction?: boolean
  /**
   * When true, the Final 3 ceremony is in progress (coronation animation, plea
   * overlay, LOH decision, and eviction animation). Set after Part 3 spectator
   * completes. Blocks advance() until finalizeFinal3Decision clears it.
   */
  awaitingFinal3Plea?: boolean
  /**
   * Tracks intermediate AI replacement steps after a veto is used on a nominated player.
   * 0 (or undefined) = not in progress.
   * 1 = waiting to show "LOH must name a replacement nominee" message.
   * 2 = waiting for AI LOH to pick the replacement.
   * The phase stays at `pos_ceremony_results` until this reaches 0.
   */
  aiReplacementStep?: number
  /**
   * When true, the UI has not yet acknowledged the step-1 "LOH must name a
   * replacement nominee" announcement. advance() will not process step 2
   * until the UI dispatches `aiReplacementRendered` to clear this flag.
   */
  aiReplacementWaiting?: boolean
  /**
   * Active minigame session. Set when the human player needs to play a
   * minigame (e.g. TapRace for LOH/POS). The Continue button is hidden and
   * the TapRace overlay is shown instead. Null when no minigame is active.
   */
  pendingMinigame?: MinigameSession | null
  /**
   * Result of the most-recently completed minigame. Used by `advance()` to
   * determine the LOH/POS winner instead of a random pick. Cleared after use.
   */
  minigameResult?: MinigameResult | null
  /** Last terminal competition record; retained for mission/audit consumers. */
  lastCompetitionResolution?: CompetitionResolution | null
  /**
   * Winner of Final 3 Part 1 — advances directly to Part 3 (skips Part 2).
   * Set during `final3_comp1` advance.
   */
  f3Part1WinnerId?: string | null
  /**
   * Winner of Final 3 Part 2 — advances to Part 3 to face the Part 1 winner.
   * Set during `final3_comp2` advance.
   */
  f3Part2WinnerId?: string | null
  /** Persisted Final Three controller; absent in saves created before Phase 2. */
  finalThree?: FinalThreeState | null
  /**
   * Active Final 3 competition minigame context.
   * Set when the human player is competing in a Final 3 part (final3_comp*_minigame phases).
   * Cleared by `applyF3MinigameWinner` after the minigame completes.
   */
  minigameContext?: MinigameContext | null
  /**
   * When truthy, a TWIST is active and the TWIST pill will be shown in the TvZone header.
   * Set this field in game logic when a twist is introduced.
   */
  twistActive?: boolean
  /**
   * Tracks whether a twist (Double Eviction or Special Veto) has already activated
   * during the current week. Reset to false at week_start so no two twists can
   * fire in the same week regardless of phase order.
   */
  twistActivatedThisWeek?: boolean
  /**
   * Battle Back / Jury Return twist state.
   * Undefined until the twist is first attempted.
   */
  battleBack?: BattleBackState
  /**
   * Double Eviction twist state.
   * Undefined on legacy saved games created before this feature was added.
   */
  doubleEviction?: DoubleEvictionState
  /**
   * Special Veto twist state.
   * Undefined on legacy saved games created before this feature was added.
   */
  specialVeto?: SpecialVetoState
  /** Debug-only queued shock that should fire at the next safe activation window. */
  pendingForcedShock?: ForcedShockState | null
  /** Two-day rainstorm social shock, available to Classic and Vox Populi seasons. */
  depressionShock?: DepressionShockState
  /**
   * Democracia twist state.
   * Undefined on legacy saved games created before this feature was added.
   */
  democracia?: DemocraciaState
  /** Full-season Cupid's Arrow pairing shock. */
  cupidArrow?: CupidArrowState
  /** Full-season audience-led format shock. */
  voxPopuli?: VoxPopuliState
  /**
   * When Democracia resolves to a tie with public mode OFF, both tied players
   * become co-LOHs.  This array holds their IDs; null on normal days.
   * On co-LOH days, lohId is set to coLohIds[0] for compatibility but
   * coLohIds is the authoritative source for the dual-leadership state.
   */
  coLohIds?: string[] | null
  /**
   * When true, a human co-LOH must pick their nomination nominee via a modal.
   * Blocks advance() until the human submits via submitCoLohNomination.
   */
  awaitingCoLohNomination?: boolean
  /**
   * Maps co-LOH player ID → their chosen nominee ID.
   * Populated during co-LOH nomination; cleared on week reset.
   */
  coLohNomineeByCoLohId?: Record<string, string> | null
  /** Co-LOH responsible for the current replacement decision, if any. */
  coLohReplacementOwnerId?: string | null
  /**
   * On co-LOH Democracia days, if the eviction vote ties, the POS holder breaks
   * the tie instead of the LOH.  When true and the POS holder is human, a
   * dedicated tie-break modal is shown.
   * Cleared by submitPosTieBreak or deterministic AI resolution.
   */
  awaitingPosTieBreak?: boolean
  /**
   * Public's Favorite Player voting state.
   * Undefined until `startFavoritePlayerPhase` is dispatched.
   * Feature-gated via settings.sim.enableFavoritePlayer.
   */
  favoritePlayer?: FavoritePlayerState
  /** One-time hidden identity twist centered on Lia and Ali. */
  twinShock?: TwinShockState
  /** Global per-save flag: once the Twin Shock resolves, it never repeats. */
  twinShockConsumed?: boolean
  twinShockActivatedSeason?: number | null
  twinShockResolution?: TwinShockResolution | null
  twinShockResolvedDay?: number | null
  twinShockDiscoveredByUser?: boolean
  liaForcedUntilTwinShockResolved?: boolean
  /** Explicit post-jury finale state machine controlling the end-of-season flow. */
  seasonFinale?: SeasonFinaleState | null
  /**
   * Immutable history log of major game events (twists, special votes, etc.).
   * Append-only; used for post-season display and debugging.
   */
  history?: GameHistoryEvent[]
  /**
   * Durable snapshot of the current elimination round. Kept after transient
   * vote UI state is dismissed so the finalized exit can be archived accurately.
   */
  pendingExitContext?: {
    week: number
    leaderIds: string[]
    nomineeIds: string[]
    votesByVoterId: Record<string, string>
    voteCounts: Record<string, number>
  } | null
  /**
   * Day-start elimination shock state.
   * When set, the popup is visible and advance() is blocked until the player
   * confirms the eviction.
   */
  dayStartShock?: DayStartShockState | null
  /** True after Morning Shock activates, preventing another activation this season. */
  dayStartShockUsedThisSeason?: boolean
  /** True after the one-time Tribunal phase announcement has played. */
  tribunalPhaseAnnounced?: boolean
  /** Set once a Tribunal member accepts the post-elimination invitation. Persisted per season. */
  tribunalInvitationAcknowledged?: boolean
  /** Persist the chosen cinematic until its handoff completes (including after reload). */
  tribunalInvitationTransition?: 'sequester' | 'exit' | null
  /**
   * When set, the VoteResultsPopup is shown with the vote tally before
   * advancing. Maps nominee ID → number of votes received.
   * Cleared by `dismissVoteResults`.
   */
  voteResults?: Record<string, number> | null
  /** Controls whether voteResults are rendered as house vote counts or audience percentages. */
  voteResultsMode?: 'house' | 'public'
  /**
   * When set, the EvictionSplash animation is shown for this player ID
   * before the game advances. Cleared by `dismissEvictionSplash`.
   * @deprecated Use `pendingEviction` for new eviction paths.
   */
  evictionSplashId?: string | null
  /**
   * When set, an eviction is pending cinematic reveal.  The evictee's status
   * has NOT yet been mutated; `finalizePendingEviction` must be dispatched
   * (by the overlay's `onDone` callback) to commit the eviction.
   * Cleared by `finalizePendingEviction`.
   */
  pendingEviction?: {
    evicteeId: string
    evictionMessage: string
    /** Preserves the originating event through the deferred eviction animation. */
    exitMethod?: string
  } | null
  /**
   * ID of the player currently shown in a fullscreen eviction overlay
   * (SpotlightEvictionOverlay).  Set when any eviction overlay mounts and
   * cleared (`null`) when it completes.  Allows AvatarTile to hide itself
   * (`isEvicting`) during both the pendingEviction path and local overlay-
   * driven paths (e.g. Final3Ceremony), preventing a duplicated match-cut.
   * Cleared by `setEvictionOverlay(null)`.
   */
  evictionOverlayPlayerId?: string | null
  /**
   * Social module state subtree. Managed by the social module; optional so
   * that tests and legacy code that don't set it up continue to work.
   */
  social?: SocialState
  /** Optional weekly config overrides. */
  cfg?: {
    /**
     * Future feature flag for multi-eviction weeks.
     * When true, special POS twists may be suspended.
     * NOTE: Final 4 special handling (POS holder sole vote) is always enforced
     * regardless of this flag. There is currently no automatic logic to set
     * this flag; it is a placeholder for future multi-eviction week support.
     */
    multiEviction?: boolean
    /**
     * Locked Tribunal size for this season. Standard Classic seasons scale by
     * starting cast size; a 16-player cast uses nine Tribunal members.
     */
    tribunalSize?: number
    /** Starting eligible cast used to keep the Tribunal boundary fixed all season. */
    tribunalStartingCastSize?: number
    /**
     * @deprecated Legacy saved-game alias for tribunalSize. Read for backwards
     * compatibility only; new seasons persist tribunalSize.
     */
    jurySize?: number
    /**
     * @deprecated Legacy finale-time promotion flag. The Tribunal is now fixed
     * when each standard eviction is committed; pre-Tribunal exits are never
     * promoted at the finale.
     */
    enableJuryReturn?: boolean
    /**
     * Total pacing budget (ms) for the full jury-reveal sequence.
     * Default: 42 000 (42 s).  Tests should use a much shorter value.
     */
    tJuryFinale?: number
    /**
     * Per-vote reveal delay (ms).
     * Default: derived from tJuryFinale / jurySize.
     */
    tVoteReveal?: number
    /**
     * When true, the public casts one equal-weight ballot in the Final 2.
     * The public ballot never promotes extra Tribunal members or gains extra weight.
     */
    publicFinalVoteEnabled?: boolean
    /**
     * @deprecated Legacy alias for publicFinalVoteEnabled retained for saved-game
     * compatibility.
     */
    americasVoteEnabled?: boolean
    /**
     * Runtime feature flag for the React SpectatorView overlay.
     * When false, the SpectatorView is not rendered even if FEATURE_SPECTATOR_REACT
     * compile-time flag is true.  Defaults to true (enabled) when omitted.
     * Set to false to disable spectator mode for a specific season or week
     * without redeploying.
     */
    enableSpectatorReact?: boolean
  }
  /**
   * Archived season records. Each completed season is inserted at the front
   * of this array (newest-first). Capped at 1000 entries. Persisted to
   * localStorage by default via archivePersistence.
   */
  seasonArchives?: SeasonArchive[]
  /**
   * Set while the SpectatorView overlay is mounted and playing.
   * advance() returns early while this is truthy, preventing any phase
   * transition from racing past the overlay. Cleared by closeSpectator.
   */
  spectatorActive?: SpectatorActiveState | null
  /**
   * Active secret mission for this season.
   * Represents the currently active / most recent secret mission for this season.
   * Managed by secretMission reducers in gameSlice.
   */
  secretMission?: import('../bb/secretMission').SecretMissionState
  /** Number of secret missions started this season (capped at 2). */
  secretMissionCount?: number
  /** Day the most recently offered mission was declined, expired, or claimed. */
  secretMissionLastResolvedDay?: number | null
  /** Task-set signatures already generated this season; prevents repeat checklists. */
  secretMissionTaskSetHistory?: string[]
  /** Most recent mission themes, carried across seasons to prevent immediate repeats. */
  secretMissionTemplateHistory?: string[]
  /** Latest social graph snapshot used by synchronous POS and eviction AI decisions. */
  strategicRelationships?: import('../social/types').RelationshipsMap
  /** Contestant-specific estimates of social and Tribunal threat, synced at phase boundaries. */
  strategicThreatReadsByActorId?: import('../social/strategicThreat').StrategicThreatSnapshot
  /**
   * Compact Reality-alliance snapshot captured alongside strategicRelationships.
   * It lets the synchronous game reducer consume commitment, hierarchy, overlap,
   * fake-deal and lifecycle state without owning a second alliance model.
   */
  strategicAlliances?: StrategicAllianceSnapshot[]
  /** Tracks whether the optional second-mission 50% roll has already been resolved. */
  /** Runtime bridge used to keep premium social strategy out of Normal Mode. */
  dramaSocialMode?: boolean
  secretMissionSecondChanceResolved?: boolean
  /**
   * PR 3 — doubleVote activation: set by advance() when the human player
   * enters live_vote with an eligible doubleVote reward and no conflicting
   * twist. A Big Eye offer modal is shown; the player can accept or decline.
   * Cleared by activateDoubleVoteReward or declineDoubleVoteReward.
   */
  awaitingDoubleVoteOffer?: boolean
  /**
   * PR 3 — doubleVote in progress: set when the player accepts the Big Eye
   * doubleVote offer. The live-vote UI shows two nominee selectors instead of
   * one. Cleared (reward consumed) by submitHumanDoubleVote.
   */
  humanDoubleVoteActive?: boolean
  /**
   * True only while a purchased Extra Vote is driving the two-ballot UI.
   * The profile reservation is consumed only after a legal second ballot is recorded.
   */
  storeExtraVoteChoiceActive?: boolean
  /**
   * True while a purchased Extra Vote adds one target to the human's current
   * Vox Populi secret nomination ballot. Cleared after a valid ballot commits.
   */
  storeVoxExtraNominationChoiceActive?: boolean
  /** Active Store protection for every nomination/replacement window in the recorded game week. */
  storeNominationProtections?: Array<{
    productKey: 'immunity' | 'protection'
    targetId: string
    week: number
  }>
  /**
   * PR 3 — voteDeduction activation: set by advance() during eviction_results
   * when the human player is a nominee with votes against them, has an eligible
   * voteDeduction reward, and no conflicting twist is active.
   * Cleared by activateVoteDeductionReward or declineVoteDeduction.
   */
  awaitingVoteDeductionPrompt?: boolean
  /**
   * Secret mission immunity activation prompt.
   * Set during `pos_ceremony_results` when the player is nominated and has an
   * eligible stored immunity reward within its activation window.
   */
  awaitingMissionImmunityOffer?: boolean
}

// ─── Status pill ─────────────────────────────────────────────────────────────
/** Visual variants available for <StatusPill> */
export type StatusPillVariant =
  | 'phase'
  | 'week'
  | 'players'
  | 'dr'
  | 'twist'
  | 'success'
  | 'danger'
  | 'warning'
  | 'info'
  | 'neutral'
  | 'ghost'

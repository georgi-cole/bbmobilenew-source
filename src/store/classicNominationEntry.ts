import { mulberry32 } from './rng'

/** Structural view of the existing reducer's required-decision guard. */
export interface GameAdvanceDecisionState {
  phase: string
  nomineeIds: readonly string[]
  tribunalInvitationTransition?: unknown
  weekendInterlude?: { active?: boolean } | null
  missionPowers?: { decision?: unknown; safetyIntent?: unknown } | null
  replacementNeeded?: boolean
  awaitingNominations?: boolean
  awaitingPublicSave?: boolean
  awaitingPovDecision?: boolean
  awaitingPovSaveTarget?: boolean
  awaitingMissionImmunityOffer?: boolean
  awaitingHumanVote?: boolean
  awaitingTieBreak?: boolean
  awaitingFinal3Eviction?: boolean
  awaitingFinal3Plea?: boolean
  dayStartShock?: unknown
  specialVeto?: {
    activeType?: string | null
    awaitingHolderReplacement?: boolean
    awaitingCoupReplacement1?: boolean
    awaitingCoupReplacement2?: boolean
    awaitingVipSecondUseDecision?: boolean
    awaitingVipSecondSaveTarget?: boolean
  } | null
  pendingEviction?: unknown
  battleBack?: { active?: boolean } | null
  favoritePlayer?: { active?: boolean } | null
  seasonFinale?: { phase?: string } | null
  spectatorActive?: unknown
  democracia?: {
    active?: boolean
    awaitingHumanVote?: boolean
    awaitingPublicBreaker?: boolean
  } | null
  awaitingCoLohNomination?: boolean
  awaitingPosTieBreak?: boolean
  voxPopuli?: {
    status?: string
    awaitingPublicVote?: boolean
    finaleStage?: unknown
  } | null
  twinShock?: { status?: string; promptStage?: unknown; pendingRevealAnimation?: unknown } | null
  cupidArrow?: { status?: string } | null
}

/**
 * Shared verbatim decision semantics for Classic and the restricted server entry.
 * Narration, pending incoming conversations and unsupported runtime features are
 * separate gates; a false result does not by itself authorize an advance.
 */
export function hasPendingGameAdvanceDecision(state: GameAdvanceDecisionState): boolean {
  return Boolean(
    state.tribunalInvitationTransition ||
    state.weekendInterlude?.active ||
    state.missionPowers?.decision ||
    state.missionPowers?.safetyIntent ||
    state.replacementNeeded ||
    state.awaitingNominations ||
    (state.awaitingPublicSave &&
      state.phase === 'pre_veto_public_save' &&
      state.nomineeIds.length === (state.cupidArrow?.status === 'active' ? 6 : 3)) ||
    state.awaitingPovDecision ||
    state.awaitingPovSaveTarget ||
    state.awaitingMissionImmunityOffer ||
    state.awaitingHumanVote ||
    state.awaitingTieBreak ||
    state.awaitingFinal3Eviction ||
    state.awaitingFinal3Plea ||
    state.dayStartShock != null ||
    state.specialVeto?.awaitingHolderReplacement ||
    state.specialVeto?.awaitingCoupReplacement1 ||
    state.specialVeto?.awaitingCoupReplacement2 ||
    state.specialVeto?.awaitingVipSecondUseDecision ||
    state.specialVeto?.awaitingVipSecondSaveTarget ||
    state.pendingEviction != null ||
    state.battleBack?.active ||
    state.favoritePlayer?.active ||
    (state.seasonFinale != null && state.seasonFinale.phase !== 'seasonComplete') ||
    state.spectatorActive ||
    state.democracia?.awaitingHumanVote ||
    state.democracia?.awaitingPublicBreaker ||
    state.awaitingCoLohNomination ||
    state.awaitingPosTieBreak ||
    state.voxPopuli?.awaitingPublicVote ||
    state.voxPopuli?.finaleStage != null ||
    state.twinShock?.promptStage != null ||
    state.twinShock?.pendingRevealAnimation != null
  )
}

export interface ClassicNominationEntryInput extends GameAdvanceDecisionState {
  gameId: string
  week: number
  seed: number
  lohId: string | null
  players: readonly { id: string; name: string; status: string }[]
  /** Derived from canonical required narration, never a request-body flag. */
  pendingNarration: boolean
  /** The browser middleware owns this gate; a server must inspect its own inbox. */
  pendingIncomingDecision?: boolean
  mode?: string
  expansionMode?: string | null
  publicModeEnabled?: boolean
  weekendsEnabledForSeason?: boolean
  doubleEviction?: { weekActive?: boolean; pendingSecondEviction?: unknown } | null
  coLohIds?: readonly string[] | null
  depressionShock?: { activeDay?: number } | null
  bellaWill?: { active?: boolean; inherited?: boolean } | null
  pregnancyStory?: {
    attempts: readonly unknown[]
    activePregnancies: Readonly<Record<string, unknown>>
  }
  pendingMinigame?: unknown
  pendingForcedShock?: unknown
  twistActive?: boolean
  twistActivatedThisWeek?: boolean
}

export interface ClassicNominationEntryPlan {
  status: 'ready'
  fromPhase: 'social_1'
  phase: 'nominations'
  seed: number
  lohId: string
  broadcast: {
    text: string
    type: 'game'
    phase: 'nominations'
    templateId: 'nominations.preparing'
  }
}

export type ClassicNominationEntryRejection =
  | 'invalid_state'
  | 'closed_phase'
  | 'pending_narration'
  | 'pending_decision'
  | 'unsupported_profile'

export type ClassicNominationEntryResult =
  | ClassicNominationEntryPlan
  | { status: 'rejected'; reason: ClassicNominationEntryRejection }

/** One existing game/advance draw. This is separate from the Reality simulation RNG. */
export function advanceClassicGameSeed(seed: number): number {
  return (mulberry32(seed)() * 0x100000000) >>> 0
}

/**
 * The ordinary no-weekend Classic social_1 -> nominations entry used by both
 * runtimes. It prepares the actual next phase, game RNG and catalogue broadcast.
 * Nominee selection is the following nominations -> nomination_results step.
 *
 * The host must persist/apply this with LOH planning and its pinned social
 * scheduler consequences. This function neither runs browser middleware nor
 * represents the whole Classic lifecycle. Unsupported Classic paths retain
 * their existing reducer branches instead of using this narrow entry.
 */
export function planClassicNominationEntry(
  input: ClassicNominationEntryInput
): ClassicNominationEntryResult {
  const reject = (reason: ClassicNominationEntryRejection): ClassicNominationEntryResult => ({
    status: 'rejected',
    reason,
  })
  if (
    !input ||
    typeof input.gameId !== 'string' ||
    !input.gameId ||
    !Number.isSafeInteger(input.week) ||
    input.week < 1 ||
    !Number.isInteger(input.seed) ||
    input.seed < 0 ||
    input.seed > 0xffffffff ||
    typeof input.pendingNarration !== 'boolean' ||
    !Array.isArray(input.players) ||
    !Array.isArray(input.nomineeIds)
  )
    return reject('invalid_state')
  if (input.phase !== 'social_1') return reject('closed_phase')
  if (input.pendingNarration) return reject('pending_narration')
  if (input.pendingIncomingDecision || hasPendingGameAdvanceDecision(input))
    return reject('pending_decision')
  if (
    (input.mode != null && input.mode !== 'classic') ||
    input.expansionMode != null ||
    input.publicModeEnabled === true ||
    input.weekendsEnabledForSeason !== false ||
    input.weekendInterlude != null ||
    input.doubleEviction?.weekActive ||
    input.doubleEviction?.pendingSecondEviction != null ||
    input.specialVeto?.activeType != null ||
    input.democracia?.active ||
    (input.coLohIds?.length ?? 0) > 0 ||
    (input.cupidArrow?.status != null && input.cupidArrow.status !== 'inactive') ||
    (input.voxPopuli?.status != null && input.voxPopuli.status !== 'inactive') ||
    (input.twinShock?.status != null && input.twinShock.status !== 'inactive') ||
    (input.depressionShock?.activeDay ?? 0) > 0 ||
    input.bellaWill?.active ||
    input.bellaWill?.inherited ||
    (input.pregnancyStory?.attempts.length ?? 0) > 0 ||
    Object.keys(input.pregnancyStory?.activePregnancies ?? {}).length > 0 ||
    input.pendingMinigame != null ||
    input.pendingForcedShock != null ||
    input.twistActive ||
    input.twistActivatedThisWeek ||
    input.nomineeIds.length > 0
  )
    return reject('unsupported_profile')
  const active = input.players.filter(
    (player) => player.status !== 'evicted' && player.status !== 'jury'
  )
  const loh = active.find((player) => player.id === input.lohId)
  if (
    active.length < 3 ||
    !loh ||
    typeof loh.name !== 'string' ||
    !loh.name ||
    input.players.some((player) => typeof player.id !== 'string' || !player.id) ||
    new Set(input.players.map((player) => player.id)).size !== input.players.length
  )
    return reject('invalid_state')
  return {
    status: 'ready',
    fromPhase: 'social_1',
    phase: 'nominations',
    seed: advanceClassicGameSeed(input.seed),
    lohId: loh.id,
    broadcast: {
      text: `${loh.name} is preparing the nomination ceremony. 🎯`,
      type: 'game',
      phase: 'nominations',
      templateId: 'nominations.preparing',
    },
  }
}

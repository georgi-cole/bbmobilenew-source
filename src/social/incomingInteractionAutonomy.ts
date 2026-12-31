/**
 * incomingInteractionAutonomy – AI-driven scheduling of incoming interactions.
 *
 * Algorithm overview
 * ──────────────────
 * On each eligible phase transition, `scheduleIncomingInteractionsForPhase`
 * iterates every non-evicted, non-jury AI houseguest and decides whether they
 * should reach out to the player. The decision is governed by eligibility,
 * engagement scoring, contextual scenario routing, and delivery dedupe.
 */

import { normalizeAffinity } from './affinityUtils'
import { readNpcPlan } from '../ai/npcSeasonPlan'
import { getPendingAutomaticNomineeId } from './automaticNomination'
import { isProtectedSocialAlly } from './allianceTargetContinuity'
import { createDraft, finishDraft } from 'immer'
import { socialConfig } from './socialConfig'
import {
  commitRealityDomainUpdate,
  recordSeasonProvocateurScene,
  scheduleIncomingInteraction,
} from './socialSlice'
import {
  computeSocialMemoryAffinityBias,
  computeSocialMemoryIntensity,
  computeTrustMomentumNormalized,
} from './socialMemory'
import {
  INCOMING_INTERACTION_ELIGIBLE_PHASES,
  INCOMING_INTERACTION_PHASE_ORDER,
} from './incomingInteractionPhases'
import {
  assignDeliverySlot,
  buildDeliverySlotCounts,
  buildPendingIncomingInteractions,
  getInteractionDedupeReason,
  getIncomingInteractionPriority,
} from './incomingInteractionScheduler'
import {
  batchIncomingInteractionDecisions,
  logIncomingInteractionDecision,
} from './incomingInteractionLogging'
import { SCENARIO_VARIANT_POOLS, getVoiceProfile, pickVariantText } from './interactionVariantBank'
import { getNamedInteractionText } from './namedInteractionBank'
import { createIncomingInteraction } from './incomingInteractionFactory'
import { INCOMING_INTEL_LEAD } from './incomingIntelLead'
import { createDeterministicSocialRandom } from './socialExecutionGuard'
import { getSocialPersonality } from './socialPersonalityBank'
import { getEffectiveSocialMode } from './socialMode'
import { getRemoteScenarioLines, isIncomingInteractionActionable } from './socialRuntimeConfig'
import { formatIncomingIntel, selectIntelFactForActor } from './intelligenceSystem'
import { getLiveAllianceScope } from '../live/season/groupScope'
import { planLivePersonalConversation, readSharedAllianceIntel } from './liveIncomingDialogue'
import { liveSocialStage, usesLiveSocialProgression } from './liveSocialProgression'
import { canEaseOffInSafety, LIVE_SAFETY_EFFORT_OFFER } from './liveSafetyEffort'
import type {
  RealityAlliance,
  RealityDomainState,
  RealityProvocateurRole,
  RealityProvocateurSeason,
} from './reality/types'
import type { AiGameIdentity } from '../ai/aiGameIdentity'
import { allianceKind, isCurrentAlliance } from './reality/allianceIdentity'
import type { GameState, Player } from '../types'
import {
  chooseAiEvictionVote,
  getAiEvictionVoteTargets,
  getEligibleNominationTargets,
  getEligibleReplacementNominees,
  getNominationTargetScore,
  getSafetyRelationshipScore,
} from '../store/gameSlice'
import { getCupidPartnerId } from '../features/twists/cupidArrow'
import { getActiveFacadeAgreement } from './reality/facadeAgreements'
import {
  hasRelationshipBoundary,
  planRelationshipStoryBeat,
  reserveRelationshipBeat,
} from './reality/relationshipAutonomy'
import {
  registerProvocateurConflict,
  getDueProvocateurRole,
  getProvocateurMessage,
  getUpdatedProvocateurSeason,
} from './seasonProvocateurs'
import {
  formatLohNominationPlanCopy,
  getLohOpeningWarningFollowUp,
  LOH_OPENING_WARNING,
} from './lohNominationPlanCopy'
import type {
  IncomingInteraction,
  IncomingInteractionDeliveryState,
  IncomingInteractionType,
  IntelligenceDelivery,
  RelationshipsMap,
  ScheduledIncomingInteraction,
  SocialActionLogEntry,
  SocialMemoryEntry,
  SocialMemoryMap,
} from './types'

// ── Types ──────────────────────────────────────────────────────────────────

export interface AutonomyPlayer {
  id: string
  name?: string
  status: string
  firstEvictedAtWeek?: number
  isUser?: boolean
  aiGameIdentity?: AiGameIdentity
}

export interface AutonomyContext {
  phase: string
  week: number
  seed?: number
  relationships: RelationshipsMap
  socialMemory?: SocialMemoryMap
  players: AutonomyPlayer[]
  lohId?: string | null
  nomineeIds?: string[]
  posWinnerId?: string | null
  povSavedId?: string | null
  replacementNomineeIds?: string[]
  prevHohId?: string | null
  votes?: Record<string, string>
  recentEvicteeId?: string | null
  pendingEvictionId?: string | null
  isDoubleEviction?: boolean
  specialVeto?: string | null
  lastHohCompFinisherId?: string | null
  autoNomineeId?: string | null
  voxPopuliActive?: boolean
  playerSocialActionCount?: number
  dramaMode?: boolean
  /** Seeded random function (returns value in [0,1)). Defaults to Math.random. */
  random?: () => number
  reality?: RealityDomainState
  romanceEnabled?: boolean
  intelligenceDeliveries?: IntelligenceDelivery[]
  /** Full gameplay snapshot used only by strategy-aware incoming planners. */
  gameState?: GameState
  provocateurSeason?: RealityProvocateurSeason | null
  provocateurPendingActorIds?: ReadonlySet<string>
}

/** Minimal Redux-like store interface required by the autonomy scheduler. */
export interface AutonomyStore {
  dispatch: (action: unknown) => unknown
  getState: () => {
    settings?: {
      gameUX?: { dramaMode?: boolean; romanceStorylines?: boolean }
    }
    vip?: {
      isActive?: boolean
      entitlements?: { dramaMode?: boolean }
    }
    social?: {
      incomingInteractions?: IncomingInteraction[]
      scheduledIncomingInteractions?: ScheduledIncomingInteraction[]
      incomingInteractionDelivery?: IncomingInteractionDeliveryState
      relationships?: RelationshipsMap
      socialMemory?: SocialMemoryMap
      sessionLogs?: SocialActionLogEntry[]
      actionHistory?: SocialActionLogEntry[]
      reality?: RealityDomainState
      intelligenceDeliveries?: IntelligenceDelivery[]
    }
    game?: {
      players?: AutonomyPlayer[]
      week?: number
      seed?: number
      dramaSocialMode?: boolean
      lohId?: string | null
      nomineeIds?: string[]
      posWinnerId?: string | null
      povSavedId?: string | null
      replacementNomineeIds?: string[]
      prevHohId?: string | null
      votes?: Record<string, string>
      pendingEviction?: { evicteeId: string } | null
      doubleEviction?: { weekActive?: boolean }
      specialVeto?: { activeType?: string | null }
      lastHohCompFinisherId?: string | null
      nominationContext?: { autoNomineeId: string | null } | null
      voxPopuli?: { status?: string } | null
    }
  }
}

type InteractionScenarioKey =
  | 'week_start_ally_check_in'
  | 'week_start_enemy_gossip'
  | 'week_start_alliance_lock'
  | 'hoh_congratulations'
  | 'safety_win_congratulations'
  | 'safety_holder_consults_loh'
  | 'loh_consults_safety_holder'
  | 'player_nominated_support'
  | 'player_nominated_tension'
  | 'competition_low_finish_support'
  | 'competition_low_finish_taunt'
  | 'social_momentum_notice'
  | 'hoh_safety_request'
  | 'allied_loh_plan_check_in'
  | 'nominee_hoh_plea'
  | 'nominee_veto_pitch'
  | 'nominee_campaign'
  | 'co_nominee_check_in'
  | 'nomination_aftershock'
  | 'nominee_understands_loh'
  | 'unavoidable_nominee_reaction'
  | 'automatic_nominee_reaction'
  | 'nominee_confronts_loh'
  | 'replacement_nominee_reacts_to_loh'
  | 'post_veto_gratitude'
  | 'post_veto_campaign'
  | 'live_vote_pitch'
  | 'survivor_gratitude'
  | 'betrayal_warning'
  | 'ignored_warning'
  | 'targeted_snark'
  | 'alliance_reassurance'
  | 'alliance_nomination_pitch'
  | 'alliance_vox_ballot_pitch'
  | 'alliance_safety_pitch'
  | 'alliance_vote_pitch'
  | 'alliance_power_nomination_huddle'
  | 'background_nominate_human'
  | 'alliance_power_safety_huddle'
  | 'generic_gossip'
  | 'generic_check_in'
  | 'relationship_friendship_check_in'
  | 'relationship_alliance_follow_up'
  | 'relationship_romance_check_in'
  | 'relationship_confidant_check_in'
  | 'relationship_frustration_follow_up'
  | 'relationship_repair_follow_up'
  | 'live_alliance_check_in'
  | typeof LIVE_SAFETY_EFFORT_OFFER
  | 'season_provocateur'

interface InteractionPlan {
  type: IncomingInteractionType
  scenarioKey: InteractionScenarioKey
  relationshipIntent?: string
  relationshipBeatId?: string
  allianceId?: string
  allianceStrategyKind?: 'NOMINATION' | 'SAFETY' | 'VOTE'
  subjectId?: string
  authoredOpening?: string
  liveTopic?: 'personal' | 'intel' | 'alliance'
  intel?: NonNullable<ReturnType<typeof selectIntelFactForActor>>
  relationshipThreadId?: string
  relationshipThreadEventId?: string
  secondarySubjectId?: string
  allianceGroupMemberIds?: string[]
  allianceGroupHuddle?: boolean
  allianceMemberTargetPreferences?: Record<string, string>
  allianceMemberFallbackPreferences?: Record<string, string>
  lohNominationPlanContext?: {
    week: number
    lohId: string
    revision: number
    strategy: 'direct' | 'backdoor'
    targetId: string
    initialNomineeIds: string[]
    eliminationPriorityIds: string[]
    preferredSurvivorId: string | null
    replacementTargetId: string | null
    replacementTargetOverrideId: string | null
    backupTargetId: string | null
    isDoubleElimination: boolean
  }
  provocateurRole?: RealityProvocateurRole
}

const CRITICAL_EVENT_SCENARIOS = new Set<InteractionScenarioKey>([
  'background_nominate_human',
  'nominee_campaign',
  'hoh_safety_request',
  'nominee_hoh_plea',
  'nominee_veto_pitch',
  'safety_holder_consults_loh',
  'loh_consults_safety_holder',
  'nominee_understands_loh',
  'unavoidable_nominee_reaction',
  'automatic_nominee_reaction',
  'nominee_confronts_loh',
  'replacement_nominee_reacts_to_loh',
  'live_vote_pitch',
  'alliance_nomination_pitch',
  'alliance_vox_ballot_pitch',
  'alliance_safety_pitch',
  'alliance_vote_pitch',
  'alliance_power_nomination_huddle',
  'alliance_power_safety_huddle',
  LIVE_SAFETY_EFFORT_OFFER,
])
const QUIET_PROVOCATEUR_REPLACEMENT_PLANS = new Set<InteractionScenarioKey>([
  'week_start_ally_check_in',
  'week_start_enemy_gossip',
  'alliance_reassurance',
  'generic_gossip',
  'generic_check_in',
  'relationship_friendship_check_in',
  'relationship_frustration_follow_up',
  'relationship_repair_follow_up',
])
const EVENT_DRIVEN_SCENARIOS = new Set<InteractionScenarioKey>([
  'nomination_aftershock',
  'nominee_veto_pitch',
  'nominee_hoh_plea',
  'safety_holder_consults_loh',
  'nominee_understands_loh',
  'unavoidable_nominee_reaction',
  'automatic_nominee_reaction',
  'nominee_confronts_loh',
  'replacement_nominee_reacts_to_loh',
  'nominee_campaign',
  'co_nominee_check_in',
  'live_vote_pitch',
  'post_veto_campaign',
  'post_veto_gratitude',
  'survivor_gratitude',
  'player_nominated_support',
  'player_nominated_tension',
  'safety_win_congratulations',
  'competition_low_finish_support',
  'competition_low_finish_taunt',
  'alliance_nomination_pitch',
  'alliance_vox_ballot_pitch',
  'alliance_safety_pitch',
  'alliance_vote_pitch',
  'alliance_power_nomination_huddle',
  'alliance_power_safety_huddle',
  'season_provocateur',
])

function isCriticalEventScenario(plan: InteractionPlan | null | undefined): boolean {
  return Boolean(plan && CRITICAL_EVENT_SCENARIOS.has(plan.scenarioKey))
}

interface RelationshipSignals {
  affinity: number
  tags: Set<string>
  memoryEntry?: SocialMemoryEntry
  gratitudeRatio: number
  resentmentRatio: number
  neglectRatio: number
  trustMomentum: number
  isStrongAlly: boolean
  isMildAlly: boolean
  isStrongEnemy: boolean
  isMildEnemy: boolean
  /** Canonical alliance state, including Reality alliances not mirrored in legacy tags. */
  isAlliance: boolean
}

function getRealityAllianceState(
  context: AutonomyContext,
  actorId: string,
  playerId: string
): { present: boolean; live: boolean } {
  const alliances = Object.values(context.reality?.alliances ?? {}).filter(
    (candidate) => candidate.memberIds.includes(actorId) && candidate.memberIds.includes(playerId)
  )
  return {
    present: alliances.length > 0,
    live: alliances.some(
      (alliance) => alliance.status === 'ACTIVE' || alliance.status === 'PROBATIONARY'
    ),
  }
}

interface ActorConstraints {
  actor: AutonomyPlayer
  playerId: string
  playerEntry?: AutonomyPlayer
  actorIsNominee: boolean
  actorIsCurrentHoh: boolean
  actorHasSafetyPower: boolean
  playerIsHoh: boolean
  playerHasSafetyPower: boolean
  playerIsNominee: boolean
  playerCanVote: boolean
  playerFinishedLastLohComp: boolean
  actorWasAutoNominee: boolean
  actorWasSaved: boolean
  actorWasReplacementNominee: boolean
  actorIsPendingEvictee: boolean
  actorSurvivedCurrentVote: boolean
}

interface InteractionTextContext {
  actorName: string
  playerName: string
  hohName: string
  posName: string
  nomineesLabel: string
  specialVeto: string
}

function getPersonalityFactor(actorId: string): number {
  return getSocialPersonality(actorId).socialEnergy
}

function getPhaseUrgency(phase: string): number {
  const tuning = socialConfig.incomingInteractionAutonomyTuning
  return tuning.phaseUrgency[phase] ?? tuning.defaultPhaseUrgency
}

function getEventPressure(phase: string): number {
  const tuning = socialConfig.incomingInteractionAutonomyTuning
  return tuning.phaseEventPressure[phase] ?? 0
}

function getPlayerById(context: AutonomyContext, playerId: string): AutonomyPlayer | undefined {
  return context.players.find((player) => player.id === playerId)
}

function getPlayerName(
  context: AutonomyContext,
  playerId: string | null | undefined,
  fallback: string
): string {
  if (!playerId) return fallback
  return getPlayerById(context, playerId)?.name ?? playerId
}

function formatNameList(names: string[]): string {
  if (names.length === 0) return 'the block'
  if (names.length === 1) return names[0]
  if (names.length === 2) return `${names[0]} and ${names[1]}`
  return `${names.slice(0, -1).join(', ')}, and ${names[names.length - 1]}`
}

function describeCanonicalLohNominationPlan(
  context: AutonomyContext,
  plan: InteractionPlan,
  recipientId: string
): string | null {
  const nominationPlan = plan.lohNominationPlanContext
  if (!nominationPlan) return null
  if (plan.scenarioKey === 'background_nominate_human') {
    return (
      getLohOpeningWarningFollowUp(
        context.gameState,
        nominationPlan.lohId,
        recipientId,
        context.phase
      ) ??
      (nominationPlan.eliminationPriorityIds.includes(recipientId)
        ? 'I am considering putting you on the opening block. That would put you at real risk. Tell me what would make keeping you the better move.'
        : LOH_OPENING_WARNING)
    )
  }
  const copy = formatLohNominationPlanCopy(
    nominationPlan,
    (playerId) => getPlayerName(context, playerId, playerId),
    { listenerId: recipientId }
  )
  return plan.scenarioKey === 'alliance_power_nomination_huddle'
    ? `${copy} I want the alliance's read before I lock nominations.`
    : copy
}

function getCurrentLohNominationPlanContext(
  game: GameState,
  lohId: string
): NonNullable<InteractionPlan['lohNominationPlanContext']> | null {
  const nominationPlan = game.lohNominationPlan
  if (
    !nominationPlan ||
    nominationPlan.week !== game.week ||
    nominationPlan.lohId !== lohId ||
    nominationPlan.status !== 'planned' ||
    (nominationPlan.isDoubleElimination === true) !== (game.doubleEviction?.weekActive === true)
  ) {
    return null
  }

  return {
    week: nominationPlan.week,
    lohId: nominationPlan.lohId,
    revision: nominationPlan.revision ?? 1,
    strategy: nominationPlan.strategy,
    targetId: nominationPlan.targetId,
    initialNomineeIds: [...nominationPlan.initialNomineeIds],
    eliminationPriorityIds: [
      ...(nominationPlan.eliminationPriorityIds ?? [nominationPlan.targetId]),
    ],
    preferredSurvivorId: nominationPlan.preferredSurvivorId ?? null,
    replacementTargetId: nominationPlan.replacementTargetId ?? null,
    replacementTargetOverrideId: nominationPlan.replacementTargetOverrideId ?? null,
    backupTargetId: nominationPlan.backupTargetId,
    isDoubleElimination: nominationPlan.isDoubleElimination === true,
  }
}

function shouldInitiateLohSafetyConsult(
  actorId: string,
  playerId: string,
  context: AutonomyContext
): boolean {
  const random =
    context.random ??
    createDeterministicSocialRandom([
      context.seed ?? 0,
      context.week,
      actorId,
      playerId,
      'loh-safety-consult',
    ])
  return random() < 0.75
}

function getLohSafetyPreference(
  actorId: string,
  context: AutonomyContext
): {
  preferredSafetyAdvice: 'hold' | 'save'
  preferredSafetyTargetId?: string
  preferredSafetyTargetName?: string
  preferredReplacementId?: string
  preferredReplacementName?: string
} {
  const game = context.gameState
  if (game) {
    const nominees = game.players.filter(
      (player) =>
        game.nomineeIds.includes(player.id) &&
        player.status !== 'evicted' &&
        player.status !== 'jury'
    )
    const replacements = getEligibleReplacementNominees(game, game.lohId)
    const currentTargetId =
      game.lohSocialPlan?.week === game.week && game.lohSocialPlan.lohId === game.lohId
        ? game.lohSocialPlan.currentTargetId
        : undefined
    const currentTarget =
      nominees.find((nominee) => nominee.id === currentTargetId) ??
      [...nominees].sort(
        (left, right) =>
          getNominationTargetScore(game, actorId, right) -
            getNominationTargetScore(game, actorId, left) || left.id.localeCompare(right.id)
      )[0]
    const plannedBackupId =
      game.lohSocialPlan?.week === game.week && game.lohSocialPlan.lohId === game.lohId
        ? game.lohSocialPlan.backupTargetId
        : undefined
    const replacement =
      replacements.find((candidate) => candidate.id === plannedBackupId) ??
      [...replacements].sort(
        (left, right) =>
          getNominationTargetScore(game, actorId, right) -
            getNominationTargetScore(game, actorId, left) || left.id.localeCompare(right.id)
      )[0]
    const saveTarget =
      [...nominees].sort(
        (left, right) =>
          getSafetyRelationshipScore(game, actorId, right) -
            getSafetyRelationshipScore(game, actorId, left) || left.id.localeCompare(right.id)
      )[0] ?? currentTarget
    const wantsReplacement =
      Boolean(currentTarget && replacement) &&
      getNominationTargetScore(game, actorId, replacement!) >=
        getNominationTargetScore(game, actorId, currentTarget!) + 12
    if (!wantsReplacement) return { preferredSafetyAdvice: 'hold' }
    return {
      preferredSafetyAdvice: 'save',
      preferredSafetyTargetId: saveTarget?.id,
      preferredSafetyTargetName: saveTarget?.name ?? saveTarget?.id,
      preferredReplacementId: replacement?.id,
      preferredReplacementName: replacement?.name ?? replacement?.id,
    }
  }

  const nominees = (context.nomineeIds ?? [])
    .map((id) => getPlayerById(context, id))
    .filter((player): player is AutonomyPlayer => Boolean(player))
  const nonNominees = context.players.filter(
    (player) =>
      player.id !== actorId &&
      !player.isUser &&
      player.status !== 'evicted' &&
      player.status !== 'jury' &&
      !(context.nomineeIds ?? []).includes(player.id)
  )
  const affinity = (playerId: string) => context.relationships[actorId]?.[playerId]?.affinity ?? 0
  const currentTarget = [...nominees].sort(
    (left, right) => affinity(left.id) - affinity(right.id)
  )[0]
  const replacement = [...nonNominees].sort(
    (left, right) => affinity(left.id) - affinity(right.id)
  )[0]
  const wantsReplacement =
    Boolean(currentTarget && replacement) &&
    affinity(replacement!.id) <= affinity(currentTarget!.id) - 12
  if (!wantsReplacement) return { preferredSafetyAdvice: 'hold' }
  const saveTarget =
    [...nominees]
      .filter((nominee) => nominee.id !== currentTarget?.id)
      .sort((left, right) => affinity(right.id) - affinity(left.id))[0] ?? nominees[0]
  return {
    preferredSafetyAdvice: 'save',
    preferredSafetyTargetId: saveTarget?.id,
    preferredSafetyTargetName: saveTarget?.name ?? saveTarget?.id,
    preferredReplacementId: replacement?.id,
    preferredReplacementName: replacement?.name ?? replacement?.id,
  }
}

function buildRelationshipSignals(
  actorId: string,
  playerId: string,
  context: AutonomyContext
): RelationshipSignals {
  const actorRels = context.relationships[actorId] ?? {}
  const relEntry = actorRels[playerId]
  const baseAffinity = relEntry ? normalizeAffinity(relEntry.affinity) : 0
  const memoryEntry = context.socialMemory?.[actorId]?.[playerId]
  const memoryBias = computeSocialMemoryAffinityBias(memoryEntry)
  const affinity = Math.max(-1, Math.min(1, baseAffinity + memoryBias))
  const thresholds = socialConfig.incomingInteractionAutonomyTuning.scenarioThresholds
  const memoryCaps = socialConfig.socialMemoryConfig.caps

  const gratitudeRatio =
    memoryCaps.gratitude > 0 ? (memoryEntry?.gratitude ?? 0) / memoryCaps.gratitude : 0
  const resentmentRatio =
    memoryCaps.resentment > 0 ? (memoryEntry?.resentment ?? 0) / memoryCaps.resentment : 0
  const neglectRatio = memoryCaps.neglect > 0 ? (memoryEntry?.neglect ?? 0) / memoryCaps.neglect : 0
  const trustMomentum = computeTrustMomentumNormalized(memoryEntry)

  const realityAlliance = getRealityAllianceState(context, actorId, playerId)

  return {
    affinity,
    tags: new Set(relEntry?.tags ?? []),
    memoryEntry,
    gratitudeRatio,
    resentmentRatio,
    neglectRatio,
    trustMomentum,
    isStrongAlly: affinity >= thresholds.strongAlly,
    isMildAlly: affinity >= thresholds.mildAlly,
    isStrongEnemy: affinity <= thresholds.strongEnemy,
    isMildEnemy: affinity <= thresholds.mildEnemy,
    isAlliance: realityAlliance.present
      ? realityAlliance.live
      : relEntry?.tags.includes('alliance') === true,
  }
}

function buildActorConstraints(
  actorId: string,
  playerId: string,
  context: AutonomyContext
): ActorConstraints | null {
  const actor = getPlayerById(context, actorId)
  if (!actor) return null
  const playerEntry = getPlayerById(context, playerId)
  const nomineeIds = context.nomineeIds ?? []
  const safetyIsLive =
    context.phase === 'pos_results' ||
    context.phase === 'pos_ceremony' ||
    context.phase === 'pos_ceremony_results'
  const automaticId = getPendingAutomaticNomineeId(context.gameState)
  const actorIsNominee =
    automaticId === actor.id ||
    (context.nomineeIds ? nomineeIds.includes(actor.id) : actor.status.includes('nominated'))
  const sharesRole = (winnerId: string | null, id: string) =>
    winnerId === id || getCupidPartnerId(context.gameState ?? {}, winnerId) === id
  const actorIsCurrentHoh =
    !context.voxPopuliActive &&
    (context.lohId !== undefined
      ? sharesRole(context.lohId, actor.id)
      : actor.status.includes('loh'))
  const actorHasSafetyPower =
    safetyIsLive &&
    (context.posWinnerId !== undefined
      ? sharesRole(context.posWinnerId, actor.id)
      : actor.status.includes('pos'))
  const playerIsHoh =
    !context.voxPopuliActive &&
    (context.lohId !== undefined
      ? sharesRole(context.lohId, playerId)
      : playerEntry?.status.includes('loh') === true)
  const playerHasSafetyPower =
    safetyIsLive &&
    (context.posWinnerId !== undefined
      ? sharesRole(context.posWinnerId, playerId)
      : playerEntry?.status.includes('pos') === true)
  const playerIsNominee = context.nomineeIds
    ? nomineeIds.includes(playerId)
    : playerEntry?.status.includes('nominated') === true
  const playerCanVote = !context.voxPopuliActive && !playerIsNominee && !playerIsHoh
  const playerFinishedLastLohComp = context.lastHohCompFinisherId === playerId
  const actorWasAutoNominee = (automaticId ?? context.autoNomineeId) === actor.id
  const actorWasSaved = context.povSavedId === actor.id
  const actorWasReplacementNominee = (context.replacementNomineeIds ?? []).includes(actor.id)
  const actorIsPendingEvictee = context.pendingEvictionId === actor.id
  const actorSurvivedCurrentVote =
    context.phase === 'eviction_results' && actorIsNominee && !actorIsPendingEvictee

  return {
    actor,
    playerId,
    playerEntry,
    actorIsNominee,
    actorIsCurrentHoh,
    actorHasSafetyPower,
    playerIsHoh,
    playerHasSafetyPower,
    playerIsNominee,
    playerCanVote,
    playerFinishedLastLohComp,
    actorWasAutoNominee,
    actorWasSaved,
    actorWasReplacementNominee,
    actorIsPendingEvictee,
    actorSurvivedCurrentVote,
  }
}

function canSendInteractionType(
  type: IncomingInteractionType,
  constraints: ActorConstraints,
  signals: RelationshipSignals
): boolean {
  switch (type) {
    case 'nomination_plea':
      return !constraints.actorIsNominee && constraints.playerIsHoh
    case 'deal_offer':
      // The current LOH may initiate one specific strategic consultation when
      // the human holds Safety; ordinary HOH deal offers remain blocked.
      return !constraints.actorIsCurrentHoh || constraints.playerHasSafetyPower
    case 'alliance_proposal':
      return !signals.isAlliance && signals.affinity > 0
    case 'snide_remark':
      return (
        (!signals.isAlliance || signals.tags.has('betrayal')) &&
        !constraints.actorSurvivedCurrentVote
      )
    case 'warning':
      return (
        (signals.tags.has('betrayal') ||
          (!signals.isAlliance && !constraints.actorSurvivedCurrentVote)) &&
        !(constraints.actorIsCurrentHoh && constraints.playerHasSafetyPower)
      )
    case 'compliment':
      // Survival gratitude must never erase an unresolved betrayal signal.
      return !signals.tags.has('betrayal')
    default:
      return true
  }
}

function activeAllianceMembers(alliance: RealityAlliance, context: AutonomyContext): string[] {
  const activeIds = new Set(
    context.players
      .filter((player) => player.status !== 'evicted' && player.status !== 'jury')
      .map((player) => player.id)
  )
  return alliance.memberIds.filter((id) => activeIds.has(id))
}

function sharedLiveAlliance(
  actorId: string,
  playerId: string,
  context: AutonomyContext
): RealityAlliance | null {
  if (!context.reality) return null
  return (
    Object.values(context.reality.alliances)
      .filter(
        (alliance) =>
          isCurrentAlliance(alliance) &&
          allianceKind(alliance) === 'GROUP' &&
          alliance.memberIds.includes(actorId) &&
          alliance.memberIds.includes(playerId)
      )
      .sort(
        (left, right) =>
          Number(right.status === 'ACTIVE') - Number(left.status === 'ACTIVE') ||
          right.memberIds.length - left.memberIds.length ||
          (right.memberCommitment[actorId] ?? 0) - (left.memberCommitment[actorId] ?? 0) ||
          (right.memberCommitment[playerId] ?? 0) - (left.memberCommitment[playerId] ?? 0) ||
          right.cohesion - left.cohesion ||
          left.id.localeCompare(right.id)
      )[0] ?? null
  )
}

function isAllianceProtectedGameUnit(
  game: GameState,
  alliance: RealityAlliance,
  playerId: string
): boolean {
  if (alliance.memberIds.includes(playerId)) return true
  const cupidPartnerId = getCupidPartnerId(game, playerId)
  return cupidPartnerId !== null && alliance.memberIds.includes(cupidPartnerId)
}

function allianceSpokespersonId(
  alliance: RealityAlliance,
  playerId: string,
  context: AutonomyContext
): string | null {
  return (
    activeAllianceMembers(alliance, context)
      .filter((id) => id !== playerId)
      .sort(
        (left, right) =>
          Number(alliance.leaderIds.includes(right)) - Number(alliance.leaderIds.includes(left)) ||
          (alliance.memberPerceivedStatus[right] === 'CORE'
            ? 2
            : alliance.memberPerceivedStatus[right] === 'REGULAR'
              ? 1
              : 0) -
            (alliance.memberPerceivedStatus[left] === 'CORE'
              ? 2
              : alliance.memberPerceivedStatus[left] === 'REGULAR'
                ? 1
                : 0) ||
          (alliance.memberCommitment[right] ?? 0) - (alliance.memberCommitment[left] ?? 0) ||
          left.localeCompare(right)
      )[0] ?? null
  )
}

function bestStrategicTarget(
  game: GameState,
  actorId: string,
  candidates: readonly Player[]
): string | undefined {
  return candidates
    .filter((candidate) => candidate.id !== actorId)
    .map((candidate) => ({
      id: candidate.id,
      score: getNominationTargetScore(game, actorId, candidate),
    }))
    .sort((left, right) => right.score - left.score || left.id.localeCompare(right.id))[0]?.id
}

function strategicPreferencesByMember(
  game: GameState,
  voterIds: readonly string[],
  candidates: readonly Player[]
): Record<string, string> {
  return Object.fromEntries(
    voterIds.flatMap((voterId) => {
      const preferred = candidates
        .filter((candidate) => candidate.id !== voterId)
        .map((candidate) => ({
          id: candidate.id,
          score: getNominationTargetScore(game, voterId, candidate),
        }))
        .sort((left, right) => right.score - left.score || left.id.localeCompare(right.id))[0]
      return preferred ? [[voterId, preferred.id] as const] : []
    })
  )
}

function resolveAllianceInteractionPlan(
  actorId: string,
  playerId: string,
  context: AutonomyContext
): InteractionPlan | null {
  if (!context.dramaMode || !context.gameState || !context.reality) {
    return null
  }
  const alliance = sharedLiveAlliance(actorId, playerId, context)
  if (!alliance) return null

  const game = context.gameState
  const liveProgression = usesLiveSocialProgression(game)
  const groupScope = liveProgression
    ? getLiveAllianceScope({ game, social: { reality: context.reality } }, alliance.id, actorId)
    : undefined
  if (liveProgression && !groupScope) return null
  const actor = game.players.find((candidate) => candidate.id === actorId)
  const player = game.players.find((candidate) => candidate.id === playerId)
  if (!actor || !player) return null

  const actorIsLoh =
    game.lohId === actorId ||
    (game.lohId === undefined && actor.status.includes('loh')) ||
    getCupidPartnerId(game, game.lohId) === actorId
  const playerIsLoh =
    game.lohId === playerId ||
    (game.lohId === undefined && player.status.includes('loh')) ||
    getCupidPartnerId(game, game.lohId) === playerId
  const actorIsNominee = game.nomineeIds.includes(actorId)
  const playerIsNominee = game.nomineeIds.includes(playerId)
  const actorCanVote = !context.voxPopuliActive && !actorIsNominee && !actorIsLoh
  const playerCanVote = !context.voxPopuliActive && !playerIsNominee && !playerIsLoh
  const actorHasSafety =
    game.posWinnerId === actorId || getCupidPartnerId(game, game.posWinnerId) === actorId
  const playerHasSafety =
    game.posWinnerId === playerId || getCupidPartnerId(game, game.posWinnerId) === playerId
  const activeMembers = activeAllianceMembers(alliance, context)
  // Never infer the human player's strategic preference from AI scoring.
  // The human contributes through the actual response to the incoming huddle.
  const activeStrategists = activeMembers.filter((id) => id !== playerId)
  const spokespersonId = allianceSpokespersonId(alliance, playerId, context)
  const phase = context.phase
  if (groupScope && alliance.status === 'FRACTURED') {
    return actorId === spokespersonId && ['social_1', 'social_2'].includes(phase)
      ? {
          type: 'check_in',
          scenarioKey: 'live_alliance_check_in',
          allianceId: alliance.id,
          liveTopic: 'alliance',
          authoredOpening:
            'Things have been strained in here. Before we go looking for votes, I want to hear where we stand with each other.',
        }
      : null
  }

  if (
    !context.voxPopuliActive &&
    actorIsLoh &&
    ['loh_results', 'social_1', 'nominations'].includes(phase)
  ) {
    const candidates = getEligibleNominationTargets(game, actorId).filter(
      (candidate) => !isAllianceProtectedGameUnit(game, alliance, candidate.id)
    )
    const allianceMemberTargetPreferences = strategicPreferencesByMember(
      game,
      activeStrategists,
      candidates
    )
    const nominationPlan = getCurrentLohNominationPlanContext(game, actorId)
    if (
      nominationPlan?.initialNomineeIds.includes(playerId) &&
      (nominationPlan.eliminationPriorityIds.includes(playerId) ||
        !getActiveFacadeAgreement(
          context.reality,
          actorId,
          playerId,
          context.week,
          'INITIAL_NOMINATION'
        ))
    ) {
      return {
        type: 'warning',
        scenarioKey: 'background_nominate_human',
        lohNominationPlanContext: nominationPlan,
      }
    }
    const personalPlan = readNpcPlan(game, actorId)
    if (
      nominationPlan?.strategy === 'backdoor' &&
      personalPlan &&
      activeMembers.some(
        (id) =>
          id !== actorId &&
          (id === nominationPlan.targetId ||
            (!personalPlan.coreIds.includes(id) &&
              (context.reality?.relationships[actorId]?.[id]?.trust ?? 0) < 35))
      )
    )
      return null
    const canonicalTargetId = nominationPlan?.targetId
    if (canonicalTargetId) allianceMemberTargetPreferences[actorId] = canonicalTargetId
    const subjectId =
      canonicalTargetId ??
      allianceMemberTargetPreferences[actorId] ??
      bestStrategicTarget(game, actorId, candidates)
    if (!subjectId) return null
    return {
      type: 'deal_offer',
      scenarioKey: 'alliance_power_nomination_huddle',
      allianceId: alliance.id,
      allianceStrategyKind: 'NOMINATION',
      subjectId,
      allianceGroupMemberIds: activeMembers,
      allianceGroupHuddle: true,
      allianceMemberTargetPreferences,
      ...(nominationPlan ? { lohNominationPlanContext: nominationPlan } : {}),
    }
  }

  if (!context.voxPopuliActive && actorHasSafety && phase === 'pos_results') {
    const nominees = game.players.filter((candidate) => game.nomineeIds.includes(candidate.id))
    if (nominees.length === 0) return null
    const allianceMemberTargetPreferences = Object.fromEntries(
      activeStrategists.flatMap((memberId) => {
        const preferred = [...nominees].sort(
          (left, right) =>
            getSafetyRelationshipScore(game, memberId, right) -
              getSafetyRelationshipScore(game, memberId, left) || left.id.localeCompare(right.id)
        )[0]
        return preferred ? [[memberId, preferred.id] as const] : []
      })
    )
    const selfSave = game.posWinnerId === actorId && nominees.some(({ id }) => id === actorId)
    const subjectId = selfSave
      ? actorId
      : (allianceMemberTargetPreferences[actorId] ?? bestStrategicTarget(game, actorId, nominees))
    if (selfSave) allianceMemberTargetPreferences[actorId] = actorId
    const replacements = getEligibleReplacementNominees(game, game.lohId).filter(
      (candidate) => !isAllianceProtectedGameUnit(game, alliance, candidate.id)
    )
    const allianceMemberFallbackPreferences = strategicPreferencesByMember(
      game,
      activeStrategists,
      replacements
    )
    const plannedBackupId =
      game.lohSocialPlan?.week === game.week && game.lohSocialPlan.lohId === game.lohId
        ? game.lohSocialPlan.backupTargetId
        : undefined
    const lohBackup = replacements.find((candidate) => candidate.id === plannedBackupId)
    if (lohBackup && !isAllianceProtectedGameUnit(game, alliance, lohBackup.id)) {
      allianceMemberFallbackPreferences[game.lohId ?? ''] = lohBackup.id
    }
    const secondarySubjectId =
      allianceMemberFallbackPreferences[actorId] ?? bestStrategicTarget(game, actorId, replacements)
    if (!subjectId) return null
    return {
      type: 'deal_offer',
      scenarioKey: 'alliance_power_safety_huddle',
      allianceId: alliance.id,
      allianceStrategyKind: 'SAFETY',
      subjectId,
      secondarySubjectId,
      allianceGroupMemberIds: activeMembers,
      allianceGroupHuddle: true,
      allianceMemberTargetPreferences,
      allianceMemberFallbackPreferences,
    }
  }

  if (actorId !== spokespersonId) return null

  if (
    !context.voxPopuliActive &&
    playerIsLoh &&
    ['loh_results', 'social_1', 'nominations'].includes(phase)
  ) {
    const candidates = getEligibleNominationTargets(game, playerId).filter(
      (candidate) => !isAllianceProtectedGameUnit(game, alliance, candidate.id)
    )
    const subjectId = bestStrategicTarget(game, actorId, candidates)
    if (!subjectId) return null
    return {
      type: 'deal_offer',
      scenarioKey: 'alliance_nomination_pitch',
      allianceId: alliance.id,
      allianceStrategyKind: 'NOMINATION',
      subjectId,
    }
  }

  if (!context.voxPopuliActive && playerHasSafety && phase === 'pos_results') {
    const subjectId = bestStrategicTarget(
      game,
      actorId,
      getEligibleReplacementNominees(game, game.lohId).filter(
        (candidate) => !isAllianceProtectedGameUnit(game, alliance, candidate.id)
      )
    )
    if (!subjectId) return null
    return {
      type: 'deal_offer',
      scenarioKey: 'alliance_safety_pitch',
      allianceId: alliance.id,
      allianceStrategyKind: 'SAFETY',
      subjectId,
    }
  }

  if (
    !context.voxPopuliActive &&
    phase === 'social_2' &&
    game.nomineeIds.length > 1 &&
    actorCanVote &&
    playerCanVote
  ) {
    const eligibleNomineeIds = getAiEvictionVoteTargets(game, actorId)
    if (eligibleNomineeIds.length === 0) return null
    const subjectId = chooseAiEvictionVote(game, actorId, eligibleNomineeIds, game.seed ?? 0)
    if (!subjectId || isAllianceProtectedGameUnit(game, alliance, subjectId)) return null
    return {
      type: 'deal_offer',
      scenarioKey: 'alliance_vote_pitch',
      allianceId: alliance.id,
      allianceStrategyKind: 'VOTE',
      subjectId,
    }
  }

  if (
    groupScope &&
    liveSocialStage(context.week) !== 'introductions' &&
    ['social_1', 'social_2'].includes(phase)
  ) {
    const intel = readSharedAllianceIntel(
      context.reality,
      groupScope.memberIds,
      context.week,
      context.players
    )
    const atRisk = activeMembers.find((id) => game.nomineeIds.includes(id))
    const atRiskName = atRisk ? getPlayerName(context, atRisk, 'one of us') : null
    const opening = intel
      ? `Can we compare notes in here? ${intel} I’d like to know how much weight you’re giving that.`
      : atRiskName
        ? `${atRisk === playerId ? 'You’re' : atRiskName + ' is'} on the block. What can we each do before the next decision?`
        : context.voxPopuliActive
          ? 'Who’s getting better at bringing people together? I’d like us to compare reads before the next secret ballot.'
          : phase === 'social_1'
            ? 'I want to know where we’re exposed before we start promising people anything. Who do you think is talking to both sides?'
            : 'Before we split up again, who checked in with you today? I want to know who might still be on the fence.'
    return {
      type: intel ? 'gossip' : 'check_in',
      scenarioKey: 'live_alliance_check_in',
      allianceId: alliance.id,
      liveTopic: 'alliance',
      authoredOpening: opening,
    }
  }

  return null
}

function fallbackInteractionPlan(
  phase: string,
  constraints: ActorConstraints,
  signals: RelationshipSignals
): InteractionPlan | null {
  const thresholds = socialConfig.incomingInteractionAutonomyTuning.scenarioThresholds
  if (constraints.actorIsPendingEvictee) return null
  if (
    signals.tags.has('betrayal') ||
    (signals.resentmentRatio >= thresholds.resentmentHigh && signals.affinity < 0)
  ) {
    return {
      type: signals.isStrongEnemy ? 'snide_remark' : 'warning',
      scenarioKey: 'betrayal_warning',
    }
  }
  if (constraints.actorSurvivedCurrentVote) {
    return { type: 'compliment', scenarioKey: 'survivor_gratitude' }
  }
  if (signals.neglectRatio >= thresholds.neglectHigh && !signals.isAlliance) {
    return { type: 'warning', scenarioKey: 'ignored_warning' }
  }
  if (signals.tags.has('target')) {
    return {
      type: signals.isStrongEnemy ? 'snide_remark' : 'gossip',
      scenarioKey: 'targeted_snark',
    }
  }
  if (signals.isAlliance) {
    return {
      type: signals.isStrongAlly ? 'compliment' : 'check_in',
      scenarioKey: 'alliance_reassurance',
    }
  }
  if (
    (phase === 'week_start' || phase === 'social_1' || phase === 'social_2') &&
    signals.isMildAlly
  ) {
    return { type: 'check_in', scenarioKey: 'week_start_ally_check_in' }
  }
  if (signals.isStrongEnemy || signals.isMildEnemy) {
    return { type: 'gossip', scenarioKey: 'generic_gossip' }
  }
  return null
}

function hasUnavoidableNominationReceipt(
  actorId: string,
  lohId: string,
  context: AutonomyContext,
  stage: 'INITIAL' | 'REPLACEMENT'
): boolean {
  return Object.values(context.gameState?.nominationDecisionReasons ?? {}).some(
    (reason) =>
      reason.week === context.week &&
      reason.lohId === lohId &&
      reason.nomineeId === actorId &&
      reason.stage === stage &&
      reason.primaryReason === 'FORCED_BY_RULES'
  )
}

function progressiveIntelPlan(
  actorId: string,
  playerId: string,
  context: AutonomyContext,
  signals: RelationshipSignals,
  pending: readonly IncomingInteraction[]
): InteractionPlan | null {
  if (
    !context.reality ||
    context.week < 3 ||
    !['social_1', 'social_2'].includes(context.phase) ||
    (!signals.isAlliance && !signals.isMildAlly) ||
    hasRelationshipBoundary(context.reality, playerId, actorId, 'MINIMIZE_CONTACT')
  )
    return null
  const intel = selectIntelFactForActor(
    context.reality,
    actorId,
    playerId,
    context.week,
    context.players
  )
  if (
    !intel ||
    intel.belief.confidence < 0.48 ||
    pending.some((entry) => entry.payload?.intelFactId === intel.fact.id)
  )
    return null
  return { type: 'gossip', scenarioKey: 'generic_gossip', liveTopic: 'intel', intel }
}

function resolveIncomingInteractionPlan(
  actorId: string,
  playerId: string,
  context: AutonomyContext,
  pending: readonly IncomingInteraction[] = []
): InteractionPlan | null {
  const constraints = buildActorConstraints(actorId, playerId, context)
  if (!constraints || constraints.actorIsPendingEvictee) return null
  const reality = context.reality
  if (
    context.phase === 'nomination_results' &&
    constraints.actorIsNominee &&
    reality &&
    [playerId, getCupidPartnerId(context.gameState ?? {}, playerId)].some(
      (lohId) =>
        lohId &&
        getActiveFacadeAgreement(reality, lohId, actorId, context.week, 'INITIAL_NOMINATION')
    )
  ) {
    // A volunteer already knows why they are on the block.
    return null
  }

  const signals = buildRelationshipSignals(actorId, playerId, context)
  const progressive = usesLiveSocialProgression(context.gameState)
  const stage = liveSocialStage(context.week)
  const establishedAllyAsLoh =
    constraints.playerIsHoh &&
    !constraints.actorIsNominee &&
    ['loh_results', 'social_1', 'nominations'].includes(context.phase) &&
    (signals.isAlliance || signals.tags.has('alliance'))
  let plan = resolveAllianceInteractionPlan(actorId, playerId, context)
  if (
    plan?.liveTopic === 'alliance' &&
    pending.some(
      (entry) =>
        entry.createdWeek === context.week &&
        entry.payload?.allianceId === plan?.allianceId &&
        entry.payload?.liveAllianceThread === true
    )
  )
    plan = null
  if (!plan && establishedAllyAsLoh)
    plan = { type: 'check_in', scenarioKey: 'allied_loh_plan_check_in' }

  if (!plan) {
    if (
      context.phase === 'pos_results' &&
      constraints.actorIsCurrentHoh &&
      constraints.playerHasSafetyPower
    ) {
      if (!shouldInitiateLohSafetyConsult(actorId, playerId, context)) return null
      plan = { type: 'deal_offer', scenarioKey: 'loh_consults_safety_holder' }
    } else if (
      context.phase === 'pos_results' &&
      constraints.actorHasSafetyPower &&
      constraints.playerIsHoh &&
      !constraints.actorIsNominee
    ) {
      plan = { type: 'deal_offer', scenarioKey: 'safety_holder_consults_loh' }
    } else if (
      context.phase === 'pos_results' &&
      constraints.playerHasSafetyPower &&
      !constraints.actorIsNominee &&
      (signals.isMildAlly || signals.isAlliance)
    ) {
      plan = { type: 'compliment', scenarioKey: 'safety_win_congratulations' }
    } else if (context.phase === 'nomination_results' && constraints.actorWasAutoNominee) {
      // Automatic last-place nominations are rules-driven, not an LOH choice.
      // Resolve this before every ordinary nomination reaction so the sender
      // can never accuse the human (LOH or otherwise) of choosing them.
      plan = { type: 'check_in', scenarioKey: 'automatic_nominee_reaction' }
    } else if (
      context.phase === 'nomination_results' &&
      context.gameState &&
      reality &&
      !constraints.actorIsCurrentHoh &&
      canEaseOffInSafety(context.gameState, reality, actorId, playerId)
    ) {
      plan = {
        type: 'deal_offer',
        scenarioKey: LIVE_SAFETY_EFFORT_OFFER,
        subjectId: playerId,
      }
    } else if (context.phase === 'nomination_results' && constraints.playerIsNominee) {
      if (signals.isMildAlly || signals.isAlliance) {
        plan = { type: 'check_in', scenarioKey: 'player_nominated_support' }
      } else if (
        signals.isMildEnemy ||
        signals.tags.has('target') ||
        signals.tags.has('betrayal')
      ) {
        plan = {
          type: signals.isStrongEnemy ? 'snide_remark' : 'warning',
          scenarioKey: 'player_nominated_tension',
        }
      }
    } else if (
      (context.phase === 'loh_results' || context.phase === 'social_1') &&
      constraints.playerFinishedLastLohComp
    ) {
      if (signals.isMildAlly || signals.isAlliance) {
        plan = { type: 'check_in', scenarioKey: 'competition_low_finish_support' }
      } else if (signals.isMildEnemy) {
        plan = { type: 'snide_remark', scenarioKey: 'competition_low_finish_taunt' }
      }
    } else if (
      context.phase === 'social_2' &&
      !constraints.actorIsNominee &&
      (context.playerSocialActionCount ?? 0) >= 3 &&
      (signals.isMildAlly || signals.isMildEnemy)
    ) {
      plan = {
        type: signals.isMildAlly ? 'compliment' : 'warning',
        scenarioKey: 'social_momentum_notice',
      }
    } else if (context.phase === 'eviction_results' && constraints.actorSurvivedCurrentVote) {
      if (signals.tags.has('betrayal')) {
        plan = { type: 'warning', scenarioKey: 'betrayal_warning' }
      } else {
        plan = { type: 'compliment', scenarioKey: 'survivor_gratitude' }
      }
    } else if (
      context.phase === 'pos_ceremony_results' &&
      constraints.actorWasSaved &&
      (constraints.playerIsHoh || constraints.playerHasSafetyPower)
    ) {
      plan = { type: 'compliment', scenarioKey: 'post_veto_gratitude' }
    } else if (
      constraints.actorIsNominee &&
      (context.phase === 'pos_results' || context.phase === 'pos_ceremony_results') &&
      constraints.playerHasSafetyPower
    ) {
      plan = {
        type: signals.isMildEnemy ? 'check_in' : 'deal_offer',
        scenarioKey: 'nominee_veto_pitch',
      }
    } else if (
      !constraints.actorIsNominee &&
      context.phase === 'nominations' &&
      constraints.playerIsHoh &&
      signals.isMildEnemy
    ) {
      plan = { type: 'nomination_plea', scenarioKey: 'nominee_hoh_plea' }
    } else if (
      constraints.actorIsNominee &&
      constraints.playerIsNominee &&
      (context.phase === 'social_2' || context.phase === 'live_vote') &&
      (signals.isMildAlly || signals.isAlliance)
    ) {
      // Two nominees cannot vote to save one another. Keep the conversation
      // strategic, but never route it through a vote pitch or generic alliance
      // reassurance that implies one can directly protect the other.
      plan = { type: 'check_in', scenarioKey: 'co_nominee_check_in' }
    } else if (
      constraints.actorIsNominee &&
      constraints.playerCanVote &&
      (context.phase === 'social_2' || context.phase === 'live_vote')
    ) {
      plan = {
        type: context.phase === 'live_vote' ? 'deal_offer' : 'check_in',
        scenarioKey: context.phase === 'live_vote' ? 'live_vote_pitch' : 'nominee_campaign',
      }
    } else if (
      (context.phase === 'social_1' ||
        context.phase === 'nominations' ||
        context.phase === 'loh_results') &&
      constraints.playerIsHoh &&
      !constraints.actorIsNominee &&
      !constraints.actorIsCurrentHoh
    ) {
      if (signals.isAlliance || signals.tags.has('alliance')) {
        plan = { type: 'check_in', scenarioKey: 'allied_loh_plan_check_in' }
      } else if (signals.isStrongAlly) {
        plan = {
          type: 'compliment',
          scenarioKey: 'hoh_safety_request',
        }
      } else {
        plan = { type: 'deal_offer', scenarioKey: 'hoh_safety_request' }
      }
    } else if (context.phase === 'nomination_results' && constraints.actorIsNominee) {
      if (context.dramaMode && constraints.playerIsHoh) {
        plan = hasUnavoidableNominationReceipt(actorId, playerId, context, 'INITIAL')
          ? { type: 'check_in', scenarioKey: 'unavoidable_nominee_reaction' }
          : signals.isMildEnemy || signals.tags.has('betrayal')
            ? { type: 'warning', scenarioKey: 'nominee_confronts_loh' }
            : { type: 'check_in', scenarioKey: 'nominee_understands_loh' }
      } else {
        plan = { type: 'check_in', scenarioKey: 'nomination_aftershock' }
      }
    } else if (
      !context.voxPopuliActive &&
      context.phase === 'pos_ceremony_results' &&
      constraints.actorWasReplacementNominee
    ) {
      if (context.dramaMode && constraints.playerIsHoh) {
        plan = hasUnavoidableNominationReceipt(actorId, playerId, context, 'REPLACEMENT')
          ? { type: 'check_in', scenarioKey: 'unavoidable_nominee_reaction' }
          : {
              type: signals.isMildEnemy ? 'warning' : 'check_in',
              scenarioKey: 'replacement_nominee_reacts_to_loh',
            }
      } else {
        plan = { type: 'check_in', scenarioKey: 'post_veto_campaign' }
      }
    } else if (context.phase === 'loh_results' && constraints.playerIsHoh) {
      if (signals.isStrongAlly || signals.isAlliance) {
        plan = { type: 'compliment', scenarioKey: 'hoh_congratulations' }
      } else if (
        signals.tags.has('betrayal') ||
        signals.isStrongEnemy ||
        signals.tags.has('target')
      ) {
        plan = {
          type: signals.isStrongEnemy ? 'warning' : 'gossip',
          scenarioKey: 'betrayal_warning',
        }
      }
    } else if (
      (context.phase === 'week_start' || context.phase === 'social_1') &&
      !signals.isAlliance &&
      signals.isStrongAlly &&
      !progressive
    ) {
      plan = { type: 'alliance_proposal', scenarioKey: 'week_start_alliance_lock' }
    }
  }

  if (!plan && progressive) {
    plan =
      progressiveIntelPlan(actorId, playerId, context, signals, pending) ??
      planLivePersonalConversation(actorId, playerId, context, pending, signals.isAlliance)
  }
  if (
    !plan &&
    !progressive &&
    context.reality &&
    ['week_start', 'social_1', 'social_2', 'loh_results'].includes(context.phase)
  ) {
    const beat = planRelationshipStoryBeat(context.reality, {
      ownerId: actorId,
      targetId: playerId,
      at: { day: context.week, phase: context.phase },
      romanceEnabled: context.romanceEnabled,
      characterAware: context.gameState?.liveSeason?.houseStoryVersion === 2,
    })
    if (beat) {
      const allianceAwareBeat =
        signals.isAlliance &&
        beat.storyFamily !== 'conflict' &&
        beat.storyFamily !== 'repair' &&
        beat.storyFamily !== 'alliance'
      plan = {
        type:
          beat.intent === 'RECRUIT' && !signals.isAlliance
            ? 'alliance_proposal'
            : beat.storyFamily === 'conflict'
              ? 'warning'
              : 'check_in',
        // A formal alliance must not regress to first-meeting friendship copy
        // merely because the Reality edge label has not caught up yet.
        scenarioKey: allianceAwareBeat ? 'relationship_alliance_follow_up' : beat.scenarioKey,
        relationshipIntent: beat.intent,
        relationshipBeatId: `relationship-beat:${actorId}:${playerId}:${beat.intent}:${context.week}`,
      }
    }
  }
  if (
    plan?.relationshipBeatId &&
    context.reality?.relationshipAutonomy.reservedBeatIds.includes(plan.relationshipBeatId)
  ) {
    plan = null
  }
  if (!plan && !progressive) {
    plan = fallbackInteractionPlan(context.phase, constraints, signals)
  }
  if (
    !plan &&
    !progressive &&
    context.voxPopuliActive &&
    ['week_start', 'loh_results', 'social_1', 'social_2'].includes(context.phase)
  ) {
    plan =
      signals.affinity >= 0
        ? { type: 'check_in', scenarioKey: 'generic_check_in' }
        : { type: 'gossip', scenarioKey: 'generic_gossip' }
  }

  const dueProvocateurRole =
    context.dramaMode &&
    (!progressive || stage !== 'introductions') &&
    ['week_start', 'loh_results', 'social_1', 'social_2'].includes(context.phase)
      ? getDueProvocateurRole(
          context.provocateurSeason,
          context.week,
          context.provocateurPendingActorIds
        )
      : null
  if (
    dueProvocateurRole?.actorId === actorId &&
    context.provocateurSeason?.targetId === playerId &&
    (!plan || QUIET_PROVOCATEUR_REPLACEMENT_PLANS.has(plan.scenarioKey))
  ) {
    plan = {
      type: 'snide_remark',
      scenarioKey: 'season_provocateur',
      provocateurRole: dueProvocateurRole,
    }
  }
  if (!plan) return null
  if (
    plan.allianceId ||
    plan.provocateurRole ||
    plan.scenarioKey === 'background_nominate_human' ||
    canSendInteractionType(plan.type, constraints, signals)
  ) {
    return plan
  }

  if (progressive) return null
  const fallback = fallbackInteractionPlan(context.phase, constraints, signals)
  if (fallback && canSendInteractionType(fallback.type, constraints, signals)) {
    return fallback
  }

  if (signals.isAlliance) {
    return { type: 'check_in', scenarioKey: 'alliance_reassurance' }
  }
  if (signals.isStrongEnemy) {
    return { type: 'gossip', scenarioKey: 'generic_gossip' }
  }
  return null
}

/**
 * Choose the most appropriate interaction type for an actor based on their
 * relationship, game power state, and current phase.
 */
export function chooseIncomingInteractionType(
  actorId: string,
  playerId: string,
  context: AutonomyContext
): IncomingInteractionType {
  return resolveIncomingInteractionPlan(actorId, playerId, context)?.type ?? 'check_in'
}

function computeRecencyPenalty(
  actorId: string,
  pendingInteractions: IncomingInteraction[],
  currentWeek: number,
  cooldownTicks: number
): number {
  const lastFromActor = pendingInteractions
    .filter(
      (interaction) =>
        interaction.fromId === actorId && isIncomingInteractionActionable(interaction)
    )
    .sort((left, right) => right.createdAt - left.createdAt)[0]

  if (!lastFromActor || cooldownTicks <= 0) return 0
  const weeksSince = currentWeek - lastFromActor.createdWeek
  if (weeksSince >= cooldownTicks) return 0
  // A same-week follow-up is possible when context is strong, but its utility is
  // substantially reduced. Per-actor and scenario dedupe still cap repetition.
  return weeksSince <= 0 ? 0.55 : 0.25
}

export function computeIncomingInteractionEngagementScore(
  actorId: string,
  playerId: string,
  context: AutonomyContext,
  pendingInteractions: IncomingInteraction[] = []
): number {
  const cfg = getIncomingInteractionConfig(context)
  const w = cfg.weights
  const signals = buildRelationshipSignals(actorId, playerId, context)

  const relationshipIntensity = Math.abs(signals.affinity)
  const strategicUrgency = getPhaseUrgency(context.phase)
  const personality = getPersonalityFactor(actorId)
  const eventPressure = getEventPressure(context.phase)
  const memoryIntensity = computeSocialMemoryIntensity(signals.memoryEntry)
  const trustMomentum = signals.trustMomentum

  const baseScore =
    w.relationshipIntensity * relationshipIntensity +
    w.strategicUrgency * strategicUrgency +
    w.personality * personality +
    w.eventPressure * eventPressure +
    (w.memoryIntensity ?? 0) * memoryIntensity +
    (w.trustMomentum ?? 0) * trustMomentum

  const recencyPenalty = computeRecencyPenalty(
    actorId,
    pendingInteractions,
    context.week,
    cfg.cooldownTicks
  )
  const penalised = baseScore * (1 - recencyPenalty)

  const rng = context.random ?? Math.random
  const jitter = (rng() * 2 - 1) * cfg.randomVariance

  return Math.max(0, penalised + jitter)
}

export interface IncomingInteractionEnqueueDecision {
  allowed: boolean
  reason: string
  plan?: InteractionPlan
  score?: number
  globalActive?: number
  perAiActive?: number
  recencyPenalty?: number
}

function getIncomingInteractionConfig(context: AutonomyContext) {
  const base = socialConfig.incomingInteractionConfig
  if (!context.voxPopuliActive) return base
  // Vox Populi is built around the social temperature in the house. Allow a
  // fuller, event-led day while retaining dedupe and per-housemate safeguards.
  return {
    ...base,
    maxPerWeek: 7,
    maxGeneratedPerCheckpoint: 4,
    maxActive: 14,
    maxMajorActive: 7,
    cooldownTicks: 0,
    scoreThreshold: 0.22,
  }
}

export function evaluateIncomingInteractionEnqueueDecision(
  actorId: string,
  playerId: string,
  context: AutonomyContext,
  pendingInteractions: IncomingInteraction[]
): IncomingInteractionEnqueueDecision {
  const cfg = getIncomingInteractionConfig(context)
  const constraints = buildActorConstraints(actorId, playerId, context)

  if (!constraints) {
    return { allowed: false, reason: 'blocked_missing_actor' }
  }
  if (constraints.actorIsPendingEvictee) {
    return { allowed: false, reason: 'blocked_pending_eviction' }
  }

  // Work out a critical plan before applying the ordinary conversation caps.
  // The LOH → human Safety-holder consultation is the one high-stakes
  // conversation that must not be crowded out by nominee pitches.
  const plan = resolveIncomingInteractionPlan(actorId, playerId, context, pendingInteractions)
  if (!plan) {
    return { allowed: false, reason: 'blocked_by_context_rules' }
  }
  const planPriority = getIncomingInteractionPriority(plan.type, plan.scenarioKey)
  const isMajorInteraction = planPriority === 'high'
  const isCriticalConsultation = [
    'loh_consults_safety_holder',
    'alliance_power_nomination_huddle',
    'alliance_power_safety_huddle',
  ].includes(plan.scenarioKey)
  const isAllianceGroupHuddle =
    plan.scenarioKey === 'alliance_power_nomination_huddle' ||
    plan.scenarioKey === 'alliance_power_safety_huddle'

  const globalActive = pendingInteractions.filter(
    (interaction) => !interaction.resolved && isIncomingInteractionActionable(interaction)
  ).length
  const maxActive = context.dramaMode || context.voxPopuliActive ? cfg.maxActive : 4
  const majorActive = pendingInteractions.filter(
    (interaction) =>
      !interaction.resolved &&
      isIncomingInteractionActionable(interaction) &&
      getIncomingInteractionPriority(
        interaction.type,
        typeof interaction.payload?.scenarioKey === 'string'
          ? interaction.payload.scenarioKey
          : undefined
      ) === 'high'
  ).length
  if (globalActive >= maxActive && !(isMajorInteraction && majorActive < cfg.maxMajorActive)) {
    if (socialConfig.verbose) {
      console.debug(
        `[autonomy] skip ${actorId}: global active cap reached (${globalActive}/${maxActive})`
      )
    }
    return { allowed: false, reason: 'blocked_by_global_cap', globalActive }
  }

  const perAiActive = pendingInteractions.filter(
    (interaction) =>
      interaction.fromId === actorId &&
      !interaction.resolved &&
      isIncomingInteractionActionable(interaction)
  ).length
  if (perAiActive >= cfg.maxPerAI && !(isCriticalConsultation && !isAllianceGroupHuddle)) {
    if (socialConfig.verbose) {
      console.debug(
        `[autonomy] skip ${actorId}: per-AI cap reached (${perAiActive}/${cfg.maxPerAI})`
      )
    }
    return { allowed: false, reason: 'blocked_by_actor_cap', perAiActive }
  }

  const recencyPenalty = computeRecencyPenalty(
    actorId,
    pendingInteractions,
    context.week,
    cfg.cooldownTicks
  )
  if (
    recencyPenalty >= 0.5 &&
    !(isCriticalEventScenario(plan) && !isAllianceGroupHuddle) &&
    plan.scenarioKey !== 'season_provocateur'
  ) {
    if (socialConfig.verbose) {
      console.debug(`[autonomy] skip ${actorId}: on cooldown (recencyPenalty=${recencyPenalty})`)
    }
    return { allowed: false, reason: 'blocked_by_cooldown', recencyPenalty }
  }

  const baseScore = computeIncomingInteractionEngagementScore(
    actorId,
    playerId,
    context,
    pendingInteractions
  )
  const score =
    baseScore +
    (plan.liveTopic === 'personal'
      ? (liveSocialStage(context.week) === 'introductions' ? 0.26 : 0.19) +
        getSocialPersonality(actorId, true).socialEnergy * 0.08 +
        (plan.relationshipThreadId ? 0.29 : 0)
      : plan.liveTopic === 'intel' || plan.liveTopic === 'alliance'
        ? 0.26
        : 0) +
    (context.voxPopuliActive
      ? Math.max(
          0,
          0.34 -
            pendingInteractions.filter(
              (interaction) =>
                interaction.fromId === actorId && interaction.createdWeek === context.week
            ).length *
              0.17
        )
      : 0) +
    (isCriticalEventScenario(plan)
      ? context.voxPopuliActive
        ? 0.96
        : 0.9
      : EVENT_DRIVEN_SCENARIOS.has(plan.scenarioKey)
        ? context.voxPopuliActive
          ? 0.34
          : 0.2
        : 0) +
    (plan.scenarioKey === 'season_provocateur' ? 0.7 : 0)
  if (score < cfg.scoreThreshold) {
    if (socialConfig.verbose) {
      console.debug(
        `[autonomy] skip ${actorId}: score ${score.toFixed(3)} below threshold ${cfg.scoreThreshold}`
      )
    }
    return { allowed: false, reason: 'blocked_by_score_threshold', score }
  }

  if (socialConfig.verbose) {
    console.debug(`[autonomy] enqueue ${actorId}: score=${score.toFixed(3)}`)
  }
  return { allowed: true, reason: 'eligible', plan, score }
}

export function shouldEnqueueInteraction(
  actorId: string,
  playerId: string,
  context: AutonomyContext,
  pendingInteractions: IncomingInteraction[]
): boolean {
  return evaluateIncomingInteractionEnqueueDecision(actorId, playerId, context, pendingInteractions)
    .allowed
}

const SCENARIO_TEMPLATES: Record<InteractionScenarioKey, string[]> = {
  live_alliance_check_in: ['Can we compare notes before everyone splits up again?'],
  live_safety_effort_offer: [
    'If you’re still on the block and we both play for Safety, I can ease off and give you a better shot. Would you want me to?',
    'If we’re both in the Safety competition and you still need it, I’m willing to hold back. What do you think?',
  ],
  background_nominate_human: [
    'I am considering putting you on the block. We have not agreed to a facade, and I want to hear your objection before I decide.',
  ],
  week_start_ally_check_in: [
    'Just checking in, {player} — I want us on the same page this week.',
    'Fresh week, clean slate. I wanted to touch base with you early, {player}.',
    'Before the Hub gets loud, I wanted to make sure you and I are good.',
  ],
  week_start_enemy_gossip: [
    'New week, same whispers. People are already circling names.',
    'You can feel the Hub shifting already. Nobody is sitting still.',
    'It did not take long for people to start talking again this week.',
  ],
  week_start_alliance_lock: [
    'I trust you more than most people in here. Maybe we should make that official.',
    'The Hub is about to fracture. I think you and I should lock something in.',
    'If we are serious about going deep, this is the week to commit.',
  ],
  hoh_congratulations: [
    'Congrats on the power, {player}. That was a strong win.',
    'You earned that room this week, {player}. Respect.',
    'Big win. I figured you should hear that from me directly.',
  ],
  safety_win_congratulations: [
    'That Safety win was huge, {player}. You earned some breathing room.',
    'You came through when it mattered. Congratulations on winning Safety.',
    'Strong performance. Holding Safety changes the whole week for you.',
  ],
  loh_consults_safety_holder: [
    'You hold Safety, and I need to prepare for the ceremony. Where are you leaning?',
    'Before the ceremony, I need an honest read: are you saving someone or leaving the block alone?',
    'Your Safety decision controls my backup plan. Tell me what you are considering.',
  ],
  safety_holder_consults_loh: [
    'I won Safety, and before the ceremony I want your read: should I use it or keep the nominations the same?',
    'You control the backup plan, {hoh}. Do you want me to change the block, or leave it alone?',
    'Before I decide what to do with Safety, I wanted to consult you. What helps your plan?',
  ],
  player_nominated_support: [
    'Seeing your name go up was rough. I want you to know you are not alone.',
    'I know tonight stung. If you want to talk through a path forward, I am here.',
    'Do not panic yet, {player}. There is still time, and I have not abandoned you.',
  ],
  player_nominated_tension: [
    'Now that you are in danger, people are comparing notes about how you have played.',
    'Your nomination did not come from nowhere. You may want to rethink who trusts you.',
    'The pressure is on you now, {player}. Some old choices are catching up.',
  ],
  competition_low_finish_support: [
    'That competition was not your moment, but one result does not define your week.',
    'Finishing last hurts. Keep your head up and be careful about your next move.',
    'Rough competition, {player}. I wanted to check that you are holding up.',
  ],
  competition_low_finish_taunt: [
    'Last place puts a bright light on you. The Hub noticed.',
    'That competition result left you exposed, {player}. People will use it.',
    'You needed that win more than you showed. Now your options are narrower.',
  ],
  social_momentum_notice: [
    'You have been everywhere today, {player}. Your social game is getting attention.',
    'People have noticed how many conversations you are having. So have I.',
    'You are shaping the mood of the Hub today. That can become power—or a target.',
  ],
  hoh_safety_request: [
    'I know you have a lot to weigh, {hoh}. I just want you to know I am not coming after you.',
    'With you holding power, I wanted to check in early and keep things clear between us.',
    'If names are flying around, I hope mine is not one of them. I can be good for your game.',
  ],
  allied_loh_plan_check_in: [
    'Before nominations lock, can we compare our reads on this week’s plan? I want to know where you are leaning.',
    'Let’s compare the names we are considering before the ceremony. Who is on your list, and who should I keep clear?',
    'We should talk through this week’s likely targets before the ceremony. Is there anyone you need me to keep clear?',
  ],
  nominee_hoh_plea: [
    'I know you have the power this week, {hoh}. Please give me a chance to stay off the block.',
    'Before you lock anything in, I am asking you to hear me out. I am not the shot you need.',
    'You decide what happens next, {hoh}. I need you to know I would not come after you.',
  ],
  nominee_veto_pitch: [
    'If you use {specialVeto}, I will remember it. I need that chance right now.',
    'You hold the power to change my week. I would owe you if you saved me.',
    'I am asking straight up: if you can help me here, I will not forget it.',
  ],
  nominee_campaign: [
    'I know I am vulnerable, but I am still fighting. I hope you will keep me in mind.',
    'I need calm numbers around me this week. I wanted to see where your head is at.',
    'Being up there changes everything. I am trying to make sure I still have people.',
  ],
  co_nominee_check_in: [
    'We are both on the block. Neither of us has a vote here, so I want to compare what we are hearing before the decision lands.',
    'We are both exposed right now. I do not want the block turning us against each other when we can still compare reads.',
    'Neither of us can save the other with a vote, but we can make sure neither of us walks into the result blind.',
  ],
  nomination_aftershock: [
    'I am still trying to process seeing my name up there. I needed to talk to someone.',
    'That ceremony hit hard. I am scrambling a little, if I am honest.',
    'Now that the block is real, I need to know who I can still trust.',
  ],
  nominee_understands_loh: [
    'I will not pretend seeing my name felt good, but I understand you had to make a move. I wanted to hear it from you.',
    'You put me in danger, {hoh}. I am trying to separate the game decision from our relationship.',
    'I get that the LOH has to show their cards. I need to know whether this was strategy or something personal.',
  ],
  unavoidable_nominee_reaction: [
    'I know the rules left you no other eligible name. Being on the block is scary, but I am not treating this as you turning on me.',
    'You had no legal alternative, and I know it. I want to focus on how Safety and the vote affect my chances now.',
    'The block was forced by the rules, not by our relationship. Let us talk about what I can still do to stay.',
  ],
  automatic_nominee_reaction: [
    'Finishing last put me on the block automatically. I know that was the rule, not somebody choosing my name.',
    'The competition result put me in danger. I am not treating it like a personal nomination from the LOH.',
    'I landed on the block because I finished last. That hurts, but I know exactly where it came from.',
  ],
  nominee_confronts_loh: [
    'You looked me in the eye and then put my name up. Tell me why I should not take that personally.',
    'If you wanted a fight, nominating me was a clean way to start one. Was that the plan?',
    'You made your move, {hoh}. Do not expect me to smile and call it understandable.',
  ],
  post_veto_gratitude: [
    'You changed my whole week. I needed you to know I see that.',
    'Getting saved matters. I am not taking that lightly.',
    'I am breathing again because of that move. Thank you for giving me another shot.',
  ],
  post_veto_campaign: [
    'The Safety decision changed everything, and now I have to rebuild fast.',
    'Once the ceremony shifted, I knew I needed to start talking immediately.',
    'The block looks different now, but the danger feels even sharper.',
  ],
  replacement_nominee_reacts_to_loh: [
    'That replacement decision put me in danger at the last possible moment. I need to understand why it was me.',
    'I was not on the block when this week started, and now my game is on the line because of your backup plan.',
    'You chose my name when the Safety changed things. I can respect the move, but I will remember it.',
  ],
  live_vote_pitch: [
    'The vote is here, and I need every conversation I can get. Can we keep this open?',
    'I am running out of time, so I will be direct: I need your support tonight.',
    'This is the last stretch before the vote. I hope there is a path for me with you.',
  ],
  survivor_gratitude: [
    'I am still here, and I am not forgetting the people who did not leave me hanging.',
    'Surviving that vote changed how I see the Hub. I know who showed up for me.',
    'After a night like that, gratitude hits harder than anything else.',
  ],
  betrayal_warning: [
    'After everything that happened, I am keeping my eyes open around you.',
    'I have not forgotten how you moved. Just know that.',
    'I am not in the mood to pretend that last move did not matter.',
  ],
  ignored_warning: [
    'You have been hard to get a read on lately. That does not go unnoticed.',
    'I keep reaching out and getting nothing back. That tells me something.',
    'Silence is still a message in the Hub, {player}.',
  ],
  targeted_snark: [
    'Interesting how your name keeps coming up whenever people talk strategy.',
    'You have been moving like nobody is paying attention. That is risky.',
    'Some of your choices are getting harder for the Hub to ignore.',
  ],
  alliance_reassurance: [
    'I am not wavering on us. I just wanted to make that clear.',
    'No matter how loud the Hub gets, I still see us as solid.',
    'I needed a quick check-in with you because our connection still matters to me.',
  ],
  alliance_nomination_pitch: [
    'If you want my alliance read, {subject} is the name I would put on the block.',
    'I trust your LOH call, but my preference is {subject}.',
    'Before nominations lock, I want you to know I am still leaning {subject}.',
  ],
  alliance_vox_ballot_pitch: [
    'My first secret-ballot name is {subject}. I want to know if we are applying pressure in the same place.',
    'I am leaning {subject} on the ballot. We do not have to match both names, but I want us comparing reads.',
    'Before the secret ballot locks, {subject} is still the name I most want counted.',
  ],
  alliance_safety_pitch: [
    'If Safety opens a seat, my replacement choice is {subject}.',
    'I trust your Safety call. If the block moves, I would put up {subject}.',
    'Before the Safety decision lands, my replacement read is still {subject}.',
  ],
  alliance_vote_pitch: [
    'For the vote, I am on {subject}. I wanted you to know where I stand.',
    'If we are comparing votes, I am leaning {subject}.',
    'My vote has not moved. I am still on {subject}.',
  ],
  alliance_power_nomination_huddle: [
    'I have LOH and want the alliance read before I lock anything. I am leaning {subject}.',
    'This power affects all of us. Right now my nomination target is {subject}.',
    'Before nominations, I want one alliance check: I am still on {subject}.',
  ],
  alliance_power_safety_huddle: [
    'I have Safety. The alliance read is {subject}, with {secondary} as the replacement if needed.',
    'Before I use Safety, I want us aligned: {subject} stays exposed and {secondary} is the backup.',
    'My Safety read is to keep pressure on {subject}; {secondary} is the replacement option.',
  ],
  generic_gossip: [
    'There is a lot moving underneath the surface right now.',
    'Hub dynamics are getting messy, and I thought you should know that.',
    'The vibe is shifting again. Nobody feels settled.',
  ],
  generic_check_in: [
    'Hey — wanted to check where your head is at.',
    'Just checking in. This week feels different already.',
    'I figured it was worth touching base for a second.',
  ],
  relationship_friendship_check_in: [
    'I keep finding myself looking for you when the Hub gets loud. I wanted to check in.',
    'We have had a few real conversations lately. I do not want to let that fade into background noise.',
    'I feel more comfortable with you than I expected. Where is your head at?',
  ],
  relationship_alliance_follow_up: [
    'We have been circling the same ideas for a while. I need to know whether we are actually working together.',
    'I can protect a real partner, but I need a clearer read on where I stand with you.',
    'The Hub is shifting again. If we are serious, this is where we start showing it.',
  ],
  relationship_romance_check_in: [
    'I have been thinking about our conversations more than I probably should. I wanted to be honest about that.',
    'There is something different when it is just us. Am I reading that wrong?',
    'I do not want to make this awkward, but I feel a pull toward you that is hard to ignore.',
  ],
  relationship_confidant_check_in: [
    'You have felt like one of the few people I can speak honestly with. Can I trust you with something?',
    'I have been holding something in. You are the person I keep thinking of telling.',
    'I value your read more than most people in here. Can I be real with you for a minute?',
  ],
  relationship_frustration_follow_up: [
    'I keep telling myself we are fine, but something between us is not adding up. I need to talk about it.',
    'I do not want to turn this into a fight, but I still do not understand where I stand with you.',
    'We left something unresolved. Pretending it did not happen is making it worse for me.',
  ],
  relationship_repair_follow_up: [
    'I do not like where things have landed between us. I would rather try to fix it than let it harden.',
    'I have had time to think, and I do not want one bad moment to define us if it does not have to.',
    'I am not asking us to forget it. I am asking whether there is a way back from it.',
  ],
  season_provocateur: [
    'We need to talk about the way you have been moving in this game.',
    'I have a problem with how quickly everyone falls in line with you.',
    'You and I keep landing on opposite sides. I am done pretending that is nothing.',
  ],
}

function buildInteractionTextContext(
  actorId: string,
  playerId: string,
  context: AutonomyContext
): InteractionTextContext {
  const actorName = getPlayerName(context, actorId, actorId)
  const playerName = getPlayerName(context, playerId, 'you')
  const hohName = getPlayerName(context, context.lohId, 'the LOH')
  const posName = getPlayerName(context, context.posWinnerId, 'the Safety holder')
  const nomineeNames = (context.nomineeIds ?? []).map((nomineeId) =>
    getPlayerName(context, nomineeId, nomineeId)
  )
  const specialVeto = context.specialVeto
    ? context.specialVeto.replace(/_/g, ' ')
    : 'the Power of Safety'

  return {
    actorName,
    playerName,
    hohName,
    posName,
    nomineesLabel: formatNameList(nomineeNames),
    specialVeto,
  }
}

/** Pick a concrete third party for gossip/warnings instead of vague “people” talk. */
function selectInteractionSubject(
  actorId: string,
  playerId: string,
  type: IncomingInteractionType,
  context: AutonomyContext
): AutonomyPlayer | undefined {
  if (type !== 'gossip' && type !== 'warning') return undefined
  const candidates = context.players.filter(
    (candidate) =>
      candidate.id !== actorId &&
      candidate.id !== playerId &&
      candidate.status !== 'evicted' &&
      candidate.status !== 'jury' &&
      !isProtectedSocialAlly(context.reality, context.relationships, actorId, candidate.id)
  )
  return candidates.sort((left, right) => {
    const leftAffinity = normalizeAffinity(context.relationships[actorId]?.[left.id]?.affinity ?? 0)
    const rightAffinity = normalizeAffinity(
      context.relationships[actorId]?.[right.id]?.affinity ?? 0
    )
    return leftAffinity - rightAffinity || left.id.localeCompare(right.id)
  })[0]
}

function renderInteractionTemplate(template: string, textContext: InteractionTextContext): string {
  return template
    .replace(/\{actor\}/g, textContext.actorName)
    .replace(/\{player\}/g, textContext.playerName)
    .replace(/\{hoh\}/g, textContext.hohName)
    .replace(/\{pos\}/g, textContext.posName)
    .replace(/\{nominees\}/g, textContext.nomineesLabel)
    .replace(/\{specialVeto\}/g, textContext.specialVeto)
}

function generateInteractionText(
  actorId: string,
  playerId: string,
  plan: InteractionPlan,
  context: AutonomyContext,
  pendingInteractions: IncomingInteraction[] = [],
  rng: () => number = Math.random
): { text: string; variantFamilyId: string; variantId: string } {
  if (plan.authoredOpening) {
    return {
      text: plan.authoredOpening,
      variantFamilyId: plan.scenarioKey,
      variantId: `${plan.scenarioKey}:${plan.authoredOpening}`,
    }
  }
  if (plan.provocateurRole) {
    const message = getProvocateurMessage(
      plan.provocateurRole,
      getPlayerName(context, actorId, actorId),
      getPlayerName(context, playerId, 'you'),
      context.week,
      context.seed ?? 0,
      plan.provocateurRole.predecessorId
        ? getPlayerName(context, plan.provocateurRole.predecessorId, 'the last person')
        : undefined
    )
    return {
      ...message,
      variantFamilyId: `season_provocateur_${plan.provocateurRole.style.toLowerCase()}`,
    }
  }

  // Build context for token replacement.
  const textContext = buildInteractionTextContext(actorId, playerId, context)

  // Determine how many times this actor has already contacted the player
  // (unresolved interactions) so follow-up families can be preferred.
  const priorFromActor = pendingInteractions.filter(
    (interaction) => interaction.fromId === actorId && !interaction.resolved
  ).length

  // Collect variant family IDs recently used by this actor → player pair so
  // the selection logic can avoid them. Only consider interactions within the
  // configured family-cooldown window to prevent unbounded growth.
  const familyRecencyWindowWeeks = Math.max(
    0,
    socialConfig.incomingInteractionDeliveryConfig.dedupe.familyCooldownWeeks ?? 0
  )
  const recentFamilyCutoffWeek = context.week - familyRecencyWindowWeeks
  const recentFamilyIds = new Set<string>(
    pendingInteractions
      .filter(
        (interaction) =>
          interaction.fromId === actorId &&
          typeof interaction.createdWeek === 'number' &&
          interaction.createdWeek >= recentFamilyCutoffWeek
      )
      .map((interaction) => interaction.payload?.variantFamilyId as string | undefined)
      .filter((id): id is string => typeof id === 'string')
  )
  const lineRecencyWindowWeeks = Math.max(
    familyRecencyWindowWeeks,
    socialConfig.incomingInteractionDeliveryConfig.dedupe.lineCooldownWeeks ?? 0
  )
  const recentLineCutoffWeek = context.week - lineRecencyWindowWeeks
  const recentVariantIds = new Set<string>(
    pendingInteractions
      .filter(
        (interaction) =>
          // A line must be fresh for this actor over the normal cooldown, and
          // it must also be unique among the currently open session. Two
          // nominees can make the same pitch, but they should never appear to
          // have copied the exact same message to the player.
          (interaction.fromId === actorId && interaction.createdWeek >= recentLineCutoffWeek) ||
          (interaction.createdWeek === context.week && !interaction.resolved)
      )
      .map((interaction) => interaction.payload?.variantId as string | undefined)
      .filter((id): id is string => typeof id === 'string')
  )

  const remoteTemplates = getRemoteScenarioLines(plan.scenarioKey)
  if (remoteTemplates?.length) {
    const availableTemplates = remoteTemplates.filter(
      (_template, index) => !recentVariantIds.has(`remote_${plan.scenarioKey}:${index}`)
    )
    const templatePool = availableTemplates.length > 0 ? availableTemplates : remoteTemplates
    const template = templatePool[Math.floor(rng() * templatePool.length)] ?? templatePool[0]
    return {
      text: renderInteractionTemplate(template, textContext),
      variantFamilyId: `remote_${plan.scenarioKey}`,
      variantId: `remote_${plan.scenarioKey}:${remoteTemplates.indexOf(template)}`,
    }
  }

  // Use the rich variant bank in every mode. Normal mode must not fall back
  // to the smaller legacy text pool while Drama receives the living dialogue.
  const variantFamilies = SCENARIO_VARIANT_POOLS[plan.scenarioKey]
  if (variantFamilies && variantFamilies.length > 0) {
    const voiceProfile = getVoiceProfile(actorId)
    const { text, familyId, variantId } = pickVariantText(
      variantFamilies,
      voiceProfile,
      recentFamilyIds,
      priorFromActor,
      rng,
      recentVariantIds
    )
    return {
      text: renderInteractionTemplate(text, textContext),
      variantFamilyId: familyId,
      variantId,
    }
  }

  // Fallback: use the legacy flat template array.
  const templates = SCENARIO_TEMPLATES[plan.scenarioKey] ?? SCENARIO_TEMPLATES.generic_check_in
  const availableTemplates = templates.filter(
    (_template, index) => !recentVariantIds.has(`legacy_${plan.scenarioKey}:${index}`)
  )
  const templatePool = availableTemplates.length > 0 ? availableTemplates : templates
  const template = templatePool[Math.floor(rng() * templatePool.length)] ?? 'We need to talk.'
  return {
    text: renderInteractionTemplate(template, textContext),
    variantFamilyId: `legacy_${plan.scenarioKey}`,
    variantId: `legacy_${plan.scenarioKey}:${templates.indexOf(template)}`,
  }
}

let _idCounter = 0
function generateInteractionId(): string {
  return `ai-int-${Date.now()}-${++_idCounter}`
}

export { INCOMING_INTERACTION_PHASE_ORDER }

export const ELIGIBLE_PHASES = INCOMING_INTERACTION_ELIGIBLE_PHASES

export function scheduleIncomingInteractionsForPhase(
  phase: string,
  store: AutonomyStore,
  contextOverride?: Partial<AutonomyContext>
): void {
  batchIncomingInteractionDecisions(store.dispatch, () =>
    scheduleIncomingInteractionsForPhaseInternal(phase, store, contextOverride)
  )
}

function scheduleIncomingInteractionsForPhaseInternal(
  phase: string,
  store: AutonomyStore,
  contextOverride?: Partial<AutonomyContext>
): void {
  if (!ELIGIBLE_PHASES.has(phase)) {
    if (socialConfig.verbose) {
      console.debug(`[autonomy] phase '${phase}' is not an eligible scheduling phase – skipping`)
    }
    return
  }

  const state = store.getState()
  const dramaMode = getEffectiveSocialMode(state) === 'drama'
  const socialState = state.social
  if (!socialState) {
    if (socialConfig.verbose) {
      console.debug('[autonomy] no social state – skipping')
    }
    return
  }

  const gameState = state.game
  if (phase.startsWith('final3_') && gameState?.voxPopuli?.status !== 'active') {
    return
  }
  const players: AutonomyPlayer[] = contextOverride?.players ?? gameState?.players ?? []
  const week: number = contextOverride?.week ?? gameState?.week ?? 1
  const relationships: RelationshipsMap =
    contextOverride?.relationships ?? socialState.relationships ?? {}
  const socialMemory: SocialMemoryMap =
    contextOverride?.socialMemory ?? socialState.socialMemory ?? {}

  const playerEntry = players.find((player) => player.isUser)
  if (!playerEntry) {
    if (socialConfig.verbose) {
      console.debug('[autonomy] no player found – skipping')
    }
    return
  }

  if (playerEntry.status === 'evicted' || playerEntry.status === 'jury') {
    if (socialConfig.verbose) {
      console.debug(
        `[autonomy] player '${playerEntry.id}' is ${playerEntry.status} – skipping incoming interactions`
      )
    }
    return
  }

  const playerId = playerEntry.id
  const context: AutonomyContext = {
    phase,
    week,
    seed: contextOverride?.seed ?? gameState?.seed ?? 0,
    relationships,
    socialMemory,
    players,
    dramaMode: contextOverride?.dramaMode ?? dramaMode,
    lohId: contextOverride?.lohId ?? gameState?.lohId ?? null,
    nomineeIds: contextOverride?.nomineeIds ?? gameState?.nomineeIds ?? [],
    posWinnerId: contextOverride?.posWinnerId ?? gameState?.posWinnerId ?? null,
    povSavedId: contextOverride?.povSavedId ?? gameState?.povSavedId ?? null,
    replacementNomineeIds:
      contextOverride?.replacementNomineeIds ?? gameState?.replacementNomineeIds ?? [],
    prevHohId: contextOverride?.prevHohId ?? gameState?.prevHohId ?? null,
    votes: contextOverride?.votes ?? gameState?.votes ?? {},
    recentEvicteeId:
      contextOverride?.recentEvicteeId ?? gameState?.pendingEviction?.evicteeId ?? null,
    pendingEvictionId:
      contextOverride?.pendingEvictionId ?? gameState?.pendingEviction?.evicteeId ?? null,
    isDoubleEviction:
      contextOverride?.isDoubleEviction ?? gameState?.doubleEviction?.weekActive === true,
    specialVeto: contextOverride?.specialVeto ?? gameState?.specialVeto?.activeType ?? null,
    lastHohCompFinisherId:
      contextOverride?.lastHohCompFinisherId ?? gameState?.lastHohCompFinisherId ?? null,
    autoNomineeId:
      contextOverride?.autoNomineeId ?? gameState?.nominationContext?.autoNomineeId ?? null,
    voxPopuliActive: contextOverride?.voxPopuliActive ?? gameState?.voxPopuli?.status === 'active',
    playerSocialActionCount:
      contextOverride?.playerSocialActionCount ??
      (socialState.actionHistory ?? socialState.sessionLogs ?? []).filter(
        (entry) =>
          entry.actorId === playerId &&
          entry.source === 'manual' &&
          entry.outcome === 'success' &&
          entry.week === week
      ).length,
    reality: contextOverride?.reality ?? socialState.reality,
    romanceEnabled: state.settings?.gameUX?.romanceStorylines !== false,
    intelligenceDeliveries:
      contextOverride?.intelligenceDeliveries ?? socialState.intelligenceDeliveries ?? [],
    gameState:
      contextOverride?.gameState ?? (gameState ? (gameState as unknown as GameState) : undefined),
    random:
      contextOverride?.random ??
      createDeterministicSocialRandom([gameState?.seed ?? 0, week, phase, playerId]),
  }

  if (context.dramaMode && context.reality) {
    const updatedProvocateurSeason = getUpdatedProvocateurSeason(context.reality, {
      targetId: playerId,
      players,
      seed: context.seed ?? 0,
      day: week,
    })
    if (updatedProvocateurSeason) {
      // Clone the world only when assigning/succeeding a role or recording a
      // new relevant grievance. Ordinary checkpoints keep the existing state.
      const draft = createDraft(context.reality)
      draft.relationshipAutonomy.provocateurSeason = updatedProvocateurSeason
      const reality = finishDraft(draft)
      context.reality = reality
      store.dispatch(commitRealityDomainUpdate({ domain: reality, changedRelationshipPairs: [] }))
    }
    context.provocateurSeason = context.reality.relationshipAutonomy.provocateurSeason
  }

  const scheduledQueue = socialState.scheduledIncomingInteractions ?? []
  const pendingInteractions: IncomingInteraction[] = buildPendingIncomingInteractions(
    socialState.incomingInteractions ?? [],
    scheduledQueue
  )
  const deliveredThisPhase = socialState.incomingInteractionDelivery
    ? socialState.incomingInteractionDelivery.lastDeliveryPhase === phase &&
      socialState.incomingInteractionDelivery.lastDeliveryWeek === week
      ? socialState.incomingInteractionDelivery.deliveredThisPhase
      : 0
    : 0
  const slotCounts = buildDeliverySlotCounts(scheduledQueue, phase, week, deliveredThisPhase)
  const activeVisible = (socialState.incomingInteractions ?? []).filter(
    (interaction) => !interaction.resolved && isIncomingInteractionActionable(interaction)
  )
  const visibleActiveCount = activeVisible.length
  const provocateurPendingActorIds = new Set([
    ...activeVisible.map((interaction) => interaction.fromId),
    ...scheduledQueue
      .filter(
        (entry) => !entry.interaction.resolved && isIncomingInteractionActionable(entry.interaction)
      )
      .map((entry) => entry.interaction.fromId),
  ])
  context.provocateurPendingActorIds = provocateurPendingActorIds

  const aiActors = players.filter(
    (player) =>
      !player.isUser &&
      player.status !== 'evicted' &&
      player.status !== 'jury' &&
      player.id !== playerId
  )

  const rankedDecisions = aiActors
    .map((actor) => ({
      actor,
      decision: evaluateIncomingInteractionEnqueueDecision(
        actor.id,
        playerId,
        context,
        pendingInteractions
      ),
    }))
    .sort((left, right) => (right.decision.score ?? -1) - (left.decision.score ?? -1))
  const alreadyCreatedThisWeek = pendingInteractions.filter(
    (interaction) =>
      interaction.createdWeek === week && isIncomingInteractionActionable(interaction)
  ).length
  const criticalDecisionCount = rankedDecisions.filter(
    (entry) =>
      entry.decision.plan?.scenarioKey !== 'alliance_power_nomination_huddle' &&
      entry.decision.plan?.scenarioKey !== 'alliance_power_safety_huddle' &&
      entry.decision.allowed &&
      isCriticalEventScenario(entry.decision.plan)
  ).length
  const interactionConfig = getIncomingInteractionConfig(context)
  const checkpointBudget =
    criticalDecisionCount > 0
      ? Math.max(interactionConfig.maxGeneratedPerCheckpoint, Math.min(3, criticalDecisionCount))
      : interactionConfig.maxGeneratedPerCheckpoint
  const weeklyGenerationLimit = Math.min(
    context.voxPopuliActive ? 10 : 8,
    Math.max(
      context.dramaMode || context.voxPopuliActive ? interactionConfig.maxPerWeek : 4,
      alreadyCreatedThisWeek + criticalDecisionCount
    )
  )
  const generationBudget = Math.max(
    0,
    Math.min(checkpointBudget, weeklyGenerationLimit - alreadyCreatedThisWeek)
  )
  let generatedThisCheckpoint = 0

  for (const { actor, decision } of rankedDecisions) {
    if (!decision.allowed) {
      logIncomingInteractionDecision(store.dispatch, {
        stage: 'generation',
        reason: decision.reason,
        actorId: actor.id,
        week,
        phase,
        detail: decision.score !== undefined ? `score=${decision.score.toFixed(3)}` : undefined,
      })
      continue
    }

    if (generatedThisCheckpoint >= generationBudget) {
      logIncomingInteractionDecision(store.dispatch, {
        stage: 'generation',
        reason:
          generationBudget === 0 ? 'blocked_by_weekly_budget' : 'blocked_by_checkpoint_budget',
        actorId: actor.id,
        week,
        phase,
        detail: decision.score !== undefined ? `score=${decision.score.toFixed(3)}` : undefined,
      })
      continue
    }

    const plan = decision.plan
    if (!plan) {
      logIncomingInteractionDecision(store.dispatch, {
        stage: 'generation',
        reason: 'blocked_by_missing_plan',
        actorId: actor.id,
        week,
        phase,
      })
      continue
    }

    if (
      plan.liveTopic === 'personal' &&
      pendingInteractions.filter(
        (entry) => entry.createdWeek === week && entry.payload?.liveTopic === 'personal'
      ).length >= (liveSocialStage(week) === 'introductions' ? 1 : 2)
    )
      continue

    const useVoxDrama = dramaMode || context.voxPopuliActive === true
    const usesNamedOpening =
      plan.scenarioKey === 'generic_gossip' || plan.scenarioKey === 'betrayal_warning'
    const privateIntelToday = (context.intelligenceDeliveries ?? []).filter(
      (delivery) =>
        delivery.day === week &&
        delivery.recipientId === playerId &&
        (delivery.channel === 'social_action' || delivery.channel === 'incoming')
    ).length
    const pendingIntelToday = pendingInteractions.filter(
      (interaction) =>
        interaction.createdWeek === week && typeof interaction.payload?.intelFactId === 'string'
    )
    const candidateIntelLead =
      week >= 3 &&
      privateIntelToday + pendingIntelToday.length < 2 &&
      context.reality &&
      (plan.scenarioKey === 'generic_gossip' || plan.scenarioKey === 'week_start_enemy_gossip')
        ? (plan.intel ??
          selectIntelFactForActor(context.reality, actor.id, playerId, week, context.players))
        : null
    const intelLead =
      candidateIntelLead &&
      !pendingIntelToday.some(
        (interaction) => interaction.payload?.intelFactId === candidateIntelLead.fact.id
      )
        ? candidateIntelLead
        : null
    const scenarioKey = intelLead ? INCOMING_INTEL_LEAD : plan.scenarioKey
    const interactionType: IncomingInteractionType = intelLead
      ? intelLead.fact.propositionType === 'TARGETING' && intelLead.fact.objectId === playerId
        ? 'warning'
        : 'gossip'
      : plan.type
    const textResult = generateInteractionText(
      actor.id,
      playerId,
      plan,
      context,
      pendingInteractions,
      context.random
    )
    const plannedSubject = plan.subjectId
      ? context.players.find((candidate) => candidate.id === plan.subjectId)
      : undefined
    const subject = intelLead
      ? context.players.find((candidate) => candidate.id === intelLead.fact.subjectIds[0])
      : (plannedSubject ??
        (useVoxDrama && usesNamedOpening
          ? selectInteractionSubject(actor.id, playerId, plan.type, context)
          : undefined))
    const subjectName = subject?.name ?? subject?.id
    const secondarySubjectName = plan.secondarySubjectId
      ? getPlayerName(context, plan.secondarySubjectId, plan.secondarySubjectId)
      : undefined
    const canonicalLohPlanText =
      plan.scenarioKey === 'alliance_power_nomination_huddle' ||
      plan.scenarioKey === 'background_nominate_human'
        ? describeCanonicalLohNominationPlan(context, plan, playerId)
        : null
    const interactionText = (
      intelLead
        ? formatIncomingIntel(
            intelLead.fact,
            context.players as Array<{ id: string; name: string }>,
            playerId
          )
        : subjectName && usesNamedOpening
          ? getNamedInteractionText(
              plan.scenarioKey,
              plan.type,
              subjectName,
              `${actor.id}:${playerId}:${week}:${phase}:${textResult.variantId}`
            )
          : (canonicalLohPlanText ?? textResult.text)
    )
      .replaceAll('{subject}', subjectName ?? 'that player')
      .replaceAll('{secondary}', secondarySubjectName ?? 'another option')
    const liveAudience =
      plan.allianceId &&
      context.reality &&
      context.gameState &&
      usesLiveSocialProgression(context.gameState)
        ? getLiveAllianceScope(
            { game: context.gameState, social: { reality: context.reality } },
            plan.allianceId,
            actor.id
          )
        : null
    const interaction = createIncomingInteraction({
      id: generateInteractionId(),
      fromId: actor.id,
      type: interactionType,
      text: interactionText,
      week,
      phase,
      mode: useVoxDrama ? 'drama' : 'normal',
      ...(plan.scenarioKey === LIVE_SAFETY_EFFORT_OFFER
        ? { responsePolicy: 'optional', expiresAtWeek: week }
        : {}),
      payload: {
        scenarioKey,
        ...(plan.liveTopic ? { liveTopic: plan.liveTopic } : {}),
        ...(plan.relationshipThreadId ? { relationshipThreadId: plan.relationshipThreadId } : {}),
        ...(plan.relationshipThreadEventId
          ? { relationshipThreadEventId: plan.relationshipThreadEventId }
          : {}),
        ...(liveAudience
          ? {
              liveAllianceThread: true,
              liveAllianceAudienceIds: liveAudience.memberIds,
            }
          : {}),
        ...(isCriticalEventScenario(plan)
          ? {
              dedupeGroup: [
                'decision',
                scenarioKey,
                week,
                context.lohId ?? '',
                context.posWinnerId ?? '',
                [...(context.nomineeIds ?? [])].sort().join(','),
              ].join(':'),
            }
          : {}),
        ...(plan.provocateurRole
          ? {
              source: 'season_provocateur',
              seasonProvocateur: true,
              provocateurStyle: plan.provocateurRole.style,
              provocateurCause: plan.provocateurRole.cause,
              provocateurEscalation: plan.provocateurRole.escalation,
            }
          : {}),
        ...(interactionType === 'alliance_proposal'
          ? {
              personalPactPlan:
                'I want us to share strategic reads and warn each other when plans shift. We would discuss a target before treating it as a shared decision.',
            }
          : {}),
        ...(plan.allianceId
          ? {
              dedupeGroup: `alliance_strategy:${plan.allianceId}:${plan.scenarioKey}`,
              ...(plan.allianceGroupHuddle
                ? {
                    allianceDecisionKey: [
                      plan.allianceId,
                      plan.allianceStrategyKind ?? 'STRATEGY',
                      week,
                      plan.allianceStrategyKind === 'NOMINATION'
                        ? `plan:${plan.lohNominationPlanContext?.revision ?? 1}:${context.isDoubleEviction === true}`
                        : `block:${[...(context.nomineeIds ?? [])].sort().join(',')}:${context.gameState?.posWinnerId ?? ''}`,
                    ].join(':'),
                  }
                : {}),
            }
          : {}),
        ...(plan.relationshipIntent ? { relationshipIntent: plan.relationshipIntent } : {}),
        ...(plan.relationshipBeatId ? { relationshipBeatId: plan.relationshipBeatId } : {}),
        variantFamilyId: intelLead ? INCOMING_INTEL_LEAD : textResult.variantFamilyId,
        variantId: intelLead?.fact.id ?? textResult.variantId,
        actorStatus: actor.status,
        subjectId: subject?.id,
        ...(subjectName ? { subjectName } : {}),
        ...(plan.secondarySubjectId ? { secondarySubjectId: plan.secondarySubjectId } : {}),
        ...(secondarySubjectName ? { secondarySubjectName } : {}),
        ...(plan.allianceId ? { allianceId: plan.allianceId } : {}),
        ...(plan.allianceStrategyKind ? { allianceStrategyKind: plan.allianceStrategyKind } : {}),
        ...(plan.allianceGroupMemberIds
          ? { allianceGroupMemberIds: plan.allianceGroupMemberIds }
          : {}),
        ...(plan.allianceGroupHuddle ? { allianceGroupHuddle: true, groupScene: true } : {}),
        ...(plan.allianceMemberTargetPreferences
          ? { allianceMemberTargetPreferences: plan.allianceMemberTargetPreferences }
          : {}),
        ...(plan.allianceMemberFallbackPreferences
          ? { allianceMemberFallbackPreferences: plan.allianceMemberFallbackPreferences }
          : {}),
        ...(plan.lohNominationPlanContext
          ? {
              lohNominationPlanSnapshot: {
                week: plan.lohNominationPlanContext.week,
                lohId: plan.lohNominationPlanContext.lohId,
                revision: plan.lohNominationPlanContext.revision,
              },
            }
          : {}),
        ...(intelLead
          ? {
              intelFactId: intelLead.fact.id,
              intelConfidence: intelLead.belief.confidence,
              intelSourceChain: intelLead.belief.sourceChain,
              evidence: intelLead.belief.confidence >= 0.64 ? 'credible' : 'weak',
              truth: 'uncertain',
            }
          : {}),
        nominationBlockIds: [...(context.nomineeIds ?? [])].sort(),
        nomineeIds: context.nomineeIds ?? [],
        nomineeNames: (context.nomineeIds ?? []).map((nomineeId) =>
          getPlayerName(context, nomineeId, nomineeId)
        ),
        ...(plan.scenarioKey === 'loh_consults_safety_holder'
          ? getLohSafetyPreference(actor.id, context)
          : {}),
      },
    })

    const priority = getIncomingInteractionPriority(interaction.type, scenarioKey)
    logIncomingInteractionDecision(store.dispatch, {
      stage: 'generation',
      reason: 'generated',
      actorId: actor.id,
      interactionId: interaction.id,
      type: interaction.type,
      priority,
      week,
      phase,
      detail:
        decision.score !== undefined
          ? `score=${decision.score.toFixed(3)};scenario=${scenarioKey}`
          : `scenario=${scenarioKey}`,
    })
    const mustDeliverConsultationNow =
      plan.scenarioKey === 'loh_consults_safety_holder' ||
      (usesLiveSocialProgression(context.gameState) &&
        (plan.allianceGroupHuddle || plan.scenarioKey === LIVE_SAFETY_EFFORT_OFFER))
    const candidateDedupeReason = getInteractionDedupeReason({
      interaction,
      priority,
      pendingInteractions,
      week,
    })
    const allianceDecisionKey = interaction.payload?.allianceDecisionKey
    const duplicateAllianceDecision =
      typeof allianceDecisionKey === 'string' &&
      pendingInteractions.some(
        (entry) => entry.payload?.allianceDecisionKey === allianceDecisionKey
      )
    const dedupeReason = duplicateAllianceDecision
      ? 'deduped_alliance_decision'
      : mustDeliverConsultationNow && candidateDedupeReason !== 'deduped_same_scenario'
        ? null
        : candidateDedupeReason
    if (dedupeReason) {
      logIncomingInteractionDecision(store.dispatch, {
        stage: 'deduped',
        reason: dedupeReason,
        interactionId: interaction.id,
        actorId: interaction.fromId,
        type: interaction.type,
        priority,
        week,
        phase,
      })
      continue
    }

    const slot = mustDeliverConsultationNow
      ? {
          scheduledForWeek: week,
          scheduledForPhase: phase,
          deliveryReason: 'critical_consultation',
        }
      : assignDeliverySlot({
          phase,
          week,
          priority,
          slotCounts,
          visibleActiveCount,
          interaction,
          deliveryConfigOverride: context.voxPopuliActive
            ? { maxActiveVisible: 7, maxMajorActiveVisible: 7, maxDeliveredPerPhase: 3 }
            : undefined,
        })
    if (!slot) {
      const dropReason =
        visibleActiveCount >=
        (context.voxPopuliActive
          ? 7
          : socialConfig.incomingInteractionDeliveryConfig.maxActiveVisible)
          ? 'blocked_by_visible_cap'
          : 'blocked_by_delivery_cap'
      logIncomingInteractionDecision(store.dispatch, {
        stage: 'dropped',
        reason: dropReason,
        interactionId: interaction.id,
        actorId: interaction.fromId,
        type: interaction.type,
        priority,
        week,
        phase,
      })
      continue
    }

    logIncomingInteractionDecision(store.dispatch, {
      stage: 'scheduling',
      reason:
        slot.scheduledForWeek === week && slot.scheduledForPhase === phase
          ? 'scheduled_for_current_phase'
          : 'scheduled_for_future_phase',
      interactionId: interaction.id,
      actorId: interaction.fromId,
      type: interaction.type,
      priority,
      week,
      phase,
      scheduledForWeek: slot.scheduledForWeek,
      scheduledForPhase: slot.scheduledForPhase,
      detail: `${slot.deliveryReason ?? 'unknown'};scenario=${scenarioKey}`,
    })

    if (plan.relationshipBeatId && context.reality) {
      const draft = createDraft(context.reality)
      const reserved = reserveRelationshipBeat(draft, plan.relationshipBeatId)
      const domain = finishDraft(draft)
      if (!reserved) continue
      context.reality = domain
      store.dispatch(commitRealityDomainUpdate({ domain, changedRelationshipPairs: [] }))
    }

    if (plan.provocateurRole && context.reality) {
      const draft = createDraft(context.reality)
      const conflict = registerProvocateurConflict(draft, {
        actorId: actor.id,
        targetId: playerId,
        at: { day: week, phase },
        cause: plan.provocateurRole.cause,
      })
      const domain = finishDraft(draft)
      if (conflict) {
        context.reality = domain
        store.dispatch(
          commitRealityDomainUpdate({
            domain,
            changedRelationshipPairs: conflict.changedRelationshipPairs,
          })
        )
      }
    }

    store.dispatch(
      scheduleIncomingInteraction({
        interaction,
        priority,
        scheduledAt: Date.now(),
        scheduledForWeek: slot.scheduledForWeek,
        scheduledForPhase: slot.scheduledForPhase,
        deliveryReason: slot.deliveryReason,
      })
    )

    if (plan.provocateurRole) {
      store.dispatch(recordSeasonProvocateurScene({ actorId: actor.id, day: week }))
    }

    pendingInteractions.unshift(interaction)
    generatedThisCheckpoint += 1
  }
}

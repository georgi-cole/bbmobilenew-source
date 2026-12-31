import type { LiveConversationIntent, LiveConversationMoves } from './conversationTypes'
import type { SafetyDecisionReason } from '../../ai/safetyDecision'
import type { LohDecisionStage } from '../../social/lohReplacementWindow'
import type { PublishedResult } from '../../types/publishedResult'
import type { HousemateMood } from '../../social/housemateCharacter'

export const MAX_LIVE_PUBLISHED_RESULTS = 16

/** Shared transport for the opt-in, loopback full-season playtest. No credentials in saves. */
export type LiveSeasonProvider = 'gemini' | 'openai'
export type LiveSeasonRequestKind = 'chat' | 'initiative'

export const LIVE_SEASON_TEST_POLICY = Object.freeze({
  dailyReplies: 30,
  freeChatInteractions: 5,
  dailyConfessionalReplies: 5,
  seasonRequests: 200,
  dailyInitiatives: 1,
  maxTextCharacters: 800,
  maxInputBytes: 24_000,
  maxRequestBytes: 48_000,
  maxOutputTokens: 480,
  reservationMicroEur: 20_000,
  globalLimitMicroEur: 600_000,
  requestsPerMinute: 15,
})

export const LIVE_VIP_REPLIES_PER_UTC_DAY = 90
export const LIVE_REPLY_AD_REWARD = 3

export function getVipGameDayReplyLimit(activeHousemates: number) {
  if (activeHousemates >= 8) return 22
  if (activeHousemates >= 5) return 18
  return 15
}

export interface LiveSeasonCastMember {
  id: string
  name: string
  status: string
  isHuman: boolean
  sex?: string
  combinedTwins?: boolean
}

export interface LiveSeasonIncomingOrigin {
  kind: string
  scenarioKey?: string
  purpose?: 'protection' | 'warning' | 'strategy' | 'intel' | 'relationship'
  subjectId?: string
  basis?: 'risk_read' | 'public_nomination' | 'witnessed_campaign' | 'confidential_campaign'
  sourceId?: string
}

export interface LiveSeasonIncomingTopic extends LiveSeasonIncomingOrigin {
  requestId: string
  openedAfterRequestId?: string
  day: number
  phase: string
  text: string
  status: 'open' | 'resolved' | 'recorded'
  detail?: string
}

export interface LiveNominationRules {
  automaticNomineeId?: string
  opening?: { slots: number; allChoicesRequired: boolean }
  forcedOwnNomineeIds?: string[]
  publicSavedId?: string
  finalFourSafetyDecides?: true
}

export type LiveExpansionRules =
  | {
      format: 'vox'
      finalFour: boolean
      immunityId?: string
      automaticNomineeId?: string
      finaleStage?: 'showcase' | 'ready' | 'recap' | 'final_vote'
    }
  | { format: 'cupid'; pairs: [string, string][] }
  | { format: 'cupid_broken' }

export interface LiveSeasonContext {
  seasonId: string
  day: number
  phase: string
  language: 'bg' | 'en'
  humanId: string
  humanActive: boolean
  gameOver: boolean
  /** Mirrors the ordinary social module's active/ceremony availability. */
  socialAvailable?: boolean
  /** Actor-scoped canonical revision, independent of message relevance selection. */
  socialRevision?: string
  /** One selected NPC speaks to this original, currently active group audience. */
  alliance?: { id: string; name: string; memberIds: string[] }
  /** Move shapes from the current game. Payment and availability are checked again on execution. */
  moves?: LiveConversationMoves
  cast: LiveSeasonCastMember[]
  activeIds: string[]
  lohId: string | null
  nominationStage?: LohDecisionStage
  nominationRules?: LiveNominationRules
  expansionRules?: LiveExpansionRules
  publishedResults?: PublishedResult[]
  housemateMood?: HousemateMood
  nomineeIds: string[]
  safetyWinnerId: string | null
  safetySavedId: string | null
  immuneIds: string[]
  juryIds: string[]
  finalistIds: string[]
  twinsPublic: boolean
  publicVote: boolean
  coLohIds?: string[]
  specialSafety?: 'vip' | 'diamond' | 'coup' | 'spotlight' | null
  doubleEviction?: boolean
  actor: {
    id: string
    allies: string[]
    relationships: Array<{
      targetId: string
      label: string
      warmth: number
      trust: number
      loyalty: number
      respect: number
      suspicion: number
      resentment: number
      familiarity: number
    }>
    beliefs: Array<{
      kind: string
      about: string[]
      value: string | number | boolean | null
      confidence: number
      status: string
    }>
    promises: Array<{
      kind: string
      promisorId: string
      beneficiaryIds: string[]
      status: string
      id?: string
      terms?: Record<string, string | number | boolean>
      deadline?: { day: number; phase: string }
    }>
    events: Array<{
      day: number
      phase: string
      kind: string
      actorId: string
      targetIds: string[]
      outcome: string
      detail?: string
      incidentId?: string
      allianceStrategy?: {
        agenda: string
        targetIds: string[]
        fallbackTargetIds: string[]
        recommendations: Array<{ advisorId: string; targetIds: string[] }>
      }
      safetySaveChoices?: Array<{ targetId: string; reason: SafetyDecisionReason }>
    }>
    memories: Array<{
      day: number
      kind: string
      actorId: string
      targetIds: string[]
      source: string
      confidence: number
      detail?: string
    }>
    ownNominationPlan?: {
      revision: number
      status: string
      strategy: 'direct' | 'backdoor'
      nomineeIds: string[]
      targetId: string
      replacementId: string | null
      pawnIds: string[]
    }
    listenerDisclosure?: {
      outcome: 'undisclosed' | 'truthful' | 'partial' | 'vague' | 'false'
      targetId: string | null
      askCount: number
    }
    incomingTopic?: LiveSeasonIncomingTopic
    ownPacts?: Array<{ partnerId: string; knownToListener: boolean }>
    incomingOffers?: Array<{
      id: string
      kind: string
      text: string
      choices: Array<{ id: string; label: string }>
      deadline?: { day: number; phase: string }
    }>
    sharedAlliances?: Array<{
      id: string
      name: string
      kind: string
      status: string
      memberIds: string[]
      leaderId?: string
      coLeaderId?: string
    }>
    /** Only groups named by the human in an invitation to this private chat partner. */
    namedInvitationGroups?: Array<{ id: string; name: string }>
    allianceOffers?: Array<{
      id: string
      kind: string
      name?: string
      allianceId?: string
      candidateId?: string
      memberIds: string[]
      purpose: string
      deadline: { day: number; phase: string }
      proposerId?: string
      availableActions?: string[]
    }>
    canonicalConversation?: Array<{
      requestId: string
      day: number
      phase: string
      userText?: string
      reply: string
      status: string
      speakerId?: string
      powerDecision?: { kind: 'nomination' | 'safety'; current: boolean }
      allianceId?: string
      audienceIds?: string[]
    }>
    tasks?: Array<{
      id: string
      contactId: string
      topic: string
      status: string
      result?: string
    }>
    boundaries?: Array<{ kind: string; targetId: string }>
    objectives?: Array<{ kind: string; targetId: string; detail?: string }>
  }
}

export interface LiveSeasonReplyEffect {
  warmth: number
  trust: number
  respect: number
  suspicion: number
}

export interface LiveSeasonReplyReceipt {
  requestId: string
  seasonId: string
  day: number
  phase: string
  targetId: string
  contextKey: string
  kind: LiveSeasonRequestKind
  text: string
  effect: LiveSeasonReplyEffect
  /** Hosted VIP turn charged through the game's Social Energy wallet on delivery. */
  socialEnergyCost?: 1
  /** Opening slate explicitly disclosed by the game to this turn's audience. */
  disclosedNomineeIds?: string[]
  intent?: LiveConversationIntent
  allianceId?: string
  audienceIds?: string[]
}

export interface LiveSeasonMessage {
  id: string
  requestId: string
  targetId: string
  role: 'user' | 'assistant'
  text: string
  day: number
  phase: string
  kind: LiveSeasonRequestKind
  createdAt?: number
  allianceId?: string
  audienceIds?: string[]
}

export interface LiveSeasonStatus {
  seasonId: string
  csrfToken: string
  available: boolean
  directedConversationMoves?: true
  publishedResultsVersion?: 1
  expansionRulesVersion?: 1
  reason?: string
  provider: LiveSeasonProvider | 'local'
  model: string
  configured: boolean
  managedConnection?: boolean
  verified: boolean
  credentialStorageAvailable?: boolean
  credentialRemembered?: boolean
  messages: LiveSeasonMessage[]
  limit: {
    dailyReplies: number
    deliveredReplies: number
    remainingReplies: number
    socialEnergy?: { freeRepliesRemaining: number }
    vipReplies?: {
      gameDayRemaining: number
      utcDayRemaining: number
      utcDayResetsAt: number
      canEarnAdReward?: boolean
    }
    confessionalPower?: {
      daily: number
      remaining: number
      period?: 'day' | 'season'
      available?: boolean
      reason?: string
    }
    seasonRequests: number
    seasonRequestLimit: number
    committedMicroEur: number
    seasonLimitMicroEur: number
    globalCommittedMicroEur: number
    globalLimitMicroEur: number
  }
  cooldownUntil?: number
  budgetResetsAt?: number
}

export interface LiveSeasonChatRequest {
  requestId: string
  kind: LiveSeasonRequestKind
  text: string
  context: LiveSeasonContext
}

export interface LiveSeasonChatResponse {
  status: 'ok' | 'rejected' | 'fallback'
  reason?: string
  chat: LiveSeasonStatus
  receipt?: LiveSeasonReplyReceipt
}

export interface LiveSeasonConfessionalRequest {
  requestId: string
  kind: 'confessional'
  text: string
  context: {
    seasonId: string
    day: number
    phase: string
    playerName: string
    activeHousemates?: number
    history: Array<{ role: 'user' | 'bb'; text: string }>
    facts: string[]
  }
}

export type LiveSeasonConfessionalResponse = Omit<LiveSeasonChatResponse, 'receipt'> & {
  confessionalReply?: string
}

/** Voice a quick choice that has already been resolved by the game's rules. */
export interface LiveSeasonIncomingReplyRequest {
  requestId: string
  kind: 'incoming_reply'
  text: string
  context: {
    seasonId: string
    day: number
    phase: string
    language: 'bg' | 'en'
    activeHousemates?: number
    actorId: string
    actorName: string
    opening: string
    outcome: string
  }
}

/** Dialogue follows ordinary Social availability; actions retain their phase-specific gates. */
const LIVE_CONVERSATION_PHASES = new Set([
  'season_start',
  'week_start',
  'loh_comp_announcement',
  'loh_comp',
  'loh_results',
  'democracia_vote',
  'democracia_results',
  'social_1',
  'nominations',
  'nomination_results',
  'pre_veto_public_save',
  'pos_comp_announcement',
  'pos_comp',
  'pos_results',
  'pos_ceremony',
  'pos_ceremony_results',
  'social_2',
  'live_vote',
  'eviction_results',
  'week_end',
  'final4_eviction',
  'final3',
  'final3_comp1',
  'final3_comp1_minigame',
  'final3_comp2',
  'final3_comp2_minigame',
  'final3_comp3',
  'final3_comp3_minigame',
  'final3_decision',
])
export function isLiveSeasonChatPhase(phase: string): boolean {
  return LIVE_CONVERSATION_PHASES.has(phase)
}

const LIVE_PUBLIC_NOMINATION_PHASES = new Set([
  'nomination_results',
  'pre_veto_public_save',
  'pos_comp_announcement',
  'pos_comp',
  'pos_results',
  'pos_ceremony',
  'pos_ceremony_results',
  'social_2',
  'live_vote',
  'eviction_results',
  'week_end',
  'final4_eviction',
])

export function hasLivePublicNominationResult(phase: string): boolean {
  return LIVE_PUBLIC_NOMINATION_PHASES.has(phase)
}

export function liveRevealedNomineeIds(context: LiveSeasonContext): string[] {
  const awaitingBlock = context.phase === 'nomination_results' && !context.nomineeIds.length
  if (
    !awaitingBlock &&
    (hasLivePublicNominationResult(context.phase) || context.phase === 'final3_decision')
  ) {
    return context.nomineeIds
  }
  const expansion = context.expansionRules
  return expansion?.format === 'vox' && expansion.automaticNomineeId
    ? [expansion.automaticNomineeId]
    : []
}

/** Exact public decision scope; no hashing collisions or browser/server clocks involved. */
export function getLiveSeasonContextKey(
  context: LiveSeasonContext,
  includeMissingNominationRules = false
): string {
  return JSON.stringify([
    context.seasonId,
    context.day,
    context.phase,
    context.humanId,
    context.humanActive,
    context.gameOver,
    context.actor.id,
    context.activeIds,
    context.lohId,
    context.nomineeIds,
    // Installed clients that omit the new facts expect the original field positions.
    ...(context.nominationRules || includeMissingNominationRules
      ? [context.nominationRules ?? null]
      : []),
    context.safetyWinnerId,
    context.safetySavedId,
    context.immuneIds,
    context.juryIds,
    context.finalistIds,
    context.twinsPublic,
    context.publicVote,
    context.coLohIds ?? [],
    context.specialSafety ?? null,
    context.doubleEviction ?? false,
    context.socialAvailable ?? true,
    context.socialRevision ?? JSON.stringify(context.actor),
    context.alliance
      ? [context.alliance.id, context.alliance.name, [...context.alliance.memberIds].sort()]
      : null,
    ...(context.publishedResults?.length
      ? [
          context.publishedResults.map((result) => [
            result.id,
            result.day,
            result.phase,
            result.kind,
            result.actorIds,
            result.targetIds,
            result.holderIds ?? [],
            result.lastPlaceId ?? null,
            result.contestPart ?? null,
          ]),
        ]
      : []),
    ...(context.expansionRules ? [Object.entries(context.expansionRules).sort()] : []),
  ])
}

/** Accept receipts issued during the rollout that inserted a slot for absent rules. */
export function matchesLiveSeasonContextKey(context: LiveSeasonContext, key: string): boolean {
  return (
    key === getLiveSeasonContextKey(context) ||
    (context.nominationRules === undefined && key === getLiveSeasonContextKey(context, true))
  )
}

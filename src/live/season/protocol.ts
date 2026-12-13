/** Shared transport for the opt-in, loopback full-season playtest. No credentials in saves. */
export type LiveSeasonProvider = 'gemini' | 'openai'
export type LiveSeasonRequestKind = 'chat' | 'initiative'

export const LIVE_SEASON_TEST_POLICY = Object.freeze({
  dailyReplies: 30,
  seasonRequests: 200,
  dailyInitiatives: 1,
  maxTextCharacters: 800,
  maxInputBytes: 24_000,
  maxOutputTokens: 480,
  reservationMicroEur: 20_000,
  globalLimitMicroEur: 600_000,
  requestsPerMinute: 15,
})

export interface LiveSeasonCastMember {
  id: string
  name: string
  status: string
  isHuman: boolean
  sex?: string
  combinedTwins?: boolean
}

export interface LiveSeasonContext {
  seasonId: string
  day: number
  phase: string
  language: 'bg' | 'en'
  humanId: string
  humanActive: boolean
  gameOver: boolean
  cast: LiveSeasonCastMember[]
  activeIds: string[]
  lohId: string | null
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
    }>
    events: Array<{
      day: number
      phase: string
      kind: string
      actorId: string
      targetIds: string[]
      outcome: string
    }>
    memories: Array<{
      day: number
      kind: string
      actorId: string
      targetIds: string[]
      source: string
      confidence: number
    }>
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
}

export interface LiveSeasonStatus {
  seasonId: string
  csrfToken: string
  available: boolean
  reason?: string
  provider: LiveSeasonProvider
  model: string
  configured: boolean
  verified: boolean
  messages: LiveSeasonMessage[]
  limit: {
    dailyReplies: number
    deliveredReplies: number
    remainingReplies: number
    seasonRequests: number
    seasonRequestLimit: number
    committedMicroEur: number
    seasonLimitMicroEur: number
    globalCommittedMicroEur: number
    globalLimitMicroEur: number
  }
  cooldownUntil?: number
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

/** Chat is possible between competitions/ceremonies, including the last strategic decision. */
export function isLiveSeasonChatPhase(phase: string): boolean {
  return ['social_1', 'social_2', 'final3', 'final3_decision'].includes(phase)
}

/** Exact public decision scope; no hashing collisions or browser/server clocks involved. */
export function getLiveSeasonContextKey(context: LiveSeasonContext): string {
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
  ])
}

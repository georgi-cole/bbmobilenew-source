// Keep this wire contract independent of the server module graph. Its two-way
// compatibility with LiveSeasonView is checked in the Node LIVE test suite.
type PreviewSafetyPhase =
  | 'nomination_results'
  | 'pos_comp_announcement'
  | 'pos_comp'
  | 'pos_results'
  | 'pos_ceremony'
  | 'pos_ceremony_results'
  | 'social_2'

interface PreviewSafetyBroadcast {
  id: string
  text: string
  type: 'game' | 'social'
  phase: 'nominations' | PreviewSafetyPhase
  templateId: string
  resolved?: boolean
}

interface PreviewVotingBroadcast extends Omit<PreviewSafetyBroadcast, 'phase'> {
  phase: PreviewSafetyBroadcast['phase'] | 'live_vote' | 'eviction_results'
}

/** The complete public gameplay DTO; it contains no canonical private state. */
export interface PreviewSeasonView {
  seasonId: string
  revision: number
  controllerMode: 'LIVE_AI' | 'SIMULATED_ONLINE' | 'SIMULATED_LOCAL'
  day: number
  phase: string
  socialWindow: {
    id: string
    status: 'OPEN' | 'CLOSED'
    weekendsEnabled: false
    handoff?: { nextPhase: 'nominations'; requiresGameAdapter: true }
  }
  player: {
    id: string
    resources: { energy: number; influence: number; info: number }
  }
  activeActorIds: string[]
  nominations?: {
    lohId: string
    nomineeIds: string[]
    awaitingYourNominations: boolean
    eligibleNomineeIds: string[]
    requiredNomineeCount: 2
    broadcasts: Array<{
      id: string
      text: string
      type: 'game'
      phase: 'nominations' | 'nomination_results'
      templateId: 'nominations.preparing' | 'nominations.choose' | 'nominations.locked'
      resolved?: boolean
    }>
  }
  safety?: {
    lohId: string
    nomineeIds: string[]
    posWinnerId: string | null
    savedIds: string[]
    awaitingYourSafetyDecision: boolean
    awaitingYourSafetySave: boolean
    awaitingYourReplacement: boolean
    eligibleSaveTargetIds: string[]
    eligibleReplacementIds: string[]
    broadcasts: PreviewSafetyBroadcast[]
    competition: {
      id: string
      minigameKey: 'rockPaperScissors'
      phase: 'wager' | 'duel-reveal' | 'showdown' | 'showdown-reveal' | 'finished'
      wave: number
      pairs: string[][]
      bankrolls: Record<string, number>
      lives: Record<string, number>
      wins: Record<string, number>
      losses: Record<string, number>
      results: Array<{
        pair: string[]
        hands: Array<'rock' | 'paper' | 'scissors'>
        winner: string | null
        loser: string | null
        wagers: Record<string, number>
        bankrollChanges: Record<string, number>
        lifePurchases: Record<string, boolean>
        loot: number
        knockout: boolean
      }>
      champion: string | null
      standings: string[][]
      awaitingYourChoice: boolean
      canAdvance: boolean
      canBuyLife: boolean
      wagerLimits: { min: number; max: number } | null
    } | null
  }
  voting?: {
    lohId: string
    nomineeIds: string[]
    awaitingYourVote: boolean
    eligibleVoteTargetIds: string[]
    yourVote: string | null
    counts: Record<string, number> | null
    pendingEviction: { evicteeId: string; message: string } | null
    evictedId: string | null
    playerEliminated: boolean
    complete: boolean
    broadcasts: PreviewVotingBroadcast[]
    voteSummary: { text: string; type: 'vote'; phase: 'eviction_results' } | null
  }
  dayCycle?: {
    day: 1 | 2
    completedDay: 1 | null
    previousLohId: string | null
    lohId: string | null
    activeActorIds: string[]
    evictedId: string
    playerEliminated: boolean
    canAdvance: boolean
    complete: boolean
    pulseChronicles: Array<{
      day: number
      episodeKey?: string
      episodeLabel?: string
      title: string
      paragraphs: string[]
      note: string
      complete: boolean
    }>
    broadcasts: Array<
      Omit<PreviewVotingBroadcast, 'phase'> & {
        phase: PreviewVotingBroadcast['phase'] | 'week_end' | 'week_start'
        day?: 1 | 2
      }
    >
  }
}

/** Player-facing local preview DTOs. No provider key or canonical domain belongs here. */
export interface PreviewChatMessage {
  id: string
  role: 'user' | 'assistant'
  targetId: string
  text: string
}

export type PreviewChatProvider = 'openai' | 'gemini'

export interface PreviewChatStatus {
  available: boolean
  reason?: string
  verified?: boolean
  provider?: PreviewChatProvider
  model?: string
  messages: PreviewChatMessage[]
  limit?: {
    dailyReplies: number
    deliveredReplies: number
    remainingReplies: number
    previewLimitMicroEur: number
    committedMicroEur: number
    globalCommittedMicroEur?: number
    globalPreviewLimitMicroEur?: number
    reservationMicroEur: number
  }
  readOnlyDialogue?: boolean
}

export type PreviewScenario = 'ai-loh' | 'human-loh' | 'human-out'

export interface PreviewSession {
  view: PreviewSeasonView
  cast: Array<{ id: string; name: string; portraitUrl?: string }>
  csrfToken: string
  scenario: PreviewScenario
  chat: PreviewChatStatus
  lastReceipt?: {
    type?: string
    requestId?: string
    actionId?: string
    outcome?: string
    targetId?: string
  }
}

export type PreviewOperation =
  | 'act'
  | 'closeWindow'
  | 'advance'
  | 'nominate'
  | 'beginSafety'
  | 'competition'
  | 'safetyDecision'
  | 'beginVoting'
  | 'vote'
  | 'confirmEviction'
  | 'beginDayCycle'

export interface PreviewResponse {
  status: string
  reason?: string
  view?: PreviewSeasonView
  chat?: PreviewChatStatus
  reply?: string
  receipt?: PreviewSession['lastReceipt']
}

export interface PreviewPendingRequest {
  kind: 'command' | 'chat'
  body:
    | {
        seasonId: string
        operation: PreviewOperation
        command: Record<string, unknown> & { requestId: string; expectedRevision: number }
      }
    | {
        seasonId: string
        requestId: string
        expectedRevision: number
        targetId: string
        text: string
      }
}

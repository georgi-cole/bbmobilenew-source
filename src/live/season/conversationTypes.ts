export const LIVE_CONVERSATION_SYSTEM_SPEAKER = 'the-big-eye'

/** Shared, data-only commands. Every command is revalidated by the normal game rules. */
export interface LiveConversationIntent {
  kind: 'social' | 'incoming' | 'alliance' | 'vote_commitment' | 'investigate'
  actionId?: string
  subjectId?: string
  participantIds?: string[]
  interactionId?: string
  choiceId?: string
  allianceId?: string
  /** Existing group to leave when accepting an invitation at the membership cap. */
  leaveAllianceId?: string
  name?: string
  untilDay?: number
}

export interface LiveConversationEntry {
  id: string
  requestId: string
  targetId: string
  /** Missing for a private conversation; audience is captured when a group turn is accepted. */
  allianceId?: string
  audienceIds?: string[]
  day: number
  phase: string
  createdAt: number
  source: 'ai' | 'guided' | 'task'
  userText?: string
  reply: string
  replySpeaker?: 'system' | 'housemate'
  status: 'completed' | 'declined' | 'pending' | 'unavailable' | 'stale'
  intent?: LiveConversationIntent
  /** Canonical decision identity for free repeats of a completed plan inquiry. */
  decisionKey?: string
}

/** Older saves can still identify command and validation notices by their outcome. */
export function isLiveConversationSystemReply(entry: LiveConversationEntry): boolean {
  if (entry.replySpeaker) return entry.replySpeaker === 'system'
  return (
    entry.status === 'stale' ||
    /^This action requires a different role holder[.!]?$/i.test(entry.reply.trim()) ||
    (entry.status === 'unavailable' && entry.source !== 'task') ||
    entry.intent?.kind === 'alliance' ||
    entry.intent?.kind === 'vote_commitment'
  )
}

export interface LiveConversationChoice {
  id: string
  label: string
  intent: LiveConversationIntent
  costs?: { energy: number; influence: number; info: number }
  disabled?: boolean
  reason?: string
}

export interface LiveConversationCommand {
  requestId: string
  seasonId: string
  targetId: string
  allianceId?: string
  audienceIds?: string[]
  day: number
  phase: string
  source: 'ai' | 'guided'
  userText?: string
  intent: LiveConversationIntent
}

export interface LiveConversationTask {
  id: string
  requesterId: string
  actorId: string
  contactId: string
  topic: 'nomination_plan' | 'safety_plan'
  day: number
  phase: string
  status: 'scheduled' | 'reported' | 'failed' | 'expired'
  /** Decision the contact held when this request/report was made. */
  decisionKey?: string
  result?: string
}

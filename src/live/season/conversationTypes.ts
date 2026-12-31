import type { LiveSeasonIncomingOrigin } from './protocol'

export const LIVE_CONVERSATION_SYSTEM_SPEAKER = 'the-big-eye'

/** Proposals may select these existing rules, never dispatch an arbitrary Redux action. */
export const LIVE_CONVERSATION_SOCIAL_ACTIONS = [
  'compliment',
  'reassure',
  'whisper',
  'share_personal_story',
  'build_quiet_bond',
  'apologize',
  'repair_bond',
  'ask_loh_target',
  'ask_safety_plan',
  'ask_why_nominated',
  'ask_nomination_advice',
  'ask_player_opinion',
  'pitch_target',
  'suggest_replacement',
  'ask_use_safety',
  'ask_hold_safety',
  'rally_votes_against',
  'warn_about_danger',
  'warn_about_player',
  'protect',
  'proposeAlliance',
  'consult_alliance',
  'ride_or_die',
  'share_intel',
  'trade_secrets',
  'break_alliance',
] as const

/** Null uses the current interlocutor. A list requires one of those subject IDs. */
export type LiveMoveSubjects = Record<string, string[] | null>

export interface LiveConversationMoves {
  social: LiveMoveSubjects
  alliances: Record<string, LiveMoveSubjects>
  incoming?: Record<string, string[]>
  pact: boolean
  found: boolean
  sponsorGroup?: boolean
  voteTargets: string[]
  investigationContacts: string[]
  nominationLobbyContacts?: string[]
  confirmAllianceLeave?: boolean
  reportContacts: string[]
}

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

/** Use the private channel to address its housemate, independently of names echoed by the model. */
export function normalizeLivePrivateIntent(
  intent: LiveConversationIntent,
  humanId: string,
  targetId: string | undefined,
  message: string
): LiveConversationIntent {
  if (!targetId || intent.untilDay !== undefined) return intent
  if (
    intent.kind === 'social' &&
    (intent.actionId === 'ask_loh_target' || intent.actionId === 'ask_safety_plan')
  )
    return { kind: 'social', actionId: intent.actionId }

  if (intent.leaveAllianceId || intent.interactionId || intent.choiceId) return intent
  const pair = new Set([humanId, targetId])
  const roster = new Set(intent.participantIds)
  if ([...roster].some((id) => !pair.has(id)) || (intent.subjectId && !pair.has(intent.subjectId)))
    return intent
  const personalPact =
    intent.kind === 'alliance' && intent.actionId === 'pact' && !intent.allianceId
  const legacyFounding =
    intent.kind === 'alliance' &&
    intent.actionId === 'found' &&
    roster.size === 2 &&
    !/\b(?:group alliance|group pact|trio|third member|more members)\b/iu.test(message)
  const legacyProposal =
    intent.kind === 'social' &&
    intent.actionId === 'proposeAlliance' &&
    (roster.size === 0 || roster.size === 2)
  if (personalPact || legacyFounding || legacyProposal)
    return { kind: 'alliance', actionId: 'pact' }
  return intent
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
  source: 'ai' | 'guided' | 'task' | 'incoming'
  userText?: string
  incomingChoice?: string
  reply: string
  replySpeaker?: 'system' | 'housemate'
  incomingOrigin?: LiveSeasonIncomingOrigin
  confirmAllianceLeave?: true
  /** The replying housemate liked the player's message during this turn. */
  likedByHousemate?: true
  status: 'completed' | 'declined' | 'pending' | 'unavailable' | 'stale'
  intent?: LiveConversationIntent
  /** Canonical price for an action that can be retried after a recharge. */
  requiredResources?: { energy: number; influence: number; info: number }
  /** Canonical decision identity for free repeats of a completed plan inquiry. */
  decisionKey?: string
  /** Opening slate the housemate actually told this audience about. */
  disclosedNomineeIds?: string[]
}

export const LIVE_INCOMING_ENTRY_PREFIX = 'live-incoming:'
export const LIVE_INCOMING_CHOICE_PREFIX = 'Incoming choice: '

export function liveIncomingChoice(entry: LiveConversationEntry): string | undefined {
  if (entry.incomingChoice) return entry.incomingChoice
  // Saved quick replies stored the menu label as userText, even after voicing.
  if (entry.source === 'incoming' || entry.requestId.startsWith(LIVE_INCOMING_ENTRY_PREFIX)) {
    return entry.userText
  }
  return undefined
}

/** Use the source of the response, including when older saves lack a speaker. */
export function isLiveConversationSystemReply(entry: LiveConversationEntry): boolean {
  if (entry.replySpeaker) return entry.replySpeaker === 'system'
  return (
    entry.status === 'stale' ||
    /^This action requires a different role holder[.!]?$/i.test(entry.reply.trim()) ||
    (entry.status === 'unavailable' && entry.source !== 'task') ||
    (entry.intent?.kind === 'social' &&
      !['ask_loh_target', 'ask_safety_plan', 'pitch_target'].includes(
        entry.intent.actionId ?? ''
      )) ||
    entry.intent?.kind === 'alliance' ||
    entry.intent?.kind === 'vote_commitment'
  )
}

/** Speak canonical inquiry outcomes in character, including receipts from older saves. */
export function liveConversationReply(entry: LiveConversationEntry): string {
  if (entry.intent?.kind !== 'social' || isLiveConversationSystemReply(entry)) return entry.reply
  const reply = entry.reply.trim()
  if (entry.intent.actionId === 'ask_safety_plan') {
    if (reply.endsWith(' stayed vague and said everyone would learn the decision at the ceremony.'))
      return 'I am keeping my decision to myself until the Safety ceremony.'
    if (reply.endsWith(' said they have no real choice: they intend to use Safety on themselves.'))
      return 'I am on the block. I intend to use Safety on myself.'
    const preference =
      /^.+? has not committed to a Safety choice\. (.+?) is the nominee they seem closest to, but the ceremony will decide\.$/u.exec(
        reply
      )
    if (preference)
      return `I am closest to ${preference[1]}, but I will make my decision at the ceremony.`
    if (reply.endsWith(' You are the nominee they seem closest to, but the ceremony will decide.'))
      return 'I am closest to you out of the nominees, but I will make my decision at the ceremony.'
    if (reply.endsWith(' said they have not settled on a Safety choice.'))
      return 'I have not decided whether to use Safety yet.'
    return entry.reply
  }
  if (entry.intent.actionId !== 'ask_loh_target') return entry.reply
  if (reply.endsWith(' kept the opening nomination plan vague.'))
    return 'I am keeping my opening nominations to myself for now.'
  if (reply.endsWith(' kept the replacement plan vague.'))
    return 'I am keeping my replacement plan to myself for now.'
  if (reply.endsWith(' shut the conversation down after being asked repeatedly.'))
    return 'I have told you what I am willing to share. I am done talking about it.'
  if (reply.endsWith(' said they had already answered and became annoyed by the pressure.'))
    return 'I already gave you my answer. Please stop pressing me.'
  if (
    reply.endsWith(' kept their plan deliberately vague.') ||
    reply.endsWith(' stayed guarded and left you without a clear answer.') ||
    reply.endsWith(' stayed deliberately vague, leaving you to read the room yourself.')
  )
    return 'I would rather keep those names to myself for now.'
  return entry.reply
}

export interface LiveConversationChoice {
  id: string
  label: string
  intent: LiveConversationIntent
  costs?: { energy: number; influence: number; info: number }
  disabled?: boolean
  resourceShortfall?: boolean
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
  topic: 'nomination_plan' | 'safety_plan' | 'nomination_protection'
  day: number
  phase: string
  status: 'scheduled' | 'reported' | 'failed' | 'expired'
  /** Decision the contact held when this request/report was made. */
  decisionKey?: string
  result?: string
}

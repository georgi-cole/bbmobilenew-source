import type { LiveConversationIntent } from './conversationTypes'

/** Shared data-only allowlist; every operation still passes native governance and consent. */
export const LIVE_CONVERSATION_ALLIANCE_ACTIONS = [
  'pact',
  'found',
  'admit',
  'accept',
  'decline',
  'leave',
  'rename',
  'suggest_rename',
  'keep_name',
  'appoint',
  'transfer',
  'remove',
  'suggest_remove',
  'clear_coleader',
  'dissolve',
  'withdraw',
  'renew',
] as const

export type LiveConversationAllianceAction = (typeof LIVE_CONVERSATION_ALLIANCE_ACTIONS)[number]

/** Recover older model output that represented a private pact as a two-person group. */
export function normalizeLivePrivatePactIntent(
  intent: LiveConversationIntent,
  humanId: string,
  targetId: string | undefined,
  message: string
): LiveConversationIntent {
  if (!targetId || intent.untilDay !== undefined || intent.leaveAllianceId) return intent
  const pair = new Set([humanId, targetId])
  const roster = new Set(intent.participantIds)
  const exactPair = roster.size === 2 && [...roster].every((id) => pair.has(id))
  const legacyFounding =
    intent.kind === 'alliance' &&
    intent.actionId === 'found' &&
    exactPair &&
    !/\b(?:group alliance|group pact|trio|third member|more members)\b/iu.test(message)
  const legacyProposal =
    intent.kind === 'social' && intent.actionId === 'proposeAlliance' && (!roster.size || exactPair)
  if ((legacyFounding || legacyProposal) && (!intent.subjectId || pair.has(intent.subjectId)))
    return { kind: 'alliance', actionId: 'pact' }
  return intent
}

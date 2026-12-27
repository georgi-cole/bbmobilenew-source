/** Shared data-only allowlist; every operation still passes native governance and consent. */
export const LIVE_CONVERSATION_ALLIANCE_ACTIONS = [
  'pact',
  'sponsor_group',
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

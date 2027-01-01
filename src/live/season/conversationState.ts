import { createAction } from '@reduxjs/toolkit'
import { LIVE_INCOMING_ENTRY_PREFIX } from './conversationTypes'
import type { LiveConversationEntry, LiveConversationTask } from './conversationTypes'

export const liveIncomingEntryId = (id: string) => `${LIVE_INCOMING_ENTRY_PREFIX}${id}`

export const markLiveConversationCommandPending = createAction<{
  seasonId: string
  requestId: string
}>('game/markLiveConversationCommandPending')

export const recordLiveConversationEntry = createAction<{
  seasonId: string
  entry: LiveConversationEntry
  focusIncoming?: boolean
}>('game/recordLiveConversationEntry')

export const settleLiveAllianceDeparture = createAction<{
  seasonId: string
  requestId: string
  reply: string
}>('game/settleLiveAllianceDeparture')

export const voiceLiveIncomingEntry = createAction<{
  seasonId: string
  requestId: string
  originalReply: string
  reply: string
}>('game/voiceLiveIncomingEntry')

export const setLiveReplyLike = createAction<{
  seasonId: string
  requestId: string
  liked: boolean
}>('game/setLiveReplyLike')

export const upsertLiveConversationTask = createAction<{
  seasonId: string
  task: LiveConversationTask
}>('game/upsertLiveConversationTask')

export const adoptLiveConversationNominationTarget = createAction<{
  seasonId: string
  day: number
  lohId: string
  requesterId: string
  subjectId: string
  expectedRevision: number
  source?: 'social_review'
  spareIds?: string[]
}>('game/adoptLiveConversationNominationTarget')

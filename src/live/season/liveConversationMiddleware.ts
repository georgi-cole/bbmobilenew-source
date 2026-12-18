import type { Middleware } from '@reduxjs/toolkit'
import type { AppDispatch, RootState } from '../../store/store'
import { processLiveConversationTasks } from './tasks'
import { reconcileLiveVotePromises } from './votePromises'
import { recordLiveConversationEntry } from './conversationState'
import { shareLiveAllianceConversation } from './groupMemory'

/** Conversation work follows the normal game clock and the actual ballot. */
export const liveConversationMiddleware: Middleware = (store) => {
  const getState = () => store.getState() as RootState
  let handling = false
  return (next) => (action) => {
    if (handling) return next(action)
    const before = getState()
    if (!before.game.liveSeason?.enabled) return next(action)
    const type = (action as { type?: string })?.type
    if (type === 'game/advance') {
      handling = true
      try {
        processLiveConversationTasks(store.dispatch as AppDispatch, getState)
      } finally {
        handling = false
      }
    }
    const result = next(action)
    const after = getState()
    if (before.game !== after.game || before.social.reality !== after.social.reality) {
      handling = true
      try {
        if (
          recordLiveConversationEntry.match(action) &&
          action.payload.seasonId === after.game.gameId
        ) {
          const entry = after.game.liveSeason?.conversationEntries?.find(
            (item) => item.requestId === action.payload.entry.requestId
          )
          if (entry) shareLiveAllianceConversation(after, store.dispatch as AppDispatch, entry)
        }
        reconcileLiveVotePromises(before, getState(), store.dispatch as AppDispatch)
      } finally {
        handling = false
      }
    }
    return result
  }
}

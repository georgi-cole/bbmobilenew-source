import type { Middleware } from '@reduxjs/toolkit'
import type { AppDispatch, RootState } from '../../store/store'
import { resolveLanguagePreference } from '../../i18n/languages'
import { addTvEvent } from '../../store/gameSlice'
import { commitRealityDomainUpdate } from '../../social/socialSlice'
import { processLiveConversationTasks } from './tasks'
import { reconcileLiveVotePromises } from './votePromises'
import { recordLiveConversationEntry } from './conversationState'
import { shareLiveAllianceConversation } from './groupMemory'
import { advanceLiveHouseStories } from './houseStories'
import { houseStoryBeatText } from './houseStoryCopy'

/** Conversation work follows the normal game clock and the actual ballot. */
export const liveConversationMiddleware: Middleware = (store) => {
  const getState = () => store.getState() as RootState
  const advanceHouseStories = () => {
    const { game, social, settings } = getState()
    const update = advanceLiveHouseStories(game, social.reality)
    if (!update) return
    const { domain, changedRelationshipPairs, publicBeats } = update
    store.dispatch(commitRealityDomainUpdate({ domain, changedRelationshipPairs }))
    const bg = resolveLanguagePreference(settings.localization.language).startsWith('bg')
    const names = new Map(game.players.map(({ id, name }) => [id, name]))
    for (const beat of publicBeats) {
      store.dispatch(
        addTvEvent({
          id: `live-story:${game.gameId}:${beat.eventId}`,
          text: houseStoryBeatText(beat, (id) => names.get(id) ?? id, bg),
          type: 'social',
          source: 'system',
          channels: ['mainLog'],
          meta: { week: beat.day },
        })
      )
    }
  }
  let handling = false
  return (next) => (action) => {
    if (handling) return next(action)
    const before = getState()
    if (!before.game.liveSeason?.enabled) return next(action)
    const type = (action as { type?: string })?.type
    if (type === 'game/advance') {
      handling = true
      try {
        advanceHouseStories()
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
        if (
          before.game.gameId === after.game.gameId &&
          (before.game.phase !== after.game.phase || before.game.week !== after.game.week)
        )
          advanceHouseStories()
      } finally {
        handling = false
      }
    }
    return result
  }
}

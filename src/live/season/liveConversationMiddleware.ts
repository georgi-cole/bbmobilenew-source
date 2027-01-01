import type { Middleware } from '@reduxjs/toolkit'
import type { AppDispatch, RootState } from '../../store/store'
import { resolveLanguagePreference } from '../../i18n/languages'
import { addTvEvent } from '../../store/gameSlice'
import { createDraft, finishDraft } from 'immer'
import {
  applyScheduledIncomingInteractionDelivery,
  commitRealityDomainUpdate,
} from '../../social/socialSlice'
import { processLiveConversationTasks } from './tasks'
import { reconcileLiveVotePromises } from './votePromises'
import { recordLiveConversationEntry } from './conversationState'
import { shareLiveAllianceConversation } from './groupMemory'
import { advanceLiveHouseStories } from './houseStories'
import { houseStoryBeatText } from './houseStoryCopy'
import { expireBackgroundExchanges } from '../../social/reality/backgroundExchange'
import { recordDeliveredAllianceOpeners } from './incoming'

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
    if (
      after.game.liveSeason?.houseStoryVersion === 2 &&
      applyScheduledIncomingInteractionDelivery.match(action)
    ) {
      for (const { interaction } of action.payload.deliveries) {
        if (interaction.payload?.liveAllianceThread !== true) continue
        for (const entry of recordDeliveredAllianceOpeners(getState(), interaction)) {
          store.dispatch(entry)
        }
      }
    }
    if (
      after.game.liveSeason?.houseStoryVersion === 2 &&
      applyScheduledIncomingInteractionDelivery.match(action) &&
      action.payload.deliveries.some(({ interaction }) => interaction.payload?.backgroundThreadId)
    ) {
      const humanId = after.game.players.find(({ isUser }) => isUser)?.id
      if (humanId) {
        const domain = createDraft(after.social.reality)
        const { week: day, phase, deliveries } = action.payload
        for (const { interaction } of deliveries) {
          const id = interaction.payload?.backgroundThreadId
          const thread = typeof id === 'string' ? domain.threads[id] : undefined
          const campaign = thread?.backgroundExchange
          if (
            !thread ||
            !campaign ||
            campaign.sourceTargetId !== interaction.fromId ||
            campaign.subjectId !== humanId ||
            campaign.relays.some((relay) => relay.recipientId === humanId)
          )
            continue
          campaign.relays.push({ speakerId: interaction.fromId, recipientId: humanId })
          thread.stage = 'WARNING_SHARED'
          thread.houseStoryBeats ??= []
          thread.houseStoryBeats.push({
            day,
            phase,
            kind: 'incoming_warning',
            eventId: interaction.id,
            actorId: interaction.fromId,
            targetId: humanId,
            subjectId: campaign.sourceActorId,
            visibility: 'PAIR_ONLY',
          })
        }
        const updated = finishDraft(domain)
        if (updated !== after.social.reality)
          store.dispatch(
            commitRealityDomainUpdate({ domain: updated, changedRelationshipPairs: [] })
          )
      }
    }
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
          if (after.game.liveSeason?.houseStoryVersion === 2) {
            const current = getState()
            const domain = createDraft(current.social.reality)
            expireBackgroundExchanges(
              domain,
              { day: current.game.week, phase: current.game.phase },
              new Set(
                current.game.players
                  .filter(({ status }) => status !== 'evicted' && status !== 'jury')
                  .map(({ id }) => id)
              ),
              current.game.status === 'completed' || current.game.status === 'failed'
            )
            const updated = finishDraft(domain)
            if (updated !== current.social.reality)
              store.dispatch(
                commitRealityDomainUpdate({ domain: updated, changedRelationshipPairs: [] })
              )
          } else {
            advanceHouseStories()
          }
      } finally {
        handling = false
      }
    }
    return result
  }
}

import { createDraft, finishDraft } from 'immer'
import type { AppDispatch, RootState } from '../../store/store'
import { commitRealityDomainUpdate } from '../../social/socialSlice'
import { appendRealityEvent } from '../../social/reality/events'
import { remember } from '../../social/reality/memory'
import {
  isLiveConversationSystemReply,
  liveIncomingChoice,
  type LiveConversationEntry,
} from './conversationTypes'

/** Group members remember what was said, without treating every claim as true. */
export function shareLiveAllianceConversation(
  state: RootState,
  dispatch: AppDispatch,
  entry: LiveConversationEntry
): void {
  if (!entry.allianceId || !entry.audienceIds?.length || entry.status === 'stale') return
  const humanId = state.game.players.find((player) => player.isUser)?.id
  if (
    !humanId ||
    !entry.audienceIds.includes(humanId) ||
    !entry.audienceIds.includes(entry.targetId)
  )
    return
  const systemReply = isLiveConversationSystemReply(entry)
  if (systemReply && entry.status === 'unavailable') return
  const speakerId = systemReply ? humanId : entry.targetId
  const replyAuthor = systemReply ? 'The Big Eye' : entry.targetId
  const receiptId = `live-group:${state.game.gameId}:${entry.requestId}`
  if (state.social.reality.events.some((event) => event.interactionId === receiptId)) return
  const domain = createDraft(state.social.reality)
  const alliance = domain.alliances[entry.allianceId]
  if (!alliance) return
  const audience = [...new Set(entry.audienceIds)]
  const choice = liveIncomingChoice(entry)
  const choiceNote = choice ? `${humanId} chose in Incoming: ${choice}` : undefined
  const event = appendRealityEvent(domain, {
    day: entry.day,
    phase: entry.phase,
    type: 'LIVE_ALLIANCE_CONVERSATION',
    interactionId: receiptId,
    actorId: speakerId,
    targetIds: [systemReply ? entry.targetId : humanId],
    participantIds: audience,
    witnessIds: audience.filter((id) => id !== humanId && id !== entry.targetId),
    visibility: 'GROUP_VISIBLE',
    outcome: 'SUCCESS',
    reason: [
      ...(choiceNote
        ? [choiceNote.slice(0, 800)]
        : entry.userText
          ? [`${humanId} said: ${entry.userText.slice(0, 800)}`]
          : []),
      `${replyAuthor}${systemReply ? '' : ' replied'}: ${entry.reply.slice(0, 1200)}`,
    ].join('\n'),
    allianceConsultationSummary: [
      ...(choiceNote
        ? [choiceNote.slice(0, 200)]
        : entry.userText
          ? [`${humanId}: ${entry.userText.slice(0, 200)}`]
          : []),
      `${replyAuthor}: ${entry.reply.slice(0, 400)}`,
    ].join('\n'),
    tags: ['LIVE_ALLIANCE_CONVERSATION', 'STATEMENTS_NOT_VERIFIED'],
    allianceId: entry.allianceId,
    allianceSnapshot: {
      id: alliance.id,
      kind: alliance.kind,
      name: alliance.name,
      leaderId: alliance.leaderId,
      coLeaderId: alliance.coLeaderId,
      memberIds: audience,
    },
    relatedFactIds: [],
    relatedPromiseIds: [],
    relatedThreadIds: [],
    publicEligible: false,
    juryEligible: false,
  })
  for (const ownerId of audience) {
    remember(domain, {
      id: `memory:${ownerId}:${receiptId}`,
      ownerId,
      eventId: event.id,
      day: entry.day,
      phase: entry.phase,
      participantIds: audience,
      sourceType: 'DIRECT',
      sourceChain: [speakerId],
      confidence: 1,
      importance: 0.35,
      surprise: 0,
      emotionalValence: 0,
      emotionalIntensity: 0.1,
      secrecy: 0.8,
      strategicRelevance: 0.6,
      visibility: 'GROUP_VISIBLE',
      tags: [...event.tags],
      relatedPromiseIds: [],
      relatedSecretIds: [],
      recallStrength: 1,
    })
  }
  dispatch(commitRealityDomainUpdate({ domain: finishDraft(domain) }))
}

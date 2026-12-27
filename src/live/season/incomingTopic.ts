import { getIncomingActionContent } from '../../social/incomingActionContentBank'
import { compareSocialClock } from '../../social/reality/clock'
import { visibleRealityEvents } from '../../social/reality/events'
import type { LiveSeasonContextState } from './context'
import { liveIncomingEntryId } from './conversationState'
import { isLiveConversationSystemReply } from './conversationTypes'
import type { LiveSeasonIncomingTopic } from './protocol'
import { mentionsLiveAllianceName } from './allianceInvitation'

const protectionOpener = /your name has heat on it|името ти е на прицел/iu

/** Restore the actual Inbox subject instead of inferring it from the newest event in the Hub. */
export function projectLiveIncomingTopic(
  state: LiveSeasonContextState,
  actorId: string,
  humanId: string
): LiveSeasonIncomingTopic | undefined {
  const { game, social } = state
  const entries = game.liveSeason?.conversationEntries ?? []
  const openers = entries.filter(
    (turn) =>
      turn.targetId === actorId &&
      !turn.allianceId &&
      turn.source === 'incoming' &&
      turn.status === 'completed' &&
      turn.day <= game.week &&
      turn.day >= game.week - 1 &&
      !isLiveConversationSystemReply(turn)
  )
  const selected = game.liveSeason?.incomingOpenerByActor?.[actorId]
  const ignored = new Set(
    entries.filter(isLiveConversationSystemReply).map((turn) => turn.requestId)
  )
  const entry = selected
    ? openers.find((turn) => turn.requestId === selected)
    : openers.reverse().find((turn) => !ignored.has(`${turn.requestId}:ignored`))
  if (!entry?.reply.trim()) return undefined

  const offer = social.incomingInteractions?.find(
    (item) => item.fromId === actorId && liveIncomingEntryId(item.id) === entry.requestId
  )
  const payload = offer?.payload
  const actionId = typeof payload?.originActionId === 'string' ? payload.originActionId : ''
  const family = getIncomingActionContent(actionId)?.family
  const purpose: LiveSeasonIncomingTopic['purpose'] =
    actionId === 'protect' || protectionOpener.test(entry.reply)
      ? 'protection'
      : offer?.type === 'warning' || family === 'betrayal'
        ? 'warning'
        : family === 'intel' || family === 'rumour'
          ? 'intel'
          : family === 'nomination' || family === 'safety' || family === 'commitment'
            ? 'strategy'
            : undefined
  const subjectId = purpose === 'protection' ? humanId : payload?.subjectId
  const knownSubject = game.players.find(
    (player) =>
      player.id === subjectId &&
      (purpose === 'protection' || mentionsLiveAllianceName(entry.reply, player.name))
  )?.id
  const detail = offer?.dialogue?.reply.trim()
  const openedAfterRequestId = game.liveSeason?.incomingOpenerAfterTurnByActor?.[actorId]
  const topic: LiveSeasonIncomingTopic = {
    requestId: entry.requestId,
    day: entry.day,
    phase: entry.phase,
    kind: offer?.type ?? 'conversation',
    text: entry.reply.slice(0, 360),
    status: !offer ? 'recorded' : offer.resolved ? 'resolved' : 'open',
    ...(selected === entry.requestId && openedAfterRequestId ? { openedAfterRequestId } : {}),
    ...(purpose ? { purpose } : {}),
    ...(knownSubject ? { subjectId: knownSubject } : {}),
    ...(detail ? { detail: detail.slice(0, 240) } : {}),
  }
  if (purpose !== 'protection') return topic

  // The driver includes the sequence when a background interaction is created. For legacy IDs
  // without a sequence, only use evidence from before the opener's phase.
  const sequence =
    payload?.source === 'background_social' && offer?.id.match(/^ai-action-.+-(\d+)$/)?.[1]
  const sharedEvents = new Set(
    visibleRealityEvents(social.reality, { actorId: humanId }).map((event) => event.id)
  )
  const evidence = visibleRealityEvents(social.reality, { actorId })
    .reverse()
    .find((event) => {
      const clockOrder = compareSocialClock(event, entry)
      if (clockOrder > 0 || (clockOrder === 0 && (!sequence || event.sequence >= Number(sequence))))
        return false
      if (!event.actorId || event.actorId === humanId) return false
      if (event.type === 'CEREMONY_NOMINATIONS_LOCKED') {
        return (
          sharedEvents.has(event.id) && event.day === entry.day && event.targetIds.includes(humanId)
        )
      }
      return (
        event.day >= entry.day - 1 &&
        event.actionId === 'rally_votes_against' &&
        event.actorId !== actorId &&
        (event.participantIds.includes(actorId) || event.witnessIds.includes(actorId)) &&
        event.subjectId === humanId
      )
    })
  if (evidence && !sharedEvents.has(evidence.id))
    return { ...topic, basis: 'confidential_campaign' }
  return evidence?.actorId && game.players.some((player) => player.id === evidence.actorId)
    ? {
        ...topic,
        basis:
          evidence.type === 'CEREMONY_NOMINATIONS_LOCKED'
            ? 'public_nomination'
            : 'witnessed_campaign',
        sourceId: evidence.actorId,
      }
    : { ...topic, basis: 'risk_read' }
}

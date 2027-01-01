import {
  isLiveConversationSystemReply,
  liveConversationReply,
  liveIncomingChoice,
  type LiveConversationEntry,
} from './conversationTypes'
import type { LiveSeasonMessage } from './protocol'
import { wasMisreadPersonalDisclosure } from './personalDisclosure'

export interface LiveConversationLine {
  id: string
  requestId: string
  role: 'user' | 'assistant' | 'system' | 'action'
  text: string
  day: number
  source: LiveConversationEntry['source']
  targetId: string
  allianceId?: string
  audienceIds?: string[]
  initiative?: boolean
  likedByHousemate?: true
  status?: LiveConversationEntry['status']
}

/** Local receipts replace provider prose for the same action, never duplicate it. */
export function conversationTimeline(
  messages: readonly LiveSeasonMessage[],
  entries: readonly LiveConversationEntry[],
  targetId: string | undefined,
  allianceId?: string,
  viewerId?: string,
  settledRequestIds: readonly string[] = []
): LiveConversationLine[] {
  const settled = new Set(settledRequestIds)
  const inThread = (message: { targetId: string; allianceId?: string; audienceIds?: string[] }) =>
    allianceId
      ? message.allianceId === allianceId &&
        Boolean(viewerId && message.audienceIds?.includes(viewerId))
      : !message.allianceId && message.targetId === targetId
  const turns = new Map<
    string,
    {
      order: number
      day: number
      time: number
      messages: LiveSeasonMessage[]
      entry?: LiveConversationEntry
      entryOrder?: number
    }
  >()
  for (const message of messages) {
    if (!inThread(message)) continue
    const turn = turns.get(message.requestId) ?? {
      order: turns.size,
      day: message.day,
      time: message.createdAt ?? 0,
      messages: [],
    }
    turn.messages.push(message)
    turns.set(message.requestId, turn)
  }
  const lastRecordedTimeByDay = new Map<number, number>()
  for (const [entryOrder, entry] of entries.entries()) {
    if (!inThread(entry)) continue
    const turn = turns.get(entry.requestId) ?? {
      order: turns.size,
      day: entry.day,
      time: entry.createdAt,
      messages: [],
    }
    turn.entry = entry
    turn.entryOrder = entryOrder
    const previousTime = lastRecordedTimeByDay.get(entry.day) ?? 0
    // Older inbox openers used a deterministic day-and-hash timestamp. Keep
    // their position when they were written between two actual chat turns.
    const legacyArrival =
      entry.source === 'incoming' && entry.createdAt < (entry.day + 1) * 1_000_000
    turn.time = legacyArrival ? Math.max(previousTime, entry.createdAt) : entry.createdAt
    lastRecordedTimeByDay.set(entry.day, Math.max(turn.time, previousTime))
    turns.set(entry.requestId, turn)
  }
  return [...turns.entries()]
    .sort(
      ([, a], [, b]) =>
        a.day - b.day ||
        a.time - b.time ||
        (a.entryOrder ?? Number.MAX_SAFE_INTEGER) - (b.entryOrder ?? Number.MAX_SAFE_INTEGER) ||
        a.order - b.order
    )
    .flatMap(([requestId, turn]) => {
      const { entry } = turn
      if (!entry && settled.has(requestId)) return []
      if (entry?.source === 'ai' && entry.requiredResources) return []
      if (!entry)
        return turn.messages.map((message) => ({
          ...message,
          source: 'ai' as const,
          initiative: message.kind === 'initiative',
        }))
      const choice = liveIncomingChoice(entry)
      const user = choice
        ? undefined
        : (turn.messages.find((message) => message.role === 'user')?.text ?? entry.userText)
      const playerLine = choice ?? user
      // Older misclassified turns still have the original housemate reply in the local gateway.
      const recoveredReply = wasMisreadPersonalDisclosure(entry, user, viewerId)
        ? turn.messages.find((message) => message.role === 'assistant')?.text
        : undefined
      const lines: LiveConversationLine[] = []
      if (playerLine)
        lines.push({
          id: `${requestId}:${choice ? 'action' : 'user'}`,
          requestId,
          role: choice ? 'action' : 'user',
          text: playerLine,
          day: entry.day,
          source: entry.source,
          targetId: entry.targetId,
          ...(!choice && entry.likedByHousemate ? { likedByHousemate: true as const } : {}),
          ...(entry.allianceId
            ? { allianceId: entry.allianceId, audienceIds: entry.audienceIds }
            : {}),
        })
      lines.push({
        id: `${requestId}:assistant`,
        requestId,
        role: !recoveredReply && isLiveConversationSystemReply(entry) ? 'system' : 'assistant',
        text: recoveredReply ?? liveConversationReply(entry),
        day: entry.day,
        source: entry.source,
        targetId: entry.targetId,
        ...(entry.allianceId
          ? { allianceId: entry.allianceId, audienceIds: entry.audienceIds }
          : {}),
        status: recoveredReply ? 'completed' : entry.status,
        initiative:
          (entry.source === 'incoming' &&
            !choice &&
            !entry.userText &&
            entry.replySpeaker !== 'system') ||
          turn.messages.some((message) => message.kind === 'initiative'),
      })
      return lines
    })
}

import { getIncomingActionContent } from '../../social/incomingActionContentBank'
import { SCENE_DEFINITIONS } from '../../social/incomingSceneDefinitionBank'
import { SCENARIO_VARIANT_POOLS } from '../../social/interactionVariantBank'
import { compareSocialClock } from '../../social/reality/clock'
import { visibleRealityEvents } from '../../social/reality/events'
import type { IncomingInteraction } from '../../social/types'
import type { LiveSeasonContextState } from './context'
import { liveIncomingEntryId } from './conversationState'
import { isLiveConversationSystemReply, liveIncomingChoice } from './conversationTypes'
import type { LiveSeasonIncomingOrigin, LiveSeasonIncomingTopic } from './protocol'
import { mentionsLiveAllianceName } from './allianceInvitation'

const protectionOpener = /your name has heat on it|името ти е на прицел/iu
const authoredScenes = new Map<string, string>()
for (const [scenario, families] of Object.entries(SCENARIO_VARIANT_POOLS)) {
  if (!Object.hasOwn(SCENE_DEFINITIONS, scenario)) continue
  for (const { variants } of families) {
    for (const { text } of variants) {
      // Older saves can recover a unique authored opener, without guessing any
      // name, source, or event that was not on the original interaction.
      const existing = authoredScenes.get(text)
      authoredScenes.set(text, existing === undefined || existing === scenario ? scenario : '')
    }
  }
}

export function captureLiveIncomingOrigin(
  state: LiveSeasonContextState,
  actorId: string,
  humanId: string,
  clock: { day: number; phase: string },
  opener: string,
  offer?: IncomingInteraction
): LiveSeasonIncomingOrigin {
  const { game, social } = state
  const payload = offer?.payload
  const actionId = typeof payload?.originActionId === 'string' ? payload.originActionId : ''
  const content = getIncomingActionContent(actionId)
  const scenarioKey =
    typeof payload?.scenarioKey === 'string' &&
    Object.hasOwn(SCENE_DEFINITIONS, payload.scenarioKey)
      ? payload.scenarioKey
      : authoredScenes.get(opener.trim()) || content?.scenarioKey
  const scene =
    scenarioKey && Object.hasOwn(SCENE_DEFINITIONS, scenarioKey)
      ? SCENE_DEFINITIONS[scenarioKey]
      : undefined
  const family = content?.family
  const purpose: LiveSeasonIncomingTopic['purpose'] =
    actionId === 'protect' || protectionOpener.test(opener)
      ? 'protection'
      : offer?.type === 'warning' || family === 'betrayal' || scene?.kind === 'conflict'
        ? 'warning'
        : family === 'intel' || family === 'rumour' || scene?.kind === 'intel'
          ? 'intel'
          : family === 'nomination' ||
              family === 'safety' ||
              family === 'commitment' ||
              scene?.kind === 'strategy' ||
              scene?.kind === 'pressure'
            ? 'strategy'
            : scene?.kind === 'bond' || scene?.kind === 'celebration'
              ? 'relationship'
              : undefined
  const subjectId = purpose === 'protection' ? humanId : payload?.subjectId
  const knownSubject = game.players.find(
    (player) =>
      player.id === subjectId &&
      (purpose === 'protection' || mentionsLiveAllianceName(opener, player.name))
  )?.id
  const origin: LiveSeasonIncomingOrigin = {
    kind: offer?.type ?? 'conversation',
    ...(purpose ? { purpose } : {}),
    ...(scenarioKey && scene ? { scenarioKey } : {}),
    ...(knownSubject ? { subjectId: knownSubject } : {}),
  }
  if (purpose !== 'protection') return origin

  const eventClock = {
    day: offer?.createdDay ?? offer?.createdWeek ?? clock.day,
    phase: offer?.createdPhase ?? clock.phase,
  }
  const sequence =
    payload?.source === 'background_social' && offer?.id.match(/^ai-action-.+-(\d+)$/)?.[1]
  const sharedEvents = new Set(
    visibleRealityEvents(social.reality, { actorId: humanId }).map((event) => event.id)
  )
  const evidence = visibleRealityEvents(social.reality, { actorId })
    .reverse()
    .find((event) => {
      const clockOrder = compareSocialClock(event, eventClock)
      if (clockOrder > 0 || (clockOrder === 0 && (!sequence || event.sequence >= Number(sequence))))
        return false
      if (!event.actorId || event.actorId === humanId) return false
      if (event.type === 'CEREMONY_NOMINATIONS_LOCKED')
        return (
          sharedEvents.has(event.id) &&
          event.day === eventClock.day &&
          event.targetIds.includes(humanId)
        )
      return (
        event.day >= eventClock.day - 1 &&
        event.actionId === 'rally_votes_against' &&
        event.actorId !== actorId &&
        (event.participantIds.includes(actorId) || event.witnessIds.includes(actorId)) &&
        event.subjectId === humanId
      )
    })
  if (evidence && !sharedEvents.has(evidence.id))
    return { ...origin, basis: 'confidential_campaign' }
  return evidence?.actorId && game.players.some(({ id }) => id === evidence.actorId)
    ? {
        ...origin,
        basis:
          evidence.type === 'CEREMONY_NOMINATIONS_LOCKED'
            ? 'public_nomination'
            : 'witnessed_campaign',
        sourceId: evidence.actorId,
      }
    : { ...origin, basis: 'risk_read' }
}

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
      !liveIncomingChoice(turn) &&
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
    : openers.reverse().find((turn) => !ignored.has(turn.requestId + ':ignored'))
  if (!entry?.reply.trim()) return undefined

  const offer = social.incomingInteractions?.find(
    (item) => item.fromId === actorId && liveIncomingEntryId(item.id) === entry.requestId
  )
  const detail = offer?.dialogue?.reply.trim()
  const openedAfterRequestId = game.liveSeason?.incomingOpenerAfterTurnByActor?.[actorId]
  return {
    ...(entry.incomingOrigin ??
      captureLiveIncomingOrigin(state, actorId, humanId, entry, entry.reply, offer)),
    requestId: entry.requestId,
    day: entry.day,
    phase: entry.phase,
    text: entry.reply.slice(0, 360),
    status: !offer ? 'recorded' : offer.resolved ? 'resolved' : 'open',
    ...(selected === entry.requestId && openedAfterRequestId ? { openedAfterRequestId } : {}),
    ...(detail ? { detail: detail.slice(0, 240) } : {}),
  }
}

import { getSocialPersonality } from '../socialPersonalityBank'
import { seededUnit } from '../seededUnit'
import { hasSpentTimeTogether, liveSocialStage } from '../liveSocialProgression'
import { compareSocialClock } from './clock'
import { addRealityFact, learnRealityFact } from './knowledge'
import { hasRelationshipBoundary } from './relationshipAutonomy'
import { applyRealityRelationshipChange } from './relationships'
import { getCanonicalRelationshipTags } from '../relationshipSemantics'
import type {
  BackgroundExchangeThread,
  RealityClock,
  RealityDomainState,
  RealityHouseStoryBeat,
  RealityMemory,
  RealityResponseResolution,
  RealitySocialEvent,
} from './types'

export const BACKGROUND_EXCHANGE = 'BACKGROUND_EXCHANGE'

export type BackgroundExchange =
  | { kind: 'strategy_pitch' | 'personal_check_in' | 'reconciliation'; seasonId: string }
  | { kind: 'warning_shared' | 'claim_checked'; threadId: string }

export interface BackgroundSocialOpportunity {
  actionId: string
  targetIds: string[]
  subjectId?: string
  reason: string
  backgroundExchange: BackgroundExchange
}

interface OpportunityRead extends RealityClock {
  seasonId: string
  seed: number
  actorId: string
  players: readonly { id: string; status: string; isUser?: boolean }[]
  nomineeIds?: readonly string[]
  reality: RealityDomainState
}

const isStrategyAction = (actionId: string) =>
  ['pitch_target', 'suggest_replacement', 'rally_votes_against'].includes(actionId)

export function markBackgroundCampaign(
  seasonId: string,
  reality: RealityDomainState,
  clock: RealityClock,
  actorId: string,
  actionId: string,
  targetId: string | undefined,
  subjectId: string | undefined
): BackgroundExchange | undefined {
  if (
    !targetId ||
    !subjectId ||
    !isStrategyAction(actionId) ||
    Object.values(reality.threads).some(({ backgroundExchange }) =>
      Boolean(
        backgroundExchange?.family === 'strategy' &&
        backgroundExchange.sourceActorId === actorId &&
        backgroundExchange.sourceTargetId === targetId &&
        backgroundExchange.subjectId === subjectId &&
        backgroundExchange.sourceActionId === actionId &&
        backgroundExchange.lastExchange.day === clock.day
      )
    )
  )
    return
  return { kind: 'strategy_pitch', seasonId }
}

function hasActiveRisk(phase: string, actionId: string) {
  if (actionId === 'pitch_target') return ['loh_results', 'social_1', 'nominations'].includes(phase)
  if (actionId === 'suggest_replacement')
    return ['pos_results', 'pos_ceremony', 'pos_ceremony_results'].includes(phase)
  return ['social_2', 'live_vote'].includes(phase)
}

/**
 * Try a continuation before opening a new personal conversation. Each decision
 * is based on the actor's own evidence or an announced change in the house.
 */
export function findBackgroundSocialOpportunity({
  seasonId,
  seed,
  actorId,
  players,
  nomineeIds = [],
  reality,
  day,
  phase,
}: OpportunityRead): BackgroundSocialOpportunity | undefined {
  if (!['social_1', 'social_2'].includes(phase)) return
  const at = { day, phase }
  const available = players.filter(
    (player) => player.id !== actorId && !['evicted', 'jury'].includes(player.status)
  )
  if (!available.length) return
  const canApproach = (targetId: string) =>
    !hasRelationshipBoundary(reality, targetId, actorId, 'MINIMIZE_CONTACT') &&
    !hasRelationshipBoundary(reality, actorId, targetId, 'MINIMIZE_CONTACT')
  const history = reality.events.slice(-80)
  const phaseExchanges = history.filter(
    (event) =>
      event.day === day && event.phase === phase && event.tags.includes(BACKGROUND_EXCHANGE)
  )
  if (
    phaseExchanges.filter(
      (event) => event.actionId !== undefined && !isStrategyAction(event.actionId)
    ).length >= 3 ||
    phaseExchanges.some((event) => event.actorId === actorId)
  )
    return

  const personality = getSocialPersonality(actorId, true)
  const ownEdges = reality.relationships[actorId] ?? {}
  const threads = Object.values(reality.threads).reverse()
  for (const thread of threads) {
    const exchange = thread.backgroundExchange
    if (
      thread.status !== 'OPEN' ||
      exchange?.family !== 'strategy' ||
      exchange.lastExchange.day < day - 1 ||
      !exchange.subjectId ||
      !available.some(({ id }) => id === exchange.sourceActorId) ||
      !available.some(({ id }) => id === exchange.subjectId) ||
      (exchange.sourceActionId !== 'pitch_target' && !nomineeIds.includes(exchange.subjectId)) ||
      compareSocialClock(exchange.lastExchange, at) > 0 ||
      reality.nextSequence <= exchange.lastSequence + 1
    ) {
      continue
    }
    const inbound = exchange.relays.find(({ recipientId }) => recipientId === actorId)
    if (inbound && phase === 'social_2' && !hasActiveRisk(phase, exchange.sourceActionId)) {
      // The person who made the proposal can acknowledge or withhold it.
      const verifier = available.find(
        ({ id, isUser }) =>
          !isUser && id === exchange.sourceActorId && id !== inbound.speakerId && canApproach(id)
      )
      if (verifier) {
        return {
          actionId: 'ask_player_opinion',
          targetIds: [verifier.id],
          subjectId: exchange.subjectId,
          reason: 'check a warning with someone who heard the proposal',
          backgroundExchange: { kind: 'claim_checked', threadId: thread.id },
        }
      }
    }
    const belief = reality.beliefsByOwner[actorId]?.[`belief:${actorId}:${claimId(thread.id)}`]
    const firsthand = exchange.sourceTargetId === actorId
    const informed = inbound && belief?.status === 'ACTIVE' && belief.confidence >= 0.48
    if (
      exchange.relays.length >= 2 ||
      (!firsthand && !informed) ||
      exchange.lastExchange.day !== day
    )
      continue
    // Do not wait until a pitch has already lost its planning window before
    // relaying it in the same round. The next social checkpoint may still
    // support a check on the report or a new conversation about the danger.
    const options = available
      .filter(
        ({ id, isUser }) =>
          id !== exchange.sourceActorId &&
          id !== exchange.sourceTargetId &&
          canApproach(id) &&
          (!isUser || (firsthand && id === exchange.subjectId)) &&
          !exchange.relays.some((relay) => relay.recipientId === id) &&
          [...getCanonicalRelationshipTags({ reality, actorId, targetId: id })].some((tag) =>
            ['alliance', 'bromance', 'romance'].includes(tag)
          )
      )
      .map(({ id }) => ({
        id,
        score:
          (ownEdges[id]?.trust ?? 0) +
          (ownEdges[id]?.warmth ?? 0) * 0.6 +
          (id === exchange.subjectId ? 24 : 0) +
          personality.gossipPropensity * (firsthand ? 20 : 10),
      }))
      .filter(({ score }) => score >= 35)
      .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
    const contact = options[0]
    if (!contact) continue
    return {
      actionId: 'warn_about_player',
      targetIds: [contact.id],
      subjectId: exchange.sourceActorId,
      reason: 'warn someone about a proposal the housemate heard',
      backgroundExchange: { kind: 'warning_shared', threadId: thread.id },
    }
  }

  const grievance = Object.values(reality.grievances)
    .filter(
      (entry) =>
        entry.againstId === actorId &&
        entry.status !== 'RESOLVED' &&
        available.some(({ id, isUser }) => id === entry.holderId && !isUser && canApproach(id)) &&
        !history.some(
          (event) =>
            event.actorId === actorId &&
            event.targetIds.includes(entry.holderId) &&
            event.day >= day - 1 &&
            event.actionId === 'apologize'
        )
    )
    .sort((a, b) => b.repairDebt - a.repairDebt || a.id.localeCompare(b.id))[0]
  if (
    grievance &&
    personality.forgiveness +
      personality.warmth +
      (ownEdges[grievance.holderId]?.trust ?? 0) / 80 >=
      1.38
  ) {
    return {
      actionId: 'apologize',
      targetIds: [grievance.holderId],
      reason: 'make amends for an unresolved disagreement',
      backgroundExchange: { kind: 'reconciliation', seasonId },
    }
  }

  // Early exchanges introduce different people. Confidence grows from later,
  // more personal conversations with someone they actually spent time with.
  const introductions = liveSocialStage(day) === 'introductions'
  const contact = available
    .filter(
      ({ id, isUser }) =>
        !isUser &&
        canApproach(id) &&
        !threads.some(
          ({ backgroundExchange }) =>
            backgroundExchange?.family === 'bond' &&
            backgroundExchange.lastExchange.day >= day - 1 &&
            ((backgroundExchange.sourceActorId === actorId &&
              backgroundExchange.sourceTargetId === id) ||
              (backgroundExchange.sourceActorId === id &&
                backgroundExchange.sourceTargetId === actorId))
        )
    )
    .map(({ id }) => ({
      id,
      score:
        (ownEdges[id]?.warmth ?? 0) * 0.6 +
        (ownEdges[id]?.trust ?? 0) * 0.45 -
        (ownEdges[id]?.resentment ?? 0) +
        (introductions && !hasSpentTimeTogether(reality, actorId, id) ? 12 : 0) +
        (nomineeIds.includes(id) ? 18 : 0) +
        (reality.contestants[id]?.loneliness ?? 0) / 5 +
        (personality.warmth + personality.socialEnergy) * 14 +
        seededUnit(seed, `bond:${day}:${phase}:${actorId}:${id}`) * 14,
    }))
    .filter(({ score }) => score >= 31)
    .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))[0]
  return contact
    ? {
        actionId: introductions ? 'compliment' : 'share_personal_story',
        targetIds: [contact.id],
        reason: 'find common ground in a private conversation',
        backgroundExchange: { kind: 'personal_check_in', seasonId },
      }
    : undefined
}

export function expireBackgroundExchanges(
  reality: RealityDomainState,
  at: RealityClock,
  presentIds: ReadonlySet<string>,
  finished: boolean
) {
  for (const thread of Object.values(reality.threads)) {
    const exchange = thread.backgroundExchange
    if (thread.status !== 'OPEN' || !exchange) continue
    const ids = [exchange.sourceActorId, exchange.sourceTargetId, exchange.subjectId]
    if (finished || ids.some((id) => id && !presentIds.has(id))) {
      thread.status = 'EXPIRED'
      thread.stage = finished ? 'SEASON_ENDED' : 'CONTESTANT_LEFT'
    } else if (thread.deadline && compareSocialClock(thread.deadline, at) < 0) {
      thread.status = 'EXPIRED'
      thread.stage = 'DECISION_PASSED'
    }
  }
}

function claimId(threadId: string) {
  return `fact:campaign-report:${threadId}`
}

function recordCampaignBelief(
  reality: RealityDomainState,
  threadId: string,
  exchange: BackgroundExchangeThread,
  event: RealitySocialEvent,
  ownerId: string,
  response: RealityResponseResolution,
  confirmation: boolean
) {
  if (!exchange.subjectId || !event.actorId || !event.participantIds.includes(ownerId)) return
  const id = claimId(threadId)
  if (!reality.facts[id]) {
    addRealityFact(reality, {
      id,
      propositionType: 'CAMPAIGN_REPORT',
      subjectIds: [exchange.subjectId],
      value: exchange.sourceActionId,
      day: event.day,
      phase: event.phase,
      visibility: 'PAIR_ONLY',
      participantIds: [...event.participantIds],
      witnessIds: [],
      viewerVisible: false,
      publicVisible: false,
      juryVisible: false,
      sourceEventId: event.id,
    })
  }
  const messengerId = confirmation ? event.targetIds[0] : event.actorId
  const trust = reality.relationships[ownerId]?.[messengerId]?.trust ?? 0
  const relayed =
    !confirmation && messengerId !== exchange.sourceTargetId
      ? reality.beliefsByOwner[messengerId]?.[`belief:${messengerId}:${id}`]
      : undefined
  const confidence = confirmation
    ? 0.82
    : Math.max(0.2, Math.min(0.7, 0.43 + trust / 250, (relayed?.confidence ?? 1) * 0.86))
  const memory: RealityMemory = {
    id: `memory:${ownerId}:${event.id}:campaign-report`,
    ownerId,
    eventId: event.id,
    day: event.day,
    phase: event.phase,
    participantIds: [...event.participantIds],
    sourceType: 'HEARSAY',
    sourceChain: [...(relayed?.sourceChain ?? []), messengerId],
    confidence,
    importance: 0.76,
    surprise: 0.5,
    emotionalValence: -0.2,
    emotionalIntensity: 0.5,
    secrecy: 0.9,
    strategicRelevance: 0.84,
    visibility: 'PAIR_ONLY',
    tags: [BACKGROUND_EXCHANGE, 'campaign-report'],
    relatedPromiseIds: [],
    relatedSecretIds: [],
    recallStrength: 1,
  }
  const belief = learnRealityFact(reality, {
    ownerId,
    factId: id,
    memory,
    confidence,
    status: response.accepted ? 'ACTIVE' : 'DOUBTED',
  })
  if (belief && !response.accepted) belief.confidence = Math.min(belief.confidence, 0.34)
  const bond = reality.relationships[ownerId]?.[exchange.subjectId]
  if (
    response.accepted &&
    (belief?.confidence ?? 0) >= 0.48 &&
    (ownerId === exchange.subjectId || (bond?.loyalty ?? 0) >= 24 || (bond?.warmth ?? 0) >= 35)
  ) {
    // This is a private read of a threat, not proof of any final vote or slate.
    const deltas = confirmation
      ? { suspicion: 1, perceivedThreat: 2 }
      : { suspicion: 2, perceivedThreat: 3 }
    applyRealityRelationshipChange(reality, {
      sourceId: ownerId,
      targetId: exchange.sourceActorId,
      eventId: event.id,
      day: event.day,
      phase: event.phase,
      deltas,
      meaningful: false,
    })
    event.relationshipDeltas ??= {}
    event.relationshipDeltas[ownerId] ??= {}
    event.relationshipDeltas[ownerId][exchange.sourceActorId] = deltas
  }
  event.relatedFactIds.push(id)
}

export function recordBackgroundExchange(
  reality: RealityDomainState,
  move: BackgroundExchange,
  event: RealitySocialEvent,
  response: RealityResponseResolution
) {
  const targetId = event.targetIds[0]
  if (
    event.targetIds.length !== 1 ||
    !event.actorId ||
    !event.actionId ||
    !targetId ||
    event.visibility !== 'PAIR_ONLY'
  )
    return

  const at = { day: event.day, phase: event.phase }
  const beat: RealityHouseStoryBeat = {
    ...at,
    eventId: event.id,
    kind: move.kind,
    actorId: event.actorId,
    targetId,
    subjectId: event.subjectId,
    visibility: 'PAIR_ONLY',
    response: response.kind,
  }
  if ('threadId' in move) {
    const thread = reality.threads[move.threadId]
    const exchange = thread?.backgroundExchange
    if (!thread || !exchange || thread.status !== 'OPEN') return
    if (move.kind === 'warning_shared') {
      const report =
        reality.beliefsByOwner[event.actorId]?.[`belief:${event.actorId}:${claimId(thread.id)}`]
      if (
        (exchange.sourceTargetId !== event.actorId &&
          (report?.status !== 'ACTIVE' || report.confidence < 0.48)) ||
        exchange.relays.length >= 2 ||
        exchange.sourceActorId === targetId ||
        exchange.sourceTargetId === targetId ||
        exchange.relays.some((relay) => relay.recipientId === targetId)
      )
        return
      exchange.relays.push({ speakerId: event.actorId, recipientId: targetId, eventId: event.id })
      recordCampaignBelief(reality, thread.id, exchange, event, targetId, response, false)
      thread.stage = 'WARNING_SHARED'
    } else {
      if (
        targetId !== exchange.sourceActorId ||
        !exchange.relays.some(({ recipientId }) => recipientId === event.actorId)
      )
        return
      // An unwilling source can leave the question open. A confirmation of
      // the proposal still does not prove a future vote or a final slate.
      if (response.accepted)
        recordCampaignBelief(reality, thread.id, exchange, event, event.actorId, response, true)
      thread.stage = response.accepted ? 'SOURCE_CONFIRMED' : 'SOURCE_WOULD_NOT_CONFIRM'
      thread.status = 'RESOLVED'
    }
    exchange.lastExchange = at
    exchange.lastSequence = event.sequence
    thread.participantIds = [...new Set([...thread.participantIds, event.actorId, targetId])]
    thread.houseStoryBeats ??= []
    thread.houseStoryBeats.push(beat)
    event.relatedThreadIds.push(thread.id)
    return
  }

  const family =
    move.kind === 'strategy_pitch' ? 'strategy' : move.kind === 'reconciliation' ? 'repair' : 'bond'
  const threadId = `house-exchange:${move.seasonId}:${event.id}`
  const threads = Object.values(reality.threads)
    .filter(({ backgroundExchange }) => backgroundExchange)
    .sort((a, b) =>
      compareSocialClock(a.backgroundExchange!.lastExchange, b.backgroundExchange!.lastExchange)
    )
  for (const older of threads.slice(0, Math.max(0, threads.length - 39))) {
    // All commitments and canonical events retain their own lifecycle. The
    // rolling story list is a separate, bounded view of selected exchanges.
    delete reality.threads[older.id]
  }
  reality.threads[threadId] = {
    id: threadId,
    type: 'BACKGROUND_SOCIAL',
    participantIds: [...event.participantIds],
    observerIds: [],
    triggerEventId: event.id,
    stage: response.kind,
    importance: family === 'strategy' ? 0.76 : 0.5,
    urgency: family === 'strategy' ? 0.68 : 0.25,
    deadline: { day: event.day + 1, phase: 'social_2' },
    continuationActionIds: family === 'strategy' ? ['warn_about_player', 'ask_player_opinion'] : [],
    relatedPromiseIds: [...event.relatedPromiseIds],
    relatedSecretIds: [],
    status: family === 'strategy' ? 'OPEN' : 'RESOLVED',
    houseStoryBeats: [beat],
    backgroundExchange: {
      family,
      sourceActorId: event.actorId,
      sourceTargetId: targetId,
      subjectId: event.subjectId,
      sourceActionId: event.actionId,
      lastExchange: at,
      lastSequence: event.sequence,
      relays: [],
    },
  }
  event.relatedThreadIds.push(threadId)
}

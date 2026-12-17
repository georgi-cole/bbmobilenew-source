import type { GameState } from '../../types'
import type { SocialState } from '../../social/types'
import type { FinaleState } from '../../store/finaleSlice'
import type { SettingsState } from '../../store/settingsSlice'
import type { VipEntitlementStateLike } from '../../vip/effectiveEntitlements'
import type { LanguagePreference } from '../../i18n/languages'
import { resolveLanguagePreference } from '../../i18n/languages'
import { visibleRealityEvents } from '../../social/reality/events'
import { retrieveMemories } from '../../social/reality/memory'
import { getSocialModuleAvailability } from '../../social/socialModuleAvailability'
import { isCurrentIncomingConversation } from '../../social/incomingDecisions'
import { getIncomingInteractionResponseOptions } from '../../social/incomingInteractionPresentation'
import {
  allianceRequestDecisionActors,
  canSeeAllianceRequest,
  isPendingAllianceRequest,
} from '../../social/reality/allianceManagement'
import { hasHouseWelcomeSafety } from '../../features/houseWelcome'
import { isBellaHeirImmune } from '../../features/twists/bellasWill'
import type { LiveSeasonContext } from './protocol'
import { getLiveAllianceScope } from './groupScope'
import { canManageAllianceInLiveChat } from './allianceConversation'
import { wasMisreadPersonalDisclosure } from './personalDisclosure'
import {
  hasLiveInvitationTerms,
  isLiveAllianceInvitation,
  mentionsLiveAllianceName,
} from './allianceInvitation'
import { allianceKind, isCurrentAlliance } from '../../social/reality/allianceIdentity'
import {
  LIVE_CONVERSATION_SYSTEM_SPEAKER,
  isLiveConversationSystemReply,
  liveConversationReply,
} from './conversationTypes'
export { getLiveSeasonContextKey } from './protocol'

export interface LiveSeasonContextState {
  game: GameState
  social: Pick<SocialState, 'reality'> & Partial<Pick<SocialState, 'incomingInteractions'>>
  finale?: Pick<FinaleState, 'isComplete' | 'finalistIds'>
  settings?: {
    localization?: { language?: LanguagePreference }
    gameUX?: Pick<SettingsState['gameUX'], 'dramaMode' | 'dramaModeAdminOverride'>
  }
  vip?: VipEntitlementStateLike
}

const clean = (value: string, length = 120) => value.slice(0, length)
const number = (value: number) => (Number.isFinite(value) ? Math.round(value * 100) / 100 : 0)

/**
 * This is a local-development projection, not an authenticated production state.
 * Only the selected contestant's knowledge crosses the provider boundary. Future
 * ballots, raw TV queues and other actors' plans or secrets never do. The
 * current LOH can know their own plan; listener disclosure remains separately gated.
 */
export function buildLiveSeasonContext(
  state: LiveSeasonContextState,
  targetId: string,
  message = '',
  allianceId?: string
): LiveSeasonContext | null {
  const { game } = state
  const human = game.players.find((player) => player.isUser)
  const target = game.players.find((player) => player.id === targetId && !player.isUser)
  if (!human || !target || !game.liveSeason?.enabled) return null
  const active = game.players.filter((player) => !['evicted', 'jury'].includes(player.status))
  const activeIds = active.map((player) => player.id)
  const domain = state.social.reality
  const scope = allianceId ? getLiveAllianceScope(state, allianceId, targetId) : undefined
  if (allianceId && !scope) return null
  const alliance = scope ? { ...scope, name: clean(scope.name, 80) } : undefined
  const heardByGroup = (ids: readonly string[]) =>
    !alliance || alliance.memberIds.every((id) => ids.includes(id))
  const visibleEvents = visibleRealityEvents(domain, { actorId: targetId }).filter(
    (event) =>
      !alliance ||
      ['HOUSE_PUBLIC', 'CEREMONY_PUBLIC'].includes(event.visibility) ||
      (event.visibility === 'GROUP_VISIBLE' &&
        heardByGroup([...event.participantIds, ...event.witnessIds]))
  )
  const eventsById = new Map(visibleEvents.map((event) => [event.id, event]))
  const knownCast = new Set(game.players.map((player) => player.id))
  const ownEdges = domain.relationships[targetId] ?? {}
  const mentionedIds = active
    .filter((player) => {
      const words: readonly string[] = message.toLocaleLowerCase().match(/[\p{L}\p{N}_-]+/gu) ?? []
      return [player.id, player.name].some((name) => words.includes(name.toLocaleLowerCase()))
    })
    .map((player) => player.id)
  const twinPresent = ['lia', 'ali'].every((id) => knownCast.has(id))
  const twinsPublic =
    game.twinShockDiscoveredByUser === true ||
    game.players.some((player) => player.twinMode === 'combined') ||
    (twinPresent &&
      (!game.twinShock || game.twinShock.status === 'inactive' || game.twinShockConsumed === true))
  const immuneIds = active
    .filter(
      (player) =>
        player.id === game.lohId ||
        game.coLohIds?.includes(player.id) ||
        player.id === game.povSavedId ||
        game.povProtectedIds?.includes(player.id) ||
        hasHouseWelcomeSafety(game, player.id) ||
        isBellaHeirImmune(game, player.id) ||
        game.storeNominationProtections?.some(
          (entry) => entry.week === game.week && entry.targetId === player.id
        )
    )
    .map((player) => player.id)
  const allies = [
    ...new Set(
      Object.values(domain.alliances)
        .filter(
          (alliance) =>
            alliance.memberIds.includes(targetId) &&
            ['ACTIVE', 'PROBATIONARY', 'FRACTURED'].includes(alliance.status)
        )
        .flatMap(
          (alliance) => alliance.rosterKnowledgeByActor?.[targetId]?.memberIds ?? alliance.memberIds
        )
    ),
  ].filter(
    (id) => id !== targetId && knownCast.has(id) && (!alliance || alliance.memberIds.includes(id))
  )
  // Only shared, mutually known groups are addressable from this conversation.
  // An NPC's membership elsewhere is private knowledge, not a human action menu.
  const sharedAlliances = Object.values(domain.alliances)
    .filter(
      (alliance) =>
        (!allianceId || alliance.id === allianceId) &&
        alliance.memberIds.includes(targetId) &&
        alliance.memberIds.includes(human.id) &&
        (alliance.rosterKnowledgeByActor?.[human.id]?.memberIds ?? alliance.memberIds).includes(
          targetId
        ) &&
        (alliance.rosterKnowledgeByActor?.[targetId]?.memberIds ?? alliance.memberIds).includes(
          human.id
        ) &&
        ['ACTIVE', 'PROBATIONARY', 'FRACTURED'].includes(alliance.status)
    )
    .slice(0, 8)
    .map((alliance) => {
      const actorKnowledge = alliance.rosterKnowledgeByActor?.[targetId]
      const humanKnowledge = alliance.rosterKnowledgeByActor?.[human.id]
      const humanMembers = humanKnowledge?.memberIds ?? alliance.memberIds
      return {
        id: alliance.id,
        name: clean(
          humanKnowledge?.name ?? actorKnowledge?.name ?? alliance.name ?? 'Alliance',
          80
        ),
        kind: alliance.kind ?? (alliance.memberIds.length > 2 ? 'GROUP' : 'PACT'),
        status: alliance.status,
        memberIds: (actorKnowledge?.memberIds ?? alliance.memberIds)
          .filter((id) => humanMembers.includes(id) && knownCast.has(id))
          .slice(0, 24),
        ...((humanKnowledge?.leaderId ?? alliance.leaderId)
          ? { leaderId: humanKnowledge?.leaderId ?? alliance.leaderId }
          : {}),
        ...((humanKnowledge?.coLeaderId ?? alliance.coLeaderId)
          ? { coLeaderId: humanKnowledge?.coLeaderId ?? alliance.coLeaderId }
          : {}),
      }
    })
  const canManageAlliance = canManageAllianceInLiveChat(state)
  const namedInvitationGroups =
    canManageAlliance &&
    !alliance &&
    isLiveAllianceInvitation(message) &&
    !hasLiveInvitationTerms(message)
      ? Object.values(domain.alliances)
          .filter(
            (group) =>
              isCurrentAlliance(group) &&
              allianceKind(group) === 'GROUP' &&
              group.memberIds.includes(human.id) &&
              !group.memberIds.includes(targetId)
          )
          .flatMap((group) => {
            const name = group.rosterKnowledgeByActor?.[human.id]?.name ?? group.name
            return name && mentionsLiveAllianceName(message, name)
              ? [{ id: group.id, name: clean(name, 80) }]
              : []
          })
          .slice(0, 8)
      : []
  const allianceOffers = Object.values(domain.allianceManagement?.requests ?? {})
    .filter(
      (request) =>
        isPendingAllianceRequest(request) &&
        (!allianceId || request.allianceId === allianceId) &&
        (!alliance || alliance.memberIds.every((id) => canSeeAllianceRequest(request, id))) &&
        (request.proposerId === targetId ||
          (request.memberIds.includes(targetId) &&
            (request.proposerId === human.id ||
              (request.allianceId &&
                sharedAlliances.some((entry) => entry.id === request.allianceId))))) &&
        (allianceRequestDecisionActors(request).includes(human.id) ||
          (canManageAlliance && request.proposerId === human.id))
    )
    .slice(-6)
    .map((request) => ({
      id: request.id,
      kind: request.kind,
      ...(request.name || request.proposedName
        ? { name: clean(request.proposedName ?? request.name!, 80) }
        : {}),
      ...(request.allianceId ? { allianceId: request.allianceId } : {}),
      ...(request.candidateId ? { candidateId: request.candidateId } : {}),
      memberIds: request.memberIds.filter((id) => knownCast.has(id)).slice(0, 24),
      purpose: clean(request.purpose, 400),
      deadline: { day: request.deadline.day, phase: clean(request.deadline.phase, 64) },
      proposerId: request.proposerId,
      availableActions: [
        ...(allianceRequestDecisionActors(request).includes(human.id) ? ['accept', 'decline'] : []),
        ...(canManageAlliance && request.proposerId === human.id ? ['withdraw'] : []),
      ],
    }))

  const ownPlan =
    game.lohId === targetId &&
    game.lohNominationPlan?.lohId === targetId &&
    game.lohNominationPlan.week === game.week
      ? game.lohNominationPlan
      : undefined
  const ownNominationPlan = ownPlan
    ? {
        revision: ownPlan.revision ?? 0,
        status: ownPlan.status,
        strategy: ownPlan.strategy,
        nomineeIds: [...ownPlan.initialNomineeIds],
        targetId: ownPlan.targetId,
        replacementId:
          ownPlan.replacementTargetOverrideId ??
          ownPlan.replacementTargetId ??
          ownPlan.backupTargetId,
        pawnIds: [...ownPlan.pawnIds],
      }
    : undefined
  const socialPlan =
    game.lohSocialPlan?.lohId === targetId && game.lohSocialPlan.week === game.week
      ? game.lohSocialPlan
      : undefined
  const listenerDisclosure = ownPlan
    ? {
        outcome: alliance
          ? ('undisclosed' as const)
          : (socialPlan?.disclosureOutcomeByPlayerId?.[human.id] ?? ('undisclosed' as const)),
        targetId: alliance ? null : (socialPlan?.disclosedTargetByPlayerId?.[human.id] ?? null),
        askCount: alliance ? 0 : (socialPlan?.askCountsByPlayerId[human.id] ?? 0),
      }
    : undefined
  const promises = Object.values(domain.promises)
    .filter(
      (promise) =>
        (promise.promisorId === targetId ||
          promise.beneficiaryIds.includes(targetId) ||
          promise.witnessIds.includes(targetId)) &&
        (!alliance ||
          promise.visibility === 'HOUSE_PUBLIC' ||
          heardByGroup([promise.promisorId, ...promise.beneficiaryIds, ...promise.witnessIds]))
    )
    .sort(
      (a, b) =>
        Number(b.status === 'ACTIVE' || b.status === 'PROPOSED') -
          Number(a.status === 'ACTIVE' || a.status === 'PROPOSED') ||
        b.createdAt.day - a.createdAt.day
    )
    .slice(0, 8)
    .map((promise) => ({
      id: promise.id,
      kind: clean(promise.kind),
      promisorId: promise.promisorId,
      beneficiaryIds: promise.beneficiaryIds.slice(0, 8),
      status:
        promise.scope.privateBallot === true &&
        promise.scope.resolutionRevealed !== true &&
        promise.promisorId !== targetId &&
        ['KEPT', 'BROKEN'].includes(promise.status)
          ? 'UNVERIFIED'
          : promise.status,
      terms: Object.fromEntries(
        Object.entries(promise.scope)
          .filter(
            ([key]) =>
              !['privateBallot', 'resolutionRevealed'].includes(key) && !key.startsWith('_')
          )
          .slice(0, 12)
          .map(([key, value]) => [
            clean(key, 80),
            typeof value === 'string' ? clean(value, 240) : value,
          ])
      ),
      ...(promise.deadline
        ? { deadline: { day: promise.deadline.day, phase: clean(promise.deadline.phase, 64) } }
        : {}),
    }))
  const incomingOffers = (alliance ? [] : (state.social.incomingInteractions ?? []))
    .filter((offer) => offer.fromId === targetId && isCurrentIncomingConversation(state, offer))
    .slice(-6)
    .map((offer) => ({
      id: offer.id,
      kind: offer.type,
      text: clean(offer.text, 600),
      choices: getIncomingInteractionResponseOptions(
        offer.type,
        offer,
        undefined,
        game.dramaSocialMode === true,
        game
      )
        .slice(0, 12)
        .map((choice) => ({ id: choice.id, label: clean(choice.label, 120) })),
      ...(offer.deadline
        ? { deadline: { day: offer.deadline.day, phase: clean(offer.deadline.phase, 64) } }
        : {}),
    }))
  const canonicalConversation = (game.liveSeason.conversationEntries ?? [])
    .filter(
      (entry) =>
        !wasMisreadPersonalDisclosure(entry, entry.userText, human.id) &&
        entry.day <= game.week &&
        (alliance
          ? entry.allianceId === alliance.id && heardByGroup(entry.audienceIds ?? [])
          : !entry.allianceId && entry.targetId === targetId)
    )
    .slice(-8)
    .map((entry) => ({
      requestId: entry.requestId,
      day: entry.day,
      phase: entry.phase,
      ...(entry.userText ? { userText: clean(entry.userText, 800) } : {}),
      reply: clean(liveConversationReply(entry), 1200),
      status: entry.status,
      speakerId: isLiveConversationSystemReply(entry)
        ? LIVE_CONVERSATION_SYSTEM_SPEAKER
        : entry.targetId,
      ...(entry.allianceId
        ? { allianceId: entry.allianceId, audienceIds: [...(entry.audienceIds ?? [])] }
        : {}),
    }))
  const tasks = (alliance ? [] : (game.liveSeason.tasks ?? []))
    .filter(
      (task) => task.actorId === targetId && task.requesterId === human.id && task.day <= game.week
    )
    .slice(-6)
    .map((task) => ({
      id: task.id,
      contactId: task.contactId,
      topic: task.topic,
      status: task.status,
      ...(task.result && task.status === 'reported' ? { result: clean(task.result, 900) } : {}),
    }))
  const boundaries = Object.values(domain.relationshipAutonomy.boundaries)
    .filter(
      (boundary) =>
        boundary.status === 'ACTIVE' &&
        (boundary.ownerId === targetId ||
          (boundary.ownerId === human.id && boundary.targetId === targetId))
    )
    .slice(-8)
    .map((boundary) => ({
      kind: `${boundary.ownerId === targetId ? 'your' : 'human'}:${boundary.category}`,
      targetId: boundary.ownerId === targetId ? boundary.targetId : human.id,
    }))
  const objectives = [
    ...Object.values(domain.relationshipAutonomy.intents)
      .filter(
        (intent) => intent.ownerId === targetId && ['ACTIVE', 'COOLING'].includes(intent.status)
      )
      .slice(-6)
      .map((intent) => ({ kind: intent.kind, targetId: intent.targetId })),
    ...Object.values(domain.relationshipAutonomy.nemeses)
      .filter((objective) => objective.ownerId === targetId && objective.status === 'ACTIVE')
      .slice(-2)
      .map((objective) => ({
        kind: 'PRIVATE_NEMESIS_OBJECTIVE',
        targetId: objective.targetId,
        ...(objective.motiveText ? { detail: clean(objective.motiveText, 300) } : {}),
      })),
  ]
  const relationshipIds = [
    ...new Set([
      human.id,
      ...(alliance?.memberIds ?? []),
      ...mentionedIds,
      ...(ownNominationPlan?.nomineeIds ?? []),
      ...(ownNominationPlan ? [ownNominationPlan.targetId] : []),
      ...allies,
      ...activeIds,
    ]),
  ].filter((id) => id !== targetId)
  const detail = (event: (typeof visibleEvents)[number]) => {
    // Public events do not expose the engine's private reason for another actor's choice.
    const known =
      event.allianceConsultationSummary ??
      (event.type === 'LIVE_ALLIANCE_CONVERSATION' && event.participantIds.includes(human.id)
        ? event.reason
        : undefined) ??
      (event.actorId === targetId && ['PRIVATE', 'PAIR_ONLY'].includes(event.visibility)
        ? event.reason
        : undefined)
    return known ? { detail: clean(known, 400) } : {}
  }
  // Relevance selection must not affect optimistic concurrency. Compare the
  // selected actor's same canonical evidence when Controller rebuilds without text.
  // Durable transcripts/offer text are immutable under their IDs. Keep their
  // identity and lifecycle here rather than duplicating their full prose.
  const socialRevision = JSON.stringify({
    ...(game.liveSeason.classicHybrid ? { canManageAlliance } : {}),
    edges: Object.keys(ownEdges)
      .sort()
      .map((id) => {
        const edge = ownEdges[id]
        return [
          id,
          edge.perceivedLabel,
          edge.warmth,
          edge.trust,
          edge.loyalty,
          edge.respect,
          edge.suspicion,
          edge.resentment,
          edge.familiarity,
        ]
      }),
    ownNominationPlan,
    listenerDisclosure,
    promises,
    incomingOffers: incomingOffers.map((offer) => [
      offer.id,
      offer.choices.map((choice) => choice.id),
      offer.deadline,
    ]),
    sharedAlliances,
    allianceOffers,
    canonicalConversation: canonicalConversation.map((entry) => [
      entry.requestId,
      entry.day,
      entry.phase,
      entry.status,
    ]),
    tasks: tasks.map((task) => [task.id, task.contactId, task.topic, task.status]),
    boundaries,
    objectives,
    allies,
    events: visibleEvents.slice(-16).map((event) => event.id),
  })

  return {
    seasonId: game.gameId,
    ...(alliance ? { alliance } : {}),
    day: game.week,
    phase: game.phase,
    language: resolveLanguagePreference(
      state.settings?.localization?.language ?? 'system'
    ).startsWith('bg')
      ? 'bg'
      : 'en',
    humanId: human.id,
    humanActive: activeIds.includes(human.id),
    socialAvailable: getSocialModuleAvailability(game).canOpen,
    socialRevision,
    gameOver:
      state.finale?.isComplete === true || game.players.some((player) => player.isWinner === true),
    cast: game.players.map((player) => ({
      id: player.id,
      name: clean(player.name, 80),
      status: player.status,
      isHuman: Boolean(player.isUser),
      ...(player.sex ? { sex: clean(player.sex, 40) } : {}),
      ...(player.twinMode === 'combined' ? { combinedTwins: true } : {}),
    })),
    activeIds,
    lohId: game.lohId,
    nomineeIds: [...game.nomineeIds],
    safetyWinnerId: game.posWinnerId ?? null,
    safetySavedId: game.povSavedId ?? null,
    immuneIds,
    juryIds: game.players
      .filter((player) => player.status === 'jury' && player.tribunalEligible !== false)
      .map((player) => player.id),
    finalistIds: state.finale?.finalistIds.length
      ? [...state.finale.finalistIds]
      : activeIds.length <= 3
        ? [...activeIds]
        : [],
    twinsPublic,
    publicVote: game.publicModeEnabled === true,
    coLohIds: [...(game.coLohIds ?? [])],
    specialSafety: game.specialVeto?.activeType ?? null,
    doubleEviction: game.doubleEviction?.weekActive === true,
    actor: {
      id: targetId,
      allies,
      relationships: relationshipIds
        .filter((id) => ownEdges[id])
        .slice(0, 12)
        .map((id) => {
          const edge = ownEdges[id]
          return {
            targetId: id,
            label: edge.perceivedLabel,
            warmth: number(edge.warmth),
            trust: number(edge.trust),
            loyalty: number(edge.loyalty),
            respect: number(edge.respect),
            suspicion: number(edge.suspicion),
            resentment: number(edge.resentment),
            familiarity: number(edge.familiarity),
          }
        }),
      beliefs: Object.values(domain.beliefsByOwner[targetId] ?? {})
        .filter(
          (belief) =>
            belief.ownerId === targetId &&
            ['ACTIVE', 'DOUBTED'].includes(belief.status) &&
            (!alliance ||
              (belief.supportingMemoryIds.length > 0 &&
                belief.supportingMemoryIds.every((id) =>
                  (domain.memoriesByOwner[targetId] ?? []).some(
                    (memory) => memory.id === id && eventsById.has(memory.eventId)
                  )
                )))
        )
        .sort((a, b) => b.lastUpdatedDay - a.lastUpdatedDay || b.confidence - a.confidence)
        .slice(0, 6)
        .map((belief) => ({
          kind: clean(belief.propositionType),
          about: belief.subjectIds.filter((id) => knownCast.has(id)).slice(0, 8),
          value: typeof belief.value === 'string' ? clean(belief.value, 240) : belief.value,
          confidence: number(belief.confidence),
          status: belief.status,
        })),
      promises,
      ownNominationPlan,
      listenerDisclosure,
      incomingOffers,
      sharedAlliances,
      ...(namedInvitationGroups.length ? { namedInvitationGroups } : {}),
      allianceOffers,
      canonicalConversation,
      tasks,
      boundaries,
      objectives,
      events: visibleEvents.slice(-8).map((event) => ({
        day: event.day,
        phase: clean(event.phase, 64),
        kind: clean(event.type),
        actorId: event.actorId ?? '',
        targetIds: event.targetIds.slice(0, 8),
        outcome: event.outcome,
        ...detail(event),
      })),
      memories: retrieveMemories(domain, targetId, {
        day: game.week,
        participantIds: [human.id, ...mentionedIds],
        limit: 6,
      })
        .filter((memory) => memory.ownerId === targetId && eventsById.has(memory.eventId))
        .map((memory) => {
          const event = eventsById.get(memory.eventId)!
          return {
            day: memory.day,
            kind: clean(event.type),
            actorId: event.actorId ?? '',
            targetIds: event.targetIds.slice(0, 8),
            source: memory.sourceType,
            confidence: number(memory.confidence),
            ...detail(event),
          }
        }),
    },
  }
}

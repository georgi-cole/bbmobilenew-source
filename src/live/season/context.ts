import type { GameState } from '../../types'
import type { SocialState } from '../../social/types'
import type { FinaleState } from '../../store/finaleSlice'
import type { SettingsState } from '../../store/settingsSlice'
import type { VipEntitlementStateLike } from '../../vip/effectiveEntitlements'
import type { LanguagePreference } from '../../i18n/languages'
import { resolveLanguagePreference } from '../../i18n/languages'
import { visibleRealityEvents } from '../../social/reality/events'
import {
  ALLIANCE_FALLOUT_EVENT_TYPES,
  allianceEventText,
  canReadAllianceEvent,
} from '../../social/reality/allianceHistory'

import { REPEATED_NOMINATION_BETRAYAL } from '../../social/reality/relationshipForms'
import type { RealitySocialEvent } from '../../social/reality/types'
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
import { getLohDecisionStage } from '../../social/lohReplacementWindow'
import { inquiryDecisionKey } from './powerDecision'
import { isBellaHeirImmune } from '../../features/twists/bellasWill'
import {
  hasLivePublicNominationResult,
  MAX_LIVE_PUBLISHED_RESULTS,
  type LiveSeasonContext,
} from './protocol'
import { readPublishedResults } from '../../store/publishedResults'
import { readHousemateMood } from '../../social/housemateCharacter'
import { projectLiveExpansionRules } from './expansionRules'
import { getLiveAllianceScope } from './groupScope'
import { projectLiveIncomingTopic } from './incomingTopic'
import { projectLiveOwnPacts } from './pactKnowledge'
import { getRecordedSafetySaveChoices } from '../../ai/safetyDecision'
import { canManageAllianceInLiveChat } from './allianceConversation'
import { buildLivePromises } from './agreements'
import { projectLiveNominationDisclosures } from './nominationDisclosures'
import { projectLiveNominationRules } from './nominationRules'
import { wasMisreadPersonalDisclosure } from './personalDisclosure'
import {
  hasLiveInvitationTerms,
  isLiveAllianceInvitation,
  mentionsLiveAllianceName,
} from './allianceInvitation'
import { allianceKind, isCurrentAlliance } from '../../social/reality/allianceIdentity'
import {
  LIVE_INCOMING_CHOICE_PREFIX,
  LIVE_CONVERSATION_SYSTEM_SPEAKER,
  isLiveConversationSystemReply,
  liveConversationReply,
  liveIncomingChoice,
} from './conversationTypes'
export { getLiveSeasonContextKey } from './protocol'

export interface LiveSeasonContextState {
  game: GameState
  social: Pick<SocialState, 'reality'> &
    Partial<Pick<SocialState, 'incomingInteractions' | 'commitments' | 'actionHistory'>>
  finale?: Pick<FinaleState, 'isComplete' | 'finalistIds'>
  settings?: {
    localization?: { language?: LanguagePreference }
    gameUX?: Pick<SettingsState['gameUX'], 'dramaMode' | 'dramaModeAdminOverride'>
  }
  vip?: VipEntitlementStateLike
}

const clean = (value: string, length = 120) => value.slice(0, length)
const number = (value: number) => (Number.isFinite(value) ? Math.round(value * 100) / 100 : 0)

const publicResultKinds = new Set([
  'CEREMONY_POWER_WON',
  'CEREMONY_NOMINATIONS_LOCKED',
  'CEREMONY_SAFETY_USED',
  'CEREMONY_SAFETY_DECLINED',
  'CEREMONY_VOTES_REVEALED',
  'CEREMONY_EVICTION',
])

const allianceFalloutKinds = new Set([
  ...ALLIANCE_FALLOUT_EVENT_TYPES,
  'ALLIANCE_BETRAYAL',
  'ALLIANCE_BETRAYAL_REACTION',
  'ALLIANCE_MEMBER_LEFT',
  'ALLIANCE_MEMBER_EXPELLED',
  'ALLIANCE_ENDED',
  'ALLIANCE_DISSOLVED',
])

function isPublicResult(event: RealitySocialEvent) {
  return event.visibility === 'CEREMONY_PUBLIC' && publicResultKinds.has(event.type)
}

function publicResultDetail(event: RealitySocialEvent): string | undefined {
  if (!isPublicResult(event)) return undefined
  if (event.type === 'CEREMONY_POWER_WON') {
    if (event.tags.includes('loh')) return 'Won Leader of the Hub.'
    if (event.tags.includes('safety')) return 'Won the Power of Safety.'
    if (event.tags.includes('immunity')) return 'Won daily immunity.'
  }
  if (event.type === 'CEREMONY_NOMINATIONS_LOCKED') {
    if (
      event.tags.includes('replacement_nominee') ||
      event.tags.includes('nomination_stage:REPLACEMENT')
    )
      return 'These housemates were added as replacements.'
    if (event.tags.includes('secret_ballot')) return 'Opening nominees chosen by secret ballot.'
    if (event.tags.some((tag) => tag.startsWith('automatic_nominee:')))
      return 'Opening nomination set by a game rule.'
    return 'Opening nominations were announced.'
  }
  if (event.type === 'CEREMONY_SAFETY_USED') return 'Used Safety to save the listed housemates.'
  if (event.type === 'CEREMONY_SAFETY_DECLINED') return 'Did not use Safety.'
  if (event.type === 'CEREMONY_VOTES_REVEALED') return 'The vote result was announced.'
  if (event.type === 'CEREMONY_EVICTION') return 'The listed housemates left the game.'
  return undefined
}

const publicGoalTrigger: Record<string, string[]> = {
  USE_POWER_WITHOUT_CREATING_UNNECESSARY_ENEMIES: ['CEREMONY_POWER_WON'],
  MANAGE_NOMINATION_FALLOUT: ['CEREMONY_NOMINATIONS_LOCKED'],
  SURVIVE_THE_VOTE: ['CEREMONY_NOMINATIONS_LOCKED'],
  MANAGE_SAFETY_FALLOUT: ['CEREMONY_SAFETY_USED'],
  REPAY_SAFETY_DEBT: ['CEREMONY_SAFETY_USED'],
  DEFEND_SAFETY_DECISION: ['CEREMONY_SAFETY_USED', 'CEREMONY_SAFETY_DECLINED'],
  FIND_LAST_MINUTE_VOTES: ['CEREMONY_SAFETY_USED', 'CEREMONY_SAFETY_DECLINED'],
  PROCESS_VOTE_OUTCOME: ['CEREMONY_VOTES_REVEALED'],
  REASSESS_HOUSE_AFTER_VOTE: ['CEREMONY_VOTES_REVEALED'],
  REPLAN_AFTER_EVICTION: ['CEREMONY_EVICTION'],
}

function currentGameGoal(
  goal: string | undefined,
  targetId: string,
  game: GameState,
  results: readonly RealitySocialEvent[]
): string | undefined {
  if (!goal || !Object.hasOwn(publicGoalTrigger, goal)) return undefined
  if (
    ['SURVIVE_THE_VOTE', 'FIND_LAST_MINUTE_VOTES'].includes(goal) &&
    !game.nomineeIds.includes(targetId)
  )
    return undefined
  const known = results.some((event) => {
    if (!publicGoalTrigger[goal].includes(event.type)) return false
    if (event.day !== game.week)
      return (
        goal === 'REPLAN_AFTER_EVICTION' &&
        event.day === game.week - 1 &&
        event.witnessIds.includes(targetId)
      )
    return (
      event.actorId === targetId ||
      event.targetIds.includes(targetId) ||
      (goal === 'FIND_LAST_MINUTE_VOTES' && game.nomineeIds.includes(targetId)) ||
      (['CEREMONY_VOTES_REVEALED', 'CEREMONY_EVICTION'].includes(event.type) &&
        event.witnessIds.includes(targetId))
    )
  })
  return known ? goal : undefined
}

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
  const falloutAudience = alliance?.memberIds ?? [human.id, targetId]
  const archivedFallout = Object.values(domain.alliances).flatMap((record) =>
    (record.history ?? []).filter((event) => ALLIANCE_FALLOUT_EVENT_TYPES.has(event.type))
  )
  const rawEvents = [
    ...new Map(
      [...visibleRealityEvents(domain, { actorId: targetId }), ...archivedFallout].map((event) => [
        event.id,
        event,
      ])
    ).values(),
  ].sort((left, right) => left.sequence - right.sequence)
  const visibleEvents = rawEvents.filter(
    (event) =>
      event.day <= game.week &&
      (event.day < game.week ||
        hasLivePublicNominationResult(game.phase) ||
        (event.type !== 'CEREMONY_NOMINATIONS_LOCKED' &&
          event.allianceBetrayal?.kind !== 'NOMINATION' &&
          event.type !== 'ALLIANCE_BETRAYAL_REACTION' &&
          event.allianceSnapshot?.endReason !== REPEATED_NOMINATION_BETRAYAL)) &&
      (!allianceFalloutKinds.has(event.type) ||
        (falloutAudience.every((id) => canReadAllianceEvent(event, id)) &&
          (!alliance || event.allianceId === alliance.id))) &&
      (!alliance ||
        ['HOUSE_PUBLIC', 'CEREMONY_PUBLIC'].includes(event.visibility) ||
        (event.visibility === 'GROUP_VISIBLE' &&
          heardByGroup([...event.participantIds, ...event.witnessIds])))
  )
  const recentResults = visibleEvents.filter(
    (event) => isPublicResult(event) && event.day >= game.week - 1
  )
  const disclosures = projectLiveNominationDisclosures(
    game,
    recentResults,
    human.id,
    targetId,
    alliance
  )
  const fallout = visibleEvents
    .filter((event) => allianceFalloutKinds.has(event.type) && event.day >= game.week - 1)
    .slice(-4)
  // Ordinary chats accumulate quickly. Keep the latest official results even
  // when they have already scrolled out of the selected housemate's recent events.
  const eventIds = new Set([...recentResults.slice(-8), ...fallout].map((event) => event.id))
  const capacity = 16 - disclosures.length
  for (const event of visibleEvents.slice(-6).reverse()) {
    if (eventIds.size >= capacity) break
    eventIds.add(event.id)
  }
  const conversationEvents = visibleEvents.filter((event) => eventIds.has(event.id))
  const eventsById = new Map(visibleEvents.map((event) => [event.id, event]))
  const allowedMemoryEvents = new Set(eventsById.keys())
  const knownCast = new Set(game.players.map((player) => player.id))
  const publishedResults = readPublishedResults(game)
    .filter((result) =>
      [
        ...result.actorIds,
        ...result.targetIds,
        ...(result.holderIds ?? []),
        ...(result.lastPlaceId ? [result.lastPlaceId] : []),
      ].every((id) => knownCast.has(id))
    )
    .slice(-MAX_LIVE_PUBLISHED_RESULTS)
  const expansionRules = projectLiveExpansionRules(game, publishedResults, activeIds)
  const vox = expansionRules?.format === 'vox'
  const lohId = vox ? null : game.lohId
  const coLohIds =
    expansionRules?.format === 'cupid' && lohId
      ? (expansionRules.pairs.find((pair) => pair.includes(lohId)) ?? [])
      : vox
        ? []
        : (game.coLohIds ?? [])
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
        player.id === lohId ||
        coLohIds.includes(player.id) ||
        (vox && player.id === expansionRules.immunityId) ||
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
    lohId === targetId &&
    game.lohNominationPlan?.lohId === targetId &&
    game.lohNominationPlan.week === game.week
      ? game.lohNominationPlan
      : undefined
  const nominationStage = vox ? undefined : getLohDecisionStage(game)
  const socialPlan =
    lohId === targetId &&
    game.lohSocialPlan?.lohId === targetId &&
    game.lohSocialPlan.week === game.week
      ? game.lohSocialPlan
      : undefined
  const followCurrentBlock =
    nominationStage === 'locked' ||
    (nominationStage !== 'opening' && ownPlan?.strategy === 'direct')
  const ownNominationPlan = ownPlan
    ? {
        revision: ownPlan.revision ?? 0,
        status: ownPlan.status,
        strategy: ownPlan.strategy,
        nomineeIds: [...ownPlan.initialNomineeIds],
        targetId: (followCurrentBlock && socialPlan?.currentTargetId) || ownPlan.targetId,
        replacementId:
          socialPlan && nominationStage !== 'opening'
            ? socialPlan.backupTargetId
            : (ownPlan.replacementTargetOverrideId ??
              ownPlan.replacementTargetId ??
              ownPlan.backupTargetId),
        pawnIds: [...ownPlan.pawnIds],
      }
    : undefined
  const listenerDisclosure =
    ownPlan || socialPlan
      ? {
          outcome: alliance
            ? ('undisclosed' as const)
            : (socialPlan?.disclosureOutcomeByPlayerId?.[human.id] ?? ('undisclosed' as const)),
          targetId: alliance ? null : (socialPlan?.disclosedTargetByPlayerId?.[human.id] ?? null),
          askCount: alliance ? 0 : (socialPlan?.askCountsByPlayerId[human.id] ?? 0),
        }
      : undefined
  const promises = buildLivePromises({
    promises: Object.values(domain.promises),
    commitments: state.social.commitments,
    humanId: human.id,
    actorId: targetId,
    audienceIds: alliance?.memberIds,
    day: game.week,
  })
  const incomingTopic = alliance ? undefined : projectLiveIncomingTopic(state, targetId, human.id)
  const ownPacts = alliance ? undefined : projectLiveOwnPacts(state, targetId, human.id)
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
  const nominationKey = !alliance
    ? inquiryDecisionKey(state, targetId, 'ask_loh_target')
    : undefined
  const safetyKey = !alliance ? inquiryDecisionKey(state, targetId, 'ask_safety_plan') : undefined
  const canonicalConversation: NonNullable<LiveSeasonContext['actor']['canonicalConversation']> = (
    game.liveSeason.conversationEntries ?? []
  )
    .filter(
      (entry) =>
        !wasMisreadPersonalDisclosure(entry, entry.userText, human.id) &&
        entry.day <= game.week &&
        (alliance
          ? entry.allianceId === alliance.id && heardByGroup(entry.audienceIds ?? [])
          : !entry.allianceId && entry.targetId === targetId)
    )
    .slice(-8)
    .map((entry) => {
      const actionId = entry.intent?.kind === 'social' ? entry.intent.actionId : undefined
      const kind =
        actionId === 'ask_loh_target'
          ? 'nomination'
          : actionId === 'ask_safety_plan'
            ? 'safety'
            : undefined
      const key = kind === 'nomination' ? nominationKey : safetyKey
      const choice = liveIncomingChoice(entry)
      const playerContext = choice ? `${LIVE_INCOMING_CHOICE_PREFIX}${choice}` : entry.userText
      return {
        requestId: entry.requestId,
        day: entry.day,
        phase: entry.phase,
        ...(playerContext ? { userText: clean(playerContext, 800) } : {}),
        reply: clean(liveConversationReply(entry), 1200),
        status: entry.status,
        speakerId: isLiveConversationSystemReply(entry)
          ? LIVE_CONVERSATION_SYSTEM_SPEAKER
          : entry.targetId,
        ...(!alliance && kind && entry.decisionKey && !isLiveConversationSystemReply(entry)
          ? { powerDecision: { kind, current: entry.decisionKey === key } }
          : {}),
        ...(entry.allianceId
          ? { allianceId: entry.allianceId, audienceIds: [...(entry.audienceIds ?? [])] }
          : {}),
      }
    })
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
  const goal = currentGameGoal(
    domain.contestants[targetId]?.primaryGoalId,
    targetId,
    game,
    recentResults
  )
  const identity = target.aiGameIdentity
  const gameObjectives = [
    ...(goal
      ? [{ kind: 'PRIMARY_GAME_GOAL', targetId, detail: goal.toLowerCase().replaceAll('_', ' ') }]
      : []),
    ...(identity
      ? [
          {
            kind: 'STRATEGIC_TEMPERAMENT',
            targetId,
            detail: `${identity.archetype.replaceAll('_', ' ')}, ${identity.temperament}`,
          },
        ]
      : []),
  ]
  const objectives = [
    ...gameObjectives,
    ...Object.values(domain.relationshipAutonomy.intents)
      .filter(
        (intent) => intent.ownerId === targetId && ['ACTIVE', 'COOLING'].includes(intent.status)
      )
      .slice(-(6 - gameObjectives.length))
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
  const visibleConsultation = (event: (typeof visibleEvents)[number]) =>
    ['ALLIANCE_STRATEGY_MEETING', 'LIVE_ALLIANCE_SAFETY_POSITION'].includes(event.type) &&
    (!alliance || event.allianceId === alliance.id) &&
    falloutAudience.every(
      (id) => event.participantIds.includes(id) || event.witnessIds.includes(id)
    )
  const detail = (event: (typeof visibleEvents)[number]) => {
    const name = (id: string) => game.players.find((player) => player.id === id)?.name ?? id
    if (ALLIANCE_FALLOUT_EVENT_TYPES.has(event.type)) {
      const speakerId = [
        'ALLIANCE_BETRAYAL',
        'ALLIANCE_NOMINATION_FALLOUT',
        'ALLIANCE_BREACH_CONFRONTATION',
      ].includes(event.type)
        ? targetId
        : undefined
      return {
        detail: clean(
          allianceEventText(domain, event, human.id, name, {
            addressViewer: false,
            audienceIds: falloutAudience,
            speakerId,
          }),
          400
        ),
      }
    }
    if (event.actorId && event.visibility === 'CEREMONY_PUBLIC' && event.targetIds.length) {
      const recipients = event.targetIds.map(name).join(', ')
      const actor = name(event.actorId)
      if (event.type === 'CEREMONY_SAFETY_USED')
        return {
          detail: clean(`${actor} used Safety on ${recipients} and took them off the block.`, 400),
        }
      if (event.type === 'CEREMONY_NOMINATIONS_LOCKED')
        return { detail: clean(`${actor} presented ${recipients} as nominees.`, 400) }
    }
    // Public events do not expose the engine's private reason for another actor's choice.
    const known =
      publicResultDetail(event) ??
      (allianceFalloutKinds.has(event.type)
        ? allianceEventText(
            domain,
            event,
            human.id,
            (id) => game.players.find((player) => player.id === id)?.name ?? id
          )
        : undefined) ??
      (visibleConsultation(event) ? event.allianceConsultationSummary : undefined) ??
      (event.type === 'LIVE_ALLIANCE_CONVERSATION' && event.participantIds.includes(human.id)
        ? event.reason
        : undefined) ??
      (event.actorId === targetId && ['PRIVATE', 'PAIR_ONLY'].includes(event.visibility)
        ? event.reason
        : undefined)
    return known ? { detail: clean(known, 400) } : {}
  }
  const caseId = (event: (typeof visibleEvents)[number]) =>
    event.allianceBreachEventId ??
    event.allianceBetrayal?.priorBreachEventId ??
    (event.type === 'ALLIANCE_BETRAYAL' ? event.id : undefined)
  const keyFallout = visibleEvents
    .filter(
      (event) =>
        ALLIANCE_FALLOUT_EVENT_TYPES.has(event.type) &&
        (event.actorId === targetId ||
          event.targetIds.includes(targetId) ||
          (alliance && event.allianceId === alliance.id) ||
          (event.day >= game.week - 1 &&
            event.participantIds.includes(targetId) &&
            event.participantIds.includes(human.id)) ||
          mentionedIds.some((id) => event.actorId === id || event.targetIds.includes(id)))
    )
    .slice(-4)
  const incidentIds = new Set(keyFallout.map(caseId).filter(Boolean))
  const sourceBeats = visibleEvents
    .filter(
      (event) =>
        incidentIds.has(caseId(event)) &&
        ['ALLIANCE_BETRAYAL', 'ALLIANCE_BREACH_CONFRONTATION'].includes(event.type)
    )
    .slice(-4)
  const consultation =
    alliance &&
    [...visibleEvents]
      .reverse()
      .find(
        (event) => event.type === 'ALLIANCE_STRATEGY_MEETING' && event.allianceId === alliance.id
      )
  const savedIds = [game.povSavedId, ...(game.povProtectedIds ?? [])].filter(
    (id): id is string => !!id
  )
  const currentSafetyChoices =
    game.phase === 'pos_ceremony_results' && game.posWinnerId === targetId
      ? getRecordedSafetySaveChoices(game, targetId, savedIds, game.week)
      : []
  const ownSafety = [...visibleEvents]
    .reverse()
    .find(
      (event) =>
        event.type === 'CEREMONY_SAFETY_USED' &&
        event.actorId === targetId &&
        event.day === game.week
    )
  const eventLimit = 16 - disclosures.length - (currentSafetyChoices.length && !ownSafety ? 1 : 0)
  const relevantEvents = [
    ...new Map(
      [
        ...(ownSafety ? [ownSafety] : []),
        ...(consultation ? [consultation] : []),
        ...sourceBeats.reverse(),
        ...keyFallout.reverse(),
        ...conversationEvents.slice().reverse(),
        ...visibleEvents.slice(-8).reverse(),
      ].map((event) => [event.id, event])
    ).values(),
  ]
    .slice(0, eventLimit)
    .sort((left, right) => left.sequence - right.sequence)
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
    nominationStage,
    ownNominationPlan,
    listenerDisclosure,
    incomingTopic,
    ownPacts,
    currentSafetyChoices,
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
      entry.powerDecision,
    ]),
    tasks: tasks.map((task) => [task.id, task.contactId, task.topic, task.status]),
    boundaries,
    objectives,
    allies,
    events: conversationEvents.map((event) => event.id),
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
      status:
        vox && player.status === 'loh'
          ? 'active'
          : vox && player.status === 'loh+pos'
            ? 'pos'
            : player.status,
      isHuman: Boolean(player.isUser),
      ...(player.sex ? { sex: clean(player.sex, 40) } : {}),
      ...(player.twinMode === 'combined' ? { combinedTwins: true } : {}),
    })),
    activeIds,
    lohId,
    nominationStage,
    nominationRules: projectLiveNominationRules(game, targetId, recentResults, activeIds),
    publishedResults,
    ...(expansionRules ? { expansionRules } : {}),
    ...(game.liveSeason.houseStoryVersion
      ? { housemateMood: readHousemateMood(domain, target.id) }
      : {}),
    nomineeIds:
      vox && !hasLivePublicNominationResult(game.phase) && game.phase !== 'final3_decision'
        ? expansionRules.automaticNomineeId
          ? [expansionRules.automaticNomineeId]
          : []
        : [...game.nomineeIds],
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
    coLohIds: [...coLohIds],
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
            // Official results already have a phase-gated, sanitized event
            // representation. The associated facts can hold engine-only copy.
            !publicResultKinds.has(belief.propositionType) &&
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
      ...(incomingTopic ? { incomingTopic } : {}),
      ...(ownPacts ? { ownPacts } : {}),
      incomingOffers,
      sharedAlliances,
      ...(namedInvitationGroups.length ? { namedInvitationGroups } : {}),
      allianceOffers,
      canonicalConversation,
      tasks,
      boundaries,
      objectives,
      events: [
        ...relevantEvents.map((event) => ({
          day: event.day,
          phase: clean(event.phase, 64),
          kind: clean(event.type),
          actorId: event.actorId ?? '',
          targetIds: event.targetIds.slice(0, 8),
          outcome: event.outcome,
          ...(caseId(event) ? { incidentId: caseId(event) } : {}),
          ...(visibleConsultation(event) && event.allianceStrategy
            ? { allianceStrategy: event.allianceStrategy }
            : {}),
          ...(event.actorId === targetId && event.safetySaveChoices?.length
            ? { safetySaveChoices: event.safetySaveChoices }
            : {}),
          ...detail(event),
        })),
        ...(!ownSafety && currentSafetyChoices.length
          ? [
              {
                day: game.week,
                phase: game.phase,
                kind: 'CEREMONY_SAFETY_USED',
                actorId: targetId,
                targetIds: [...new Set(savedIds)].slice(0, 8),
                outcome: 'SYSTEM',
                safetySaveChoices: currentSafetyChoices,
              },
            ]
          : []),
        ...disclosures.map((entry) => ({ ...entry, detail: clean(entry.detail ?? '', 400) })),
      ],
      memories: retrieveMemories(domain, targetId, {
        day: game.week,
        participantIds: [human.id, ...mentionedIds],
        allowedEventIds: allowedMemoryEvents,
        activePromiseIds: promises.flatMap((promise) =>
          promise.status === 'ACTIVE' && promise.id ? [promise.id] : []
        ),
        preferPersonal: !alliance,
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

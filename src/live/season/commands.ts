import { createDraft, finishDraft } from 'immer'
import type { AppDispatch, RootState } from '../../store/store'
import { canCastClassicEvictionVote } from '../../store/criticalGameRules'
import {
  buildLohConsultationSummary,
  executeHumanRealityAction,
} from '../../social/reality/humanFlow'
import { getEligibleNominationTargets } from '../../store/gameSlice'
import { isCanonicalPlanningDay } from '../../ai/lohNominationPlan'
import { getLohDecisionStage } from '../../social/lohReplacementWindow'
import { inquiryDecisionKey, lohDecisionKey } from './powerDecision'
import { getRuntimeSocialActionById } from '../../social/socialActionManager'
import { validateSocialExecution } from '../../social/socialExecutionGuard'
import { getSocialModuleAvailability } from '../../social/socialModuleAvailability'
import { getEffectiveSocialMode, getInteractionSocialMode } from '../../social/socialMode'
import { resolveStrategicModeContext } from '../../social/strategicModeContext'
import { normalizeActionCosts } from '../../social/smExecNormalize'
import { getDynamicInquiryCosts } from '../../social/socialInquiry'
import { resolveActionTargetMode } from '../../social/socialActions'
import {
  allianceManagementContext,
  executeAllianceManagementCommand,
} from '../../social/allianceManagementActions'
import { isPendingAllianceRequest } from '../../social/reality/allianceManagement'
import { respondToIncomingInteraction } from '../../social/incomingInteractions'
import { isCurrentIncomingConversation } from '../../social/incomingDecisions'
import {
  getHeadToHeadEvictionTarget,
  incomingVoteRequestAlreadyAnswered,
} from '../../social/incomingInteractionValidity'
import {
  getIncomingHousemateReply,
  getIncomingInteractionResponseOptions,
  getIncomingInteractionTone,
} from '../../social/incomingInteractionPresentation'
import {
  getScheduledIncomingInteractionClock,
  isIncomingInteractionUrgent,
} from '../../social/incomingInteractionDeadline'
import { getIncomingInteractionResponsePolicy } from '../../social/socialRuntimeConfig'
import {
  invalidateIncomingInteractions,
  recordSocialAction,
  replaceRealityDomain,
  upsertRealityPromiseRecord,
} from '../../social/socialSlice'
import { upsertRealityPromise } from '../../social/reality/commitments'
import {
  CAMPAIGN_VOTE_PROMISE,
  hasActiveCampaignVotePromise,
} from '../../social/reality/campaignVotePromises'
import { appendRealityEvent } from '../../social/reality/events'
import type { IncomingInteraction } from '../../social/types'
import {
  markLiveConversationCommandPending,
  recordLiveConversationEntry,
  settleLiveAllianceDeparture,
} from './conversationState'
import {
  LIVE_CONVERSATION_SOCIAL_ACTIONS,
  liveConversationReply,
  normalizeLivePrivateIntent,
  type LiveConversationChoice,
  type LiveConversationCommand,
  type LiveConversationEntry,
  type LiveConversationIntent,
  type LiveConversationMoves,
  type LiveMoveSubjects,
} from './conversationTypes'
import { canLobbyOpeningNomination, scheduleLiveConversationInvestigation } from './tasks'
import { asksForNominationPromise } from './directedRequests'
import { mentionsLiveAllianceName } from './allianceInvitation'
import { LIVE_NOMINATION_PROMISE } from '../../social/reality/nominationPromises'
import { reconsiderLiveNominationTarget } from './strategy'
import { formatLohNominationPlanCopy } from '../../social/lohNominationPlanCopy'
import { isLiveSeasonRuntime } from './runtime'
import {
  canManageAllianceInLiveChat,
  getLiveAllianceManagementChoices,
  toLiveAllianceManagementCommand as allianceCommand,
} from './allianceConversation'
import { getLiveAllianceScope } from './groupScope'
import { incomingConversationText, recordLiveIncomingOpener } from './incoming'
import type { LiveSeasonContext } from './protocol'
import { readLiveVotePromise } from './votePromiseIntent'
import { resolveLanguagePreference } from '../../i18n/languages'
import { getLiveSocialResources, liveResourceShortfall } from './socialResources'

export { LIVE_CONVERSATION_SOCIAL_ACTIONS } from './conversationTypes'
const allowedSocialActions = new Set<string>(LIVE_CONVERSATION_SOCIAL_ACTIONS)
const zeroCost = { energy: 0, influence: 0, info: 0 }
const active = (status: string) => !['evicted', 'jury'].includes(status)

function conversationAvailability(state: RootState, targetId: string): string | null {
  if (!isLiveSeasonRuntime || !state.game.liveSeason?.enabled)
    return 'LIVE conversation actions are unavailable in this season.'
  const availability = getSocialModuleAvailability(state.game)
  if (!availability.canOpen) return availability.reason
  if (state.finale?.isComplete || state.game.players.some((player) => player.isWinner))
    return 'This season has finished.'
  const target = state.game.players.find((player) => player.id === targetId)
  if (!target || target.isUser || !active(target.status)) return 'That housemate is unavailable.'
  return null
}

function cachedInquiry(
  state: RootState,
  targetId: string,
  intent: LiveConversationIntent,
  entry?: LiveConversationEntry
): Pick<LiveConversationEntry, 'reply' | 'status'> | undefined {
  if (intent.kind !== 'social') return undefined
  const key = inquiryDecisionKey(state, targetId, intent.actionId)
  if (!key) return undefined
  const remembered = [...(state.game.liveSeason?.conversationEntries ?? [])]
    .reverse()
    .find(
      (entry) =>
        entry.targetId === targetId &&
        !entry.allianceId &&
        entry.intent?.kind === 'social' &&
        (entry.intent.actionId === intent.actionId ||
          (intent.actionId === 'ask_loh_target' &&
            entry.intent.actionId === 'pitch_target' &&
            entry.status === 'completed')) &&
        entry.decisionKey === key &&
        (entry.status === 'completed' || entry.status === 'declined')
    )
  if (remembered)
    return {
      reply:
        remembered.intent?.actionId === 'pitch_target'
          ? buildLohConsultationSummary(
              state,
              {
                actorId: state.game.players.find((player) => player.isUser)!.id,
                targetId,
                actionId: 'ask_loh_target',
              },
              remembered.reply
            )
          : remembered.reply,
      status: remembered.status,
    }
  // An ordinary Social inquiry already recorded for this exact decision also
  // satisfies the LIVE question. The per-listener key prevents stale disclosure.
  const human = state.game.players.find((player) => player.isUser)
  if (
    intent.actionId !== 'ask_loh_target' ||
    !human ||
    state.game.lohSocialPlan?.decisionKeyByPlayerId?.[human.id] !== lohDecisionKey(state, targetId)
  )
    return undefined
  const history = [...(state.social.actionHistory ?? [])]
    .reverse()
    .find(
      (entry) =>
        entry.actionId === intent.actionId &&
        entry.actorId === human.id &&
        entry.targetId === targetId &&
        entry.week === state.game.week
    )
  const previous = history?.receipt?.summary ?? history?.narrative
  if (!previous) return undefined
  const status = history?.outcome === 'success' ? 'completed' : 'declined'
  const reply = buildLohConsultationSummary(
    state,
    { actorId: human.id, targetId, actionId: intent.actionId },
    previous
  )
  if (entry?.source !== 'ai') return { status, reply }
  const rememberedReply = liveConversationReply({ ...entry, intent, status, reply })
  const language = resolveLanguagePreference(state.settings.localization?.language)
  return {
    status,
    reply: `${language === 'bg-BG' ? 'Казаното по-рано още важи.' : 'My answer from earlier still stands.'} ${rememberedReply}`,
  }
}

function groupConsultationDecisionKey(state: RootState, allianceId: string): string | undefined {
  const alliance = state.social.reality.alliances[allianceId]
  if (!alliance) return undefined
  return JSON.stringify([
    'group_strategy',
    allianceId,
    state.game.week,
    state.game.phase,
    alliance.rosterRevision ?? 0,
    alliance.governanceRevision ?? 0,
    [...alliance.memberIds].sort(),
    state.game.lohId,
    state.game.posWinnerId,
    state.game.lohNominationPlan?.revision ?? 0,
    [...state.game.nomineeIds].sort(),
    state.game.povSavedId ?? null,
    [...(state.game.povProtectedIds ?? [])].sort(),
    [...alliance.currentTargetIds].sort(),
    [...alliance.fallbackTargetIds].sort(),
  ])
}

function cachedGroupConsultation(
  state: RootState,
  intent: LiveConversationIntent,
  allianceId: string | undefined
): Pick<LiveConversationEntry, 'reply' | 'replySpeaker' | 'status'> | undefined {
  if (!allianceId || intent.kind !== 'social' || intent.actionId !== 'consult_alliance')
    return undefined
  const key = groupConsultationDecisionKey(state, allianceId)
  const previous = [...(state.game.liveSeason?.conversationEntries ?? [])]
    .reverse()
    .find(
      (entry) =>
        entry.allianceId === allianceId &&
        entry.decisionKey === key &&
        entry.intent?.kind === 'social' &&
        entry.intent.actionId === 'consult_alliance' &&
        (entry.status === 'completed' || entry.status === 'declined')
    )
  return previous
    ? {
        reply:
          'The alliance has already discussed this decision. See the earlier discussion above.',
        replySpeaker: 'system',
        status: previous.status,
      }
    : undefined
}

function socialAvailability(
  state: RootState,
  targetId: string,
  intent: LiveConversationIntent,
  groupAllianceId?: string
): { reason: string | null; costs: typeof zeroCost; resourceShortfall?: boolean } {
  const actionId = intent.actionId ?? ''
  const action = allowedSocialActions.has(actionId) && getRuntimeSocialActionById(actionId)
  const human = state.game.players.find((player) => player.isUser)
  if (!action || !human)
    return { reason: 'Choose a supported conversation action.', costs: zeroCost }
  if (intent.untilDay !== undefined)
    return {
      reason: 'This action does not support a custom expiry. Agree its ordinary terms instead.',
      costs: zeroCost,
    }
  if (intent.participantIds?.length)
    return {
      reason: 'Use a named group alliance proposal to agree a group roster.',
      costs: zeroCost,
    }
  if (
    actionId === 'pitch_target' &&
    (!isCanonicalPlanningDay(state.game) ||
      state.game.lohNominationPlan?.status !== 'planned' ||
      state.game.lohNominationPlan.week !== state.game.week ||
      state.game.lohNominationPlan.lohId !== targetId ||
      !getEligibleNominationTargets(state.game, targetId).some(({ id }) => id === intent.subjectId))
  )
    return { reason: 'That opening nomination decision is no longer available.', costs: zeroCost }
  const drama = getEffectiveSocialMode(state) === 'drama'
  const eligibility = validateSocialExecution(state, {
    action,
    actorId: human.id,
    targetIds: [targetId],
    subjectId: intent.subjectId,
    requireCompleteSelection: true,
  })
  if (
    eligibility.eligible &&
    (cachedInquiry(state, targetId, intent) ||
      cachedGroupConsultation(state, intent, groupAllianceId))
  )
    return { reason: null, costs: zeroCost }
  const costs = getDynamicInquiryCosts(
    action,
    human.id,
    targetId,
    intent.subjectId,
    state.game.week,
    state.social.inquiryHistory,
    normalizeActionCosts(action, 1, drama)
  )
  const reason = !eligibility.eligible
    ? eligibility.reason
    : (liveResourceShortfall(state, getLiveSocialResources(state, human.id), costs) ?? null)
  return { reason, costs, resourceShortfall: eligibility.eligible && Boolean(reason) }
}

function incomingOptions(state: RootState, interaction: IncomingInteraction) {
  const humanId = state.game.players.find((player) => player.isUser)?.id ?? ''
  const drama = getInteractionSocialMode(interaction, state) === 'drama'
  const tone = drama
    ? getIncomingInteractionTone({
        interaction,
        relationships: state.social.relationships,
        socialMemory: state.social.socialMemory,
        humanId,
        isUrgent:
          getIncomingInteractionResponsePolicy(interaction) === 'required' &&
          isIncomingInteractionUrgent(interaction, {
            day: state.game.week,
            phase: state.game.phase,
          }),
      })
    : undefined
  return getIncomingInteractionResponseOptions(
    interaction.type,
    interaction,
    tone,
    drama,
    state.game
  )
}

export function voteCommitmentAvailability(
  state: RootState,
  targetId: string,
  intent: LiveConversationIntent
) {
  const { game } = state
  const human = game.players.find((player) => player.isUser)
  const subject = game.players.find((player) => player.id === intent.subjectId)
  if (
    !human ||
    !subject ||
    !active(subject.status) ||
    subject.id === human.id ||
    subject.id === targetId
  )
    return 'Choose another active housemate as the promised eviction target.'
  if (intent.untilDay !== undefined && intent.untilDay !== game.week)
    return 'A vote promise is scoped to the current day’s eviction.'
  if (
    ![
      'loh_results',
      'social_1',
      'nominations',
      'nomination_results',
      'pre_veto_public_save',
      'pos_comp_announcement',
      'pos_comp',
      'pos_results',
      'pos_ceremony',
      'pos_ceremony_results',
      'social_2',
      'live_vote',
    ].includes(game.phase)
  )
    return 'There is no open eviction vote to promise.'
  if (resolveStrategicModeContext(game).authority.eviction !== 'house_vote')
    return 'This vote format does not use an ordinary house eviction promise.'
  if (!canCastClassicEvictionVote(game, human.id))
    return 'Your current role cannot cast an ordinary eviction vote.'
  if (game.votes?.[human.id] || game.voteResults || game.pendingEviction)
    return 'The vote is already committed; a new promise cannot change it.'
  if (
    ['pos_ceremony_results', 'social_2', 'live_vote'].includes(game.phase) &&
    !game.nomineeIds.includes(subject.id)
  )
    return 'Only a current nominee can be the target of this vote promise.'
  if (subject.id === game.lohId || game.coLohIds?.includes(subject.id))
    return 'The current leader cannot be this eviction’s target.'
  return null
}

export function readPrivateGameVotePromise(
  game: RootState['game'],
  targetId: string,
  text: string
) {
  const previous = game.liveSeason?.conversationEntries
    ?.filter((entry) => entry.targetId === targetId && !entry.allianceId)
    .at(-1)
  return readLiveVotePromise(
    text,
    game.players,
    previous?.day === game.week && previous.phase === game.phase ? previous : undefined
  )
}

function recordVoteCommitment(
  state: RootState,
  command: LiveConversationCommand,
  dispatch: AppDispatch
) {
  const reason = voteCommitmentAvailability(state, command.targetId, command.intent)
  if (reason) return { status: 'unavailable' as const, reply: reason }
  if (command.source === 'ai') {
    const vote = readPrivateGameVotePromise(state.game, command.targetId, command.userText ?? '')
    if (vote?.kind !== 'commit' || vote.subject.id !== command.intent.subjectId)
      return {
        status: 'unavailable' as const,
        reply: 'State who you are committing to vote out in this conversation.',
      }
  }
  const human = state.game.players.find((player) => player.isUser)!
  const subject = state.game.players.find((player) => player.id === command.intent.subjectId)!
  const alreadyPromisedToKeep =
    getHeadToHeadEvictionTarget(state.game, command.targetId) === subject.id &&
    state.social.commitments.some(
      (commitment) =>
        commitment.kind === 'vote_to_keep' &&
        commitment.status === 'pending' &&
        commitment.promisorId === human.id &&
        commitment.beneficiaryId === command.targetId &&
        commitment.dueWeek === command.day
    )
  if (
    alreadyPromisedToKeep ||
    hasActiveCampaignVotePromise(
      state.social.reality,
      command.day,
      human.id,
      command.targetId,
      subject.id
    )
  )
    return {
      status: 'completed' as const,
      reply: `Your promise to vote against ${subject.name} today is already recorded, if they remain eligible and you can vote.`,
    }
  const domain = createDraft(state.social.reality)
  const promiseId = `live-promise:${command.seasonId}:${command.requestId}`
  upsertRealityPromise(domain, {
    id: promiseId,
    kind: CAMPAIGN_VOTE_PROMISE,
    promisorId: human.id,
    beneficiaryIds: [command.targetId],
    witnessIds: [],
    createdAt: { day: command.day, phase: command.phase },
    deadline: { day: command.day, phase: 'live_vote' },
    stakes: 0.65,
    scope: {
      targetId: subject.id,
      actionId: 'live_vote_commitment',
      conditionalOnEligibility: true,
    },
    visibility: 'PAIR_ONLY',
    status: 'ACTIVE',
  })
  appendRealityEvent(domain, {
    day: command.day,
    phase: command.phase,
    type: 'LIVE_VOTE_PROMISE',
    actorId: human.id,
    targetIds: [command.targetId],
    participantIds: [human.id, command.targetId],
    witnessIds: [],
    visibility: 'PAIR_ONLY',
    outcome: 'SUCCESS',
    reason: `Conditional eviction vote promise against ${subject.id}`,
    tags: ['COMMITMENT'],
    relatedFactIds: [],
    relatedPromiseIds: [promiseId],
    relatedThreadIds: [],
    publicEligible: false,
    juryEligible: false,
  })
  const updatedDomain = finishDraft(domain)
  dispatch(replaceRealityDomain(updatedDomain))
  const duplicateIncomingIds = [
    ...state.social.incomingInteractions.filter((interaction) => !interaction.resolved),
    ...state.social.scheduledIncomingInteractions
      .filter((entry) => getScheduledIncomingInteractionClock(entry, command).day === command.day)
      .map((entry) => entry.interaction),
  ]
    .filter((interaction) =>
      incomingVoteRequestAlreadyAnswered(interaction, state.game, updatedDomain)
    )
    .map((interaction) => interaction.id)
  if (duplicateIncomingIds.length) {
    dispatch(
      invalidateIncomingInteractions({
        interactionIds: duplicateIncomingIds,
        resolvedWeek: command.day,
        answeredInLiveChat: true,
      })
    )
  }
  const reply = `Promise recorded: you will vote against ${subject.name} today if they remain eligible and you can vote. Your ballot is still your decision.`
  dispatch(
    recordSocialAction({
      entry: {
        actionId: 'live_vote_commitment',
        actorId: human.id,
        targetId: command.targetId,
        subjectId: subject.id,
        cost: 0,
        costs: zeroCost,
        delta: 0,
        outcome: 'success',
        newEnergy: state.social.energyBank[human.id] ?? 0,
        timestamp: Date.now(),
        week: command.day,
        phase: command.phase,
        source: 'manual',
        visibility: 'PAIR_ONLY',
        label: 'Promise recorded',
        narrative: reply,
      },
    })
  )
  return { status: 'completed' as const, reply }
}

function recordNominationPromise(
  dispatch: AppDispatch,
  state: RootState,
  command: LiveConversationCommand,
  playerId: string,
  subjectId: string
): string | undefined {
  const subject = state.game.players.find(({ id }) => id === subjectId)
  const text = command.userText ?? ''
  if (
    !subject ||
    command.source !== 'ai' ||
    !asksForNominationPromise(text) ||
    !mentionsLiveAllianceName(text, subject.name) ||
    !state.game.lohNominationPlan?.initialNomineeIds.includes(subjectId)
  )
    return

  const prior = Object.values(state.social.reality.promises).find(
    (promise) =>
      promise.kind === LIVE_NOMINATION_PROMISE &&
      promise.status === 'ACTIVE' &&
      promise.promisorId === command.targetId &&
      promise.beneficiaryIds.includes(playerId) &&
      promise.scope.targetId === subjectId &&
      promise.deadline?.day === command.day &&
      promise.scope.allianceId === command.allianceId
  )
  if (!prior)
    dispatch(
      upsertRealityPromiseRecord({
        id: 'live-nomination-promise:' + command.requestId,
        kind: LIVE_NOMINATION_PROMISE,
        promisorId: command.targetId,
        beneficiaryIds: [playerId],
        witnessIds: (command.audienceIds ?? []).filter(
          (id) => id !== playerId && id !== command.targetId
        ),
        createdAt: { day: command.day, phase: command.phase },
        deadline: { day: command.day, phase: 'nomination_results' },
        scope: {
          targetId: subjectId,
          ...(command.allianceId ? { allianceId: command.allianceId } : {}),
        },
        visibility: command.allianceId ? 'GROUP_VISIBLE' : 'PAIR_ONLY',
        stakes: 0.7,
        status: 'ACTIVE',
      })
    )
  return (
    'You have my word. I’ll name ' +
    subject.name +
    ' in my opening nominations if I still have the choice.'
  )
}

/** Execute once through the same game handlers as ordinary Social. Provider prose grants no authority. */
export function executeLiveConversationCommand(command: LiveConversationCommand) {
  return (dispatch: AppDispatch, getState: () => RootState): LiveConversationEntry => {
    const state = getState()
    const prior = state.game.liveSeason?.conversationEntries?.find(
      (entry) => entry.requestId === command.requestId
    )
    if (command.seasonId === state.game.gameId && prior) return prior
    const group = command.allianceId
      ? getLiveAllianceScope(state, command.allianceId, command.targetId)
      : null
    const entry: LiveConversationEntry = {
      id: `conversation:${command.requestId}`,
      requestId: command.requestId,
      targetId: command.targetId,
      ...(command.allianceId ? { allianceId: command.allianceId } : {}),
      ...(group ? { audienceIds: [...group.memberIds] } : {}),
      day: command.day,
      phase: command.phase,
      createdAt: Date.now(),
      source: command.source,
      userText: command.userText,
      intent: command.intent,
      status: 'unavailable',
      reply: '',
    }
    if (
      !command.requestId ||
      command.requestId.length > 160 ||
      command.seasonId !== state.game.gameId ||
      command.day !== state.game.week ||
      command.phase !== state.game.phase
    )
      return {
        ...entry,
        status: 'stale',
        reply: 'The game has moved on. Choose a current conversation action.',
      }
    const unavailable = conversationAvailability(state, command.targetId)
    if (unavailable) return { ...entry, reply: unavailable }
    const rejectGroup = (status: LiveConversationEntry['status'], reply: string) => {
      const rejected = { ...entry, status, reply }
      dispatch(recordLiveConversationEntry({ seasonId: command.seasonId, entry: rejected }))
      return rejected
    }
    if (command.allianceId && !group)
      return rejectGroup(
        'stale',
        'This group conversation is no longer available. Check the current membership.'
      )
    if (
      group &&
      command.audienceIds &&
      JSON.stringify([...new Set(command.audienceIds)].sort()) !== JSON.stringify(group.memberIds)
    )
      return rejectGroup(
        'stale',
        'The group audience changed. Review the current members before continuing.'
      )
    if (group) {
      const request = command.intent.interactionId
        ? state.social.reality.allianceManagement.requests[command.intent.interactionId]
        : undefined
      const groupAction =
        command.intent.kind === 'alliance' &&
        !['pact', 'found', 'renew', 'sponsor_group'].includes(command.intent.actionId ?? '') &&
        !command.intent.leaveAllianceId &&
        (command.intent.allianceId ?? request?.allianceId) === group.id
      const groupStrategy =
        command.intent.kind === 'social' &&
        (command.intent.actionId === 'consult_alliance' ||
          (command.intent.actionId === 'pitch_target' && command.targetId === state.game.lohId)) &&
        (!command.intent.allianceId || command.intent.allianceId === group.id)
      if (!groupAction && !groupStrategy)
        return rejectGroup(
          'unavailable',
          'Use a private conversation for that request. This group thread supports its own alliance management and group strategy consultations.'
        )
    }
    if (state.game.liveSeason?.commandIds?.includes(command.requestId)) {
      const pending: LiveConversationEntry = {
        ...entry,
        status: 'pending',
        replySpeaker: 'system',
        reply: 'This request was already started. It will not be executed twice.',
      }
      dispatch(recordLiveConversationEntry({ seasonId: command.seasonId, entry: pending }))
      return pending
    }
    dispatch(
      markLiveConversationCommandPending({
        seasonId: command.seasonId,
        requestId: command.requestId,
      })
    )
    if (!getState().game.liveSeason?.commandIds?.includes(command.requestId))
      return { ...entry, reply: 'Conversation actions are not ready in this save.' }
    const human = state.game.players.find((player) => player.isUser)!
    const intent =
      group && command.intent.kind === 'social'
        ? { ...command.intent, allianceId: group.id }
        : normalizeLivePrivateIntent(
            command.intent,
            human.id,
            group ? undefined : command.targetId,
            command.userText ?? ''
          )
    entry.intent = intent
    let outcome: Pick<
      LiveConversationEntry,
      'status' | 'reply' | 'replySpeaker' | 'requiredResources'
    >
    let disclosedDecisionKey: string | undefined
    if (intent.kind === 'social') {
      const { reason, costs, resourceShortfall } = socialAvailability(
        state,
        command.targetId,
        intent,
        group?.id
      )
      const remembered = reason
        ? undefined
        : (cachedGroupConsultation(state, intent, group?.id) ??
          cachedInquiry(state, command.targetId, intent, entry))
      if (reason)
        outcome = {
          status: 'unavailable',
          reply: reason,
          ...(resourceShortfall ? { requiredResources: costs } : {}),
        }
      else if (remembered) outcome = remembered
      else {
        const result = dispatch(
          executeHumanRealityAction({
            actorId: human.id,
            targetId: command.targetId,
            actionId: intent.actionId!,
            subjectId: intent.subjectId,
            consultationAllianceId: intent.allianceId,
            consultationScope: group ? 'alliance' : 'selected',
            ...(group && intent.actionId === 'pitch_target'
              ? { coordinationAllianceId: group.id }
              : {}),
          })
        )
        outcome = {
          status: !result.success
            ? result.label === 'Unavailable'
              ? 'unavailable'
              : 'declined'
            : ['CONSENT', 'VOTING'].includes(result.label)
              ? 'pending'
              : 'completed',
          // humanFlow adds the canonical LOH disclosure and final consent result
          // to summary after the compatibility engine builds contextualSummary.
          reply: result.summary,
          ...(group && intent.actionId === 'consult_alliance' ? { replySpeaker: 'system' } : {}),
        }
        if (
          result.success &&
          ['ask_player_opinion', 'ask_nomination_advice'].includes(intent.actionId ?? '')
        ) {
          const quote = /^.+?: “(.+)”$/su.exec(result.summary)
          if (quote) outcome = { ...outcome, reply: quote[1], replySpeaker: 'housemate' }
        }
        if (
          command.source === 'ai' &&
          result.label !== 'Unavailable' &&
          ['ask_use_safety', 'rally_votes_against'].includes(intent.actionId ?? '') &&
          intent.subjectId
        ) {
          const subject = state.game.players.find(({ id }) => id === intent.subjectId)
          const promises = Object.values(getState().social.reality.promises)
          const agreed = promises.some(
            (promise) =>
              promise.promisorId === command.targetId &&
              promise.status === 'ACTIVE' &&
              promise.deadline?.day === command.day &&
              promise.scope.targetId === intent.subjectId &&
              (intent.actionId === 'ask_use_safety'
                ? promise.kind === 'use_safety_on_player' &&
                  promise.scope.requestedById === human.id
                : promise.kind === CAMPAIGN_VOTE_PROMISE &&
                  promise.beneficiaryIds.includes(human.id))
          )
          if (subject) {
            const name = subject.isUser ? 'you' : subject.name
            const reply =
              intent.actionId === 'ask_use_safety'
                ? agreed
                  ? 'I’ll use Safety to save ' + name + '.'
                  : 'I’m keeping my options open on Safety.'
                : agreed
                  ? 'If ' +
                    name +
                    ' is on the block and I can vote, I’ll vote to evict ' +
                    name +
                    '.'
                  : 'I heard your case against ' + name + '. I’m keeping my vote open.'
            outcome = { ...outcome, reply, replySpeaker: 'housemate' }
          }
        }
        if (result.success && intent.actionId === 'pitch_target' && intent.subjectId) {
          // A successful Reality response already weighed this actor's loyalties.
          // Reuse it for the actual slate rather than rolling a second decision.
          const revision =
            result.resolution && result.resolution.outcome !== 'SUCCESS'
              ? { changed: false, accepted: false, reply: result.summary }
              : dispatch(
                  reconsiderLiveNominationTarget({
                    lohId: command.targetId,
                    subjectId: intent.subjectId,
                    requesterId: human.id,
                    acceptedPitch: result.resolution?.outcome === 'SUCCESS',
                  })
                )
          const revisedSlate = getState().game.lohNominationPlan?.initialNomineeIds ?? []
          const withholdsGroupSlate =
            revision.changed && group && revisedSlate.some((id) => group.memberIds.includes(id))
          const subjectName = state.game.players.find(
            (player) => player.id === intent.subjectId
          )?.name
          outcome = {
            status:
              revision.changed || ('accepted' in revision && revision.accepted === true)
                ? 'completed'
                : 'declined',
            reply:
              withholdsGroupSlate && subjectName
                ? `You convinced me to target ${subjectName}. I’m keeping the rest of the slate private.`
                : revision.reply,
          }
          const promiseReply =
            'accepted' in revision && revision.accepted && !withholdsGroupSlate
              ? recordNominationPromise(dispatch, getState(), command, human.id, intent.subjectId)
              : undefined
          if (promiseReply) outcome = { ...outcome, reply: promiseReply, replySpeaker: 'housemate' }
          if ('accepted' in revision && revision.accepted && !withholdsGroupSlate)
            disclosedDecisionKey = inquiryDecisionKey(
              getState(),
              command.targetId,
              'ask_loh_target'
            )
        }
      }
    } else if (intent.kind === 'incoming') {
      const interaction = state.social.incomingInteractions.find(
        (item) => item.id === intent.interactionId
      )
      const option =
        interaction &&
        incomingOptions(state, interaction).find((item) => item.id === intent.choiceId)
      if (
        !interaction ||
        interaction.fromId !== command.targetId ||
        !option ||
        !isCurrentIncomingConversation(state, interaction) ||
        getIncomingInteractionResponsePolicy(interaction) === 'readOnly'
      )
        outcome = {
          status: 'unavailable',
          reply: 'Choose a valid reply to a current offer from this housemate.',
        }
      else {
        dispatch(
          recordLiveIncomingOpener(
            state.game,
            interaction.id,
            interaction.fromId,
            incomingConversationText(state.game, interaction)
          )
        )
        entry.createdAt = Date.now()
        dispatch(
          respondToIncomingInteraction({ interactionId: interaction.id, choiceId: option.id })
        )
        const updated = getState().social.incomingInteractions.find(
          (item) => item.id === interaction.id
        )
        const housemateReply = updated && getIncomingHousemateReply(updated)
        const notice = updated?.resolved
          ? (updated.receipt?.text ?? (housemateReply ? undefined : updated.outcomeText))
          : undefined
        outcome = {
          status: updated?.resolved ? 'completed' : 'pending',
          reply: notice ?? housemateReply ?? `Reply recorded: ${option.label}.`,
          replySpeaker: notice || !housemateReply ? 'system' : 'housemate',
        }
      }
    } else if (intent.kind === 'alliance') {
      const proposal = allianceCommand(state, { ...command, intent })
      if (typeof proposal === 'string') outcome = { status: 'unavailable', reply: proposal }
      else {
        const result = dispatch(executeAllianceManagementCommand(proposal))
        const requiredResources =
          'requiredResources' in result ? result.requiredResources : undefined
        const request = result.requestId
          ? getState().social.reality.allianceManagement.requests[result.requestId]
          : undefined
        const deliberatelyEnded =
          (proposal.type === 'WITHDRAW' && request?.status === 'WITHDRAWN') ||
          (proposal.type === 'RESPOND' && !proposal.accept && request?.status === 'DECLINED')
        // A private decision belongs to the housemate who made it. The game
        // reports procedure, failures and group outcomes in its own voice.
        const addressedCandidate =
          !group && proposal.type === 'PROPOSE' && proposal.candidateId === command.targetId
        const consent =
          addressedCandidate &&
          result.status === 'APPLIED' &&
          request &&
          (request.status === 'ACCEPTED' || request.status === 'DECLINED')
            ? request.consents[command.targetId]
            : undefined
        let housemateReply =
          typeof consent === 'boolean'
            ? (request?.responsesByActorId?.[command.targetId]?.reason ??
              (consent ? 'I can agree to that.' : 'I am going to pass on that offer.'))
            : addressedCandidate &&
                proposal.kind === 'PACT' &&
                result.status === 'NO_OP' &&
                result.allianceId &&
                !result.requestId
              ? 'We already have a pact. I remember what we agreed.'
              : undefined
        if (proposal.type === 'PROPOSE' && proposal.sponsoredForId && intent.subjectId) {
          const third = state.game.players.find((player) => player.id === intent.subjectId)!.name
          const bg = resolveLanguagePreference(state.settings.localization?.language) === 'bg-BG'
          if (result.sponsorDeclined)
            housemateReply = bg
              ? `Още не съм готов да предложа съюз между нас и ${third}.`
              : `I'm not ready to pitch a group with you and ${third} right now.`
          else if (result.status !== 'REJECTED' && request?.status === 'CONSENT')
            housemateReply = bg
              ? `${third} се съгласи за съюз между трима ни. Предложението е във Входящи. Ти решаваш дали да се включиш.`
              : `${third} agreed to the three of us working together. The offer is in Incoming. It's your call.`
          else if (result.status !== 'REJECTED' && request?.consents[intent.subjectId] === false)
            housemateReply = bg
              ? `${third} отказа предложението за съюз между трима ни.`
              : `I asked ${third}. They passed on the three-person group.`
        }
        outcome = {
          status: requiredResources
            ? 'unavailable'
            : result.status === 'REJECTED'
              ? 'declined'
              : request && isPendingAllianceRequest(request)
                ? 'pending'
                : !deliberatelyEnded &&
                    request &&
                    ['DECLINED', 'EXPIRED', 'INVALIDATED', 'WITHDRAWN'].includes(request.status)
                  ? 'declined'
                  : 'completed',
          reply: requiredResources
            ? (liveResourceShortfall(
                state,
                getLiveSocialResources(state, human.id),
                requiredResources
              ) ?? result.reason)
            : (housemateReply ?? result.reason),
          replySpeaker: housemateReply ? 'housemate' : 'system',
          ...(requiredResources ? { requiredResources } : {}),
        }
      }
    } else if (intent.kind === 'vote_commitment')
      outcome = recordVoteCommitment(state, command, dispatch)
    else if (intent.kind === 'investigate')
      outcome = dispatch(scheduleLiveConversationInvestigation(command))
    else outcome = { status: 'unavailable', reply: 'That request has no supported game action.' }
    const decisionKey =
      (group && intent.kind === 'social' && intent.actionId === 'consult_alliance'
        ? groupConsultationDecisionKey(getState(), group.id)
        : undefined) ??
      disclosedDecisionKey ??
      (intent.kind === 'social'
        ? inquiryDecisionKey(getState(), command.targetId, intent.actionId)
        : undefined)
    const completed = { ...entry, ...outcome, ...(decisionKey ? { decisionKey } : {}) }
    completed.reply = liveConversationReply(completed)
    const game = getState().game
    const plan = game.lohNominationPlan
    if (
      completed.status === 'completed' &&
      intent.kind === 'social' &&
      plan?.status === 'planned' &&
      plan.week === command.day &&
      plan.lohId === command.targetId &&
      ((intent.actionId === 'pitch_target' && disclosedDecisionKey) ||
        (intent.actionId === 'ask_loh_target' &&
          completed.reply ===
            formatLohNominationPlanCopy(
              plan,
              (id) => game.players.find((player) => player.id === id)?.name ?? id,
              { listenerId: human.id }
            )))
    )
      completed.disclosedNomineeIds = [...plan.initialNomineeIds]
    dispatch(recordLiveConversationEntry({ seasonId: command.seasonId, entry: completed }))
    return completed
  }
}

export function confirmLiveAllianceDeparture(requestId: string, confirm: boolean, bg: boolean) {
  return (dispatch: AppDispatch, getState: () => RootState): string | undefined => {
    const { game } = getState()
    const entry = game.liveSeason?.conversationEntries?.find((line) => line.requestId === requestId)
    if (!entry?.confirmAllianceLeave || entry.status !== 'pending' || !entry.intent)
      return undefined
    const reply = confirm
      ? dispatch(
          executeLiveConversationCommand({
            requestId: crypto.randomUUID(),
            seasonId: game.gameId,
            targetId: entry.targetId,
            day: entry.day,
            phase: entry.phase,
            source: 'guided',
            intent: entry.intent,
            allianceId: entry.allianceId,
            audienceIds: entry.audienceIds,
          })
        ).reply
      : bg
        ? 'Добре, оставяме въпроса дотук.'
        : 'Alright, let’s leave it there.'
    dispatch(settleLiveAllianceDeparture({ seasonId: game.gameId, requestId, reply }))
    return reply
  }
}

/** Legal, priced quick replies are also the deterministic no-provider fallback. */
export function getLiveConversationChoices(
  state: RootState,
  targetId: string,
  allianceId?: string
): LiveConversationChoice[] {
  if (conversationAvailability(state, targetId)) return []
  const group = allianceId ? getLiveAllianceScope(state, allianceId, targetId) : null
  if (allianceId && !group) return []
  const choices: LiveConversationChoice[] = getLiveAllianceManagementChoices(state, targetId)
  if (group) {
    const intent: LiveConversationIntent = {
      kind: 'social',
      actionId: 'consult_alliance',
      allianceId: group.id,
    }
    const { reason, costs, resourceShortfall } = socialAvailability(
      state,
      targetId,
      intent,
      group.id
    )
    const pitches: LiveConversationChoice[] =
      state.game.lohId === targetId &&
      state.game.lohNominationPlan?.status === 'planned' &&
      getLohDecisionStage(state.game) === 'opening'
        ? getEligibleNominationTargets(state.game, targetId).flatMap((subject) => {
            const pitch: LiveConversationIntent = {
              kind: 'social',
              actionId: 'pitch_target',
              allianceId: group.id,
              subjectId: subject.id,
            }
            const availability = socialAvailability(state, targetId, pitch, group.id)
            if (availability.reason && !availability.resourceShortfall) return []
            return [
              {
                id: `social:pitch_target:${subject.id}`,
                label: `Pitch target: ${subject.name}`,
                intent: pitch,
                costs: availability.costs,
                disabled: Boolean(availability.reason),
                resourceShortfall: availability.resourceShortfall,
                ...(availability.reason ? { reason: availability.reason } : {}),
              },
            ]
          })
        : []
    return [
      {
        id: `social:consult_alliance:${group.id}`,
        label: `Discuss ${group.name}'s strategy`,
        intent,
        costs,
        disabled: Boolean(reason),
        resourceShortfall,
        ...(reason ? { reason } : {}),
      },
      ...pitches,
      ...choices.filter(
        (choice) =>
          choice.intent.allianceId === group.id &&
          !choice.intent.leaveAllianceId &&
          !['found', 'renew'].includes(choice.intent.actionId ?? '')
      ),
    ]
  }
  for (const interaction of state.social.incomingInteractions) {
    if (
      interaction.fromId !== targetId ||
      !isCurrentIncomingConversation(state, interaction) ||
      getIncomingInteractionResponsePolicy(interaction) === 'readOnly'
    )
      continue
    for (const option of incomingOptions(state, interaction))
      choices.push({
        id: `incoming:${interaction.id}:${option.id}`,
        label: option.label,
        intent: { kind: 'incoming', interactionId: interaction.id, choiceId: option.id },
        costs: zeroCost,
      })
  }
  for (const actionId of LIVE_CONVERSATION_SOCIAL_ACTIONS) {
    const action = getRuntimeSocialActionById(actionId)
    if (!action) continue
    const hasSubject =
      resolveActionTargetMode(action, getEffectiveSocialMode(state) === 'drama') ===
      'primaryPlusSubject'
    const subjects = hasSubject
      ? state.game.players.filter((p) => active(p.status) && p.id !== targetId)
      : [undefined]
    for (const subject of subjects) {
      const intent: LiveConversationIntent = {
        kind: 'social',
        actionId,
        ...(subject ? { subjectId: subject.id } : {}),
      }
      const { reason, costs, resourceShortfall } = socialAvailability(state, targetId, intent)
      // Do not overwhelm the guided menu with impossible target/role combinations.
      if (hasSubject && reason && !resourceShortfall) continue
      choices.push({
        id: `social:${actionId}:${subject?.id ?? ''}`,
        label: subject ? `${action.title}: ${subject.name}` : action.title,
        intent,
        costs,
        disabled: Boolean(reason),
        resourceShortfall,
        ...(reason ? { reason } : {}),
      })
    }
  }
  for (const subject of state.game.players) {
    const intent: LiveConversationIntent = { kind: 'vote_commitment', subjectId: subject.id }
    if (!voteCommitmentAvailability(state, targetId, intent))
      choices.push({
        id: `promise:${subject.id}`,
        label: `Promise to vote against ${subject.name}`,
        intent,
        costs: zeroCost,
      })
  }
  const { powers } = resolveStrategicModeContext(state.game)
  const nominationContact = powers.lohIds.includes(state.game.lohId ?? '') ? state.game.lohId : null
  for (const contactId of new Set([nominationContact, state.game.posWinnerId])) {
    const contact = state.game.players.find((p) => p.id === contactId && active(p.status))
    const topicOpen =
      (contactId === nominationContact &&
        ['loh_results', 'social_1', 'nominations'].includes(state.game.phase)) ||
      (contactId === state.game.posWinnerId &&
        ['pos_results', 'pos_ceremony'].includes(state.game.phase))
    if (contact && contact.id !== targetId && !contact.isUser && topicOpen)
      choices.push({
        id: `investigate:${contact.id}`,
        label: `Ask them to speak to ${contact.name}`,
        intent: { kind: 'investigate', subjectId: contact.id },
        costs: { energy: 1, influence: 0, info: 0 },
      })
  }
  if (
    state.game.liveSeason?.tasks?.some(
      (task) => task.actorId === targetId && task.status === 'scheduled'
    )
  )
    choices.push({
      id: 'investigate:check_report',
      label: 'Ask for the report',
      intent: { kind: 'investigate', actionId: 'check_report' },
      costs: zeroCost,
    })
  return choices
}

function addMoveSubject(actions: LiveMoveSubjects, actionId: string, subjectId?: string) {
  actions[actionId] = subjectId ? [...new Set([...(actions[actionId] ?? []), subjectId])] : null
}

/** Derive what the model can propose from the same choices the Social engine exposes. */
export function getLiveConversationMoves(
  state: RootState,
  context: Pick<LiveSeasonContext, 'actor' | 'alliance'>
): LiveConversationMoves {
  const { actor, alliance } = context
  const incoming: Record<string, string[]> = {}
  const moves: LiveConversationMoves = {
    social: {},
    alliances: {},
    incoming,
    pact: false,
    found: false,
    voteTargets: [],
    investigationContacts: [],
    nominationLobbyContacts: [],
    reportContacts: [],
  }
  if (conversationAvailability(state, actor.id)) return moves
  const governance = allianceManagementContext(state)
  const alliancesOpen =
    !governance.disabled && !governance.terminal && canManageAllianceInLiveChat(state)
  const visibleAlliances = new Map(actor.sharedAlliances?.map((group) => [group.id, group]))
  const visibleOffers = new Set(actor.incomingOffers?.map((offer) => offer.id))
  moves.confirmAllianceLeave = alliancesOpen
  moves.pact = alliancesOpen && !alliance
  moves.sponsorGroup = alliancesOpen && !alliance
  for (const { intent, disabled, resourceShortfall } of getLiveConversationChoices(
    state,
    actor.id,
    alliance?.id
  )) {
    if (disabled && !resourceShortfall) continue
    const { actionId, subjectId, interactionId, choiceId } = intent
    if (intent.kind === 'social' && actionId && actionId !== 'proposeAlliance')
      addMoveSubject(moves.social, actionId, subjectId)
    else if (
      intent.kind === 'incoming' &&
      interactionId &&
      choiceId &&
      visibleOffers.has(interactionId)
    ) {
      const options = (incoming[interactionId] ??= [])
      if (!options.includes(choiceId)) options.push(choiceId)
    } else if (intent.kind === 'alliance' && alliancesOpen && actionId && !intent.interactionId) {
      if (actionId === 'found') moves.found = true
      else if (intent.allianceId) {
        const group = visibleAlliances.get(intent.allianceId)
        if (group && (!subjectId || actionId === 'admit' || group.memberIds.includes(subjectId)))
          addMoveSubject((moves.alliances[group.id] ??= {}), actionId, subjectId)
      }
    } else if (intent.kind === 'vote_commitment' && subjectId) moves.voteTargets.push(subjectId)
    else if (intent.kind === 'investigate' && subjectId) {
      moves.investigationContacts.push(subjectId)
      const humanId = state.game.players.find((player) => player.isUser)?.id
      if (humanId && canLobbyOpeningNomination(state.game, subjectId, humanId))
        moves.nominationLobbyContacts?.push(subjectId)
    }
  }
  if (!alliance)
    moves.reportContacts = [
      ...new Set(
        (state.game.liveSeason?.tasks ?? [])
          .filter((task) => task.actorId === actor.id)
          .map((task) => task.contactId)
      ),
    ]
  return moves
}

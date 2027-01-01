import type { AppDispatch, RootState } from '../../store/store'
import { markLiveSeasonReplyApplied, spendWeekendSocialResources } from '../../store/gameSlice'
import { applyEnergyDelta, recordSocialAction } from '../../social/socialSlice'
import { isUnrequestedSocialIntent } from './personalDisclosure'
import { buildLiveSeasonContext } from './context'
import {
  executeLiveConversationCommand,
  readPrivateGameVotePromise,
  voteCommitmentAvailability,
} from './commands'
import { recordLiveConversationEntry } from './conversationState'
import { applyLiveSeasonReplyEffect } from './effects'
import { readOwnAllianceDeparture } from './allianceDeparture'
import { canApplyLiveSeasonReply } from './receiptScope'
import {
  matchesLiveSeasonContextKey,
  type LiveSeasonContext,
  type LiveSeasonReplyEffect,
  type LiveSeasonReplyReceipt,
} from './protocol'
import { normalizeLivePrivateIntent, type LiveConversationEntry } from './conversationTypes'
import { conversationWithoutVotePromise, votePromiseQuestion } from './votePromiseIntent'
import { getLiveSocialResources, liveChatSocialEnergyNotice } from './socialResources'

/** Ordinary conversation cannot farm unlimited positive relationship points. */
function boundedConversationEffect(
  state: RootState,
  receipt: LiveSeasonReplyReceipt
): LiveSeasonReplyEffect {
  const humanId = state.game.players.find(({ isUser }) => isUser)?.id
  const exchanges = humanId
    ? state.social.reality.events.filter((event) => {
        if (event.type !== 'LIVE_CONVERSATION' || event.day !== receipt.day) return false
        const change = event.relationshipDeltas?.[receipt.targetId]?.[humanId]
        return (
          change &&
          (change.warmth ?? 0) +
            (change.trust ?? 0) +
            (change.respect ?? 0) -
            (change.suspicion ?? 0) >
            0
        )
      }).length
    : 0
  const positiveLimit = exchanges < 2 ? 2 : exchanges < 4 ? 1 : 0
  const clamp = (value: number) => Math.max(-2, Math.min(2, Math.round(value)))
  return {
    warmth: Math.min(positiveLimit, clamp(receipt.effect.warmth)),
    trust: Math.min(positiveLimit, clamp(receipt.effect.trust)),
    respect: Math.min(positiveLimit, clamp(receipt.effect.respect)),
    suspicion: Math.max(-positiveLimit, clamp(receipt.effect.suspicion)),
  }
}

/**
 * Receipts are proposals until applied to the same current game snapshot. Save
 * their authoritative result before the transport publishes the provider text.
 */
export function applyLiveConversationReceipt(
  dispatch: AppDispatch,
  getState: () => RootState,
  receipt: LiveSeasonReplyReceipt,
  userText?: string,
  sentContext?: LiveSeasonContext
): LiveConversationEntry | null {
  const state = getState()
  const live = state.game.liveSeason
  if (!live?.enabled || state.game.gameId !== receipt.seasonId) return null
  const existing = live.conversationEntries?.find((entry) => entry.requestId === receipt.requestId)
  if (existing) return existing
  if (live.appliedReplyIds.includes(receipt.requestId)) return null
  const context = buildLiveSeasonContext(state, receipt.targetId, '', receipt.allianceId)
  // Match the exact representation negotiated when this turn was first sent.
  if (context && sentContext && sentContext.publishedResults === undefined)
    delete context.publishedResults
  if (
    context?.expansionRules?.format === 'cupid_broken' &&
    sentContext &&
    !sentContext.expansionRules
  )
    delete context.expansionRules
  const entry: LiveConversationEntry = {
    id: `live:${receipt.seasonId}:${receipt.requestId}`,
    requestId: receipt.requestId,
    targetId: receipt.targetId,
    ...(receipt.allianceId
      ? { allianceId: receipt.allianceId, audienceIds: receipt.audienceIds }
      : {}),
    day: receipt.day,
    phase: receipt.phase,
    createdAt: Date.now(),
    source: 'ai',
    ...(userText ? { userText } : {}),
    reply: receipt.text,
    status: 'completed',
  }
  if (
    !context ||
    context.gameOver ||
    (context.alliance &&
      JSON.stringify([...(receipt.audienceIds ?? [])].sort()) !==
        JSON.stringify([...context.alliance.memberIds].sort())) ||
    !canApplyLiveSeasonReply(state.game, receipt) ||
    !matchesLiveSeasonContextKey(context, receipt.contextKey)
  ) {
    const stale: LiveConversationEntry = {
      ...entry,
      status: 'stale',
      reply:
        context?.language === 'bg'
          ? 'Играта продължи, преди да пристигне отговорът. Можеш да попиташ отново за текущата ситуация.'
          : 'The game moved on before the reply arrived. You can ask again about the current situation.',
    }
    dispatch(recordLiveConversationEntry({ seasonId: receipt.seasonId, entry: stale }))
    return stale
  }
  if (context.alliance) entry.audienceIds = [...context.alliance.memberIds]

  const paysSocialEnergy = receipt.kind === 'chat' && receipt.socialEnergyCost === 1
  const energyBefore = getLiveSocialResources(state, context.humanId).energy
  if (paysSocialEnergy && energyBefore < 1) {
    const unavailable: LiveConversationEntry = {
      ...entry,
      status: 'unavailable',
      replySpeaker: 'system',
      reply: liveChatSocialEnergyNotice(context.language === 'bg'),
      requiredResources: { energy: 1, influence: 0, info: 0 },
    }
    dispatch(recordLiveConversationEntry({ seasonId: receipt.seasonId, entry: unavailable }))
    return unavailable
  }
  const spendChatEnergy = (alreadySpent = 0) => {
    if (!paysSocialEnergy) return
    const energy = 1 - Math.max(0, alreadySpent)
    if (energy <= 0) return
    if (getState().game.weekendInterlude?.active)
      dispatch(spendWeekendSocialResources({ energy, influence: 0, info: 0 }))
    else dispatch(applyEnergyDelta({ playerId: context.humanId, delta: -energy }))
  }

  if (
    receipt.kind === 'chat' &&
    receipt.intent?.kind === 'alliance' &&
    receipt.intent.actionId === 'leave'
  ) {
    const group = context.actor.sharedAlliances?.find(({ id }) => id === receipt.intent?.allianceId)
    if (group && readOwnAllianceDeparture(userText ?? '')) {
      const offer: LiveConversationEntry = {
        ...entry,
        intent: receipt.intent,
        status: 'pending',
        replySpeaker: 'housemate',
        confirmAllianceLeave: true,
        reply:
          context.language === 'bg'
            ? 'Разбирам. Потвърди, ако решението ти е окончателно.'
            : 'I hear you. Confirm when you’re ready to make it official.',
      }
      dispatch(markLiveSeasonReplyApplied(receipt))
      dispatch(recordLiveConversationEntry({ seasonId: receipt.seasonId, entry: offer }))
      return offer
    }
    entry.reply =
      context.language === 'bg'
        ? 'Кажи кой от вас иска да напусне съюза.'
        : 'Tell me who wants to leave the alliance.'
    dispatch(markLiveSeasonReplyApplied(receipt))
    dispatch(recordLiveConversationEntry({ seasonId: receipt.seasonId, entry }))
    return entry
  }

  const proposedIntent = receipt.intent
    ? normalizeLivePrivateIntent(
        receipt.intent,
        context.humanId,
        context.alliance ? undefined : receipt.targetId,
        userText ?? ''
      )
    : undefined
  const vote =
    receipt.kind === 'chat' && !context.alliance
      ? readPrivateGameVotePromise(state.game, receipt.targetId, userText ?? '')
      : null
  const voteIntent = vote
    ? { kind: 'vote_commitment' as const, subjectId: vote.subject.id }
    : undefined
  const clarifyingVote = vote?.kind === 'clarify'
  const intent =
    vote?.kind === 'commit'
      ? voteIntent
      : proposedIntent?.kind === 'vote_commitment' || clarifyingVote
        ? undefined
        : proposedIntent
  if (
    clarifyingVote &&
    voteIntent &&
    !voteCommitmentAvailability(state, receipt.targetId, voteIntent)
  )
    entry.reply = votePromiseQuestion(vote.subject.name, context.language)
  else if (proposedIntent?.kind === 'vote_commitment' && !intent)
    entry.reply = conversationWithoutVotePromise(receipt.text, context.language)

  if (
    receipt.kind === 'chat' &&
    intent &&
    !isUnrequestedSocialIntent(
      intent,
      userText ?? '',
      context.humanId,
      context.alliance ? undefined : receipt.targetId,
      context.cast
    )
  ) {
    dispatch(markLiveSeasonReplyApplied(receipt))
    if (!getState().game.liveSeason?.appliedReplyIds.includes(receipt.requestId)) return null
    const result = dispatch(
      executeLiveConversationCommand({
        requestId: receipt.requestId,
        seasonId: receipt.seasonId,
        targetId: receipt.targetId,
        day: receipt.day,
        phase: receipt.phase,
        source: 'ai',
        userText,
        intent,
        ...(context.alliance
          ? { allianceId: context.alliance.id, audienceIds: context.alliance.memberIds }
          : {}),
      })
    )
    // Let the action check the same wallet shown in Social. Its price covers the
    // chat fee, and blocked actions leave the wallet available for a retry.
    if (
      result.status === 'completed' ||
      result.status === 'pending' ||
      (result.status === 'declined' && result.replySpeaker === 'housemate')
    )
      spendChatEnergy(energyBefore - getLiveSocialResources(getState(), context.humanId).energy)
    return result
  }

  const effect =
    receipt.kind === 'initiative' || receipt.intent || clarifyingVote
      ? { warmth: 0, trust: 0, respect: 0, suspicion: 0 }
      : boundedConversationEffect(state, receipt)
  if (!applyLiveSeasonReplyEffect(dispatch, getState, { ...receipt, effect })) return null
  spendChatEnergy()
  const savedNominees = context.actor.ownNominationPlan?.nomineeIds
  if (
    receipt.disclosedNomineeIds?.length &&
    JSON.stringify(receipt.disclosedNomineeIds) === JSON.stringify(savedNominees)
  )
    entry.disclosedNomineeIds = [...receipt.disclosedNomineeIds]
  const human = state.game.players.find((player) => player.isUser)!
  // Greetings/empty responses and unsolicited NPC openers do not replace a
  // player's meaningful participation. Private chats never grant public credit.
  if (receipt.kind === 'chat' && (userText?.match(/\p{L}/gu)?.length ?? 0) >= 8) {
    dispatch(
      recordSocialAction({
        entry: {
          id: `live-participation:${receipt.seasonId}:${receipt.requestId}`,
          actionId: 'live_conversation',
          actorId: human.id,
          targetId: receipt.targetId,
          week: receipt.day,
          phase: receipt.phase,
          cost: 0,
          costs: { energy: 0, influence: 0, info: 0 },
          delta: 0,
          outcome: 'success',
          newEnergy: getLiveSocialResources(getState(), human.id).energy,
          timestamp: Date.now(),
          source: 'manual',
          visibility: context.alliance ? 'GROUP_VISIBLE' : 'PAIR_ONLY',
          narrative: entry.reply,
        },
      })
    )
  }
  // Use the acknowledged emotional response rather than asking a model again.
  const { warmth, trust, respect, suspicion } = effect
  if (
    receipt.kind === 'chat' &&
    (userText?.match(/\p{L}[\p{L}\p{M}]*/gu)?.length ?? 0) >= 4 &&
    Math.min(warmth, trust, respect) >= 0 &&
    warmth + trust + respect >= 2 &&
    suspicion <= 0 &&
    !live.conversationEntries?.some(
      (previous) =>
        previous.day === receipt.day &&
        previous.targetId === receipt.targetId &&
        previous.likedByHousemate
    )
  )
    entry.likedByHousemate = true
  dispatch(recordLiveConversationEntry({ seasonId: receipt.seasonId, entry }))
  return entry
}

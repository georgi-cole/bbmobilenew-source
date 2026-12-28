import { hasPresentationEventClaim } from '../../broadcasting/fauxTvPresentation'
import {
  isCurrentIncomingConversation,
  isRequiredIncomingDecision,
} from '../../social/incomingDecisions'
import { getLohOpeningWarningFollowUp } from '../../social/lohNominationPlanCopy'
import { getIncomingHousemateReply } from '../../social/incomingInteractionPresentation'
import { respondToIncomingInteraction } from '../../social/incomingInteractions'
import { getIncomingSocialModuleAvailability } from '../../social/socialModuleAvailability'
import { getIncomingInteractionResponsePolicy } from '../../social/socialRuntimeConfig'
import {
  closeIncomingInbox,
  markIncomingInteractionRead,
  openSocialPanel,
  updateRelationship,
} from '../../social/socialSlice'
import type { IncomingInteraction } from '../../social/types'
import { claimPresentationEvent } from '../../store/gameSlice'
import type { AppDispatch, RootState } from '../../store/store'
import type { GameState } from '../../types'
import { liveSeasonClient, liveSeasonFallbackReason, type LiveSeasonClientState } from './client'
import {
  liveIncomingEntryId,
  recordLiveConversationEntry,
  voiceLiveIncomingEntry,
} from './conversationState'
import {
  isLiveSeasonChatPhase,
  type LiveSeasonIncomingOrigin,
  type LiveSeasonMessage,
} from './protocol'
import { captureLiveIncomingOrigin } from './incomingTopic'
import { isLiveSeasonRuntime } from './runtime'

const incomingClaim = (game: GameState) => ({
  gameId: game.gameId,
  runId: 'live-incoming',
  eventId: `${game.week}:${game.phase}`,
})

export function selectLiveInitiative(game: GameState, client: LiveSeasonClientState) {
  if (
    !isLiveSeasonRuntime ||
    !game.liveSeason?.enabled ||
    game.phase !== 'social_1' ||
    client.session?.seasonId !== game.gameId ||
    hasPresentationEventClaim(game.presentationEventClaims, incomingClaim(game))
  )
    return undefined
  const activeSenders = new Set(
    game.players
      .filter((player) => !player.isUser && !['evicted', 'jury'].includes(player.status))
      .map(({ id }) => id)
  )
  return client.session.messages
    .filter(
      (message) =>
        message.day === game.week &&
        message.kind === 'initiative' &&
        message.role === 'assistant' &&
        activeSenders.has(message.targetId)
    )
    .at(-1)
}

function recordWalkAway(
  game: GameState,
  id: string,
  actor: { id: string; name: string },
  bg: boolean
) {
  const requestId = `${liveIncomingEntryId(id)}:ignored`
  return recordLiveConversationEntry({
    seasonId: game.gameId,
    entry: {
      id: requestId,
      requestId,
      targetId: actor.id,
      day: game.week,
      phase: game.phase,
      createdAt: Date.now(),
      source: 'incoming',
      replySpeaker: 'system',
      status: 'completed',
      reply: bg
        ? `Ти се отдалечи и остави ${actor.name} без отговор.`
        : `You walked away and left ${actor.name} without a response.`,
    },
  })
}

export function finishLiveInitiative(
  message: LiveSeasonMessage,
  choice: 'open' | 'ignore',
  bg: boolean
) {
  return (dispatch: AppDispatch, getState: () => RootState) => {
    const { game } = getState()
    const actor = game.players.find((player) => player.id === message.targetId)
    const human = game.players.find((player) => player.isUser)
    if (
      !game.liveSeason?.enabled ||
      game.phase !== 'social_1' ||
      game.week !== message.day ||
      !actor ||
      ['evicted', 'jury'].includes(actor.status) ||
      !human ||
      hasPresentationEventClaim(game.presentationEventClaims, incomingClaim(game))
    )
      return
    dispatch(claimPresentationEvent(incomingClaim(game)))
    if (choice === 'open') {
      dispatch(closeIncomingInbox())
      dispatch(
        openSocialPanel({
          targetId: actor.id,
          actionId: 'live_chat',
          incomingRequestId: message.requestId,
        })
      )
      return
    }
    dispatch(
      updateRelationship({ source: actor.id, target: human.id, delta: -2, actionSource: 'manual' })
    )
    dispatch(recordWalkAway(game, message.id, actor, bg))
  }
}

/** A current scripted opener takes precedence over an autonomous greeting. */
export function selectUnreadLiveIncoming(state: RootState, client: LiveSeasonClientState) {
  const { game, social } = state
  if (
    !isLiveSeasonRuntime ||
    !game.liveSeason?.enabled ||
    !isLiveSeasonChatPhase(game.phase) ||
    !getIncomingSocialModuleAvailability(game).canOpen ||
    liveSeasonFallbackReason(client, game.gameId, game.week)
  )
    return undefined

  const activeSenders = new Set(
    game.players
      .filter((player) => !player.isUser && !['evicted', 'jury'].includes(player.status))
      .map(({ id }) => id)
  )
  return (social.incomingInteractions ?? [])
    .filter(
      (interaction) =>
        !interaction.read &&
        activeSenders.has(interaction.fromId) &&
        getIncomingInteractionResponsePolicy(interaction) !== 'readOnly' &&
        isCurrentIncomingConversation(state, interaction)
    )
    .sort(
      (left, right) =>
        Number(isRequiredIncomingDecision(state, right)) -
          Number(isRequiredIncomingDecision(state, left)) || left.createdAt - right.createdAt
    )[0]
}

export function incomingConversationText(game: GameState, interaction: IncomingInteraction) {
  if (!interaction.resolved && interaction.payload?.scenarioKey === 'background_nominate_human') {
    const human = game.players.find((player) => player.isUser)
    if (human) {
      return getLohOpeningWarningFollowUp(game, interaction.fromId, human.id) ?? interaction.text
    }
  }
  return interaction.text
}

export function recordLiveIncomingOpener(
  game: GameState,
  id: string,
  actorId: string,
  text: string,
  focus = true,
  incomingOrigin?: LiveSeasonIncomingOrigin
) {
  const requestId = liveIncomingEntryId(id)
  return recordLiveConversationEntry({
    seasonId: game.gameId,
    focusIncoming: focus,
    entry: {
      id: requestId,
      requestId,
      targetId: actorId,
      // The inbox's deterministic authoring timestamp is unrelated to the
      // live conversation clock. Record when the player opens the message.
      day: game.week,
      phase: game.phase,
      createdAt: Date.now(),
      source: 'incoming',
      reply: text,
      replySpeaker: 'housemate',
      ...(incomingOrigin ? { incomingOrigin } : {}),
      status: 'completed',
    },
  })
}

function incomingOrigin(state: RootState, interaction: IncomingInteraction, text: string) {
  const { game } = state
  const human = game.players.find(({ isUser }) => isUser)
  return (
    human &&
    captureLiveIncomingOrigin(
      state,
      interaction.fromId,
      human.id,
      { day: game.week, phase: game.phase },
      text,
      interaction
    )
  )
}

export function finishLiveIncoming(id: string, choice: 'open' | 'ignore', bg: boolean) {
  return (dispatch: AppDispatch, getState: () => RootState) => {
    const state = getState()
    const { game } = state
    const interaction = state.social.incomingInteractions.find((item) => item.id === id)
    const actor = interaction && game.players.find((item) => item.id === interaction.fromId)
    if (
      !isLiveSeasonRuntime ||
      !game.liveSeason?.enabled ||
      !interaction ||
      !actor ||
      !isCurrentIncomingConversation(state, interaction) ||
      getIncomingInteractionResponsePolicy(interaction) === 'readOnly'
    )
      return

    const opener = incomingConversationText(game, interaction)
    dispatch(
      recordLiveIncomingOpener(
        game,
        id,
        actor.id,
        opener,
        choice === 'open',
        incomingOrigin(state, interaction, opener)
      )
    )
    if (choice === 'open') {
      dispatch(markIncomingInteractionRead(id))
      dispatch(closeIncomingInbox())
      dispatch(
        openSocialPanel({
          targetId: actor.id,
          actionId: 'live_chat',
          incomingRequestId: liveIncomingEntryId(id),
        })
      )
      return
    }

    dispatch(respondToIncomingInteraction({ interactionId: id, responseType: 'ignore' }))
    const settled = getState().social.incomingInteractions.find((item) => item.id === id)
    if (!settled?.resolved || settled.resolvedWith !== 'ignore') return
    dispatch(recordWalkAway(game, id, actor, bg))
  }
}

/** Quick replies use the standard incoming rules and also continue the private transcript. */
export function replyToLiveIncoming(id: string, choiceId: string, label: string, bg: boolean) {
  return (dispatch: AppDispatch, getState: () => RootState) => {
    const state = getState()
    const { game } = state
    const interaction = state.social.incomingInteractions.find((item) => item.id === id)
    dispatch(respondToIncomingInteraction({ interactionId: id, choiceId }))
    if (
      !isLiveSeasonRuntime ||
      !game.liveSeason?.enabled ||
      !isLiveSeasonChatPhase(game.phase) ||
      !interaction ||
      getIncomingInteractionResponsePolicy(interaction) === 'readOnly'
    )
      return

    const updated = getState().social.incomingInteractions.find((item) => item.id === id)
    if (updated === interaction || !updated) return
    if (updated.resolved && updated.resolutionOrigin !== 'player') return

    const actor = game.players.find((player) => player.id === updated.fromId)
    if (!actor || actor.isUser || ['evicted', 'jury'].includes(actor.status)) return

    const opening = incomingConversationText(game, interaction)
    dispatch(
      recordLiveIncomingOpener(
        game,
        id,
        actor.id,
        opening,
        true,
        incomingOrigin(state, interaction, opening)
      )
    )
    const housemateReply =
      updated.resolved || updated.dialogue !== interaction.dialogue
        ? getIncomingHousemateReply(updated)
        : undefined
    const outcome =
      updated.resolved || updated.outcomeText !== interaction.outcomeText
        ? (updated.receipt?.text ?? updated.outcomeText)
        : undefined
    const actionReaction = Boolean(
      updated.resolved && updated.reactionText?.startsWith(`${actor.name} reacts: `)
    )
    const reassuredAboutProtection =
      actionReaction &&
      updated.payload?.originActionId === 'protect' &&
      (updated.resolvedWith === 'positive' || updated.resolvedWith === 'accept')
    const userText =
      reassuredAboutProtection && label === 'Reassure them'
        ? bg
          ? 'Искам да сме на една страна.'
          : 'I want us to be on the same side.'
        : label
    const spoken = reassuredAboutProtection
      ? bg
        ? 'Държа на предложението си. Кажи ми от каква подкрепа имаш нужда.'
        : 'My offer still stands. Tell me what support you need.'
      : actionReaction
        ? undefined
        : housemateReply
    const reply = spoken ?? outcome ?? housemateReply
    if (!reply) return
    const requestId = `${liveIncomingEntryId(id)}:${updated.resolved ? 'response' : choiceId}`
    dispatch(
      recordLiveConversationEntry({
        seasonId: game.gameId,
        entry: {
          id: requestId,
          requestId,
          targetId: actor.id,
          day: game.week,
          phase: game.phase,
          createdAt: Date.now(),
          source: 'incoming',
          userText,
          reply,
          replySpeaker: spoken ? 'housemate' : 'system',
          status: updated.resolved ? 'completed' : 'pending',
        },
      })
    )
    if (!actionReaction || !housemateReply || updated.receipt?.kind === 'gameplay') return
    void liveSeasonClient
      .voiceIncomingReply({
        requestId,
        kind: 'incoming_reply',
        text: userText.slice(0, 160),
        context: {
          seasonId: game.gameId,
          day: game.week,
          phase: game.phase,
          language: bg ? 'bg' : 'en',
          activeHousemates: game.players.filter(
            ({ status }) => status !== 'evicted' && status !== 'jury'
          ).length,
          actorId: actor.id,
          actorName: actor.name.slice(0, 80),
          opening: opening.slice(0, 420),
          outcome: housemateReply.slice(0, 520),
        },
      })
      .then((voiced) => {
        if (voiced)
          dispatch(
            voiceLiveIncomingEntry({
              seasonId: game.gameId,
              requestId,
              originalReply: reply,
              reply: voiced,
            })
          )
      })
  }
}

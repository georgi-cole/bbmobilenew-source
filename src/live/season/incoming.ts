import { hasPresentationEventClaim } from '../../broadcasting/fauxTvPresentation'
import {
  isCurrentIncomingConversation,
  isRequiredIncomingDecision,
} from '../../social/incomingDecisions'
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
import { liveSeasonFallbackReason, type LiveSeasonClientState } from './client'
import { liveIncomingEntryId, recordLiveConversationEntry } from './conversationState'
import { isLiveSeasonChatPhase, type LiveSeasonMessage } from './protocol'
import { isLiveSeasonRuntime } from './runtime'

const popupClaim = (game: GameState) => ({
  gameId: game.gameId,
  runId: 'live-incoming',
  eventId: `${game.week}:${game.phase}`,
})

export function selectLiveInitiativePopup(game: GameState, client: LiveSeasonClientState) {
  if (
    !isLiveSeasonRuntime ||
    !game.liveSeason?.enabled ||
    game.phase !== 'social_1' ||
    client.session?.seasonId !== game.gameId ||
    hasPresentationEventClaim(game.presentationEventClaims, popupClaim(game))
  )
    return undefined
  return client.session.messages
    .filter(
      (message) =>
        message.day === game.week && message.kind === 'initiative' && message.role === 'assistant'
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
  choice: 'open' | 'ignore' | 'pass',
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
      !human ||
      hasPresentationEventClaim(game.presentationEventClaims, popupClaim(game))
    )
      return
    dispatch(claimPresentationEvent(popupClaim(game)))
    if (choice === 'pass') return
    if (choice === 'open') {
      dispatch(openSocialPanel({ targetId: actor.id, actionId: 'live_chat' }))
      return
    }
    dispatch(
      updateRelationship({ source: actor.id, target: human.id, delta: -2, actionSource: 'manual' })
    )
    dispatch(recordWalkAway(game, message.id, actor, bg))
  }
}

/** One opener per window, with any additional messages available in Incoming. */
export function selectLiveIncomingPopup(state: RootState, client: LiveSeasonClientState) {
  const { game, social } = state
  if (
    !isLiveSeasonRuntime ||
    !game.liveSeason?.enabled ||
    !isLiveSeasonChatPhase(game.phase) ||
    !getIncomingSocialModuleAvailability(game).canOpen ||
    liveSeasonFallbackReason(client, game.gameId, game.week) ||
    hasPresentationEventClaim(game.presentationEventClaims, popupClaim(game))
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

export function recordLiveIncomingOpener(
  game: GameState,
  id: string,
  actorId: string,
  text: string,
  interaction?: IncomingInteraction
) {
  const requestId = liveIncomingEntryId(id)
  return recordLiveConversationEntry({
    seasonId: game.gameId,
    entry: {
      id: requestId,
      requestId,
      targetId: actorId,
      day: interaction?.createdDay ?? interaction?.createdWeek ?? game.week,
      phase: interaction?.createdPhase ?? game.phase,
      createdAt: interaction?.createdAt ?? Date.now(),
      source: 'incoming',
      reply: text,
      replySpeaker: 'housemate',
      status: 'completed',
    },
  })
}

export function finishLiveIncoming(
  id: string,
  choice: 'open' | 'ignore' | 'pass',
  client: LiveSeasonClientState,
  bg: boolean
) {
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

    if (selectLiveIncomingPopup(state, client)?.id === id)
      dispatch(claimPresentationEvent(popupClaim(game)))
    dispatch(recordLiveIncomingOpener(game, id, actor.id, interaction.text, interaction))
    if (choice !== 'ignore') {
      dispatch(markIncomingInteractionRead(id))
      if (choice === 'open') {
        dispatch(closeIncomingInbox())
        dispatch(openSocialPanel({ targetId: actor.id, actionId: 'live_chat' }))
      }
      return
    }

    dispatch(respondToIncomingInteraction({ interactionId: id, responseType: 'ignore' }))
    const settled = getState().social.incomingInteractions.find((item) => item.id === id)
    if (!settled?.resolved || settled.resolvedWith !== 'ignore') return
    dispatch(recordWalkAway(game, id, actor, bg))
  }
}

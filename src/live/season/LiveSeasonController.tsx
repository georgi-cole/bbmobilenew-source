import { useEffect, useRef } from 'react'
import { useStore } from 'react-redux'
import { useI18n } from '../../i18n'
import { canUseAdultServices } from '../../safety/playerSafety'
import { getStatus as getSocialDriverStatus } from '../../social/socialAIDriver'
import { isCurrentIncomingConversation } from '../../social/incomingDecisions'
import { getIncomingInteractionResponseOptions } from '../../social/incomingInteractionPresentation'
import { getIncomingInteractionResponsePolicy } from '../../social/socialRuntimeConfig'
import { openIncomingInbox } from '../../social/socialSlice'
import { getInteractionSocialMode } from '../../social/socialMode'
import { useAppSelector } from '../../store/hooks'
import type { AppDispatch, RootState } from '../../store/store'
import { configureClassicLiveChat } from '../../store/gameSlice'
import { canEnableClassicLiveChat } from './classicHybrid'
import { liveSeasonClient, liveSeasonFallbackReason, useLiveSeasonClient } from './client'
import { buildLiveSeasonContext, getLiveSeasonContextKey } from './context'
import { applyLiveConversationReceipt } from './coordinator'
import { scheduleSettledLiveInitiative } from './initiativeScheduling'
import {
  finishLiveIncoming,
  finishLiveInitiative,
  selectLiveInitiativePopup,
  selectLiveIncomingPopup,
} from './incoming'
import { isLiveSeasonRuntime } from './runtime'
import { fetchLiveSeasonPilot, liveSeasonPilotOrigin } from './pilotTransport'
import './LiveSeason.css'

/** Adds dialogue to the real season; AI latency never owns the phase transition. */
export default function LiveSeasonController({ active = true }: { active?: boolean }) {
  const appStore = useStore<RootState>()
  const { language } = useI18n()
  const bg = language.startsWith('bg')
  const enabled = useAppSelector(
    (state) => isLiveSeasonRuntime && state.game.liveSeason?.enabled === true
  )
  const seasonId = useAppSelector((state) => state.game.gameId)
  const game = useAppSelector((state) => state.game)
  const canEnableHybrid = isLiveSeasonRuntime && canEnableClassicLiveChat(game)
  const profileId = useAppSelector((state) =>
    state.profiles?.isGuest ? null : state.profiles?.activeProfileId
  )
  const day = useAppSelector((state) => state.game.week)
  const phase = useAppSelector((state) => state.game.phase)
  const players = useAppSelector((state) => state.game.players)
  const complete = useAppSelector((state) => state.finale?.isComplete === true)
  const socialOpen = useAppSelector((state) => state.social.panelOpen)
  const inboxOpen = useAppSelector((state) => state.social.incomingInboxOpen)
  const client = useLiveSeasonClient()
  const popup = useAppSelector((state) => selectLiveIncomingPopup(state, client))
  const popupHasChoices = useAppSelector(
    (state) =>
      popup !== undefined &&
      getIncomingInteractionResponseOptions(
        popup.type,
        popup,
        undefined,
        getInteractionSocialMode(popup, state) === 'drama',
        state.game
      ).length > 0
  )
  const attemptedInitiatives = useRef(new Set<string>())
  const human = players.find((player) => player.isUser)
  const canParticipate = Boolean(
    human &&
    !['evicted', 'jury'].includes(human.status) &&
    !complete &&
    !players.some((player) => player.isWinner === true)
  )

  useEffect(() => {
    if (!active || !canParticipate || !canEnableHybrid) return
    if (!liveSeasonPilotOrigin) {
      appStore.dispatch(configureClassicLiveChat())
      return
    }
    if (!profileId || !canUseAdultServices()) return

    const request = new AbortController()
    const timeout = window.setTimeout(() => request.abort(), 10_000)
    void fetchLiveSeasonPilot('/live-season/access', { signal: request.signal, cache: 'no-store' })
      .then(async (response) => {
        if (!response.ok || (await response.json()).available !== true || request.signal.aborted)
          return
        const state = appStore.getState()
        if (
          state.game.gameId === seasonId &&
          !state.profiles.isGuest &&
          state.profiles.activeProfileId === profileId &&
          canUseAdultServices()
        )
          appStore.dispatch(configureClassicLiveChat())
      })
      .catch(() => undefined)
      .finally(() => window.clearTimeout(timeout))
    return () => {
      window.clearTimeout(timeout)
      request.abort()
    }
  }, [active, appStore, canEnableHybrid, canParticipate, day, profileId, seasonId])

  useEffect(() => {
    liveSeasonClient.setScope(enabled ? seasonId : null, day)
    if (enabled) void liveSeasonClient.refresh()
  }, [enabled, seasonId, day, phase])

  useEffect(() => {
    if (
      !enabled ||
      !active ||
      client.error !== 'server_unavailable' ||
      client.loading ||
      client.busy
    )
      return
    const retry = window.setTimeout(() => void liveSeasonClient.refresh(), 2500)
    return () => window.clearTimeout(retry)
  }, [enabled, active, client.error, client.loading, client.busy])

  useEffect(
    () =>
      liveSeasonClient.onReceipt((receipt, request) => {
        const state = appStore.getState()
        if (!isLiveSeasonRuntime || state.game.liveSeason?.enabled !== true) return
        applyLiveConversationReceipt(
          appStore.dispatch as AppDispatch,
          () => appStore.getState(),
          receipt,
          request?.text
        )
      }),
    [appStore]
  )

  useEffect(() => {
    if (
      !enabled ||
      !active ||
      !canParticipate ||
      phase !== 'social_1' ||
      client.loading ||
      client.busy ||
      client.pending ||
      popup ||
      client.seasonId !== seasonId ||
      client.day !== day ||
      client.session?.seasonId !== seasonId ||
      !client.session.configured ||
      !client.session.available ||
      liveSeasonFallbackReason(client, seasonId, day)
    )
      return
    const requestId = `initiative:${seasonId}:${day}`
    if (
      attemptedInitiatives.current.has(requestId) ||
      client.session.messages.some(
        (message) => message.kind === 'initiative' && message.day === day
      )
    )
      return
    return scheduleSettledLiveInitiative({
      subscribe: appStore.subscribe,
      driverRunning: () => getSocialDriverStatus().running,
      read: () => {
        const state = appStore.getState()
        const currentClient = liveSeasonClient.getSnapshot()
        if (
          !state.game.liveSeason?.enabled ||
          state.game.gameId !== seasonId ||
          state.game.week !== day ||
          state.game.phase !== 'social_1' ||
          currentClient.loading ||
          currentClient.busy ||
          currentClient.pending ||
          currentClient.seasonId !== seasonId ||
          currentClient.day !== day ||
          currentClient.session?.seasonId !== seasonId ||
          !currentClient.session.configured ||
          !currentClient.session.available ||
          liveSeasonFallbackReason(currentClient, seasonId, day) ||
          attemptedInitiatives.current.has(requestId) ||
          currentClient.session.messages.some(
            (message) => message.kind === 'initiative' && message.day === day
          )
        )
          return null
        // Existing, still-actionable offers already invite the player into this
        // conversation. Expired offers and legacy createdWeek fields are respected.
        if (
          state.social.incomingInteractions?.some(
            (interaction) =>
              !interaction.read &&
              getIncomingInteractionResponsePolicy(interaction) !== 'readOnly' &&
              isCurrentIncomingConversation(state, interaction)
          )
        )
          return null
        const available = state.game.players.filter(
          (player) => !player.isUser && player.status !== 'evicted' && player.status !== 'jury'
        )
        const actor = available[(day - 1) % available.length]
        if (!actor) return null
        const context = buildLiveSeasonContext(state, actor.id)
        if (
          !context?.humanActive ||
          context.gameOver ||
          context.socialAvailable === false ||
          context.phase !== 'social_1'
        )
          return null
        return { key: getLiveSeasonContextKey(context), value: context }
      },
      start: (context) => {
        // Both this lifetime guard and the server's persistent day key prevent
        // repeated automatic requests on rendering, refresh or restored seasons.
        attemptedInitiatives.current.add(requestId)
        void liveSeasonClient.send(context, '', 'initiative', requestId).catch(() => undefined)
      },
    })
  }, [enabled, active, canParticipate, seasonId, day, phase, client, appStore, popup])

  const popupActor = popup && players.find(({ id }) => id === popup.fromId)
  if (active && enabled && canParticipate && !socialOpen && !inboxOpen && popup && popupActor) {
    const respond = (choice: 'open' | 'ignore') =>
      (appStore.dispatch as AppDispatch)(finishLiveIncoming(popup.id, choice, client, bg))
    return (
      <aside
        className="live-season-incoming"
        aria-label={bg ? 'Нов LIVE разговор' : 'New LIVE conversation'}
      >
        <p role="status">
          <span>LIVE</span>
          <strong>{popupActor.name}</strong>
        </p>
        <p>{popup.text}</p>
        <div>
          <button type="button" onClick={() => respond('open')}>
            {bg ? 'Отвори разговора' : 'Open conversation'}
          </button>
          {popupHasChoices && (
            <button type="button" onClick={() => appStore.dispatch(openIncomingInbox(popup.id))}>
              {bg ? 'Избери отговор' : 'Reply with choices'}
            </button>
          )}
          <button type="button" onClick={() => respond('ignore')}>
            {bg ? 'Игнорирай' : 'Ignore'}
          </button>
        </div>
      </aside>
    )
  }

  const initiative = selectLiveInitiativePopup(game, client)
  const actor = initiative && players.find((player) => player.id === initiative.targetId)
  if (
    !active ||
    !enabled ||
    !canParticipate ||
    socialOpen ||
    inboxOpen ||
    phase !== 'social_1' ||
    !initiative ||
    !actor ||
    ['evicted', 'jury'].includes(actor.status)
  )
    return null

  return (
    <aside
      className="live-season-incoming"
      aria-label={bg ? 'Нов LIVE разговор' : 'New LIVE conversation'}
    >
      <p role="status">
        <span>LIVE</span>
        {bg ? `${actor.name} иска да говорите.` : `${actor.name} wants to talk.`}
      </p>
      <p>{initiative.text}</p>
      <div>
        <button
          type="button"
          onClick={() =>
            (appStore.dispatch as AppDispatch)(finishLiveInitiative(initiative, 'open', bg))
          }
        >
          {bg ? 'Отвори разговора' : 'Open conversation'}
        </button>
        <button
          type="button"
          onClick={() =>
            (appStore.dispatch as AppDispatch)(finishLiveInitiative(initiative, 'ignore', bg))
          }
        >
          {bg ? 'Игнорирай' : 'Ignore'}
        </button>
      </div>
    </aside>
  )
}

import { useEffect, useRef, useState } from 'react'
import { useStore } from 'react-redux'
import { useI18n } from '../../i18n'
import { openSocialPanel } from '../../social/socialSlice'
import { useAppSelector } from '../../store/hooks'
import type { RootState } from '../../store/store'
import { liveSeasonClient, useLiveSeasonClient } from './client'
import { buildLiveSeasonContext, getLiveSeasonContextKey } from './context'
import { applyLiveSeasonReplyEffect } from './effects'
import { isLiveSeasonRuntime } from './runtime'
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
  const day = useAppSelector((state) => state.game.week)
  const phase = useAppSelector((state) => state.game.phase)
  const players = useAppSelector((state) => state.game.players)
  const complete = useAppSelector((state) => state.finale?.isComplete === true)
  const socialOpen = useAppSelector((state) => state.social.panelOpen)
  const client = useLiveSeasonClient()
  const attemptedInitiatives = useRef(new Set<string>())
  const [dismissedNotice, setDismissedNotice] = useState<string | null>(null)
  const human = players.find((player) => player.isUser)
  const canParticipate = Boolean(
    human &&
    !['evicted', 'jury'].includes(human.status) &&
    !complete &&
    !players.some((player) => player.isWinner === true)
  )

  useEffect(() => {
    liveSeasonClient.setScope(enabled ? seasonId : null, day)
    if (enabled) void liveSeasonClient.refresh()
  }, [enabled, seasonId, day, phase])

  useEffect(
    () =>
      liveSeasonClient.onReceipt((receipt) => {
        const state = appStore.getState()
        if (!isLiveSeasonRuntime || state.game.liveSeason?.enabled !== true) return
        const current = buildLiveSeasonContext(state, receipt.targetId)
        if (!current || getLiveSeasonContextKey(current) !== receipt.contextKey) return
        applyLiveSeasonReplyEffect(appStore.dispatch, () => appStore.getState(), receipt)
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
      client.seasonId !== seasonId ||
      client.day !== day ||
      client.session?.seasonId !== seasonId ||
      !client.session.configured ||
      !client.session.available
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
    const state = appStore.getState()
    const available = state.game.players.filter(
      (player) => !player.isUser && player.status !== 'evicted' && player.status !== 'jury'
    )
    const actor = available[(day - 1) % available.length]
    if (!actor) return
    const context = buildLiveSeasonContext(state, actor.id)
    if (!context?.humanActive || context.gameOver || context.phase !== 'social_1') return
    // Both this lifetime guard and the server's persistent day key prevent
    // repeated automatic requests on rendering, refresh or restored seasons.
    attemptedInitiatives.current.add(requestId)
    void liveSeasonClient.send(context, '', 'initiative', requestId).catch(() => undefined)
  }, [enabled, active, canParticipate, seasonId, day, phase, client, appStore])

  const initiative =
    client.session?.seasonId === seasonId
      ? client.session.messages
          .filter(
            (message) =>
              message.day === day && message.kind === 'initiative' && message.role === 'assistant'
          )
          .at(-1)
      : undefined
  const actor = initiative && players.find((player) => player.id === initiative.targetId)
  if (
    !active ||
    !enabled ||
    !canParticipate ||
    socialOpen ||
    phase !== 'social_1' ||
    !initiative ||
    !actor ||
    ['evicted', 'jury'].includes(actor.status) ||
    dismissedNotice === initiative.id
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
      <div>
        <button
          type="button"
          onClick={() => {
            setDismissedNotice(initiative.id)
            appStore.dispatch(openSocialPanel({ targetId: actor.id, actionId: 'live_chat' }))
          }}
        >
          {bg ? 'Отвори разговора' : 'Open conversation'}
        </button>
        <button
          type="button"
          className="live-season-incoming__dismiss"
          aria-label={bg ? 'Скрий известието' : 'Dismiss notification'}
          onClick={() => setDismissedNotice(initiative.id)}
        >
          ×
        </button>
      </div>
    </aside>
  )
}

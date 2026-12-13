import { useEffect, useId, useRef, useState } from 'react'
import { useStore } from 'react-redux'
import { useI18n } from '../../i18n'
import { useAppSelector } from '../../store/hooks'
import type { RootState } from '../../store/store'
import type { Player } from '../../types'
import { liveSeasonClient, liveSeasonReason, useLiveSeasonClient } from './client'
import { buildLiveSeasonContext } from './context'
import { isLiveSeasonChatPhase, LIVE_SEASON_TEST_POLICY } from './protocol'
import { isLiveSeasonRuntime } from './runtime'
import LiveSeasonSettings from './LiveSeasonSettings'
import './LiveSeason.css'

export default function LiveSeasonConversation({ target }: { target?: Player | null }) {
  const appStore = useStore<RootState>()
  const game = useAppSelector((state) => state.game)
  const complete = useAppSelector((state) => state.finale?.isComplete === true)
  const { language } = useI18n()
  const bg = language.startsWith('bg')
  const id = useId()
  const client = useLiveSeasonClient()
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const log = useRef<HTMLDivElement>(null)
  const human = game.players.find((player) => player.isUser)
  const targetActive = target && !target.isUser && !['evicted', 'jury'].includes(target.status)
  const phaseOpen =
    isLiveSeasonChatPhase(game.phase) &&
    !complete &&
    !game.players.some((player) => player.isWinner === true)
  const humanActive = human && !['evicted', 'jury'].includes(human.status)
  const session = client.session?.seasonId === game.gameId ? client.session : null
  const messages = session?.messages.filter((message) => message.targetId === target?.id) ?? []
  const key = `${game.gameId}:${target?.id ?? ''}`
  const draft = drafts[key] ?? ''
  const waiting = client.busy || client.loading
  const canSend = Boolean(
    targetActive && humanActive && phaseOpen && session?.available && !waiting && !client.pending
  )
  const latestId = messages.at(-1)?.id

  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight
  }, [latestId, target?.id])

  async function send() {
    if (!canSend || !draft.trim() || !target) return
    const context = buildLiveSeasonContext(appStore.getState(), target.id)
    if (!context || !isLiveSeasonChatPhase(context.phase)) return
    try {
      await liveSeasonClient.send(context, draft)
      setDrafts((previous) => (previous[key] === draft ? { ...previous, [key]: '' } : previous))
    } catch {
      // Transport keeps unknown requests for exact retries and preserves the draft.
    }
  }

  if (!isLiveSeasonRuntime || game.liveSeason?.enabled !== true) return null

  return (
    <section className="live-season-chat" aria-labelledby={`${id}-title`}>
      <header className="live-season-chat__heading">
        <div>
          <span className="live-season-chat__mode">LIVE</span>
          <h3 id={`${id}-title`}>
            {target
              ? `${bg ? 'Разговор с' : 'Talk to'} ${target.name}`
              : bg
                ? 'Избери съквартирант за разговор'
                : 'Choose a housemate to talk to'}
          </h3>
        </div>
        {session && (
          <span className="live-season-chat__quota" aria-live="polite">
            {session.limit.remainingReplies}/{session.limit.dailyReplies}{' '}
            {bg ? `за Ден ${game.week}` : `for Day ${game.week}`}
          </span>
        )}
      </header>
      <div
        className="live-season-chat__log"
        ref={log}
        role="log"
        aria-label={bg ? 'История на разговора' : 'Conversation history'}
        aria-live="polite"
        aria-relevant="additions text"
        tabIndex={0}
      >
        {messages.length === 0 && (
          <p className="live-season-chat__empty">
            {target
              ? bg
                ? `Какво искаш да кажеш на ${target.name}?`
                : `What would you like to say to ${target.name}?`
              : bg
                ? 'Избери портрет от списъка по-горе.'
                : 'Choose a portrait from the roster above.'}
          </p>
        )}
        {messages.map((message) => (
          <article
            key={message.id}
            className={`live-season-chat__message live-season-chat__message--${message.role}`}
          >
            <header>
              <span>{message.role === 'user' ? (bg ? 'Ти' : 'You') : target?.name}</span>
              <small>
                {bg ? 'Ден' : 'Day'} {message.day}
                {message.kind === 'initiative' &&
                  (bg ? ' · започва разговор' : ' · starts a conversation')}
              </small>
            </header>
            <p>{message.text}</p>
          </article>
        ))}
      </div>

      {!phaseOpen ? (
        <p className="live-season-chat__notice" role="status">
          {liveSeasonReason('closed_window', bg)}
        </p>
      ) : !session?.available && !waiting ? (
        <div className="live-season-chat__fallback" role="status">
          <p className="live-season-chat__notice">
            <strong>
              {bg ? 'Сезонът продължава със симулацията.' : 'The season continues with simulation.'}
            </strong>
          </p>
          <p className="live-season-chat__notice">
            {liveSeasonReason(client.error ?? session?.reason ?? 'server_unavailable', bg)}
          </p>
          <button type="button" onClick={() => void liveSeasonClient.refresh()}>
            {bg ? 'Провери AI отново' : 'Check AI again'}
          </button>
        </div>
      ) : null}
      {client.error && session?.available && (
        <p className="live-season-chat__notice live-season-chat__error" role="alert">
          {liveSeasonReason(client.error, bg)}
        </p>
      )}
      {client.pending && !client.busy && (
        <button
          type="button"
          disabled={!session || client.loading}
          onClick={() => void liveSeasonClient.retry().catch(() => undefined)}
        >
          {bg ? 'Провери същата заявка' : 'Check the same request'}
        </button>
      )}
      <form
        className="live-season-chat__form"
        onSubmit={(event) => {
          event.preventDefault()
          void send()
        }}
      >
        <label htmlFor={`${id}-message`}>{bg ? 'Твоето съобщение' : 'Your message'}</label>
        <textarea
          id={`${id}-message`}
          value={draft}
          rows={2}
          maxLength={LIVE_SEASON_TEST_POLICY.maxTextCharacters}
          disabled={!canSend}
          aria-describedby={`${id}-count`}
          placeholder={bg ? 'Пиши свободно…' : 'Say what is on your mind…'}
          onChange={(event) =>
            setDrafts((previous) => ({ ...previous, [key]: event.target.value }))
          }
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault()
              void send()
            }
          }}
        />
        <div className="live-season-chat__controls">
          <span className="live-season-chat__count" id={`${id}-count`}>
            {draft.length}/{LIVE_SEASON_TEST_POLICY.maxTextCharacters}
          </span>
          <button type="submit" disabled={!canSend || !draft.trim()} aria-busy={client.busy}>
            {client.busy ? (bg ? 'Изчакване…' : 'Waiting…') : bg ? 'Изпрати' : 'Send'}
          </button>
        </div>
      </form>
      <p className="live-season-chat__notice">
        {bg
          ? 'Разговорите могат да променят отношението и доверието. За официален съюз, обещание, номинация или глас използвай игровите действия.'
          : 'Conversations can change relationships and trust. Use game actions for a formal alliance, promise, nomination or vote.'}
      </p>
      <details className="live-season-chat__settings">
        <summary>{bg ? 'Настройки за AI и лимити' : 'AI settings and limits'}</summary>
        <LiveSeasonSettings />
      </details>
    </section>
  )
}

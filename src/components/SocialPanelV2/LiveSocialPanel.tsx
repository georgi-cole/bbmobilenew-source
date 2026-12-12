import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import type { PreviewChatStatus } from '../../live/preview/types'
import type { Player } from '../../types'
import PlayerAvatar from '../PlayerAvatar/PlayerAvatar'
import PlayerList from './PlayerList'
import SocialPanelShell from './SocialPanelShell'
import './SocialPanelV2.css'
import './LiveSocialPanel.css'

export interface LiveSocialPanelProps {
  open: boolean
  onClose: () => void
  players: Player[]
  humanPlayerId: string
  resources: { energy: number; influence: number; info: number }
  day: number
  selectedTargetId: string
  onTargetChange: (id: string) => void
  chat: PreviewChatStatus
  busy: boolean
  pendingRetry: boolean
  error?: string
  actionsAvailable?: boolean
  onSend: (text: string) => Promise<void>
  onRetry: () => Promise<void>
  onOpenSettings: () => void
  onAction: (actionId: 'compliment' | 'protect') => Promise<void>
}

const MAX_MESSAGE_LENGTH = 800

function unavailableCopy(reason?: string): string {
  switch (reason) {
    case 'provider_unconfigured':
      return 'Свържи AI от настройките, за да започнеш разговор.'
    case 'provider_auth_error':
      return 'AI ключът не беше приет. Провери го в настройките.'
    case 'provider_billing_required':
      return 'За AI разговора е нужен наличен API кредит. Провери настройките.'
    case 'daily_limit':
      return 'Използва всички AI отговори за Ден 1.'
    case 'preview_budget_limit':
    case 'accounting_frozen':
      return 'Тестовият AI бюджет е изчерпан или е запазен за непотвърдена заявка.'
    case 'closed_window':
      return 'Разговорите са затворени за тази фаза.'
    case 'chat_in_flight':
      return 'Предишната AI заявка още се обработва.'
    default:
      return 'AI разговорът временно не е достъпен.'
  }
}

/** Uses the real Social presentation; only the supplied server callbacks can change the season. */
export default function LiveSocialPanel({
  open,
  onClose,
  players,
  humanPlayerId,
  resources,
  day,
  selectedTargetId,
  onTargetChange,
  chat,
  busy,
  pendingRetry,
  error,
  actionsAvailable = true,
  onSend,
  onRetry,
  onOpenSettings,
  onAction,
}: LiveSocialPanelProps) {
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [localPending, setLocalPending] = useState(false)
  const [localError, setLocalError] = useState<string>()
  const inFlight = useRef(false)
  const dialogRef = useRef<HTMLDivElement>(null)
  const logRef = useRef<HTMLDivElement>(null)
  const roster = players.filter(
    (player) =>
      player.id !== humanPlayerId && player.status !== 'evicted' && player.status !== 'jury'
  )
  const selectedPlayer = roster.find((player) => player.id === selectedTargetId)
  const messages = chat.messages.filter((message) => message.targetId === selectedPlayer?.id)
  const draft = drafts[selectedTargetId] ?? ''
  const waiting = busy || localPending
  const blocked = waiting || pendingRetry
  const canSend = Boolean(selectedPlayer && chat.available && day === 1 && !blocked)
  const lastMessageId = messages.at(-1)?.id

  useEffect(() => {
    if (!open) return
    const previousFocus = document.activeElement
    dialogRef.current?.querySelector<HTMLButtonElement>('.sp2-header__close')?.focus()
    return () => {
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus()
    }
  }, [open])

  useEffect(() => {
    if (open && logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight
  }, [open, lastMessageId, selectedTargetId])

  function handleDialogKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      onClose()
      return
    }
    if (event.key !== 'Tab') return
    const focusable = Array.from(
      dialogRef.current?.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]):not([aria-disabled="true"]), textarea:not([disabled]), summary, [tabindex="0"]'
      ) ?? []
    ).filter((element) => element.tagName === 'SUMMARY' || !element.closest('details:not([open])'))
    const first = focusable[0]
    const last = focusable.at(-1)
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault()
      last?.focus()
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault()
      first?.focus()
    }
  }

  async function perform(operation: () => Promise<void>) {
    if (inFlight.current || waiting) return
    inFlight.current = true
    setLocalPending(true)
    setLocalError(undefined)
    try {
      await operation()
    } catch {
      setLocalError('Заявката не е потвърдена. Виж статуса, преди да опиташ отново.')
    } finally {
      inFlight.current = false
      setLocalPending(false)
    }
  }

  function send() {
    const text = draft.trim()
    if (!canSend || !text || text.length > MAX_MESSAGE_LENGTH) return
    const targetId = selectedTargetId
    void perform(async () => {
      await onSend(text)
      setDrafts((previous) =>
        previous[targetId] === draft ? { ...previous, [targetId]: '' } : previous
      )
    })
  }

  if (!open) return null

  return (
    <SocialPanelShell
      resources={resources}
      onClose={onClose}
      title="Social Phase"
      subtitle={`LIVE · Ден ${day}`}
      dialogLabel="LIVE Social"
      closeLabel="Затвори Social"
      skipLabel="Към разговора"
      bodyId="live-social-conversation"
      modalClassName="sp2-modal--live"
      dialogRef={dialogRef}
      onKeyDown={handleDialogKeyDown}
    >
      <div className="sp2-body sp2-live-body">
        <section className="sp2-hubmates" aria-label="Избери съквартирант">
          <div className="sp2-section-heading">
            <span className="sp2-section-heading__title">Hubmates</span>
            {chat.limit && (
              <span className="sp2-live-quota" aria-live="polite">
                Остават {chat.limit.remainingReplies}/{chat.limit.dailyReplies} AI отговора
              </span>
            )}
          </div>
          <PlayerList
            players={roster}
            humanPlayerId={humanPlayerId}
            selectedIds={new Set(selectedPlayer ? [selectedPlayer.id] : [])}
            disabledIds={blocked ? roster.map((player) => player.id) : []}
            showRelationshipRead={false}
            onSelectionChange={(_ids, { primaryTargetId }) => {
              if (!blocked && primaryTargetId) onTargetChange(primaryTargetId)
            }}
          />
        </section>

        {selectedPlayer ? (
          <section className="sp2-focus sp2-focus--active sp2-live-focus">
            <div className="sp2-focus__portrait">
              <PlayerAvatar player={selectedPlayer} size="lg" showRelationshipOutline={false} />
            </div>
            <div className="sp2-focus__copy">
              <span className="sp2-focus__eyebrow">Твоят разговор с</span>
              <h2>{selectedPlayer.name}</h2>
              <p>Пиши свободно. Всеки отговор идва от AI.</p>
            </div>
          </section>
        ) : (
          <p className="sp2-live-empty">Избери съквартирант, за да започнеш разговор.</p>
        )}

        <div
          className="sp2-live-transcript"
          id="live-social-conversation"
          ref={logRef}
          role="log"
          aria-label={selectedPlayer ? `Разговор с ${selectedPlayer.name}` : 'Разговор'}
          aria-live="polite"
          aria-relevant="additions text"
          tabIndex={0}
        >
          {messages.length === 0 && selectedPlayer && (
            <div className="sp2-live-empty">
              <span className="sp2-live-empty__mark" aria-hidden="true">
                ✦
              </span>
              <p>Какво искаш да кажеш на {selectedPlayer.name}?</p>
              <small>Все още няма съобщения в този разговор.</small>
            </div>
          )}
          {messages.map((message) => (
            <article
              key={message.id}
              className={`sp2-live-message sp2-live-message--${message.role}`}
            >
              <span>{message.role === 'user' ? 'Ти' : selectedPlayer?.name}</span>
              <p>{message.text}</p>
            </article>
          ))}
        </div>
      </div>

      <footer className="sp2-footer sp2-live-footer">
        <p className="sp2-live-disclosure">
          Тестваш характера, паметта и отговорите. Разговорът още не променя играта.
        </p>
        {!chat.available && !waiting && (
          <p className="sp2-live-notice" role="status">
            {unavailableCopy(chat.reason)}
          </p>
        )}
        {(error || localError) && (
          <p className="sp2-live-error" role="alert">
            {error || localError}
          </p>
        )}
        {pendingRetry && (
          <div className="sp2-live-retry">
            <span>Има непотвърдена заявка. Провери я, преди да изпратиш нова.</span>
            <button type="button" disabled={waiting} onClick={() => void perform(onRetry)}>
              Провери същата заявка
            </button>
          </div>
        )}
        <form
          className="sp2-live-composer"
          onSubmit={(event) => {
            event.preventDefault()
            send()
          }}
        >
          <label htmlFor="live-social-message">
            Съобщение{selectedPlayer ? ` до ${selectedPlayer.name}` : ''}
          </label>
          <textarea
            id="live-social-message"
            value={draft}
            rows={2}
            maxLength={MAX_MESSAGE_LENGTH}
            disabled={!canSend}
            aria-describedby="live-social-message-limit"
            placeholder={
              selectedPlayer ? `Пиши на ${selectedPlayer.name}…` : 'Първо избери съквартирант'
            }
            onChange={(event) => {
              setDrafts((previous) => ({ ...previous, [selectedTargetId]: event.target.value }))
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault()
                send()
              }
            }}
          />
          <div className="sp2-live-composer__controls">
            <button
              type="button"
              className="sp2-live-settings"
              onClick={onOpenSettings}
              disabled={waiting}
            >
              Настройки за AI
            </button>
            <span id="live-social-message-limit">
              {draft.length}/{MAX_MESSAGE_LENGTH}
            </span>
            <button
              type="submit"
              className="sp2-execute"
              disabled={!canSend || !draft.trim()}
              aria-busy={waiting}
            >
              {waiting ? 'Изчакване…' : 'Изпрати'}
            </button>
          </div>
        </form>
        <details className="sp2-live-actions">
          <summary>Игрови действия</summary>
          <p>
            {actionsAvailable
              ? 'Тези действия влияят върху сезона след потвърждение от играта.'
              : 'Игровите действия за този прозорец са затворени.'}
          </p>
          <div>
            <button
              type="button"
              disabled={!selectedPlayer || blocked || day !== 1 || !actionsAvailable}
              onClick={() => void perform(() => onAction('compliment'))}
            >
              Комплимент
            </button>
            <button
              type="button"
              disabled={!selectedPlayer || blocked || day !== 1 || !actionsAvailable}
              onClick={() => void perform(() => onAction('protect'))}
            >
              Обещай защита
            </button>
          </div>
        </details>
      </footer>
    </SocialPanelShell>
  )
}

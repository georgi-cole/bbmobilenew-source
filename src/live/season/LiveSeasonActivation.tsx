import { useId, useState, type Ref } from 'react'
import { useNavigate } from 'react-router'
import { useI18n } from '../../i18n'
import { usePlayerSafety } from '../../safety/usePlayerSafety'
import { canUseAdultServices } from '../../safety/playerSafety'
import { useProfileAgeConfirmation } from '../../safety/useProfileAgeConfirmation'
import { PLAYER_ACCOUNT_PATH } from '../../services/backend/config'
import { liveAccessScope, retryLiveAccess, useLiveAccess } from './accessState'
import './LiveSeason.css'

/** Keep the same Live card visible; ask for prerequisites only when the player tries to chat. */
export default function LiveSeasonActivation({
  seasonId,
  profileId,
  targetName,
  requiresSignIn = false,
  onOpenAccount,
  onRetry,
  ref,
}: {
  seasonId: string
  profileId: string | null
  targetName: string
  requiresSignIn?: boolean
  onOpenAccount?: () => void
  onRetry?: () => void
  ref?: Ref<HTMLElement>
}) {
  const id = useId()
  const navigate = useNavigate()
  const { language } = useI18n()
  const bg = language.startsWith('bg')
  const record = usePlayerSafety()
  const ageConfirmation = useProfileAgeConfirmation()
  const access = useLiveAccess()
  const [opened, setOpened] = useState(false)
  const status =
    !profileId || requiresSignIn
      ? 'sign-in-required'
      : access.scope === liveAccessScope(seasonId, profileId)
        ? access.status
        : 'checking'

  function retry() {
    retryLiveAccess()
    onRetry?.()
  }
  function openAccount() {
    onOpenAccount?.()
    navigate(PLAYER_ACCOUNT_PATH, { state: { entryFrom: '/game', liveChat: true } })
  }

  return (
    <section
      ref={ref}
      className="live-season-chat live-season-activation"
      aria-label={bg ? 'LIVE разговор' : 'LIVE conversation'}
    >
      <header className="live-season-chat__heading">
        <div>
          <span className="live-season-chat__mode">LIVE</span>
          <h3>
            {bg ? 'Разговор с' : 'Talk to'} {targetName}
          </h3>
        </div>
      </header>
      {!opened ? (
        <div className="live-season-chat__form live-season-activation__composer">
          <button
            type="button"
            className="live-season-activation__placeholder"
            onClick={() => setOpened(true)}
            aria-label={bg ? 'Твоето съобщение' : 'Your message'}
          >
            {bg ? 'Напиши съобщение…' : 'Write a message…'}
          </button>
          <button type="button" className="live-season-chat__send" onClick={() => setOpened(true)}>
            {bg ? 'Изпрати' : 'Send'}
          </button>
        </div>
      ) : record === null ? (
        <form
          className="live-season-activation__gate"
          onSubmit={(event) => {
            event.preventDefault()
            if (ageConfirmation.confirm() && canUseAdultServices()) retry()
          }}
        >
          <label htmlFor={id} className="live-season-activation__label">
            {bg ? 'Потвърди реалната си възраст (18+)' : 'Confirm your real age (18+)'}
          </label>
          <div className="live-season-chat__form">
            <input
              id={id}
              aria-describedby={`${id}-help`}
              className="live-season-activation__input"
              type="number"
              min="0"
              max="120"
              step="1"
              inputMode="numeric"
              placeholder={bg ? 'Възраст' : 'Age'}
              required
              value={ageConfirmation.age}
              onChange={(event) => ageConfirmation.changeAge(event.target.value)}
            />
            <button
              type="submit"
              className="live-season-chat__send"
              disabled={!ageConfirmation.valid}
            >
              {bg ? 'Потвърди' : 'Confirm'}
            </button>
          </div>
          <small id={`${id}-help`}>
            {bg ? 'Запазва се само възрастовата група.' : 'Only your age group is saved.'}
          </small>
          {ageConfirmation.error && <small role="alert">{ageConfirmation.error}</small>}
        </form>
      ) : record.ageBand !== 'adult' ? (
        <p className="live-season-chat__notice" role="status">
          {bg ? 'Чатът на живо е само за 18+.' : 'Live chat is for players 18+.'}
        </p>
      ) : status === 'sign-in-required' ? (
        <div className="live-season-activation__action">
          <span role="status">{bg ? 'Влез, за да разговаряш.' : 'Sign in to chat.'}</span>
          <button type="button" className="live-season-chat__send" onClick={openAccount}>
            {bg ? 'Вход' : 'Sign in'}
          </button>
        </div>
      ) : status === 'unavailable' ? (
        <div className="live-season-activation__action">
          <span role="status">{bg ? 'Временно няма връзка.' : 'Connection unavailable.'}</span>
          <button type="button" className="live-season-chat__send" onClick={retry}>
            {bg ? 'Опитай пак' : 'Retry'}
          </button>
        </div>
      ) : (
        <p className="live-season-chat__notice" role="status">
          {bg ? 'Свързване…' : 'Connecting…'}
        </p>
      )}
    </section>
  )
}

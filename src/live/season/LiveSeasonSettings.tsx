import { useId, useState, type FormEvent } from 'react'
import { useI18n } from '../../i18n'
import { useAppDispatch, useAppSelector } from '../../store/hooks'
import { selectCurrentProfile, setLiveChatConsent } from '../../store/profilesSlice'
import { liveSeasonClient, liveSeasonReason, useLiveSeasonClient } from './client'
import type { LiveSeasonProvider } from './protocol'
import { isLocalLiveSeasonRuntime } from './runtime'
import { usesLiveChatConsent } from './chatConsentRuntime'
import './LiveSeason.css'

export default function LiveSeasonSettings() {
  if (usesLiveChatConsent()) return <HostedLiveChatPreference />
  return <LocalLiveSeasonSettings />
}

function HostedLiveChatPreference() {
  const profile = useAppSelector(selectCurrentProfile)
  const dispatch = useAppDispatch()
  const { t } = useI18n()
  const id = useId()
  if (!profile) return null
  const off = profile.liveChatConsent === 'off'
  return (
    <section className="live-season-settings" aria-labelledby={id}>
      <h2 id={id}>Live Chat</h2>
      <p>
        {t(off ? 'liveChat.off' : profile.liveChatConsent ? 'liveChat.on' : 'liveChat.firstSend')}
      </p>
      <button
        type="button"
        onClick={() =>
          dispatch(setLiveChatConsent({ profileId: profile.id, choice: off ? undefined : 'off' }))
        }
      >
        {t(off ? 'liveChat.enable' : 'liveChat.disable')}
      </button>
    </section>
  )
}

function LocalLiveSeasonSettings() {
  const enabled = useAppSelector((state) => state.game.liveSeason?.enabled === true)
  const { language } = useI18n()
  const bg = language.startsWith('bg')
  const id = useId()
  const client = useLiveSeasonClient()
  const [provider, setProvider] = useState<LiveSeasonProvider>(
    client.session?.provider === 'openai' ? 'openai' : 'gemini'
  )
  const [apiKey, setApiKey] = useState('')
  const [recoveryCode, setRecoveryCode] = useState('')
  const [remember, setRemember] = useState(true)
  const session = client.session
  const busy = client.busy || client.loading
  const blocked = busy || Boolean(client.pending && session?.configured)
  const needsRecovery =
    !session &&
    ['session_mismatch', 'saved_key_mismatch', 'invalid_recovery_code'].includes(client.error ?? '')
  const amount = (micro: number) =>
    new Intl.NumberFormat(language, {
      style: 'currency',
      currency: 'EUR',
      maximumFractionDigits: 3,
    }).format(micro / 1_000_000)

  async function configure(event: FormEvent) {
    event.preventDefault()
    if (blocked || !apiKey.trim()) return
    const key = apiKey.trim()
    try {
      if (needsRecovery && recoveryCode.trim()) {
        await liveSeasonClient.configure(provider, key, remember, recoveryCode.trim())
        setRecoveryCode('')
      } else {
        await liveSeasonClient.configure(provider, key, remember)
      }
      setApiKey((current) => (current.trim() === key ? '' : current))
    } catch {
      // A local restart should leave the pasted key available for another attempt.
    }
  }

  if (!isLocalLiveSeasonRuntime || !enabled || session?.managedConnection) return null

  return (
    <section className="live-season-settings" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>{bg ? 'LIVE · AI връзка' : 'LIVE · AI connection'}</h2>
      <p>
        {session?.verified
          ? bg
            ? 'Връзката е потвърдена с реален AI отговор.'
            : 'The connection is confirmed with a real AI reply.'
          : session?.configured
            ? bg
              ? 'Ключът е зареден. Връзката се проверява при следващия разговор.'
              : 'The key is loaded. The next conversation verifies the connection.'
            : bg
              ? 'Свържи AI за свободни разговори през целия сезон.'
              : 'Connect AI for free-text conversations throughout the season.'}
      </p>
      {session?.configured && (
        <p>
          {bg ? 'Текуща връзка: ' : 'Current connection: '}
          {session.provider === 'gemini' ? 'Google Gemini' : 'OpenAI'}.
        </p>
      )}
      <form onSubmit={(event) => void configure(event)}>
        <label htmlFor={`${id}-provider`}>{bg ? 'AI доставчик' : 'AI provider'}</label>
        <select
          id={`${id}-provider`}
          value={provider}
          disabled={busy}
          onChange={(event) => {
            setProvider(event.target.value as LiveSeasonProvider)
            setApiKey('')
          }}
        >
          <option value="gemini">Google Gemini</option>
          <option value="openai">OpenAI</option>
        </select>
        <label htmlFor={`${id}-key`}>
          {bg ? 'API ключ за локалния тест' : 'API key for the local playtest'}
        </label>
        <input
          id={`${id}-key`}
          type="password"
          autoComplete="off"
          spellCheck={false}
          value={apiKey}
          disabled={busy}
          minLength={16}
          maxLength={provider === 'gemini' ? 2048 : 512}
          onChange={(event) => setApiKey(event.target.value)}
          required
        />
        {session?.credentialStorageAvailable && (
          <label className="live-season-settings__remember">
            <input
              type="checkbox"
              checked={remember}
              disabled={busy}
              onChange={(event) => setRemember(event.target.checked)}
            />
            {bg ? 'Запази този ключ' : 'Remember this key'}
          </label>
        )}
        {needsRecovery && (
          <label>
            {bg ? 'Еднократен код за възстановяване' : 'One-time recovery code'}
            <input
              type="password"
              autoComplete="off"
              disabled={busy}
              value={recoveryCode}
              onChange={(event) => setRecoveryCode(event.target.value)}
            />
          </label>
        )}
        <button type="submit" disabled={blocked || !apiKey.trim()}>
          {busy ? (bg ? 'Изчакване…' : 'Please wait…') : bg ? 'Свържи AI' : 'Connect AI'}
        </button>
      </form>
      <p>
        <a
          href={
            provider === 'gemini'
              ? 'https://aistudio.google.com/api-keys'
              : 'https://platform.openai.com/api-keys'
          }
          target="_blank"
          rel="noopener noreferrer"
        >
          {bg ? 'Отвори управлението на API ключове' : 'Open API key management'}
        </a>
      </p>
      {session && (
        <p>
          {session.credentialStorageAvailable
            ? session.credentialRemembered
              ? bg
                ? 'Ключът е защитен от Windows и е запазен за този браузър.'
                : 'Windows protects the saved key for this browser.'
              : bg
                ? 'Windows може да запази ключа за този браузър и да го зарежда след рестарт.'
                : 'Windows can protect and reload this key for this browser after a restart.'
            : bg
              ? 'Ключът се пази в паметта на сървъра до рестарт.'
              : 'The server keeps the key in memory until it restarts.'}
        </p>
      )}
      {session && (
        <p className="live-season-settings__budget">
          {bg
            ? `${session.limit.remainingReplies} от ${session.limit.dailyReplies} AI отговора остават за текущия игрови ден.`
            : `${session.limit.remainingReplies} of ${session.limit.dailyReplies} AI replies remain for the current game day.`}
          <br />
          {bg ? 'Заявки за сезона: ' : 'Season requests: '}
          {session.limit.seasonRequests}/{session.limit.seasonRequestLimit}.
          <br />
          {bg ? 'Обща предпазна оценка: ' : 'Overall safety estimate: '}
          {amount(session.limit.globalCommittedMicroEur)} /{' '}
          {amount(session.limit.globalLimitMicroEur)}.
        </p>
      )}
      <p>
        {bg
          ? 'Това е ориентировъчна сума, дори при безплатна квота. Когато AI достигне лимита или връзката прекъсне, можеш да продължиш с картите за действия в Social. Уговорките и отношенията се запазват.'
          : 'The estimate uses paid rates and reservations even on a free quota; it is not an invoice. If AI reaches a limit or disconnects, the original Social action cards become available. Agreements and relationships carry on. The provider never changes automatically.'}
      </p>
      {client.notice === 'configured' && (
        <p role="status">{bg ? 'Ключът е зареден.' : 'The key is loaded.'}</p>
      )}
      {client.notice === 'disconnected' && (
        <p role="status">{bg ? 'AI връзката е прекъсната.' : 'AI connection disconnected.'}</p>
      )}
      {session?.configured && (
        <button
          type="button"
          disabled={blocked}
          onClick={() => void liveSeasonClient.disconnect().catch(() => undefined)}
        >
          {bg ? 'Прекъсни AI връзката' : 'Disconnect AI'}
        </button>
      )}
      {client.error && (
        <p role="alert" className="live-season-chat__error">
          {liveSeasonReason(client.error, bg)}
        </p>
      )}
      <button type="button" disabled={busy} onClick={() => void liveSeasonClient.refresh()}>
        {bg ? 'Провери връзката' : 'Refresh connection'}
      </button>
    </section>
  )
}

import { useState, type FormEvent } from 'react'
import PreviewSheet from './PreviewSheet'
import type { PreviewScenario, PreviewSession } from './types'

export default function LivePreviewSettings({
  session,
  busy,
  error,
  notice,
  onClose,
  onConfigure,
  onNewSeason,
}: {
  session: PreviewSession
  busy: boolean
  error: string | null
  notice: string | null
  onClose: () => void
  onConfigure: (apiKey: string) => Promise<void>
  onNewSeason: (scenario: PreviewScenario) => Promise<void>
}) {
  const [apiKey, setApiKey] = useState('')
  const [scenario, setScenario] = useState<PreviewScenario>(session.scenario)
  const [confirmNew, setConfirmNew] = useState(false)
  const { chat } = session
  const configured = !['provider_unconfigured', 'provider_auth_error'].includes(chat.reason ?? '')
  const amount = (micro: number) =>
    new Intl.NumberFormat('bg-BG', {
      style: 'currency',
      currency: 'EUR',
      maximumFractionDigits: 3,
    }).format(micro / 1_000_000)
  function configure(event: FormEvent) {
    event.preventDefault()
    if (busy || !apiKey.trim()) return
    const key = apiKey.trim()
    setApiKey('')
    void onConfigure(key).catch(() => undefined)
  }
  return (
    <PreviewSheet title="Settings · LIVE" onClose={onClose}>
      <section className="live-preview-settings-section">
        <h3>AI разговори</h3>
        <p>
          {chat.verified
            ? 'Връзката е потвърдена с реален AI отговор.'
            : configured
              ? 'Има зареден ключ. Връзката се проверява при изпращане на съобщение.'
              : 'Няма свързан AI модел. Можеш да разгледаш играта и Social без ключ.'}
        </p>
        <form onSubmit={configure} className="live-preview-settings-form">
          <label htmlFor="live-preview-api-key">OpenAI API ключ за локалния тест</label>
          <input
            id="live-preview-api-key"
            type="password"
            value={apiKey}
            onChange={(event) => setApiKey(event.target.value)}
            autoComplete="off"
            spellCheck={false}
            maxLength={512}
            placeholder="sk-…"
            disabled={busy}
          />
          <button type="submit" className="live-preview-button" disabled={busy || !apiKey.trim()}>
            {busy ? 'Изчакваме…' : configured ? 'Смени ключа' : 'Свържи AI'}
          </button>
        </form>
        <p>
          <a href="https://platform.openai.com/api-keys" target="_blank" rel="noopener noreferrer">
            Отвори управлението на API ключове в OpenAI
          </a>
        </p>
        <p className="live-preview-caption">
          Ключът остава в паметта на локалния сървър до спирането му. Това е настройка за
          разработката; играчите няма да въвеждат ключове.
        </p>
        {chat.limit && (
          <p className="live-preview-budget">
            Остават {chat.limit.remainingReplies} от {chat.limit.dailyReplies} AI отговора за Ден 1.
            <br />
            Използван и резервиран тестов бюджет:{' '}
            {amount(chat.limit.globalCommittedMicroEur ?? chat.limit.committedMicroEur)} /{' '}
            {amount(chat.limit.globalPreviewLimitMicroEur ?? chat.limit.previewLimitMicroEur)}.
          </p>
        )}
        <p className="live-preview-caption">
          API заявките се заплащат отделно от ChatGPT. Свързването на ключ не изпраща съобщение.
        </p>
      </section>
      {error && (
        <p className="live-preview-error" role="alert">
          {error}
        </p>
      )}
      {notice && <p role="status">{notice}</p>}
      <section className="live-preview-settings-section">
        <h3>Нов тест на Ден 1</h3>
        <label htmlFor="live-preview-scenario">Ситуация в началото</label>
        <select
          id="live-preview-scenario"
          value={scenario}
          disabled={busy}
          onChange={(event) => {
            setScenario(event.target.value as PreviewScenario)
            setConfirmNew(false)
          }}
        >
          <option value="ai-loh">Друг участник е LOH</option>
          <option value="human-loh">Ти си LOH</option>
          <option value="human-out">Ти започваш на пътя към номинация</option>
        </select>
        <p className="live-preview-caption">
          Новият тест започва от първия социален прозорец. Текущият тест и разговорите му се
          заменят. Общият AI лимит не се нулира.
        </p>
        {confirmNew ? (
          <div className="live-preview-actions">
            <button
              type="button"
              className="live-preview-button"
              disabled={busy}
              onClick={() => void onNewSeason(scenario).catch(() => undefined)}
            >
              Започни новия тест
            </button>
            <button
              type="button"
              className="live-preview-button live-preview-button--quiet"
              disabled={busy}
              onClick={() => setConfirmNew(false)}
            >
              Отказ
            </button>
          </div>
        ) : (
          <button
            type="button"
            className="live-preview-button live-preview-button--quiet"
            disabled={busy}
            onClick={() => setConfirmNew(true)}
          >
            Нов тестов сезон
          </button>
        )}
      </section>
      <p className="live-preview-caption">
        В този тест няма уикенди. Поддържа се Ден 1 до началото на Ден 2. Състоянието и ключът се
        изчистват при спиране на локалния сървър.
      </p>
    </PreviewSheet>
  )
}

import type {
  PreviewChatProvider,
  PreviewOperation,
  PreviewPendingRequest,
  PreviewResponse,
  PreviewScenario,
  PreviewSession,
} from './types'

const PENDING_KEY = 'big-eye-live-preview-pending-v1'
const ERRORS: Record<string, string> = {
  provider_unconfigured: 'Свържи AI от настройките на локалния тест, за да започнеш разговор.',
  invalid_api_key: 'Ключът не е приет. Провери избрания AI доставчик и неговия API ключ.',
  provider_auth_error: 'AI доставчикът отхвърли ключа. Провери ключа и разрешенията му.',
  provider_billing_required: 'За този API акаунт е необходим наличен API кредит.',
  provider_rate_limited: 'Моделът временно ограничава заявките. Опитай отново по-късно.',
  provider_quota_exhausted:
    'Достигнат е лимитът за заявки на Gemini. Провери квотата в Google AI Studio и опитай по-късно. Няма автоматично преминаване към платен доставчик.',
  provider_permission_denied:
    'Ключът няма необходимия достъп. Провери разрешенията му и проекта при AI доставчика.',
  provider_model_unavailable:
    'Избраният модел не е достъпен за този проект. Провери достъпа при AI доставчика.',
  provider_region_unavailable:
    'Gemini не е достъпен от региона на тази заявка. Провери наличността за своя акаунт.',
  provider_verification_required:
    'Google изисква потвърждение на Free tier проекта. Отвори Google AI Studio и довърши проверката без да активираш платено таксуване.',
  provider_unavailable: 'AI услугата временно не е достъпна. Няма получен отговор.',
  provider_result_unknown:
    'Не е потвърден AI отговор. Разходът остава резервиран; няма автоматично повторно изпращане.',
  provider_result_incomplete: 'Моделът не завърши отговора. Няма показана измислена реплика.',
  preview_budget_limit: 'Достигнат е общият разходен лимит на локалния тест.',
  accounting_frozen: 'AI заявките са спрени след несъответствие в разхода.',
  daily_limit: 'Използвани са шестте AI отговора за Ден 1.',
  chat_in_flight: 'Още се обработва предишният разговор.',
  closed_window: 'Разговорите за този момент от деня са приключили.',
  stale_revision: 'Сезонът е променен. Зареди актуалното състояние, преди да продължиш.',
  stale_season: 'Отворен е нов тестов сезон. Зареди актуалното състояние.',
  stale_reply: 'Сезонът е напреднал, докато чакахме AI. Отговорът не е добавен към разговора.',
  invalid_target: 'Този участник не е достъпен за избраното действие.',
  invalid_actor: 'Твоето участие в този сезон е приключило.',
  illegal_action: 'Действието не е разрешено с текущите ресурси или в тази ситуация.',
  repeat_not_supported: 'Това действие вече е използвано в този социален прозорец.',
  pending_work: 'Първо довърши текущото решение.',
  budget_unavailable: 'Няма свободен бюджет за следващата AI заявка.',
  context_limit: 'Разговорът достигна лимита за този тест.',
  invalid_command: 'Заявката не е приета. Опресни теста и опитай отново.',
  network_unknown:
    'Връзката прекъсна. Заявката е запазена за безопасно повторение със същия идентификатор.',
  preview_unavailable: 'Няма връзка с локалния сървър. Провери прозореца на PowerShell.',
}

export const previewErrorMessage = (reason?: string) =>
  (reason && ERRORS[reason]) || 'Тестът не успя да изпълни заявката. Опресни състоянието.'

export interface PreviewClientState {
  session: PreviewSession | null
  busy: boolean
  pending: PreviewPendingRequest | null
  error: string | null
  notice: string | null
}

type PendingStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

function restoredPending(storage?: PendingStorage): PreviewPendingRequest | null {
  try {
    const text = storage?.getItem(PENDING_KEY)
    if (!text || text.length > 12_000) return null
    const value = JSON.parse(text) as PreviewPendingRequest
    return ['command', 'chat'].includes(value?.kind) && typeof value.body?.seasonId === 'string'
      ? value
      : null
  } catch {
    return null
  }
}

/** Same-origin local bridge. Only explicit user intents can create a game command. */
export class LivePreviewClient {
  private state: PreviewClientState
  private listeners = new Set<() => void>()
  private readonly fetchImpl: typeof fetch
  private readonly storage?: PendingStorage
  private requestEpoch = 0
  private latestRefresh = 0

  constructor(options: { fetchImpl?: typeof fetch; storage?: PendingStorage } = {}) {
    // Native browser fetch needs its global receiver. Storing it directly on
    // this instance makes a method call fail before any request is sent.
    this.fetchImpl = options.fetchImpl ?? ((...args) => globalThis.fetch(...args))
    this.storage = options.storage
    this.state = {
      session: null,
      busy: false,
      pending: restoredPending(options.storage),
      error: null,
      notice: null,
    }
  }

  getSnapshot = () => this.state

  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private update(patch: Partial<PreviewClientState>) {
    this.state = { ...this.state, ...patch }
    for (const listener of this.listeners) listener()
  }

  private keepPending(pending: PreviewPendingRequest | null) {
    // Keep an immutable wire snapshot: editing the UI selection after a lost
    // response must never change the request body under the same retry ID.
    const serialized = pending ? JSON.stringify(pending) : null
    const snapshot = serialized ? (JSON.parse(serialized) as PreviewPendingRequest) : null
    try {
      if (serialized) this.storage?.setItem(PENDING_KEY, serialized)
      else this.storage?.removeItem(PENDING_KEY)
    } catch {
      // The in-memory request still retains its exact identity for retry.
    }
    this.update({ pending: snapshot })
  }

  private async request<T>(path: string, body?: unknown): Promise<T> {
    const abort = new AbortController()
    const timeout = setTimeout(() => abort.abort(), path === '/preview/chat' ? 45_000 : 15_000)
    try {
      const response = await this.fetchImpl(path, {
        method: body === undefined ? 'GET' : 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        headers:
          body === undefined
            ? undefined
            : {
                'Content-Type': 'application/json',
                'X-Live-Preview-Token': this.state.session?.csrfToken ?? '',
              },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: abort.signal,
      })
      const data = (await response.json()) as T
      if (!data || typeof data !== 'object') throw new Error('Invalid local response')
      return data
    } finally {
      clearTimeout(timeout)
    }
  }

  private acceptSession(session: PreviewSession) {
    if (!session.view || !Array.isArray(session.cast) || !session.csrfToken || !session.chat)
      throw new Error('Invalid local session')
    if (
      session.view.seasonId === this.state.session?.view.seasonId &&
      session.view.revision < this.state.session.view.revision
    )
      return
    if (this.state.pending?.body.seasonId !== session.view.seasonId) this.keepPending(null)
    this.update({ session })
  }

  async refresh(): Promise<void> {
    const epoch = this.requestEpoch
    const refresh = ++this.latestRefresh
    try {
      const session = await this.request<PreviewSession>('/preview/session')
      // A late GET must not replace a confirmed command/chat result or bring
      // an old season back after the user starts another one.
      if (epoch !== this.requestEpoch || refresh !== this.latestRefresh) return
      this.acceptSession(session)
      if (!this.state.pending && !this.state.busy) this.update({ error: null })
    } catch {
      if (epoch !== this.requestEpoch || refresh !== this.latestRefresh) return
      this.update({ error: previewErrorMessage('preview_unavailable') })
      throw new Error('preview_unavailable')
    }
  }

  private ready(): PreviewSession {
    if (!this.state.session || this.state.busy || this.state.pending)
      throw new Error('A previous request must finish first')
    return this.state.session
  }

  async command(operation: PreviewOperation, payload: Record<string, unknown> = {}) {
    const session = this.ready()
    this.keepPending({
      kind: 'command',
      body: {
        seasonId: session.view.seasonId,
        operation,
        command: {
          ...payload,
          requestId: crypto.randomUUID(),
          expectedRevision: session.view.revision,
        },
      },
    })
    await this.retry()
  }

  async send(targetId: string, text: string) {
    const session = this.ready()
    this.keepPending({
      kind: 'chat',
      body: {
        seasonId: session.view.seasonId,
        requestId: crypto.randomUUID(),
        expectedRevision: session.view.revision,
        targetId,
        text,
      },
    })
    await this.retry()
  }

  async retry(): Promise<void> {
    const pending = this.state.pending
    const session = this.state.session
    if (!pending || !session || this.state.busy) return
    this.requestEpoch += 1
    this.update({ busy: true, error: null, notice: null })
    try {
      let result: PreviewResponse
      try {
        result = await this.request<PreviewResponse>(
          pending.kind === 'chat' ? '/preview/chat' : '/preview/command',
          pending.body
        )
        if (!['rejected', 'applied', 'replayed'].includes(result.status))
          throw new Error('Unknown response')
      } catch {
        this.update({ error: previewErrorMessage('network_unknown') })
        throw new Error('network_unknown')
      }
      this.keepPending(null)
      this.update({
        session: {
          ...session,
          view: result.view ?? session.view,
          chat: result.chat ?? session.chat,
          lastReceipt: result.receipt ?? session.lastReceipt,
        },
      })
      if (result.status === 'rejected') {
        this.update({ error: previewErrorMessage(result.reason) })
        if (['stale_revision', 'stale_season', 'closed_window'].includes(result.reason ?? ''))
          await this.refresh().catch(() => undefined)
        throw new Error(result.reason ?? 'rejected')
      }
      if (pending.kind === 'command') {
        this.update({ notice: 'Решението е записано.' })
        // The command is already confirmed; a failed refresh must not cause it
        // to be retried under a new ID or reported as an unknown game outcome.
        await this.refresh().catch(() => undefined)
      }
    } finally {
      this.requestEpoch += 1
      this.update({ busy: false })
    }
  }

  async configure(apiKey: string, provider: PreviewChatProvider = 'openai'): Promise<void> {
    this.ready()
    this.requestEpoch += 1
    this.update({ busy: true, error: null, notice: null })
    try {
      const result = await this.request<PreviewResponse>('/preview/chat/configure', {
        provider,
        apiKey,
      })
      if (result.status === 'rejected') {
        this.update({ error: previewErrorMessage(result.reason) })
        throw new Error(result.reason ?? 'invalid_api_key')
      }
      if (result.status !== 'configured') throw new Error('Unknown local response')
      await this.refresh()
      this.update({ notice: 'Ключът е зареден. Връзката се проверява с първия реален отговор.' })
    } catch {
      if (!this.state.error)
        this.update({ error: 'Ключът не е потвърден. Опресни състоянието, преди да продължиш.' })
      throw new Error('configuration_failed')
    } finally {
      this.requestEpoch += 1
      this.update({ busy: false })
    }
  }

  async newSeason(scenario: PreviewScenario): Promise<void> {
    this.ready()
    this.requestEpoch += 1
    this.update({ busy: true, error: null, notice: null })
    try {
      this.acceptSession(await this.request<PreviewSession>('/preview/new', { scenario }))
    } catch {
      this.update({ error: previewErrorMessage('preview_unavailable') })
      throw new Error('preview_unavailable')
    } finally {
      this.requestEpoch += 1
      this.update({ busy: false })
    }
  }
}

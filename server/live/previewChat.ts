import {
  buildLivePreviewChatInput,
  LivePreviewChatContextLimitError,
  type LivePreviewChatMessage,
} from './previewChatContext'
import {
  isPreviewChatProvider,
  LIVE_PREVIEW_CHAT_PROVIDERS,
  LIVE_PREVIEW_CHAT_USD_TO_EUR_MULTIPLIER,
  previewChatProviderRequest,
  previewChatProviderResult,
  validPreviewChatKey,
  type LivePreviewChatProvider,
} from './previewChatProviders'
import type { LivePreviewChatAdapter, LivePreviewChatContext } from './previewSession'

export const LIVE_PREVIEW_CHAT_MODEL = LIVE_PREVIEW_CHAT_PROVIDERS.openai.model
export const LIVE_PREVIEW_GEMINI_MODEL = LIVE_PREVIEW_CHAT_PROVIDERS.gemini.model
export type { LivePreviewChatProvider } from './previewChatProviders'
export const LIVE_PREVIEW_CHAT_POLICY = Object.freeze({
  maxInputBytes: 16_000,
  maxTextCharacters: 800,
  maxOutputTokens: 320,
  reservationMicroEur: 20_000,
  ownerLimitMicroEur: 50_000,
  dailyReplies: 6,
  // Conservative accounting multiplier, not a quoted exchange rate.
  usdToEurMultiplier: LIVE_PREVIEW_CHAT_USD_TO_EUR_MULTIPLIER,
  inputUsdPerMillion: LIVE_PREVIEW_CHAT_PROVIDERS.openai.inputUsdPerMillion,
  outputUsdPerMillion: LIVE_PREVIEW_CHAT_PROVIDERS.openai.outputUsdPerMillion,
})
const ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$/
const MAX_RESPONSE_BYTES = 131_072

interface ChatCommand {
  seasonId: string
  requestId: string
  expectedRevision: number
  targetId: string
  text: string
}
interface ChatMessage extends LivePreviewChatMessage {
  id: string
  targetId: string
}
interface ChatOutcome {
  delivered: boolean
  reason?: string
  reply?: string
}
interface ChatRecord {
  fingerprint: string
  command: ChatCommand
  at: NonNullable<LivePreviewChatMessage['at']>
  committedMicroEur: number
  accounting: 'reserved' | 'uncertain' | 'settled'
  pending?: Promise<ChatOutcome>
  result?: ChatOutcome
}
interface OwnerState {
  provider: LivePreviewChatProvider
  apiKey?: string
  verified: boolean
  frozen: boolean
  lastUnavailableReason?: string
  inFlight: string | null
  records: Map<string, ChatRecord>
  messages: Map<string, ChatMessage[]>
}

function json(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  })
}

function exact(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
  return (
    !!value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.keys(value).length === keys.length &&
    keys.every((key) => Object.hasOwn(value, key))
  )
}

function parseCommand(value: unknown): ChatCommand | null {
  if (
    !exact(value, ['seasonId', 'requestId', 'expectedRevision', 'targetId', 'text']) ||
    typeof value.seasonId !== 'string' ||
    !ID.test(value.seasonId) ||
    typeof value.requestId !== 'string' ||
    !ID.test(value.requestId) ||
    typeof value.targetId !== 'string' ||
    !ID.test(value.targetId) ||
    !Number.isSafeInteger(value.expectedRevision) ||
    Number(value.expectedRevision) < 0 ||
    typeof value.text !== 'string' ||
    value.text.trim().length === 0 ||
    value.text.length > LIVE_PREVIEW_CHAT_POLICY.maxTextCharacters ||
    [...value.text].some(
      (character) => character.charCodeAt(0) < 32 && !['\t', '\n', '\r'].includes(character)
    )
  )
    return null
  return value as unknown as ChatCommand
}

function commandFingerprint(command: ChatCommand): string {
  return JSON.stringify([
    command.seasonId,
    command.expectedRevision,
    command.targetId,
    command.text,
  ])
}

function committed(owner: OwnerState): number {
  return [...owner.records.values()].reduce((sum, record) => sum + record.committedMicroEur, 0)
}

function delivered(owner: OwnerState, seasonId: string): number {
  return [...owner.records.values()].filter(
    (record) => record.command.seasonId === seasonId && record.result?.delivered
  ).length
}

async function boundedJson(response: Response): Promise<unknown> {
  if (!response.body) throw new Error('Empty provider response')
  const reader = response.body.getReader()
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let bytes = 0
  let text = ''
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      bytes += value.byteLength
      if (bytes > MAX_RESPONSE_BYTES) {
        await reader.cancel()
        throw new Error('Provider response exceeds local bound')
      }
      text += decoder.decode(value, { stream: true })
    }
    return JSON.parse(text + decoder.decode()) as unknown
  } finally {
    reader.releaseLock()
  }
}

/** Local, opt-in conversational provider bridge. Text never commits game actions. */
export function createLivePreviewChat(
  options: {
    provider?: LivePreviewChatProvider
    apiKey?: string
    fetchImpl?: typeof fetch
    timeoutMs?: number
  } = {}
): LivePreviewChatAdapter {
  const initialProvider = options.provider ?? 'openai'
  if (!isPreviewChatProvider(initialProvider)) throw new Error('Invalid preview chat provider')
  const initialKey = validPreviewChatKey(initialProvider, options.apiKey)
    ? options.apiKey
    : undefined
  const fetchImpl = options.fetchImpl ?? fetch
  const timeoutMs = options.timeoutMs ?? 20_000
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 30_000)
    throw new Error('Invalid preview chat timeout')
  const owners = new Map<string, OwnerState>()
  let globallyFrozen = false

  function allCommitted(): number {
    return [...owners.values()].reduce((sum, owner) => sum + committed(owner), 0)
  }

  function ownerFor(context: LivePreviewChatContext): OwnerState {
    let owner = owners.get(context.ownerAccountId)
    if (!owner) {
      owner = {
        provider: initialProvider,
        apiKey: initialKey,
        verified: false,
        frozen: false,
        inFlight: null,
        records: new Map(),
        messages: new Map(),
      }
      owners.set(context.ownerAccountId, owner)
    }
    return owner
  }

  function current(context: LivePreviewChatContext) {
    const result = context.service.read(context.seasonId, {
      authenticatedAccountId: context.ownerAccountId,
      enabledForAccount: true,
    })
    return result.status === 'ok' ? result.view : undefined
  }

  function scopeReason(context: LivePreviewChatContext): string | undefined {
    const view = current(context)
    if (!view) return 'not_found'
    if (context.isCurrentSeason?.() === false) return 'stale_season'
    if (view.day !== 1 || view.socialWindow.status !== 'OPEN') return 'closed_window'
    if (!view.activeActorIds.includes(view.player.id)) return 'invalid_actor'
    return undefined
  }

  function status(context: LivePreviewChatContext): Record<string, unknown> {
    const owner = ownerFor(context)
    const count = delivered(owner, context.seasonId)
    const total = committed(owner)
    const reason = !owner.apiKey
      ? (owner.lastUnavailableReason ?? 'provider_unconfigured')
      : owner.frozen || globallyFrozen
        ? 'accounting_frozen'
        : owner.inFlight
          ? 'chat_in_flight'
          : count >= LIVE_PREVIEW_CHAT_POLICY.dailyReplies
            ? 'daily_limit'
            : Math.max(total, allCommitted()) + LIVE_PREVIEW_CHAT_POLICY.reservationMicroEur >
                LIVE_PREVIEW_CHAT_POLICY.ownerLimitMicroEur
              ? 'preview_budget_limit'
              : scopeReason(context)
    return {
      available: reason === undefined,
      ...(reason ? { reason } : {}),
      verified: owner.verified,
      provider: owner.provider,
      model: LIVE_PREVIEW_CHAT_PROVIDERS[owner.provider].model,
      messages: (owner.messages.get(context.seasonId) ?? []).map(
        ({ id, role, targetId, text }) => ({ id, role, targetId, text })
      ),
      limit: {
        dailyReplies: LIVE_PREVIEW_CHAT_POLICY.dailyReplies,
        deliveredReplies: count,
        remainingReplies: Math.max(0, LIVE_PREVIEW_CHAT_POLICY.dailyReplies - count),
        previewLimitMicroEur: LIVE_PREVIEW_CHAT_POLICY.ownerLimitMicroEur,
        committedMicroEur: total,
        globalCommittedMicroEur: allCommitted(),
        globalPreviewLimitMicroEur: LIVE_PREVIEW_CHAT_POLICY.ownerLimitMicroEur,
        reservationMicroEur: LIVE_PREVIEW_CHAT_POLICY.reservationMicroEur,
      },
      readOnlyDialogue: true,
    }
  }

  function reject(context: LivePreviewChatContext, reason: string, code = 409): Response {
    return json({ status: 'rejected', reason, view: current(context), chat: status(context) }, code)
  }

  function render(
    context: LivePreviewChatContext,
    record: ChatRecord,
    replayed: boolean
  ): Response {
    const result = record.result!
    if (!result.delivered) return reject(context, result.reason ?? 'provider_result_unknown', 503)
    return json({
      status: replayed ? 'replayed' : 'applied',
      requestId: record.command.requestId,
      targetId: record.command.targetId,
      reply: result.reply,
      view: current(context),
      chat: status(context),
    })
  }

  function uncertain(
    context: LivePreviewChatContext,
    record: ChatRecord,
    reason: string
  ): ChatOutcome {
    record.accounting = 'uncertain'
    // The durable reservation already exists; reconciliation never releases an unknown charge.
    try {
      context.service.markProviderWorkUncertain(
        context.seasonId,
        context.ownerAccountId,
        `preview-chat:${record.command.requestId}`
      )
    } catch {
      /* The original durable hold remains. */
    }
    return { delivered: false, reason }
  }

  async function dispatch(
    context: LivePreviewChatContext,
    owner: OwnerState,
    record: ChatRecord,
    prompt: { instructions: string; input: string },
    provider: LivePreviewChatProvider,
    apiKey: string
  ): Promise<ChatOutcome> {
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      const result = await Promise.race([
        (async () => {
          const request = previewChatProviderRequest(
            provider,
            apiKey,
            prompt,
            LIVE_PREVIEW_CHAT_POLICY.maxOutputTokens
          )
          const response = await fetchImpl(request.endpoint, {
            ...request.init,
            // A redirect must never forward a provider credential elsewhere.
            redirect: 'error',
            signal: controller.signal,
          })
          return { ok: response.ok, status: response.status, data: await boundedJson(response) }
        })(),
        new Promise<never>((_, rejectTimeout) => {
          timer = setTimeout(() => {
            controller.abort()
            rejectTimeout(new Error('Provider deadline'))
          }, timeoutMs)
        }),
      ])
      const parsed = previewChatProviderResult(provider, result)
      if (parsed.invalidateKey) {
        owner.apiKey = undefined
        owner.verified = false
        owner.lastUnavailableReason = parsed.reason
      }
      const cost = parsed.costMicroEur
      if (cost === null)
        return uncertain(context, record, parsed.reason ?? 'provider_result_unknown')
      const reply = parsed.reply
      const view = current(context)
      const stale =
        !view ||
        view.revision !== record.command.expectedRevision ||
        scopeReason(context) !== undefined ||
        !view.activeActorIds.includes(record.command.targetId)
      const deliveredReply = !!reply && !stale
      const settlement = context.service.settleProviderWork(
        context.seasonId,
        context.ownerAccountId,
        {
          requestId: `preview-chat:${record.command.requestId}`,
          actualCostMicroEur: cost,
          outcome: deliveredReply ? 'delivered' : 'failed',
        }
      )
      if (!['updated', 'replayed', 'overrun'].includes(settlement.status)) {
        owner.frozen = true
        globallyFrozen = true
        record.committedMicroEur = Math.max(record.committedMicroEur, cost)
        return uncertain(context, record, 'accounting_frozen')
      }
      record.accounting = 'settled'
      record.committedMicroEur = cost
      if (
        settlement.status === 'overrun' ||
        allCommitted() > LIVE_PREVIEW_CHAT_POLICY.ownerLimitMicroEur
      ) {
        owner.frozen = true
        globallyFrozen = true
      }
      if (parsed.reason) return { delivered: false, reason: parsed.reason }
      if (stale) return { delivered: false, reason: 'stale_reply' }
      if (!reply) return { delivered: false, reason: 'provider_result_incomplete' }
      owner.verified = true
      owner.lastUnavailableReason = undefined
      const history = owner.messages.get(context.seasonId) ?? []
      history.push(
        {
          id: `${record.command.requestId}:user`,
          role: 'user',
          targetId: record.command.targetId,
          text: record.command.text,
          at: { ...record.at },
        },
        {
          id: `${record.command.requestId}:assistant`,
          role: 'assistant',
          targetId: record.command.targetId,
          text: reply,
          at: { ...record.at },
        }
      )
      owner.messages.set(context.seasonId, history)
      return { delivered: true, reply }
    } catch {
      return uncertain(context, record, 'provider_result_unknown')
    } finally {
      if (timer !== undefined) clearTimeout(timer)
    }
  }

  return {
    enabled: true,
    status,
    configure(input, context) {
      const owner = ownerFor(context)
      const legacy = exact(input, ['apiKey'])
      if (!legacy && !exact(input, ['provider', 'apiKey']))
        return reject(context, 'invalid_api_key', 422)
      const configuration = input as Record<string, unknown>
      const provider = legacy ? 'openai' : configuration.provider
      if (!isPreviewChatProvider(provider) || !validPreviewChatKey(provider, configuration.apiKey))
        return reject(context, 'invalid_api_key', 422)
      if (owner.inFlight) return reject(context, 'chat_in_flight')
      owner.provider = provider
      owner.apiKey = configuration.apiKey
      owner.verified = false
      owner.lastUnavailableReason = undefined
      return json({ status: 'configured', view: current(context), chat: status(context) })
    },
    async send(input, context) {
      const command = parseCommand(input)
      if (!command) return reject(context, 'invalid_command', 422)
      if (command.seasonId !== context.seasonId) return reject(context, 'stale_season')
      const owner = ownerFor(context)
      const fingerprint = commandFingerprint(command)
      const existing = owner.records.get(command.requestId)
      if (existing) {
        if (existing.fingerprint !== fingerprint) return reject(context, 'idempotency_conflict')
        if (existing.pending) await existing.pending
        return render(context, existing, true)
      }
      if (!owner.apiKey)
        return reject(context, owner.lastUnavailableReason ?? 'provider_unconfigured', 503)
      if (owner.inFlight) return reject(context, 'chat_in_flight')
      if (owner.frozen || globallyFrozen) return reject(context, 'accounting_frozen')
      if (delivered(owner, context.seasonId) >= LIVE_PREVIEW_CHAT_POLICY.dailyReplies)
        return reject(context, 'daily_limit')
      if (
        Math.max(committed(owner), allCommitted()) + LIVE_PREVIEW_CHAT_POLICY.reservationMicroEur >
        LIVE_PREVIEW_CHAT_POLICY.ownerLimitMicroEur
      )
        return reject(context, 'preview_budget_limit')
      const scope = scopeReason(context)
      if (scope) return reject(context, scope)
      const view = current(context)!
      if (view.revision !== command.expectedRevision) return reject(context, 'stale_revision')
      if (command.targetId === view.player.id || !view.activeActorIds.includes(command.targetId))
        return reject(context, 'invalid_target', 422)
      const season = context.store.readForOwner(context.seasonId, context.ownerAccountId)
      if (!season || !('gameplay' in season)) return reject(context, 'unsupported_snapshot', 503)
      const history = (owner.messages.get(context.seasonId) ?? [])
        .filter((entry) => entry.targetId === command.targetId)
        .map(({ role, text, at }) => ({ role, text, at }))
      let prompt: { instructions: string; input: string }
      try {
        prompt = buildLivePreviewChatInput(season, command.targetId, history, command.text)
      } catch (error) {
        if (error instanceof LivePreviewChatContextLimitError)
          return reject(context, 'context_limit', 422)
        return reject(context, 'unsupported_snapshot', 503)
      }
      if (
        new TextEncoder().encode(JSON.stringify(prompt)).byteLength >
        LIVE_PREVIEW_CHAT_POLICY.maxInputBytes
      )
        return reject(context, 'context_limit', 422)
      const reservation = context.service.reserveProviderWork(
        context.seasonId,
        context.ownerAccountId,
        {
          requestId: `preview-chat:${command.requestId}`,
          purpose: 'chat',
          maxCostMicroEur: LIVE_PREVIEW_CHAT_POLICY.reservationMicroEur,
        }
      )
      if (reservation.status !== 'reserved' || !reservation.canDispatch)
        return reject(context, 'budget_unavailable')
      const record: ChatRecord = {
        fingerprint,
        command,
        at: {
          day: season.authority.context.day,
          phase: season.authority.context.phase,
          revision: season.authority.revision,
        },
        committedMicroEur: LIVE_PREVIEW_CHAT_POLICY.reservationMicroEur,
        accounting: 'reserved',
      }
      owner.records.set(command.requestId, record)
      owner.inFlight = command.requestId
      record.pending = dispatch(context, owner, record, prompt, owner.provider, owner.apiKey)
        .then((outcome) => {
          record.result = outcome
          return outcome
        })
        .finally(() => {
          owner.inFlight = null
        })
      await record.pending
      return render(context, record, false)
    },
  }
}

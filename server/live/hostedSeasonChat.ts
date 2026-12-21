import { LIVE_SEASON_WEB_ORIGIN } from '../../src/live/season/hostedOrigins'
import { Buffer } from 'node:buffer'
import {
  createLiveBudget,
  LIVE_BUDGET_POLICY,
  markLiveBudgetUncertain,
  reserveLiveBudget,
  settleLiveBudget,
  summarizeLiveBudget,
  type LiveBudgetState,
} from '../../src/live/budget'
import {
  getLiveSeasonContextKey,
  isLiveSeasonChatPhase,
  LIVE_SEASON_TEST_POLICY as LIMIT,
  type LiveSeasonChatRequest,
  type LiveSeasonConfessionalRequest,
  type LiveSeasonMessage,
  type LiveSeasonReplyReceipt,
  type LiveSeasonStatus,
} from '../../src/live/season/protocol'
import {
  LIVE_PREVIEW_CHAT_PROVIDERS,
  previewChatCost,
  type LiveGeminiProvider,
  type LiveHostedChatProvider,
  reportsFreeGeminiQuotaExhaustion,
  previewChatProviderRequest,
  previewChatProviderResult,
  validPreviewChatKey,
} from './previewChatProviders'
import {
  buildLiveConfessionalInput,
  buildLiveSeasonChatInput,
  isLiveSeasonDay,
  isLiveSeasonId,
  LIVE_CONFESSIONAL_REPLY_SCHEMA,
  LIVE_SEASON_REPLY_SCHEMA,
  parseLiveConfessionalReply,
  parseLiveConfessionalRequest,
  parseLiveSeasonChatRequest,
  resolveLiveSeasonReply,
} from './seasonChatContext'
import { boundedJson, fingerprint } from './seasonChatWire'

type Turn = LiveSeasonChatRequest | LiveSeasonConfessionalRequest
type Outcome =
  | { status: 'fallback'; reason: string }
  | { status: 'ok'; receipt: LiveSeasonReplyReceipt }
  | { status: 'ok'; confessionalReply: string }

interface Receipt {
  id: string
  fingerprint: string
  kind: Turn['kind']
  day: number
  createdAt: number
  outcome?: Outcome
}

interface Season {
  budget: LiveBudgetState
  requests: Receipt[]
  messages: LiveSeasonMessage[]
  pendingUntil: number
}

export interface HostedLiveState {
  revision: number
  global: {
    committed: number
    frozen: boolean
    cooldown: number
    recentRequests: number[]
    rejectedKey?: string
    geminiQuotaKey?: string
    geminiQuotaUntil?: Partial<Record<LiveGeminiProvider, number>>
    openaiCooldown?: number
  }
  season: Season | null
  ownerPending: boolean
  seasonLimit: boolean
}

export interface HostedLiveStore {
  hasVip?(owner: string): Promise<boolean>
  recordVip?(owner: string, purchaseHash: string): Promise<boolean>
  moderate?(
    owner: string,
    turn?: { seasonId: string; requestId: string; text: string; conversation?: string }
  ): Promise<number>
  read(owner: string, seasonId: string): Promise<HostedLiveState | null>
  commit(
    owner: string,
    seasonId: string,
    revision: number,
    global: HostedLiveState['global'],
    season: Season
  ): Promise<boolean>
}

const unknownReply: Outcome = { status: 'fallback', reason: 'provider_result_unknown' }
const reservationLeaseMs = 45_000
const appOrigins = new Set(['capacitor://localhost', 'https://localhost', LIVE_SEASON_WEB_ORIGIN])
const outputTokenLimit: Record<Turn['kind'], number> = {
  chat: LIMIT.maxOutputTokens,
  initiative: 160,
  confessional: 144,
}

function counts(season: Season | null, day: number) {
  const today = season?.requests.filter((request) => request.day === day) ?? []
  return {
    delivered: today.filter(
      ({ kind, outcome }) => kind !== 'initiative' && outcome?.status === 'ok'
    ).length,
    chatDelivered: today.filter(({ kind, outcome }) => kind === 'chat' && outcome?.status === 'ok')
      .length,
    chatReserved: today.filter(({ kind, outcome }) => kind === 'chat' && !outcome).length,
    initiatives: today.filter(({ kind }) => kind === 'initiative').length,
    confessionalCommitted: today.filter(
      ({ kind, outcome }) => kind === 'confessional' && (!outcome || outcome.status === 'ok')
    ).length,
  }
}

function freeChatRepliesRemaining(daily: ReturnType<typeof counts>) {
  return Math.max(0, LIMIT.freeChatInteractions - daily.chatDelivered - daily.chatReserved)
}

function latestCooldown(global: HostedLiveState['global'], now: number, hasBackups: boolean) {
  const recent = global.recentRequests.filter((timestamp) => timestamp + 60_000 > now)
  return Math.max(
    hasBackups ? 0 : global.cooldown,
    recent.length >= LIMIT.requestsPerMinute ? recent[0] + 60_000 : 0
  )
}

function unavailable(
  state: HostedLiveState,
  day: number,
  kind: Turn['kind'],
  keyId: string,
  now: number,
  hasBackups: boolean,
  vip: boolean
) {
  if (state.global.rejectedKey === keyId) return 'provider_auth_error'
  if (state.global.frozen) return 'accounting_frozen'
  if (state.ownerPending) return 'chat_in_flight'
  if (latestCooldown(state.global, now, hasBackups) > now) return 'rate_limited'
  if (state.seasonLimit || (state.season?.requests.length ?? 0) >= LIMIT.seasonRequests)
    return 'season_limit'
  const daily = counts(state.season, day)
  if (kind === 'initiative' && daily.initiatives >= LIMIT.dailyInitiatives)
    return 'initiative_limit'
  if (kind === 'chat' && !vip && freeChatRepliesRemaining(daily) === 0) return 'vip_required'
  if (kind === 'confessional' && daily.confessionalCommitted >= LIMIT.dailyConfessionalReplies)
    return 'confessional_daily_limit'
  if (state.global.committed + LIMIT.reservationMicroEur > LIMIT.globalLimitMicroEur)
    return 'global_budget_limit'
  return undefined
}

function status(
  state: HostedLiveState,
  seasonId: string,
  day: number,
  keyId: string,
  now: number,
  hasBackups: boolean,
  vip: boolean
): LiveSeasonStatus {
  const daily = counts(state.season, day)
  const seasonRequests = state.season?.requests.length ?? 0
  const seasonRemaining = Math.max(0, LIMIT.seasonRequests - seasonRequests)
  const budget = summarizeLiveBudget(state.season?.budget ?? createLiveBudget())
  const pool = budget.pools.chat
  const reason =
    unavailable(state, day, 'chat', keyId, now, hasBackups, vip) ??
    (budget.total.committedMicroEur + LIMIT.reservationMicroEur >
      LIVE_BUDGET_POLICY.aiLimitMicroEur ||
    pool.committedMicroEur + LIMIT.reservationMicroEur > LIVE_BUDGET_POLICY.pools.chat
      ? 'season_budget_limit'
      : undefined)
  const cooldown = latestCooldown(state.global, now, hasBackups)
  return {
    seasonId,
    csrfToken: 'bearer',
    available: !reason,
    ...(reason ? { reason } : {}),
    provider: 'gemini',
    model: LIVE_PREVIEW_CHAT_PROVIDERS.gemini.model,
    configured: true,
    managedConnection: true,
    verified: state.season?.requests.some(({ outcome }) => outcome?.status === 'ok') ?? false,
    messages: state.season?.messages ?? [],
    limit: {
      // Older clients use these counters for their battery. VIP chat now uses
      // Social Energy, with the seasonal request ceiling still enforced here.
      dailyReplies: vip ? LIMIT.seasonRequests : LIMIT.freeChatInteractions,
      deliveredReplies: daily.delivered,
      remainingReplies: vip
        ? seasonRemaining
        : Math.min(seasonRemaining, freeChatRepliesRemaining(daily)),
      ...(vip ? { socialEnergy: { freeRepliesRemaining: freeChatRepliesRemaining(daily) } } : {}),
      confessionalPower: {
        daily: LIMIT.dailyConfessionalReplies,
        remaining: Math.max(
          0,
          Math.min(LIMIT.dailyConfessionalReplies - daily.confessionalCommitted, seasonRemaining)
        ),
      },
      seasonRequests,
      seasonRequestLimit: LIMIT.seasonRequests,
      committedMicroEur: budget.total.committedMicroEur,
      seasonLimitMicroEur: LIVE_BUDGET_POLICY.aiLimitMicroEur,
      globalCommittedMicroEur: state.global.committed,
      globalLimitMicroEur: LIMIT.globalLimitMicroEur,
    },
    ...(cooldown > now ? { cooldownUntil: cooldown } : {}),
  }
}

function initialSeason(): Season {
  return { budget: createLiveBudget(), requests: [], messages: [], pendingUntil: 0 }
}

function replyMessages(
  turn: LiveSeasonChatRequest,
  receipt: LiveSeasonReplyReceipt,
  createdAt: number
) {
  const base = {
    requestId: receipt.requestId,
    targetId: receipt.targetId,
    day: receipt.day,
    phase: receipt.phase,
    kind: turn.kind,
    createdAt,
    ...(receipt.allianceId
      ? { allianceId: receipt.allianceId, audienceIds: receipt.audienceIds }
      : {}),
  }
  const messages: LiveSeasonMessage[] = [
    { ...base, id: `${receipt.requestId}:assistant`, role: 'assistant', text: receipt.text },
  ]
  if (turn.kind === 'chat')
    messages.unshift({ ...base, id: `${receipt.requestId}:user`, role: 'user', text: turn.text })
  return messages
}

function prepareOutcome(
  turn: Turn,
  replyText: string | null,
  reason: string | undefined,
  history: LiveSeasonMessage[]
): Outcome {
  if (reason) return { status: 'fallback', reason }
  if (replyText && turn.kind === 'confessional') {
    const reply = parseLiveConfessionalReply(replyText)
    if (reply) return { status: 'ok', confessionalReply: reply }
  }
  if (turn.kind !== 'confessional') {
    const reply = resolveLiveSeasonReply(turn, replyText, history)
    if (reply?.unavailableMove)
      return { status: 'fallback', reason: 'conversation_move_unavailable' }
    if (reply) {
      const { seasonId, day, phase, actor, alliance } = turn.context
      return {
        status: 'ok',
        receipt: {
          requestId: turn.requestId,
          seasonId,
          day,
          phase,
          targetId: actor.id,
          contextKey: getLiveSeasonContextKey(turn.context),
          kind: turn.kind,
          text: reply.text,
          effect: reply.effect,
          ...(reply.intent ? { intent: reply.intent } : {}),
          ...(alliance ? { allianceId: alliance.id, audienceIds: [...alliance.memberIds] } : {}),
        },
      }
    }
  }
  return { status: 'fallback', reason: 'provider_result_incomplete' }
}

export function createHostedSeasonChat({
  store,
  authenticateTester,
  verifyVip,
  geminiKey,
  geminiFallbacks = [],
  openaiKey,
  fetchProvider = fetch,
  now = Date.now,
  timeoutMs = 20_000,
}: {
  store: HostedLiveStore
  authenticateTester: (request: Request) => Promise<string | null>
  verifyVip?: (owner: string, input: unknown) => Promise<string | null>
  geminiKey: string
  geminiFallbacks?: readonly Exclude<LiveGeminiProvider, 'gemini'>[]
  openaiKey?: string
  fetchProvider?: typeof fetch
  now?: () => number
  timeoutMs?: number
}) {
  if (!validPreviewChatKey('gemini', geminiKey)) throw new Error('Invalid managed LIVE key')
  const keyId = fingerprint(geminiKey)
  const routes: readonly LiveGeminiProvider[] = ['gemini', ...geminiFallbacks]
  const subscriptionKey = validPreviewChatKey('openai', openaiKey) ? openaiKey : undefined
  const hasBackups = geminiFallbacks.length > 0 || !!subscriptionKey
  const backupCooldowns = new Map<LiveGeminiProvider, number>()

  async function snapshot(owner: string, seasonId: string): Promise<HostedLiveState> {
    for (let attempt = 0; attempt < 8; attempt++) {
      const read = await store.read(owner, seasonId)
      if (!read) throw new Error('invalid_session')
      const season = read.season
      const stale = season && season.pendingUntil > 0 && season.pendingUntil <= now()
      if (!season && read.seasonLimit) return read
      if (season && !stale) return read
      const restored = season ?? initialSeason()
      if (stale) {
        for (const request of restored.requests) {
          if (request.outcome) continue
          const uncertain = markLiveBudgetUncertain(restored.budget, request.id)
          if (uncertain.status === 'denied') throw new Error('Missing LIVE reservation')
          restored.budget = uncertain.state
          request.outcome = unknownReply
        }
        restored.pendingUntil = 0
      }
      if (await store.commit(owner, seasonId, read.revision, read.global, restored)) continue
    }
    throw new Error('Live database contention')
  }

  async function requestProvider(
    route: LiveHostedChatProvider,
    key: string,
    prompt: { instructions: string; input: string },
    schema: Record<string, unknown>,
    outputTokens: number,
    deadline: number
  ) {
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      const wire = previewChatProviderRequest(route, key, prompt, outputTokens, schema)
      const result = await Promise.race([
        (async () => {
          const received = await fetchProvider(wire.endpoint, {
            ...wire.init,
            redirect: 'error',
            signal: controller.signal,
          })
          const retry = received.headers.get('retry-after')
          return {
            ok: received.ok,
            status: received.status,
            data: await boundedJson(received, 131_072).catch((error: unknown) => {
              if (received.ok) throw error
              return null
            }),
            retrySeconds: retry && /^\d+$/.test(retry) ? Number(retry) : 0,
          }
        })(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            controller.abort()
            reject(new Error('Provider deadline'))
          }, deadline)
        }),
      ])

      return { result, parsed: previewChatProviderResult(route, result) }
    } catch {
      return null
    } finally {
      if (timer !== undefined) clearTimeout(timer)
    }
  }

  async function generateReply(
    turn: Turn,
    history: LiveSeasonMessage[],
    prompt: { instructions: string; input: string },
    schema: Record<string, unknown>,
    global: HostedLiveState['global']
  ) {
    let outcome: Outcome = unknownReply
    let cost: number | null = 0
    let rejectedKey = false
    let cooldown = 0
    let openaiCooldown = 0
    const geminiQuotaUntil = { ...(global.geminiQuotaKey === keyId && global.geminiQuotaUntil) }
    const outputTokens = outputTokenLimit[turn.kind]

    function recordAttempt(parsed: ReturnType<typeof previewChatProviderResult>) {
      cost = cost === null || parsed.costMicroEur === null ? null : cost + parsed.costMicroEur
      outcome =
        parsed.costMicroEur === null
          ? { status: 'fallback', reason: parsed.reason ?? 'provider_result_unknown' }
          : prepareOutcome(turn, parsed.reply, parsed.reason, history)
    }

    for (const route of routes) {
      const gemini = route === 'gemini'
      const currentTime = now()
      if (gemini && (global.rejectedKey === keyId || global.cooldown > currentTime)) continue
      if (Math.max(backupCooldowns.get(route) ?? 0, geminiQuotaUntil[route] ?? 0) > currentTime)
        continue

      const deadline = hasBackups ? Math.min(timeoutMs, gemini ? 8000 : 5000) : timeoutMs
      const attempt = await requestProvider(
        route,
        geminiKey,
        prompt,
        schema,
        outputTokens,
        deadline
      )
      if (!attempt) {
        cost = null
        outcome = unknownReply
        continue
      }
      const { result, parsed } = attempt
      recordAttempt(parsed)
      if (parsed.invalidateKey) rejectedKey = true
      if (result.status === 429) {
        const until = now() + Math.min(3600, Math.max(60, result.retrySeconds)) * 1000
        if (gemini) cooldown = until
        else backupCooldowns.set(route, until)
        if (subscriptionKey && reportsFreeGeminiQuotaExhaustion(result.data))
          geminiQuotaUntil[route] = until
      }
      if (rejectedKey || (![404, 408, 429].includes(result.status) && result.status < 500)) break
    }

    // Only confirmed, active free quota limits unlock the subscription-funded route.
    const currentTime = now()
    if (
      subscriptionKey &&
      !rejectedKey &&
      (global.openaiCooldown ?? 0) <= currentTime &&
      routes.every((route) => (geminiQuotaUntil[route] ?? 0) > currentTime)
    ) {
      const attempt = await requestProvider(
        'openai',
        subscriptionKey,
        prompt,
        schema,
        outputTokens,
        Math.min(5000, timeoutMs)
      )
      if (!attempt) {
        cost = null
        outcome = unknownReply
      } else {
        const { result, parsed } = attempt
        if ([401, 402, 403, 429].includes(result.status)) {
          openaiCooldown = now() + Math.min(3600, Math.max(60, result.retrySeconds)) * 1000
          // The provider refused this request before generating a response.
          recordAttempt({ ...parsed, costMicroEur: 0 })
        } else {
          recordAttempt(parsed)
        }
      }
    }

    return { outcome, cost, rejectedKey, cooldown, geminiQuotaUntil, openaiCooldown }
  }

  const currentStatus = (state: HostedLiveState, seasonId: string, day: number, vip: boolean) =>
    status(state, seasonId, day, keyId, now(), hasBackups, vip)
  const json = (body: unknown, code = 200) =>
    Response.json(body, { status: code, headers: responseHeaders })
  const responseHeaders = {
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    vary: 'Origin',
    'access-control-allow-headers': 'authorization, apikey, content-type',
    'access-control-allow-methods': 'GET, POST, OPTIONS',
  }

  async function send(owner: string, turn: Turn, checkOnly: boolean) {
    const { seasonId, day } = turn.context
    const digest = fingerprint(turn)
    const vip = (await store.hasVip?.(owner)) === true
    const chatStatus = (state: HostedLiveState, revoked = false): LiveSeasonStatus => ({
      ...currentStatus(state, seasonId, day, vip),
      ...(revoked ? { available: false, reason: 'live_chat_revoked' } : {}),
    })
    const render = (state: HostedLiveState, outcome: Outcome) =>
      json({ ...outcome, chat: chatStatus(state) })
    const reject = (state: HostedLiveState, reason: string, code = 409) =>
      json(
        { status: 'rejected', reason, chat: chatStatus(state, reason === 'live_chat_revoked') },
        code
      )

    for (let attempt = 0; attempt < 8; attempt++) {
      const state = await snapshot(owner, seasonId)
      const { season, global } = state
      if ((await store.moderate?.(owner)) === 3) return reject(state, 'live_chat_revoked', 403)
      const previous = season?.requests.find(({ id }) => id === turn.requestId)
      if (previous) {
        if (previous.fingerprint !== digest) return reject(state, 'idempotency_conflict')
        return previous.outcome ? render(state, previous.outcome) : reject(state, 'chat_in_flight')
      }
      if (checkOnly) return reject(state, 'request_not_received', 404)
      if (!season) return reject(state, 'season_limit')
      const reason = unavailable(state, day, turn.kind, keyId, now(), hasBackups, vip)
      if (reason) return reject(state, reason)
      const costsSocialEnergy =
        turn.kind === 'chat' && vip && freeChatRepliesRemaining(counts(season, day)) === 0
      let history: LiveSeasonMessage[] = []
      if (turn.kind !== 'confessional') {
        const context = turn.context
        if (
          !context.humanActive ||
          context.gameOver ||
          !context.activeIds.includes(context.humanId)
        )
          return reject(state, 'invalid_actor')
        if (!context.activeIds.includes(context.actor.id) || context.actor.id === context.humanId)
          return reject(state, 'invalid_target', 422)
        if (context.socialAvailable === false || !isLiveSeasonChatPhase(context.phase))
          return reject(state, 'closed_window')
        history = context.alliance
          ? season.messages
          : season.messages.filter(({ targetId }) => targetId === context.actor.id)
      }
      if (turn.kind === 'chat') {
        const safety = await store.moderate?.(owner, {
          seasonId,
          requestId: turn.requestId,
          text: turn.text,
          conversation: turn.context.alliance?.id ?? turn.context.actor.id,
        })
        if (safety === 1) return reject(state, 'live_chat_warning', 422)
        if (safety === 2) return reject(state, 'live_chat_final_warning', 422)
        if (safety === 3) return reject(state, 'live_chat_revoked', 403)
        if (safety === 4) return reject(state, 'idempotency_conflict')
      }
      const schema =
        turn.kind === 'confessional' ? LIVE_CONFESSIONAL_REPLY_SCHEMA : LIVE_SEASON_REPLY_SCHEMA
      let prompt
      try {
        const limit = LIMIT.maxInputBytes - Buffer.byteLength(JSON.stringify(schema), 'utf8')
        prompt =
          turn.kind === 'confessional'
            ? buildLiveConfessionalInput(turn)
            : buildLiveSeasonChatInput(turn, history, limit)
        if (Buffer.byteLength(JSON.stringify(prompt), 'utf8') > limit)
          return reject(state, 'context_limit', 422)
      } catch {
        return reject(state, 'context_limit', 422)
      }
      // Reserve enough for the whole chain before dispatch. A timeout can still be billed.
      const inputBound =
        Buffer.byteLength(JSON.stringify(prompt) + JSON.stringify(schema), 'utf8') + 1024
      const reservableRoutes: readonly LiveHostedChatProvider[] = subscriptionKey
        ? [...routes, 'openai']
        : routes
      const chainCost = hasBackups
        ? reservableRoutes.reduce(
            (total, provider) =>
              total + (previewChatCost(provider, inputBound, outputTokenLimit[turn.kind] * 2) ?? 0),
            0
          )
        : 0
      const reservation = Math.max(LIMIT.reservationMicroEur, chainCost)
      if (global.committed + reservation > LIMIT.globalLimitMicroEur)
        return reject(state, 'global_budget_limit')
      const reserved = reserveLiveBudget(season.budget, {
        requestId: turn.requestId,
        purpose: turn.kind === 'initiative' ? 'npc' : 'chat',
        maxCostMicroEur: reservation,
      })
      if (reserved.status !== 'reserved') return reject(state, 'season_budget_limit')
      const createdAt = now()
      const admitted: Season = {
        ...season,
        budget: reserved.state,
        requests: [
          ...season.requests,
          { id: turn.requestId, fingerprint: digest, kind: turn.kind, day, createdAt },
        ],
        pendingUntil: createdAt + reservationLeaseMs,
      }
      const account = {
        ...global,
        committed: global.committed + reservation,
        recentRequests: [
          ...global.recentRequests.filter((timestamp) => timestamp + 60_000 > createdAt),
          createdAt,
        ],
      }
      if (!(await store.commit(owner, seasonId, state.revision, account, admitted))) continue

      // Only the request that committed the reservation can contact the providers.
      const result = await generateReply(turn, history, prompt, schema, global)
      const outcome: Outcome =
        costsSocialEnergy && result.outcome.status === 'ok' && 'receipt' in result.outcome
          ? { status: 'ok', receipt: { ...result.outcome.receipt, socialEnergyCost: 1 } }
          : result.outcome
      for (let settling = 0; settling < 8; settling++) {
        const fresh = await snapshot(owner, seasonId)
        const current = fresh.season
        const record = current?.requests.find(({ id }) => id === turn.requestId)
        if (!current || !record) throw new Error('Missing LIVE receipt')
        if (record.outcome) return render(fresh, record.outcome)
        const budget =
          result.cost === null
            ? markLiveBudgetUncertain(current.budget, turn.requestId)
            : settleLiveBudget(current.budget, {
                requestId: turn.requestId,
                actualCostMicroEur: result.cost,
                outcome: outcome.status === 'ok' ? 'delivered' : 'failed',
              })
        if (budget.status === 'denied') throw new Error('Missing LIVE reservation')
        const committed = fresh.global.committed + (result.cost ?? reservation) - reservation
        const quotaNow = now()
        const geminiQuotaUntil: Partial<Record<LiveGeminiProvider, number>> = {}
        if (subscriptionKey) {
          for (const route of routes) {
            const previousUntil =
              fresh.global.geminiQuotaKey === keyId
                ? (fresh.global.geminiQuotaUntil?.[route] ?? 0)
                : 0
            const until = Math.max(previousUntil, result.geminiQuotaUntil[route] ?? 0)
            if (until > quotaNow) geminiQuotaUntil[route] = until
          }
        }
        const settledGlobal = {
          ...fresh.global,
          committed,
          frozen:
            fresh.global.frozen ||
            budget.status === 'overrun' ||
            committed > LIMIT.globalLimitMicroEur,
          cooldown: Math.max(fresh.global.cooldown, result.cooldown),
          ...(subscriptionKey && {
            geminiQuotaKey: keyId,
            geminiQuotaUntil,
            openaiCooldown: Math.max(fresh.global.openaiCooldown ?? 0, result.openaiCooldown),
          }),
          ...(result.rejectedKey ? { rejectedKey: keyId } : {}),
        }
        const lines =
          turn.kind !== 'confessional' && outcome.status === 'ok' && 'receipt' in outcome
            ? replyMessages(turn, outcome.receipt, record.createdAt)
            : []
        const settled: Season = {
          budget: budget.state,
          pendingUntil: 0,
          requests: current.requests.map((item) => (item === record ? { ...item, outcome } : item)),
          messages: [...current.messages, ...lines],
        }
        if (await store.commit(owner, seasonId, fresh.revision, settledGlobal, settled))
          return render(await snapshot(owner, seasonId), outcome)
      }
      throw new Error('Live database contention')
    }
    throw new Error('Live database contention')
  }

  async function handle(request: Request): Promise<Response> {
    try {
      const url = new URL(request.url)
      const path = url.pathname.replace(/^\/functions\/v1(?=\/live-season\/)/, '')
      const access = path === '/live-season/access'
      const session = path === '/live-season/session'
      const chat = path === '/live-season/chat'
      const checkReply = path === '/live-season/check-reply'
      const confessional = path === '/live-season/confessional'
      const vipSync = path === '/live-season/vip'
      if (!access && !session && !chat && !checkReply && !confessional && !vipSync)
        return json({ status: 'rejected', reason: 'not_found' }, 404)
      if (request.method !== (access || session ? 'GET' : 'POST'))
        return json({ status: 'rejected', reason: 'method_not_allowed' }, 405)
      const tester = await authenticateTester(request)
      if (!tester) return json({ status: 'rejected', reason: 'tester_access_required' }, 401)
      if (access) return json({ available: true })
      if (session) {
        const entries = [...url.searchParams.keys()]
        const seasonId = url.searchParams.get('seasonId')
        const rawDay = url.searchParams.get('day') ?? ''
        const day = Number(rawDay)
        if (
          entries.length !== 2 ||
          !/^\d+$/.test(rawDay) ||
          !isLiveSeasonId(seasonId) ||
          !isLiveSeasonDay(day)
        )
          return json({ status: 'rejected', reason: 'invalid_command' }, 422)
        const [snapshotState, hasVip] = await Promise.all([
          snapshot(tester, seasonId),
          store.hasVip?.(tester),
        ])
        const state = currentStatus(snapshotState, seasonId, day, hasVip === true)
        return json(
          (await store.moderate?.(tester)) === 3
            ? { ...state, available: false, reason: 'live_chat_revoked' }
            : state
        )
      }
      if (url.search) return json({ status: 'rejected', reason: 'not_found' }, 404)
      if (
        request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !==
        'application/json'
      )
        return json({ status: 'rejected', reason: 'invalid_content_type' }, 415)
      let body: unknown
      try {
        body = await boundedJson(request, LIMIT.maxRequestBytes)
      } catch {
        return json({ status: 'rejected', reason: 'invalid_command' }, 422)
      }
      if (vipSync) {
        if (await store.hasVip?.(tester)) return json({ active: true })
        const purchaseHash = await verifyVip?.(tester, body)
        const active = purchaseHash
          ? (await store.recordVip?.(tester, purchaseHash)) === true
          : false
        return json({ active }, active ? 200 : 403)
      }
      const turn = confessional
        ? parseLiveConfessionalRequest(body)
        : parseLiveSeasonChatRequest(body)
      if (!turn) return json({ status: 'rejected', reason: 'invalid_command' }, 422)
      return await send(tester, turn, checkReply)
    } catch (error) {
      const invalid = error instanceof Error && error.message === 'invalid_session'
      return json(
        { status: 'rejected', reason: invalid ? 'invalid_session' : 'service_unavailable' },
        invalid ? 403 : 503
      )
    }
  }

  return async (request: Request): Promise<Response> => {
    const origin = request.headers.get('origin')
    if (origin && !appOrigins.has(origin))
      return json({ status: 'rejected', reason: 'invalid_origin' }, 403)
    const response =
      request.method === 'OPTIONS'
        ? new Response(null, { status: 204, headers: responseHeaders })
        : await handle(request)
    if (origin) response.headers.set('Access-Control-Allow-Origin', origin)
    return response
  }
}

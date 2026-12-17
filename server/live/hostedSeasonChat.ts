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
  parseLiveSeasonReply,
  prepareLiveSeasonReply,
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
  }
  season: Season | null
  ownerPending: boolean
  seasonLimit: boolean
}

export interface HostedLiveStore {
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
const appOrigins = new Set(['capacitor://localhost', 'https://localhost'])

function counts(season: Season | null, day: number) {
  const today = season?.requests.filter((request) => request.day === day) ?? []
  return {
    delivered: today.filter(
      ({ kind, outcome }) => kind !== 'initiative' && outcome?.status === 'ok'
    ).length,
    reserved: today.filter(({ kind, outcome }) => kind !== 'initiative' && !outcome).length,
    initiatives: today.filter(({ kind }) => kind === 'initiative').length,
  }
}

function latestCooldown(global: HostedLiveState['global'], now: number) {
  const recent = global.recentRequests.filter((timestamp) => timestamp + 60_000 > now)
  return Math.max(
    global.cooldown,
    recent.length >= LIMIT.requestsPerMinute ? recent[0] + 60_000 : 0
  )
}

function unavailable(
  state: HostedLiveState,
  day: number,
  kind: Turn['kind'],
  keyId: string,
  now: number
) {
  if (state.global.rejectedKey === keyId) return 'provider_auth_error'
  if (state.global.frozen) return 'accounting_frozen'
  if (state.ownerPending) return 'chat_in_flight'
  if (latestCooldown(state.global, now) > now) return 'rate_limited'
  if (state.seasonLimit || (state.season?.requests.length ?? 0) >= LIMIT.seasonRequests)
    return 'season_limit'
  const daily = counts(state.season, day)
  if (kind === 'initiative' && daily.initiatives >= LIMIT.dailyInitiatives)
    return 'initiative_limit'
  if (kind !== 'initiative' && daily.delivered + daily.reserved >= LIMIT.dailyReplies)
    return 'daily_limit'
  if (state.global.committed + LIMIT.reservationMicroEur > LIMIT.globalLimitMicroEur)
    return 'global_budget_limit'
  return undefined
}

function status(
  state: HostedLiveState,
  seasonId: string,
  day: number,
  keyId: string,
  now: number
): LiveSeasonStatus {
  const daily = counts(state.season, day)
  const budget = summarizeLiveBudget(state.season?.budget ?? createLiveBudget())
  const pool = budget.pools.chat
  const reason =
    unavailable(state, day, 'chat', keyId, now) ??
    (budget.total.committedMicroEur + LIMIT.reservationMicroEur >
      LIVE_BUDGET_POLICY.aiLimitMicroEur ||
    pool.committedMicroEur + LIMIT.reservationMicroEur > LIVE_BUDGET_POLICY.pools.chat
      ? 'season_budget_limit'
      : undefined)
  const cooldown = latestCooldown(state.global, now)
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
      dailyReplies: LIMIT.dailyReplies,
      deliveredReplies: daily.delivered,
      remainingReplies: Math.max(0, LIMIT.dailyReplies - daily.delivered - daily.reserved),
      seasonRequests: state.season?.requests.length ?? 0,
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
  if (replyText && turn.kind !== 'confessional') {
    const parsed = parseLiveSeasonReply(replyText, turn.kind === 'initiative')
    const reply = parsed && prepareLiveSeasonReply(turn, parsed, history)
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
  geminiKey,
  fetchProvider = fetch,
  now = Date.now,
  timeoutMs = 20_000,
}: {
  store: HostedLiveStore
  authenticateTester: (request: Request) => Promise<string | null>
  geminiKey: string
  fetchProvider?: typeof fetch
  now?: () => number
  timeoutMs?: number
}) {
  if (!validPreviewChatKey('gemini', geminiKey)) throw new Error('Invalid managed LIVE key')
  const keyId = fingerprint(geminiKey)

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
    turn: Turn,
    history: LiveSeasonMessage[],
    prompt: { instructions: string; input: string }
  ) {
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      const wire = previewChatProviderRequest(
        'gemini',
        geminiKey,
        prompt,
        LIMIT.maxOutputTokens,
        turn.kind === 'confessional' ? LIVE_CONFESSIONAL_REPLY_SCHEMA : LIVE_SEASON_REPLY_SCHEMA
      )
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
            data: await boundedJson(received, 131_072),
            retrySeconds: retry && /^\d+$/.test(retry) ? Number(retry) : 0,
          }
        })(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            controller.abort()
            reject(new Error('Provider deadline'))
          }, timeoutMs)
        }),
      ])
      const parsed = previewChatProviderResult('gemini', result)
      return {
        outcome:
          parsed.costMicroEur === null
            ? ({
                status: 'fallback',
                reason: parsed.reason ?? 'provider_result_unknown',
              } satisfies Outcome)
            : prepareOutcome(turn, parsed.reply, parsed.reason, history),
        cost: parsed.costMicroEur,
        rejectedKey: parsed.invalidateKey,
        cooldown:
          result.status === 429
            ? now() + Math.min(3600, Math.max(60, result.retrySeconds)) * 1000
            : 0,
      }
    } catch {
      return { outcome: unknownReply, cost: null, rejectedKey: false, cooldown: 0 }
    } finally {
      if (timer !== undefined) clearTimeout(timer)
    }
  }

  const currentStatus = (state: HostedLiveState, seasonId: string, day: number) =>
    status(state, seasonId, day, keyId, now())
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
    const render = (state: HostedLiveState, outcome: Outcome) =>
      json({ ...outcome, chat: currentStatus(state, seasonId, day) })
    const reject = (state: HostedLiveState, reason: string, code = 409) =>
      json({ status: 'rejected', reason, chat: currentStatus(state, seasonId, day) }, code)

    for (let attempt = 0; attempt < 8; attempt++) {
      const state = await snapshot(owner, seasonId)
      const { season, global } = state
      const previous = season?.requests.find(({ id }) => id === turn.requestId)
      if (previous) {
        if (previous.fingerprint !== digest) return reject(state, 'idempotency_conflict')
        return previous.outcome ? render(state, previous.outcome) : reject(state, 'chat_in_flight')
      }
      if (checkOnly) return reject(state, 'request_not_received', 404)
      if (!season) return reject(state, 'season_limit')
      const reason = unavailable(state, day, turn.kind, keyId, now())
      if (reason) return reject(state, reason)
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
      let prompt
      try {
        const schema =
          turn.kind === 'confessional' ? LIVE_CONFESSIONAL_REPLY_SCHEMA : LIVE_SEASON_REPLY_SCHEMA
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
      const reserved = reserveLiveBudget(season.budget, {
        requestId: turn.requestId,
        purpose: turn.kind === 'initiative' ? 'npc' : 'chat',
        maxCostMicroEur: LIMIT.reservationMicroEur,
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
        committed: global.committed + LIMIT.reservationMicroEur,
        recentRequests: [
          ...global.recentRequests.filter((timestamp) => timestamp + 60_000 > createdAt),
          createdAt,
        ],
      }
      if (!(await store.commit(owner, seasonId, state.revision, account, admitted))) continue

      // Only the request that committed the reservation can contact Gemini.
      const result = await requestProvider(turn, history, prompt)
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
                outcome: result.outcome.status === 'ok' ? 'delivered' : 'failed',
              })
        if (budget.status === 'denied') throw new Error('Missing LIVE reservation')
        const committed =
          fresh.global.committed +
          (result.cost ?? LIMIT.reservationMicroEur) -
          LIMIT.reservationMicroEur
        const settledGlobal = {
          ...fresh.global,
          committed,
          frozen:
            fresh.global.frozen ||
            budget.status === 'overrun' ||
            committed > LIMIT.globalLimitMicroEur,
          cooldown: Math.max(fresh.global.cooldown, result.cooldown),
          ...(result.rejectedKey ? { rejectedKey: keyId } : {}),
        }
        const lines =
          turn.kind !== 'confessional' &&
          result.outcome.status === 'ok' &&
          'receipt' in result.outcome
            ? replyMessages(turn, result.outcome.receipt, record.createdAt)
            : []
        const settled: Season = {
          budget: budget.state,
          pendingUntil: 0,
          requests: current.requests.map((item) =>
            item === record ? { ...item, outcome: result.outcome } : item
          ),
          messages: [...current.messages, ...lines],
        }
        if (await store.commit(owner, seasonId, fresh.revision, settledGlobal, settled))
          return render(await snapshot(owner, seasonId), result.outcome)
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
      if (!access && !session && !chat && !checkReply && !confessional)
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
        return json(currentStatus(await snapshot(tester, seasonId), seasonId, day))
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

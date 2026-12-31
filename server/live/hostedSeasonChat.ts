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
  matchesLiveSeasonContextKey,
  getVipGameDayReplyLimit,
  isLiveSeasonChatPhase,
  LIVE_REPLY_AD_REWARD,
  LIVE_SEASON_TEST_POLICY as LIMIT,
  LIVE_VIP_REPLIES_PER_UTC_DAY,
  type LiveSeasonChatRequest,
  type LiveSeasonConfessionalRequest,
  type LiveSeasonIncomingReplyRequest,
  type LiveSeasonMessage,
  type LiveSeasonProvider,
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
  buildLiveIncomingReplyInput,
  buildLiveSeasonChatInput,
  getGroundedLiveDialogueText,
  isActiveHousemateCount,
  isLiveSeasonDay,
  isLiveSeasonId,
  LIVE_CONFESSIONAL_REPLY_SCHEMA,
  LIVE_SEASON_REPLY_SCHEMA,
  parseLiveConfessionalReply,
  parseLiveConfessionalRequest,
  parseLiveIncomingReplyRequest,
  parseLiveSeasonChatRequest,
  resolveLiveSeasonReply,
} from './seasonChatContext'
import { boundedJson, fingerprint } from './seasonChatWire'
import { isRepeatedLiveChat, type LiveChatSafetyTurn } from './liveChatSafety'
import { prepareLiveGroupSponsorship } from './liveGroupSponsorship'

type Turn = LiveSeasonChatRequest | LiveSeasonConfessionalRequest | LiveSeasonIncomingReplyRequest
type Outcome =
  | { status: 'fallback'; reason: string }
  | { status: 'ok'; receipt: LiveSeasonReplyReceipt }
  | { status: 'ok'; confessionalReply: string }
  | { status: 'ok'; incomingReply: string }

interface Receipt {
  id: string
  fingerprint: string
  kind: Turn['kind']
  day: number
  createdAt: number
  promoHolds?: PromoHolds
  outcome?: Outcome
}

interface PromoGrant {
  startedAt: number
  expiresAt: number
  limit: number
  committed: number
  paused?: boolean
  projectId?: string
}

type PromoHolds = Partial<Record<LiveSeasonProvider, { startedAt: number; held: number }>>
interface PromoPlan {
  routes: LiveHostedChatProvider[]
  recoveryRoute?: LiveHostedChatProvider
  holds: PromoHolds
  total: number
}
const grantField = { openai: 'promoGrant', gemini: 'geminiPromoGrant' } as const

function providerFamily(route: LiveHostedChatProvider): LiveSeasonProvider {
  return route === 'openai' ? 'openai' : 'gemini'
}

interface Season {
  budget: LiveBudgetState
  requests: Receipt[]
  messages: LiveSeasonMessage[]
  pendingUntil: number
  activeHousemates?: number
}

export interface HostedLiveState {
  revision: number
  global: {
    committed: number
    dailyLimit?: number
    dailyBudget?: { day: number; committed: number }
    frozen: boolean
    cooldown: number
    recentRequests: number[]
    rejectedKey?: string
    geminiQuotaKey?: string
    geminiQuotaUntil?: Partial<Record<LiveGeminiProvider, number>>
    openaiCooldown?: number
    promoGrant?: PromoGrant
    geminiPromoGrant?: PromoGrant
  }
  season: Season | null
  ownerPending: boolean
  seasonLimit: boolean
  allowance?: { utcDay: number; used: number; adRewards: number; adsRemaining: number }
}

export interface HostedLiveStore {
  hasVip?(owner: string): Promise<boolean>
  recordVip?(owner: string, purchaseHash: string): Promise<boolean>
  moderate?(owner: string, turn?: LiveChatSafetyTurn): Promise<number>
  read(
    owner: string,
    seasonId: string,
    day?: number,
    utcDay?: number
  ): Promise<HostedLiveState | null>
  beginReplyAd?(
    owner: string,
    seasonId: string,
    day: number,
    adUnit: string
  ): Promise<string | null>
  confirmReplyAd?(claim: string, transactionId: string, adUnit: string): Promise<void>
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
const utcDayMs = 86_400_000
const vipSeasonRequests = 1500
const appOrigins = new Set(['capacitor://localhost', 'https://localhost', LIVE_SEASON_WEB_ORIGIN])
const outputTokenLimit: Record<Turn['kind'], number> = {
  chat: LIMIT.maxOutputTokens,
  initiative: 160,
  confessional: 144,
  incoming_reply: 144,
}
const replyRecoveryInstructions =
  '\nReturn only one complete JSON object matching the schema. Keep the reply brief. Use exact move IDs and null for intent when you are only talking or need clarification.'

function isDialogueTurn(turn: Turn): turn is LiveSeasonChatRequest {
  return turn.kind === 'chat' || turn.kind === 'initiative'
}

function counts(season: Season | null, day: number) {
  const today = season?.requests.filter((request) => request.day === day) ?? []
  return {
    delivered: today.filter(
      ({ kind, outcome }) => kind !== 'initiative' && outcome?.status === 'ok'
    ).length,
    reserved: today.filter(({ kind, outcome }) => kind !== 'initiative' && !outcome).length,
    chatDelivered: today.filter(({ kind, outcome }) => kind === 'chat' && outcome?.status === 'ok')
      .length,
    chatReserved: today.filter(({ kind, outcome }) => kind === 'chat' && !outcome).length,
    initiatives: today.filter(({ kind }) => kind === 'initiative').length,
    incomingReplies: today.filter(({ kind }) => kind === 'incoming_reply').length,
    confessionalCommitted: today.filter(
      ({ kind, outcome }) => kind === 'confessional' && (!outcome || outcome.status === 'ok')
    ).length,
  }
}

function vipAllowance(state: HostedLiveState, day: number, now: number, activeHousemates?: number) {
  const gameLimit =
    getVipGameDayReplyLimit(activeHousemates ?? state.season?.activeHousemates ?? 8) +
    (state.allowance?.adRewards ?? 0) * LIVE_REPLY_AD_REWARD
  const today = counts(state.season, day)
  const utcDay = Math.floor(now / utcDayMs)
  const utcUsed = state.allowance?.utcDay === utcDay ? state.allowance.used : 0
  return {
    gameLimit,
    gameDayRemaining: Math.max(0, gameLimit - today.delivered - today.reserved),
    utcDayRemaining: Math.max(0, LIVE_VIP_REPLIES_PER_UTC_DAY - utcUsed),
    utcDayResetsAt: (utcDay + 1) * utcDayMs,
  }
}

function freeChatRepliesRemaining(daily: ReturnType<typeof counts>) {
  return Math.max(0, LIMIT.freeChatInteractions - daily.chatDelivered - daily.chatReserved)
}

function serviceBudget(global: HostedLiveState['global'], now: number, promoOnly: boolean) {
  const day = Math.floor(now / utcDayMs)
  const committed = global.dailyBudget?.day === day ? global.dailyBudget.committed : 0
  return global.dailyLimit === undefined
    ? promoOnly
      ? {
          day,
          committed:
            (global.promoGrant?.committed ?? 0) + (global.geminiPromoGrant?.committed ?? 0),
          limit: (global.promoGrant?.limit ?? 0) + (global.geminiPromoGrant?.limit ?? 0),
        }
      : { day, committed: global.committed, limit: LIMIT.globalLimitMicroEur }
    : { day, committed, limit: global.dailyLimit, resetsAt: (day + 1) * utcDayMs }
}

function grantCanReserve(
  grant: PromoGrant | undefined,
  now: number,
  amount: number
): grant is PromoGrant {
  return (
    !!grant &&
    !grant.paused &&
    now < grant.expiresAt &&
    now >= grant.startedAt &&
    grant.committed + amount <= grant.limit
  )
}

function fundedPromoGrant(global: HostedLiveState['global'], provider: LiveSeasonProvider) {
  const grant = global[grantField[provider]]
  return provider === 'openai' && !/^proj_[A-Za-z0-9]+$/.test(grant?.projectId ?? '')
    ? undefined
    : grant
}

function fundingIssue(
  global: HostedLiveState['global'],
  now: number,
  reservation: number,
  promoOnly: boolean,
  promoProviders: readonly LiveSeasonProvider[]
) {
  if (
    promoOnly &&
    !promoProviders.some((provider) =>
      grantCanReserve(fundedPromoGrant(global, provider), now, reservation)
    )
  )
    return 'promo_credit_limit'
  const shared = serviceBudget(global, now, promoOnly)
  if (shared.committed + reservation > shared.limit) return 'global_budget_limit'
  return undefined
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
  vip: boolean,
  promoOnly: boolean,
  activeHousemates?: number,
  promoProviders: readonly LiveSeasonProvider[] = []
) {
  if (promoOnly && !keyId) return 'promo_credit_unavailable'
  if (state.global.rejectedKey === keyId) return 'provider_auth_error'
  if (state.global.frozen) return 'accounting_frozen'
  if (state.ownerPending) return 'chat_in_flight'
  if (latestCooldown(state.global, now, hasBackups) > now) return 'rate_limited'
  if (
    state.seasonLimit ||
    (state.season?.requests.length ?? 0) >= (vip ? vipSeasonRequests : LIMIT.seasonRequests)
  )
    return 'season_limit'
  const funding = fundingIssue(
    state.global,
    now,
    promoOnly ? 1 : LIMIT.reservationMicroEur,
    promoOnly,
    promoProviders
  )
  if (funding) return funding
  const daily = counts(state.season, day)
  const allowance = vipAllowance(state, day, now, activeHousemates)
  if (kind !== 'initiative' && !allowance.utcDayRemaining) return 'vip_utc_day_limit'
  if (kind === 'initiative' && daily.initiatives >= LIMIT.dailyInitiatives)
    return 'initiative_limit'
  if (!vip && kind === 'incoming_reply' && daily.incomingReplies >= LIMIT.dailyReplies)
    return 'daily_limit'
  if (kind === 'chat' && !vip && freeChatRepliesRemaining(daily) === 0) return 'vip_required'
  if (
    kind === 'confessional' &&
    !vip &&
    daily.confessionalCommitted >= LIMIT.dailyConfessionalReplies
  )
    return 'confessional_daily_limit'
  if (vip && kind !== 'initiative' && !allowance.gameDayRemaining) return 'vip_game_day_limit'
  return undefined
}

function status(
  state: HostedLiveState,
  seasonId: string,
  day: number,
  keyId: string,
  now: number,
  hasBackups: boolean,
  vip: boolean,
  promoOnly: boolean,
  activeHousemates?: number,
  replyAdsEnabled = false,
  promoProviders: readonly LiveSeasonProvider[] = []
): LiveSeasonStatus {
  const daily = counts(state.season, day)
  const seasonRequests = state.season?.requests.length ?? 0
  const seasonRequestLimit = vip ? vipSeasonRequests : LIMIT.seasonRequests
  const seasonRemaining = Math.max(0, seasonRequestLimit - seasonRequests)
  const budget = summarizeLiveBudget(state.season?.budget ?? createLiveBudget())
  const shared = serviceBudget(state.global, now, promoOnly)
  const allowance = vipAllowance(state, day, now, activeHousemates)
  const vipRemaining = Math.min(
    allowance.gameDayRemaining,
    allowance.utcDayRemaining,
    seasonRemaining
  )
  const pool = budget.pools.chat
  const poolReason = budget.frozen
    ? 'accounting_frozen'
    : !vip &&
        (budget.total.committedMicroEur + LIMIT.reservationMicroEur >
          LIVE_BUDGET_POLICY.aiLimitMicroEur ||
          pool.committedMicroEur + LIMIT.reservationMicroEur > LIVE_BUDGET_POLICY.pools.chat)
      ? 'season_budget_limit'
      : undefined
  const reason =
    unavailable(
      state,
      day,
      'chat',
      keyId,
      now,
      hasBackups,
      vip,
      promoOnly,
      activeHousemates,
      promoProviders
    ) ?? poolReason
  const confessionalReason =
    unavailable(
      state,
      day,
      'confessional',
      keyId,
      now,
      hasBackups,
      vip,
      promoOnly,
      activeHousemates,
      promoProviders
    ) ?? poolReason
  const cooldown = latestCooldown(state.global, now, hasBackups)
  const primary = promoOnly
    ? (promoProviders.find((provider) =>
        grantCanReserve(fundedPromoGrant(state.global, provider), now, 1)
      ) ?? 'openai')
    : 'gemini'
  return {
    seasonId,
    csrfToken: 'bearer',
    available: !reason,
    directedConversationMoves: true,
    publishedResultsVersion: 1,
    expansionRulesVersion: 1,
    ...(reason ? { reason } : {}),
    provider: primary,
    model: LIVE_PREVIEW_CHAT_PROVIDERS[primary].model,
    configured: true,
    managedConnection: true,
    verified: state.season?.requests.some(({ outcome }) => outcome?.status === 'ok') ?? false,
    messages: state.season?.messages ?? [],
    limit: {
      dailyReplies: vip ? allowance.gameLimit : LIMIT.freeChatInteractions,
      deliveredReplies: daily.delivered,
      remainingReplies: vip
        ? vipRemaining
        : Math.min(seasonRemaining, freeChatRepliesRemaining(daily)),
      ...(vip
        ? {
            socialEnergy: { freeRepliesRemaining: freeChatRepliesRemaining(daily) },
            vipReplies: {
              gameDayRemaining: allowance.gameDayRemaining,
              utcDayRemaining: allowance.utcDayRemaining,
              utcDayResetsAt: allowance.utcDayResetsAt,
              canEarnAdReward:
                replyAdsEnabled &&
                reason === 'vip_game_day_limit' &&
                !poolReason &&
                allowance.utcDayRemaining >= LIVE_REPLY_AD_REWARD &&
                (state.allowance?.adsRemaining ?? 0) > 0,
            },
          }
        : {}),
      confessionalPower: {
        daily: vip ? allowance.gameLimit : LIMIT.dailyConfessionalReplies,
        remaining: vip
          ? vipRemaining
          : Math.max(
              0,
              Math.min(
                LIMIT.dailyConfessionalReplies - daily.confessionalCommitted,
                seasonRemaining
              )
            ),
        period: 'day',
        available: !confessionalReason,
        ...(confessionalReason ? { reason: confessionalReason } : {}),
      },
      seasonRequests,
      seasonRequestLimit,
      committedMicroEur: budget.total.committedMicroEur,
      seasonLimitMicroEur: LIVE_BUDGET_POLICY.aiLimitMicroEur,
      globalCommittedMicroEur: shared.committed,
      globalLimitMicroEur: shared.limit,
    },
    ...(shared.resetsAt !== undefined ? { budgetResetsAt: shared.resetsAt } : {}),
    ...(cooldown > now ? { cooldownUntil: cooldown } : {}),
  }
}

function suspended(status: LiveSeasonStatus): LiveSeasonStatus {
  return {
    ...status,
    available: false,
    reason: 'live_chat_revoked',
    limit: {
      ...status.limit,
      confessionalPower: status.limit.confessionalPower && {
        ...status.limit.confessionalPower,
        available: false,
        reason: 'live_chat_revoked',
      },
    },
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
  if (replyText && turn.kind === 'incoming_reply') {
    const reply = parseLiveConfessionalReply(replyText)
    if (reply && (turn.context.language === 'bg' || /\b(?:i|me|my|we|us|our)\b/i.test(reply)))
      return { status: 'ok', incomingReply: reply }
  }
  if (isDialogueTurn(turn)) {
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
          ...(reply.disclosedNomineeIds ? { disclosedNomineeIds: reply.disclosedNomineeIds } : {}),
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
  geminiKey = '',
  geminiFallbacks = [],
  openaiKey,
  promoOnly = false,
  replyAdUnits = [],
  verifyReplyAd,
  reportServiceIssue,
  fetchProvider = fetch,
  now = Date.now,
  timeoutMs = 20_000,
}: {
  store: HostedLiveStore
  authenticateTester: (request: Request) => Promise<string | null>
  verifyVip?: (owner: string, input: unknown) => Promise<string | null>
  geminiKey?: string
  geminiFallbacks?: readonly Exclude<LiveGeminiProvider, 'gemini'>[]
  openaiKey?: string
  promoOnly?: boolean
  replyAdUnits?: readonly string[]
  verifyReplyAd?: (
    url: URL
  ) => Promise<{ claim: string; transactionId: string; adUnit: string } | null>
  reportServiceIssue?: (operation: Turn['kind'] | 'request', reason: string) => void
  fetchProvider?: typeof fetch
  now?: () => number
  timeoutMs?: number
}) {
  const subscriptionKey = validPreviewChatKey('openai', openaiKey) ? openaiKey : undefined
  const geminiConfigured = validPreviewChatKey('gemini', geminiKey)
  if (!promoOnly && !geminiConfigured) throw new Error('Invalid managed LIVE key')
  const keyId = promoOnly
    ? subscriptionKey || geminiConfigured
      ? fingerprint([subscriptionKey, geminiKey])
      : ''
    : fingerprint(geminiKey)
  const routes: readonly LiveGeminiProvider[] = promoOnly ? [] : ['gemini', ...geminiFallbacks]
  const promoProviders: LiveSeasonProvider[] = []
  const promoRoutes: LiveHostedChatProvider[] = []
  if (subscriptionKey) {
    promoProviders.push('openai')
    promoRoutes.push('openai')
  }
  if (geminiConfigured) {
    promoProviders.push('gemini')
    promoRoutes.push('gemini', ...geminiFallbacks)
  }
  const hasBackups = !promoOnly && (geminiFallbacks.length > 0 || !!subscriptionKey)
  const backupCooldowns = new Map<LiveGeminiProvider, number>()
  const replyAdsEnabled = Boolean(
    replyAdUnits.length && store.beginReplyAd && store.confirmReplyAd && verifyReplyAd
  )

  function planPromoReply(
    global: HostedLiveState['global'],
    time: number,
    input: number,
    kind: Turn['kind']
  ): PromoPlan {
    const shared = serviceBudget(global, time, true)
    const totalRemaining = shared.limit - shared.committed
    const plan: PromoPlan = { routes: [], holds: {}, total: 0 }
    const output = outputTokenLimit[kind] * 2
    function reserveRoute(route: LiveHostedChatProvider, extraInput = 0): boolean {
      const family = providerFamily(route)
      const grant = fundedPromoGrant(global, family)
      const routeCost = previewChatCost(route, input + extraInput, output)
      const held = plan.holds[family]?.held ?? 0
      if (routeCost === null) return false
      const next = held + routeCost
      if (plan.total + routeCost > totalRemaining || !grantCanReserve(grant, time, next))
        return false
      plan.holds[family] = { startedAt: grant.startedAt, held: next }
      plan.total += routeCost
      return true
    }
    plan.routes = promoRoutes.filter((route) => reserveRoute(route))
    const primary = plan.routes[0]
    if (kind === 'chat' && primary && reserveRoute(primary, replyRecoveryInstructions.length))
      plan.recoveryRoute = primary
    return plan
  }

  async function snapshot(owner: string, seasonId: string, day: number): Promise<HostedLiveState> {
    for (let attempt = 0; attempt < 8; attempt++) {
      const read = await store.read(owner, seasonId, day, Math.floor(now() / utcDayMs))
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
    deadline: number,
    openaiProjectId?: string
  ) {
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      const wire = previewChatProviderRequest(
        route,
        key,
        prompt,
        outputTokens,
        schema,
        openaiProjectId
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
    global: HostedLiveState['global'],
    promoPlan: PromoPlan | null
  ) {
    let outcome: Outcome = unknownReply
    let cost: number | null = 0
    let rejectedKey = false
    let cooldown = 0
    let openaiCooldown = 0
    const geminiQuotaUntil = { ...(global.geminiQuotaKey === keyId && global.geminiQuotaUntil) }
    const outputTokens = outputTokenLimit[turn.kind]
    const promoCosts: Partial<Record<LiveSeasonProvider, number | null>> = {}
    const promoBlocked = new Set<LiveSeasonProvider>()

    const grounded =
      turn.kind === 'chat'
        ? (prepareLiveGroupSponsorship(turn, history)?.text ??
          getGroundedLiveDialogueText(turn, history))
        : undefined
    if (grounded)
      return {
        outcome: prepareOutcome(
          turn,
          JSON.stringify({
            reply: grounded,
            effect: { warmth: 0, trust: 0, respect: 0, suspicion: 0 },
          }),
          undefined,
          history
        ),
        cost,
        rejectedKey,
        cooldown,
        geminiQuotaUntil,
        openaiCooldown,
        promoCosts,
        promoBlocked,
      }

    function recordAttempt(parsed: ReturnType<typeof previewChatProviderResult>) {
      cost = cost === null || parsed.costMicroEur === null ? null : cost + parsed.costMicroEur
      outcome =
        parsed.costMicroEur === null
          ? { status: 'fallback', reason: parsed.reason ?? 'provider_result_unknown' }
          : prepareOutcome(turn, parsed.reply, parsed.reason, history)
    }

    if (promoPlan) {
      let canRecover = false
      let dispatched = false
      const attempts = promoPlan.routes.map((route) => ({ route, recovery: false }))
      if (promoPlan.recoveryRoute) attempts.push({ route: promoPlan.recoveryRoute, recovery: true })
      for (const { route, recovery } of attempts) {
        const family = providerFamily(route)
        if (promoBlocked.has(family)) continue
        if ((fundedPromoGrant(global, family)?.expiresAt ?? 0) <= now()) continue
        if (recovery && !canRecover) continue
        dispatched = true
        const attempt = await requestProvider(
          route,
          route === 'openai' ? subscriptionKey! : geminiKey,
          recovery
            ? { ...prompt, instructions: prompt.instructions + replyRecoveryInstructions }
            : prompt,
          schema,
          recovery ? outputTokens * 2 : outputTokens,
          Math.min(
            timeoutMs,
            turn.kind === 'incoming_reply'
              ? 3500
              : recovery
                ? 10_000
                : promoPlan.routes.length === 1
                  ? timeoutMs
                  : 5000
          ),
          global.promoGrant?.projectId
        )
        if (!attempt) {
          promoCosts[family] = cost = null
          outcome = unknownReply
          continue
        }
        const { result, parsed } = attempt
        const knownRejection = [401, 402, 403, 429].includes(result.status)
        const recorded = knownRejection ? { ...parsed, costMicroEur: 0 } : parsed
        recordAttempt(
          parsed.stop === 'filtered'
            ? { ...recorded, reason: 'provider_result_incomplete' }
            : recorded
        )
        const previous = promoCosts[family]
        promoCosts[family] =
          previous === null || recorded.costMicroEur === null
            ? null
            : (previous ?? 0) + recorded.costMicroEur
        if (parsed.invalidateKey || parsed.reason === 'provider_billing_required')
          promoBlocked.add(family)
        if (result.status === 429 && !promoBlocked.has(family)) {
          if (promoPlan.recoveryRoute && providerFamily(promoPlan.recoveryRoute) === family)
            canRecover = false
          cooldown = Math.max(
            cooldown,
            now() + Math.min(3600, Math.max(60, result.retrySeconds)) * 1000
          )
        }
        if (outcome.status === 'ok' || outcome.reason === 'conversation_move_unavailable') {
          cooldown = 0
          break
        }
        if (parsed.stop === 'filtered') {
          reportServiceIssue?.(turn.kind, 'provider_reply_filtered')
          break
        }
        if (
          result.ok &&
          parsed.costMicroEur !== null &&
          outcome.reason === 'provider_result_incomplete'
        ) {
          reportServiceIssue?.(
            turn.kind,
            parsed.stop === 'output_limit'
              ? 'provider_reply_output_limit'
              : parsed.reply
                ? 'provider_reply_invalid_contract'
                : 'provider_reply_missing'
          )
          if (!recovery && route === promoPlan.recoveryRoute) canRecover = true
        }
      }
      return {
        outcome: dispatched
          ? outcome
          : { status: 'fallback' as const, reason: 'promo_credit_limit' },
        cost,
        rejectedKey,
        cooldown,
        geminiQuotaUntil,
        openaiCooldown,
        promoCosts,
        promoBlocked,
      }
    }

    for (const route of routes) {
      const gemini = route === 'gemini'
      const currentTime = now()
      if (gemini && (global.rejectedKey === keyId || global.cooldown > currentTime)) continue
      if (Math.max(backupCooldowns.get(route) ?? 0, geminiQuotaUntil[route] ?? 0) > currentTime)
        continue

      const deadline =
        turn.kind === 'incoming_reply'
          ? Math.min(3500, timeoutMs)
          : hasBackups
            ? Math.min(timeoutMs, gemini ? 8000 : 5000)
            : timeoutMs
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

    return {
      outcome,
      cost,
      rejectedKey,
      cooldown,
      geminiQuotaUntil,
      openaiCooldown,
      promoCosts,
      promoBlocked,
    }
  }

  const currentStatus = (
    state: HostedLiveState,
    seasonId: string,
    day: number,
    vip: boolean,
    activeHousemates?: number
  ) =>
    status(
      state,
      seasonId,
      day,
      keyId,
      now(),
      hasBackups,
      vip,
      promoOnly,
      activeHousemates,
      replyAdsEnabled,
      promoProviders
    )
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
    const activeHousemates = isDialogueTurn(turn)
      ? turn.context.activeIds.length
      : turn.context.activeHousemates
    const digest = fingerprint(turn)
    const vip = (await store.hasVip?.(owner)) === true
    const chatStatus = (state: HostedLiveState) =>
      currentStatus(state, seasonId, day, vip, activeHousemates)
    const render = (state: HostedLiveState, outcome: Outcome, revoked = false) => {
      const current = chatStatus(state)
      if (
        'receipt' in outcome &&
        isDialogueTurn(turn) &&
        matchesLiveSeasonContextKey(turn.context, outcome.receipt.contextKey)
      ) {
        const contextKey = getLiveSeasonContextKey(turn.context)
        if (outcome.receipt.contextKey !== contextKey)
          outcome = { ...outcome, receipt: { ...outcome.receipt, contextKey } }
      }
      return json({ ...outcome, chat: revoked ? suspended(current) : current })
    }
    const reject = (state: HostedLiveState, reason: string, code = 409) => {
      if (
        [
          'global_budget_limit',
          'season_budget_limit',
          'accounting_frozen',
          'provider_auth_error',
          'promo_credit_limit',
          'promo_credit_unavailable',
        ].includes(reason)
      )
        reportServiceIssue?.(turn.kind, reason)
      return json(
        {
          status: 'rejected',
          reason,
          chat: reason === 'live_chat_revoked' ? suspended(chatStatus(state)) : chatStatus(state),
        },
        code
      )
    }

    for (let attempt = 0; attempt < 8; attempt++) {
      const state = await snapshot(owner, seasonId, day)
      const { season, global } = state
      const revoked = (await store.moderate?.(owner)) === 3
      const previous = season?.requests.find(({ id }) => id === turn.requestId)
      if (previous) {
        if (previous.fingerprint !== digest) return reject(state, 'idempotency_conflict')
        return previous.outcome
          ? render(state, previous.outcome, revoked)
          : reject(state, 'chat_in_flight')
      }
      if (revoked) return reject(state, 'live_chat_revoked', 403)
      if (checkOnly) return reject(state, 'request_not_received', 404)
      if (!season) return reject(state, 'season_limit')
      const reason = unavailable(
        state,
        day,
        turn.kind,
        keyId,
        now(),
        hasBackups,
        vip,
        promoOnly,
        activeHousemates,
        promoProviders
      )
      if (reason) return reject(state, reason)
      const costsSocialEnergy =
        turn.kind === 'chat' && vip && freeChatRepliesRemaining(counts(season, day)) === 0
      let history: LiveSeasonMessage[] = []
      if (isDialogueTurn(turn)) {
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
          repeated: isRepeatedLiveChat(season.messages, turn, now()),
        })
        if (safety === 1) return reject(state, 'live_chat_warning', 422)
        if (safety === 2) return reject(state, 'live_chat_final_warning', 422)
        if (safety === 3) return reject(state, 'live_chat_revoked', 403)
        if (safety === 4) return reject(state, 'idempotency_conflict')
      }
      const schema = isDialogueTurn(turn)
        ? LIVE_SEASON_REPLY_SCHEMA
        : LIVE_CONFESSIONAL_REPLY_SCHEMA
      let prompt
      try {
        const limit = LIMIT.maxInputBytes - Buffer.byteLength(JSON.stringify(schema), 'utf8')
        prompt = isDialogueTurn(turn)
          ? buildLiveSeasonChatInput(turn, history, limit)
          : turn.kind === 'confessional'
            ? buildLiveConfessionalInput(turn)
            : buildLiveIncomingReplyInput(turn)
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
      const createdAt = now()
      const shared = serviceBudget(global, createdAt, promoOnly)
      if (state.allowance && state.allowance.utcDay !== shared.day) continue
      const promotion = promoOnly ? planPromoReply(global, createdAt, inputBound, turn.kind) : null
      const reservation = promotion
        ? promotion.total
        : Math.max(LIMIT.reservationMicroEur, chainCost)
      if (promotion && !reservation)
        return reject(
          state,
          shared.limit - shared.committed < LIMIT.reservationMicroEur &&
            global.dailyLimit !== undefined
            ? 'global_budget_limit'
            : 'promo_credit_limit'
        )
      if (!promotion) {
        const funding = fundingIssue(global, createdAt, reservation, false, promoProviders)
        if (funding) return reject(state, funding)
      }
      const reserved = reserveLiveBudget(
        season.budget,
        {
          requestId: turn.requestId,
          purpose: turn.kind === 'initiative' ? 'npc' : 'chat',
          maxCostMicroEur: reservation,
        },
        !vip
      )
      if (reserved.status !== 'reserved')
        return reject(
          state,
          reserved.status === 'denied' && reserved.reason === 'accounting_frozen'
            ? 'accounting_frozen'
            : 'season_budget_limit'
        )
      const admitted: Season = {
        ...season,
        budget: reserved.state,
        requests: [
          ...season.requests,
          {
            id: turn.requestId,
            fingerprint: digest,
            kind: turn.kind,
            day,
            createdAt,
            ...(promotion ? { promoHolds: promotion.holds } : {}),
          },
        ],
        pendingUntil: createdAt + reservationLeaseMs,
        ...(activeHousemates ? { activeHousemates } : {}),
      }
      const account = {
        ...global,
        committed: global.committed + reservation,
        ...(global.dailyBudget && {
          dailyBudget: {
            day: shared.day,
            committed:
              (global.dailyBudget.day === shared.day ? global.dailyBudget.committed : 0) +
              reservation,
          },
        }),
        recentRequests: [
          ...global.recentRequests.filter((timestamp) => timestamp + 60_000 > createdAt),
          createdAt,
        ],
      }
      for (const family of promoProviders) {
        const hold = promotion?.holds[family]
        const field = grantField[family]
        const grant = global[field]
        if (hold && grant) account[field] = { ...grant, committed: grant.committed + hold.held }
      }
      if (!(await store.commit(owner, seasonId, state.revision, account, admitted))) continue

      // Only the request that committed the reservation can contact the providers.
      const result = await generateReply(turn, history, prompt, schema, global, promotion)
      if (result.outcome.status === 'fallback' && result.outcome.reason.startsWith('provider_'))
        reportServiceIssue?.(turn.kind, result.outcome.reason)
      const outcome: Outcome =
        costsSocialEnergy && result.outcome.status === 'ok' && 'receipt' in result.outcome
          ? { status: 'ok', receipt: { ...result.outcome.receipt, socialEnergyCost: 1 } }
          : result.outcome
      for (let settling = 0; settling < 8; settling++) {
        const fresh = await snapshot(owner, seasonId, day)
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
        const costDelta = (result.cost ?? reservation) - reservation
        const committed = fresh.global.committed + costDelta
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
          ...(fresh.global.dailyBudget?.day === Math.floor(record.createdAt / utcDayMs) && {
            dailyBudget: {
              day: fresh.global.dailyBudget.day,
              committed: fresh.global.dailyBudget.committed + costDelta,
            },
          }),
          frozen: fresh.global.frozen || budget.status === 'overrun',
          cooldown: Math.max(fresh.global.cooldown, result.cooldown),
          ...(subscriptionKey && {
            geminiQuotaKey: keyId,
            geminiQuotaUntil,
            openaiCooldown: Math.max(fresh.global.openaiCooldown ?? 0, result.openaiCooldown),
          }),
          ...(result.rejectedKey ? { rejectedKey: keyId } : {}),
        }
        for (const family of promoProviders) {
          const field = grantField[family]
          const grant = fresh.global[field]
          const hold = record.promoHolds?.[family]
          if (!hold || !grant || grant.startedAt !== hold.startedAt) continue
          const charge =
            result.promoCosts[family] === null ? hold.held : (result.promoCosts[family] ?? 0)
          settledGlobal[field] = {
            ...grant,
            committed: grant.committed + charge - hold.held,
            ...(result.promoBlocked.has(family) && { paused: true }),
          }
          if (charge > hold.held) settledGlobal.frozen = true
        }
        const lines =
          isDialogueTurn(turn) && outcome.status === 'ok' && 'receipt' in outcome
            ? replyMessages(turn, outcome.receipt, record.createdAt)
            : []
        const settled: Season = {
          ...current,
          budget: budget.state,
          pendingUntil: 0,
          requests: current.requests.map((item) => (item === record ? { ...item, outcome } : item)),
          messages: [...current.messages, ...lines],
        }
        if (await store.commit(owner, seasonId, fresh.revision, settledGlobal, settled))
          return render(await snapshot(owner, seasonId, day), outcome)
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
      const incomingReply = path === '/live-season/incoming-reply'
      const vipSync = path === '/live-season/vip'
      const startReplyAd = path === '/live-season/reply-ad'
      if (path === '/live-season/admob-reward' && request.method === 'GET') {
        if (!replyAdsEnabled) return json({ status: 'unavailable' }, 503)
        if (!url.searchParams.get('custom_data')?.startsWith('live:'))
          return json({ status: 'ignored' })
        const reward = await verifyReplyAd!(url)
        if (!reward || !replyAdUnits.includes(reward.adUnit))
          return json({ status: 'rejected' }, 403)
        await store.confirmReplyAd!(reward.claim, reward.transactionId, reward.adUnit)
        return json({ status: 'ok' })
      }
      if (
        !access &&
        !session &&
        !chat &&
        !checkReply &&
        !confessional &&
        !incomingReply &&
        !vipSync &&
        !startReplyAd
      )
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
        const activeHousemates = url.searchParams.has('activeHousemates')
          ? Number(url.searchParams.get('activeHousemates'))
          : undefined
        if (
          entries.length !== (activeHousemates === undefined ? 2 : 3) ||
          (activeHousemates !== undefined && !isActiveHousemateCount(activeHousemates)) ||
          !/^\d+$/.test(rawDay) ||
          !isLiveSeasonId(seasonId) ||
          !isLiveSeasonDay(day)
        )
          return json({ status: 'rejected', reason: 'invalid_command' }, 422)
        const [snapshotState, hasVip] = await Promise.all([
          snapshot(tester, seasonId, day),
          store.hasVip?.(tester),
        ])
        const state = currentStatus(snapshotState, seasonId, day, hasVip === true, activeHousemates)
        return json((await store.moderate?.(tester)) === 3 ? suspended(state) : state)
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
      if (startReplyAd) {
        const ad = body as {
          seasonId?: unknown
          day?: unknown
          activeHousemates?: unknown
          adUnit?: unknown
        } | null
        if (
          !replyAdsEnabled ||
          !ad ||
          !isLiveSeasonId(ad.seasonId) ||
          !isLiveSeasonDay(ad.day) ||
          !isActiveHousemateCount(ad.activeHousemates) ||
          typeof ad.adUnit !== 'string' ||
          !replyAdUnits.includes(ad.adUnit)
        )
          return json({ status: 'unavailable' }, 422)
        const [state, vip, moderation] = await Promise.all([
          snapshot(tester, ad.seasonId, ad.day),
          store.hasVip?.(tester),
          store.moderate?.(tester),
        ])
        const chat = currentStatus(state, ad.seasonId, ad.day, vip === true, ad.activeHousemates)
        if (moderation === 3 || !chat.limit.vipReplies?.canEarnAdReward)
          return json({ status: 'unavailable' }, 409)
        const claim = await store.beginReplyAd!(tester, ad.seasonId, ad.day, ad.adUnit)
        return claim ? json({ status: 'ok', claim }) : json({ status: 'unavailable' }, 409)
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
        : incomingReply
          ? parseLiveIncomingReplyRequest(body)
          : parseLiveSeasonChatRequest(body)
      if (!turn) return json({ status: 'rejected', reason: 'invalid_command' }, 422)
      return await send(tester, turn, checkReply)
    } catch (error) {
      const invalid = error instanceof Error && error.message === 'invalid_session'
      if (!invalid) reportServiceIssue?.('request', 'service_unavailable')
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

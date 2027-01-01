import { useSyncExternalStore } from 'react'
import {
  LIVE_SEASON_TEST_POLICY,
  type LiveSeasonChatRequest,
  type LiveSeasonChatResponse,
  type LiveSeasonConfessionalRequest,
  type LiveSeasonConfessionalResponse,
  type LiveSeasonContext,
  type LiveSeasonIncomingReplyRequest,
  type LiveSeasonProvider,
  type LiveSeasonReplyReceipt,
  type LiveSeasonRequestKind,
  type LiveSeasonStatus,
} from './protocol'
import { isLiveSeasonRuntime } from './runtime'
import { usesLiveChatConsent } from './chatConsentRuntime'
import { prepareLiveSeasonChatRequest } from './chatRequest'
import { matchesLiveSeasonRequest } from './receiptScope'
import { fetchLiveSeasonPilot, liveSeasonPilotOrigin } from './pilotTransport'
import { subscribeBackendAuth } from '../../services/backend/supabaseTransport'

const PENDING_KEY = 'the-big-eye:live-season:pending:v1'
type PendingStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
type ProfileConsentScope = { profileId: string | null; allowsSharing: () => boolean }
type LiveFetch = (path: string, init?: RequestInit, beforeSend?: () => void) => Promise<Response>
const AI_REQUEST_PATHS = new Set([
  '/live-season/chat',
  '/live-season/check-reply',
  '/live-season/incoming-reply',
  '/live-season/confessional',
])
const PREFLIGHT_REJECTIONS: Readonly<Record<number, readonly string[]>> = {
  401: ['invalid_session', 'tester_access_required'],
  403: ['invalid_csrf', 'invalid_origin'],
  415: ['invalid_content_type'],
  422: ['invalid_command'],
}

/** These exact local errors are emitted before the service can reserve or dispatch AI work. */
class LiveSeasonPreflightRejection extends Error {}

export interface LiveSeasonClientState {
  seasonId: string | null
  day: number
  session: LiveSeasonStatus | null
  loading: boolean
  busy: boolean
  pending: LiveSeasonChatRequest | null
  error: string | null
  notice: string | null
}

function readPending(
  storage: PendingStorage | undefined,
  key: string
): LiveSeasonChatRequest | null {
  try {
    const stored = storage?.getItem(key)
    if (!stored || stored.length > 100_000) return null
    const value = JSON.parse(stored) as LiveSeasonChatRequest
    return typeof value.requestId === 'string' &&
      ['chat', 'initiative'].includes(value.kind) &&
      typeof value.text === 'string' &&
      typeof value.context?.seasonId === 'string' &&
      typeof value.context?.actor?.id === 'string' &&
      Number.isInteger(value.context?.day)
      ? value
      : null
  } catch {
    return null
  }
}

function browserPendingStorage(): PendingStorage | undefined {
  try {
    return typeof window === 'undefined' ? undefined : window.sessionStorage
  } catch {
    return undefined
  }
}

/** Provider credentials never enter this state or browser persistence. */
export class LiveSeasonClient {
  private state: LiveSeasonClientState
  private readonly listeners = new Set<() => void>()
  private readonly receiptListeners = new Set<
    (receipt: LiveSeasonReplyReceipt, request: LiveSeasonChatRequest) => void
  >()
  private readonly fetchImpl: LiveFetch
  private readonly storage?: PendingStorage
  private readonly enabled: () => boolean
  private readonly requiresConsent: boolean
  private consentScope?: ProfileConsentScope
  private pendingKey: string | null
  private scopeEpoch = 0
  private scopeHousemates?: number
  private refreshSequence = 0
  private mutationSequence = 0
  private accountEpoch = 0
  private accountRequests = new AbortController()
  private refreshInFlight: {
    epoch: number
    mutation: number
    done: Promise<void>
  } | null = null

  constructor(
    options: {
      fetchImpl?: LiveFetch
      storage?: PendingStorage
      enabled?: () => boolean
      requiresConsent?: boolean
    } = {}
  ) {
    this.fetchImpl = options.fetchImpl ?? ((path, init) => globalThis.fetch(path, init))
    this.storage = options.storage
    this.enabled = options.enabled ?? (() => isLiveSeasonRuntime)
    this.requiresConsent = options.requiresConsent ?? false
    this.pendingKey = this.requiresConsent ? null : PENDING_KEY
    this.state = {
      seasonId: null,
      day: 1,
      session: null,
      loading: false,
      busy: false,
      pending: this.pendingKey ? readPending(options.storage, this.pendingKey) : null,
      error: null,
      notice: null,
    }
  }

  getSnapshot = () => this.state

  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  onReceipt = (
    listener: (receipt: LiveSeasonReplyReceipt, request: LiveSeasonChatRequest) => void
  ) => {
    this.receiptListeners.add(listener)
    return () => {
      this.receiptListeners.delete(listener)
    }
  }

  private update(patch: Partial<LiveSeasonClientState>) {
    this.state = { ...this.state, ...patch }
    for (const listener of this.listeners) listener()
  }

  setScope(
    seasonId: string | null,
    day: number,
    activeHousemates?: number,
    consentScope?: ProfileConsentScope
  ): void {
    const nextId = this.enabled() ? seasonId : null
    const profileChanged = this.consentScope?.profileId !== consentScope?.profileId
    this.consentScope = consentScope
    const sharingStopped =
      this.requiresConsent && !nextId && Boolean(this.state.seasonId) && !this.canShare()
    if (profileChanged || sharingStopped) this.cancelAccountRequests()
    if (profileChanged) {
      if (this.pendingKey) this.keepPending(null)
      this.pendingKey = consentScope?.profileId ? `${PENDING_KEY}:${consentScope.profileId}` : null
    }
    if (this.requiresConsent && !this.canShare() && this.pendingKey) this.keepPending(null)
    if (
      !profileChanged &&
      this.state.seasonId === nextId &&
      this.state.day === day &&
      this.scopeHousemates === activeHousemates
    )
      return
    this.scopeHousemates = activeHousemates
    this.scopeEpoch += 1
    if (
      !profileChanged &&
      nextId &&
      this.state.pending &&
      this.state.pending.context.seasonId !== nextId
    )
      this.keepPending(null)
    const restored =
      profileChanged && this.canShare() && this.pendingKey
        ? readPending(this.storage, this.pendingKey)
        : null
    this.update({
      seasonId: nextId,
      day,
      session: null,
      loading: false,
      ...(profileChanged || sharingStopped
        ? {
            busy: false,
            pending: !nextId || restored?.context.seasonId === nextId ? restored : null,
          }
        : {}),
      error: null,
      notice: null,
    })
  }

  private keepPending(request: LiveSeasonChatRequest | null) {
    // Store the exact body, not a reconstruction from a later game snapshot.
    const wire = request ? JSON.stringify(request) : null
    const pending = wire ? (JSON.parse(wire) as LiveSeasonChatRequest) : null
    try {
      if (this.pendingKey) {
        if (wire) this.storage?.setItem(this.pendingKey, wire)
        else this.storage?.removeItem(this.pendingKey)
      }
    } catch {
      // The immutable in-memory copy still supports safe retries in this tab.
    }
    this.update({ pending })
  }

  private cancelAccountRequests() {
    this.accountEpoch += 1
    this.accountRequests.abort()
    this.accountRequests = new AbortController()
  }

  resetAccount() {
    this.cancelAccountRequests()
    const { seasonId, day } = this.state
    const activeHousemates = this.scopeHousemates
    this.keepPending(null)
    this.update({ busy: false })
    this.setScope(null, day, undefined, this.consentScope)
    this.setScope(seasonId, day, activeHousemates, this.consentScope)
    void this.refresh()
  }

  private canShare() {
    return (
      !this.requiresConsent ||
      Boolean(this.consentScope?.profileId && this.consentScope.allowsSharing())
    )
  }

  private requireSharing() {
    if (!this.canShare()) throw new LiveSeasonPreflightRejection('live_chat_consent_required')
  }

  private async request<T>(path: string, body?: unknown): Promise<T> {
    if (!this.enabled() || !this.state.seasonId) throw new Error('live_unavailable')
    const abort = new AbortController()
    const accountSignal = this.accountRequests.signal
    const checkSharing = AI_REQUEST_PATHS.has(path)
      ? () => {
          if (accountSignal.aborted) throw new DOMException('Aborted', 'AbortError')
          this.requireSharing()
        }
      : undefined
    const cancel = () => abort.abort()
    accountSignal.addEventListener('abort', cancel, { once: true })
    const timeout = setTimeout(
      cancel,
      path === '/live-season/chat' || path === '/live-season/confessional' ? 45_000 : 15_000
    )
    try {
      checkSharing?.()
      const response = await this.fetchImpl(
        path,
        {
          method: body === undefined ? 'GET' : 'POST',
          credentials: 'same-origin',
          cache: 'no-store',
          headers:
            body === undefined
              ? undefined
              : {
                  'Content-Type': 'application/json',
                  'X-Live-CSRF': this.state.session?.csrfToken ?? '',
                },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
          signal: abort.signal,
        },
        checkSharing
      )
      const value = (await response.json()) as T
      checkSharing?.()
      if (!value || typeof value !== 'object') throw new Error('invalid_response')
      const rejection = value as { status?: unknown; reason?: unknown; chat?: unknown }
      if (
        rejection.status === 'rejected' &&
        typeof rejection.reason === 'string' &&
        !Object.hasOwn(rejection, 'chat') &&
        PREFLIGHT_REJECTIONS[response.status]?.includes(rejection.reason)
      )
        throw new LiveSeasonPreflightRejection(rejection.reason)
      return value
    } finally {
      clearTimeout(timeout)
      accountSignal.removeEventListener('abort', cancel)
    }
  }

  private validSession(value: LiveSeasonStatus, seasonId: string): boolean {
    return (
      value?.seasonId === seasonId &&
      typeof value.csrfToken === 'string' &&
      value.csrfToken.length > 0 &&
      typeof value.configured === 'boolean' &&
      Array.isArray(value.messages) &&
      Boolean(value.limit)
    )
  }

  async refresh({ afterVipVerification = false } = {}): Promise<void> {
    const { seasonId, day } = this.state
    if (!this.enabled() || !seasonId) return
    // A status request already in flight may have read the previous entitlement.
    if (afterVipVerification) this.mutationSequence += 1
    const epoch = this.scopeEpoch
    const inFlight = this.refreshInFlight
    if (inFlight) {
      // The initial GET also creates the HttpOnly cookie. StrictMode's second
      // effect and a rapid run/day switch must wait for that same cookie owner.
      await inFlight.done
      if (
        epoch === this.scopeEpoch &&
        (epoch !== inFlight.epoch || this.mutationSequence !== inFlight.mutation)
      )
        await this.refresh()
      return
    }
    const sequence = ++this.refreshSequence
    const mutation = this.mutationSequence
    let finish!: () => void
    const flight = {
      epoch,
      mutation,
      done: new Promise<void>((resolve) => {
        finish = resolve
      }),
    }
    this.refreshInFlight = flight
    this.update({ loading: true })
    try {
      const path = `/live-season/session?seasonId=${encodeURIComponent(seasonId)}&day=${day}`
      const roster = this.scopeHousemates
        ? `${path}&activeHousemates=${this.scopeHousemates}`
        : null
      const firstPath = roster && this.state.session?.limit.vipReplies ? roster : path
      let session = await this.request<LiveSeasonStatus>(firstPath).catch((error: unknown) => {
        if (
          firstPath !== path &&
          epoch === this.scopeEpoch &&
          error instanceof LiveSeasonPreflightRejection &&
          error.message === 'invalid_command'
        )
          return this.request<LiveSeasonStatus>(path)
        throw error
      })
      // Older shared gateways reject unknown query fields. Probe only after the server
      // advertises VIP reply allowances, while still using the current roster on new gateways.
      if (firstPath === path && roster && session.limit?.vipReplies && epoch === this.scopeEpoch)
        session = await this.request<LiveSeasonStatus>(roster)
      if (!this.validSession(session, seasonId)) {
        const rejection = session as { reason?: unknown }
        throw new Error(
          rejection.reason === 'invalid_session' ? 'session_mismatch' : 'invalid_response'
        )
      }
      if (
        epoch !== this.scopeEpoch ||
        sequence !== this.refreshSequence ||
        mutation !== this.mutationSequence
      )
        return
      this.update({ session, error: this.state.pending ? this.state.error : null })
    } catch (error) {
      if (
        epoch === this.scopeEpoch &&
        sequence === this.refreshSequence &&
        mutation === this.mutationSequence
      ) {
        const access =
          error instanceof LiveSeasonPreflightRejection &&
          error.message === 'tester_access_required'
        const mismatch = error instanceof Error && error.message === 'session_mismatch'
        this.update(
          access
            ? { session: null, error: 'tester_access_required' }
            : mismatch
              ? { session: null, error: 'session_mismatch' }
              : { error: 'server_unavailable' }
        )
      }
    } finally {
      if (epoch === this.scopeEpoch && sequence === this.refreshSequence)
        this.update({ loading: false })
      if (this.refreshInFlight === flight) this.refreshInFlight = null
      finish()
    }
  }

  private ready(allowPending = false): LiveSeasonStatus {
    if (!this.enabled() || !this.state.seasonId || !this.state.session)
      throw new Error('server_unavailable')
    if (this.state.busy || (this.state.pending && !allowPending)) throw new Error('request_pending')
    return this.state.session
  }

  async configure(
    provider: LiveSeasonProvider,
    apiKey: string,
    remember = false,
    recoveryCode?: string
  ): Promise<void> {
    if (recoveryCode && this.state.seasonId) {
      await this.changeConnection(
        'reconnect',
        { provider, apiKey, seasonId: this.state.seasonId, recoveryCode },
        'configured'
      )
      return
    }
    if ((!this.state.session || this.state.error === 'server_unavailable') && !this.state.busy) {
      const epoch = this.scopeEpoch
      await this.refresh()
      if (epoch !== this.scopeEpoch) throw new Error('stale_context')
      if (this.state.error === 'session_mismatch' && this.state.seasonId) {
        await this.changeConnection(
          'reconnect',
          { provider, apiKey, seasonId: this.state.seasonId },
          'configured'
        )
        return
      }
      if (!this.state.session || this.state.error === 'server_unavailable')
        throw new Error('server_unavailable')
    }
    await this.changeConnection(
      'configure',
      {
        provider,
        apiKey,
        ...(remember && this.state.session?.credentialStorageAvailable ? { remember } : {}),
      },
      'configured'
    )
  }

  async disconnect(): Promise<void> {
    await this.changeConnection('disconnect', {}, 'disconnected')
  }

  private async changeConnection(
    action: 'configure' | 'disconnect' | 'reconnect',
    body: unknown,
    success: 'configured' | 'disconnected'
  ): Promise<void> {
    if (action === 'reconnect') {
      if (this.state.busy) throw new Error('request_pending')
    } else this.ready(action === 'configure' && !this.state.session?.configured)
    this.mutationSequence += 1
    this.update({ busy: true, error: null, notice: null })
    try {
      const result = await this.request<{ status: string; reason?: string }>(
        '/live-season/' + action,
        body
      )
      if (result.status !== success) {
        this.update({ error: result.reason ?? 'configuration_failed' })
        throw new Error(result.reason ?? 'configuration_failed')
      }
      await this.refresh()
      this.update({ notice: success })
    } catch (error) {
      if (!this.state.error)
        this.update({
          error:
            error instanceof LiveSeasonPreflightRejection ? error.message : 'configuration_failed',
        })
      throw error
    } finally {
      this.mutationSequence += 1
      this.update({ busy: false })
    }
  }

  async send(
    context: LiveSeasonContext,
    text: string,
    kind: LiveSeasonRequestKind = 'chat',
    requestId: string = crypto.randomUUID()
  ): Promise<void> {
    this.requireSharing()
    this.ready()
    if (context.seasonId !== this.state.seasonId || context.day !== this.state.day)
      throw new Error('stale_context')
    if (
      kind === 'chat' &&
      (!text.trim() || text.length > LIVE_SEASON_TEST_POLICY.maxTextCharacters)
    )
      throw new Error('invalid_message')
    const compatible = { ...context }
    if (this.state.session?.expansionRulesVersion !== 1) {
      if (compatible.expansionRules && compatible.expansionRules.format !== 'cupid_broken') {
        this.update({ error: 'expansion_rules_unavailable' })
        throw new Error('expansion_rules_unavailable')
      }
      delete compatible.expansionRules
    }
    if (this.state.session?.publishedResultsVersion !== 1) {
      delete compatible.publishedResults
      delete compatible.housemateMood
    } else compatible.publishedResults ??= []
    const request = prepareLiveSeasonChatRequest({
      requestId,
      kind,
      text: text.trim(),
      context: compatible,
    })
    if (!request) {
      this.update({ error: 'invalid_command' })
      throw new Error('invalid_command')
    }
    this.keepPending(request)
    await this.retry(kind === 'chat')
  }

  /** Private narration has an immediate local fallback, so it never enters the Social retry queue. */
  async sendConfessional(request: LiveSeasonConfessionalRequest): Promise<string | null> {
    const { seasonId, day } = request.context
    if (
      !this.canShare() ||
      !this.enabled() ||
      this.state.seasonId !== seasonId ||
      this.state.day !== day
    )
      return null
    const epoch = this.scopeEpoch
    const accountEpoch = this.accountEpoch
    const session = this.state.session
    const power = session?.limit.confessionalPower
    if (
      !session ||
      this.state.loading ||
      (power?.reason ?? session.reason) === 'chat_in_flight' ||
      (session.cooldownUntil !== undefined && session.cooldownUntil <= Date.now()) ||
      (power?.reason === 'global_budget_limit' &&
        (session.budgetResetsAt ?? Infinity) <= Date.now())
    )
      await this.refresh()
    const refreshed = this.state.session
    if (
      epoch !== this.scopeEpoch ||
      this.state.busy ||
      this.state.pending ||
      !refreshed?.configured ||
      !(refreshed.limit.confessionalPower?.available ?? refreshed.available) ||
      refreshed.limit.confessionalPower?.remaining === 0
    )
      return null

    this.mutationSequence += 1
    this.update({ busy: true })
    try {
      const { activeHousemates, ...context } = request.context
      const result = await this.request<LiveSeasonConfessionalResponse>(
        '/live-season/confessional',
        {
          ...request,
          context: refreshed.limit.vipReplies && activeHousemates ? request.context : context,
        }
      )
      if (epoch !== this.scopeEpoch || !this.validSession(result.chat, seasonId)) return null
      this.update({ session: result.chat })
      return result.status === 'ok' && typeof result.confessionalReply === 'string'
        ? result.confessionalReply.trim() || null
        : null
    } catch (error) {
      if (
        epoch === this.scopeEpoch &&
        error instanceof LiveSeasonPreflightRejection &&
        ['invalid_csrf', 'invalid_session', 'tester_access_required'].includes(error.message)
      )
        this.update({ session: null })
      return null
    } finally {
      this.mutationSequence += 1
      if (accountEpoch === this.accountEpoch) this.update({ busy: false })
      if (epoch !== this.scopeEpoch) void this.refresh()
    }
  }

  async beginReplyAd(adUnit: string): Promise<string | null> {
    const { seasonId, day, session } = this.state
    if (!session?.limit.vipReplies?.canEarnAdReward || !this.scopeHousemates) return null
    const epoch = this.scopeEpoch
    try {
      const result = await this.request<{ status: string; claim?: string }>(
        '/live-season/reply-ad',
        {
          seasonId,
          day,
          adUnit,
          activeHousemates: this.scopeHousemates,
        }
      )
      return epoch === this.scopeEpoch && result.status === 'ok' ? (result.claim ?? null) : null
    } catch {
      return null
    }
  }

  async voiceIncomingReply(request: LiveSeasonIncomingReplyRequest): Promise<string | null> {
    const { seasonId, day } = request.context
    const { session } = this.state
    if (
      !liveSeasonPilotOrigin ||
      !this.canShare() ||
      !this.enabled() ||
      this.state.seasonId !== seasonId ||
      this.state.day !== day ||
      this.state.busy ||
      this.state.pending ||
      !session?.managedConnection ||
      (!session.available && session.reason !== 'vip_required')
    )
      return null
    const epoch = this.accountEpoch
    const scope = this.scopeEpoch
    const mutation = this.mutationSequence
    try {
      const result = await this.request<{
        status: string
        incomingReply?: unknown
        chat?: LiveSeasonStatus
      }>('/live-season/incoming-reply', request)
      if (epoch !== this.accountEpoch || this.state.seasonId !== seasonId) return null
      if (
        scope === this.scopeEpoch &&
        mutation === this.mutationSequence &&
        result.chat &&
        this.validSession(result.chat, seasonId)
      )
        this.update({ session: result.chat })
      return result.status === 'ok' && typeof result.incomingReply === 'string'
        ? result.incomingReply.trim() || null
        : null
    } catch {
      // The selected response and its canonical outcome are already in the game.
      return null
    }
  }

  private async requestChat(
    pending: LiveSeasonChatRequest,
    checkOnly: boolean
  ): Promise<LiveSeasonChatResponse> {
    const path = checkOnly ? '/live-season/check-reply' : '/live-season/chat'
    let wire = pending
    // The app and hosted gateway may be updated independently. Keep the saved
    // request and its ID intact while using only fields the gateway advertises.
    if (!this.state.session?.directedConversationMoves) {
      const { context } = pending
      const moves = context.moves && { ...context.moves }
      const incomingTopic = context.actor.incomingTopic && { ...context.actor.incomingTopic }
      if (moves) {
        delete moves.nominationLobbyContacts
        delete moves.confirmAllianceLeave
      }
      if (incomingTopic) delete incomingTopic.scenarioKey
      wire = {
        ...pending,
        context: { ...context, moves, actor: { ...context.actor, incomingTopic } },
      }
    }
    const result = await this.request<LiveSeasonChatResponse>(path, wire)
    if (
      !['ok', 'rejected', 'fallback'].includes(result.status) ||
      !this.validSession(result.chat, pending.context.seasonId)
    )
      throw new Error('invalid_response')
    return result
  }

  async checkReply(): Promise<void> {
    this.requireSharing()
    if (!this.state.session) await this.refresh()
    if (!this.state.session) throw new Error(this.state.error ?? 'server_unavailable')
    await this.retry(false, true)
  }

  async retry(recoverTransport = false, checkOnly = false): Promise<void> {
    this.requireSharing()
    const pending = this.state.pending
    if (!pending || this.state.busy || !this.state.session || !this.enabled()) return
    const epoch = this.scopeEpoch
    const accountEpoch = this.accountEpoch
    let terminal = false
    this.mutationSequence += 1
    this.update({ busy: true, error: null, notice: null })
    try {
      let result: LiveSeasonChatResponse
      try {
        try {
          result = await this.requestChat(pending, checkOnly)
        } catch (error) {
          if (!recoverTransport || error instanceof LiveSeasonPreflightRejection) throw error
          // Keep the composer blocked during one bounded, exact-ID transport recovery.
          await new Promise<void>((resolve) => setTimeout(resolve, 750))
          if (epoch !== this.scopeEpoch) throw error
          result = await this.requestChat(pending, checkOnly)
        }
      } catch (error) {
        if (accountEpoch !== this.accountEpoch) throw new Error('stale_context')
        if (error instanceof LiveSeasonPreflightRejection) {
          const needsSession = [
            'invalid_csrf',
            'invalid_session',
            'tester_access_required',
          ].includes(error.message)
          terminal = !checkOnly || !needsSession
          if (terminal) this.keepPending(null)
          if (epoch === this.scopeEpoch) {
            this.update({
              error: error.message,
              ...(needsSession ? { session: null } : {}),
            })
          }
          throw error
        }
        const reason = checkOnly ? 'server_unavailable' : 'network_unknown'
        if (epoch === this.scopeEpoch) this.update({ error: reason })
        throw new Error(reason)
      }
      if (accountEpoch !== this.accountEpoch) throw new Error('stale_context')
      if (result.status !== 'rejected' || result.reason !== 'chat_in_flight') this.keepPending(null)
      terminal = this.state.pending === null
      const currentScope =
        epoch === this.scopeEpoch &&
        this.state.seasonId === pending.context.seasonId &&
        this.state.day === pending.context.day
      if (result.status !== 'ok') {
        if (epoch === this.scopeEpoch)
          this.update({
            ...(currentScope ? { session: result.chat } : {}),
            error: result.reason ?? 'provider_unavailable',
          })
        throw new Error(result.reason ?? 'provider_unavailable')
      }
      if (result.receipt) {
        if (!matchesLiveSeasonRequest(result.receipt, pending)) {
          if (currentScope) this.update({ error: 'stale_context' })
          throw new Error('stale_context')
        }
        for (const listener of this.receiptListeners) listener(result.receipt, pending)
      }
      // Canonical action receipts exist before subscribers can render AI prose.
      if (currentScope) this.update({ session: result.chat })
      if (checkOnly && epoch === this.scopeEpoch) this.update({ notice: 'reply_recovered' })
    } finally {
      this.mutationSequence += 1
      if (accountEpoch === this.accountEpoch) this.update({ busy: false })
      // A GET made while the previous day was still calling the provider can
      // report chat_in_flight. Fetch the current day after that work settles;
      // never re-send its dialogue or apply it to the new gameplay context.
      if (terminal && epoch !== this.scopeEpoch) await this.refresh()
      else if (terminal && this.state.error === 'provider_result_unknown') void this.refresh()
    }
  }
}

export const liveSeasonClient = new LiveSeasonClient({
  storage: browserPendingStorage(),
  requiresConsent: usesLiveChatConsent(),
  ...(liveSeasonPilotOrigin ? { fetchImpl: fetchLiveSeasonPilot } : {}),
})

if (liveSeasonPilotOrigin) {
  let accountId: string | null | undefined
  const stop = subscribeBackendAuth('player_account', (id) => {
    if (accountId === id) return
    const initialAccount = accountId === undefined && id !== null
    accountId = id
    if (!initialAccount) liveSeasonClient.resetAccount()
  })
  if (import.meta.hot) import.meta.hot.dispose(stop)
}

export function useLiveSeasonClient() {
  return useSyncExternalStore(
    liveSeasonClient.subscribe,
    liveSeasonClient.getSnapshot,
    liveSeasonClient.getSnapshot
  )
}

export function liveSeasonFallbackReason(
  client: LiveSeasonClientState,
  seasonId: string,
  day: number
): string | null {
  if (client.seasonId !== seasonId || client.day !== day || client.busy) return null

  if (
    client.error &&
    [
      'server_unavailable',
      'network_unknown',
      'invalid_command',
      'context_limit',
      'invalid_session',
      'tester_access_required',
      'session_mismatch',
      'saved_key_mismatch',
      'invalid_recovery_code',
      'invalid_csrf',
      'provider_unavailable',
      'provider_quota_exhausted',
      'provider_rate_limited',
      'provider_billing_required',
      'provider_auth_error',
      'global_budget_limit',
      'season_budget_limit',
      'invalid_api_key',
    ].includes(client.error)
  )
    return client.error

  if (client.session?.available === false && client.session.reason !== 'chat_in_flight')
    return client.session.reason ?? 'server_unavailable'

  return client.pending && !client.loading ? 'request_pending' : null
}

export function liveSeasonPlayerNotice(
  reason: string,
  bg: boolean,
  budgetResetsAt?: number
): string {
  if (reason === 'live_chat_warning')
    return bg
      ? 'Пази добрия тон. Обиди, неуместни съобщения и спам не са позволени. Промени съобщението си.'
      : 'Keep it respectful. Swearing, offensive messages and spam are against the house rules. Edit your message to continue.'
  if (reason === 'live_chat_final_warning')
    return bg
      ? 'Последно предупреждение. При следващо нарушение ще загубиш достъп до чата на живо.'
      : 'Final warning. The next breach of the house rules will remove your access to Live Chat.'
  if (reason === 'live_chat_revoked')
    return bg
      ? 'Достъпът ти до чата на живо е спрян. Ако смяташ, че има грешка, изпрати снимка на чата на support@kolequant.xyz.'
      : 'Your Live Chat access has been suspended. If you think this was a mistake, send a screenshot of the chat to support@kolequant.xyz.'
  if (reason === 'vip_required')
    return bg
      ? 'Използва петте си безплатни разговора за този ден в играта. За още е нужен VIP.'
      : 'You used your five free Live Chat interactions for this game day. VIP unlocks more.'
  if (reason === 'daily_limit')
    return bg ? 'Силата се възстановява на следващия ден.' : 'Power returns on the next game day.'
  if (reason === 'confessional_daily_limit')
    return bg
      ? 'Използва отговорите на живо в Изповедалнята за този игрови ден.'
      : 'You used today’s live Confessional replies. More arrive on the next game day.'
  if (reason === 'vip_game_day_limit')
    return bg
      ? 'Използва отговорите си на живо за този игрови ден. Ще получиш още на следващия ден.'
      : 'You used your Live replies for this game day. More arrive on the next game day.'
  if (reason === 'vip_utc_day_limit')
    return bg
      ? 'Достигна лимита от 90 отговора. Той се възстановява в полунощ UTC.'
      : 'You reached your 90-reply daily limit. It resets at midnight UTC.'
  if (reason === 'promo_credit_limit')
    return bg
      ? 'Няма налични общи AI кредити за чат на живо. Провери отново, когато са възстановени.'
      : 'Live Chat is out of shared AI credits. Check again after credits are restored.'
  if (reason === 'provider_billing_required')
    return bg
      ? 'Доставчикът не прие наличните кредити за чат на живо. Провери отново по-късно.'
      : 'Live Chat’s provider could not use the available credits. Check again later.'
  if (['promo_credit_unavailable', 'provider_unconfigured', 'provider_auth_error'].includes(reason))
    return bg
      ? 'Връзката с доставчик на чат на живо трябва да се възстанови. Провери отново по-късно.'
      : 'Live Chat’s provider connection needs attention. Check again later.'
  if (reason === 'provider_quota_exhausted')
    return bg
      ? 'Квотата на доставчика за чат на живо е изчерпана. Провери отново по-късно.'
      : 'Live Chat’s provider reached its usage limit. Check again later.'
  if (reason === 'accounting_frozen')
    return bg
      ? 'Чатът на живо изчаква проверка на използваните кредити. Провери отново по-късно.'
      : 'Live Chat needs a credit usage review before it can reply. Check again later.'
  if (reason === 'season_limit')
    return bg ? 'Общата сила за сезона е изчерпана.' : 'Total Power is depleted for this season.'
  if (reason === 'global_budget_limit')
    return budgetResetsAt
      ? bg
        ? 'Чатът на живо достигна общия си дневен лимит. Той се възстановява в полунощ UTC.'
        : 'Live Chat has reached its shared capacity for today. It resets at midnight UTC.'
      : bg
        ? 'Чатът на живо достигна общия си лимит. Можеш да провериш отново по-късно.'
        : 'Live Chat has reached its shared capacity. You can check again later.'
  if (reason === 'season_budget_limit')
    return bg
      ? 'Достигнат е лимитът за чат на живо за този сезон.'
      : 'This season has reached its Live Chat capacity.'
  if (
    [
      'budget_limit',
      'invalid_api_key',
      'server_unavailable',
      'invalid_csrf',
      'invalid_session',
      'session_mismatch',
      'tester_access_required',
    ].includes(reason)
  )
    return bg
      ? 'Свободният чат в момента е недостъпен.'
      : 'Free-text chat is currently unavailable.'
  return liveSeasonReason(reason, bg)
}

export function canRecheckLiveSeason(reason: string | null) {
  return (
    reason !== null &&
    [
      'server_unavailable',
      'service_unavailable',
      'provider_unavailable',
      'provider_auth_error',
      'provider_billing_required',
      'provider_quota_exhausted',
      'provider_rate_limited',
      'rate_limited',
      'accounting_frozen',
      'global_budget_limit',
      'promo_credit_limit',
      'promo_credit_unavailable',
      'live_chat_revoked',
    ].includes(reason)
  )
}

/** Stable reason codes stay in the transport; the surface owns the selected language. */
export function liveSeasonReason(reason: string | undefined | null, bg: boolean): string {
  const messages: Record<string, [string, string]> = {
    server_unavailable: [
      'Няма връзка с локалния AI сървър. Сезонът продължава със симулацията.',
      'The local AI server is unavailable. The season continues with simulation.',
    ],
    provider_unconfigured: [
      'Свържи Gemini или OpenAI от настройките по-долу.',
      'Connect Gemini or OpenAI in the settings below.',
    ],
    invalid_api_key: [
      'Ключът не е приет. Провери доставчика и неговия API ключ.',
      'The key was not accepted. Check the provider and its API key.',
    ],
    session_mismatch: [
      'Браузърът изгуби връзката с този сезон. Въведи ключа, запазен за него, и натисни Свържи AI.',
      'This browser lost its connection to the saved season. Enter the key you saved for it and choose Connect AI.',
    ],
    saved_key_mismatch: [
      'Ключът не съвпада със запазения ключ за този сезон.',
      'The original key could not restore this season. Use a one-time recovery code from the local preview server.',
    ],
    invalid_recovery_code: [
      'Кодът за възстановяване е невалиден или е изтекъл.',
      'The recovery code is invalid, expired, or already used.',
    ],
    invalid_session: [
      'Локалната сесия трябва да се обнови. Провери AI връзката и изпрати съобщението отново.',
      'The local session needs refreshing. Check the AI connection, then send your message again.',
    ],
    invalid_csrf: [
      'Локалната връзка е остаряла. Обнови връзката, после изпрати съобщението отново.',
      'The local connection is out of date. Refresh it, then send your message again.',
    ],
    invalid_command: [
      'AI разговорът не можа да се отвори с текущите данни за играта.',
      'The AI conversation could not use the current game data.',
    ],
    context_limit: [
      'Текущият контекст е твърде голям за AI отговор.',
      'The current conversation context is too large for an AI reply.',
    ],
    provider_auth_error: [
      'AI доставчикът отхвърли ключа. Провери го в настройките.',
      'The AI provider rejected this key. Check it in settings.',
    ],
    credential_storage_unavailable: [
      'Windows не можа да запази ключа. Опитай отново или изключи запазването.',
      'Windows could not save the key. Try again or clear Remember this key.',
    ],
    configuration_failed: [
      'Ключът не е потвърден. Провери връзката с локалния сървър.',
      'The key could not be confirmed. Check the local server connection.',
    ],
    daily_limit: [
      'AI отговорите за този игрови ден са използвани. Следващият ден има нов лимит.',
      'The AI replies for this game day are used. The next game day has a fresh allowance.',
    ],
    season_limit: [
      'AI лимитът за сезона е достигнат. Можеш да продължиш до финала със симулацията.',
      'The season AI allowance is used. You can continue to the finale with simulation.',
    ],
    budget_limit: [
      'Предпазният AI бюджет е достигнат. Сезонът продължава със симулацията.',
      'The AI spending cap is reached. The season continues with simulation.',
    ],
    season_budget_limit: [
      'Предпазният AI бюджет за сезона е достигнат. Можеш да продължиш до финала със симулацията.',
      'The season AI spending cap is reached. You can continue to the finale with simulation.',
    ],
    global_budget_limit: [
      'Общият предпазен бюджет за локалните тестове е достигнат. Сезонът продължава със симулацията.',
      'The shared local playtest spending cap is reached. The season continues with simulation.',
    ],
    accounting_frozen: [
      'AI разходът изисква проверка. Сезонът остава достъпен със симулацията.',
      'The AI cost needs verification. The season remains playable with simulation.',
    ],
    preview_budget_limit: [
      'Предпазният AI бюджет е достигнат. Сезонът продължава със симулацията.',
      'The AI spending cap is reached. The season continues with simulation.',
    ],
    provider_quota_exhausted: [
      'Квотата на AI доставчика е достигната. Продължи да играеш и опитай отново по-късно.',
      'The AI provider quota is reached. Keep playing and try again later.',
    ],
    provider_rate_limited: [
      'AI доставчикът временно ограничава заявките. Опитай отново след малко.',
      'The AI provider is limiting requests. Try again shortly.',
    ],
    rate_limited: [
      'Достигнат е минутният лимит за AI. Опитай отново след малко.',
      'The AI requests per minute limit is reached. Try again shortly.',
    ],
    provider_billing_required: [
      'Този AI проект изисква API кредит. Сезонът остава достъпен със симулацията.',
      'This AI project requires API credit. The season remains playable with simulation.',
    ],
    network_unknown: [
      'Връзката прекъсна. Провери същата заявка, преди да изпратиш нова.',
      'The connection was interrupted. Check whether your message got a reply, or continue with Social actions.',
    ],
    request_not_received: [
      'Сървърът не е получил съобщението. Можеш да го изпратиш отново.',
      'The server did not receive the message. You can send it again.',
    ],
    reply_recovered: [
      'Отговорът е възстановен. Виж историята на разговора.',
      'Reply recovered. See the conversation history.',
    ],
    request_pending: [
      'Предишната AI заявка още не е потвърдена.',
      'The previous AI request has not been confirmed yet.',
    ],
    chat_in_flight: [
      'Предишният AI разговор още се обработва. Провери връзката след малко.',
      'The previous AI conversation is still processing. Refresh the connection shortly.',
    ],
    closed_window: [
      'Разговорите са затворени за тази фаза. Историята остава достъпна.',
      'Conversations are closed in this phase. Your history is still available.',
    ],
    expansion_rules_unavailable: [
      'Връзката за LIVE чат още не поддържа правилата на този режим.',
      'The LIVE connection does not yet support the rules of this game mode.',
    ],
    stale_context: [
      'Играта вече е напреднала. Отвори разговора в текущата фаза.',
      'The game has moved on. Open the conversation in the current phase.',
    ],
    invalid_target: [
      'Този съквартирант вече не е достъпен за разговор.',
      'This housemate is no longer available for a conversation.',
    ],
    provider_result_incomplete: [
      'AI отговорът е непълен. Действието не е изпълнено. Можеш да опиташ отново.',
      'The AI reply was incomplete. No action was taken. You can try your message again.',
    ],
    conversation_move_unavailable: [
      'Това действие не е налично тук. Опитай с други думи или избери социално действие.',
      'That move isn’t available here. Try rephrasing or choose a Social action.',
    ],
    provider_result_unknown: [
      'Съобщението не получи потвърден отговор. Можеш да опиташ отново.',
      'That message didn’t get a confirmed reply. You can try again.',
    ],
  }
  return (
    messages[reason ?? '']?.[bg ? 0 : 1] ??
    (bg
      ? 'AI разговорът временно не е достъпен. Можеш да продължиш да играеш.'
      : 'AI conversation is temporarily unavailable. You can keep playing.')
  )
}

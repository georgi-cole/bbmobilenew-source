import { randomBytes } from 'node:crypto'
import { createLiveNominationFixture } from './nominationAuthority'
import {
  createLiveNominationSeason,
  LiveSeasonService,
  type LiveSeasonStore,
} from './seasonService'

export const LIVE_PREVIEW_COOKIE = 'big-eye-live-preview'
const MAX_BODY_BYTES = 16_384
const SCENARIOS = ['ai-loh', 'human-loh', 'human-out'] as const
type PreviewScenario = (typeof SCENARIOS)[number]
const OPERATIONS = [
  'act',
  'closeWindow',
  'advance',
  'nominate',
  'beginSafety',
  'competition',
  'safetyDecision',
  'beginVoting',
  'vote',
  'confirmEviction',
  'beginDayCycle',
] as const
type PreviewOperation = (typeof OPERATIONS)[number]

interface PreviewSession {
  ownerAccountId: string
  seasonId: string
  csrfToken: string
  scenario: PreviewScenario
  cast: Array<{ id: string; name: string; portraitUrl?: string }>
  lastReceipt?: unknown
}

/** Server-only injection context; never a player response or a production login. */
export interface LivePreviewChatContext {
  seasonId: string
  ownerAccountId: string
  service: LiveSeasonService
  store: LiveSeasonStore
  isCurrentSeason?: () => boolean
}

export interface LivePreviewChatAdapter {
  /** Enable provider admission only when the explicit local adapter is configured. */
  enabled: boolean
  status?: (context: LivePreviewChatContext) => Record<string, unknown>
  configure?: (input: unknown, context: LivePreviewChatContext) => Response | Promise<Response>
  send: (input: unknown, context: LivePreviewChatContext) => Promise<Response>
}

const PORTRAITS: Record<string, string> = {
  lia: 'Lia',
  rae: 'Rae',
  finn: 'Finn',
  mimi: 'mimi',
  aria: 'Aria',
  ali: 'Ali',
  nova: 'Nova',
}

function response(value: unknown, status = 200, cookie?: string): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...(cookie ? { 'Set-Cookie': cookie } : {}),
    },
  })
}

function rejected(reason: string, status: number): Response {
  return response({ status: 'rejected', reason }, status)
}

function exact(value: unknown, keys: string[]): value is Record<string, unknown> {
  return (
    !!value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.keys(value).length === keys.length &&
    keys.every((key) => Object.hasOwn(value, key))
  )
}

async function jsonBody(
  request: Request
): Promise<{ ok: true; value: unknown } | { ok: false; response: Response }> {
  if (
    request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json'
  )
    return { ok: false, response: rejected('json_required', 415) }
  const declared = request.headers.get('content-length')
  if (declared !== null && (!/^\d+$/.test(declared) || !Number.isSafeInteger(Number(declared))))
    return { ok: false, response: rejected('invalid_command', 400) }
  if (declared !== null && Number(declared) > MAX_BODY_BYTES)
    return { ok: false, response: rejected('body_too_large', 413) }
  if (!request.body) return { ok: false, response: rejected('invalid_command', 400) }
  const reader = request.body.getReader()
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let bytes = 0
  let text = ''
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      bytes += value.byteLength
      if (bytes > MAX_BODY_BYTES) {
        await reader.cancel()
        return { ok: false, response: rejected('body_too_large', 413) }
      }
      text += decoder.decode(value, { stream: true })
    }
    text += decoder.decode()
    return { ok: true, value: JSON.parse(text) as unknown }
  } catch {
    return { ok: false, response: rejected('invalid_command', 400) }
  } finally {
    reader.releaseLock()
  }
}

/**
 * Local synthetic playtest sessions only. This is not a production Auth adapter.
 * The launcher binds loopback and imports no provider or production credentials.
 */
export function createLivePreviewSession(options: {
  store: LiveSeasonStore
  origin: string
  chat?: LivePreviewChatAdapter
}): (request: Request) => Promise<Response> {
  const configured = new URL(options.origin)
  if (
    configured.protocol !== 'http:' ||
    !['127.0.0.1', 'localhost'].includes(configured.hostname) ||
    configured.username ||
    configured.password ||
    configured.pathname !== '/' ||
    configured.search ||
    configured.hash
  )
    throw new Error('LIVE preview requires a loopback HTTP origin')
  const sessions = new Map<string, PreviewSession>()
  const service = new LiveSeasonService(options.store)

  function provision(scenario: PreviewScenario, previous?: PreviewSession): PreviewSession {
    const ownerAccountId =
      previous?.ownerAccountId ?? `preview-owner-${randomBytes(16).toString('hex')}`
    const seasonId = `preview-season-${randomBytes(16).toString('hex')}`
    const fixture = createLiveNominationFixture({
      ownerAccountId,
      seasonId,
      humanLoh: scenario === 'human-loh',
      seed: 17,
    })
    if (scenario === 'human-out') {
      // Select the human before provisioning, as in the actual legal first-exit fixture.
      const humanId = fixture.gameplay.lohNominationPlan!.initialNomineeIds[0]
      fixture.authority.humanActorId = humanId
      for (const player of fixture.gameplay.players) {
        player.isUser = player.id === humanId
        fixture.authority.actors[player.id].isHuman = player.isUser
        if (player.id === 'human' && !player.isUser) player.name = 'Alex'
      }
    }
    fixture.authority.controllerMode =
      options.chat?.enabled === true ? 'LIVE_AI' : 'SIMULATED_ONLINE'
    const snapshot = createLiveNominationSeason(
      fixture.authority,
      fixture.gameplay,
      fixture.gameplay.players.filter((player) => !player.isUser).map((player) => player.id)
    )
    if (!options.store.create(snapshot)) throw new Error('Preview season could not be created')
    return {
      ownerAccountId,
      seasonId,
      scenario,
      csrfToken: previous?.csrfToken ?? randomBytes(32).toString('hex'),
      cast: fixture.gameplay.players.map((player) => ({
        id: player.id,
        name: player.name,
        ...(PORTRAITS[player.id]
          ? { portraitUrl: `/assets/skins/${PORTRAITS[player.id]}_avatar.webp` }
          : {}),
      })),
    }
  }

  function access(session: PreviewSession) {
    return { authenticatedAccountId: session.ownerAccountId, enabledForAccount: true }
  }

  function chatContext(session: PreviewSession): LivePreviewChatContext {
    return {
      seasonId: session.seasonId,
      ownerAccountId: session.ownerAccountId,
      service,
      store: options.store,
      isCurrentSeason: () => [...sessions.values()].some((value) => value === session),
    }
  }

  function envelope(session: PreviewSession) {
    const result = service.read(session.seasonId, access(session))
    if (result.status !== 'ok') throw new Error('Preview season is unavailable')
    return {
      view: result.view,
      cast: session.cast,
      csrfToken: session.csrfToken,
      scenario: session.scenario,
      chat: options.chat?.status?.(chatContext(session)) ?? {
        available: options.chat?.enabled === true,
        ...(options.chat?.enabled === true ? {} : { reason: 'provider_unconfigured' }),
      },
      ...(session.lastReceipt === undefined ? {} : { lastReceipt: session.lastReceipt }),
    }
  }

  return async (request) => {
    try {
      const url = new URL(request.url)
      if (
        url.protocol !== 'http:' ||
        !['127.0.0.1', 'localhost'].includes(url.hostname) ||
        url.port !== configured.port ||
        url.username ||
        url.password ||
        (request.headers.has('host') && request.headers.get('host') !== url.host) ||
        request.headers.get('sec-fetch-site') === 'cross-site'
      )
        return rejected('invalid_origin', 403)
      const origin = request.headers.get('origin')
      if (origin !== null && origin !== url.origin) return rejected('invalid_origin', 403)
      if (
        ![
          '/preview/session',
          '/preview/new',
          '/preview/command',
          '/preview/chat',
          '/preview/chat/configure',
        ].includes(url.pathname) ||
        url.search
      )
        return rejected('not_found', 404)
      const method = url.pathname === '/preview/session' ? 'GET' : 'POST'
      if (request.method !== method) return rejected('method_not_allowed', 405)
      if (method === 'POST' && origin !== url.origin) return rejected('invalid_origin', 403)

      const cookies =
        request.headers
          .get('cookie')
          ?.split(';')
          .map((part) => part.trim()) ?? []
      const cookieEntry = cookies.find((part) => part.startsWith(`${LIVE_PREVIEW_COOKIE}=`))
      let sessionId = cookieEntry?.slice(LIVE_PREVIEW_COOKIE.length + 1) ?? ''
      let session = /^[a-f0-9]{64}$/.test(sessionId) ? sessions.get(sessionId) : undefined
      if (method === 'GET') {
        let cookie: string | undefined
        if (!session) {
          if (sessions.size >= 100) return rejected('preview_unavailable', 503)
          sessionId = randomBytes(32).toString('hex')
          session = provision('ai-loh')
          sessions.set(sessionId, session)
          cookie = `${LIVE_PREVIEW_COOKIE}=${sessionId}; Path=/; HttpOnly; SameSite=Strict; Max-Age=86400`
        }
        return response(envelope(session), 200, cookie)
      }
      if (!session) return rejected('invalid_session', 401)
      if (request.headers.get('x-live-preview-token') !== session.csrfToken)
        return rejected('forbidden', 403)
      const body = await jsonBody(request)
      if (!body.ok) return body.response
      if (url.pathname === '/preview/chat/configure') {
        if (options.chat?.enabled !== true || !options.chat.configure)
          return rejected('provider_unconfigured', 503)
        return await options.chat.configure(body.value, chatContext(session))
      }
      if (url.pathname === '/preview/new') {
        if (
          !exact(body.value, ['scenario']) ||
          !SCENARIOS.includes(body.value.scenario as PreviewScenario)
        )
          return rejected('invalid_command', 422)
        session = provision(body.value.scenario as PreviewScenario, session)
        sessions.set(sessionId, session)
        return response(envelope(session))
      }
      if (url.pathname === '/preview/chat') {
        if (
          !body.value ||
          typeof body.value !== 'object' ||
          Array.isArray(body.value) ||
          !Object.hasOwn(body.value, 'seasonId')
        )
          return rejected('invalid_command', 422)
        if ((body.value as { seasonId: unknown }).seasonId !== session.seasonId)
          return rejected('stale_season', 409)
        if (options.chat?.enabled !== true) return rejected('provider_unconfigured', 503)
        return await options.chat.send(body.value, chatContext(session))
      }
      if (
        !exact(body.value, ['seasonId', 'operation', 'command']) ||
        !OPERATIONS.includes(body.value.operation as PreviewOperation)
      )
        return rejected('invalid_command', 422)
      if (body.value.seasonId !== session.seasonId) return rejected('stale_season', 409)
      const operation = body.value.operation as PreviewOperation
      const result = service[operation](session.seasonId, access(session), body.value.command)
      if (result.status === 'rejected') {
        const status = [
          'closed_window',
          'pending_work',
          'local_controller',
          'stale_revision',
          'idempotency_conflict',
        ].includes(result.reason)
          ? 409
          : ['unsupported_snapshot', 'invalid_window'].includes(result.reason)
            ? 503
            : 422
        return response(result, status)
      }
      session.lastReceipt = result.receipt
      return response(result)
    } catch {
      return rejected('preview_unavailable', 503)
    }
  }
}

export { SqliteLiveStore } from './sqliteStore'
export { createLivePreviewChat } from './previewChat'

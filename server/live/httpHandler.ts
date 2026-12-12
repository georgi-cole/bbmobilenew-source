import type { LiveAuthResult } from './auth'
import {
  LiveSeasonService,
  type LiveCommandResponse,
  type LiveServiceRejection,
} from './seasonService'

const MAX_BODY_BYTES = 16_384
const route =
  /^\/live\/seasons\/([a-zA-Z0-9][a-zA-Z0-9_-]{0,95})(?:\/(actions|close|advance|nominees|safety\/start|competition|safety\/decision|voting\/start|vote|eviction\/confirm|day-cycle\/start))?$/

function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  })
}

function rejectionStatus(reason: LiveServiceRejection): number {
  if (reason === 'unauthenticated') return 401
  if (reason === 'feature_disabled') return 403
  if (reason === 'not_found' || reason === 'not_owner') return 404
  if (reason === 'unsupported_snapshot' || reason === 'invalid_window') return 503
  if (
    [
      'stale_revision',
      'idempotency_conflict',
      'closed_window',
      'pending_work',
      'local_controller',
    ].includes(reason)
  )
    return 409
  return 422
}

async function readJsonBody(
  request: Request
): Promise<{ ok: true; value: unknown } | { ok: false; status: number; reason: string }> {
  if (
    request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json'
  ) {
    return { ok: false, status: 415, reason: 'json_required' }
  }
  const contentLength = request.headers.get('content-length')
  if (
    contentLength !== null &&
    (!/^\d+$/.test(contentLength) || !Number.isSafeInteger(Number(contentLength)))
  ) {
    return { ok: false, status: 400, reason: 'invalid_body' }
  }
  if (contentLength !== null && Number(contentLength) > MAX_BODY_BYTES) {
    return { ok: false, status: 413, reason: 'body_too_large' }
  }
  if (!request.body) return { ok: false, status: 400, reason: 'invalid_body' }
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
        return { ok: false, status: 413, reason: 'body_too_large' }
      }
      text += decoder.decode(value, { stream: true })
    }
    text += decoder.decode()
    return { ok: true, value: JSON.parse(text) as unknown }
  } catch {
    return { ok: false, status: 400, reason: 'invalid_body' }
  } finally {
    reader.releaseLock()
  }
}

/**
 * Web-standard, disabled-by-default request adapter. No listener or deployment is
 * created here. authenticate must perform server-side verification, not JWT decode.
 * Ownership comes exclusively from its result. There is intentionally no route
 * for creating paid seasons, uploading state, changing accounting or switching AI.
 */
export function createLiveHttpHandler(options: {
  service: LiveSeasonService
  authenticate: (authorization: unknown) => Promise<LiveAuthResult>
  enabled?: boolean
}): (request: Request) => Promise<Response> {
  return async (request) => {
    if (options.enabled !== true) return jsonResponse({ error: 'live_unavailable' }, 503)
    const match = route.exec(new URL(request.url).pathname)
    if (!match) return jsonResponse({ error: 'not_found' }, 404)
    const [, seasonId, operation] = match
    const expectedMethod = operation ? 'POST' : 'GET'
    if (request.method !== expectedMethod) return jsonResponse({ error: 'method_not_allowed' }, 405)
    try {
      // Verification is deliberately outside the database transaction.
      const auth = await options.authenticate(request.headers.get('authorization'))
      if (auth.status === 'rejected') {
        return jsonResponse(
          { error: auth.reason },
          auth.reason === 'unauthenticated' ? 401 : auth.reason === 'forbidden' ? 403 : 503
        )
      }
      if (!operation) {
        const result = options.service.read(seasonId, auth.access)
        return jsonResponse(
          result,
          result.status === 'rejected' ? rejectionStatus(result.reason) : 200
        )
      }
      const body = await readJsonBody(request)
      if (!body.ok) return jsonResponse({ error: body.reason }, body.status)
      let result: LiveCommandResponse<unknown>
      switch (operation) {
        case 'actions':
          result = options.service.act(seasonId, auth.access, body.value)
          break
        case 'close':
          result = options.service.closeWindow(seasonId, auth.access, body.value)
          break
        case 'advance':
          result = options.service.advance(seasonId, auth.access, body.value)
          break
        case 'nominees':
          result = options.service.nominate(seasonId, auth.access, body.value)
          break
        case 'safety/start':
          result = options.service.beginSafety(seasonId, auth.access, body.value)
          break
        case 'competition':
          result = options.service.competition(seasonId, auth.access, body.value)
          break
        case 'safety/decision':
          result = options.service.safetyDecision(seasonId, auth.access, body.value)
          break
        case 'voting/start':
          result = options.service.beginVoting(seasonId, auth.access, body.value)
          break
        case 'vote':
          result = options.service.vote(seasonId, auth.access, body.value)
          break
        case 'eviction/confirm':
          result = options.service.confirmEviction(seasonId, auth.access, body.value)
          break
        case 'day-cycle/start':
          result = options.service.beginDayCycle(seasonId, auth.access, body.value)
          break
        default:
          return jsonResponse({ error: 'not_found' }, 404)
      }
      return jsonResponse(
        result,
        result.status === 'rejected' ? rejectionStatus(result.reason) : 200
      )
    } catch {
      // Fixed error text prevents database/provider details and credentials escaping.
      return jsonResponse({ error: 'live_unavailable' }, 503)
    }
  }
}

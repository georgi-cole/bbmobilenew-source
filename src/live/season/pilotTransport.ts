import { Capacitor } from '@capacitor/core'
import { LIVE_SEASON_WEB_ORIGIN, LIVE_SEASON_WEB_PATH } from './hostedOrigins'
import { getBackendConfig, isPlayerSignInConfigured } from '../../services/backend/config'
import { withBackendAuthLock } from '../../services/backend/supabaseTransport'
import { isPracticeDayRuntime } from '../../onboarding/practiceDayRuntime'
import type { LiveVipPurchaseProof } from '../../vip/vipPurchaseService'

const origin = import.meta.env.VITE_LIVE_SEASON_PILOT_ORIGIN
const platform = Capacitor.getPlatform()
const isNativeApp = (platform === 'ios' || platform === 'android') && Capacitor.isNativePlatform()
const isPublishedWebApp =
  typeof location !== 'undefined' &&
  location.origin === LIVE_SEASON_WEB_ORIGIN &&
  location.pathname.startsWith(LIVE_SEASON_WEB_PATH)
export const liveSeasonPilotOrigin =
  !isPracticeDayRuntime &&
  typeof origin === 'string' &&
  /^https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:\/functions\/v1)?$/i.test(origin) &&
  (isNativeApp || isPublishedWebApp) &&
  isPlayerSignInConfigured()
    ? origin
    : null

export async function fetchLiveSeasonPilot(
  path: string,
  init?: RequestInit,
  beforeSend?: () => void
): Promise<Response> {
  if (!liveSeasonPilotOrigin || !path.startsWith('/live-season/'))
    throw new Error('server_unavailable')
  const token = await withBackendAuthLock('player_account', async (client) => {
    const { data, error } = await client.auth.getSession()
    // A deleted or expired refresh session requires interactive sign-in, not
    // a generic connection failure. Never substitute anonymous credentials.
    if (error) {
      if (
        [
          'refresh_token_not_found',
          'refresh_token_already_used',
          'session_not_found',
          'session_expired',
        ].includes(error.code ?? '') ||
        error.status === 401 ||
        error.status === 403
      )
        return undefined
      throw error
    }
    return data.session?.access_token
  })
  if (init?.signal?.aborted) throw new DOMException('Aborted', 'AbortError')
  if (!token)
    return Response.json({ status: 'rejected', reason: 'tester_access_required' }, { status: 401 })
  const headers = new Headers(init?.headers)
  headers.delete('X-Live-CSRF')
  const project = getBackendConfig()
  if (project && liveSeasonPilotOrigin === `${project.url}/functions/v1`)
    headers.set('apikey', project.key)
  headers.set('Authorization', `Bearer ${token}`)
  beforeSend?.()
  return fetch(liveSeasonPilotOrigin + path, {
    ...init,
    headers,
    credentials: 'omit',
    redirect: 'error',
  })
}

export function syncLiveSeasonVip(proof: LiveVipPurchaseProof, signal: AbortSignal) {
  return fetchLiveSeasonPilot('/live-season/vip', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(proof),
    signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
  })
}

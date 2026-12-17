import { Capacitor } from '@capacitor/core'
import { getBackendConfig, isPlayerSignInConfigured } from '../../services/backend/config'
import { withBackendAuthLock } from '../../services/backend/supabaseTransport'

const origin = import.meta.env.VITE_LIVE_SEASON_PILOT_ORIGIN
const platform = Capacitor.getPlatform()
export const liveSeasonPilotOrigin =
  typeof origin === 'string' &&
  /^https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:\/functions\/v1)?$/i.test(origin) &&
  (platform === 'ios' || platform === 'android') &&
  Capacitor.isNativePlatform() &&
  isPlayerSignInConfigured()
    ? origin
    : null

export async function fetchLiveSeasonPilot(path: string, init?: RequestInit): Promise<Response> {
  if (!liveSeasonPilotOrigin || !path.startsWith('/live-season/'))
    throw new Error('server_unavailable')
  const token = await withBackendAuthLock('player_account', async (client) => {
    const { data, error } = await client.auth.getSession()
    if (error) throw error
    return data.session?.access_token
  })
  if (!token)
    return Response.json({ status: 'rejected', reason: 'tester_access_required' }, { status: 401 })
  const headers = new Headers(init?.headers)
  headers.delete('X-Live-CSRF')
  const project = getBackendConfig()
  if (project && liveSeasonPilotOrigin === `${project.url}/functions/v1`)
    headers.set('apikey', project.key)
  headers.set('Authorization', `Bearer ${token}`)
  return fetch(liveSeasonPilotOrigin + path, {
    ...init,
    headers,
    credentials: 'omit',
    redirect: 'error',
  })
}

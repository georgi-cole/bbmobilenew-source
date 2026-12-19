import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const session = vi.hoisted(() => ({ get: vi.fn() }))
const browser = vi.hoisted(() => ({ platform: 'ios' }))
vi.mock('@capacitor/core', () => ({
  Capacitor: {
    getPlatform: () => browser.platform,
    isNativePlatform: () => browser.platform === 'ios',
  },
}))
vi.mock('../../services/backend/config', () => ({
  isPlayerSignInConfigured: () => true,
  getBackendConfig: () => ({ url: 'https://project.supabase.co', key: 'sb_publishable_test' }),
}))
vi.mock('../../services/backend/supabaseTransport', () => ({
  withBackendAuthLock: (purpose: string, operation: (client: unknown) => unknown) => {
    expect(purpose).toBe('player_account')
    return operation({ auth: { getSession: session.get } })
  },
}))

let fetchLiveSeasonPilot: typeof import('./pilotTransport').fetchLiveSeasonPilot
beforeEach(async () => {
  vi.resetModules()
  browser.platform = 'ios'
  session.get.mockReset()
  vi.stubEnv('VITE_LIVE_SEASON_PILOT_ORIGIN', 'https://project.supabase.co/functions/v1')
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({ available: true }))
  )
  ;({ fetchLiveSeasonPilot } = await import('./pilotTransport'))
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('hosted activation authentication', () => {
  it.each([
    'refresh_token_not_found',
    'refresh_token_already_used',
    'session_not_found',
    'session_expired',
  ])('reports %s as sign-in required instead of silently dropping activation', async (code) => {
    session.get.mockResolvedValue({ data: { session: null }, error: { status: 400, code } })
    const response = await fetchLiveSeasonPilot('/live-season/access')
    expect(response.status).toBe(401)
    expect(await response.json()).toMatchObject({ reason: 'tester_access_required' })
    expect(fetch).not.toHaveBeenCalled()
  })

  it('does not send anonymous credentials for a local profile with no account session', async () => {
    session.get.mockResolvedValue({ data: { session: null }, error: null })
    expect((await fetchLiveSeasonPilot('/live-season/access')).status).toBe(401)
    expect(fetch).not.toHaveBeenCalled()
  })

  it('does not mistake transient network failures for a lost account', async () => {
    session.get.mockResolvedValue({ data: { session: null }, error: { status: 503 } })
    await expect(fetchLiveSeasonPilot('/live-season/access')).rejects.toMatchObject({ status: 503 })
    expect(fetch).not.toHaveBeenCalled()
  })

  it('uses the existing account once available, without sending age or provider keys', async () => {
    session.get.mockResolvedValue({
      data: { session: { access_token: 'account-token' } },
      error: null,
    })
    expect((await fetchLiveSeasonPilot('/live-season/access')).status).toBe(200)
    const [[url, options]] = vi.mocked(fetch).mock.calls as unknown as [[string, RequestInit]]
    expect(url).toBe('https://project.supabase.co/functions/v1/live-season/access')
    expect(new Headers(options.headers).get('authorization')).toBe('Bearer account-token')
    expect(new Headers(options.headers).get('apikey')).toBe('sb_publishable_test')
    expect(options.body).toBeUndefined()
  })
})

describe('public web Live Chat', () => {
  it.each([
    ['https://georgi-cole.github.io/bbmobilenew/#/game', true],
    ['https://georgi-cole.github.io/another-game/', false],
    ['https://elsewhere.example/bbmobilenew/', false],
  ])('scopes hosted access to the published game at %s', async (url, enabled) => {
    vi.resetModules()
    browser.platform = 'web'
    vi.stubGlobal('location', new URL(url))
    const { liveSeasonPilotOrigin } = await import('./pilotTransport')
    expect(liveSeasonPilotOrigin).toBe(enabled ? 'https://project.supabase.co/functions/v1' : null)
  })
})

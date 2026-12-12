// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createLiveAuthenticator,
  createSupabaseLiveAuthenticator,
  MAX_LIVE_BEARER_TOKEN_LENGTH,
  type LiveAuthClient,
  type LiveAuthUser,
} from '../../server/live/auth'

const { createClientMock } = vi.hoisted(() => ({ createClientMock: vi.fn() }))
vi.mock('@supabase/supabase-js', () => ({ createClient: createClientMock }))

const verifiedUser: LiveAuthUser = {
  id: 'verified-account',
  email: 'player@example.invalid',
  email_confirmed_at: '2026-12-01T12:00:00Z',
  is_anonymous: false,
  app_metadata: {},
}
const allowlist = { enabledAccountIds: [verifiedUser.id] }

function authClient(user: LiveAuthUser | null = verifiedUser) {
  return {
    getUser: vi.fn<LiveAuthClient['getUser']>().mockResolvedValue({
      data: { user },
      error: null,
    }),
  }
}

beforeEach(() => {
  createClientMock.mockReset()
})
afterEach(() => vi.unstubAllGlobals())

describe('server LIVE authentication', () => {
  it('derives access exclusively from the verified Auth user and server allowlist', async () => {
    const client = authClient()
    const authenticate = createLiveAuthenticator(client, allowlist)
    expect(await authenticate('bEaReR forged.subject.signature')).toEqual({
      status: 'authenticated',
      access: { authenticatedAccountId: verifiedUser.id, enabledForAccount: true },
    })
    expect(client.getUser).toHaveBeenCalledExactlyOnceWith('forged.subject.signature')
  })

  it.each([
    undefined,
    null,
    17,
    {},
    '',
    'Basic token',
    'Bearer',
    'Bearer ',
    'Bearer  token',
    ' Bearer token',
    'Bearer token ',
    'Bearer\ttoken',
    'Bearer token\n',
    'Bearer token\r\nX-Header: value',
    'Bearer token, Bearer second',
    'Bearer token=extra',
    'Bearer токен',
    `Bearer ${'a'.repeat(MAX_LIVE_BEARER_TOKEN_LENGTH + 1)}`,
  ])('rejects malformed or oversized credentials before verification', async (header) => {
    const client = authClient()
    expect(await createLiveAuthenticator(client, allowlist)(header)).toEqual({
      status: 'rejected',
      reason: 'unauthenticated',
    })
    expect(client.getUser).not.toHaveBeenCalled()
  })

  it('verifies tokens at the supported size boundary', async () => {
    const client = authClient()
    const token = 'a'.repeat(MAX_LIVE_BEARER_TOKEN_LENGTH)
    expect(await createLiveAuthenticator(client, allowlist)(`Bearer ${token}`)).toMatchObject({
      status: 'authenticated',
    })
    expect(client.getUser).toHaveBeenCalledExactlyOnceWith(token)
  })

  it('disables every account unless the server explicitly allowlists it', async () => {
    expect(await createLiveAuthenticator(authClient())('Bearer token')).toEqual({
      status: 'rejected',
      reason: 'forbidden',
    })
    expect(
      await createLiveAuthenticator(authClient(), {
        enabledAccountIds: ['another-account'],
      })('Bearer token')
    ).toEqual({ status: 'rejected', reason: 'forbidden' })
  })

  it('pins its allowlist rather than retaining a mutable caller array', async () => {
    const enabledAccountIds: string[] = []
    const authenticate = createLiveAuthenticator(authClient(), { enabledAccountIds })
    enabledAccountIds.push(verifiedUser.id)
    expect(await authenticate('Bearer token')).toEqual({
      status: 'rejected',
      reason: 'forbidden',
    })
  })

  it.each([
    ['anonymous', { is_anonymous: true }],
    ['unconfirmed', { email_confirmed_at: undefined }],
    ['empty confirmation', { email_confirmed_at: '' }],
    ['no email', { email: undefined }],
    ['analytics administrator', { app_metadata: { player_analytics_admin: true } }],
  ] satisfies Array<[string, Partial<LiveAuthUser>]>)(
    'rejects a verified but ineligible %s identity',
    async (_label, changes) => {
      const client = authClient({ ...verifiedUser, ...changes })
      expect(await createLiveAuthenticator(client, allowlist)('Bearer token')).toEqual({
        status: 'rejected',
        reason: 'forbidden',
      })
    }
  )

  it.each([null, { ...verifiedUser, id: '' }, { ...verifiedUser, id: ' account ' }])(
    'rejects a missing or invalid verified identity',
    async (user) => {
      expect(await createLiveAuthenticator(authClient(user), allowlist)('Bearer token')).toEqual({
        status: 'rejected',
        reason: 'unauthenticated',
      })
    }
  )

  it('reverifies every request and does not reuse an earlier accepted session', async () => {
    const client = authClient()
    client.getUser.mockResolvedValueOnce({ data: { user: verifiedUser }, error: null })
    client.getUser.mockResolvedValueOnce({ data: { user: null }, error: { status: 401 } })
    const authenticate = createLiveAuthenticator(client, allowlist)
    expect((await authenticate('Bearer token')).status).toBe('authenticated')
    expect(await authenticate('Bearer token')).toEqual({
      status: 'rejected',
      reason: 'unauthenticated',
    })
    expect(client.getUser).toHaveBeenCalledTimes(2)
  })

  it.each([400, 401, 403, 422])(
    'rejects credential verification failure %s even when user data is also returned',
    async (status) => {
      const client = authClient()
      client.getUser.mockResolvedValue({ data: { user: verifiedUser }, error: { status } })
      expect(await createLiveAuthenticator(client, allowlist)('Bearer token')).toEqual({
        status: 'rejected',
        reason: 'unauthenticated',
      })
    }
  )

  it.each([undefined, 429, 500, 503])(
    'fails closed with an unavailable result for provider failure %s',
    async (status) => {
      const client = authClient()
      client.getUser.mockResolvedValue({ data: { user: null }, error: { status } })
      expect(await createLiveAuthenticator(client, allowlist)('Bearer token')).toEqual({
        status: 'rejected',
        reason: 'unavailable',
      })
    }
  )

  it('returns a fixed failure without copying transport error or credential details', async () => {
    const client = authClient()
    client.getUser.mockRejectedValue(new Error('private token and upstream configuration'))
    expect(await createLiveAuthenticator(client, allowlist)('Bearer token')).toEqual({
      status: 'rejected',
      reason: 'unavailable',
    })
  })

  it('refuses browser execution before asking the Auth service', async () => {
    vi.stubGlobal('window', {})
    const client = authClient()
    expect(await createLiveAuthenticator(client, allowlist)('Bearer token')).toEqual({
      status: 'rejected',
      reason: 'unavailable',
    })
    expect(client.getUser).not.toHaveBeenCalled()
  })
})

describe('server Supabase LIVE auth factory', () => {
  const configuration = {
    supabaseUrl: 'https://auth.example.invalid',
    supabaseKey: 'fixture-server-key',
    ...allowlist,
  }

  it('uses the existing SDK without persisted sessions, refresh or URL detection', async () => {
    const client = authClient()
    createClientMock.mockReturnValue({ auth: client })
    const authenticate = createSupabaseLiveAuthenticator(configuration)
    expect(createClientMock).toHaveBeenCalledExactlyOnceWith(
      configuration.supabaseUrl,
      configuration.supabaseKey,
      { auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false } }
    )
    expect(client.getUser).not.toHaveBeenCalled()
    expect(await authenticate('Bearer token')).toEqual({
      status: 'authenticated',
      access: { authenticatedAccountId: verifiedUser.id, enabledForAccount: true },
    })
    expect(client.getUser).toHaveBeenCalledExactlyOnceWith('token')
  })

  it('does not enable access merely because a backend is configured', async () => {
    createClientMock.mockReturnValue({ auth: authClient() })
    const { supabaseUrl, supabaseKey } = configuration
    expect(
      await createSupabaseLiveAuthenticator({ supabaseUrl, supabaseKey })('Bearer token')
    ).toEqual({ status: 'rejected', reason: 'forbidden' })
  })

  it.each([{ supabaseUrl: '' }, { supabaseKey: ' ' }])(
    'reports missing configuration without constructing a client',
    async (changes) => {
      expect(
        await createSupabaseLiveAuthenticator({ ...configuration, ...changes })('Bearer token')
      ).toEqual({ status: 'rejected', reason: 'unavailable' })
      expect(createClientMock).not.toHaveBeenCalled()
    }
  )

  it('contains client initialization failures without leaking configuration', async () => {
    createClientMock.mockImplementation(() => {
      throw new Error('private configuration rejected')
    })
    expect(await createSupabaseLiveAuthenticator(configuration)('Bearer token')).toEqual({
      status: 'rejected',
      reason: 'unavailable',
    })
  })

  it('does not construct the SDK client in a browser environment', async () => {
    vi.stubGlobal('window', {})
    expect(await createSupabaseLiveAuthenticator(configuration)('Bearer token')).toEqual({
      status: 'rejected',
      reason: 'unavailable',
    })
    expect(createClientMock).not.toHaveBeenCalled()
  })
})

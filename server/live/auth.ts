import { createClient } from '@supabase/supabase-js'
import type { LiveVerifiedAccess } from '../../src/live/authority'

export const MAX_LIVE_BEARER_TOKEN_LENGTH = 8192

/** Only the live Auth service's getUser result may supply these fields. */
export interface LiveAuthUser {
  id: string
  email?: string
  email_confirmed_at?: string
  is_anonymous?: boolean
  app_metadata?: Record<string, unknown>
}

export interface LiveAuthClient {
  getUser(token: string): Promise<{
    data: { user: LiveAuthUser | null }
    error: { status?: number } | null
  }>
}

export interface LiveAuthOptions {
  /** Trusted server configuration. An absent/empty allowlist enables no accounts. */
  enabledAccountIds?: readonly string[]
}

export type LiveAuthFailure = 'unauthenticated' | 'forbidden' | 'unavailable'
export type LiveAuthResult =
  | { status: 'authenticated'; access: LiveVerifiedAccess }
  | { status: 'rejected'; reason: LiveAuthFailure }
export type LiveAuthenticator = (authorizationHeader: unknown) => Promise<LiveAuthResult>

function rejected(reason: LiveAuthFailure): LiveAuthResult {
  return { status: 'rejected', reason }
}

function bearerToken(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 'Bearer '.length + MAX_LIVE_BEARER_TOKEN_LENGTH)
    return null
  // One scheme, one space and one bounded RFC 6750 token. Do not trim or
  // accept combined Authorization values. JWT contents are never decoded here.
  const match = value.match(/^Bearer ([A-Za-z0-9._~+/-]+=*)$/i)
  return match?.[0] === value ? match[1] : null
}

/**
 * Server-only prototype trust boundary, separate from purchase verification.
 * Verify each request against Auth; never trust a decoded token, browser session,
 * installation ID or request body as an account. No credentials are logged.
 */
export function createLiveAuthenticator(
  authClient: LiveAuthClient,
  options: LiveAuthOptions = {}
): LiveAuthenticator {
  // Copy trusted launch configuration so later caller mutations cannot grant access.
  const enabledAccountIds = new Set(options.enabledAccountIds ?? [])
  return async (authorizationHeader) => {
    if (typeof window !== 'undefined') return rejected('unavailable')
    const token = bearerToken(authorizationHeader)
    if (!token) return rejected('unauthenticated')
    try {
      const { data, error } = await authClient.getUser(token)
      if (error) {
        return rejected(
          error.status !== undefined && [400, 401, 403, 422].includes(error.status)
            ? 'unauthenticated'
            : 'unavailable'
        )
      }
      const user = data.user
      if (
        !user ||
        typeof user.id !== 'string' ||
        !user.id ||
        user.id.length > 128 ||
        user.id.trim() !== user.id
      )
        return rejected('unauthenticated')
      if (
        !user.email ||
        !user.email_confirmed_at ||
        user.is_anonymous === true ||
        user.app_metadata?.player_analytics_admin === true ||
        !enabledAccountIds.has(user.id)
      )
        return rejected('forbidden')
      return {
        status: 'authenticated',
        access: { authenticatedAccountId: user.id, enabledForAccount: true },
      }
    } catch {
      // Transport failures and malformed provider results do not expose tokens,
      // email addresses, provider errors or configuration details to the caller.
      return rejected('unavailable')
    }
  }
}

export interface SupabaseLiveAuthOptions extends LiveAuthOptions {
  supabaseUrl: string
  supabaseKey: string
}

/**
 * Construct only on the server with deployment-owned URL/key configuration.
 * This factory does not read VITE_* settings, persist a session or enable LIVE.
 * The existing player-account function uses the same getUser(token) authority.
 */
export function createSupabaseLiveAuthenticator(
  options: SupabaseLiveAuthOptions
): LiveAuthenticator {
  try {
    if (
      typeof window !== 'undefined' ||
      !options.supabaseUrl?.trim() ||
      !options.supabaseKey?.trim()
    )
      return async () => rejected('unavailable')
    const client = createClient(options.supabaseUrl, options.supabaseKey, {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
        detectSessionInUrl: false,
      },
    })
    return createLiveAuthenticator(client.auth, options)
  } catch {
    return async () => rejected('unavailable')
  }
}

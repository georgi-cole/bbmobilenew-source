const accountIdPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i

/** Verify the app's account with Supabase before giving it access to the paid provider. */
export function createLiveTesterAuth(
  options: { supabaseUrl: string; publishableKey: string } & (
    | { accountIds: string[] }
    | { isAllowedAccount: (id: string) => Promise<boolean> }
  ),
  fetchImpl = fetch
) {
  const project = new URL(options.supabaseUrl)
  const allowedAccounts =
    'accountIds' in options ? new Set(options.accountIds.map((id) => id.toLowerCase())) : null
  if (
    !/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(project.origin) ||
    project.username ||
    project.password ||
    !options.publishableKey.startsWith('sb_publishable_') ||
    (allowedAccounts &&
      (!allowedAccounts.size || [...allowedAccounts].some((id) => !accountIdPattern.test(id))))
  )
    throw new Error('Invalid LIVE tester account configuration')

  const userEndpoint = new URL('/auth/v1/user', project)
  return async (request: Request): Promise<string | null> => {
    const authorization = request.headers.get('authorization')
    if (!authorization || !/^Bearer [\w.-]{32,8192}$/.test(authorization)) return null
    const result = await fetchImpl(userEndpoint, {
      headers: { apikey: options.publishableKey, Authorization: authorization },
      redirect: 'error',
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(6000)]),
    })
    if (result.status === 401 || result.status === 403) return null
    if (!result.ok) throw new Error('Tester sign-in service unavailable')
    const user = (await result.json()) as {
      id?: string
      is_anonymous?: boolean
      email_confirmed_at?: string
    }
    if (
      typeof user.id !== 'string' ||
      !accountIdPattern.test(user.id) ||
      user.is_anonymous !== false ||
      !user.email_confirmed_at
    )
      return null
    const id = user.id.toLowerCase()
    const allowed =
      'isAllowedAccount' in options ? await options.isAllowedAccount(id) : allowedAccounts?.has(id)
    return allowed ? id : null
  }
}

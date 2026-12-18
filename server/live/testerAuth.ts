const accountIdPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i

type LiveAuthProject = { supabaseUrl: string; publishableKey: string }

function verifyLivePlayer(options: LiveAuthProject, fetchImpl: typeof fetch) {
  const project = new URL(options.supabaseUrl)
  if (
    !/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(project.origin) ||
    project.username ||
    project.password ||
    !options.publishableKey.startsWith('sb_publishable_')
  )
    throw new Error('Invalid LIVE account configuration')

  const userEndpoint = new URL('/auth/v1/user', project)
  return async (request: Request) => {
    const authorization = request.headers.get('authorization')
    if (!authorization || !/^Bearer [\w.-]{32,8192}$/.test(authorization)) return null
    const result = await fetchImpl(userEndpoint, {
      headers: { apikey: options.publishableKey, Authorization: authorization },
      redirect: 'error',
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(6000)]),
    })
    if (result.status === 401 || result.status === 403) return null
    if (!result.ok) throw new Error('Player sign-in service unavailable')
    const user = (await result.json()) as {
      id?: string
      is_anonymous?: boolean
      email_confirmed_at?: string
    }
    if (
      typeof user.id !== 'string' ||
      !accountIdPattern.test(user.id) ||
      user.is_anonymous !== false
    )
      return null
    return { id: user.id.toLowerCase(), emailConfirmed: Boolean(user.email_confirmed_at) }
  }
}

/** Hosted chat follows normal app sign-in, regardless of email or sign-in provider. */
export function createLivePlayerAuth(options: LiveAuthProject, fetchImpl = fetch) {
  const verify = verifyLivePlayer(options, fetchImpl)
  return async (request: Request): Promise<string | null> => (await verify(request))?.id ?? null
}

/** The standalone tester service can still be restricted to selected accounts. */
export function createLiveTesterAuth(
  options: LiveAuthProject & { accountIds: string[] },
  fetchImpl = fetch
) {
  const allowed = new Set(options.accountIds.map((id) => id.toLowerCase()))
  if (!allowed.size || [...allowed].some((id) => !accountIdPattern.test(id)))
    throw new Error('Invalid LIVE tester account configuration')
  const verify = verifyLivePlayer(options, fetchImpl)
  return async (request: Request): Promise<string | null> => {
    const user = await verify(request)
    return user?.emailConfirmed && allowed.has(user.id) ? user.id : null
  }
}

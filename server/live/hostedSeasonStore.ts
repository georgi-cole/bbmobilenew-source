import type { HostedLiveState, HostedLiveStore } from './hostedSeasonChat'

/** Use service-only RPCs so a client token has no access to the chat ledger. */
export function createHostedSeasonStore(
  projectUrl: string,
  key: string
): HostedLiveStore & { isAllowedAccount: (id: string) => Promise<boolean> } {
  const project = new URL(projectUrl)
  if (
    !/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(project.origin) ||
    project.href !== project.origin + '/'
  )
    throw new Error('Invalid Live database project')
  if (!key.startsWith('sb_secret_') && !key.startsWith('eyJ'))
    throw new Error('Missing Live database service key')

  async function rpc<T>(name: string, body: Record<string, unknown>): Promise<T> {
    const reply = await fetch(new URL(`/rest/v1/rpc/${name}`, project), {
      method: 'POST',
      headers: {
        apikey: key,
        ...(key.startsWith('eyJ') ? { Authorization: `Bearer ${key}` } : {}),
        'content-type': 'application/json',
      },
      body: JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(6000),
    })
    if (!reply.ok) throw new Error('Live database unavailable')
    return (await reply.json()) as T
  }

  return {
    isAllowedAccount: (id) => rpc<boolean>('live_chat_tester_allowed', { p_owner: id }),
    read: (owner, seasonId) =>
      rpc<HostedLiveState | null>('live_chat_read', { p_owner: owner, p_season: seasonId }),
    commit: (owner, seasonId, revision, global, season) =>
      rpc<boolean>('live_chat_commit', {
        p_owner: owner,
        p_season: seasonId,
        p_revision: revision,
        p_global: global,
        p_state: season,
        p_pending_until: season.pendingUntil,
      }),
  }
}

import { describe, expect, it, vi } from 'vitest'
import { LiveSeasonClient, liveSeasonFallbackReason } from './client'
import { parseLiveSeasonChatRequest } from './chatRequest'
import {
  getLiveSeasonContextKey,
  type LiveSeasonChatRequest,
  type LiveSeasonConfessionalRequest,
  type LiveSeasonContext,
  type LiveSeasonStatus,
} from './protocol'

function context(seasonId = 'season-1', day = 2): LiveSeasonContext {
  return {
    seasonId,
    day,
    phase: 'social_1',
    language: 'bg',
    humanId: 'human',
    humanActive: true,
    gameOver: false,
    cast: [
      { id: 'human', name: 'You', status: 'active', isHuman: true },
      { id: 'lia', name: 'Lia', status: 'loh', isHuman: false, sex: 'Female' },
    ],
    activeIds: ['human', 'lia'],
    lohId: 'lia',
    nomineeIds: [],
    safetyWinnerId: null,
    safetySavedId: null,
    immuneIds: [],
    juryIds: [],
    finalistIds: [],
    twinsPublic: false,
    publicVote: false,
    actor: {
      id: 'lia',
      allies: [],
      relationships: [],
      beliefs: [],
      promises: [],
      events: [],
      memories: [],
    },
  }
}

function status(seasonId = 'season-1'): LiveSeasonStatus {
  return {
    seasonId,
    csrfToken: 'csrf-token',
    available: true,
    configured: true,
    verified: true,
    provider: 'gemini',
    model: 'gemini-3.1-flash-lite',
    messages: [],
    limit: {
      dailyReplies: 30,
      deliveredReplies: 0,
      remainingReplies: 30,
      seasonRequests: 0,
      seasonRequestLimit: 200,
      committedMicroEur: 0,
      seasonLimitMicroEur: 400_000,
      globalCommittedMicroEur: 0,
      globalLimitMicroEur: 600_000,
    },
  }
}

const response = (value: unknown, httpStatus = 200) =>
  new Response(JSON.stringify(value), { status: httpStatus })

function pendingStore() {
  const contents = new Map<string, string>()
  return {
    contents,
    getItem: (key: string) => contents.get(key) ?? null,
    setItem: (key: string, value: string) => contents.set(key, value),
    removeItem: (key: string) => contents.delete(key),
  }
}

describe('hosted sharing consent', () => {
  it('blocks AI traffic before consent, after revocation and for a different profile', async () => {
    let activeProfile = 'alex'
    let consentingProfile: string | null = null
    const requests: string[] = []
    const fetchImpl = vi.fn(async (path: string) => {
      if (path.startsWith('/live-season/session?')) return response(status())
      requests.push(path)
      return response({ status: 'ok', chat: status() })
    })
    const client = new LiveSeasonClient({ fetchImpl, enabled: () => true, requiresConsent: true })
    const scope = (profileId: string) => ({
      profileId,
      allowsSharing: () => activeProfile === profileId && consentingProfile === profileId,
    })
    client.setScope('season-1', 2, 4, scope('alex'))
    await client.refresh()
    await expect(client.send(context(), 'Hello')).rejects.toThrow('live_chat_consent_required')
    await expect(client.send(context(), '', 'initiative')).rejects.toThrow(
      'live_chat_consent_required'
    )
    await expect(client.checkReply()).rejects.toThrow('live_chat_consent_required')
    expect(
      await client.sendConfessional({
        context: { seasonId: 'season-1', day: 2 },
      } as LiveSeasonConfessionalRequest)
    ).toBeNull()
    expect(requests).toEqual([])
    expect(client.getSnapshot().pending).toBeNull()

    consentingProfile = 'alex'
    await client.send(context(), 'Hello')
    expect(requests).toEqual(['/live-season/chat'])
    activeProfile = 'blair'
    await expect(client.send(context(), 'Hi again')).rejects.toThrow('live_chat_consent_required')
    client.setScope('season-1', 2, 4, scope('blair'))
    await client.refresh()
    await expect(client.send(context(), 'Hello')).rejects.toThrow('live_chat_consent_required')
    activeProfile = 'alex'
    consentingProfile = null
    client.setScope('season-1', 2, 4, scope('alex'))
    await expect(client.send(context(), 'Still off')).rejects.toThrow('live_chat_consent_required')
    expect(requests).toEqual(['/live-season/chat'])
  })

  it('checks consent again after an asynchronous transport step', async () => {
    let allowsSharing = true
    let resume!: () => void
    const auth = new Promise<void>((resolve) => {
      resume = resolve
    })
    const sentToProvider = vi.fn()
    const client = new LiveSeasonClient({
      enabled: () => true,
      requiresConsent: true,
      fetchImpl: async (path, _init, beforeSend) => {
        if (path.startsWith('/live-season/session?')) return response(status())
        await auth
        beforeSend?.()
        sentToProvider()
        return response({ status: 'ok', chat: status() })
      },
    })
    client.setScope('season-1', 2, 4, { profileId: 'alex', allowsSharing: () => allowsSharing })
    await client.refresh()
    const send = client.send(context(), 'Hello')
    allowsSharing = false
    resume()
    await expect(send).rejects.toThrow('live_chat_consent_required')
    expect(sentToProvider).not.toHaveBeenCalled()
    expect(client.getSnapshot().pending).toBeNull()
  })
})

describe('full-season local AI client', () => {
  it.each([
    {
      rules: { format: 'vox', finalFour: false, immunityId: 'lia' },
      supported: false,
      sends: false,
    },
    { rules: { format: 'cupid', pairs: [['human', 'lia']] }, supported: false, sends: false },
    { rules: { format: 'cupid_broken' }, supported: false, sends: true },
    { rules: { format: 'vox', finalFour: false, immunityId: 'lia' }, supported: true, sends: true },
    { rules: { format: 'cupid', pairs: [['human', 'lia']] }, supported: true, sends: true },
    { rules: { format: 'cupid_broken' }, supported: true, sends: true },
  ] satisfies Array<{
    rules: NonNullable<LiveSeasonContext['expansionRules']>
    supported: boolean
    sends: boolean
  }>)(
    'negotiates $rules.format rules with gateway support $supported',
    async ({ rules, supported, sends }) => {
      const snapshot: LiveSeasonStatus = {
        ...status(),
        ...(supported ? { expansionRulesVersion: 1 } : {}),
      }
      const fetchImpl = vi.fn<typeof fetch>(async (url, init) => {
        if (String(url).startsWith('/live-season/session')) return response(snapshot)
        const request = JSON.parse(String(init?.body)) as LiveSeasonChatRequest
        expect(request.context.expansionRules).toEqual(supported ? rules : undefined)
        expect(parseLiveSeasonChatRequest(request)).toEqual(request)
        return response({ status: 'ok', chat: snapshot })
      })
      const client = new LiveSeasonClient({ fetchImpl, enabled: () => true })
      client.setScope('season-1', 2, 4)
      await client.refresh()
      const send = client.send(
        {
          ...context(),
          ...(rules.format === 'vox' ? { lohId: null } : {}),
          expansionRules: rules,
        },
        'Who can vote?',
        'chat',
        'expansion-rule'
      )
      if (sends) await expect(send).resolves.toBeUndefined()
      else await expect(send).rejects.toThrow('expansion_rules_unavailable')
      expect(fetchImpl).toHaveBeenCalledTimes(sends ? 2 : 1)
    }
  )

  it.each([false, true])(
    'negotiates published results with the gateway (%s)',
    async (supported) => {
      const snapshot: LiveSeasonStatus = {
        ...status(),
        ...(supported ? { publishedResultsVersion: 1 } : {}),
      }
      const fetchImpl = vi.fn<typeof fetch>(async (url, init) => {
        if (String(url).startsWith('/live-season/session')) return response(snapshot)
        const request = JSON.parse(String(init?.body)) as LiveSeasonChatRequest
        expect(request.context.publishedResults?.[0]?.id).toBe(supported ? 'win:2' : undefined)
        expect(request.context.housemateMood).toBe(supported ? 'excited' : undefined)
        return response({ status: 'ok', chat: snapshot })
      })
      const client = new LiveSeasonClient({ fetchImpl, enabled: () => true })
      client.setScope('season-1', 2, 4)
      await client.refresh()
      await client.send(
        {
          ...context(),
          housemateMood: 'excited',
          publishedResults: [
            {
              id: 'win:2',
              day: 2,
              phase: 'loh_results',
              kind: 'loh',
              actorIds: ['lia'],
              targetIds: [],
            },
          ],
        },
        'Кой спечели?',
        'chat',
        'latest-result'
      )
      expect(fetchImpl).toHaveBeenCalledTimes(2)
    }
  )

  it.each([false, true])(
    'sends directed-move fields only to a gateway that supports them: %s',
    async (supported) => {
      const snapshot: LiveSeasonStatus = {
        ...status(),
        ...(supported ? { directedConversationMoves: true } : {}),
      }
      const fetchImpl = vi.fn<typeof fetch>(async (url, init) => {
        if (String(url).startsWith('/live-season/session')) return response(snapshot)
        const request = JSON.parse(String(init?.body)) as LiveSeasonChatRequest
        expect(request.requestId).toBe('incoming-follow-up')
        expect(request.context.moves?.confirmAllianceLeave).toBe(supported ? true : undefined)
        expect(request.context.moves?.nominationLobbyContacts).toEqual(
          supported ? ['lia'] : undefined
        )
        expect(request.context.actor.incomingTopic?.scenarioKey).toBe(
          supported ? 'targeted_snark' : undefined
        )
        expect(request.context.actor.incomingTopic?.text).toBe('I gave you a heads up.')
        return response({ status: 'ok', chat: snapshot })
      })
      const client = new LiveSeasonClient({ fetchImpl, enabled: () => true })
      client.setScope('season-1', 2, 4)
      await client.refresh()
      const chat = context()
      chat.moves = {
        social: {},
        alliances: {},
        pact: false,
        found: false,
        voteTargets: [],
        investigationContacts: ['lia'],
        reportContacts: [],
        nominationLobbyContacts: ['lia'],
        confirmAllianceLeave: true,
      }
      chat.actor.incomingTopic = {
        requestId: 'live-incoming:heads-up',
        day: 2,
        phase: 'social_1',
        kind: 'warning',
        text: 'I gave you a heads up.',
        status: 'open',
        purpose: 'warning',
        scenarioKey: 'targeted_snark',
      }
      await client.send(chat, 'What did you mean?', 'chat', 'incoming-follow-up')
      expect(chat.moves.confirmAllianceLeave).toBe(true)
      expect(chat.actor.incomingTopic.scenarioKey).toBe('targeted_snark')
    }
  )

  it('keeps sending compatible requests to the existing shared gateway', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async (url, init) => {
      if (String(url).startsWith('/live-season/session')) {
        expect(String(url)).toBe('/live-season/session?seasonId=season-1&day=2')
        return response(status())
      }
      expect(JSON.parse(String(init?.body)).context).not.toHaveProperty('activeHousemates')
      return response({ status: 'ok', confessionalReply: 'I heard you.', chat: status() })
    })
    const client = new LiveSeasonClient({ fetchImpl, enabled: () => true })
    client.setScope('season-1', 2, 4)
    await client.refresh()
    const note: LiveSeasonConfessionalRequest = {
      requestId: 'legacy-diary',
      kind: 'confessional',
      text: 'I am deciding whom to trust.',
      context: {
        seasonId: 'season-1',
        day: 2,
        phase: 'social_1',
        playerName: 'Player',
        history: [],
        facts: [],
        activeHousemates: 4,
      },
    }
    expect(await client.sendConfessional(note)).toBe('I heard you.')
    expect(fetchImpl).toHaveBeenCalledTimes(2)
  })

  it('queries the current roster for VIP allowances and recovers if the server rolls back', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async (url) => {
      const current = status()
      const hasRoster = String(url).includes('activeHousemates=4')
      if (hasRoster) current.limit.dailyReplies = 15
      current.limit.vipReplies = {
        gameDayRemaining: hasRoster ? 15 : 22,
        utcDayRemaining: 90,
        utcDayResetsAt: Date.now() + 60_000,
        canEarnAdReward: false,
      }
      return response(current)
    })
    const client = new LiveSeasonClient({ fetchImpl, enabled: () => true })
    client.setScope('season-1', 2, 4)
    await client.refresh()
    expect(client.getSnapshot().session?.limit.vipReplies?.gameDayRemaining).toBe(15)
    expect(fetchImpl.mock.calls.map(([url]) => url)).toEqual([
      '/live-season/session?seasonId=season-1&day=2',
      '/live-season/session?seasonId=season-1&day=2&activeHousemates=4',
    ])

    fetchImpl.mockImplementation(async (url) =>
      String(url).includes('activeHousemates')
        ? response({ status: 'rejected', reason: 'invalid_command' }, 422)
        : response(status())
    )
    await client.refresh()
    expect(client.getSnapshot().error).toBeNull()
    expect(client.getSnapshot().session?.limit.vipReplies).toBeUndefined()
  })

  it('reads Live access again when VIP was verified during an in-flight status request', async () => {
    let finishPreviousRequest!: (result: Response) => void
    const previousRequest = new Promise<Response>((resolve) => {
      finishPreviousRequest = resolve
    })
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockReturnValueOnce(previousRequest)
      .mockResolvedValueOnce(response(status()))
    const client = new LiveSeasonClient({ fetchImpl, enabled: () => true })
    client.setScope('season-1', 2)

    const previousRefresh = client.refresh()
    const vipRefresh = client.refresh({ afterVipVerification: true })
    expect(fetchImpl).toHaveBeenCalledOnce()
    finishPreviousRequest(response({ ...status(), available: false, reason: 'vip_required' }))
    await Promise.all([previousRefresh, vipRefresh])

    expect(fetchImpl).toHaveBeenCalledTimes(2)
    expect(client.getSnapshot().session?.available).toBe(true)
  })

  it('refreshes Confessional Power after a reply and skips generation once depleted', async () => {
    const before = status()
    before.limit.confessionalPower = { daily: 5, remaining: 1 }
    const after = status()
    after.limit.confessionalPower = { daily: 5, remaining: 0 }
    const fetchImpl = vi.fn<typeof fetch>(async (url) =>
      String(url).startsWith('/live-season/session')
        ? response(before)
        : response({ status: 'ok', confessionalReply: 'I heard you.', chat: after })
    )
    const client = new LiveSeasonClient({ fetchImpl, enabled: () => true })
    client.setScope('season-1', 2)
    await client.refresh()
    const request = {
      requestId: 'diary-1',
      kind: 'confessional' as const,
      text: 'It was a long day.',
      context: {
        seasonId: 'season-1',
        day: 2,
        phase: 'social_1',
        playerName: 'Player',
        history: [],
        facts: [],
      },
    }
    expect(await client.sendConfessional(request)).toBe('I heard you.')
    expect(client.getSnapshot().session?.limit.confessionalPower?.remaining).toBe(0)
    expect(await client.sendConfessional({ ...request, requestId: 'diary-2' })).toBeNull()
    expect(
      fetchImpl.mock.calls.filter(([url]) => url === '/live-season/confessional')
    ).toHaveLength(1)
  })

  it('uses the separate Confessional allowance when Social has paused', async () => {
    const session = status()
    session.available = false
    session.reason = 'vip_required'
    session.limit.confessionalPower = { daily: 5, remaining: 5, available: true }
    const fetchImpl = vi.fn<typeof fetch>(async (url) =>
      String(url).startsWith('/live-season/session')
        ? response(session)
        : response({ status: 'ok', confessionalReply: 'I heard you.', chat: session })
    )
    const client = new LiveSeasonClient({ fetchImpl, enabled: () => true })
    client.setScope('season-1', 2)
    await client.refresh()
    expect(
      await client.sendConfessional({
        requestId: 'diary-independent',
        kind: 'confessional',
        text: 'It was a long day.',
        context: {
          seasonId: 'season-1',
          day: 2,
          phase: 'social_1',
          playerName: 'Player',
          history: [],
          facts: [],
        },
      })
    ).toBe('I heard you.')
    expect(fetchImpl.mock.calls.map(([url]) => url)).toEqual([
      '/live-season/session?seasonId=season-1&day=2',
      '/live-season/confessional',
    ])
  })

  it('keeps sending after older or oversized context would have caused a 422', async () => {
    const c = context()
    c.socialRevision = 'unchanged-game-evidence'
    c.actor.events = [
      {
        day: c.day + 1,
        phase: 'social_1',
        actorId: 'lia',
        kind: 'INCOMING',
        targetIds: [],
        outcome: 'SUCCESS',
      },
    ]
    c.actor.canonicalConversation = Array.from({ length: 8 }, (_, i) => ({
      requestId: `older-${i}`,
      day: c.day,
      phase: 'social_1',
      status: 'completed',
      userText: 'данни'.repeat(160),
      reply: 'история'.repeat(170),
    }))
    c.actor.promises = Array.from({ length: 8 }, (_, i) => ({
      id: `promise-${i}`,
      kind: 'vote',
      promisorId: 'lia',
      beneficiaryIds: ['human'],
      status: 'ACTIVE',
      terms: Object.fromEntries(
        Array.from({ length: 12 }, (_, key) => [`term${key}`, 'д'.repeat(240)])
      ),
    }))
    c.moves = {
      social: { ask_loh_target: null },
      alliances: {},
      pact: true,
      found: false,
      voteTargets: [],
      investigationContacts: [],
      reportContacts: [],
    }
    const fetchImpl = vi.fn<typeof fetch>(async (url, options) => {
      if (String(url).startsWith('/live-season/session')) return response(status())
      const body = String(options?.body)
      const wire = parseLiveSeasonChatRequest(JSON.parse(body))
      expect(new TextEncoder().encode(body).length).toBeLessThanOrEqual(48_000)
      expect(wire?.context.actor.events).toEqual([])
      expect(wire?.context.moves).toEqual(c.moves)
      expect(wire && getLiveSeasonContextKey(wire.context)).toBe(getLiveSeasonContextKey(c))
      return response({ status: 'ok', chat: status() })
    })
    const client = new LiveSeasonClient({ fetchImpl, enabled: () => true })
    client.setScope('season-1', 2)
    await client.refresh()
    await client.send(c, 'hey, who are we going to eleiminate today')
    expect(fetchImpl).toHaveBeenCalledTimes(2)
    expect(client.getSnapshot().pending).toBeNull()
  })

  it('shares the initial cookie bootstrap across StrictMode refreshes before a cookie exists', async () => {
    let releaseCookie!: () => void
    const cookieGate = new Promise<void>((resolve) => {
      releaseCookie = resolve
    })
    let cookieOwner: string | null = null
    let claimedOwner: string | null = null
    let createdOwners = 0
    const fetchImpl = vi.fn<typeof fetch>(async () => {
      // A browser installs Set-Cookie only when the response is received.
      // Concurrent anonymous GETs therefore create distinct server owners.
      const owner = cookieOwner ?? `owner-${++createdOwners}`
      claimedOwner ??= owner
      if (owner !== claimedOwner)
        return response({ status: 'rejected', reason: 'invalid_session' }, 503)
      await cookieGate
      cookieOwner = owner
      return response({ ...status(), csrfToken: `csrf-${owner}` })
    })
    const client = new LiveSeasonClient({ fetchImpl, enabled: () => true })
    client.setScope('season-1', 2)
    const firstEffect = client.refresh()
    const strictModeEffect = client.refresh()
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    releaseCookie()
    await Promise.all([firstEffect, strictModeEffect])
    expect(createdOwners).toBe(1)
    expect(client.getSnapshot().session?.csrfToken).toBe('csrf-owner-1')
    expect(client.getSnapshot().error).toBeNull()
    expect(client.getSnapshot().loading).toBe(false)
  })

  it('reconnects before submitting a key after the preview server returns', async () => {
    const calls: string[] = []
    let offline = true
    const fetchImpl = vi.fn<typeof fetch>(async (url, options) => {
      const path = String(url)
      calls.push(path)
      if (offline) throw new Error('connection refused')
      if (path.startsWith('/live-season/session'))
        return response({ ...status(), credentialStorageAvailable: true })
      expect(path).toBe('/live-season/configure')
      expect(options?.headers).toMatchObject({ 'X-Live-CSRF': 'csrf-token' })
      expect(JSON.parse(String(options?.body))).toEqual({
        provider: 'gemini',
        apiKey: 'fixture-key',
        remember: true,
      })
      return response({ status: 'configured' })
    })
    const client = new LiveSeasonClient({ fetchImpl, enabled: () => true })
    client.setScope('season-1', 2)
    await client.refresh()
    await expect(client.configure('gemini', 'fixture-key', true)).rejects.toThrow(
      'server_unavailable'
    )
    expect(calls.every((path) => path.startsWith('/live-season/session'))).toBe(true)
    offline = false
    await client.configure('gemini', 'fixture-key', true)
    expect(calls.filter((path) => path === '/live-season/configure')).toHaveLength(1)
    expect(client.getSnapshot()).toMatchObject({ error: null, notice: 'configured' })
  })

  it('distinguishes a lost browser session and sends the key to local season recovery', async () => {
    let restored = false
    const fetchImpl = vi.fn<typeof fetch>(async (url, options) => {
      if (String(url).startsWith('/live-season/session'))
        return restored
          ? response(status())
          : response({ status: 'rejected', reason: 'invalid_session' }, 403)
      expect(url).toBe('/live-season/reconnect')
      expect(JSON.parse(String(options?.body))).toEqual({
        provider: 'gemini',
        apiKey: 'fixture-key',
        seasonId: 'season-1',
      })
      restored = true
      return response({ status: 'configured' })
    })
    const client = new LiveSeasonClient({ fetchImpl, enabled: () => true })
    client.setScope('season-1', 2)
    await client.refresh()
    expect(client.getSnapshot()).toMatchObject({ session: null, error: 'session_mismatch' })
    await client.configure('gemini', 'fixture-key', true)
    expect(client.getSnapshot()).toMatchObject({ notice: 'configured', error: null })
  })

  it('does not contact an API outside the opt-in local runtime', async () => {
    const fetchImpl = vi.fn()
    const client = new LiveSeasonClient({ fetchImpl, enabled: () => false })
    client.setScope('season-1', 1)
    await client.refresh()
    await expect(client.send(context(), 'Hello')).rejects.toThrow('server_unavailable')
    expect(fetchImpl).not.toHaveBeenCalled()
    expect(client.getSnapshot().seasonId).toBeNull()
  })

  it('keeps the exact uncertain request across reload and retries once under the same ID', async () => {
    const storage = pendingStore()
    let firstBody = ''
    const fetchImpl = vi.fn<typeof fetch>(async (url, options) => {
      if (String(url).startsWith('/live-season/session')) return response(status())
      firstBody = String(options?.body)
      throw new Error('connection lost')
    })
    const client = new LiveSeasonClient({ fetchImpl, storage, enabled: () => true })
    client.setScope('season-1', 2)
    await client.refresh()
    const original = context()
    await expect(client.send(original, '  What is your plan?  ')).rejects.toThrow('network_unknown')
    original.nomineeIds.push('nova')
    expect(client.getSnapshot().pending?.context.nomineeIds).toEqual([])
    expect(client.getSnapshot().pending?.text).toBe('What is your plan?')
    expect(liveSeasonFallbackReason(client.getSnapshot(), 'season-1', 2)).toBe('network_unknown')

    const received = vi.fn()
    const retryFetch = vi.fn<typeof fetch>(async (url, options) => {
      if (String(url).startsWith('/live-season/session')) return response(status())
      expect(options?.body).toBe(firstBody)
      expect(options?.headers).toMatchObject({ 'X-Live-CSRF': 'csrf-token' })
      const request = JSON.parse(String(options?.body)) as LiveSeasonChatRequest
      return response({
        status: 'ok',
        chat: status(),
        receipt: {
          requestId: request.requestId,
          seasonId: 'season-1',
          day: 2,
          phase: 'social_1',
          targetId: 'lia',
          contextKey: getLiveSeasonContextKey(request.context),
          kind: 'chat',
          text: 'I remember our conversation.',
          effect: { warmth: 1, trust: 0, respect: 0, suspicion: 0 },
        },
      })
    })
    const restored = new LiveSeasonClient({
      fetchImpl: retryFetch,
      storage,
      enabled: () => true,
    })
    restored.onReceipt(received)
    restored.setScope('season-1', 2)
    await restored.refresh()
    await restored.retry()
    await restored.retry()
    expect(retryFetch).toHaveBeenCalledTimes(2)
    expect(received).toHaveBeenCalledTimes(1)
    expect(restored.getSnapshot().pending).toBeNull()
    expect(storage.contents.size).toBe(0)
  })

  it('automatically recovers one interrupted response using the original request body', async () => {
    const bodies: string[] = []
    const seenReceipt = vi.fn()
    const fetchImpl = vi.fn<typeof fetch>(async (url, options) => {
      if (String(url).startsWith('/live-season/session')) return response(status())
      bodies.push(String(options?.body))
      if (bodies.length === 1) throw new Error('connection lost after dispatch')
      const request = JSON.parse(bodies[0]) as LiveSeasonChatRequest
      const { seasonId, day, phase, actor } = request.context
      return response({
        status: 'ok',
        chat: status(),
        receipt: {
          requestId: request.requestId,
          seasonId,
          day,
          phase,
          targetId: actor.id,
          contextKey: getLiveSeasonContextKey(request.context),
          kind: request.kind,
          text: 'I heard you.',
          effect: { warmth: 0, trust: 0, respect: 0, suspicion: 0 },
        },
      })
    })
    const client = new LiveSeasonClient({ fetchImpl, enabled: () => true })
    client.onReceipt(seenReceipt)
    client.setScope('season-1', 2)
    await client.refresh()
    await client.send(context(), 'Do you want her to use Safety?')
    expect(bodies).toEqual([bodies[0], bodies[0]])
    expect(seenReceipt).toHaveBeenCalledTimes(1)
    expect(client.getSnapshot().pending).toBeNull()
  })

  it('does not publish a receipt or transcript returned for a different housemate', async () => {
    const seenReceipt = vi.fn()
    const driftedSession = status()
    driftedSession.messages = [
      {
        id: 'foreign-promise',
        requestId: 'private-reply',
        targetId: 'nova',
        role: 'assistant',
        text: 'Promise recorded.',
        day: 2,
        phase: 'social_1',
        kind: 'chat',
      },
    ]
    const fetchImpl = vi.fn<typeof fetch>(async (url, options) => {
      if (String(url).startsWith('/live-season/session')) return response(status())
      const request = JSON.parse(String(options?.body)) as LiveSeasonChatRequest
      return response({
        status: 'ok',
        chat: driftedSession,
        receipt: {
          requestId: request.requestId,
          seasonId: request.context.seasonId,
          day: request.context.day,
          phase: request.context.phase,
          targetId: 'nova',
          contextKey: getLiveSeasonContextKey(request.context),
          kind: 'chat',
          text: 'Promise recorded.',
          effect: { warmth: 0, trust: 0, respect: 0, suspicion: 0 },
          intent: { kind: 'vote_commitment', subjectId: 'kian' },
        },
      })
    })
    const client = new LiveSeasonClient({ fetchImpl, enabled: () => true })
    client.onReceipt(seenReceipt)
    client.setScope('season-1', 2)
    await client.refresh()
    await expect(client.send(context(), 'Yes', 'chat', 'private-reply')).rejects.toThrow(
      'stale_context'
    )
    expect(seenReceipt).not.toHaveBeenCalled()
    expect(client.getSnapshot().session?.messages).toEqual([])
    expect(client.getSnapshot().pending).toBeNull()
  })

  it('waits for the previous bootstrap before a new season GET and never restores old scope', async () => {
    let finishOld!: (value: Response) => void
    const fetchImpl = vi.fn<typeof fetch>((url) => {
      if (String(url).includes('season-1'))
        return new Promise((resolve) => {
          finishOld = resolve
        })
      return Promise.resolve(response(status('season-2')))
    })
    const client = new LiveSeasonClient({ fetchImpl, enabled: () => true })
    client.setScope('season-1', 2)
    const old = client.refresh()
    client.setScope('season-2', 1)
    const next = client.refresh()
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    finishOld(response(status('season-1')))
    await Promise.all([old, next])
    expect(client.getSnapshot().session?.seasonId).toBe('season-2')
    expect(fetchImpl).toHaveBeenCalledTimes(2)
  })

  it('does not replace a new day with the quota or transcript from an earlier request', async () => {
    let finishChat!: (value: Response) => void
    const fetchImpl = vi.fn<typeof fetch>((url) => {
      if (String(url).startsWith('/live-season/session')) return Promise.resolve(response(status()))
      return new Promise((resolve) => {
        finishChat = resolve
      })
    })
    const client = new LiveSeasonClient({ fetchImpl, enabled: () => true })
    client.setScope('season-1', 2)
    await client.refresh()
    const sending = client.send(context(), 'Hello')
    client.setScope('season-1', 3)
    await client.refresh()
    const prior = status()
    prior.limit.remainingReplies = 0
    finishChat(response({ status: 'ok', chat: prior }))
    await sending
    expect(client.getSnapshot().day).toBe(3)
    expect(client.getSnapshot().session?.limit.remainingReplies).toBe(30)
    expect(client.getSnapshot().pending).toBeNull()
  })

  it('refreshes a new day after old work settles so chat_in_flight cannot leave it blocked', async () => {
    let finishChat!: (value: Response) => void
    let providerPending = false
    const fetchImpl = vi.fn<typeof fetch>((url) => {
      if (String(url).startsWith('/live-season/session')) {
        const session = status()
        session.available = !providerPending
        if (providerPending) session.reason = 'chat_in_flight'
        return Promise.resolve(response(session))
      }
      providerPending = true
      return new Promise((resolve) => {
        finishChat = resolve
      })
    })
    const client = new LiveSeasonClient({ fetchImpl, enabled: () => true })
    client.setScope('season-1', 2)
    await client.refresh()
    const sending = client.send(context(), 'Hello')
    client.setScope('season-1', 3)
    await client.refresh()
    expect(client.getSnapshot().session?.reason).toBe('chat_in_flight')
    providerPending = false
    finishChat(response({ status: 'ok', chat: status() }))
    await sending
    expect(client.getSnapshot().day).toBe(3)
    expect(client.getSnapshot().session?.available).toBe(true)
    expect(client.getSnapshot().pending).toBeNull()
    expect(fetchImpl.mock.calls.filter(([url]) => url === '/live-season/chat')).toHaveLength(1)
  })

  it.each([
    [401, 'invalid_session'],
    [403, 'invalid_csrf'],
    [403, 'invalid_origin'],
    [415, 'invalid_content_type'],
    [422, 'invalid_command'],
  ] as const)(
    'clears a definite %s preflight rejection without treating it as lost provider work',
    async (httpStatus, reason) => {
      const storage = pendingStore()
      const fetchImpl = vi.fn<typeof fetch>(async (url) =>
        String(url).startsWith('/live-season/session')
          ? response(status())
          : response({ status: 'rejected', reason }, httpStatus)
      )
      const client = new LiveSeasonClient({ fetchImpl, storage, enabled: () => true })
      client.setScope('season-1', 2)
      await client.refresh()
      await expect(client.send(context(), 'Hello')).rejects.toThrow(reason)
      expect(client.getSnapshot().pending).toBeNull()
      expect(storage.contents.size).toBe(0)
      expect(client.getSnapshot().error).toBe(reason)
      if (reason === 'invalid_session' || reason === 'invalid_csrf')
        expect(client.getSnapshot().session).toBeNull()
      await client.retry()
      expect(fetchImpl).toHaveBeenCalledTimes(2)
    }
  )

  it.each([
    [500, 'service_unavailable'],
    [503, 'service_unavailable'],
    [422, 'unexpected_rejection'],
  ] as const)(
    'preserves the exact pending request after an uncertain %s response',
    async (httpStatus, reason) => {
      const storage = pendingStore()
      const fetchImpl = vi.fn<typeof fetch>(async (url) =>
        String(url).startsWith('/live-season/session')
          ? response(status())
          : response({ status: 'rejected', reason }, httpStatus)
      )
      const client = new LiveSeasonClient({ fetchImpl, storage, enabled: () => true })
      client.setScope('season-1', 2)
      await client.refresh()
      await expect(client.send(context(), 'Hello')).rejects.toThrow('network_unknown')
      expect(client.getSnapshot().pending?.text).toBe('Hello')
      expect(storage.contents.size).toBe(1)
    }
  )

  it('treats a persisted provider timeout as terminal and never automatically resends it', async () => {
    let turns = 0
    const fetchImpl = vi.fn<typeof fetch>(async (url) =>
      response(
        String(url).startsWith('/live-season/session')
          ? status()
          : turns++ === 0
            ? { status: 'fallback', reason: 'provider_result_unknown', chat: status() }
            : { status: 'ok', chat: status() }
      )
    )
    const client = new LiveSeasonClient({ fetchImpl, enabled: () => true })
    client.setScope('season-1', 2)
    await client.refresh()
    await expect(client.send(context(), 'Hello')).rejects.toThrow('provider_result_unknown')
    expect(client.getSnapshot().pending).toBeNull()
    expect(liveSeasonFallbackReason(client.getSnapshot(), 'season-1', 2)).toBeNull()
    await vi.waitFor(() => expect(client.getSnapshot().error).toBeNull())
    expect(fetchImpl.mock.calls.map(([url]) => String(url))).toEqual([
      '/live-season/session?seasonId=season-1&day=2',
      '/live-season/chat',
      '/live-season/session?seasonId=season-1&day=2',
    ])
    await client.send(context(), 'Still there?')
    expect(client.getSnapshot().error).toBeNull()
    expect(turns).toBe(2)
  })

  it('keeps a rejected request pending while another request is in flight', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async (url) =>
      response(
        String(url).startsWith('/live-season/session')
          ? status()
          : { status: 'rejected', reason: 'chat_in_flight', chat: status() }
      )
    )
    const client = new LiveSeasonClient({ fetchImpl, enabled: () => true })
    client.setScope('season-1', 2)
    await client.refresh()
    await expect(client.send(context(), 'Hello')).rejects.toThrow('chat_in_flight')
    expect(client.getSnapshot().pending?.text).toBe('Hello')
  })

  it('never stores or exposes a configured API key in the observable state', async () => {
    const storage = pendingStore()
    const fetchImpl = vi.fn<typeof fetch>(async (url) =>
      response(String(url).endsWith('/configure') ? { status: 'configured' } : status())
    )
    const client = new LiveSeasonClient({ fetchImpl, storage, enabled: () => true })
    client.setScope('season-1', 2)
    await client.refresh()
    const key = 'only-a-test-key-never-store-it'
    await client.configure('gemini', key)
    expect(fetchImpl.mock.calls[1][1]?.body).toBe(
      JSON.stringify({ provider: 'gemini', apiKey: key })
    )
    expect(JSON.stringify(client.getSnapshot())).not.toContain(key)
    expect([...storage.contents.values()].join('')).not.toContain(key)
    expect(client.getSnapshot().notice).toBe('configured')
  })

  it('applies the canonical receipt before subscribers can see generated action prose', async () => {
    const pendingContext = context()
    const session = status()
    session.messages = [
      {
        id: 'action-reply',
        requestId: 'action-request',
        targetId: 'lia',
        role: 'assistant',
        text: 'I agree to your proposal.',
        day: 2,
        phase: 'social_1',
        kind: 'chat',
      },
    ]
    const fetchImpl = vi.fn<typeof fetch>(async (url) =>
      response(
        String(url).startsWith('/live-season/session')
          ? status()
          : {
              status: 'ok',
              chat: session,
              receipt: {
                requestId: 'action-request',
                seasonId: 'season-1',
                day: 2,
                phase: 'social_1',
                targetId: 'lia',
                contextKey: getLiveSeasonContextKey(pendingContext),
                kind: 'chat',
                text: 'I agree to your proposal.',
                effect: { warmth: 0, trust: 0, respect: 0, suspicion: 0 },
                intent: { kind: 'social', actionId: 'protect' },
              },
            }
      )
    )
    const client = new LiveSeasonClient({ fetchImpl, enabled: () => true })
    client.setScope('season-1', 2)
    await client.refresh()
    let applied = false
    client.onReceipt((_receipt, request) => {
      expect(request.text).toBe('Can we protect each other?')
      expect(client.getSnapshot().session?.messages).toHaveLength(0)
      applied = true
    })
    client.subscribe(() => {
      if (client.getSnapshot().session?.messages.length) expect(applied).toBe(true)
    })
    await client.send(pendingContext, 'Can we protect each other?', 'chat', 'action-request')
    expect(applied).toBe(true)
  })
})

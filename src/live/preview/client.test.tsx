import { afterEach, describe, expect, it, vi } from 'vitest'
import { LivePreviewClient, previewErrorMessage } from './client'
import type { PreviewPendingRequest, PreviewSession } from './types'

const pendingKey = 'big-eye-live-preview-pending-v1'

function session(revision = 3): PreviewSession {
  return {
    view: {
      seasonId: 'local-preview-client-1',
      revision,
      controllerMode: 'LIVE_AI',
      day: 1,
      phase: 'social_1',
      socialWindow: { id: 'window-1', status: 'OPEN', weekendsEnabled: false },
      player: { id: 'human', resources: { energy: 20, influence: 100, info: 100 } },
      activeActorIds: ['human', 'lia'],
      nominations: {
        lohId: 'lia',
        nomineeIds: [],
        awaitingYourNominations: false,
        eligibleNomineeIds: [],
        requiredNomineeCount: 2,
        broadcasts: [],
      },
    },
    cast: [
      { id: 'human', name: 'You' },
      { id: 'lia', name: 'Lia', portraitUrl: '/assets/skins/lia_avatar.webp' },
    ],
    csrfToken: 'csrf-local-session',
    scenario: 'ai-loh',
    chat: { available: true, messages: [], readOnlyDialogue: true },
  }
}

function response(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

function storage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial))
  return {
    values,
    getItem: vi.fn((key: string) => values.get(key) ?? null),
    setItem: vi.fn((key: string, value: string) => {
      values.set(key, value)
    }),
    removeItem: vi.fn((key: string) => {
      values.delete(key)
    }),
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((settle) => {
    resolve = settle
  })
  return { promise, resolve }
}

async function initialized(initial = session()) {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(response(initial))
  const saved = storage({ profile: 'PROFILE_SENTINEL' })
  const client = new LivePreviewClient({ fetchImpl: fetcher, storage: saved })
  await client.refresh()
  return { client, fetcher, saved, initial }
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('local LIVE browser client', () => {
  it('calls the default browser fetch without binding it to the client instance', async () => {
    const receivers: unknown[] = []
    // Native browser functions can reject a foreign receiver. Ordinary vi.fn
    // responses and Node fetch do not exercise that boundary.
    const browserFetch = vi.fn(function (
      this: unknown,
      _input: RequestInfo | URL,
      _init?: RequestInit
    ) {
      receivers.push(this)
      if (this !== undefined && this !== window && this !== globalThis)
        throw new TypeError('Illegal invocation')
      return Promise.resolve(response(session()))
    })
    vi.stubGlobal('fetch', browserFetch)
    const client = new LivePreviewClient()

    await expect(client.refresh()).resolves.toBeUndefined()
    expect(receivers).not.toContain(client)
    expect(browserFetch).toHaveBeenCalledTimes(1)
    expect(browserFetch).toHaveBeenCalledWith(
      '/preview/session',
      expect.objectContaining({ method: 'GET', credentials: 'same-origin' })
    )
    expect(client.getSnapshot().session).toEqual(session())
    expect(client.getSnapshot().error).toBeNull()
  })

  it('initializes through GET only, without ambient commands, AI requests or profile writes', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(response(session()))
    const saved = storage({ profile: 'PROFILE_SENTINEL' })
    const client = new LivePreviewClient({ fetchImpl: fetcher, storage: saved })

    expect(fetcher).not.toHaveBeenCalled()
    await client.refresh()
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(fetcher).toHaveBeenCalledWith(
      '/preview/session',
      expect.objectContaining({ method: 'GET', credentials: 'same-origin', cache: 'no-store' })
    )
    expect(fetcher.mock.calls[0][1]).not.toHaveProperty('body')
    expect(client.getSnapshot()).toMatchObject({ busy: false, pending: null, error: null })
    expect(client.getSnapshot().session).toEqual(session())
    expect(saved.setItem).not.toHaveBeenCalled()
    expect([...saved.values.entries()]).toEqual([['profile', 'PROFILE_SENTINEL']])
  })

  it('sends same-origin CSRF and the current revision, then updates only from acknowledged views', async () => {
    const { client, fetcher } = await initialized()
    const result = deferred<Response>()
    const updated = session(4)
    updated.view.player.resources.energy = 17
    updated.view.phase = 'nominations'
    fetcher.mockReturnValueOnce(result.promise).mockResolvedValueOnce(response(updated))
    const before = client.getSnapshot().session

    const promise = client.command('act', {
      actorId: 'human',
      targetId: 'lia',
      actionId: 'SMALL_TALK',
      requestId: 'caller-cannot-reuse-an-unrelated-id',
      expectedRevision: 999,
    })
    expect(client.getSnapshot().busy).toBe(true)
    expect(client.getSnapshot().session).toBe(before)
    expect(fetcher.mock.calls[1][0]).toBe('/preview/command')
    expect(fetcher.mock.calls[1][1]).toMatchObject({
      method: 'POST',
      credentials: 'same-origin',
      cache: 'no-store',
      headers: {
        'Content-Type': 'application/json',
        'X-Live-Preview-Token': 'csrf-local-session',
      },
    })
    const sent = JSON.parse(String(fetcher.mock.calls[1][1]?.body))
    expect(sent).toEqual({
      seasonId: 'local-preview-client-1',
      operation: 'act',
      command: {
        actorId: 'human',
        targetId: 'lia',
        actionId: 'SMALL_TALK',
        requestId: expect.any(String),
        expectedRevision: 3,
      },
    })
    expect(sent.command.requestId).not.toBe('caller-cannot-reuse-an-unrelated-id')
    await expect(client.command('advance')).rejects.toThrow('previous request')
    await expect(client.send('lia', 'A second simultaneous intent')).rejects.toThrow(
      'previous request'
    )
    expect(fetcher).toHaveBeenCalledTimes(2)

    result.resolve(
      response({
        status: 'applied',
        view: updated.view,
        receipt: { requestId: sent.command.requestId, type: 'SOCIAL_ACTION_APPLIED' },
      })
    )
    await promise
    expect(client.getSnapshot().session?.view).toEqual(updated.view)
    expect(client.getSnapshot()).toMatchObject({ busy: false, pending: null, error: null })
    expect(fetcher.mock.calls.map(([path]) => path)).toEqual([
      '/preview/session',
      '/preview/command',
      '/preview/session',
    ])
  })

  it('retains the exact request on an unknown transport outcome, even if caller selections change', async () => {
    const { client, fetcher, saved } = await initialized()
    fetcher.mockRejectedValueOnce(new TypeError('Connection interrupted'))
    const nomineeIds = ['lia', 'rae']
    await expect(client.command('nominate', { nomineeIds })).rejects.toThrow('network_unknown')
    const originalBody = String(fetcher.mock.calls[1][1]?.body)
    const originalPending = saved.values.get(pendingKey)
    expect(client.getSnapshot()).toMatchObject({
      busy: false,
      error: previewErrorMessage('network_unknown'),
    })
    expect(client.getSnapshot().pending).not.toBeNull()

    nomineeIds[0] = 'finn'
    await expect(client.command('advance')).rejects.toThrow('previous request')
    await expect(client.configure('NEVER_SEND_WHILE_PENDING')).rejects.toThrow('previous request')
    expect(fetcher).toHaveBeenCalledTimes(2)
    expect(saved.values.get(pendingKey)).toBe(originalPending)

    const updated = session(4)
    fetcher
      .mockResolvedValueOnce(response({ status: 'replayed', view: updated.view }))
      .mockResolvedValueOnce(response(updated))
    await client.retry()
    expect(String(fetcher.mock.calls[2][1]?.body)).toBe(originalBody)
    expect(client.getSnapshot().pending).toBeNull()
    expect(saved.values.has(pendingKey)).toBe(false)
    await client.retry()
    expect(fetcher).toHaveBeenCalledTimes(4)
  })

  it('does not replace an acknowledged newer revision with a slower earlier GET response', async () => {
    const { client, fetcher } = await initialized()
    const slowRead = deferred<Response>()
    fetcher.mockReturnValueOnce(slowRead.promise)
    const refresh = client.refresh()
    const confirmed = session(4)
    confirmed.view.phase = 'nominations'
    fetcher
      .mockResolvedValueOnce(response({ status: 'applied', view: confirmed.view }))
      .mockResolvedValueOnce(response(confirmed))

    await client.command('closeWindow')
    expect(client.getSnapshot().session?.view).toEqual(confirmed.view)
    slowRead.resolve(response(session(3)))
    await refresh
    expect(client.getSnapshot().session?.view).toEqual(confirmed.view)
    expect(client.getSnapshot().pending).toBeNull()
    expect(fetcher).toHaveBeenCalledTimes(4)
  })

  it('does not restore the previous season when its older GET completes after a new season starts', async () => {
    const { client, fetcher } = await initialized()
    const slowRead = deferred<Response>()
    fetcher.mockReturnValueOnce(slowRead.promise)
    const refresh = client.refresh()
    const fresh = session(0)
    fresh.view.seasonId = 'local-preview-client-2'
    fresh.scenario = 'human-loh'
    fresh.view.nominations!.lohId = 'human'
    fetcher.mockResolvedValueOnce(response(fresh))

    await client.newSeason('human-loh')
    expect(client.getSnapshot().session).toEqual(fresh)
    slowRead.resolve(response(session(3)))
    await refresh
    expect(client.getSnapshot().session).toEqual(fresh)
    expect(client.getSnapshot()).toMatchObject({ busy: false, pending: null, error: null })
    expect(fetcher.mock.calls.map(([path]) => path)).toEqual([
      '/preview/session',
      '/preview/session',
      '/preview/new',
    ])
    expect(fetcher.mock.calls[2][1]?.body).toBe(JSON.stringify({ scenario: 'human-loh' }))
  })

  it.each(['invalid-json', 'unknown-status'] as const)(
    'rejects %s without clearing the exact pending chat or claiming delivery',
    async (failure) => {
      const { client, fetcher, saved } = await initialized()
      fetcher.mockResolvedValueOnce(
        failure === 'invalid-json'
          ? new Response('{not json', { status: 502 })
          : response({ status: 'unrecognized-response' })
      )
      const draft = 'Как се чувстваш днес?'
      await expect(client.send('lia', draft)).rejects.toThrow('network_unknown')

      expect(client.getSnapshot().session?.chat.messages).toEqual([])
      expect(client.getSnapshot().pending).toMatchObject({
        kind: 'chat',
        body: {
          seasonId: 'local-preview-client-1',
          requestId: expect.any(String),
          expectedRevision: 3,
          targetId: 'lia',
          text: draft,
        },
      })
      expect(saved.values.get(pendingKey)).toContain(draft)
      expect(client.getSnapshot().busy).toBe(false)
      expect(fetcher).toHaveBeenCalledTimes(2)
    }
  )

  it('rejects a stale command for the caller and refreshes the server view without resubmitting', async () => {
    const { client, fetcher } = await initialized()
    const current = session(8)
    current.view.player.resources.energy = 11
    fetcher
      .mockResolvedValueOnce(response({ status: 'rejected', reason: 'stale_revision' }, 409))
      .mockResolvedValueOnce(response(current))

    await expect(
      client.command('act', { actionId: 'SMALL_TALK', targetId: 'lia' })
    ).rejects.toThrow('stale_revision')
    expect(client.getSnapshot()).toMatchObject({
      pending: null,
      busy: false,
      error: previewErrorMessage('stale_revision'),
    })
    expect(client.getSnapshot().session?.view).toEqual(current.view)
    expect(fetcher.mock.calls.map(([path]) => path)).toEqual([
      '/preview/session',
      '/preview/command',
      '/preview/session',
    ])
  })

  it.each(['illegal_action', 'provider_result_unknown'])(
    'propagates %s so the UI retains its draft, without inventing a chat reply or retrying',
    async (reason) => {
      const { client, fetcher, saved } = await initialized()
      fetcher.mockResolvedValueOnce(response({ status: 'rejected', reason }, 422))

      await expect(client.send('lia', 'Keep this draft when rejected')).rejects.toThrow(reason)
      expect(client.getSnapshot()).toMatchObject({
        busy: false,
        pending: null,
        error: previewErrorMessage(reason),
      })
      expect(client.getSnapshot().session?.chat.messages).toEqual([])
      expect(saved.values.has(pendingKey)).toBe(false)
      await client.retry()
      expect(fetcher).toHaveBeenCalledTimes(2)
    }
  )

  it('keeps restored pending intent on GET refresh and replays only after an explicit retry', async () => {
    const pending: PreviewPendingRequest = {
      kind: 'chat',
      body: {
        seasonId: 'local-preview-client-1',
        requestId: 'original-chat-request',
        expectedRevision: 2,
        targetId: 'lia',
        text: 'Original request before refresh',
      },
    }
    const saved = storage({ [pendingKey]: JSON.stringify(pending) })
    const current = session(3)
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(response(current))
    const client = new LivePreviewClient({ fetchImpl: fetcher, storage: saved })
    expect(fetcher).not.toHaveBeenCalled()
    await client.refresh()
    expect(client.getSnapshot().pending).toEqual(pending)
    expect(fetcher.mock.calls.map(([path]) => path)).toEqual(['/preview/session'])

    const chat = {
      ...current.chat,
      messages: [
        {
          id: 'acknowledged-reply',
          role: 'assistant',
          targetId: 'lia',
          text: 'The already recorded reply.',
        },
      ],
    }
    fetcher.mockResolvedValueOnce(response({ status: 'replayed', view: current.view, chat }))
    await client.retry()
    expect(String(fetcher.mock.calls[1][1]?.body)).toBe(JSON.stringify(pending.body))
    expect(client.getSnapshot().session?.chat.messages).toEqual(chat.messages)
    expect(client.getSnapshot().pending).toBeNull()
    await client.retry()
    expect(fetcher).toHaveBeenCalledTimes(2)
  })

  it('drops another-season pending intent after a read without posting it into the new season', async () => {
    const saved = storage({
      [pendingKey]: JSON.stringify({
        kind: 'command',
        body: {
          seasonId: 'previous-season',
          operation: 'advance',
          command: { requestId: 'old-intent', expectedRevision: 5 },
        },
      }),
    })
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(response(session()))
    const client = new LivePreviewClient({ fetchImpl: fetcher, storage: saved })

    await client.refresh()
    await client.retry()
    expect(client.getSnapshot().pending).toBeNull()
    expect(saved.values.has(pendingKey)).toBe(false)
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(fetcher.mock.calls[0][0]).toBe('/preview/session')
  })

  it.each(['openai', 'gemini'] as const)(
    'configures %s only on explicit intent and never stores its key or sends chat',
    async (provider) => {
      const { client, fetcher, saved } = await initialized()
      const result = deferred<Response>()
      const configured = session()
      configured.chat = { available: true, verified: false, provider, messages: [] }
      fetcher.mockReturnValueOnce(result.promise).mockResolvedValueOnce(response(configured))
      const key = 'TEST_KEY_SENTINEL_NOT_A_REAL_CREDENTIAL'
      const snapshots: string[] = []
      client.subscribe(() => snapshots.push(JSON.stringify(client.getSnapshot())))

      const promise =
        provider === 'openai' ? client.configure(key) : client.configure(key, provider)
      expect(fetcher.mock.calls[1]).toEqual([
        '/preview/chat/configure',
        expect.objectContaining({
          method: 'POST',
          credentials: 'same-origin',
          headers: {
            'Content-Type': 'application/json',
            'X-Live-Preview-Token': 'csrf-local-session',
          },
          body: JSON.stringify({ provider, apiKey: key }),
        }),
      ])
      expect(client.getSnapshot()).toMatchObject({ busy: true, pending: null })
      result.resolve(response({ status: 'configured' }))
      await promise

      expect(snapshots.join('\n')).not.toContain(key)
      expect(JSON.stringify([...saved.values.entries()])).not.toContain(key)
      expect(saved.setItem).not.toHaveBeenCalled()
      expect(client.getSnapshot().session?.chat).toEqual(configured.chat)
      expect(fetcher.mock.calls.map(([path]) => path)).toEqual([
        '/preview/session',
        '/preview/chat/configure',
        '/preview/session',
      ])
    }
  )

  it('does not turn a confirmed command into an unknown or retriable intent when its refresh fails', async () => {
    const { client, fetcher } = await initialized()
    const confirmed = session(4)
    confirmed.view.phase = 'nominations'
    fetcher
      .mockResolvedValueOnce(response({ status: 'applied', view: confirmed.view }))
      .mockRejectedValueOnce(new TypeError('Refresh connection interrupted'))

    await expect(client.command('closeWindow')).resolves.toBeUndefined()
    expect(client.getSnapshot()).toMatchObject({
      busy: false,
      pending: null,
      notice: 'Решението е записано.',
      error: previewErrorMessage('preview_unavailable'),
    })
    expect(client.getSnapshot().session?.view).toEqual(confirmed.view)
    await client.retry()
    expect(fetcher).toHaveBeenCalledTimes(3)
  })
})

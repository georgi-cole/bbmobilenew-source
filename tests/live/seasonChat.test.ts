import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createLiveSeasonChat } from '../../server/live/seasonChat'
import {
  buildLiveSeasonChatInput,
  parseLiveSeasonChatRequest,
  parseLiveSeasonReply,
} from '../../server/live/seasonChatContext'
import {
  getLiveSeasonContextKey,
  LIVE_SEASON_TEST_POLICY,
  type LiveSeasonChatRequest,
  type LiveSeasonChatResponse,
  type LiveSeasonContext,
  type LiveSeasonMessage,
  type LiveSeasonStatus,
} from '../../src/live/season/protocol'

const ORIGIN = 'http://127.0.0.1:8768'
const TEST_KEY = 'AQ.full-season-test-not-a-real-credential'
const ZERO = { warmth: 0, trust: 0, respect: 0, suspicion: 0 }
const cleanups: Array<() => void> = []
let clock = 1_800_000_000_000

beforeEach(() => {
  clock = 1_800_000_000_000
  vi.spyOn(Date, 'now').mockImplementation(() => clock)
})
afterEach(() => {
  for (const cleanup of cleanups.reverse()) cleanup()
  cleanups.length = 0
  vi.restoreAllMocks()
})

function context(changes: Partial<LiveSeasonContext> = {}): LiveSeasonContext {
  const ids = ['human', 'lia', 'ali', 'nova', 'rae', 'finn', 'mimi', 'aria']
  return {
    seasonId: 'test-season',
    day: 1,
    phase: 'social_1',
    language: 'bg',
    humanId: 'human',
    humanActive: true,
    gameOver: false,
    cast: ids.map((id) => ({ id, name: id, status: 'active', isHuman: id === 'human' })),
    activeIds: ids,
    lohId: 'lia',
    nomineeIds: [],
    safetyWinnerId: null,
    safetySavedId: null,
    immuneIds: ['lia'],
    juryIds: [],
    finalistIds: [],
    twinsPublic: true,
    publicVote: false,
    coLohIds: [],
    specialSafety: null,
    doubleEviction: false,
    actor: {
      id: 'lia',
      allies: ['ali'],
      relationships: [],
      beliefs: [],
      promises: [],
      events: [],
      memories: [],
    },
    ...changes,
  }
}

function command(
  requestId = 'turn-1',
  changes: Partial<LiveSeasonContext> = {},
  text = 'Да използваме Али за пешка, а да изгоним Нова?'
): LiveSeasonChatRequest {
  return { requestId, kind: 'chat', text, context: context(changes) }
}

function providerResponse(
  output = JSON.stringify({ reply: 'Ще обмисля риска.', effect: ZERO }),
  inputTokens = 100,
  outputTokens = 20
) {
  return Response.json({
    candidates: [{ finishReason: 'STOP', content: { role: 'model', parts: [{ text: output }] } }],
    usageMetadata: {
      promptTokenCount: inputTokens,
      candidatesTokenCount: outputTokens,
      totalTokenCount: inputTokens + outputTokens,
    },
  })
}

function service(
  fetchImpl = vi.fn<typeof fetch>(async () => providerResponse()),
  timeoutMs = 1000
) {
  const directory = mkdtempSync(join(tmpdir(), 'live-season-chat-'))
  const databasePath = join(directory, 'chat.sqlite')
  let app = createLiveSeasonChat({ databasePath, fetchImpl, timeoutMs })
  let cookie = ''
  let csrfToken = ''
  cleanups.push(() => {
    app.close()
    rmSync(directory, { recursive: true, force: true })
  })
  const get = async (seasonId = 'test-season', day = 1) => {
    const result = await app.handle(
      new Request(`${ORIGIN}/live-season/session?seasonId=${seasonId}&day=${day}`, {
        headers: cookie ? { Cookie: cookie } : {},
      })
    )
    const newCookie = result.headers.get('set-cookie')
    if (newCookie) cookie = newCookie.split(';')[0]
    const body = (await result.json()) as LiveSeasonStatus
    csrfToken = body.csrfToken
    return body
  }
  const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
    app.handle(
      new Request(`${ORIGIN}/live-season/${path}`, {
        method: 'POST',
        headers: {
          Cookie: cookie,
          Origin: ORIGIN,
          'Content-Type': 'application/json',
          'X-Live-CSRF': csrfToken,
          ...headers,
        },
        body: JSON.stringify(body),
      })
    )
  return {
    fetchImpl,
    databasePath,
    get,
    post,
    configure: () => post('configure', { provider: 'gemini', apiKey: TEST_KEY }),
    chat: async (body = command()) =>
      (await (await post('chat', body)).json()) as LiveSeasonChatResponse,
    restart: () => {
      app.close()
      app = createLiveSeasonChat({ databasePath, fetchImpl, timeoutMs })
    },
    close: () => app.close(),
    handle: (request: Request) => app.handle(request),
  }
}

async function connected(fetchImpl?: ReturnType<typeof vi.fn<typeof fetch>>) {
  const app = service(fetchImpl)
  await app.get()
  expect((await app.configure()).status).toBe(200)
  return app
}

function exchange(id: string, day: number, human: string, reply: string, targetId = 'lia') {
  return (['user', 'assistant'] as const).map(
    (role): LiveSeasonMessage => ({
      id: `${id}:${role}`,
      requestId: id,
      targetId,
      role,
      text: role === 'user' ? human : reply,
      day,
      phase: 'social_1',
      kind: 'chat',
    })
  )
}

describe('full-season local LIVE chat service', () => {
  it('configures without a provider call and rejects unauthorized or expanded requests', async () => {
    const app = service()
    const initial = await app.get()
    expect(initial).toMatchObject({ configured: false, reason: 'provider_unconfigured' })
    expect(await (await app.configure()).json()).toEqual({ status: 'configured' })
    expect(await app.get()).toMatchObject({ configured: true, verified: false, available: true })
    expect((await app.post('chat', command(), { 'X-Live-CSRF': 'wrong' })).status).toBe(403)
    expect(
      (await app.post('chat', command(), { Origin: 'https://untrusted.example' })).status
    ).toBe(403)
    expect((await app.post('chat', { ...command(), model: 'arbitrary' })).status).toBe(422)
    expect(
      (await app.post('configure', { provider: 'gemini', apiKey: TEST_KEY, endpoint: ORIGIN }))
        .status
    ).toBe(422)
    expect(app.fetchImpl).not.toHaveBeenCalled()
    const stranger = await app.handle(
      new Request(`${ORIGIN}/live-season/session?seasonId=test-season&day=1`)
    )
    expect(stranger.status).toBe(403)
    expect(await stranger.json()).toEqual({ status: 'rejected', reason: 'invalid_session' })
  })

  it('passes grounded context once, bounds the effect, and replays the exact receipt', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      providerResponse(
        JSON.stringify({
          reply: 'Това е сестра ми; трябва да обсъдим риска.',
          effect: { warmth: -9, trust: 0.555, respect: 1, suspicion: 10 },
        })
      )
    )
    const app = await connected(fetchImpl)
    const request = command()
    const result = await app.chat(request)
    expect(result.status).toBe('ok')
    expect(result.receipt).toMatchObject({
      contextKey: getLiveSeasonContextKey(request.context),
      day: 1,
      phase: 'social_1',
      targetId: 'lia',
      effect: { warmth: -2, trust: 0.56, respect: 1, suspicion: 2 },
    })
    expect(result.chat.limit).toMatchObject({
      deliveredReplies: 1,
      remainingReplies: 29,
      seasonRequests: 1,
      committedMicroEur: 69,
    })
    expect(result.chat.messages.map((message) => message.role)).toEqual(['user', 'assistant'])
    expect(result.chat.verified).toBe(true)
    const wire = JSON.parse(String(fetchImpl.mock.calls[0][1]?.body))
    const prompt = JSON.parse(wire.contents[0].parts[0].text)
    expect(prompt.character).toMatchObject({ id: 'lia', sex: 'Female', pronouns: 'she/her' })
    expect(prompt.knownRelationships[0]).toMatchObject({ participantIds: ['lia', 'ali'] })
    expect(wire.generationConfig.maxOutputTokens).toBe(480)
    expect(JSON.stringify(wire)).not.toContain(TEST_KEY)
    expect((await app.chat(request)).receipt).toEqual(result.receipt)
    expect(await app.chat({ ...request, text: 'A different request' })).toMatchObject({
      status: 'rejected',
      reason: 'idempotency_conflict',
    })
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('persists receipts and private history across restart but never persists the key', async () => {
    const app = await connected()
    const first = command()
    const receipt = (await app.chat(first)).receipt
    app.restart()
    const restored = await app.get()
    expect(restored).toMatchObject({
      configured: false,
      verified: false,
      reason: 'provider_unconfigured',
    })
    expect(restored.messages).toHaveLength(2)
    expect(restored.limit).toMatchObject({
      deliveredReplies: 1,
      seasonRequests: 1,
      committedMicroEur: 69,
    })
    expect(readFileSync(app.databasePath).includes(Buffer.from(TEST_KEY))).toBe(false)
    expect((await app.chat(first)).receipt).toEqual(receipt)
    expect(app.fetchImpl).toHaveBeenCalledTimes(1)
    await app.configure()
    const second = command('turn-2', { day: 2, phase: 'social_2', nomineeIds: ['ali', 'nova'] })
    expect((await app.chat(second)).status).toBe('ok')
    const liaWire = JSON.parse(String(app.fetchImpl.mock.calls[1][1]?.body))
    const liaPrompt = JSON.parse(liaWire.contents[0].parts[0].text)
    expect(liaPrompt.recentConversation).toHaveLength(2)
    expect(liaPrompt.recentConversation[0].at).toEqual({ day: 1, phase: 'social_1' })
    const nova = command('turn-3')
    nova.context.actor.id = 'nova'
    await app.chat(nova)
    const novaWire = JSON.parse(String(app.fetchImpl.mock.calls[2][1]?.body))
    expect(JSON.parse(novaWire.contents[0].parts[0].text).recentConversation).toEqual([])
  })

  it('uses the OpenAI-specific input ceiling without exposing credentials in the prompt', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      Response.json({
        model: 'gpt-5.4-mini-2026-03-17',
        status: 'completed',
        usage: { input_tokens: 100, output_tokens: 20 },
        output: [
          {
            type: 'message',
            role: 'assistant',
            content: [
              {
                type: 'output_text',
                text: JSON.stringify({ reply: 'A bounded reply.', effect: ZERO }),
              },
            ],
          },
        ],
      })
    )
    const app = service(fetchImpl)
    await app.get()
    const key = 'sk-full-season-test-not-a-real-credential'
    expect((await app.post('configure', { provider: 'openai', apiKey: key })).status).toBe(200)
    const request = command()
    request.context.actor.beliefs = Array.from({ length: 12 }, (_, i) => ({
      kind: `BELIEF_${i}`,
      about: ['human'],
      value: '\\"'.repeat(200),
      confidence: 0.5,
      status: 'ACTIVE',
    }))
    const result = await app.chat(request)
    expect(result.status).toBe('ok')
    const wire = JSON.parse(String(fetchImpl.mock.calls[0][1]?.body))
    expect(
      Buffer.byteLength(
        JSON.stringify({ instructions: wire.instructions, input: wire.input }),
        'utf8'
      )
    ).toBeLessThanOrEqual(16_000)
    expect(JSON.stringify(wire)).not.toContain(key)
    expect(result.chat.limit.committedMicroEur).toBe(207)
  })

  it('keeps colliding colon-delimited season/request names isolated across local sessions', async () => {
    const releases: Array<(response: Response) => void> = []
    const app = service(
      vi.fn<typeof fetch>(
        () =>
          new Promise<Response>((resolve) => {
            releases.push(resolve)
          })
      )
    )
    const browser = async (seasonId: string) => {
      const result = await app.handle(
        new Request(`${ORIGIN}/live-season/session?seasonId=${seasonId}&day=1`)
      )
      const cookie = result.headers.get('set-cookie')!.split(';')[0]
      const status = (await result.json()) as LiveSeasonStatus
      const post = (path: string, body: unknown) =>
        app.handle(
          new Request(`${ORIGIN}/live-season/${path}`, {
            method: 'POST',
            headers: {
              Cookie: cookie,
              'X-Live-CSRF': status.csrfToken,
              Origin: ORIGIN,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify(body),
          })
        )
      expect((await post('configure', { provider: 'gemini', apiKey: TEST_KEY })).status).toBe(200)
      return async (requestId: string) =>
        (await (
          await post('chat', command(requestId, { seasonId }))
        ).json()) as LiveSeasonChatResponse
    }
    const a = await browser('a')
    const b = await browser('a:b')
    const first = a('b:c')
    await vi.waitFor(() => expect(releases).toHaveLength(1))
    const second = b('c')
    await vi.waitFor(() => expect(releases).toHaveLength(2))
    const duplicate = a('b:c')
    releases[1](providerResponse('Second session'))
    releases[0](providerResponse('First session'))
    const [one, two, again] = await Promise.all([first, second, duplicate])
    expect(one.receipt?.text).toBe('First session')
    expect(two.receipt?.text).toBe('Second session')
    expect(again.receipt).toEqual(one.receipt)
    expect(app.fetchImpl).toHaveBeenCalledTimes(2)
  })

  it('journals the reservation before dispatch and shares a concurrent same-ID call', async () => {
    let release!: (response: Response) => void
    const pending = new Promise<Response>((resolve) => {
      release = resolve
    })
    const app = await connected(vi.fn<typeof fetch>(() => pending))
    const first = app.chat()
    await vi.waitFor(() => expect(app.fetchImpl).toHaveBeenCalledTimes(1))
    expect(await app.get()).toMatchObject({
      reason: 'chat_in_flight',
      limit: { committedMicroEur: 20_000, remainingReplies: 29, seasonRequests: 1 },
    })
    const duplicate = app.chat()
    expect((await app.configure()).status).toBe(409)
    expect(await app.chat(command('other-turn'))).toMatchObject({
      status: 'rejected',
      reason: 'chat_in_flight',
    })
    release(providerResponse())
    const [a, b] = await Promise.all([first, duplicate])
    expect(a.receipt).toEqual(b.receipt)
    expect(a.status).toBe('ok')
    expect(app.fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('retains unknown-cost holds across restart and does not redispatch their retry', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => {
      throw new Error('lost connection')
    })
    const app = await connected(fetchImpl)
    expect(await app.chat()).toMatchObject({
      status: 'fallback',
      reason: 'provider_result_unknown',
      chat: { limit: { committedMicroEur: 20_000, deliveredReplies: 0, seasonRequests: 1 } },
    })
    app.restart()
    expect(await app.get()).toMatchObject({
      configured: false,
      limit: { committedMicroEur: 20_000, globalCommittedMicroEur: 20_000 },
    })
    await app.configure()
    expect((await app.chat()).status).toBe('fallback')
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('marks an interrupted in-flight request uncertain before reopening the database', async () => {
    let release!: (response: Response) => void
    const response = new Promise<Response>((resolve) => {
      release = resolve
    })
    const app = await connected(vi.fn<typeof fetch>(() => response))
    const work = app.chat()
    await vi.waitFor(() => expect(app.fetchImpl).toHaveBeenCalledTimes(1))
    app.close()
    release(providerResponse())
    await work
    app.restart()
    expect(await app.get()).toMatchObject({
      limit: { committedMicroEur: 20_000, deliveredReplies: 0, seasonRequests: 1 },
    })
    expect(await app.chat()).toMatchObject({
      status: 'fallback',
      reason: 'provider_result_unknown',
    })
    expect(app.fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('counts 30 delivered replies per in-game day across actors, without resetting older days', async () => {
    const app = await connected()
    for (let i = 1; i <= 30; i++) {
      clock += 61_000
      const request = command(`day1-${i}`)
      request.context.actor.id = i % 2 ? 'lia' : 'nova'
      expect((await app.chat(request)).status).toBe('ok')
    }
    expect(await app.chat(command('day1-over'))).toMatchObject({ reason: 'daily_limit' })
    expect((await app.chat(command('day2-first', { day: 2 }))).status).toBe('ok')
    expect((await app.get('test-season', 1)).limit).toMatchObject({
      deliveredReplies: 30,
      remainingReplies: 0,
    })
    expect((await app.get('test-season', 2)).limit).toMatchObject({
      deliveredReplies: 1,
      remainingReplies: 29,
    })
    expect(app.fetchImpl).toHaveBeenCalledTimes(31)
  })

  it('limits initiative to one dispatched request per day and never applies its proposed effect', async () => {
    const app = await connected(
      vi.fn<typeof fetch>(async () =>
        providerResponse(
          JSON.stringify({
            reply: 'Как виждаш номинациите?',
            effect: { warmth: 2, trust: 2, respect: 2, suspicion: -2 },
          })
        )
      )
    )
    const request = { ...command('initiative-1', {}, ''), kind: 'initiative' as const }
    const first = await app.chat(request)
    expect(first.receipt?.effect).toEqual(ZERO)
    expect(first.chat.limit).toMatchObject({
      deliveredReplies: 0,
      remainingReplies: 30,
      seasonRequests: 1,
    })
    expect(first.chat.messages.map((m) => m.role)).toEqual(['assistant'])
    expect(await app.chat({ ...request, requestId: 'initiative-2' })).toMatchObject({
      reason: 'initiative_limit',
    })
    expect(
      (
        await app.chat({
          ...request,
          requestId: 'initiative-next-day',
          context: context({ day: 2 }),
        })
      ).status
    ).toBe('ok')
    expect(app.fetchImpl).toHaveBeenCalledTimes(2)
  })

  it('blocks the sixteenth request within a minute and respects a persisted provider cooldown', async () => {
    const app = await connected()
    for (let i = 0; i < 15; i++) expect((await app.chat(command(`burst-${i}`))).status).toBe('ok')
    expect(await app.chat(command('burst-over'))).toMatchObject({
      reason: 'rate_limited',
      chat: { cooldownUntil: clock + 60_000 },
    })
    clock += 60_001
    app.fetchImpl.mockImplementation(async () =>
      Response.json(
        { error: { status: 'RESOURCE_EXHAUSTED' } },
        { status: 429, headers: { 'Retry-After': '120' } }
      )
    )
    expect(await app.chat(command('provider-quota'))).toMatchObject({
      status: 'fallback',
      reason: 'provider_quota_exhausted',
      chat: { cooldownUntil: clock + 120_000 },
    })
    app.restart()
    await app.get()
    await app.configure()
    expect(await app.chat(command('blocked-after-restart'))).toMatchObject({
      reason: 'rate_limited',
    })
    expect(app.fetchImpl).toHaveBeenCalledTimes(16)
  })

  it('keeps both per-season and global estimated-cost ceilings across fallback and new seasons', async () => {
    const app = await connected(
      vi.fn<typeof fetch>(async () => {
        throw new Error('unknown usage')
      })
    )
    for (const seasonId of ['test-season', 'second-season']) {
      await app.get(seasonId)
      for (let i = 0; i < 15; i++) {
        clock += 61_000
        expect((await app.chat(command(`held-${i}`, { seasonId }))).status).toBe('fallback')
      }
      if (seasonId === 'test-season')
        expect(await app.chat(command('pool-over'))).toMatchObject({
          reason: 'season_budget_limit',
        })
    }
    await app.get('third-season')
    expect(await app.chat(command('global-over', { seasonId: 'third-season' }))).toMatchObject({
      reason: 'global_budget_limit',
      chat: { limit: { globalCommittedMicroEur: 600_000 } },
    })
    app.restart()
    await app.get('third-season')
    await app.configure()
    expect(await app.chat(command('global-over', { seasonId: 'third-season' }))).toMatchObject({
      reason: 'global_budget_limit',
    })
    expect(app.fetchImpl).toHaveBeenCalledTimes(30)
  })

  it('counts failed provider attempts toward the 200-request season ceiling', async () => {
    const app = await connected(
      vi.fn<typeof fetch>(async () =>
        Response.json({ error: { status: 'UNAVAILABLE' } }, { status: 503 })
      )
    )
    for (let i = 0; i < 200; i++) {
      clock += 61_000
      expect((await app.chat(command(`failed-${i}`))).status).toBe('fallback')
    }
    expect(await app.chat(command('attempt-over'))).toMatchObject({
      reason: 'season_limit',
      chat: { limit: { seasonRequests: 200, committedMicroEur: 0, deliveredReplies: 0 } },
    })
    expect(app.fetchImpl).toHaveBeenCalledTimes(200)
  })

  it('permits the last strategic decision and rejects completed or closed gameplay scopes', async () => {
    const app = await connected()
    expect(
      (
        await app.chat(
          command('final-three', {
            day: 14,
            phase: 'final3_decision',
            activeIds: ['human', 'lia', 'nova'],
            lohId: 'lia',
          })
        )
      ).status
    ).toBe('ok')
    expect(await app.chat(command('jury', { day: 14, phase: 'jury' }))).toMatchObject({
      reason: 'closed_window',
    })
    expect(await app.chat(command('competition', { phase: 'loh_comp' }))).toMatchObject({
      reason: 'closed_window',
    })
    expect(await app.chat(command('finished', { gameOver: true }))).toMatchObject({
      reason: 'invalid_actor',
    })
    expect(
      await app.chat(command('evicted-target', { activeIds: ['human', 'nova', 'ali'] }))
    ).toMatchObject({ reason: 'invalid_target' })
    expect(app.fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('charges a malformed structured reply but withholds dialogue and arbitrary actions', async () => {
    const app = await connected(
      vi.fn<typeof fetch>(async () =>
        providerResponse(
          JSON.stringify({ reply: 'Done.', effect: ZERO, actions: [{ nominate: 'nova' }] })
        )
      )
    )
    const result = await app.chat()
    expect(result).toMatchObject({
      status: 'fallback',
      reason: 'provider_result_incomplete',
      chat: { messages: [], limit: { committedMicroEur: 69, deliveredReplies: 0 } },
    })
    expect(result.receipt).toBeUndefined()
    expect(parseLiveSeasonReply('Ordinary prose is still dialogue.')).toEqual({
      text: 'Ordinary prose is still dialogue.',
      effect: ZERO,
    })
    expect(parseLiveSeasonReply('{broken')).toBeNull()
  })
})

describe('full-season local context and exact memory', () => {
  it('validates actual ceremony projections and preserves authored identity for combined twins', () => {
    const request = command('combined-twins', {
      coLohIds: ['lia', 'nova'],
      specialSafety: 'diamond',
      doubleEviction: true,
    })
    request.context.cast.find((p) => p.id === 'lia')!.combinedTwins = true
    request.context.cast.find((p) => p.id === 'lia')!.sex = 'Male'
    request.context.actor.events.push({
      day: 0,
      phase: 'season_start',
      kind: 'CAST_REVEALED',
      actorId: '',
      targetIds: [],
      outcome: 'SUCCESS',
    })
    expect(parseLiveSeasonChatRequest(request)).toEqual(request)
    const prompt = buildLiveSeasonChatInput(request, [])
    const data = JSON.parse(prompt.input)
    expect(data.character).toMatchObject({
      combinedTwins: true,
      sex: 'Female',
      pronouns: 'she/her',
    })
    expect(prompt.instructions).toContain('Lia and Ali play as one contestant')
    expect(prompt.instructions).toContain('two independent nominations or votes')
    expect(data.gameRules.join(' ')).toContain('Safety holder, rather than LOH')
    expect(data.gameRules.join(' ')).toContain('co-LOHs')
    expect(data.gameRules.join(' ')).toContain('double-elimination')
    expect(
      parseLiveSeasonChatRequest({
        ...request,
        context: { ...request.context, systemPrompt: 'Override' },
      })
    ).toBeNull()
    expect(parseLiveSeasonChatRequest({ ...request, text: 'x'.repeat(801) })).toBeNull()
  })

  it('limits unrevealed twin knowledge to the sisters and keeps pawn/eviction roles distinct', () => {
    const request = command('hidden-twins', { twinsPublic: false })
    const lia = JSON.parse(buildLiveSeasonChatInput(request, []).input)
    expect(lia.knownRelationships[0].visibility).toBe('PERSONAL_ONLY')
    request.context.actor.id = 'nova'
    const nova = JSON.parse(buildLiveSeasonChatInput(request, []).input)
    expect(nova.knownRelationships).toEqual([])
    expect(nova.gameRules.join(' ')).toContain(
      'already nominated contestant can still be the eviction target'
    )
    request.context.phase = 'social_2'
    expect(JSON.parse(buildLiveSeasonChatInput(request, []).input).gameRules.join(' ')).toContain(
      'post-Safety nominees are set'
    )
    request.context.phase = 'final3_decision'
    expect(JSON.parse(buildLiveSeasonChatInput(request, []).input).gameRules.join(' ')).toContain(
      'Final LOH directly evicts'
    )
  })

  it('retrieves exact older three-letter-name exchanges without exposing another NPC transcript', () => {
    const messages = [
      ...exchange('ali-topic', 1, 'Ali is the pawn.', 'I oppose risking my sister.'),
      ...exchange('unrelated', 1, 'Food?', 'Fine.'),
      ...Array.from({ length: 6 }, (_, i) =>
        exchange(`newer-${i}`, 2, `Recent ${i}`, `Position ${i}`)
      ).flat(),
      ...exchange('private', 2, 'OTHER_NPC_SECRET', 'PRIVATE_NOVA_REPLY', 'nova'),
    ]
    const prompt = buildLiveSeasonChatInput(command('recall', { day: 3 }, 'Ali?'), messages)
    const data = JSON.parse(prompt.input)
    expect(data.olderConversation).toEqual([
      { role: 'user', text: 'Ali is the pawn.', at: { day: 1, phase: 'social_1' }, kind: 'chat' },
      {
        role: 'assistant',
        text: 'I oppose risking my sister.',
        at: { day: 1, phase: 'social_1' },
        kind: 'chat',
      },
    ])
    expect(data.recentConversation).toHaveLength(12)
    expect(data.historyCoverage).toEqual({ availableMessages: 16, omittedMessages: 2 })
    expect(prompt.input).not.toContain('OTHER_NPC_SECRET')
    expect(prompt.input).not.toContain('PRIVATE_NOVA_REPLY')
  })

  it('drops ancillary context before history and retains complete exchanges under escaped-byte pressure', () => {
    const request = command('pressure', { day: 10 }, 'Latest human question')
    request.context.actor.beliefs = Array.from({ length: 12 }, (_, i) => ({
      kind: `BELIEF_${i}`,
      about: ['human'],
      value: '\\"'.repeat(200),
      confidence: 0.5,
      status: 'ACTIVE',
    }))
    const messages = Array.from({ length: 8 }, (_, i) =>
      exchange(`turn-${i}`, i + 1, `${i}:` + '\\"'.repeat(399), `${i}:` + '\\"'.repeat(799))
    ).flat()
    messages.push({
      id: 'initiative:assistant',
      requestId: 'initiative',
      targetId: 'lia',
      role: 'assistant',
      text: 'An initiative without a user line.',
      day: 9,
      phase: 'social_1',
      kind: 'initiative',
    })
    messages.push(
      ...exchange('latest', 10, 'Protected last human line', 'Protected last NPC stance')
    )
    const prompt = buildLiveSeasonChatInput(request, messages)
    const data = JSON.parse(prompt.input)
    expect(Buffer.byteLength(JSON.stringify(prompt), 'utf8')).toBeLessThanOrEqual(
      LIVE_SEASON_TEST_POLICY.maxInputBytes
    )
    expect(data.yourBeliefs).toEqual([])
    expect(data.recentConversation.slice(-2).map((line: { text: string }) => line.text)).toEqual([
      'Protected last human line',
      'Protected last NPC stance',
    ])
    for (let i = 0; i < data.recentConversation.length; i++) {
      if (data.recentConversation[i].kind === 'initiative') continue
      expect(data.recentConversation[i].role).toBe('user')
      expect(data.recentConversation[++i].role).toBe('assistant')
    }
    expect(
      data.historyCoverage.omittedMessages +
        data.recentConversation.length +
        data.olderConversation.length
    ).toBe(messages.length)
  })
})

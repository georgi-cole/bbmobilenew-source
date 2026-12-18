import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createLiveNominationFixture } from '../../server/live/nominationAuthority'
import {
  createLivePreviewChat,
  LIVE_PREVIEW_CHAT_MODEL,
  LIVE_PREVIEW_GEMINI_MODEL,
} from '../../server/live/previewChat'
import type { LivePreviewChatContext } from '../../server/live/previewSession'
import {
  createLiveNominationSeason,
  LiveSeasonService,
  type LiveStoredSeason,
} from '../../server/live/seasonService'
import { SqliteLiveStore } from '../../server/live/sqliteStore'

const KEY = 'sk-preview-test-only-not-a-real-credential'
const GEMINI_KEY = 'AQ.preview-test-only-not-a-real-credential'
const cleanup: Array<() => void> = []

function fixture() {
  const directory = mkdtempSync(join(tmpdir(), 'live-preview-chat-'))
  const store = new SqliteLiveStore<LiveStoredSeason>(join(directory, 'seasons.sqlite'))
  const service = new LiveSeasonService(store)
  cleanup.push(() => {
    store.close()
    rmSync(directory, { recursive: true, force: true })
  })
  let sequence = 0
  function season(ownerAccountId = 'preview-owner'): LivePreviewChatContext {
    const source = createLiveNominationFixture({
      ownerAccountId,
      seasonId: `chat-season-${sequence++}`,
      seed: 17,
    })
    source.authority.controllerMode = 'LIVE_AI'
    store.create(
      createLiveNominationSeason(
        source.authority,
        source.gameplay,
        source.gameplay.players.filter((player) => !player.isUser).map((player) => player.id)
      )
    )
    return { store, service, ownerAccountId, seasonId: source.authority.seasonId }
  }
  return { store, service, season }
}

function command(
  context: LivePreviewChatContext,
  requestId = 'chat-1',
  targetId = 'lia',
  text = 'Как се чувстваш днес?'
) {
  const saved = context.store.readForOwner(context.seasonId, context.ownerAccountId)!
  return {
    seasonId: context.seasonId,
    requestId,
    expectedRevision: saved.authority.revision,
    targetId,
    text,
  }
}

function providerResponse(
  reply = 'Имам доверие, но ще гледам и действията ти.',
  usage: unknown = { input_tokens: 1000, output_tokens: 100 }
) {
  return Response.json({
    model: LIVE_PREVIEW_CHAT_MODEL,
    status: 'completed',
    usage,
    output: [
      { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: reply }] },
    ],
  })
}

function geminiResponse(overrides: Record<string, unknown> = {}) {
  return Response.json({
    modelVersion: 'serving-version-reported-by-google',
    candidates: [
      {
        finishReason: 'STOP',
        content: { role: 'model', parts: [{ text: 'Радвам се, че дойде да поговорим.' }] },
      },
    ],
    usageMetadata: {
      promptTokenCount: 1000,
      cachedContentTokenCount: 250,
      candidatesTokenCount: 100,
      thoughtsTokenCount: 50,
      totalTokenCount: 1150,
    },
    ...overrides,
  })
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

afterEach(() => {
  for (const close of cleanup.splice(0).reverse()) close()
})

describe('local real-provider chat adapter without network calls', () => {
  it('requires a memory-only key and does not verify or call the provider on configuration', async () => {
    const state = fixture()
    const context = state.season()
    const fetchImpl = vi.fn<typeof fetch>()
    const chat = createLivePreviewChat({ fetchImpl })
    expect(chat.status!(context)).toMatchObject({
      available: false,
      verified: false,
      reason: 'provider_unconfigured',
    })
    expect(await (await chat.send(command(context), context)).json()).toMatchObject({
      reason: 'provider_unconfigured',
    })
    const configured = await (await chat.configure!({ apiKey: KEY }, context)).json()
    expect(configured).toMatchObject({
      status: 'configured',
      chat: { available: true, verified: false },
    })
    expect(JSON.stringify(configured)).not.toContain(KEY)
    expect(
      await (await chat.configure!({ apiKey: KEY, model: 'arbitrary' }, context)).json()
    ).toMatchObject({ reason: 'invalid_api_key' })
    expect(fetchImpl).not.toHaveBeenCalled()
    expect(
      state.store.readForOwner(context.seasonId, context.ownerAccountId)!.budget.reservations
    ).toHaveLength(0)
  })

  it('persists admission before the pinned request, settles actual usage and keeps gameplay read-only', async () => {
    const state = fixture()
    const context = state.season()
    const before = state.store.readForOwner(context.seasonId, context.ownerAccountId)!
    const fetchImpl = vi.fn<typeof fetch>(async (url, init) => {
      expect(url).toBe('https://api.openai.com/v1/responses')
      expect(init!.redirect).toBe('error')
      expect(new Headers(init!.headers).get('authorization')).toBe(`Bearer ${KEY}`)
      expect(JSON.parse(String(init!.body))).toMatchObject({
        model: LIVE_PREVIEW_CHAT_MODEL,
        reasoning: { effort: 'none' },
        max_output_tokens: 320,
        store: false,
      })
      expect(JSON.parse(String(init!.body))).not.toHaveProperty('tools')
      const reserved = state.store.readForOwner(context.seasonId, context.ownerAccountId)!
      expect(reserved.budget.reservations).toMatchObject([
        { status: 'reserved', pool: 'chat', request: { maxCostMicroEur: 20_000 } },
      ])
      return providerResponse()
    })
    const chat = createLivePreviewChat({ apiKey: KEY, fetchImpl })
    const result = await (await chat.send(command(context), context)).json()
    expect(result).toMatchObject({
      status: 'applied',
      targetId: 'lia',
      chat: {
        verified: true,
        readOnlyDialogue: true,
        limit: {
          deliveredReplies: 1,
          remainingReplies: 5,
          committedMicroEur: 1500,
          globalCommittedMicroEur: 1500,
        },
      },
    })
    expect(result.reply).toBe('Имам доверие, но ще гледам и действията ти.')
    expect(JSON.stringify(result)).not.toContain(KEY)
    const after = state.store.readForOwner(context.seasonId, context.ownerAccountId)!
    expect(after.authority).toEqual(before.authority)
    expect(after.socialWindow).toEqual(before.socialWindow)
    expect(after.budget.reservations[0]).toMatchObject({
      status: 'settled',
      actualCostMicroEur: 1500,
      outcome: 'delivered',
    })
  })

  it('replays the same request once, rejects conflicts and keeps one provider call per owner in flight', async () => {
    const state = fixture()
    const context = state.season()
    const pending = deferred<Response>()
    const fetchImpl = vi.fn<typeof fetch>(() => pending.promise)
    const chat = createLivePreviewChat({ apiKey: KEY, fetchImpl })
    const input = command(context)
    const first = chat.send(input, context)
    const duplicate = chat.send(input, context)
    expect(await (await chat.send({ ...input, text: 'Different' }, context)).json()).toMatchObject({
      reason: 'idempotency_conflict',
    })
    expect(
      await (await chat.send({ ...input, requestId: 'chat-2' }, context)).json()
    ).toMatchObject({ reason: 'chat_in_flight' })
    expect(
      await (
        await chat.configure!({ apiKey: 'sk-another-test-only-not-real-credential' }, context)
      ).json()
    ).toMatchObject({ reason: 'chat_in_flight' })
    pending.resolve(providerResponse())
    expect(await (await first).json()).toMatchObject({ status: 'applied' })
    expect(await (await duplicate).json()).toMatchObject({ status: 'replayed' })
    expect(await (await chat.send(input, context)).json()).toMatchObject({ status: 'replayed' })
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    expect(
      state.store.readForOwner(context.seasonId, context.ownerAccountId)!.budget.reservations
    ).toHaveLength(1)
  })

  it('limits delivered replies across NPCs and sends only the selected NPC dialogue history', async () => {
    const state = fixture()
    const context = state.season()
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      providerResponse('LIA_RESPONSE_MARKER', { input_tokens: 10, output_tokens: 10 })
    )
    const chat = createLivePreviewChat({ apiKey: KEY, fetchImpl })
    await chat.send(command(context, 'lia-1', 'lia', 'LIA_PRIVATE_USER_MARKER'), context)
    await chat.send(command(context, 'rae-1', 'rae', 'RAE_PRIVATE_USER_MARKER'), context)
    const raeBody = String(fetchImpl.mock.calls[1][1]!.body)
    expect(raeBody).not.toContain('LIA_PRIVATE_USER_MARKER')
    expect(raeBody).not.toContain('LIA_RESPONSE_MARKER')
    await chat.send(command(context, 'lia-2', 'lia', 'Remember?'), context)
    const liaBody = String(fetchImpl.mock.calls[2][1]!.body)
    expect(liaBody).toContain('LIA_PRIVATE_USER_MARKER')
    expect(liaBody).not.toContain('RAE_PRIVATE_USER_MARKER')
    for (let index = 3; index < 6; index += 1) {
      expect(
        await (await chat.send(command(context, `rest-${index}`, 'finn'), context)).json()
      ).toMatchObject({ status: 'applied' })
    }
    expect(
      await (await chat.send(command(context, 'seventh', 'rae'), context)).json()
    ).toMatchObject({ reason: 'daily_limit' })
    expect(fetchImpl).toHaveBeenCalledTimes(6)
  })

  it.each(['openai', 'gemini'] as const)(
    'keeps server-stamped history across phase changes without leaking it into the %s client DTO',
    async (provider) => {
      const state = fixture()
      const context = state.season()
      const fetchImpl = vi.fn<typeof fetch>(async () =>
        provider === 'gemini' ? geminiResponse() : providerResponse()
      )
      const chat = createLivePreviewChat({
        provider,
        apiKey: provider === 'gemini' ? GEMINI_KEY : KEY,
        fetchImpl,
      })
      const opening = command(context, 'before-nominations', 'lia', 'Кого обмисляш за номинация?')
      expect(await (await chat.send(opening, context)).json()).toMatchObject({ status: 'applied' })

      const access = { authenticatedAccountId: context.ownerAccountId, enabledForAccount: true }
      expect(
        state.service.closeWindow(context.seasonId, access, {
          requestId: 'close-opening',
          expectedRevision: 0,
        }).status
      ).toBe('applied')
      expect(
        state.service.advance(context.seasonId, access, {
          requestId: 'enter-nominations',
          expectedRevision: 1,
        }).status
      ).toBe('applied')
      expect(
        state.service.advance(context.seasonId, access, {
          requestId: 'reveal-nominations',
          expectedRevision: 2,
        }).status
      ).toBe('applied')
      expect(
        state.service.beginSafety(context.seasonId, access, {
          requestId: 'open-post-nominations',
          expectedRevision: 3,
        }).status
      ).toBe('applied')

      const followup = command(context, 'after-nominations', 'lia', 'Номинациите вече са ясни.')
      expect(await (await chat.send(followup, context)).json()).toMatchObject({ status: 'applied' })
      const requestContext = (index: number) => {
        const body = JSON.parse(String(fetchImpl.mock.calls[index][1]!.body))
        return JSON.parse(provider === 'gemini' ? body.contents[0].parts[0].text : body.input)
      }
      expect(requestContext(1)).toMatchObject({
        publicState: { phase: 'nomination_results' },
        historyCoverage: { availableMessages: 2, omittedMessages: 0 },
        conversation: [
          { role: 'user', text: opening.text, at: { day: 1, phase: 'social_1', revision: 0 } },
          { role: 'assistant', at: { day: 1, phase: 'social_1', revision: 0 } },
        ],
      })
      expect(
        await (
          await chat.send(command(context, 'remember-proposal', 'lia', 'Помниш ли?'), context)
        ).json()
      ).toMatchObject({ status: 'applied' })
      expect(requestContext(2).conversation.slice(-2)).toMatchObject([
        {
          role: 'user',
          text: followup.text,
          at: { day: 1, phase: 'nomination_results', revision: 4 },
        },
        { role: 'assistant', at: { day: 1, phase: 'nomination_results', revision: 4 } },
      ])
      expect(await (await chat.send(followup, context)).json()).toMatchObject({
        status: 'replayed',
      })
      expect(fetchImpl).toHaveBeenCalledTimes(3)
      const status = chat.status!(context)
      const messages = status.messages as Array<Record<string, unknown>>
      expect(messages).toHaveLength(6)
      for (const message of messages) {
        expect(Object.keys(message).sort()).toEqual(['id', 'role', 'targetId', 'text'])
      }
    }
  )

  it('refuses an oversized escaped transcript before reserving or sending another request', async () => {
    const state = fixture()
    const context = state.season()
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      providerResponse('\\'.repeat(1_200), { input_tokens: 10, output_tokens: 10 })
    )
    const chat = createLivePreviewChat({ apiKey: KEY, fetchImpl })
    expect(
      await (
        await chat.send(command(context, 'escaped-first', 'lia', '\\'.repeat(800)), context)
      ).json()
    ).toMatchObject({ status: 'applied' })
    const before = state.store.readForOwner(context.seasonId, context.ownerAccountId)!
    expect(
      await (
        await chat.send(command(context, 'escaped-second', 'lia', '\\'.repeat(800)), context)
      ).json()
    ).toMatchObject({ reason: 'context_limit' })
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    expect(state.store.readForOwner(context.seasonId, context.ownerAccountId)).toEqual(before)
    expect(chat.status!(context)).toMatchObject({ limit: { deliveredReplies: 1 } })
  })

  it('holds missing usage, never redispatches that ID, and retains the owner ceiling after a new season', async () => {
    const state = fixture()
    const context = state.season()
    const fetchImpl = vi.fn<typeof fetch>(async () => providerResponse('Unknown bill', null))
    const chat = createLivePreviewChat({ apiKey: KEY, fetchImpl })
    const first = command(context, 'unknown-1')
    expect(await (await chat.send(first, context)).json()).toMatchObject({
      reason: 'provider_result_unknown',
    })
    await chat.send(first, context)
    await chat.send(command(context, 'unknown-2'), context)
    const reset = state.season(context.ownerAccountId)
    expect(await (await chat.send(command(reset, 'unknown-3'), reset)).json()).toMatchObject({
      reason: 'preview_budget_limit',
    })
    expect(fetchImpl).toHaveBeenCalledTimes(2)
    expect(chat.status!(reset)).toMatchObject({
      limit: { committedMicroEur: 40_000, globalCommittedMicroEur: 40_000 },
    })
    expect(
      state.store
        .readForOwner(context.seasonId, context.ownerAccountId)!
        .budget.reservations.every((item) => item.status === 'uncertain')
    ).toBe(true)
  })

  it('enforces one process-wide ceiling even across separate cookie owners and configured keys', async () => {
    const state = fixture()
    const first = state.season('cookie-owner-a')
    const second = state.season('cookie-owner-b')
    const fetchImpl = vi.fn<typeof fetch>(async () => providerResponse('Unknown bill', null))
    const chat = createLivePreviewChat({ apiKey: KEY, fetchImpl })
    await chat.send(command(first, 'owner-a-1'), first)
    await chat.configure!({ apiKey: 'sk-different-test-only-not-a-real-credential' }, second)
    await chat.send(command(second, 'owner-b-1'), second)
    const result = await (await chat.send(command(second, 'owner-b-2'), second)).json()
    expect(result).toMatchObject({
      reason: 'preview_budget_limit',
      chat: { limit: { committedMicroEur: 20_000, globalCommittedMicroEur: 40_000 } },
    })
    expect(fetchImpl).toHaveBeenCalledTimes(2)
    expect(
      state.store.readForOwner(second.seasonId, second.ownerAccountId)!.budget.reservations
    ).toHaveLength(1)
  })

  it('holds a timed-out request and aborts it without retrying', async () => {
    const state = fixture()
    const context = state.season()
    const fetchImpl = vi.fn<typeof fetch>(() => new Promise<Response>(() => {}))
    const chat = createLivePreviewChat({ apiKey: KEY, fetchImpl, timeoutMs: 5 })
    expect(await (await chat.send(command(context), context)).json()).toMatchObject({
      reason: 'provider_result_unknown',
    })
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    expect(fetchImpl.mock.calls[0][1]!.signal!.aborted).toBe(true)
    expect(
      state.store.readForOwner(context.seasonId, context.ownerAccountId)!.budget.reservations[0]
    ).toMatchObject({ status: 'uncertain', actualCostMicroEur: null })
  })

  it('settles paid work but withholds a stale reply after gameplay advances', async () => {
    const state = fixture()
    const context = state.season()
    const pending = deferred<Response>()
    const chat = createLivePreviewChat({
      apiKey: KEY,
      fetchImpl: vi.fn<typeof fetch>(() => pending.promise),
    })
    const input = command(context)
    const reply = chat.send(input, context)
    expect(
      context.service.closeWindow(
        context.seasonId,
        { authenticatedAccountId: context.ownerAccountId, enabledForAccount: true },
        { requestId: 'close-during-chat', expectedRevision: input.expectedRevision }
      ).status
    ).toBe('applied')
    pending.resolve(providerResponse())
    expect(await (await reply).json()).toMatchObject({ reason: 'stale_reply' })
    expect(chat.status!(context)).toMatchObject({
      messages: [],
      limit: { deliveredReplies: 0, committedMicroEur: 1500 },
    })
    expect(
      state.store.readForOwner(context.seasonId, context.ownerAccountId)!.budget.reservations[0]
    ).toMatchObject({ status: 'settled', outcome: 'failed', actualCostMicroEur: 1500 })
  })

  it('withholds a pending reply when the local session selects another season', async () => {
    const state = fixture()
    const context = state.season()
    const pending = deferred<Response>()
    let active = true
    context.isCurrentSeason = () => active
    const chat = createLivePreviewChat({
      apiKey: KEY,
      fetchImpl: vi.fn<typeof fetch>(() => pending.promise),
    })
    const reply = chat.send(command(context), context)
    active = false
    pending.resolve(providerResponse())
    expect(await (await reply).json()).toMatchObject({ reason: 'stale_reply' })
    expect(chat.status!(context)).toMatchObject({
      messages: [],
      limit: { committedMicroEur: 1500 },
    })
  })

  it('records an actual overrun in full and freezes spending across every preview owner', async () => {
    const state = fixture()
    const first = state.season('overrun-owner')
    const second = state.season('fresh-owner')
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      providerResponse('Oversized bill', { input_tokens: 40_000, output_tokens: 1000 })
    )
    const chat = createLivePreviewChat({ apiKey: KEY, fetchImpl })
    await chat.send(command(first), first)
    const saved = state.store.readForOwner(first.seasonId, first.ownerAccountId)!
    expect(saved.budget.breaches).toHaveLength(1)
    expect(saved.budget.reservations[0].actualCostMicroEur).toBe(43_125)
    expect(await (await chat.send(command(second), second)).json()).toMatchObject({
      reason: 'accounting_frozen',
    })
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('distinguishes missing API credit without returning the provider error or credential', async () => {
    const state = fixture()
    const context = state.season()
    const chat = createLivePreviewChat({
      apiKey: KEY,
      fetchImpl: vi.fn<typeof fetch>(async () =>
        Response.json(
          {
            error: {
              code: 'insufficient_quota',
              message: `Never expose ${KEY}`,
            },
          },
          { status: 429 }
        )
      ),
    })
    const result = await (await chat.send(command(context), context)).json()
    expect(result).toMatchObject({ reason: 'provider_billing_required' })
    expect(JSON.stringify(result)).not.toContain(KEY)
    expect(JSON.stringify(result)).not.toContain('Never expose')
    expect(chat.status!(context)).toMatchObject({
      limit: { committedMicroEur: 20_000, deliveredReplies: 0 },
    })
  })

  it('rejects invalid text, authority fields, self-target and closed windows before spending', async () => {
    const state = fixture()
    const context = state.season()
    const fetchImpl = vi.fn<typeof fetch>()
    const chat = createLivePreviewChat({ apiKey: KEY, fetchImpl })
    const input = command(context)
    for (const change of [{ text: '' }, { text: 'x'.repeat(801) }, { actorId: 'lia' }])
      expect(await (await chat.send({ ...input, ...change }, context)).json()).toMatchObject({
        reason: 'invalid_command',
      })
    expect(await (await chat.send({ ...input, targetId: 'human' }, context)).json()).toMatchObject({
      reason: 'invalid_target',
    })
    expect(
      await (await chat.send({ ...input, expectedRevision: 100 }, context)).json()
    ).toMatchObject({ reason: 'stale_revision' })
    context.service.closeWindow(
      context.seasonId,
      { authenticatedAccountId: context.ownerAccountId, enabledForAccount: true },
      { requestId: 'close', expectedRevision: 0 }
    )
    expect(await (await chat.send(command(context), context)).json()).toMatchObject({
      reason: 'closed_window',
    })
    expect(fetchImpl).not.toHaveBeenCalled()
    expect(
      state.store.readForOwner(context.seasonId, context.ownerAccountId)!.budget.reservations
    ).toHaveLength(0)
  })
})

describe('Gemini preview chat with bounded local accounting', () => {
  it('accepts opaque Google keys without a provider call and rejects cross-provider credentials or extra fields', async () => {
    const state = fixture()
    const context = state.season()
    const fetchImpl = vi.fn<typeof fetch>()
    const chat = createLivePreviewChat({ fetchImpl })
    for (const apiKey of [GEMINI_KEY, 'AIza-preview-test-only-not-real', 'A'.repeat(2048)]) {
      const configured = await (
        await chat.configure!({ provider: 'gemini', apiKey }, context)
      ).json()
      expect(configured).toMatchObject({
        status: 'configured',
        chat: {
          provider: 'gemini',
          model: LIVE_PREVIEW_GEMINI_MODEL,
          available: true,
          verified: false,
        },
      })
      expect(JSON.stringify(configured)).not.toContain(apiKey)
    }
    for (const input of [
      { provider: 'gemini', apiKey: KEY },
      { provider: 'gemini', apiKey: 'short' },
      { provider: 'gemini', apiKey: 'A'.repeat(2049) },
      { provider: 'gemini', apiKey: `${GEMINI_KEY}\nInjected: true` },
      { provider: 'gemini', apiKey: `${GEMINI_KEY} space` },
      { provider: 'gemini', apiKey: GEMINI_KEY, model: 'some-paid-model' },
      { provider: 'gemini', apiKey: GEMINI_KEY, endpoint: 'https://other.invalid' },
      { provider: 'arbitrary', apiKey: GEMINI_KEY },
      { provider: 'openai', apiKey: GEMINI_KEY },
    ])
      expect(await (await chat.configure!(input, context)).json()).toMatchObject({
        reason: 'invalid_api_key',
      })
    expect(await (await chat.configure!({ apiKey: KEY }, context)).json()).toMatchObject({
      chat: { provider: 'openai', model: LIVE_PREVIEW_CHAT_MODEL, verified: false },
    })
    expect(fetchImpl).not.toHaveBeenCalled()
    expect(
      state.store.readForOwner(context.seasonId, context.ownerAccountId)!.budget.reservations
    ).toHaveLength(0)
    expect(
      JSON.stringify(state.store.readForOwner(context.seasonId, context.ownerAccountId))
    ).not.toContain(GEMINI_KEY)
  })

  it('uses the pinned Gemini endpoint and context, keeps keys out of URLs/bodies, and counts thought tokens conservatively', async () => {
    const state = fixture()
    const context = state.season()
    const before = state.store.readForOwner(context.seasonId, context.ownerAccountId)!
    const fetchImpl = vi.fn<typeof fetch>(async (url, init) => {
      expect(url).toBe(
        'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-lite:generateContent'
      )
      const headers = new Headers(init!.headers)
      expect(init!.redirect).toBe('error')
      expect(headers.get('x-goog-api-key')).toBe(GEMINI_KEY)
      expect(headers.has('authorization')).toBe(false)
      const body = JSON.parse(String(init!.body))
      expect(body).toMatchObject({
        systemInstruction: { parts: [{ text: expect.any(String) }] },
        contents: [
          { role: 'user', parts: [{ text: expect.stringContaining('Как се чувстваш днес?') }] },
        ],
        generationConfig: {
          candidateCount: 1,
          maxOutputTokens: 320,
          responseMimeType: 'text/plain',
          thinkingConfig: { thinkingLevel: 'MINIMAL', includeThoughts: false },
        },
      })
      expect(body).not.toHaveProperty('tools')
      expect(body).not.toHaveProperty('model')
      expect(`${url}${String(init!.body)}`).not.toContain(GEMINI_KEY)
      expect(
        state.store.readForOwner(context.seasonId, context.ownerAccountId)!.budget.reservations
      ).toMatchObject([{ status: 'reserved', request: { maxCostMicroEur: 20_000 } }])
      return geminiResponse({
        candidates: [
          {
            finishReason: 'STOP',
            content: {
              role: 'model',
              parts: [
                { thought: true, text: 'PRIVATE_THOUGHT_MARKER' },
                { text: 'Радвам се, че дойде да поговорим.' },
              ],
            },
          },
        ],
      })
    })
    const chat = createLivePreviewChat({ provider: 'gemini', apiKey: GEMINI_KEY, fetchImpl })
    const result = await (await chat.send(command(context), context)).json()
    expect(result).toMatchObject({
      status: 'applied',
      reply: 'Радвам се, че дойде да поговорим.',
      chat: {
        provider: 'gemini',
        model: LIVE_PREVIEW_GEMINI_MODEL,
        verified: true,
        limit: {
          deliveredReplies: 1,
          remainingReplies: 5,
          committedMicroEur: 594,
          globalCommittedMicroEur: 594,
        },
      },
    })
    expect(JSON.stringify(result)).not.toContain(GEMINI_KEY)
    expect(JSON.stringify(result)).not.toContain('PRIVATE_THOUGHT_MARKER')
    const after = state.store.readForOwner(context.seasonId, context.ownerAccountId)!
    expect(after.authority).toEqual(before.authority)
    expect(after.socialWindow).toEqual(before.socialWindow)
    expect(after.budget.reservations[0]).toMatchObject({
      status: 'settled',
      actualCostMicroEur: 594,
      outcome: 'delivered',
    })
  })

  it.each([
    [400, 'INVALID_ARGUMENT', 'API_KEY_INVALID', 'provider_auth_error'],
    [401, 'UNAUTHENTICATED', '', 'provider_auth_error'],
    [403, 'PERMISSION_DENIED', '', 'provider_permission_denied'],
    [403, 'PERMISSION_DENIED', 'FREE_TIER_VERIFICATION_REQUIRED', 'provider_verification_required'],
    [400, 'FAILED_PRECONDITION', '', 'provider_region_unavailable'],
    [404, 'NOT_FOUND', '', 'provider_model_unavailable'],
    [402, 'RESOURCE_EXHAUSTED', '', 'provider_billing_required'],
    [429, 'RESOURCE_EXHAUSTED', '', 'provider_quota_exhausted'],
    [503, 'UNAVAILABLE', '', 'provider_unavailable'],
  ])(
    'settles an explicit Gemini %s/%s rejection at zero and never retries or switches providers',
    async (status, errorStatus, detailReason, reason) => {
      const state = fixture()
      const context = state.season()
      const fetchImpl = vi.fn<typeof fetch>(async () =>
        Response.json(
          {
            error: {
              code: status,
              status: errorStatus,
              message: `Never expose ${GEMINI_KEY}; country unavailable`,
              details: [{ reason: detailReason }],
            },
          },
          { status: Number(status) }
        )
      )
      const chat = createLivePreviewChat({ provider: 'gemini', apiKey: GEMINI_KEY, fetchImpl })
      const input = command(context)
      const result = await (await chat.send(input, context)).json()
      expect(result).toMatchObject({
        reason,
        chat: {
          provider: 'gemini',
          verified: false,
          limit: { deliveredReplies: 0, committedMicroEur: 0, globalCommittedMicroEur: 0 },
        },
      })
      expect(JSON.stringify(result)).not.toContain(GEMINI_KEY)
      expect(JSON.stringify(result)).not.toContain('Never expose')
      await chat.send(input, context)
      expect(fetchImpl).toHaveBeenCalledTimes(1)
      expect(
        state.store.readForOwner(context.seasonId, context.ownerAccountId)!.budget.reservations[0]
      ).toMatchObject({
        status: 'settled',
        actualCostMicroEur: 0,
        outcome: 'failed',
      })
      if (reason === 'provider_auth_error')
        expect(await (await chat.send(command(context, 'next'), context)).json()).toMatchObject({
          reason: 'provider_auth_error',
        })
      expect(fetchImpl).toHaveBeenCalledTimes(1)
    }
  )

  it('allows an explicit later message after quota recovers without retaining a charge for the rejected request', async () => {
    const state = fixture()
    const context = state.season()
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        Response.json({ error: { status: 'RESOURCE_EXHAUSTED' } }, { status: 429 })
      )
      .mockResolvedValueOnce(geminiResponse())
    const chat = createLivePreviewChat({ provider: 'gemini', apiKey: GEMINI_KEY, fetchImpl })
    await chat.send(command(context, 'quota'), context)
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    expect(await (await chat.send(command(context, 'later'), context)).json()).toMatchObject({
      status: 'applied',
    })
    expect(fetchImpl).toHaveBeenCalledTimes(2)
  })

  it('settles a documented blocked prompt with no candidates at zero without inventing a reply', async () => {
    const state = fixture()
    const context = state.season()
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      geminiResponse({
        candidates: [],
        usageMetadata: undefined,
        promptFeedback: { blockReason: 'SAFETY' },
      })
    )
    const chat = createLivePreviewChat({ provider: 'gemini', apiKey: GEMINI_KEY, fetchImpl })
    expect(await (await chat.send(command(context), context)).json()).toMatchObject({
      reason: 'provider_result_incomplete',
      chat: { messages: [], limit: { committedMicroEur: 0 } },
    })
    expect(
      state.store.readForOwner(context.seasonId, context.ownerAccountId)!.budget.reservations[0]
    ).toMatchObject({
      status: 'settled',
      actualCostMicroEur: 0,
      outcome: 'failed',
    })
  })

  it.each(['MAX_TOKENS', 'SAFETY', 'OTHER', undefined])(
    'accounts for work but withholds a nonterminal or unsafe %s candidate',
    async (finishReason) => {
      const state = fixture()
      const context = state.season()
      const chat = createLivePreviewChat({
        provider: 'gemini',
        apiKey: GEMINI_KEY,
        fetchImpl: vi.fn<typeof fetch>(async () =>
          geminiResponse({
            candidates: [
              { finishReason, content: { role: 'model', parts: [{ text: 'INCOMPLETE_REPLY' }] } },
            ],
          })
        ),
      })
      const result = await (await chat.send(command(context), context)).json()
      expect(result).toMatchObject({
        reason: 'provider_result_incomplete',
        chat: { messages: [], limit: { committedMicroEur: 594 } },
      })
      expect(JSON.stringify(result)).not.toContain('INCOMPLETE_REPLY')
    }
  )

  it.each([
    null,
    { promptTokenCount: 0, candidatesTokenCount: 0, totalTokenCount: 0 },
    { promptTokenCount: 1000, candidatesTokenCount: 0, totalTokenCount: 1000 },
    { promptTokenCount: 1000, candidatesTokenCount: -1 },
    { promptTokenCount: 1000, candidatesTokenCount: 1.5 },
    { promptTokenCount: 1000, candidatesTokenCount: 100, thoughtsTokenCount: '50' },
    { promptTokenCount: 1000, candidatesTokenCount: 100, totalTokenCount: 1150 },
    { promptTokenCount: Number.MAX_SAFE_INTEGER, candidatesTokenCount: Number.MAX_SAFE_INTEGER },
  ])('holds ambiguous usage without returning or redispatching a reply', async (usageMetadata) => {
    const state = fixture()
    const context = state.season()
    const fetchImpl = vi.fn<typeof fetch>(async () => geminiResponse({ usageMetadata }))
    const chat = createLivePreviewChat({ provider: 'gemini', apiKey: GEMINI_KEY, fetchImpl })
    const input = command(context)
    expect(await (await chat.send(input, context)).json()).toMatchObject({
      reason: 'provider_result_unknown',
      chat: { messages: [], limit: { committedMicroEur: 20_000 } },
    })
    await chat.send(input, context)
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    expect(
      state.store.readForOwner(context.seasonId, context.ownerAccountId)!.budget.reservations[0]
    ).toMatchObject({ status: 'uncertain' })
  })

  it('does not release a reservation for an unrecognized blocked-prompt enum', async () => {
    const state = fixture()
    const context = state.season()
    const chat = createLivePreviewChat({
      provider: 'gemini',
      apiKey: GEMINI_KEY,
      fetchImpl: vi.fn<typeof fetch>(async () =>
        geminiResponse({
          candidates: undefined,
          usageMetadata: undefined,
          promptFeedback: { blockReason: 'MALFORMED_UNKNOWN_SENTINEL' },
        })
      ),
    })
    expect(await (await chat.send(command(context), context)).json()).toMatchObject({
      reason: 'provider_result_unknown',
      chat: { messages: [], limit: { committedMicroEur: 20_000 } },
    })
    expect(
      state.store.readForOwner(context.seasonId, context.ownerAccountId)!.budget.reservations[0]
    ).toMatchObject({ status: 'uncertain' })
  })

  it('retains the request provider/key during flight and replays its result after switching', async () => {
    const state = fixture()
    const context = state.season()
    const pending = deferred<Response>()
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockImplementationOnce(() => pending.promise)
      .mockResolvedValueOnce(providerResponse())
    const chat = createLivePreviewChat({ provider: 'gemini', apiKey: GEMINI_KEY, fetchImpl })
    const input = command(context, 'gemini-first', 'lia', 'GEMINI_HISTORY_MARKER')
    const request = chat.send(input, context)
    expect(
      await (await chat.configure!({ provider: 'openai', apiKey: KEY }, context)).json()
    ).toMatchObject({ reason: 'chat_in_flight' })
    expect(new Headers(fetchImpl.mock.calls[0][1]!.headers).get('x-goog-api-key')).toBe(GEMINI_KEY)
    pending.resolve(geminiResponse())
    expect(await (await request).json()).toMatchObject({ status: 'applied' })
    await chat.configure!({ provider: 'openai', apiKey: KEY }, context)
    expect(await (await chat.send(input, context)).json()).toMatchObject({ status: 'replayed' })
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    expect(await (await chat.send(command(context, 'openai-next'), context)).json()).toMatchObject({
      status: 'applied',
      chat: { provider: 'openai', limit: { deliveredReplies: 2, committedMicroEur: 2094 } },
    })
    expect(String(fetchImpl.mock.calls[1][1]!.body)).toContain('GEMINI_HISTORY_MARKER')
    expect(fetchImpl.mock.calls[1][0]).toBe('https://api.openai.com/v1/responses')
  })

  it('keeps global holds and the delivered-reply limit across provider changes and owners', async () => {
    const state = fixture()
    const first = state.season('openai-owner')
    const second = state.season('gemini-owner')
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(providerResponse('Ambiguous', null))
      .mockResolvedValueOnce(geminiResponse({ usageMetadata: null }))
    const chat = createLivePreviewChat({ apiKey: KEY, fetchImpl })
    await chat.send(command(first, 'first'), first)
    await chat.configure!({ provider: 'gemini', apiKey: GEMINI_KEY }, second)
    await chat.send(command(second, 'second'), second)
    await chat.configure!({ provider: 'openai', apiKey: KEY }, second)
    const reset = state.season(second.ownerAccountId)
    expect(await (await chat.send(command(reset, 'third'), reset)).json()).toMatchObject({
      reason: 'preview_budget_limit',
      chat: { limit: { committedMicroEur: 20_000, globalCommittedMicroEur: 40_000 } },
    })
    expect(fetchImpl).toHaveBeenCalledTimes(2)

    const limited = createLivePreviewChat({
      fetchImpl: vi.fn<typeof fetch>(async (url) =>
        String(url).includes('googleapis') ? geminiResponse() : providerResponse()
      ),
    })
    const counter = state.season('counter-owner')
    for (let index = 0; index < 6; index += 1) {
      const provider = index % 2 ? 'openai' : 'gemini'
      await limited.configure!(
        { provider, apiKey: provider === 'gemini' ? GEMINI_KEY : KEY },
        counter
      )
      expect(
        await (await limited.send(command(counter, `count-${index}`), counter)).json()
      ).toMatchObject({ status: 'applied' })
    }
    await limited.configure!({ provider: 'gemini', apiKey: GEMINI_KEY }, counter)
    expect(await (await limited.send(command(counter, 'seventh'), counter)).json()).toMatchObject({
      reason: 'daily_limit',
    })
  })

  it('keeps a timeout reserved and aborts Gemini without fallback or an automatic retry', async () => {
    const state = fixture()
    const context = state.season()
    const fetchImpl = vi.fn<typeof fetch>(() => new Promise<Response>(() => {}))
    const chat = createLivePreviewChat({
      provider: 'gemini',
      apiKey: GEMINI_KEY,
      fetchImpl,
      timeoutMs: 5,
    })
    const input = command(context)
    expect(await (await chat.send(input, context)).json()).toMatchObject({
      reason: 'provider_result_unknown',
    })
    await chat.send(input, context)
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    expect(fetchImpl.mock.calls[0][1]!.signal!.aborted).toBe(true)
    expect(chat.status!(context)).toMatchObject({
      provider: 'gemini',
      limit: { committedMicroEur: 20_000 },
    })
  })
})

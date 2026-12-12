import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createLiveNominationFixture } from '../../server/live/nominationAuthority'
import { createLivePreviewChat, LIVE_PREVIEW_CHAT_MODEL } from '../../server/live/previewChat'
import type { LivePreviewChatContext } from '../../server/live/previewSession'
import {
  createLiveNominationSeason,
  LiveSeasonService,
  type LiveStoredSeason,
} from '../../server/live/seasonService'
import { SqliteLiveStore } from '../../server/live/sqliteStore'

const KEY = 'sk-preview-test-only-not-a-real-credential'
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

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  createLivePreviewSession,
  type LivePreviewChatAdapter,
  type LivePreviewChatContext,
} from '../../server/live/previewSession'
import type { LiveSeasonView, LiveStoredSeason } from '../../server/live/seasonService'
import { SqliteLiveStore } from '../../server/live/sqliteStore'

const origin = 'http://127.0.0.1:8768'
const cleanup: Array<() => void> = []

interface Envelope {
  view: LiveSeasonView
  cast: Array<{ id: string; name: string; portraitUrl?: string }>
  csrfToken: string
  scenario: string
  chat?: { available: boolean; reason?: string }
}
interface Client {
  cookie: string
  envelope?: Envelope
}
interface ResponseBody {
  status: string
  view?: LiveSeasonView
  receipt?: unknown
  reason?: string
}

function fixture(chat?: LivePreviewChatAdapter) {
  const directory = mkdtempSync(join(tmpdir(), 'live-preview-session-'))
  const store = new SqliteLiveStore<LiveStoredSeason>(join(directory, 'seasons.sqlite'))
  const creations = vi.spyOn(store, 'create')
  const handle = createLivePreviewSession({ store, origin, chat })
  cleanup.push(() => {
    store.close()
    rmSync(directory, { recursive: true, force: true })
  })
  return { store, handle, creations, sequence: 0 }
}
type Fixture = ReturnType<typeof fixture>

async function request(
  state: Fixture,
  client: Client,
  path: string,
  body?: unknown,
  extraHeaders: Record<string, string> = {}
) {
  const response = await state.handle(
    new Request(`${origin}${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        ...(client.cookie ? { cookie: client.cookie } : {}),
        ...(body === undefined
          ? {}
          : {
              'content-type': 'application/json',
              origin,
              'X-Live-Preview-Token': client.envelope?.csrfToken ?? '',
            }),
        ...extraHeaders,
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
  )
  const cookie = response.headers.get('set-cookie')
  if (cookie) client.cookie = cookie.split(';')[0]
  return response
}

async function session(state: Fixture, client: Client, scenario?: string) {
  const response = await request(
    state,
    client,
    scenario ? '/preview/new' : '/preview/session',
    scenario ? { scenario } : undefined
  )
  expect(response.status).toBe(200)
  client.envelope = (await response.json()) as Envelope
  return client.envelope
}

async function send(
  state: Fixture,
  client: Client,
  operation: string,
  payload: Record<string, unknown> = {}
) {
  const input = {
    seasonId: client.envelope!.view.seasonId,
    operation,
    command: {
      requestId: `preview-${state.sequence++}`,
      expectedRevision: client.envelope!.view.revision,
      ...payload,
    },
  }
  const response = await request(state, client, '/preview/command', input)
  const result = (await response.json()) as ResponseBody
  if (result.status !== 'applied')
    throw new Error(`${operation} rejected: ${JSON.stringify(result)}`)
  client.envelope!.view = result.view!
  return { input, result }
}

function assertPublic(value: unknown) {
  expect(JSON.stringify(value)).not.toMatch(
    /"(?:authority|gameplay|domain|simulation|budget|seed|lohNominationPlan|decisionReasons|relationships|votes|votingCheckpoint|dayEndDomain|day1ActionEvidence|weekStartRelSnapshot|memoriesByOwner|beliefsByOwner)"\s*:/
  )
}

async function finishSupportedDay(state: Fixture, client: Client) {
  let initialNomineeIds: string[] | undefined
  for (let step = 0; step < 160; step += 1) {
    const view = client.envelope!.view
    assertPublic(view)
    if (view.nominations?.nomineeIds.length && initialNomineeIds === undefined)
      initialNomineeIds = [...view.nominations.nomineeIds]
    if (view.dayCycle?.complete) return { view, initialNomineeIds }
    if (view.socialWindow.status === 'OPEN') await send(state, client, 'closeWindow')
    else if (view.nominations) {
      if (view.phase !== 'nomination_results') await send(state, client, 'advance')
      else if (view.nominations.awaitingYourNominations)
        await send(state, client, 'nominate', { nomineeIds: ['rae', 'finn'] })
      else await send(state, client, 'beginSafety')
    } else if (view.safety) {
      const safety = view.safety
      if (view.phase === 'social_2') await send(state, client, 'beginVoting')
      else if (view.phase === 'pos_comp') {
        const competition = safety.competition!
        await send(state, client, 'competition', {
          challengeId: competition.id,
          ...(competition.awaitingYourChoice
            ? { kind: 'choose', hand: 'rock' }
            : { kind: 'advance' }),
        })
      } else if (safety.awaitingYourSafetyDecision)
        await send(state, client, 'safetyDecision', { kind: 'use', use: false })
      else if (safety.awaitingYourReplacement)
        await send(state, client, 'safetyDecision', {
          kind: 'replace',
          targetId: safety.eligibleReplacementIds[0],
        })
      else await send(state, client, 'advance')
    } else if (view.voting) {
      if (view.voting.complete) await send(state, client, 'beginDayCycle')
      else if (view.voting.awaitingYourVote)
        await send(state, client, 'vote', { targetId: view.voting.eligibleVoteTargetIds[0] })
      else if (view.voting.pendingEviction)
        await send(state, client, 'confirmEviction', {
          evicteeId: view.voting.pendingEviction.evicteeId,
        })
      else await send(state, client, 'advance')
    } else if (view.dayCycle) await send(state, client, 'advance')
    else throw new Error(`Unknown preview phase ${view.phase}`)
  }
  throw new Error('Preview did not finish its finite supported route')
}

afterEach(() => {
  for (const close of cleanup.splice(0).reverse()) close()
  vi.restoreAllMocks()
})

describe('local LIVE preview session bridge', () => {
  it('creates an honest simulation, sets a protected session cookie and resumes the same state', async () => {
    const state = fixture()
    const client: Client = { cookie: '' }
    const response = await request(state, client, '/preview/session')
    expect(response.status).toBe(200)
    expect(response.headers.get('set-cookie')).toMatch(/HttpOnly/i)
    expect(response.headers.get('set-cookie')).toMatch(/SameSite=Strict/i)
    expect(response.headers.get('cache-control')).toBe('no-store')
    const initial = (await response.json()) as Envelope
    client.envelope = initial
    expect(initial.view).toMatchObject({
      day: 1,
      phase: 'social_1',
      revision: 0,
      controllerMode: 'SIMULATED_ONLINE',
    })
    expect(initial.cast).toHaveLength(8)
    expect(initial.csrfToken.length).toBeGreaterThan(20)
    assertPublic(initial)
    expect(await session(state, client)).toEqual(initial)
    expect(state.creations).toHaveBeenCalledTimes(1)
  })

  it('isolates browsers and never treats a forged cookie as another test season', async () => {
    const state = fixture()
    const first: Client = { cookie: '' }
    const second: Client = { cookie: '' }
    const forged: Client = { cookie: 'big-eye-live-preview=forged' }
    const a = await session(state, first)
    const b = await session(state, second)
    const c = await session(state, forged)
    expect(new Set([a.view.seasonId, b.view.seasonId, c.view.seasonId]).size).toBe(3)
    await send(state, first, 'act', { actionId: 'compliment', targetId: 'lia' })
    expect((await session(state, second)).view.revision).toBe(0)
    expect((await session(state, first)).view.revision).toBe(1)
    const crossed = await request(
      state,
      second,
      '/preview/command',
      {
        seasonId: b.view.seasonId,
        operation: 'closeWindow',
        command: { requestId: 'cross-token', expectedRevision: 0 },
      },
      { 'X-Live-Preview-Token': a.csrfToken }
    )
    expect(crossed.status).toBe(403)
    expect((await session(state, second)).view.revision).toBe(0)
  })

  it('rejects foreign/missing origins, wrong tokens and absent sessions before mutation', async () => {
    const state = fixture()
    const client: Client = { cookie: '' }
    await session(state, client)
    const input = {
      seasonId: client.envelope!.view.seasonId,
      operation: 'closeWindow',
      command: { requestId: 'unsafe', expectedRevision: 0 },
    }
    const invalidHeaders: Record<string, string>[] = [
      { origin: 'https://example.com' },
      { origin: 'null' },
      { origin: '' },
      { 'X-Live-Preview-Token': '' },
      { 'X-Live-Preview-Token': 'wrong' },
    ]
    for (const headers of invalidHeaders) {
      expect((await request(state, client, '/preview/command', input, headers)).status).toBe(403)
    }
    const unknown: Client = {
      cookie: 'big-eye-live-preview=not-a-session',
      envelope: client.envelope,
    }
    expect((await request(state, unknown, '/preview/command', input)).status).toBe(401)
    expect((await session(state, client)).view.revision).toBe(0)
  })

  it('restricts the local origin, HTTP methods and API route surface', async () => {
    const state = fixture()
    expect((await state.handle(new Request('https://example.com/preview/session'))).status).toBe(
      403
    )
    expect(
      (await state.handle(new Request(`${origin}/preview/session`, { method: 'DELETE' }))).status
    ).toBe(405)
    expect((await state.handle(new Request(`${origin}/preview/unknown`))).status).toBe(404)
  })

  it('enforces bounded JSON and refuses operation names, imports or authority fields from the caller', async () => {
    const state = fixture()
    const client: Client = { cookie: '' }
    await session(state, client)
    const input = {
      seasonId: client.envelope!.view.seasonId,
      operation: 'closeWindow',
      command: { requestId: 'body-guard', expectedRevision: 0 },
    }
    expect(
      (await request(state, client, '/preview/command', input, { 'content-type': 'text/plain' }))
        .status
    ).toBe(415)
    expect(
      (await request(state, client, '/preview/command', { ...input, padding: 'x'.repeat(17000) }))
        .status
    ).toBe(413)
    for (const value of [
      { ...input, operation: 'reserveProvider' },
      { ...input, operation: '__proto__' },
      { ...input, gameplay: { seed: 1 } },
    ])
      expect((await request(state, client, '/preview/command', value)).status).toBe(422)
    const invalidCommand = await request(state, client, '/preview/command', {
      ...input,
      command: { ...input.command, actorId: 'lia' },
    })
    expect(invalidCommand.status).toBe(422)
    expect(await invalidCommand.json()).toMatchObject({
      status: 'rejected',
      reason: 'invalid_command',
    })
    expect((await session(state, client)).view.revision).toBe(0)
  })

  it('returns the original command receipt on retry and rejects a different stale intent', async () => {
    const state = fixture()
    const client: Client = { cookie: '' }
    await session(state, client)
    const first = await send(state, client, 'act', { actionId: 'compliment', targetId: 'lia' })
    const replay = await (await request(state, client, '/preview/command', first.input)).json()
    expect(replay).toEqual({ ...first.result, status: 'replayed' })
    const stale = await (
      await request(state, client, '/preview/command', {
        ...first.input,
        command: { ...first.input.command, requestId: 'different-stale' },
      })
    ).json()
    expect(stale).toMatchObject({ status: 'rejected', reason: 'stale_revision' })
    expect((await session(state, client)).view).toEqual(first.result.view)
  })

  it('starts a new chosen scenario without deleting old data or applying an old-tab command to it', async () => {
    const state = fixture()
    const client: Client = { cookie: '' }
    await session(state, client)
    const first = await send(state, client, 'act', { actionId: 'compliment', targetId: 'lia' })
    const original = state.creations.mock.calls[0][0]
    const old = state.store.readForOwner(original.seasonId, original.ownerAccountId)
    const next = await session(state, client, 'human-loh')
    expect(next.scenario).toBe('human-loh')
    expect(next.view.seasonId).not.toBe(first.input.seasonId)
    expect(next.view.nominations?.lohId).toBe(next.view.player.id)
    expect(state.store.readForOwner(original.seasonId, original.ownerAccountId)).toEqual(old)
    const staleSeason = await (await request(state, client, '/preview/command', first.input)).json()
    expect(staleSeason).toMatchObject({ status: 'rejected', reason: 'stale_season' })
    expect((await session(state, client)).view).toEqual(next.view)
  })

  it('reports an unconfigured chat provider instead of returning a fabricated AI reply', async () => {
    const state = fixture()
    const client: Client = { cookie: '' }
    const opened = await session(state, client)
    expect(opened.chat).toMatchObject({ available: false, reason: 'provider_unconfigured' })
    const response = await request(state, client, '/preview/chat', {
      seasonId: opened.view.seasonId,
      requestId: 'unconfigured-chat',
      expectedRevision: opened.view.revision,
      targetId: 'lia',
      text: 'Какво мислиш за номинациите?',
    })
    expect(response.status).toBe(503)
    expect(await response.json()).toEqual({ status: 'rejected', reason: 'provider_unconfigured' })
    expect((await session(state, client)).view).toEqual(opened.view)
  })

  it('checks session, origin, token, body size and current season before invoking a chat adapter', async () => {
    const provider = vi.fn(async (_input: unknown, context: LivePreviewChatContext) =>
      Response.json({ status: 'test-adapter-only', seasonId: context.seasonId })
    )
    const state = fixture({ enabled: true, send: provider })
    const client: Client = { cookie: '' }
    const opened = await session(state, client)
    expect(opened.view.controllerMode).toBe('LIVE_AI')
    const body = {
      seasonId: opened.view.seasonId,
      requestId: 'guarded-chat',
      expectedRevision: opened.view.revision,
      targetId: 'lia',
      text: 'Какво мислиш за номинациите?',
    }
    expect(
      (await request(state, client, '/preview/chat', body, { origin: 'https://example.com' }))
        .status
    ).toBe(403)
    expect(
      (await request(state, client, '/preview/chat', body, { 'X-Live-Preview-Token': 'wrong' }))
        .status
    ).toBe(403)
    expect(
      (await request(state, { cookie: '', envelope: opened }, '/preview/chat', body)).status
    ).toBe(401)
    expect(
      (await request(state, client, '/preview/chat', { ...body, text: 'x'.repeat(17000) })).status
    ).toBe(413)
    const next = await session(state, client, 'human-loh')
    expect((await request(state, client, '/preview/chat', body)).status).toBe(409)
    expect(provider).not.toHaveBeenCalled()
    const response = await request(state, client, '/preview/chat', {
      ...body,
      seasonId: next.view.seasonId,
    })
    expect(response.status).toBe(200)
    expect(provider).toHaveBeenCalledTimes(1)
    expect(provider.mock.calls[0][1].ownerAccountId).toBe(
      state.creations.mock.calls[1][0].ownerAccountId
    )
    expect(provider.mock.calls[0][1].seasonId).toBe(next.view.seasonId)
    expect((await session(state, client)).view).toEqual(next.view)
  })

  it.each(['ai-loh', 'human-loh', 'human-out'])(
    'drives the %s scenario using only public commands through the actual supported boundary',
    async (scenario) => {
      const state = fixture()
      const client: Client = { cookie: '' }
      await session(state, client)
      if (scenario !== 'ai-loh') await session(state, client, scenario)
      const opening = await send(state, client, 'closeWindow')
      const { view: terminal, initialNomineeIds } = await finishSupportedDay(state, client)
      expect(terminal.dayCycle?.pulseChronicles).toHaveLength(1)
      expect(terminal.controllerMode).toBe('SIMULATED_ONLINE')
      if (scenario === 'human-out') expect(initialNomineeIds).toContain(terminal.player.id)
      // Nomination is not an enforced exit. The preview must follow the actual
      // competition, Safety and computed vote result for this contestant.
      const humanLost = terminal.dayCycle!.evictedId === terminal.player.id
      expect(terminal).toMatchObject(
        humanLost
          ? {
              day: 1,
              phase: 'week_end',
              dayCycle: { playerEliminated: true, complete: true, canAdvance: false },
            }
          : {
              day: 2,
              phase: 'week_start',
              dayCycle: { playerEliminated: false, complete: true, canAdvance: false },
            }
      )
      expect((await session(state, client)).view).toEqual(terminal)
      const replay = await (await request(state, client, '/preview/command', opening.input)).json()
      expect(replay).toEqual({
        status: 'replayed',
        receipt: opening.result.receipt,
        view: terminal,
      })
      assertPublic(replay)
    }
  )
})

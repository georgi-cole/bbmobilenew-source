import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createLiveAuthenticator } from '../../server/live/auth'
import { createLiveHttpHandler } from '../../server/live/httpHandler'
import {
  createLiveStoredSeason,
  LiveSeasonService,
  type LiveStoredSeason,
} from '../../server/live/seasonService'
import { SqliteLiveStore } from '../../server/live/sqliteStore'
import { createLiveAuthorityFixture } from '../../src/live/fixtures'

const seasonId = 'live-spike-season-1'
const baseUrl = `https://live.invalid/live/seasons/${seasonId}`
const cleanup: Array<() => void> = []

function setup() {
  const directory = mkdtempSync(join(tmpdir(), 'live-http-'))
  const store = new SqliteLiveStore<LiveStoredSeason>(join(directory, 'seasons.sqlite'))
  const initial = createLiveStoredSeason(createLiveAuthorityFixture(), ['lia', 'rae', 'finn'])
  store.create(initial)
  cleanup.push(() => {
    store.close()
    rmSync(directory, { recursive: true, force: true })
  })
  // The fake transport stands in for verified getUser, never a decoded browser token.
  const getUser = vi.fn(async (token: string) => ({
    data: {
      user:
        token === 'owner-token'
          ? { id: 'fixture-owner', email: 'test@example.invalid', email_confirmed_at: '2026-01-01' }
          : token === 'other-token'
            ? {
                id: 'other-owner',
                email: 'other@example.invalid',
                email_confirmed_at: '2026-01-01',
              }
            : null,
    },
    error: null,
  }))
  const authenticate = createLiveAuthenticator(
    { getUser },
    { enabledAccountIds: ['fixture-owner', 'other-owner'] }
  )
  const service = new LiveSeasonService(store)
  const handler = createLiveHttpHandler({ service, authenticate, enabled: true })
  return { store, initial, service, authenticate, handler, getUser }
}

function post(path: string, value: unknown, token = 'owner-token') {
  return new Request(`${baseUrl}/${path}`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify(value),
  })
}

afterEach(() => {
  for (const close of cleanup.splice(0).reverse()) close()
})

describe('isolated LIVE request boundary', () => {
  it('is disabled by default and does not verify identities or mutate storage', async () => {
    const { service, authenticate, getUser, store, initial } = setup()
    const response = await createLiveHttpHandler({ service, authenticate })(new Request(baseUrl))
    expect(response.status).toBe(503)
    expect(getUser).not.toHaveBeenCalled()
    expect(store.readForOwner(seasonId, 'fixture-owner')).toEqual(initial)
  })

  it('requires verified bearer auth and uses its identity for ownership', async () => {
    const { handler, getUser } = setup()
    expect((await handler(new Request(baseUrl))).status).toBe(401)
    expect(getUser).not.toHaveBeenCalled()
    expect(
      (await handler(new Request(baseUrl, { headers: { authorization: 'Bearer invalid-token' } })))
        .status
    ).toBe(401)
    expect(
      (await handler(new Request(baseUrl, { headers: { authorization: 'Bearer other-token' } })))
        .status
    ).toBe(404)
    const response = await handler(
      new Request(baseUrl, { headers: { authorization: 'Bearer owner-token' } })
    )
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(response.headers.has('access-control-allow-origin')).toBe(false)
    expect(await response.json()).toMatchObject({ status: 'ok', view: { seasonId, revision: 0 } })
  })

  it('accepts intent only, rejects state/owner forgery and leaves canonical state intact', async () => {
    const { handler, store, initial } = setup()
    const action = { requestId: 'move', expectedRevision: 0, actionId: 'protect', targetId: 'lia' }
    for (const field of [
      'ownerAccountId',
      'authenticatedAccountId',
      'actors',
      'domain',
      'budget',
      'controllerMode',
    ]) {
      expect((await handler(post('actions', { ...action, [field]: 'forged' }))).status).toBe(422)
    }
    expect((await handler(post('actions', action, 'other-token'))).status).toBe(404)
    expect(store.readForOwner(seasonId, 'fixture-owner')).toEqual(initial)
  })

  it('returns one receipt for retries, current mode on replay and a bounded close handoff', async () => {
    const { handler, service } = setup()
    const action = { requestId: 'move', expectedRevision: 0, actionId: 'protect', targetId: 'lia' }
    const first = await handler(post('actions', action))
    expect(first.status).toBe(200)
    const original = await first.json()
    expect(original.status).toBe('applied')
    service.continueWithSimulation(seasonId, 'fixture-owner', 'confirmed_chat_budget')
    const replay = await (await handler(post('actions', action))).json()
    expect(replay).toMatchObject({
      status: 'replayed',
      receipt: original.receipt,
      view: { controllerMode: 'SIMULATED_ONLINE', revision: 2 },
    })
    const closed = await handler(post('close', { requestId: 'close', expectedRevision: 2 }))
    expect(closed.status).toBe(200)
    const content = await closed.text()
    expect(JSON.parse(content)).toMatchObject({
      receipt: { handoff: { nextPhase: 'nominations', requiresGameAdapter: true } },
    })
    expect(content).not.toContain('nominationWeights')
    expect(content).not.toContain('ownerAccountId')
    expect(
      (await handler(post('actions', { ...action, requestId: 'new', expectedRevision: 3 }))).status
    ).toBe(409)
  })

  it('enforces JSON and byte bounds even without a content-length header', async () => {
    const { handler, store, initial } = setup()
    expect(
      (
        await handler(
          new Request(`${baseUrl}/actions`, {
            method: 'POST',
            headers: { authorization: 'Bearer owner-token' },
            body: '{}',
          })
        )
      ).status
    ).toBe(415)
    expect(
      (
        await handler(
          new Request(`${baseUrl}/actions`, {
            method: 'POST',
            headers: { authorization: 'Bearer owner-token', 'content-type': 'application/json' },
            body: '{broken',
          })
        )
      ).status
    ).toBe(400)
    expect((await handler(post('actions', { text: 'я'.repeat(10_000) }))).status).toBe(413)
    expect(store.readForOwner(seasonId, 'fixture-owner')).toEqual(initial)
  })

  it('has no creation, accounting, state import or controller routes', async () => {
    const { handler, store, initial } = setup()
    for (const path of ['budget', 'reserve', 'settle', 'state', 'controller']) {
      expect((await handler(post(path, { amount: 0 }))).status).toBe(404)
    }
    expect((await handler(new Request(baseUrl, { method: 'POST' }))).status).toBe(405)
    expect((await handler(new Request(`${baseUrl}/actions`))).status).toBe(405)
    expect(store.readForOwner(seasonId, 'fixture-owner')).toEqual(initial)
  })

  it('returns a fixed unavailable response when storage fails, without leaking private data', async () => {
    const { handler, store } = setup()
    store.close()
    const response = await handler(
      new Request(baseUrl, { headers: { authorization: 'Bearer owner-token' } })
    )
    expect(response.status).toBe(503)
    expect(await response.json()).toEqual({ error: 'live_unavailable' })
  })
})

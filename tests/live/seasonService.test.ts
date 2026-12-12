import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  createLiveStoredSeason,
  LiveSeasonService,
  type LiveStoredSeason,
} from '../../server/live/seasonService'
import { SqliteLiveStore } from '../../server/live/sqliteStore'
import { summarizeLiveBudget } from '../../src/live/budget'
import { createLiveAuthorityFixture } from '../../src/live/fixtures'

const access = { authenticatedAccountId: 'fixture-owner', enabledForAccount: true }
const seasonId = 'live-spike-season-1'
const command = {
  requestId: 'protection-1',
  expectedRevision: 0,
  actionId: 'protect',
  targetId: 'lia',
}
const cleanup: Array<() => void> = []

function setup() {
  const directory = mkdtempSync(join(tmpdir(), 'live-service-'))
  const path = join(directory, 'seasons.sqlite')
  const store = new SqliteLiveStore<LiveStoredSeason>(path)
  const initial = createLiveStoredSeason(createLiveAuthorityFixture(), ['lia', 'rae', 'finn'])
  store.create(initial)
  cleanup.push(() => {
    store.close()
    rmSync(directory, { recursive: true, force: true })
  })
  return { store, path, initial, service: new LiveSeasonService(store) }
}

afterEach(() => {
  for (const close of cleanup.splice(0).reverse()) close()
})

describe('durable LIVE season service', () => {
  it('resumes a real action after reopening and never applies its costs twice', () => {
    const { store, service, path } = setup()
    const first = service.act(seasonId, access, command)
    expect(first.status).toBe('applied')
    const persisted = store.readForOwner(seasonId, 'fixture-owner')!
    expect(persisted.authority.actors.human.resources.energy).toBe(18)
    expect(Object.keys(persisted.authority.domain.promises)).toHaveLength(1)
    store.close()
    const reopened = new SqliteLiveStore<LiveStoredSeason>(path)
    cleanup.push(() => reopened.close())
    const replay = new LiveSeasonService(reopened).act(seasonId, access, command)
    expect(replay).toEqual({ ...first, status: 'replayed' })
    expect(reopened.readForOwner(seasonId, 'fixture-owner')).toEqual(persisted)
  })

  it('checks current revision under the lock, not the earlier device view', () => {
    const { store, service, path } = setup()
    const deviceTwoStore = new SqliteLiveStore<LiveStoredSeason>(path)
    cleanup.push(() => deviceTwoStore.close())
    const deviceTwo = new LiveSeasonService(deviceTwoStore)
    expect(deviceTwo.read(seasonId, access)).toMatchObject({ status: 'ok', view: { revision: 0 } })
    expect(service.act(seasonId, access, command).status).toBe('applied')
    expect(deviceTwo.act(seasonId, access, { ...command, requestId: 'second-device' })).toEqual({
      status: 'rejected',
      reason: 'stale_revision',
    })
    expect(store.readForOwner(seasonId, 'fixture-owner')!.revision).toBe(1)
  })

  it('keeps accounting writes separate from gameplay revisions and admission survives restart', () => {
    const { store, service, path } = setup()
    const request = { requestId: 'chat:1', purpose: 'chat' as const, maxCostMicroEur: 200_000 }
    expect(service.reserveProviderWork(seasonId, 'fixture-owner', request)).toMatchObject({
      status: 'reserved',
      canDispatch: true,
    })
    expect(store.readForOwner(seasonId, 'fixture-owner')).toMatchObject({
      revision: 1,
      authority: { revision: 0 },
    })
    expect(service.act(seasonId, access, command).status).toBe('applied')
    store.close()
    const reopened = new SqliteLiveStore<LiveStoredSeason>(path)
    cleanup.push(() => reopened.close())
    const restarted = new LiveSeasonService(reopened)
    expect(restarted.reserveProviderWork(seasonId, 'fixture-owner', request)).toMatchObject({
      status: 'replayed',
      canDispatch: false,
    })
    expect(
      restarted.reserveProviderWork(seasonId, 'fixture-owner', { ...request, requestId: 'chat:2' })
    ).toMatchObject({
      status: 'denied',
      reason: 'pool_limit',
      blocking: 'in_flight',
      canDispatch: false,
    })
    expect(reopened.readForOwner(seasonId, 'fixture-owner')!.revision).toBe(2)
  })

  it('retains unknown charges and does not forfeit player chat when the NPC pool is exhausted', () => {
    const { service, store } = setup()
    const npc = { requestId: 'npc:1', purpose: 'npc' as const, maxCostMicroEur: 70_000 }
    expect(service.reserveProviderWork(seasonId, 'fixture-owner', npc)).toMatchObject({
      status: 'reserved',
    })
    expect(service.markProviderWorkUncertain(seasonId, 'fixture-owner', npc.requestId).status).toBe(
      'updated'
    )
    const revision = store.readForOwner(seasonId, 'fixture-owner')!.revision
    expect(service.markProviderWorkUncertain(seasonId, 'fixture-owner', npc.requestId).status).toBe(
      'replayed'
    )
    expect(store.readForOwner(seasonId, 'fixture-owner')!.revision).toBe(revision)
    expect(
      service.reserveProviderWork(seasonId, 'fixture-owner', {
        ...npc,
        requestId: 'npc:2',
        maxCostMicroEur: 1,
      })
    ).toMatchObject({ status: 'denied', canDispatch: false })
    expect(
      service.reserveProviderWork(seasonId, 'fixture-owner', {
        requestId: 'chat:1',
        purpose: 'chat',
        maxCostMicroEur: 20_000,
      })
    ).toMatchObject({ status: 'reserved', canDispatch: true })
    const state = store.readForOwner(seasonId, 'fixture-owner')!
    expect(state.authority.controllerMode).toBe('LIVE_AI')
    expect(summarizeLiveBudget(state.budget).total.uncertainMicroEur).toBe(70_000)
  })

  it('durably closes the window once, preserves promises/RNG and rejects further actions', () => {
    const { service, store } = setup()
    const first = service.act(seasonId, access, command)
    const before = store.readForOwner(seasonId, 'fixture-owner')!
    const close = { requestId: 'close-1', expectedRevision: 1 }
    const closed = service.closeWindow(seasonId, access, close)
    expect(closed).toMatchObject({
      status: 'applied',
      view: {
        revision: 2,
        phase: 'social_1',
        socialWindow: { status: 'CLOSED', weekendsEnabled: false },
      },
      receipt: { handoff: { nextPhase: 'nominations', requiresGameAdapter: true } },
    })
    const after = store.readForOwner(seasonId, 'fixture-owner')!
    if (after.schema !== 'live-stored-season/1') throw new Error('Expected legacy fixture')
    expect(after.authority.domain).toEqual(before.authority.domain)
    expect(after.authority.simulation).toEqual(before.authority.simulation)
    expect(after.socialWindow.closure!.nominationWeights.lia.human).toBeLessThan(0)
    expect(service.closeWindow(seasonId, access, close)).toEqual({ ...closed, status: 'replayed' })
    expect(
      service.act(seasonId, access, {
        ...command,
        requestId: 'late-action',
        actionId: 'compliment',
        expectedRevision: 2,
      })
    ).toEqual({ status: 'rejected', reason: 'closed_window' })
    const replay = service.act(seasonId, access, command)
    expect(replay).toMatchObject({
      status: 'replayed',
      view: { revision: 2, socialWindow: { status: 'CLOSED' } },
    })
    if (replay.status !== 'rejected' && first.status !== 'rejected')
      expect(replay.receipt).toEqual(first.receipt)
    expect(store.readForOwner(seasonId, 'fixture-owner')).toEqual(after)
  })

  it('shares an idempotency namespace between actions and closure', () => {
    const { service, store } = setup()
    service.act(seasonId, access, command)
    expect(
      service.closeWindow(seasonId, access, { requestId: command.requestId, expectedRevision: 1 })
    ).toMatchObject({ status: 'rejected', reason: 'idempotency_conflict' })
    service.closeWindow(seasonId, access, { requestId: 'close-1', expectedRevision: 1 })
    expect(
      service.act(seasonId, access, { ...command, requestId: 'close-1', expectedRevision: 2 })
    ).toMatchObject({ status: 'rejected', reason: 'idempotency_conflict' })
    expect(store.readForOwner(seasonId, 'fixture-owner')!.revision).toBe(2)
  })

  it('reports the current simulation mode alongside a historical LIVE receipt', () => {
    const { service, store } = setup()
    service.act(seasonId, access, command)
    const before = store.readForOwner(seasonId, 'fixture-owner')!
    service.continueWithSimulation(seasonId, 'fixture-owner', 'confirmed_chat_budget')
    const next = store.readForOwner(seasonId, 'fixture-owner')!
    expect(next.authority.domain).toEqual(before.authority.domain)
    expect(next.authority.simulation).toEqual(before.authority.simulation)
    expect(service.act(seasonId, access, command)).toMatchObject({
      status: 'replayed',
      view: { controllerMode: 'SIMULATED_ONLINE', revision: 2 },
      receipt: { controllerMode: 'LIVE_AI', revision: 1 },
    })
    expect(
      service.reserveProviderWork(seasonId, 'fixture-owner', {
        requestId: 'new-ai',
        purpose: 'chat',
        maxCostMicroEur: 100,
      })
    ).toMatchObject({ status: 'rejected', reason: 'simulation_only' })
    expect(
      service.act(seasonId, access, {
        requestId: 'sim-compliment',
        expectedRevision: 2,
        actionId: 'compliment',
        targetId: 'rae',
      }).status
    ).toBe('applied')
  })

  it('reconciles an outstanding request after closure, records overruns and never clamps cost', () => {
    const { service, store } = setup()
    service.reserveProviderWork(seasonId, 'fixture-owner', {
      requestId: 'call',
      purpose: 'chat',
      maxCostMicroEur: 100,
    })
    service.closeWindow(seasonId, access, { requestId: 'close-1', expectedRevision: 0 })
    expect(
      service.reserveProviderWork(seasonId, 'fixture-owner', {
        requestId: 'later',
        purpose: 'chat',
        maxCostMicroEur: 100,
      })
    ).toEqual({ status: 'rejected', reason: 'closed_window' })
    const settlement = { requestId: 'call', actualCostMicroEur: 150, outcome: 'failed' as const }
    expect(service.settleProviderWork(seasonId, 'fixture-owner', settlement).status).toBe('overrun')
    const state = store.readForOwner(seasonId, 'fixture-owner')!
    expect(summarizeLiveBudget(state.budget)).toMatchObject({
      frozen: true,
      total: { settledMicroEur: 150 },
    })
    expect(service.settleProviderWork(seasonId, 'fixture-owner', settlement).status).toBe(
      'replayed'
    )
    expect(store.readForOwner(seasonId, 'fixture-owner')).toEqual(state)
  })

  it('hides other seasons and private data from every public result', () => {
    const { service, store, initial } = setup()
    const other = { authenticatedAccountId: 'other-owner', enabledForAccount: true }
    expect(service.read(seasonId, other)).toEqual({ status: 'rejected', reason: 'not_found' })
    expect(service.act(seasonId, other, command)).toEqual({
      status: 'rejected',
      reason: 'not_found',
    })
    expect(
      service.closeWindow(seasonId, other, { requestId: 'close-1', expectedRevision: 0 })
    ).toEqual({ status: 'rejected', reason: 'not_found' })
    expect(service.act(seasonId, { ...access, enabledForAccount: false }, command)).toEqual({
      status: 'rejected',
      reason: 'feature_disabled',
    })
    expect(store.readForOwner(seasonId, 'fixture-owner')).toEqual(initial)
    const outputs = [
      service.read(seasonId, access),
      service.act(seasonId, access, command),
      service.closeWindow(seasonId, access, { requestId: 'close-1', expectedRevision: 1 }),
    ]
    for (const output of outputs) {
      const json = JSON.stringify(output)
      for (const field of [
        'ownerAccountId',
        'nominationWeights',
        'receipts',
        'budget',
        'simulation',
        'beliefs',
        'memories',
        'domain',
        'phaseNpcParticipantIds',
      ]) {
        expect(json).not.toContain(`"${field}"`)
      }
    }
  })
})

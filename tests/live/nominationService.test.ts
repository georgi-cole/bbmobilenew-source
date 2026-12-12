import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createLiveHttpHandler } from '../../server/live/httpHandler'
import { createLiveNominationFixture } from '../../server/live/nominationAuthority'
import {
  createLiveNominationSeason,
  createLiveStoredSeason,
  LIVE_NOMINATION_SEASON_SCHEMA,
  LiveSeasonService,
  type LiveStoredSeason,
} from '../../server/live/seasonService'
import { SqliteLiveStore } from '../../server/live/sqliteStore'
import { summarizeLiveBudget } from '../../src/live/budget'
import { createLiveAuthorityFixture } from '../../src/live/fixtures'

const cleanup: Array<() => void> = []
const close = { requestId: 'close-1', expectedRevision: 0 }
const enter = { requestId: 'advance-1', expectedRevision: 1 }
const reveal = { requestId: 'advance-2', expectedRevision: 2 }

function setup(humanLoh = false) {
  const directory = mkdtempSync(join(tmpdir(), 'live-nominations-service-'))
  const path = join(directory, 'seasons.sqlite')
  const store = new SqliteLiveStore<LiveStoredSeason>(path)
  const fixture = createLiveNominationFixture({ humanLoh })
  const initial = createLiveNominationSeason(
    fixture.authority,
    fixture.gameplay,
    fixture.gameplay.players.filter((player) => !player.isUser).map((player) => player.id)
  )
  store.create(initial)
  cleanup.push(() => {
    store.close()
    rmSync(directory, { recursive: true, force: true })
  })
  const access = { authenticatedAccountId: initial.ownerAccountId, enabledForAccount: true }
  const service = new LiveSeasonService(store)
  const saved = () => {
    const snapshot = store.readForOwner(initial.seasonId, initial.ownerAccountId)!
    if (snapshot.schema !== LIVE_NOMINATION_SEASON_SCHEMA) throw new Error('Expected v2 fixture')
    return snapshot
  }
  return { store, path, initial, service, access, seasonId: initial.seasonId, saved }
}

function progressToResults(state: ReturnType<typeof setup>) {
  expect(state.service.closeWindow(state.seasonId, state.access, close).status).toBe('applied')
  expect(state.service.advance(state.seasonId, state.access, enter).status).toBe('applied')
  expect(state.service.advance(state.seasonId, state.access, reveal).status).toBe('applied')
}

afterEach(() => {
  for (const closeStore of cleanup.splice(0).reverse()) closeStore()
})

describe('canonical LIVE nomination service', () => {
  it('keeps D0 rows on v1 and refuses to invent their missing gameplay state', () => {
    const state = setup()
    const legacy = createLiveStoredSeason(createLiveAuthorityFixture(), ['lia'])
    state.store.create(legacy)
    const access = { authenticatedAccountId: legacy.ownerAccountId, enabledForAccount: true }
    expect(state.service.advance(legacy.seasonId, access, close)).toEqual({
      status: 'rejected',
      reason: 'unsupported_snapshot',
    })
    expect(
      state.service.nominate(legacy.seasonId, access, { ...close, nomineeIds: ['lia', 'rae'] })
    ).toEqual({ status: 'rejected', reason: 'unsupported_snapshot' })
    expect(state.store.readForOwner(legacy.seasonId, legacy.ownerAccountId)).toEqual(legacy)
    expect(() =>
      createLiveNominationSeason(legacy.authority, state.initial.gameplay, ['lia'])
    ).toThrow()
  })

  it('consumes closure once and persists each canonical phase with only public results', () => {
    const state = setup()
    const closed = state.service.closeWindow(state.seasonId, state.access, close)
    expect(closed).toMatchObject({
      status: 'applied',
      view: { socialWindow: { handoff: { nextPhase: 'nominations' } } },
    })
    const entering = state.service.advance(state.seasonId, state.access, enter)
    expect(entering).toMatchObject({
      status: 'applied',
      view: { revision: 2, phase: 'nominations', nominations: { nomineeIds: [] } },
    })
    if (entering.status !== 'rejected')
      expect(entering.view.socialWindow).not.toHaveProperty('handoff')
    const beforeReveal = state.saved()
    expect(beforeReveal.gameplay.lohNominationPlan!.initialNomineeIds).toHaveLength(2)
    const result = state.service.advance(state.seasonId, state.access, reveal)
    expect(result).toMatchObject({
      status: 'applied',
      view: { revision: 3, phase: 'nomination_results' },
    })
    const saved = state.saved()
    expect(saved.revision).toBe(3)
    expect(saved.authority.revision).toBe(3)
    expect(saved.gameplay.nomineeIds).toEqual(
      beforeReveal.gameplay.lohNominationPlan!.initialNomineeIds
    )
    expect(saved.authority.context.atRiskActorIds).toEqual(saved.gameplay.nomineeIds)
    expect(Object.keys(saved.operations)).toEqual(['close-1', 'advance-1', 'advance-2'])
    for (const output of [
      closed,
      entering,
      result,
      state.service.read(state.seasonId, state.access),
    ]) {
      const json = JSON.stringify(output)
      for (const field of [
        'seed',
        'lohNominationPlan',
        'decisionReasons',
        'nominationWeights',
        'domain',
        'simulation',
        'budget',
        'operations',
        'ownerAccountId',
      ])
        expect(json).not.toContain(`"${field}"`)
    }
  })

  it('replays closure and both advances after restart without another RNG step or ceremony', () => {
    const state = setup()
    const firstClose = state.service.closeWindow(state.seasonId, state.access, close)
    const firstEnter = state.service.advance(state.seasonId, state.access, enter)
    const firstReveal = state.service.advance(state.seasonId, state.access, reveal)
    const before = state.saved()
    state.store.close()
    const reopened = new SqliteLiveStore<LiveStoredSeason>(state.path)
    cleanup.push(() => reopened.close())
    const service = new LiveSeasonService(reopened)
    const replays = [
      service.closeWindow(state.seasonId, state.access, close),
      service.advance(state.seasonId, state.access, enter),
      service.advance(state.seasonId, state.access, reveal),
    ]
    for (const [index, original] of [firstClose, firstEnter, firstReveal].entries()) {
      const replay = replays[index]
      expect(replay).toMatchObject({
        status: 'replayed',
        view: { revision: 3, phase: 'nomination_results' },
      })
      if (original.status !== 'rejected' && replay.status !== 'rejected')
        expect(replay.receipt).toEqual(original.receipt)
    }
    expect(
      service.closeWindow(state.seasonId, state.access, {
        requestId: 'new-close-after-results',
        expectedRevision: 3,
      })
    ).toEqual({ status: 'rejected', reason: 'closed_window' })
    expect(reopened.readForOwner(state.seasonId, state.initial.ownerAccountId)).toEqual(before)
  })

  it('requires closure and the current gameplay revision before a new advance', () => {
    const state = setup()
    expect(state.service.advance(state.seasonId, state.access, close)).toEqual({
      status: 'rejected',
      reason: 'closed_window',
    })
    state.service.closeWindow(state.seasonId, state.access, close)
    const device = new SqliteLiveStore<LiveStoredSeason>(state.path)
    cleanup.push(() => device.close())
    const second = new LiveSeasonService(device)
    expect(second.read(state.seasonId, state.access)).toMatchObject({ view: { revision: 1 } })
    state.service.advance(state.seasonId, state.access, enter)
    const before = state.saved()
    expect(
      second.advance(state.seasonId, state.access, { ...enter, requestId: 'other-device' })
    ).toEqual({
      status: 'rejected',
      reason: 'stale_revision',
    })
    expect(state.saved()).toEqual(before)
  })

  it('uses one request namespace for social, closure, advance and nominee commands', () => {
    const state = setup()
    const social = {
      requestId: 'social-1',
      expectedRevision: 0,
      actionId: 'protect',
      targetId: 'lia',
    }
    const first = state.service.act(state.seasonId, state.access, social)
    expect(first.status).toBe('applied')
    expect(
      state.service.closeWindow(state.seasonId, state.access, {
        ...enter,
        requestId: social.requestId,
      })
    ).toMatchObject({ reason: 'idempotency_conflict' })
    state.service.closeWindow(state.seasonId, state.access, { ...close, expectedRevision: 1 })
    expect(
      state.service.advance(state.seasonId, state.access, {
        ...enter,
        requestId: close.requestId,
        expectedRevision: 2,
      })
    ).toMatchObject({ reason: 'idempotency_conflict' })
    state.service.advance(state.seasonId, state.access, { ...enter, expectedRevision: 2 })
    expect(
      state.service.nominate(state.seasonId, state.access, {
        ...enter,
        nomineeIds: ['rae', 'finn'],
      })
    ).toMatchObject({ reason: 'idempotency_conflict' })
    state.service.advance(state.seasonId, state.access, { ...reveal, expectedRevision: 3 })
    const before = state.saved()
    const replay = state.service.act(state.seasonId, state.access, social)
    expect(replay).toMatchObject({
      status: 'replayed',
      view: { revision: 4, phase: 'nomination_results' },
    })
    if (first.status !== 'rejected' && replay.status !== 'rejected')
      expect(replay.receipt).toEqual(first.receipt)
    expect(
      state.service.advance(state.seasonId, state.access, { ...enter, expectedRevision: 4 })
    ).toMatchObject({ reason: 'idempotency_conflict' })
    expect(state.saved()).toEqual(before)
  })

  it('rejects malformed or augmented replay commands before looking up an old receipt', () => {
    const state = setup()
    progressToResults(state)
    const before = state.saved()
    for (const input of [
      null,
      [],
      { ...enter, actorId: 'human' },
      { ...enter, expectedRevision: NaN },
      { ...enter, requestId: '__proto__' },
    ]) {
      expect(state.service.advance(state.seasonId, state.access, input)).toMatchObject({
        status: 'rejected',
        reason: 'invalid_command',
      })
    }
    expect(
      state.service.closeWindow(state.seasonId, state.access, { ...close, seed: 123 })
    ).toMatchObject({ reason: 'invalid_command' })
    expect(
      state.service.nominate(state.seasonId, state.access, { ...enter, nomineeIds: ['rae'] })
    ).toMatchObject({ reason: 'invalid_command' })
    expect(state.saved()).toEqual(before)
  })

  it('keeps owner and feature checks ahead of all historical receipts', () => {
    const state = setup()
    progressToResults(state)
    const before = state.saved()
    for (const [access, reason] of [
      [{ authenticatedAccountId: 'foreign-owner', enabledForAccount: true }, 'not_found'],
      [{ authenticatedAccountId: null, enabledForAccount: true }, 'unauthenticated'],
      [{ ...state.access, enabledForAccount: false }, 'feature_disabled'],
    ] as const) {
      expect(state.service.advance(state.seasonId, access, enter)).toEqual({
        status: 'rejected',
        reason,
      })
      expect(state.service.closeWindow(state.seasonId, access, close)).toEqual({
        status: 'rejected',
        reason,
      })
      expect(
        state.service.nominate(state.seasonId, access, { ...reveal, nomineeIds: ['rae', 'finn'] })
      ).toEqual({ status: 'rejected', reason })
    }
    expect(state.saved()).toEqual(before)
  })

  it('waits for a human LOH choice and commits two legal nominees once without drawing RNG', () => {
    const state = setup(true)
    progressToResults(state)
    const before = state.saved()
    expect(state.service.read(state.seasonId, state.access)).toMatchObject({
      view: {
        nominations: { awaitingYourNominations: true, nomineeIds: [], requiredNomineeCount: 2 },
      },
    })
    expect(
      state.service.advance(state.seasonId, state.access, {
        requestId: 'past-human',
        expectedRevision: 3,
      })
    ).toMatchObject({ reason: 'pending_work' })
    const command = { requestId: 'choose-1', expectedRevision: 3, nomineeIds: ['lia', 'rae'] }
    expect(
      state.service.nominate(state.seasonId, state.access, {
        ...command,
        nomineeIds: ['human', 'rae'],
      })
    ).toMatchObject({ reason: 'invalid_target' })
    expect(
      state.service.nominate(state.seasonId, state.access, {
        ...command,
        nomineeIds: ['rae', 'rae'],
      })
    ).toMatchObject({ reason: 'invalid_target' })
    const applied = state.service.nominate(state.seasonId, state.access, command)
    expect(applied).toMatchObject({
      status: 'applied',
      view: {
        revision: 4,
        nominations: { nomineeIds: ['lia', 'rae'], awaitingYourNominations: false },
      },
    })
    const saved = state.saved()
    expect(saved.gameplay.seed).toBe(before.gameplay.seed)
    expect(saved.authority.context.atRiskActorIds).toEqual(['lia', 'rae'])
    expect(saved.gameplay.players.find((player) => player.id === 'lia')?.stats.timesNominated).toBe(
      1
    )
    expect(state.service.nominate(state.seasonId, state.access, command)).toEqual({
      ...applied,
      status: 'replayed',
    })
    expect(state.saved()).toEqual(saved)
  })

  it('reconciles an outstanding provider charge after phase changes without changing gameplay', () => {
    const state = setup()
    state.service.reserveProviderWork(state.seasonId, state.initial.ownerAccountId, {
      requestId: 'provider-1',
      purpose: 'chat',
      maxCostMicroEur: 100,
    })
    progressToResults(state)
    const before = state.saved()
    expect(before.revision).toBe(4)
    const settlement = {
      requestId: 'provider-1',
      actualCostMicroEur: 80,
      outcome: 'delivered' as const,
    }
    expect(
      state.service.settleProviderWork(state.seasonId, state.initial.ownerAccountId, settlement)
        .status
    ).toBe('updated')
    const saved = state.saved()
    expect(saved.revision).toBe(5)
    expect(saved.authority).toEqual(before.authority)
    expect(saved.gameplay).toEqual(before.gameplay)
    expect(summarizeLiveBudget(saved.budget).total.settledMicroEur).toBe(80)
    expect(
      state.service.settleProviderWork(state.seasonId, state.initial.ownerAccountId, settlement)
        .status
    ).toBe('replayed')
    expect(
      state.service.reserveProviderWork(state.seasonId, state.initial.ownerAccountId, {
        requestId: 'late-provider',
        purpose: 'chat',
        maxCostMicroEur: 1,
      })
    ).toEqual({ status: 'rejected', reason: 'closed_window' })
    expect(state.saved()).toEqual(saved)
  })

  it('advances with server simulation and refuses a local controller', () => {
    const state = setup()
    state.service.closeWindow(state.seasonId, state.access, close)
    state.service.continueWithSimulation(
      state.seasonId,
      state.initial.ownerAccountId,
      'confirmed_chat_budget'
    )
    expect(
      state.service.advance(state.seasonId, state.access, { ...enter, expectedRevision: 2 })
    ).toMatchObject({ status: 'applied', view: { controllerMode: 'SIMULATED_ONLINE' } })
    state.store.transact(state.seasonId, state.initial.ownerAccountId, (current) => ({
      next: {
        ...current,
        revision: current.revision + 1,
        authority: {
          ...current.authority,
          revision: current.authority.revision + 1,
          controllerMode: 'SIMULATED_LOCAL',
        },
      },
      value: null,
    }))
    const before = state.saved()
    expect(
      state.service.advance(state.seasonId, state.access, { ...reveal, expectedRevision: 4 })
    ).toEqual({ status: 'rejected', reason: 'local_controller' })
    expect(state.saved()).toEqual(before)
  })

  it('routes advance and human nominee submission through verified HTTP access', async () => {
    const state = setup(true)
    const handler = createLiveHttpHandler({
      service: state.service,
      enabled: true,
      authenticate: async () => ({ status: 'authenticated', access: state.access }),
    })
    const post = (operation: string, command: unknown) =>
      handler(
        new Request(`https://live.test/live/seasons/${state.seasonId}/${operation}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(command),
        })
      )
    expect((await post('close', close)).status).toBe(200)
    expect((await post('advance', { ...enter, seed: 123 })).status).toBe(422)
    expect((await post('advance', enter)).status).toBe(200)
    expect((await post('advance', reveal)).status).toBe(200)
    const chosen = await post('nominees', {
      requestId: 'choose-http',
      expectedRevision: 3,
      nomineeIds: ['lia', 'rae'],
    })
    expect(chosen.status).toBe(200)
    expect(await chosen.json()).toMatchObject({
      status: 'applied',
      view: { phase: 'nomination_results', nominations: { nomineeIds: ['lia', 'rae'] } },
    })
    expect((await post('advance', enter)).status).toBe(200)
    expect(
      (
        await post('nominees', {
          requestId: 'illegal-body',
          expectedRevision: 4,
          nomineeIds: ['lia', 'rae'],
          ownerAccountId: 'spoof',
        })
      ).status
    ).toBe(422)
  })

  it('keeps both new HTTP operations disabled unless explicitly enabled', async () => {
    const state = setup(true)
    let authCalls = 0
    const handler = createLiveHttpHandler({
      service: state.service,
      authenticate: async () => {
        authCalls += 1
        return { status: 'authenticated', access: state.access }
      },
    })
    for (const operation of ['advance', 'nominees']) {
      const response = await handler(
        new Request(`https://live.test/live/seasons/${state.seasonId}/${operation}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...enter, nomineeIds: ['lia', 'rae'] }),
        })
      )
      expect(response.status).toBe(503)
      expect(await response.json()).toEqual({ error: 'live_unavailable' })
    }
    expect(authCalls).toBe(0)
    expect(state.saved()).toEqual(state.initial)
  })
})

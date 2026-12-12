import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createLiveHttpHandler } from '../../server/live/httpHandler'
import { createLiveNominationFixture } from '../../server/live/nominationAuthority'
import {
  createLiveNominationSeason,
  createLiveStoredSeason,
  LIVE_DAY_CYCLE_SEASON_SCHEMA,
  LIVE_VOTING_SEASON_SCHEMA,
  LiveSeasonService,
  type LiveSeasonView,
  type LiveStoredSeason,
} from '../../server/live/seasonService'
import { SqliteLiveStore } from '../../server/live/sqliteStore'
import { summarizeLiveBudget } from '../../src/live/budget'
import { createLiveAuthorityFixture } from '../../src/live/fixtures'

const cleanup: Array<() => void> = []
type Method =
  | 'act'
  | 'closeWindow'
  | 'advance'
  | 'nominate'
  | 'beginSafety'
  | 'competition'
  | 'safetyDecision'
  | 'beginVoting'
  | 'vote'
  | 'confirmEviction'
  | 'beginDayCycle'
interface History {
  method: Method
  input: { requestId: string; expectedRevision: number } & Record<string, unknown>
  receipt: unknown
}

function setup(humanOut = false) {
  const directory = mkdtempSync(join(tmpdir(), 'live-day-cycle-service-'))
  const path = join(directory, 'seasons.sqlite')
  const store = new SqliteLiveStore<LiveStoredSeason>(path)
  const fixture = createLiveNominationFixture({ seed: 17 })
  if (humanOut) {
    // Choose the human contestant before provisioning; the nomination and exit stay canonical.
    const humanId = fixture.gameplay.lohNominationPlan!.initialNomineeIds[0]
    fixture.authority.humanActorId = humanId
    for (const player of fixture.gameplay.players) {
      player.isUser = player.id === humanId
      fixture.authority.actors[player.id].isHuman = player.isUser
    }
  }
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
  return {
    store,
    path,
    initial,
    service: new LiveSeasonService(store),
    sequence: 0,
    access: { authenticatedAccountId: initial.ownerAccountId, enabledForAccount: true },
    seasonId: initial.seasonId,
    history: [] as History[],
  }
}

type TestSeason = ReturnType<typeof setup>

function saved(state: TestSeason) {
  return state.store.readForOwner(state.seasonId, state.initial.ownerAccountId)!
}

function cycleSaved(state: TestSeason) {
  const snapshot = saved(state)
  if (snapshot.schema !== LIVE_DAY_CYCLE_SEASON_SCHEMA) throw new Error('Expected day-cycle season')
  return snapshot
}

function view(state: TestSeason): LiveSeasonView {
  const result = state.service.read(state.seasonId, state.access)
  if (result.status !== 'ok') throw new Error(`Unexpected read rejection: ${result.reason}`)
  return result.view
}

function command(state: TestSeason, prefix: string) {
  return { requestId: `${prefix}-${state.sequence++}`, expectedRevision: view(state).revision }
}

function send(state: TestSeason, method: Method, payload: Record<string, unknown> = {}) {
  const input = { ...command(state, method), ...payload }
  const result = state.service[method](state.seasonId, state.access, input)
  if (result.status !== 'applied')
    throw new Error(`${method}: ${result.status === 'rejected' ? result.reason : result.status}`)
  state.history.push({ method, input, receipt: result.receipt })
  return { input, result }
}

/** Use real commands and only public RPS choices to reach the prior v4 stopping point. */
function finishVoting(state: TestSeason, beforeConfirmation = false) {
  for (let step = 0; step < 160; step += 1) {
    const current = view(state)
    if (current.voting?.complete || (beforeConfirmation && current.voting?.pendingEviction)) return
    if (current.socialWindow.status === 'OPEN') send(state, 'closeWindow')
    else if (current.nominations) {
      if (current.phase !== 'nomination_results') send(state, 'advance')
      else if (current.nominations.awaitingYourNominations)
        send(state, 'nominate', { nomineeIds: ['rae', 'finn'] })
      else send(state, 'beginSafety')
    } else if (current.safety) {
      const safety = current.safety
      if (current.phase === 'social_2') send(state, 'beginVoting')
      else if (current.phase === 'pos_comp') {
        const competition = safety.competition!
        send(state, 'competition', {
          challengeId: competition.id,
          ...(competition.awaitingYourChoice
            ? { kind: 'choose', hand: 'rock' }
            : { kind: 'advance' }),
        })
      } else if (safety.awaitingYourSafetyDecision)
        send(state, 'safetyDecision', { kind: 'use', use: false })
      else if (safety.awaitingYourReplacement)
        send(state, 'safetyDecision', {
          kind: 'replace',
          targetId: safety.eligibleReplacementIds[0],
        })
      else send(state, 'advance')
    } else if (current.voting) {
      if (current.voting.awaitingYourVote)
        send(state, 'vote', { targetId: current.voting.eligibleVoteTargetIds[0] })
      else if (current.voting.pendingEviction)
        send(state, 'confirmEviction', { evicteeId: current.voting.pendingEviction.evicteeId })
      else send(state, 'advance')
    } else throw new Error('Unexpected public fixture phase')
  }
  throw new Error('Canonical fixture did not finish its finite first-day flow')
}

function reachDayTwo(state: TestSeason) {
  finishVoting(state)
  send(state, 'beginDayCycle')
  send(state, 'advance')
  send(state, 'advance')
  expect(view(state)).toMatchObject({ day: 2, phase: 'week_start' })
}

function reopen(state: TestSeason) {
  state.store.close()
  const reopened = new SqliteLiveStore<LiveStoredSeason>(state.path)
  cleanup.push(() => reopened.close())
  state.store = reopened
  state.service = new LiveSeasonService(reopened)
}

afterEach(() => {
  for (const close of cleanup.splice(0).reverse()) close()
})

describe('durable LIVE day-cycle service', () => {
  it('requires an explicitly completed v4 eviction and does not enrich earlier schemas', () => {
    const state = setup()
    const legacy = createLiveStoredSeason(createLiveAuthorityFixture(), ['lia'])
    state.store.create(legacy)
    expect(
      state.service.beginDayCycle(
        legacy.seasonId,
        {
          authenticatedAccountId: legacy.ownerAccountId,
          enabledForAccount: true,
        },
        { requestId: 'legacy-upgrade', expectedRevision: 0 }
      )
    ).toMatchObject({ reason: 'unsupported_snapshot' })
    expect(
      state.service.beginDayCycle(state.seasonId, state.access, command(state, 'early-upgrade'))
    ).toMatchObject({ reason: 'unsupported_snapshot' })
    expect(saved(state)).toEqual(state.initial)
    finishVoting(state, true)
    const pending = saved(state)
    expect(
      state.service.beginDayCycle(state.seasonId, state.access, command(state, 'pending-exit'))
    ).toMatchObject({ status: 'rejected' })
    expect(saved(state)).toEqual(pending)
    expect(state.store.readForOwner(legacy.seasonId, legacy.ownerAccountId)).toEqual(legacy)
  })

  it('preserves the v4 stopping point and read-only state until explicit promotion', () => {
    const state = setup()
    finishVoting(state)
    const before = saved(state)
    expect(before.schema).toBe(LIVE_VOTING_SEASON_SCHEMA)
    expect(view(state)).not.toHaveProperty('dayCycle')
    expect(
      state.service.advance(state.seasonId, state.access, command(state, 'old-advance'))
    ).toEqual({ status: 'rejected', reason: 'closed_window' })
    expect(saved(state)).toEqual(before)
  })

  it('promotes once without replaying resource grants or changing clocks beyond one revision', () => {
    const state = setup()
    finishVoting(state)
    const before = saved(state)
    if (before.schema !== LIVE_VOTING_SEASON_SCHEMA) throw new Error('Expected v4 source')
    const promotion = send(state, 'beginDayCycle')
    const after = cycleSaved(state)
    expect(promotion.result.receipt).toMatchObject({
      type: 'DAY_CYCLE_STARTED',
      fromDay: 1,
      day: 1,
      fromPhase: 'eviction_results',
      phase: 'eviction_results',
    })
    expect(after.authority).toEqual({
      ...before.authority,
      revision: before.authority.revision + 1,
    })
    expect(after.gameplay.seed).toBe(before.gameplay.seed)
    expect(after.socialWindow).toEqual(before.socialWindow)
    expect(after.closedWindows).toEqual(before.closedWindows)
    expect(after.budget).toEqual(before.budget)
    expect(after.revision).toBe(before.revision + 1)
    for (const [id, record] of Object.entries(before.operations))
      expect(after.operations[id]).toEqual(record)
    expect(state.service.beginDayCycle(state.seasonId, state.access, promotion.input)).toEqual({
      ...promotion.result,
      status: 'replayed',
    })
    expect(saved(state)).toEqual(after)
  })

  it('persists canonical day end and Day 2 entry separately and applies entry only once', () => {
    const state = setup()
    finishVoting(state)
    send(state, 'beginDayCycle')
    const initial = cycleSaved(state)
    const ended = send(state, 'advance')
    expect(ended.result).toMatchObject({
      receipt: { fromDay: 1, day: 1, fromPhase: 'eviction_results', phase: 'week_end' },
      view: { day: 1, phase: 'week_end', dayCycle: { completedDay: 1, canAdvance: true } },
    })
    const entered = send(state, 'advance')
    expect(entered.result).toMatchObject({
      receipt: { fromDay: 1, day: 2, fromPhase: 'week_end', phase: 'week_start' },
      view: {
        day: 2,
        phase: 'week_start',
        socialWindow: { status: 'CLOSED' },
        dayCycle: { canAdvance: false, complete: true },
      },
    })
    const after = cycleSaved(state)
    expect(after.revision).toBe(initial.revision + 2)
    expect(after.authority.revision).toBe(initial.authority.revision + 2)
    expect(after.socialWindow).toEqual(initial.socialWindow)
    expect(after.closedWindows).toEqual(initial.closedWindows)
    expect(state.service.advance(state.seasonId, state.access, entered.input)).toEqual({
      ...entered.result,
      status: 'replayed',
    })
    expect(
      state.service.advance(state.seasonId, state.access, command(state, 'past-entry'))
    ).toEqual({ status: 'rejected', reason: 'closed_window' })
    expect(saved(state)).toEqual(after)
  })

  it('replays every Day 1 operation from Day 2 after restart with its original receipt', () => {
    const state = setup()
    reachDayTwo(state)
    const before = cycleSaved(state)
    const currentView = view(state)
    reopen(state)
    expect(saved(state)).toEqual(before)
    for (const { method, input, receipt } of state.history) {
      const replay = state.service[method](state.seasonId, state.access, input)
      expect(replay).toEqual({ status: 'replayed', receipt, view: currentView })
    }
    expect(saved(state)).toEqual(before)
    expect(Object.values(before.closedWindows).every((window) => window.day === 1)).toBe(true)
    expect(before.socialWindow.day).toBe(1)
  })

  it('serializes competing promotion and advance requests from independent connections', () => {
    const state = setup()
    finishVoting(state)
    const device = new SqliteLiveStore<LiveStoredSeason>(state.path)
    cleanup.push(() => device.close())
    const second = new LiveSeasonService(device)
    for (const method of ['beginDayCycle', 'advance', 'advance'] as const) {
      const input = command(state, method)
      expect(second.read(state.seasonId, state.access)).toMatchObject({
        view: { revision: input.expectedRevision },
      })
      const first = state.service[method](state.seasonId, state.access, input)
      expect(first.status).toBe('applied')
      const before = saved(state)
      expect(second[method](state.seasonId, state.access, input)).toEqual({
        ...first,
        status: 'replayed',
      })
      expect(
        second[method](state.seasonId, state.access, {
          ...input,
          requestId: `${input.requestId}-other`,
        })
      ).toEqual({ status: 'rejected', reason: 'stale_revision' })
      expect(saved(state)).toEqual(before)
    }
    expect(view(state).day).toBe(2)
  })

  it('wraps up an eliminated human’s Day 1 but rejects entry to Day 2 without blocking replay', () => {
    const state = setup(true)
    finishVoting(state)
    expect(view(state).voting!.playerEliminated).toBe(true)
    const promotion = send(state, 'beginDayCycle')
    const ended = send(state, 'advance')
    expect(view(state)).toMatchObject({
      day: 1,
      phase: 'week_end',
      player: { resources: { energy: 0, influence: 0, info: 0 } },
      dayCycle: { playerEliminated: true, canAdvance: false, complete: true },
    })
    const before = cycleSaved(state)
    expect(
      state.service.advance(state.seasonId, state.access, command(state, 'eliminated-next-day'))
    ).toEqual({ status: 'rejected', reason: 'closed_window' })
    reopen(state)
    expect(
      state.service.beginDayCycle(state.seasonId, state.access, promotion.input)
    ).toMatchObject({ status: 'replayed' })
    expect(state.service.advance(state.seasonId, state.access, ended.input)).toEqual({
      ...ended.result,
      status: 'replayed',
    })
    for (const { method, input } of state.history)
      expect(state.service[method](state.seasonId, state.access, input).status).toBe('replayed')
    expect(saved(state)).toEqual(before)
  })

  it('settles Day 1 provider work on Day 2 without resetting budget or moving gameplay', () => {
    const state = setup()
    const request = {
      requestId: 'day-one-provider',
      purpose: 'chat' as const,
      maxCostMicroEur: 100,
    }
    expect(
      state.service.reserveProviderWork(state.seasonId, state.initial.ownerAccountId, request)
    ).toMatchObject({ status: 'reserved', canDispatch: true })
    state.service.markProviderWorkUncertain(
      state.seasonId,
      state.initial.ownerAccountId,
      request.requestId
    )
    reachDayTwo(state)
    const before = cycleSaved(state)
    expect(summarizeLiveBudget(before.budget).total.uncertainMicroEur).toBe(100)
    expect(
      state.service.reserveProviderWork(state.seasonId, state.initial.ownerAccountId, request)
    ).toMatchObject({ status: 'replayed', canDispatch: false })
    const settlement = {
      requestId: request.requestId,
      actualCostMicroEur: 80,
      outcome: 'delivered' as const,
    }
    expect(
      state.service.settleProviderWork(state.seasonId, state.initial.ownerAccountId, settlement)
        .status
    ).toBe('updated')
    const after = cycleSaved(state)
    expect(after.authority).toEqual(before.authority)
    expect(after.gameplay).toEqual(before.gameplay)
    expect(after.operations).toEqual(before.operations)
    expect(after.socialWindow).toEqual(before.socialWindow)
    expect(after.closedWindows).toEqual(before.closedWindows)
    expect(after.revision).toBe(before.revision + 1)
    expect(summarizeLiveBudget(after.budget).total.settledMicroEur).toBe(80)
    expect(
      state.service.settleProviderWork(state.seasonId, state.initial.ownerAccountId, settlement)
        .status
    ).toBe('replayed')
    expect(saved(state)).toEqual(after)
  })

  it('preserves ownership, strict bodies and the global operation namespace', () => {
    const state = setup()
    finishVoting(state)
    const input = command(state, 'promote')
    const before = saved(state)
    for (const [access, reason] of [
      [{ authenticatedAccountId: null, enabledForAccount: true }, 'unauthenticated'],
      [{ authenticatedAccountId: 'foreign', enabledForAccount: true }, 'not_found'],
      [{ ...state.access, enabledForAccount: false }, 'feature_disabled'],
    ] as const)
      expect(state.service.beginDayCycle(state.seasonId, access, input)).toEqual({
        status: 'rejected',
        reason,
      })
    for (const extra of [
      { day: 2 },
      { seed: 1 },
      { ownerAccountId: 'spoof' },
      { gameplay: {} },
      { resources: {} },
    ]) {
      expect(
        state.service.beginDayCycle(state.seasonId, state.access, { ...input, ...extra })
      ).toMatchObject({ reason: 'invalid_command' })
    }
    expect(
      state.service.beginDayCycle(state.seasonId, state.access, state.history[0].input)
    ).toMatchObject({ reason: 'idempotency_conflict' })
    expect(saved(state)).toEqual(before)
  })

  it('retains simulation mode and admits no social or provider work at the Day 2 stopping point', () => {
    const state = setup()
    finishVoting(state)
    state.service.continueWithSimulation(
      state.seasonId,
      state.initial.ownerAccountId,
      'confirmed_chat_budget'
    )
    send(state, 'beginDayCycle')
    send(state, 'advance')
    send(state, 'advance')
    const before = saved(state)
    expect(view(state).controllerMode).toBe('SIMULATED_ONLINE')
    expect(
      state.service.act(state.seasonId, state.access, {
        ...command(state, 'closed-social'),
        actionId: 'compliment',
        targetId: 'lia',
      })
    ).toMatchObject({ reason: 'closed_window' })
    expect(
      state.service.closeWindow(state.seasonId, state.access, command(state, 'closed-window'))
    ).toMatchObject({ reason: 'closed_window' })
    expect(
      state.service.reserveProviderWork(state.seasonId, state.initial.ownerAccountId, {
        requestId: 'day-two-provider',
        purpose: 'chat',
        maxCostMicroEur: 1,
      })
    ).toMatchObject({ reason: 'closed_window' })
    expect(saved(state)).toEqual(before)
  })

  it.each([
    'unknown_receipt_window',
    'rewritten_current_day',
    'forged_receipt_day',
    'coerced_receipt_phases',
  ] as const)('rejects corrupted historical window and day-cycle metadata: %s', (corruption) => {
    const state = setup()
    reachDayTwo(state)
    state.store.transact(state.seasonId, state.initial.ownerAccountId, (current) => {
      if (current.schema !== LIVE_DAY_CYCLE_SEASON_SCHEMA)
        throw new Error('Expected day-cycle state')
      const next = structuredClone(current)
      next.revision += 1
      if (corruption === 'unknown_receipt_window') {
        Object.assign(next.operations[state.history[0].input.requestId].receipt, {
          windowId: `${state.seasonId}:2:social_1`,
        })
      } else if (corruption === 'rewritten_current_day') {
        next.socialWindow.day = 2
        next.socialWindow.id = `${state.seasonId}:2:social_2`
      } else {
        const promotion = state.history.find((entry) => entry.method === 'beginDayCycle')!
        Object.assign(
          next.operations[promotion.input.requestId].receipt,
          corruption === 'forged_receipt_day'
            ? { fromDay: 2 }
            : { fromPhase: ['eviction_results'], phase: ['eviction_results'] }
        )
      }
      return { next, value: null }
    })
    expect(() => state.service.read(state.seasonId, state.access)).toThrow()
  })

  it('exposes only the public day-cycle view through a strict disabled-by-default HTTP route', async () => {
    const state = setup()
    finishVoting(state)
    let authCalls = 0
    const authenticate = async () => {
      authCalls += 1
      return { status: 'authenticated' as const, access: state.access }
    }
    const enabled = createLiveHttpHandler({ service: state.service, enabled: true, authenticate })
    const disabled = createLiveHttpHandler({ service: state.service, authenticate })
    const post = (handler: typeof enabled, input: unknown) =>
      handler(
        new Request(`https://live.test/live/seasons/${state.seasonId}/day-cycle/start`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(input),
        })
      )
    const input = command(state, 'http-promote')
    expect((await post(disabled, input)).status).toBe(503)
    expect(authCalls).toBe(0)
    expect((await post(enabled, { ...input, day: 2 })).status).toBe(422)
    const begun = await post(enabled, input)
    expect(begun.status).toBe(200)
    expect(await begun.json()).toMatchObject({ status: 'applied', view: { dayCycle: { day: 1 } } })
    send(state, 'advance')
    send(state, 'advance')
    const replay = await post(enabled, input)
    expect(replay.status).toBe(200)
    const body = await replay.json()
    expect(body).toMatchObject({ status: 'replayed', view: { day: 2, phase: 'week_start' } })
    expect(JSON.stringify(body)).not.toMatch(
      /"(?:seed|authority|domain|operations|votes|voteResults|safetyCheckpoint|votingCheckpoint|exitRecord|closedWindows|lohNominationPlan|decisionReasons)"\s*:/
    )
  })
})

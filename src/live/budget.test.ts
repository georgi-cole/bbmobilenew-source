// @vitest-environment node
import { describe, expect, it } from 'vitest'
import {
  createLiveBudget,
  markLiveBudgetUncertain,
  reserveLiveBudget,
  settleLiveBudget,
  summarizeLiveBudget,
  type LiveBudgetRequest,
} from './budget'

describe('LIVE provider budget admission', () => {
  it('reserves the full worst case before dispatch and rejects a competing request', () => {
    const initial = createLiveBudget()
    const first = reserveLiveBudget(initial, {
      requestId: 'chat-1',
      purpose: 'chat',
      maxCostMicroEur: 299_999,
    })
    expect(first.status).toBe('reserved')
    const competing = reserveLiveBudget(first.state, {
      requestId: 'chat-2',
      purpose: 'chat',
      maxCostMicroEur: 2,
    })
    expect(competing).toMatchObject({
      status: 'denied',
      reason: 'pool_limit',
      blocking: 'in_flight',
    })
    expect(competing.state).toBe(first.state)
    expect(initial.reservations).toHaveLength(0)
    const lastMicroEuro = reserveLiveBudget(first.state, {
      requestId: 'chat-3',
      purpose: 'chat',
      maxCostMicroEur: 1,
    })
    expect(lastMicroEuro.status).toBe('reserved')
    expect(summarizeLiveBudget(lastMicroEuro.state).pools.chat.committedMicroEur).toBe(300_000)
  })

  it('protects the entire player chat pool after NPC funds are spent', () => {
    const reserved = reserveLiveBudget(createLiveBudget(), {
      requestId: 'npc-1',
      purpose: 'npc',
      maxCostMicroEur: 70_000,
    })
    const spent = settleLiveBudget(reserved.state, {
      requestId: 'npc-1',
      actualCostMicroEur: 70_000,
      outcome: 'delivered',
    })
    expect(
      reserveLiveBudget(spent.state, { requestId: 'npc-2', purpose: 'npc', maxCostMicroEur: 1 })
    ).toMatchObject({
      status: 'denied',
      reason: 'pool_limit',
      pool: 'npc',
      blocking: 'settled_cost',
    })
    const chat = reserveLiveBudget(spent.state, {
      requestId: 'player-1',
      purpose: 'chat',
      maxCostMicroEur: 300_000,
    })
    expect(chat.status).toBe('reserved')
    expect(summarizeLiveBudget(chat.state).total.committedMicroEur).toBe(370_000)
  })

  it('keeps timeout costs reserved until known billing is explicitly reconciled', () => {
    const reserved = reserveLiveBudget(createLiveBudget(), {
      requestId: 'timeout-1',
      purpose: 'chat',
      maxCostMicroEur: 300_000,
    })
    const timedOut = markLiveBudgetUncertain(reserved.state, 'timeout-1')
    expect(summarizeLiveBudget(timedOut.state).total).toMatchObject({
      activeMicroEur: 0,
      uncertainMicroEur: 300_000,
      committedMicroEur: 300_000,
    })
    expect(markLiveBudgetUncertain(timedOut.state, 'timeout-1').status).toBe('replayed')
    expect(
      reserveLiveBudget(timedOut.state, { requestId: 'next', purpose: 'chat', maxCostMicroEur: 1 })
    ).toMatchObject({ status: 'denied', blocking: 'in_flight' })
    const reconciled = settleLiveBudget(timedOut.state, {
      requestId: 'timeout-1',
      actualCostMicroEur: 400,
      outcome: 'failed',
    })
    expect(summarizeLiveBudget(reconciled.state).total.committedMicroEur).toBe(400)
    expect(
      reserveLiveBudget(reconciled.state, {
        requestId: 'next',
        purpose: 'chat',
        maxCostMicroEur: 299_600,
      }).status
    ).toBe('reserved')
  })

  it('replays identical IDs without reserving or settling twice and rejects changed payloads', () => {
    const request = { requestId: 'same', purpose: 'chat', maxCostMicroEur: 3_000 } as const
    const reserved = reserveLiveBudget(createLiveBudget(), request)
    expect(reserveLiveBudget(reserved.state, request)).toMatchObject({
      status: 'replayed',
      state: reserved.state,
    })
    expect(reserveLiveBudget(reserved.state, { ...request, maxCostMicroEur: 3_001 })).toMatchObject(
      { status: 'denied', reason: 'request_id_conflict' }
    )
    expect(reserveLiveBudget(reserved.state, { ...request, purpose: 'npc' })).toMatchObject({
      status: 'denied',
      reason: 'request_id_conflict',
    })
    const settlement = {
      requestId: 'same',
      actualCostMicroEur: 2_500,
      outcome: 'delivered',
    } as const
    const settled = settleLiveBudget(reserved.state, settlement)
    expect(settleLiveBudget(settled.state, settlement)).toMatchObject({ status: 'replayed' })
    expect(settleLiveBudget(settled.state, { ...settlement, actualCostMicroEur: 0 })).toMatchObject(
      { status: 'denied', reason: 'settlement_conflict' }
    )
    expect(reserveLiveBudget(settled.state, request).status).toBe('replayed')
    expect(markLiveBudgetUncertain(settled.state, 'same')).toMatchObject({
      status: 'denied',
      reason: 'already_settled',
    })
    expect(summarizeLiveBudget(settled.state).total.committedMicroEur).toBe(2_500)
  })

  it('allows one bounded retry of a failed or uncertain primary operation only', () => {
    const original = { requestId: 'original', purpose: 'chat', maxCostMicroEur: 3_000 } as const
    const retry = {
      requestId: 'retry',
      purpose: 'retry',
      retryOf: 'original',
      maxCostMicroEur: 3_000,
    } as const
    expect(reserveLiveBudget(createLiveBudget(), retry)).toMatchObject({
      status: 'denied',
      reason: 'retry_not_allowed',
    })
    const active = reserveLiveBudget(createLiveBudget(), original)
    expect(reserveLiveBudget(active.state, retry).status).toBe('denied')
    const uncertain = markLiveBudgetUncertain(active.state, 'original')
    expect(reserveLiveBudget(uncertain.state, { ...retry, maxCostMicroEur: 3_001 })).toMatchObject({
      status: 'denied',
      reason: 'retry_cost_exceeds_original',
    })
    const retried = reserveLiveBudget(uncertain.state, retry)
    expect(retried.status).toBe('reserved')
    const summary = summarizeLiveBudget(retried.state)
    expect(summary.total.committedMicroEur).toBe(6_000)
    expect(summary.pools.chat.uncertainMicroEur).toBe(3_000)
    expect(summary.pools.recovery.activeMicroEur).toBe(3_000)
    expect(reserveLiveBudget(retried.state, retry).status).toBe('replayed')
    expect(reserveLiveBudget(retried.state, { ...retry, requestId: 'retry-again' })).toMatchObject({
      status: 'denied',
      reason: 'retry_already_reserved',
    })
    const timedOutAgain = markLiveBudgetUncertain(retried.state, 'retry')
    expect(
      reserveLiveBudget(timedOutAgain.state, { ...retry, requestId: 'chain', retryOf: 'retry' })
    ).toMatchObject({ status: 'denied', reason: 'retry_not_allowed' })
    const delivered = settleLiveBudget(active.state, {
      requestId: 'original',
      actualCostMicroEur: 2_000,
      outcome: 'delivered',
    })
    expect(reserveLiveBudget(delivered.state, retry).status).toBe('denied')
    const failed = settleLiveBudget(active.state, {
      requestId: 'original',
      actualCostMicroEur: 0,
      outcome: 'failed',
    })
    expect(reserveLiveBudget(failed.state, retry).status).toBe('reserved')
  })

  it('bounds total committed cost including uncertain primary calls and retries at EUR 0.40', () => {
    let state = reserveLiveBudget(createLiveBudget(), {
      requestId: 'chat',
      purpose: 'chat',
      maxCostMicroEur: 300_000,
    }).state
    state = reserveLiveBudget(state, {
      requestId: 'npc',
      purpose: 'npc',
      maxCostMicroEur: 70_000,
    }).state
    state = markLiveBudgetUncertain(state, 'chat').state
    const last = reserveLiveBudget(state, {
      requestId: 'recovery',
      purpose: 'retry',
      retryOf: 'chat',
      maxCostMicroEur: 30_000,
    })
    expect(last.status).toBe('reserved')
    expect(summarizeLiveBudget(last.state).total.committedMicroEur).toBe(400_000)
    const npcTimedOut = markLiveBudgetUncertain(last.state, 'npc')
    expect(
      reserveLiveBudget(npcTimedOut.state, {
        requestId: 'recovery-npc',
        purpose: 'retry',
        retryOf: 'npc',
        maxCostMicroEur: 1,
      })
    ).toMatchObject({ status: 'denied', reason: 'pool_limit', pool: 'recovery' })
  })

  it('records an overrun in full, freezes new work and still reconciles outstanding costs', () => {
    let state = reserveLiveBudget(createLiveBudget(), {
      requestId: 'bad-bound',
      purpose: 'npc',
      maxCostMicroEur: 70_000,
    }).state
    state = reserveLiveBudget(state, {
      requestId: 'pending',
      purpose: 'chat',
      maxCostMicroEur: 3_000,
    }).state
    const overrun = settleLiveBudget(state, {
      requestId: 'bad-bound',
      actualCostMicroEur: 80_000,
      outcome: 'delivered',
    })
    expect(overrun.status).toBe('overrun')
    expect(overrun.state.breaches).toEqual([
      { requestId: 'bad-bound', reservedMicroEur: 70_000, actualMicroEur: 80_000 },
    ])
    expect(summarizeLiveBudget(overrun.state)).toMatchObject({
      frozen: true,
      total: { settledMicroEur: 80_000, committedMicroEur: 83_000 },
    })
    expect(
      reserveLiveBudget(overrun.state, { requestId: 'more', purpose: 'chat', maxCostMicroEur: 1 })
    ).toMatchObject({ status: 'denied', reason: 'accounting_frozen' })
    const reconciled = settleLiveBudget(overrun.state, {
      requestId: 'pending',
      actualCostMicroEur: 2_000,
      outcome: 'failed',
    })
    expect(reconciled.status).toBe('updated')
    expect(summarizeLiveBudget(reconciled.state).total.committedMicroEur).toBe(82_000)
    expect(summarizeLiveBudget(reconciled.state).frozen).toBe(true)
  })

  it.each([0, -1, 0.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1])(
    'rejects invalid reservation amounts: %s',
    (amount) => {
      const state = createLiveBudget()
      expect(
        reserveLiveBudget(state, { requestId: 'invalid', purpose: 'chat', maxCostMicroEur: amount })
      ).toEqual({ status: 'denied', state, reason: 'invalid_request' })
    }
  )

  it('rejects invalid IDs/purposes and unknown or malformed settlements', () => {
    const state = createLiveBudget()
    for (const request of [
      { requestId: '', purpose: 'chat', maxCostMicroEur: 1 },
      { requestId: 'trailing-newline\n', purpose: 'chat', maxCostMicroEur: 1 },
      { requestId: '__proto__', purpose: 'chat', maxCostMicroEur: 1 },
      { requestId: 'x'.repeat(129), purpose: 'chat', maxCostMicroEur: 1 },
      { requestId: 'bad', purpose: 'recovery', maxCostMicroEur: 1 },
      { requestId: 'same', purpose: 'retry', retryOf: 'same', maxCostMicroEur: 1 },
    ]) {
      expect(reserveLiveBudget(state, request as LiveBudgetRequest)).toMatchObject({
        status: 'denied',
        reason: 'invalid_request',
      })
    }
    expect(
      reserveLiveBudget(state, {
        requestId: 'huge',
        purpose: 'chat',
        maxCostMicroEur: Number.MAX_SAFE_INTEGER,
      })
    ).toMatchObject({ status: 'denied', reason: 'pool_limit' })
    expect(
      settleLiveBudget(state, { requestId: 'missing', actualCostMicroEur: 0, outcome: 'failed' })
    ).toMatchObject({ status: 'denied', reason: 'unknown_request' })
    expect(
      settleLiveBudget(state, { requestId: 'missing', actualCostMicroEur: -1, outcome: 'failed' })
    ).toMatchObject({ status: 'denied', reason: 'invalid_request' })
  })
})

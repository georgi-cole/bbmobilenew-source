/**
 * Server-owned LIVE accounting in integer millionths of one euro.
 * These pure transitions MUST be persisted inside a transaction / compare-and-swap
 * operation before dispatching a provider call. An in-memory result is not a lock.
 * Client input must never supply this ledger or select a recovery reservation.
 */
export const LIVE_BUDGET_POLICY = Object.freeze({
  currency: 'EUR' as const,
  retailPriceMicroEur: 1_990_000,
  serviceTargetMicroEur: 600_000,
  aiLimitMicroEur: 400_000,
  pools: Object.freeze({ chat: 300_000, npc: 70_000, recovery: 30_000 }),
})

export type LiveBudgetPool = keyof typeof LIVE_BUDGET_POLICY.pools

export type LiveBudgetRequest = {
  requestId: string
  maxCostMicroEur: number
} & ({ purpose: 'chat' | 'npc' } | { purpose: 'retry'; retryOf: string })

export interface LiveBudgetReservation {
  readonly request: Readonly<LiveBudgetRequest>
  readonly pool: LiveBudgetPool
  readonly status: 'reserved' | 'uncertain' | 'settled'
  readonly actualCostMicroEur: number | null
  readonly outcome: 'delivered' | 'failed' | null
}

export interface LiveBudgetBreach {
  readonly requestId: string
  readonly reservedMicroEur: number
  readonly actualMicroEur: number
}

/** Internal server data; not a client-writable budget or a public API response. */
export interface LiveBudgetState {
  readonly reservations: readonly LiveBudgetReservation[]
  readonly breaches: readonly LiveBudgetBreach[]
}

export interface LiveBudgetTotals {
  settledMicroEur: number
  activeMicroEur: number
  uncertainMicroEur: number
  committedMicroEur: number
}

export type LiveBudgetDenial =
  | 'invalid_request'
  | 'request_id_conflict'
  | 'unknown_request'
  | 'retry_not_allowed'
  | 'retry_already_reserved'
  | 'retry_cost_exceeds_original'
  | 'settlement_conflict'
  | 'already_settled'
  | 'accounting_frozen'
  | 'pool_limit'
  | 'global_limit'

interface LiveBudgetRejectedResult {
  status: 'denied'
  state: LiveBudgetState
  reason: LiveBudgetDenial
  pool?: LiveBudgetPool
  /** Applies to this request/category; it never forfeits another pool's rights. */
  blocking?: 'settled_cost' | 'in_flight'
}

export type LiveBudgetReservationResult =
  | {
      /** Only a new `reserved` result authorizes a provider dispatch after persistence. */
      status: 'reserved' | 'replayed'
      state: LiveBudgetState
      reservation: LiveBudgetReservation
    }
  | LiveBudgetRejectedResult

export type LiveBudgetUpdateResult =
  | {
      status: 'updated' | 'replayed' | 'overrun'
      state: LiveBudgetState
      reservation: LiveBudgetReservation
    }
  | LiveBudgetRejectedResult

const REQUEST_ID = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/

function validId(value: unknown): value is string {
  return typeof value === 'string' && value.trim() === value && REQUEST_ID.test(value)
}

function validAmount(value: unknown, allowZero = false): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= (allowZero ? 0 : 1)
}

function validRequest(request: LiveBudgetRequest): boolean {
  if (!request || !validId(request.requestId) || !validAmount(request.maxCostMicroEur)) return false
  if (request.purpose === 'retry') {
    return validId(request.retryOf) && request.retryOf !== request.requestId
  }
  return (request.purpose === 'chat' || request.purpose === 'npc') && !('retryOf' in request)
}

function sameRequest(left: Readonly<LiveBudgetRequest>, right: LiveBudgetRequest): boolean {
  return (
    left.requestId === right.requestId &&
    left.purpose === right.purpose &&
    left.maxCostMicroEur === right.maxCostMicroEur &&
    (left.purpose !== 'retry' || (right.purpose === 'retry' && left.retryOf === right.retryOf))
  )
}

function emptyTotals(): LiveBudgetTotals {
  return { settledMicroEur: 0, activeMicroEur: 0, uncertainMicroEur: 0, committedMicroEur: 0 }
}

function safeSum(left: number, right: number): number {
  const sum = left + right
  if (!Number.isSafeInteger(sum))
    throw new RangeError('LIVE budget accounting exceeds safe integers')
  return sum
}

function addReservation(totals: LiveBudgetTotals, reservation: LiveBudgetReservation): void {
  const amount =
    reservation.status === 'settled'
      ? reservation.actualCostMicroEur
      : reservation.request.maxCostMicroEur
  if (!validAmount(amount, reservation.status === 'settled')) {
    throw new RangeError('LIVE budget ledger contains an invalid cost')
  }
  const field =
    reservation.status === 'settled'
      ? 'settledMicroEur'
      : reservation.status === 'uncertain'
        ? 'uncertainMicroEur'
        : 'activeMicroEur'
  totals[field] = safeSum(totals[field], amount)
  totals.committedMicroEur = safeSum(totals.committedMicroEur, amount)
}

export function createLiveBudget(): LiveBudgetState {
  return { reservations: [], breaches: [] }
}

/** Overruns remain fully charged in these totals; no cost is clamped to a limit. */
export function summarizeLiveBudget(state: LiveBudgetState): {
  total: LiveBudgetTotals
  pools: Record<LiveBudgetPool, LiveBudgetTotals>
  frozen: boolean
} {
  const total = emptyTotals()
  const pools = { chat: emptyTotals(), npc: emptyTotals(), recovery: emptyTotals() }
  for (const reservation of state.reservations) {
    addReservation(total, reservation)
    addReservation(pools[reservation.pool], reservation)
  }
  return { total, pools, frozen: state.breaches.length > 0 }
}

export function reserveLiveBudget(
  state: LiveBudgetState,
  request: LiveBudgetRequest,
  enforceSeasonCap = true
): LiveBudgetReservationResult {
  if (!validRequest(request)) return { status: 'denied', state, reason: 'invalid_request' }
  const existing = state.reservations.find((item) => item.request.requestId === request.requestId)
  if (existing) {
    return sameRequest(existing.request, request)
      ? { status: 'replayed', state, reservation: existing }
      : { status: 'denied', state, reason: 'request_id_conflict' }
  }
  if (state.breaches.length > 0) return { status: 'denied', state, reason: 'accounting_frozen' }

  const pool = request.purpose === 'retry' ? 'recovery' : request.purpose
  if (request.purpose === 'retry') {
    const original = state.reservations.find((item) => item.request.requestId === request.retryOf)
    // Recovery is one bounded retry of the SAME logical operation. An ordinary
    // call, a delivered operation, an active call, or a retry chain cannot use it.
    if (
      !original ||
      original.request.purpose === 'retry' ||
      (original.status !== 'uncertain' &&
        !(original.status === 'settled' && original.outcome === 'failed'))
    ) {
      return { status: 'denied', state, reason: 'retry_not_allowed' }
    }
    if (
      state.reservations.some(
        (item) => item.request.purpose === 'retry' && item.request.retryOf === request.retryOf
      )
    ) {
      return { status: 'denied', state, reason: 'retry_already_reserved' }
    }
    if (request.maxCostMicroEur > original.request.maxCostMicroEur) {
      return { status: 'denied', state, reason: 'retry_cost_exceeds_original' }
    }
  }

  const summary = summarizeLiveBudget(state)
  const poolTotals = summary.pools[pool]
  const poolLimit = LIVE_BUDGET_POLICY.pools[pool]
  // Subtraction avoids unsafe addition for otherwise-valid very large requests.
  if (enforceSeasonCap && request.maxCostMicroEur > poolLimit - poolTotals.committedMicroEur) {
    return {
      status: 'denied',
      state,
      reason: 'pool_limit',
      pool,
      blocking:
        request.maxCostMicroEur > poolLimit - poolTotals.settledMicroEur
          ? 'settled_cost'
          : 'in_flight',
    }
  }
  if (
    enforceSeasonCap &&
    request.maxCostMicroEur > LIVE_BUDGET_POLICY.aiLimitMicroEur - summary.total.committedMicroEur
  ) {
    return {
      status: 'denied',
      state,
      reason: 'global_limit',
      pool,
      blocking:
        request.maxCostMicroEur > LIVE_BUDGET_POLICY.aiLimitMicroEur - summary.total.settledMicroEur
          ? 'settled_cost'
          : 'in_flight',
    }
  }

  const reservation: LiveBudgetReservation = {
    request: { ...request },
    pool,
    status: 'reserved',
    actualCostMicroEur: null,
    outcome: null,
  }
  return {
    status: 'reserved',
    state: { ...state, reservations: [...state.reservations, reservation] },
    reservation,
  }
}

function replaceReservation(
  state: LiveBudgetState,
  replacement: LiveBudgetReservation
): LiveBudgetState {
  return {
    ...state,
    reservations: state.reservations.map((item) =>
      item.request.requestId === replacement.request.requestId ? replacement : item
    ),
  }
}

/** A timeout never frees a financial reservation. Only a verified settlement does. */
export function markLiveBudgetUncertain(
  state: LiveBudgetState,
  requestId: string
): LiveBudgetUpdateResult {
  if (!validId(requestId)) return { status: 'denied', state, reason: 'invalid_request' }
  const existing = state.reservations.find((item) => item.request.requestId === requestId)
  if (!existing) return { status: 'denied', state, reason: 'unknown_request' }
  if (existing.status === 'settled') return { status: 'denied', state, reason: 'already_settled' }
  if (existing.status === 'uncertain') return { status: 'replayed', state, reservation: existing }
  const reservation: LiveBudgetReservation = { ...existing, status: 'uncertain' }
  return { status: 'updated', state: replaceReservation(state, reservation), reservation }
}

/**
 * Call only after provider usage / billing is known. A failed or undelivered
 * operation can still cost money. User-visible chat credits are a separate ledger.
 * Reconciliation stays available after an overrun so outstanding charges are kept.
 */
export function settleLiveBudget(
  state: LiveBudgetState,
  settlement: {
    requestId: string
    actualCostMicroEur: number
    outcome: 'delivered' | 'failed'
  }
): LiveBudgetUpdateResult {
  if (
    !settlement ||
    !validId(settlement.requestId) ||
    !validAmount(settlement.actualCostMicroEur, true) ||
    (settlement.outcome !== 'delivered' && settlement.outcome !== 'failed')
  ) {
    return { status: 'denied', state, reason: 'invalid_request' }
  }
  const existing = state.reservations.find(
    (item) => item.request.requestId === settlement.requestId
  )
  if (!existing) return { status: 'denied', state, reason: 'unknown_request' }
  if (existing.status === 'settled') {
    return existing.actualCostMicroEur === settlement.actualCostMicroEur &&
      existing.outcome === settlement.outcome
      ? { status: 'replayed', state, reservation: existing }
      : { status: 'denied', state, reason: 'settlement_conflict' }
  }
  const reservation: LiveBudgetReservation = {
    ...existing,
    status: 'settled',
    actualCostMicroEur: settlement.actualCostMicroEur,
    outcome: settlement.outcome,
  }
  const overrun = settlement.actualCostMicroEur > existing.request.maxCostMicroEur
  const next = replaceReservation(state, reservation)
  return {
    status: overrun ? 'overrun' : 'updated',
    state: overrun
      ? {
          ...next,
          breaches: [
            ...state.breaches,
            {
              requestId: settlement.requestId,
              reservedMicroEur: existing.request.maxCostMicroEur,
              actualMicroEur: settlement.actualCostMicroEur,
            },
          ],
        }
      : next,
    reservation,
  }
}

import {
  applyLiveSocialCommand,
  continueLiveSeasonWithSimulation,
  LIVE_AUTHORITY_SCHEMA,
  LIVE_SPIKE_RULES_REVISION,
  type LiveAuthoritySnapshot,
  type LiveSocialReceipt,
  type LiveSocialRejection,
  type LiveVerifiedAccess,
} from '../../src/live/authority'
import {
  createLiveBudget,
  markLiveBudgetUncertain,
  reserveLiveBudget,
  settleLiveBudget,
  type LiveBudgetRequest,
  type LiveBudgetReservationResult,
  type LiveBudgetState,
  type LiveBudgetUpdateResult,
} from '../../src/live/budget'
import {
  closeLiveSocialWindow,
  createLiveSocialWindow,
  type LiveSocialWindow,
  type LiveSocialWindowReceipt,
} from './socialWindow'
import type { LiveStoreTransactionResult } from './sqliteStore'

export const LIVE_STORED_SEASON_SCHEMA = 'live-stored-season/1' as const

/** Internal document. Storage and gameplay revisions deliberately have different clocks. */
export interface LiveStoredSeason {
  schema: typeof LIVE_STORED_SEASON_SCHEMA
  seasonId: string
  ownerAccountId: string
  /** Changes on every durable write, including provider accounting. */
  revision: number
  authority: LiveAuthoritySnapshot
  budget: LiveBudgetState
  socialWindow: LiveSocialWindow
}

export interface LiveSeasonStore {
  create(snapshot: LiveStoredSeason): boolean
  readForOwner(seasonId: string, ownerAccountId: string): LiveStoredSeason | null
  transact<R>(
    seasonId: string,
    ownerAccountId: string,
    callback: (current: LiveStoredSeason) => { next: LiveStoredSeason; value: R }
  ): LiveStoreTransactionResult<R>
}

/** This explicit allowlist projection is the only state returned to a player. */
export interface LiveSeasonView {
  seasonId: string
  revision: number
  controllerMode: LiveAuthoritySnapshot['controllerMode']
  day: number
  phase: string
  socialWindow: {
    id: string
    status: LiveSocialWindow['status']
    weekendsEnabled: false
    handoff?: LiveSocialWindowReceipt['handoff']
  }
  player: {
    id: string
    resources: LiveSocialReceipt['remainingResources']
  }
  activeActorIds: string[]
}

export type LiveServiceRejection =
  | LiveSocialRejection
  | 'not_found'
  | 'invalid_window'
  | 'pending_work'

export type LiveServiceFailure = { status: 'rejected'; reason: LiveServiceRejection }
export type LiveCommandResponse<R> =
  | { status: 'applied' | 'replayed'; view: LiveSeasonView; receipt: R }
  | LiveServiceFailure
export type LiveReadResponse = { status: 'ok'; view: LiveSeasonView } | LiveServiceFailure

type WithoutBudgetState<T> = T extends { state: LiveBudgetState } ? Omit<T, 'state'> : never
export type LiveProviderReservationResponse =
  | (WithoutBudgetState<LiveBudgetReservationResult> & {
      /** True only after a NEW reservation has committed. A replay never dispatches. */
      canDispatch: boolean
    })
  | { status: 'rejected'; reason: 'not_found' | 'closed_window' | 'simulation_only' }
export type LiveProviderUpdateResponse =
  | WithoutBudgetState<LiveBudgetUpdateResult>
  | { status: 'rejected'; reason: 'not_found' }

function authorize(access: LiveVerifiedAccess): LiveServiceFailure | null {
  if (!access.authenticatedAccountId) return { status: 'rejected', reason: 'unauthenticated' }
  if (!access.enabledForAccount) return { status: 'rejected', reason: 'feature_disabled' }
  return null
}

function assertStoredSeason(season: LiveStoredSeason): void {
  const { authority, socialWindow } = season
  if (
    season.schema !== LIVE_STORED_SEASON_SCHEMA ||
    authority.schema !== LIVE_AUTHORITY_SCHEMA ||
    authority.rulesRevision !== LIVE_SPIKE_RULES_REVISION ||
    authority.seasonId !== season.seasonId ||
    authority.ownerAccountId !== season.ownerAccountId ||
    !Number.isSafeInteger(authority.revision) ||
    authority.revision < 0 ||
    authority.revision > season.revision ||
    socialWindow.weekendsEnabled !== false ||
    socialWindow.phase !== 'social_1' ||
    authority.context.phase !== 'social_1' ||
    authority.context.gameMode !== 'CLASSIC' ||
    authority.context.socialIntensity !== 'REALITY' ||
    !Object.hasOwn(authority.actors, authority.humanActorId)
  ) {
    throw new Error('Unsupported or inconsistent LIVE stored season')
  }
}

/** Trusted creation of an isolated experimental window, never a client save import. */
export function createLiveStoredSeason(
  authority: LiveAuthoritySnapshot,
  phaseNpcParticipantIds: readonly string[]
): LiveStoredSeason {
  const season: LiveStoredSeason = {
    schema: LIVE_STORED_SEASON_SCHEMA,
    seasonId: authority.seasonId,
    ownerAccountId: authority.ownerAccountId,
    revision: authority.revision,
    authority: structuredClone(authority),
    budget: createLiveBudget(),
    socialWindow: createLiveSocialWindow(authority, phaseNpcParticipantIds),
  }
  assertStoredSeason(season)
  return season
}

function viewOf(season: LiveStoredSeason): LiveSeasonView {
  const { authority, socialWindow } = season
  const { energy, influence, info } = authority.actors[authority.humanActorId].resources
  return {
    seasonId: season.seasonId,
    revision: authority.revision,
    controllerMode: authority.controllerMode,
    day: authority.context.day,
    phase: authority.context.phase,
    socialWindow: {
      id: socialWindow.id,
      status: socialWindow.status,
      weekendsEnabled: false,
      ...(socialWindow.closure ? { handoff: { ...socialWindow.closure.receipt.handoff } } : {}),
    },
    player: { id: authority.humanActorId, resources: { energy, influence, info } },
    activeActorIds: [...authority.context.activeActorIds],
  }
}

function requestIdOf(input: unknown): string | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null
  const id = (input as { requestId?: unknown }).requestId
  return typeof id === 'string' ? id : null
}

function stripBudgetState<T extends LiveBudgetReservationResult | LiveBudgetUpdateResult>(
  result: T
): WithoutBudgetState<T> {
  const { state: _state, ...response } = result
  void _state
  return response as WithoutBudgetState<T>
}

/**
 * One decision writer for the restricted social-window prototype. The store must
 * atomically load, run a synchronous callback and commit before returning.
 * No provider request, auth network operation or browser reducer runs in a lock.
 */
export class LiveSeasonService {
  private readonly store: LiveSeasonStore

  constructor(store: LiveSeasonStore) {
    this.store = store
  }

  read(seasonId: string, access: LiveVerifiedAccess): LiveReadResponse {
    const denied = authorize(access)
    if (denied) return denied
    const season = this.store.readForOwner(seasonId, access.authenticatedAccountId!)
    if (!season) return { status: 'rejected', reason: 'not_found' }
    assertStoredSeason(season)
    return { status: 'ok', view: viewOf(season) }
  }

  act(
    seasonId: string,
    access: LiveVerifiedAccess,
    input: unknown
  ): LiveCommandResponse<LiveSocialReceipt> {
    const denied = authorize(access)
    if (denied) return denied
    const transaction = this.store.transact<LiveCommandResponse<LiveSocialReceipt>>(
      seasonId,
      access.authenticatedAccountId!,
      (season) => {
        assertStoredSeason(season)
        const requestId = requestIdOf(input)
        const isActionReplay =
          requestId !== null && Object.hasOwn(season.authority.receipts, requestId)
        const closureId = season.socialWindow.closure?.receipt.requestId
        if (requestId && requestId === closureId) {
          return { next: season, value: { status: 'rejected', reason: 'idempotency_conflict' } }
        }
        if (season.socialWindow.status !== 'OPEN' && !isActionReplay) {
          return { next: season, value: { status: 'rejected', reason: 'closed_window' } }
        }
        const result = applyLiveSocialCommand(season.authority, access, input)
        if (result.status === 'rejected') {
          return { next: season, value: { status: 'rejected', reason: result.reason } }
        }
        const next =
          result.status === 'applied'
            ? { ...season, revision: season.revision + 1, authority: result.state }
            : season
        return {
          next,
          value: { status: result.status, receipt: result.receipt, view: viewOf(next) },
        }
      }
    )
    return transaction.found ? transaction.value : { status: 'rejected', reason: 'not_found' }
  }

  closeWindow(
    seasonId: string,
    access: LiveVerifiedAccess,
    input: unknown
  ): LiveCommandResponse<LiveSocialWindowReceipt> {
    const denied = authorize(access)
    if (denied) return denied
    const transaction = this.store.transact<LiveCommandResponse<LiveSocialWindowReceipt>>(
      seasonId,
      access.authenticatedAccountId!,
      (season) => {
        assertStoredSeason(season)
        const result = closeLiveSocialWindow(season.authority, season.socialWindow, access, input)
        if (result.status === 'rejected') {
          return { next: season, value: { status: 'rejected', reason: result.reason } }
        }
        const next =
          result.status === 'applied'
            ? {
                ...season,
                revision: season.revision + 1,
                authority: result.authority,
                socialWindow: result.window,
              }
            : season
        return {
          next,
          value: { status: result.status, receipt: result.receipt, view: viewOf(next) },
        }
      }
    )
    return transaction.found ? transaction.value : { status: 'rejected', reason: 'not_found' }
  }

  /**
   * Trusted worker API only. The HTTP handler exposes none of these accounting
   * methods. Bounds must come from the future server model/token/FX policy.
   * A crash after commit retains the reservation; this is not exactly-once
   * provider delivery or a completed outbox implementation.
   */
  reserveProviderWork(
    seasonId: string,
    ownerAccountId: string,
    request: LiveBudgetRequest
  ): LiveProviderReservationResponse {
    const transaction = this.store.transact<LiveProviderReservationResponse>(
      seasonId,
      ownerAccountId,
      (season) => {
        assertStoredSeason(season)
        const result = reserveLiveBudget(season.budget, request)
        if (result.status === 'reserved') {
          if (season.socialWindow.status !== 'OPEN') {
            return { next: season, value: { status: 'rejected', reason: 'closed_window' } }
          }
          if (season.authority.controllerMode !== 'LIVE_AI') {
            return { next: season, value: { status: 'rejected', reason: 'simulation_only' } }
          }
        }
        const next =
          result.status === 'reserved'
            ? { ...season, revision: season.revision + 1, budget: result.state }
            : season
        return {
          next,
          value: { ...stripBudgetState(result), canDispatch: result.status === 'reserved' },
        }
      }
    )
    return transaction.found ? transaction.value : { status: 'rejected', reason: 'not_found' }
  }

  markProviderWorkUncertain(
    seasonId: string,
    ownerAccountId: string,
    requestId: string
  ): LiveProviderUpdateResponse {
    return this.updateBudget(seasonId, ownerAccountId, (budget) =>
      markLiveBudgetUncertain(budget, requestId)
    )
  }

  /** Reconciliation remains available after closure, simulation handoff or a breach. */
  settleProviderWork(
    seasonId: string,
    ownerAccountId: string,
    settlement: Parameters<typeof settleLiveBudget>[1]
  ): LiveProviderUpdateResponse {
    return this.updateBudget(seasonId, ownerAccountId, (budget) =>
      settleLiveBudget(budget, settlement)
    )
  }

  private updateBudget(
    seasonId: string,
    ownerAccountId: string,
    update: (budget: LiveBudgetState) => LiveBudgetUpdateResult
  ): LiveProviderUpdateResponse {
    const transaction = this.store.transact<LiveProviderUpdateResponse>(
      seasonId,
      ownerAccountId,
      (season) => {
        assertStoredSeason(season)
        const result = update(season.budget)
        const next =
          result.status === 'updated' || result.status === 'overrun'
            ? { ...season, revision: season.revision + 1, budget: result.state }
            : season
        return { next, value: stripBudgetState(result) }
      }
    )
    return transaction.found ? transaction.value : { status: 'rejected', reason: 'not_found' }
  }

  /** Trusted controller decision. NPC-budget denial alone is never this decision. */
  continueWithSimulation(
    seasonId: string,
    ownerAccountId: string,
    reason: Parameters<typeof continueLiveSeasonWithSimulation>[1]
  ): LiveReadResponse {
    const transaction = this.store.transact<LiveReadResponse>(
      seasonId,
      ownerAccountId,
      (season) => {
        assertStoredSeason(season)
        const authority = continueLiveSeasonWithSimulation(season.authority, reason)
        const next =
          authority === season.authority
            ? season
            : { ...season, revision: season.revision + 1, authority }
        return { next, value: { status: 'ok', view: viewOf(next) } }
      }
    )
    return transaction.found ? transaction.value : { status: 'rejected', reason: 'not_found' }
  }
}

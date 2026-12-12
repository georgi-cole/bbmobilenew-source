import {
  applyLiveSocialCommand,
  continueLiveSeasonWithSimulation,
  LIVE_AUTHORITY_SCHEMA,
  LIVE_SPIKE_RULES_REVISION,
  type LiveAuthoritySnapshot,
  type LiveSocialCommand,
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
import {
  advanceLiveNominations,
  assertLiveNominationState,
  commitLiveNominees,
  getLiveNominationView,
  type LiveNominationState,
  type LiveNominationView,
} from './nominationAuthority'

export const LIVE_STORED_SEASON_SCHEMA = 'live-stored-season/1' as const
export const LIVE_NOMINATION_SEASON_SCHEMA = 'live-stored-season/2' as const

/** Internal document. Storage and gameplay revisions deliberately have different clocks. */
export interface LiveStoredSeasonV1 {
  schema: typeof LIVE_STORED_SEASON_SCHEMA
  seasonId: string
  ownerAccountId: string
  /** Changes on every durable write, including provider accounting. */
  revision: number
  authority: LiveAuthoritySnapshot
  budget: LiveBudgetState
  socialWindow: LiveSocialWindow
}

export interface LiveNominationReceipt {
  type: 'NOMINATION_PHASE_ADVANCED' | 'NOMINEES_COMMITTED'
  requestId: string
  seasonId: string
  revision: number
  fromPhase: LiveNominationState['phase']
  phase: LiveNominationState['phase']
}

type LiveOperation = 'social' | 'close' | 'advance' | 'nominate'
type LiveOperationReceipt = LiveSocialReceipt | LiveSocialWindowReceipt | LiveNominationReceipt

interface LiveOperationRecord {
  operation: LiveOperation
  fingerprint: string
  receipt: LiveOperationReceipt
}

/** Fresh canonical provision only. A v1 D0 row cannot supply the missing gameplay state. */
export interface LiveNominationSeason extends Omit<LiveStoredSeasonV1, 'schema'> {
  schema: typeof LIVE_NOMINATION_SEASON_SCHEMA
  gameplay: LiveNominationState
  operations: Record<string, LiveOperationRecord>
}

export type LiveStoredSeason = LiveStoredSeasonV1 | LiveNominationSeason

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
  nominations?: LiveNominationView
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
    (season.schema !== LIVE_STORED_SEASON_SCHEMA &&
      season.schema !== LIVE_NOMINATION_SEASON_SCHEMA) ||
    authority.schema !== LIVE_AUTHORITY_SCHEMA ||
    authority.rulesRevision !== LIVE_SPIKE_RULES_REVISION ||
    authority.seasonId !== season.seasonId ||
    authority.ownerAccountId !== season.ownerAccountId ||
    !Number.isSafeInteger(authority.revision) ||
    authority.revision < 0 ||
    authority.revision > season.revision ||
    socialWindow.weekendsEnabled !== false ||
    socialWindow.phase !== 'social_1' ||
    authority.context.gameMode !== 'CLASSIC' ||
    authority.context.socialIntensity !== 'REALITY' ||
    !Object.hasOwn(authority.actors, authority.humanActorId)
  ) {
    throw new Error('Unsupported or inconsistent LIVE stored season')
  }
  if (season.schema === LIVE_STORED_SEASON_SCHEMA) {
    if (authority.context.phase !== 'social_1') {
      throw new Error('Unsupported LIVE D0 phase')
    }
    return
  }
  assertLiveNominationState(season.gameplay, authority)
  if (
    !season.operations ||
    typeof season.operations !== 'object' ||
    Array.isArray(season.operations) ||
    (season.gameplay.phase !== 'social_1' && socialWindow.status !== 'CLOSED')
  ) {
    throw new Error('Inconsistent LIVE nomination window or receipt ledger')
  }
}

/** Trusted creation of an isolated experimental window, never a client save import. */
export function createLiveStoredSeason(
  authority: LiveAuthoritySnapshot,
  phaseNpcParticipantIds: readonly string[]
): LiveStoredSeasonV1 {
  const season: LiveStoredSeasonV1 = {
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

export function createLiveNominationSeason(
  authority: LiveAuthoritySnapshot,
  gameplay: LiveNominationState,
  phaseNpcParticipantIds: readonly string[]
): LiveNominationSeason {
  if (
    authority.revision !== 0 ||
    Object.keys(authority.receipts).length !== 0 ||
    gameplay.phase !== 'social_1'
  ) {
    throw new Error('LIVE nominations require a fresh canonical season')
  }
  assertLiveNominationState(gameplay, authority)
  const season: LiveNominationSeason = {
    schema: LIVE_NOMINATION_SEASON_SCHEMA,
    seasonId: authority.seasonId,
    ownerAccountId: authority.ownerAccountId,
    revision: 0,
    authority: structuredClone(authority),
    gameplay: structuredClone(gameplay),
    budget: createLiveBudget(),
    socialWindow: createLiveSocialWindow(authority, phaseNpcParticipantIds),
    operations: {},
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
      ...(socialWindow.closure && authority.context.phase === 'social_1'
        ? { handoff: { ...socialWindow.closure.receipt.handoff } }
        : {}),
    },
    player: { id: authority.humanActorId, resources: { energy, influence, info } },
    activeActorIds: [...authority.context.activeActorIds],
    ...(season.schema === LIVE_NOMINATION_SEASON_SCHEMA
      ? { nominations: getLiveNominationView(season.gameplay, authority) }
      : {}),
  }
}

interface RevisionCommand {
  requestId: string
  expectedRevision: number
}

interface NominateCommand extends RevisionCommand {
  nomineeIds: string[]
}

const safeCommandId = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}$/

function parseOperation(
  input: unknown,
  operation: LiveOperation
): LiveSocialCommand | NominateCommand | RevisionCommand | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null
  const value = input as Record<string, unknown>
  const allowed = new Set([
    'requestId',
    'expectedRevision',
    ...(operation === 'social' ? ['actionId', 'targetId', 'subjectId'] : []),
    ...(operation === 'nominate' ? ['nomineeIds'] : []),
  ])
  if (Object.keys(value).some((key) => !allowed.has(key))) return null
  if (typeof value.requestId !== 'string' || !safeCommandId.test(value.requestId)) return null
  if (!Number.isSafeInteger(value.expectedRevision) || Number(value.expectedRevision) < 0)
    return null
  const common = { requestId: value.requestId, expectedRevision: Number(value.expectedRevision) }
  if (operation === 'social') {
    if (
      typeof value.actionId !== 'string' ||
      !['compliment', 'protect', 'ask_use_safety'].includes(value.actionId)
    )
      return null
    if (typeof value.targetId !== 'string' || !safeCommandId.test(value.targetId)) return null
    if (
      value.subjectId !== undefined &&
      (typeof value.subjectId !== 'string' || !safeCommandId.test(value.subjectId))
    )
      return null
    return {
      ...common,
      actionId: value.actionId as LiveSocialCommand['actionId'],
      targetId: value.targetId,
      ...(value.subjectId === undefined ? {} : { subjectId: value.subjectId as string }),
    }
  }
  if (operation === 'nominate') {
    if (
      !Array.isArray(value.nomineeIds) ||
      value.nomineeIds.length !== 2 ||
      !value.nomineeIds.every((id) => typeof id === 'string' && safeCommandId.test(id))
    )
      return null
    return { ...common, nomineeIds: [...value.nomineeIds] as string[] }
  }
  return common
}

function operationFingerprint(
  operation: LiveOperation,
  command: LiveSocialCommand | NominateCommand | RevisionCommand
): string {
  if ('actionId' in command) {
    return JSON.stringify([
      operation,
      command.expectedRevision,
      command.actionId,
      command.targetId,
      command.subjectId ?? null,
    ])
  }
  return JSON.stringify([
    operation,
    command.expectedRevision,
    ...('nomineeIds' in command ? [command.nomineeIds] : []),
  ])
}

function replayOperation<R extends LiveOperationReceipt>(
  season: LiveNominationSeason,
  operation: LiveOperation,
  command: RevisionCommand,
  fingerprint: string
): LiveCommandResponse<R> | null {
  if (season.authority.controllerMode === 'SIMULATED_LOCAL') {
    return { status: 'rejected', reason: 'local_controller' }
  }
  const previous = Object.hasOwn(season.operations, command.requestId)
    ? season.operations[command.requestId]
    : undefined
  if (!previous) return null
  if (previous.operation !== operation || previous.fingerprint !== fingerprint) {
    return { status: 'rejected', reason: 'idempotency_conflict' }
  }
  return { status: 'replayed', receipt: previous.receipt as R, view: viewOf(season) }
}

function recordOperation(
  season: LiveNominationSeason,
  operation: LiveOperation,
  fingerprint: string,
  receipt: LiveOperationReceipt
): LiveNominationSeason {
  return {
    ...season,
    operations: {
      ...season.operations,
      [receipt.requestId]: { operation, fingerprint, receipt },
    },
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
        const command =
          season.schema === LIVE_NOMINATION_SEASON_SCHEMA ? parseOperation(input, 'social') : null
        const fingerprint = command ? operationFingerprint('social', command) : ''
        if (season.schema === LIVE_NOMINATION_SEASON_SCHEMA) {
          if (!command) {
            return { next: season, value: { status: 'rejected', reason: 'invalid_command' } }
          }
          const replay = replayOperation<LiveSocialReceipt>(season, 'social', command, fingerprint)
          if (replay) return { next: season, value: replay }
        }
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
        const result = applyLiveSocialCommand(season.authority, access, command ?? input)
        if (result.status === 'rejected') {
          return { next: season, value: { status: 'rejected', reason: result.reason } }
        }
        const updated: LiveStoredSeason =
          result.status === 'applied'
            ? { ...season, revision: season.revision + 1, authority: result.state }
            : season
        const next =
          updated.schema === LIVE_NOMINATION_SEASON_SCHEMA && result.status === 'applied'
            ? recordOperation(updated, 'social', fingerprint, result.receipt)
            : updated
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
        const command =
          season.schema === LIVE_NOMINATION_SEASON_SCHEMA ? parseOperation(input, 'close') : null
        const fingerprint = command ? operationFingerprint('close', command) : ''
        if (season.schema === LIVE_NOMINATION_SEASON_SCHEMA) {
          if (!command) {
            return { next: season, value: { status: 'rejected', reason: 'invalid_command' } }
          }
          const replay = replayOperation<LiveSocialWindowReceipt>(
            season,
            'close',
            command,
            fingerprint
          )
          if (replay) return { next: season, value: replay }
          if (season.socialWindow.status !== 'OPEN') {
            return { next: season, value: { status: 'rejected', reason: 'closed_window' } }
          }
        }
        const result = closeLiveSocialWindow(season.authority, season.socialWindow, access, input)
        if (result.status === 'rejected') {
          return { next: season, value: { status: 'rejected', reason: result.reason } }
        }
        const updated: LiveStoredSeason =
          result.status === 'applied'
            ? {
                ...season,
                revision: season.revision + 1,
                authority: result.authority,
                socialWindow: result.window,
              }
            : season
        const next =
          updated.schema === LIVE_NOMINATION_SEASON_SCHEMA && result.status === 'applied'
            ? recordOperation(updated, 'close', fingerprint, result.receipt)
            : updated
        return {
          next,
          value: { status: result.status, receipt: result.receipt, view: viewOf(next) },
        }
      }
    )
    return transaction.found ? transaction.value : { status: 'rejected', reason: 'not_found' }
  }

  advance(
    seasonId: string,
    access: LiveVerifiedAccess,
    input: unknown
  ): LiveCommandResponse<LiveNominationReceipt> {
    return this.transitionNominations(seasonId, access, input, 'advance')
  }

  nominate(
    seasonId: string,
    access: LiveVerifiedAccess,
    input: unknown
  ): LiveCommandResponse<LiveNominationReceipt> {
    return this.transitionNominations(seasonId, access, input, 'nominate')
  }

  private transitionNominations(
    seasonId: string,
    access: LiveVerifiedAccess,
    input: unknown,
    operation: 'advance' | 'nominate'
  ): LiveCommandResponse<LiveNominationReceipt> {
    const denied = authorize(access)
    if (denied) return denied
    const transaction = this.store.transact<LiveCommandResponse<LiveNominationReceipt>>(
      seasonId,
      access.authenticatedAccountId!,
      (season) => {
        assertStoredSeason(season)
        const command = parseOperation(input, operation)
        if (!command) {
          return { next: season, value: { status: 'rejected', reason: 'invalid_command' } }
        }
        if (season.schema !== LIVE_NOMINATION_SEASON_SCHEMA) {
          return { next: season, value: { status: 'rejected', reason: 'unsupported_snapshot' } }
        }
        const fingerprint = operationFingerprint(operation, command)
        const replay = replayOperation<LiveNominationReceipt>(
          season,
          operation,
          command,
          fingerprint
        )
        if (replay) return { next: season, value: replay }
        if (command.expectedRevision !== season.authority.revision) {
          return { next: season, value: { status: 'rejected', reason: 'stale_revision' } }
        }
        if (
          operation === 'advance' &&
          season.gameplay.phase === 'social_1' &&
          season.socialWindow.status !== 'CLOSED'
        ) {
          return { next: season, value: { status: 'rejected', reason: 'closed_window' } }
        }
        const result =
          operation === 'advance'
            ? advanceLiveNominations(season.gameplay, season.authority)
            : commitLiveNominees(
                season.gameplay,
                season.authority,
                (command as NominateCommand).nomineeIds
              )
        if (result.status === 'rejected') {
          return { next: season, value: { status: 'rejected', reason: result.reason } }
        }
        const receipt: LiveNominationReceipt = {
          type: operation === 'advance' ? 'NOMINATION_PHASE_ADVANCED' : 'NOMINEES_COMMITTED',
          requestId: command.requestId,
          seasonId: season.seasonId,
          revision: result.authority.revision,
          fromPhase: season.gameplay.phase,
          phase: result.gameplay.phase,
        }
        const next = recordOperation(
          {
            ...season,
            revision: season.revision + 1,
            authority: result.authority,
            gameplay: result.gameplay,
          },
          operation,
          fingerprint,
          receipt
        )
        assertStoredSeason(next)
        return { next, value: { status: 'applied', receipt, view: viewOf(next) } }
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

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
  assertLiveSafetySocialWindow,
  closeLiveSafetySocialWindow,
  closeLiveSocialWindow,
  createLiveSafetySocialWindow,
  createLiveSocialWindow,
  type LiveSafetySocialWindow,
  type LiveSafetySocialWindowReceipt,
  type LiveSeasonSocialWindow,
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
import {
  advanceLiveSafety,
  applyLiveSafetyCompetition,
  applyLiveSafetyDecision,
  assertLiveSafetyState,
  beginLiveSafety,
  getLiveSafetyView,
  noteLiveSafetySocialCommandApplied,
  type LiveSafetyCompetitionInput,
  type LiveSafetyDecisionInput,
  type LiveSafetyState,
  type LiveSafetyView,
} from './safetyAuthority'
import {
  advanceLiveVoting,
  applyLiveVote,
  assertLiveVotingState,
  beginLiveVoting,
  confirmLiveEviction,
  getLiveVotingView,
  type LiveVotingState,
  type LiveVotingView,
} from './votingAuthority'
import {
  advanceLiveDayCycle,
  assertLiveDayCycleState,
  beginLiveDayCycle,
  getLiveDayCycleView,
  type LiveDayCycleState,
  type LiveDayCycleView,
} from './dayCycleAuthority'

export const LIVE_STORED_SEASON_SCHEMA = 'live-stored-season/1' as const
export const LIVE_NOMINATION_SEASON_SCHEMA = 'live-stored-season/2' as const
export const LIVE_SAFETY_SEASON_SCHEMA = 'live-stored-season/3' as const
export const LIVE_VOTING_SEASON_SCHEMA = 'live-stored-season/4' as const
export const LIVE_DAY_CYCLE_SEASON_SCHEMA = 'live-stored-season/5' as const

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

export interface LiveSafetyReceipt {
  type:
    | 'SAFETY_STARTED'
    | 'SAFETY_PHASE_ADVANCED'
    | 'SAFETY_COMPETITION_APPLIED'
    | 'SAFETY_DECISION_APPLIED'
  requestId: string
  seasonId: string
  revision: number
  fromPhase: LiveNominationState['phase'] | LiveSafetyState['phase']
  phase: LiveSafetyState['phase']
}

export interface LiveVotingReceipt {
  type: 'VOTING_STARTED' | 'VOTING_PHASE_ADVANCED' | 'VOTE_COMMITTED' | 'EVICTION_CONFIRMED'
  requestId: string
  seasonId: string
  revision: number
  fromPhase: LiveVotingState['phase']
  phase: LiveVotingState['phase']
}

export interface LiveDayCycleReceipt {
  type: 'DAY_CYCLE_STARTED' | 'DAY_CYCLE_ADVANCED'
  requestId: string
  seasonId: string
  revision: number
  fromDay: number
  day: number
  fromPhase: LiveDayCycleState['phase']
  phase: LiveDayCycleState['phase']
}

type LiveOperation =
  | 'social'
  | 'close'
  | 'advance'
  | 'nominate'
  | 'begin_safety'
  | 'competition'
  | 'safety_decision'
  | 'begin_voting'
  | 'vote'
  | 'confirm_eviction'
  | 'begin_day_cycle'
type LiveWindowReceipt = LiveSocialWindowReceipt | LiveSafetySocialWindowReceipt
type LivePhaseReceipt =
  | LiveNominationReceipt
  | LiveSafetyReceipt
  | LiveVotingReceipt
  | LiveDayCycleReceipt
type LiveOperationReceipt = LiveSocialReceipt | LiveWindowReceipt | LivePhaseReceipt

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

/** Explicitly promoted canonical state; old window closures and receipts remain durable. */
export interface LiveSafetySeason extends Omit<
  LiveNominationSeason,
  'schema' | 'gameplay' | 'socialWindow'
> {
  schema: typeof LIVE_SAFETY_SEASON_SCHEMA
  gameplay: LiveSafetyState
  socialWindow: LiveSafetySocialWindow
  closedWindows: Record<string, LiveSeasonSocialWindow>
}

/** First eviction only. Promotion retains the same closed social_2 window. */
export interface LiveVotingSeason extends Omit<LiveSafetySeason, 'schema' | 'gameplay'> {
  schema: typeof LIVE_VOTING_SEASON_SCHEMA
  gameplay: LiveVotingState
}

/** Day 1 wrap-up and Day 2 entry only; all supported social windows remain closed. */
export interface LiveDayCycleSeason extends Omit<LiveVotingSeason, 'schema' | 'gameplay'> {
  schema: typeof LIVE_DAY_CYCLE_SEASON_SCHEMA
  gameplay: LiveDayCycleState
}

type LiveCanonicalSeason =
  | LiveNominationSeason
  | LiveSafetySeason
  | LiveVotingSeason
  | LiveDayCycleSeason
export type LiveStoredSeason = LiveStoredSeasonV1 | LiveCanonicalSeason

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
  safety?: LiveSafetyView
  voting?: LiveVotingView
  dayCycle?: LiveDayCycleView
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

function exactRecord(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
  return (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.keys(value).length === keys.length &&
    keys.every((key) => Object.hasOwn(value, key))
  )
}

/** Validate stored receipts and reconstruct every public field, including nested values. */
function publicReceipt<R extends LiveOperationReceipt>(
  season: LiveStoredSeason,
  operation: LiveOperation,
  receipt: R
): R {
  const fail = (): never => {
    throw new Error('Unsupported or inconsistent LIVE operation receipt')
  }
  if (
    !receipt ||
    typeof receipt !== 'object' ||
    Array.isArray(receipt) ||
    typeof receipt.requestId !== 'string' ||
    !safeCommandId.test(receipt.requestId) ||
    receipt.seasonId !== season.seasonId ||
    !Number.isSafeInteger(receipt.revision) ||
    receipt.revision < 1 ||
    receipt.revision > season.authority.revision
  )
    fail()
  const common = {
    requestId: receipt.requestId,
    seasonId: receipt.seasonId,
    revision: receipt.revision,
  }
  const baseKeys = ['requestId', 'seasonId', 'revision']
  if (operation === 'social') {
    const social = receipt as LiveSocialReceipt
    if (
      !exactRecord(social, [
        ...baseKeys,
        'controllerMode',
        'actionId',
        'targetId',
        'eventId',
        'outcome',
        'costs',
        'resourceEffects',
        'remainingResources',
      ]) ||
      !['LIVE_AI', 'SIMULATED_ONLINE'].includes(social.controllerMode) ||
      !['compliment', 'protect', 'ask_use_safety'].includes(social.actionId) ||
      typeof social.targetId !== 'string' ||
      !safeCommandId.test(social.targetId) ||
      typeof social.eventId !== 'string' ||
      !/^reality-event-[0-9]+$/.test(social.eventId) ||
      !['SUCCESS', 'FAILURE', 'PARTIAL', 'COUNTERED', 'IGNORED', 'SYSTEM'].includes(
        social.outcome
      ) ||
      [social.costs, social.remainingResources].some(
        (resources) =>
          !exactRecord(resources, ['energy', 'influence', 'info']) ||
          Object.values(resources).some((value) => !Number.isFinite(value) || value < 0)
      ) ||
      !exactRecord(social.resourceEffects, ['influence', 'info']) ||
      Object.values(social.resourceEffects).some((value) => !Number.isFinite(value))
    )
      fail()
    return {
      ...common,
      controllerMode: social.controllerMode,
      actionId: social.actionId,
      targetId: social.targetId,
      eventId: social.eventId,
      outcome: social.outcome,
      costs: {
        energy: social.costs.energy,
        influence: social.costs.influence,
        info: social.costs.info,
      },
      resourceEffects: {
        influence: social.resourceEffects.influence,
        info: social.resourceEffects.info,
      },
      remainingResources: {
        energy: social.remainingResources.energy,
        influence: social.remainingResources.influence,
        info: social.remainingResources.info,
      },
    } as R
  }
  if (operation === 'close') {
    const window = receipt as LiveWindowReceipt
    if (window.type !== 'SOCIAL_WINDOW_CLOSED' || typeof window.windowId !== 'string') fail()
    const retained =
      season.socialWindow.id === window.windowId
        ? season.socialWindow
        : 'closedWindows' in season && Object.hasOwn(season.closedWindows, window.windowId)
          ? season.closedWindows[window.windowId]
          : undefined
    if (
      !retained ||
      retained.status !== 'CLOSED' ||
      !retained.closure ||
      !Number.isSafeInteger(retained.day) ||
      retained.day < 1 ||
      retained.day > season.authority.context.day ||
      retained.id !== `${season.seasonId}:${retained.day}:${retained.phase}` ||
      JSON.stringify(retained.closure.receipt) !== JSON.stringify(window)
    )
      fail()
    if ('handoff' in window) {
      if (
        !exactRecord(window, [...baseKeys, 'type', 'windowId', 'handoff']) ||
        !exactRecord(window.handoff, ['nextPhase', 'requiresGameAdapter']) ||
        window.handoff.nextPhase !== 'nominations' ||
        window.handoff.requiresGameAdapter !== true ||
        retained!.phase !== 'social_1'
      )
        fail()
      return {
        ...common,
        type: 'SOCIAL_WINDOW_CLOSED',
        windowId: window.windowId,
        handoff: { nextPhase: 'nominations', requiresGameAdapter: true },
      } as R
    }
    if (
      !exactRecord(window, [...baseKeys, 'type', 'windowId', 'phase']) ||
      (season.schema !== LIVE_SAFETY_SEASON_SCHEMA &&
        season.schema !== LIVE_VOTING_SEASON_SCHEMA &&
        season.schema !== LIVE_DAY_CYCLE_SEASON_SCHEMA) ||
      !['nomination_results', 'pos_results', 'social_2'].includes(window.phase) ||
      retained!.phase !== window.phase
    )
      fail()
    return {
      ...common,
      type: 'SOCIAL_WINDOW_CLOSED',
      windowId: window.windowId,
      phase: window.phase,
    } as R
  }
  const phase = receipt as LivePhaseReceipt
  if (phase.type === 'DAY_CYCLE_STARTED' || phase.type === 'DAY_CYCLE_ADVANCED') {
    const cycle = phase as LiveDayCycleReceipt
    const transition = `${cycle.fromDay}:${cycle.fromPhase}:${cycle.day}:${cycle.phase}`
    if (
      season.schema !== LIVE_DAY_CYCLE_SEASON_SCHEMA ||
      !exactRecord(cycle, [...baseKeys, 'type', 'fromDay', 'day', 'fromPhase', 'phase']) ||
      !Number.isSafeInteger(cycle.fromDay) ||
      !Number.isSafeInteger(cycle.day) ||
      cycle.day > season.authority.context.day ||
      typeof cycle.fromPhase !== 'string' ||
      typeof cycle.phase !== 'string' ||
      (cycle.type === 'DAY_CYCLE_STARTED'
        ? operation !== 'begin_day_cycle' || transition !== '1:eviction_results:1:eviction_results'
        : operation !== 'advance' ||
          !['1:eviction_results:1:week_end', '1:week_end:2:week_start'].includes(transition))
    )
      fail()
    return {
      ...common,
      type: cycle.type,
      fromDay: cycle.fromDay,
      day: cycle.day,
      fromPhase: cycle.fromPhase,
      phase: cycle.phase,
    } as R
  }
  if (!exactRecord(phase, [...baseKeys, 'type', 'fromPhase', 'phase'])) fail()
  const transitions: Record<string, { operation: LiveOperation; pairs: readonly string[] }> = {
    NOMINATION_PHASE_ADVANCED: {
      operation: 'advance',
      pairs: ['social_1:nominations', 'nominations:nomination_results'],
    },
    NOMINEES_COMMITTED: { operation: 'nominate', pairs: ['nomination_results:nomination_results'] },
    SAFETY_STARTED: { operation: 'begin_safety', pairs: ['nomination_results:nomination_results'] },
    SAFETY_PHASE_ADVANCED: {
      operation: 'advance',
      pairs: [
        'nomination_results:pos_comp_announcement',
        'pos_comp_announcement:pos_comp',
        'pos_results:pos_ceremony',
        'pos_ceremony:pos_ceremony_results',
        'pos_ceremony_results:pos_ceremony_results',
        'pos_ceremony_results:social_2',
      ],
    },
    SAFETY_COMPETITION_APPLIED: {
      operation: 'competition',
      pairs: ['pos_comp:pos_comp', 'pos_comp:pos_results'],
    },
    SAFETY_DECISION_APPLIED: {
      operation: 'safety_decision',
      pairs: ['pos_ceremony_results:pos_ceremony_results'],
    },
    VOTING_STARTED: { operation: 'begin_voting', pairs: ['social_2:social_2'] },
    VOTING_PHASE_ADVANCED: {
      operation: 'advance',
      pairs: ['social_2:live_vote', 'live_vote:eviction_results'],
    },
    VOTE_COMMITTED: { operation: 'vote', pairs: ['live_vote:live_vote'] },
    EVICTION_CONFIRMED: {
      operation: 'confirm_eviction',
      pairs: ['eviction_results:eviction_results'],
    },
  }
  const transition = Object.hasOwn(transitions, phase.type) ? transitions[phase.type] : undefined
  if (
    !transition ||
    (['VOTING_STARTED', 'VOTING_PHASE_ADVANCED', 'VOTE_COMMITTED', 'EVICTION_CONFIRMED'].includes(
      phase.type
    ) &&
      season.schema !== LIVE_VOTING_SEASON_SCHEMA &&
      season.schema !== LIVE_DAY_CYCLE_SEASON_SCHEMA) ||
    ([
      'SAFETY_STARTED',
      'SAFETY_PHASE_ADVANCED',
      'SAFETY_COMPETITION_APPLIED',
      'SAFETY_DECISION_APPLIED',
    ].includes(phase.type) &&
      season.schema !== LIVE_SAFETY_SEASON_SCHEMA &&
      season.schema !== LIVE_VOTING_SEASON_SCHEMA &&
      season.schema !== LIVE_DAY_CYCLE_SEASON_SCHEMA) ||
    transition.operation !== operation ||
    typeof phase.fromPhase !== 'string' ||
    typeof phase.phase !== 'string' ||
    !transition.pairs.includes(`${phase.fromPhase}:${phase.phase}`)
  )
    fail()
  return { ...common, type: phase.type, fromPhase: phase.fromPhase, phase: phase.phase } as R
}

function assertOperationLedger(season: LiveCanonicalSeason): void {
  const fail = (): never => {
    throw new Error('Unsupported or inconsistent LIVE operation ledger')
  }
  const revisions = new Set<number>()
  for (const [requestId, record] of Object.entries(season.operations)) {
    if (
      !safeCommandId.test(requestId) ||
      !exactRecord(record, ['operation', 'fingerprint', 'receipt']) ||
      ![
        'social',
        'close',
        'advance',
        'nominate',
        'begin_safety',
        'competition',
        'safety_decision',
        'begin_voting',
        'vote',
        'confirm_eviction',
        'begin_day_cycle',
      ].includes(record.operation) ||
      typeof record.fingerprint !== 'string' ||
      record.fingerprint.length > 1024 ||
      (season.schema === LIVE_NOMINATION_SEASON_SCHEMA &&
        ['begin_safety', 'competition', 'safety_decision'].includes(record.operation)) ||
      (season.schema !== LIVE_VOTING_SEASON_SCHEMA &&
        season.schema !== LIVE_DAY_CYCLE_SEASON_SCHEMA &&
        ['begin_voting', 'vote', 'confirm_eviction'].includes(record.operation)) ||
      (season.schema !== LIVE_DAY_CYCLE_SEASON_SCHEMA && record.operation === 'begin_day_cycle')
    )
      fail()
    const receipt = publicReceipt(season, record.operation, record.receipt)
    if (receipt.requestId !== requestId || revisions.has(receipt.revision)) fail()
    revisions.add(receipt.revision)
    let fingerprint: unknown
    try {
      fingerprint = JSON.parse(record.fingerprint) as unknown
    } catch {
      fail()
    }
    if (
      !Array.isArray(fingerprint) ||
      fingerprint[0] !== record.operation ||
      fingerprint[1] !== receipt.revision - 1 ||
      JSON.stringify(fingerprint) !== record.fingerprint
    )
      fail()
    const parts = fingerprint as unknown[]
    const common = { requestId, expectedRevision: parts[1] }
    let input: unknown
    if (record.operation === 'social' && parts.length === 5) {
      input = {
        ...common,
        actionId: parts[2],
        targetId: parts[3],
        ...(parts[4] === null ? {} : { subjectId: parts[4] }),
      }
    } else if (record.operation === 'nominate' && parts.length === 3) {
      input = { ...common, nomineeIds: parts[2] }
    } else if (record.operation === 'competition') {
      if (parts[3] === 'advance' && parts.length === 4) {
        input = { ...common, challengeId: parts[2], kind: 'advance' }
      } else if (parts[3] === 'choose' && parts.length === 7) {
        input = {
          ...common,
          challengeId: parts[2],
          kind: 'choose',
          hand: parts[4],
          ...(parts[5] === null ? {} : { wager: parts[5] }),
          ...(parts[6] === null ? {} : { buyLife: parts[6] }),
        }
      }
    } else if (record.operation === 'safety_decision' && parts.length === 4) {
      input = {
        ...common,
        kind: parts[2],
        ...(parts[2] === 'use' ? { use: parts[3] } : { targetId: parts[3] }),
      }
    } else if (record.operation === 'vote' && parts.length === 3) {
      input = { ...common, targetId: parts[2] }
    } else if (record.operation === 'confirm_eviction' && parts.length === 3) {
      input = { ...common, evicteeId: parts[2] }
    } else if (
      ['close', 'advance', 'begin_safety', 'begin_voting', 'begin_day_cycle'].includes(
        record.operation
      ) &&
      parts.length === 2
    ) {
      input = common
    }
    const command = parseOperation(input, record.operation)
    if (!command || operationFingerprint(record.operation, command) !== record.fingerprint) fail()
    if (
      record.operation === 'social' &&
      ((receipt as LiveSocialReceipt).actionId !== (command as LiveSocialCommand).actionId ||
        (receipt as LiveSocialReceipt).targetId !== (command as LiveSocialCommand).targetId)
    )
      fail()
  }
}

function assertStoredSeason(season: LiveStoredSeason): void {
  const { authority, socialWindow } = season
  if (
    (season.schema !== LIVE_STORED_SEASON_SCHEMA &&
      season.schema !== LIVE_NOMINATION_SEASON_SCHEMA &&
      season.schema !== LIVE_SAFETY_SEASON_SCHEMA &&
      season.schema !== LIVE_VOTING_SEASON_SCHEMA &&
      season.schema !== LIVE_DAY_CYCLE_SEASON_SCHEMA) ||
    authority.schema !== LIVE_AUTHORITY_SCHEMA ||
    authority.rulesRevision !== LIVE_SPIKE_RULES_REVISION ||
    authority.seasonId !== season.seasonId ||
    authority.ownerAccountId !== season.ownerAccountId ||
    !Number.isSafeInteger(authority.revision) ||
    authority.revision < 0 ||
    authority.revision > season.revision ||
    socialWindow.weekendsEnabled !== false ||
    authority.context.gameMode !== 'CLASSIC' ||
    authority.context.socialIntensity !== 'REALITY' ||
    !Object.hasOwn(authority.actors, authority.humanActorId)
  ) {
    throw new Error('Unsupported or inconsistent LIVE stored season')
  }
  if (
    season.schema === LIVE_SAFETY_SEASON_SCHEMA ||
    season.schema === LIVE_VOTING_SEASON_SCHEMA ||
    season.schema === LIVE_DAY_CYCLE_SEASON_SCHEMA
  ) {
    if (season.schema === LIVE_SAFETY_SEASON_SCHEMA) {
      assertLiveSafetyState(season.gameplay, authority)
    } else {
      if (season.schema === LIVE_VOTING_SEASON_SCHEMA)
        assertLiveVotingState(season.gameplay, authority)
      else assertLiveDayCycleState(season.gameplay, authority)
      if (season.socialWindow.status !== 'CLOSED') {
        throw new Error('LIVE voting and day cycle must retain a closed social window')
      }
      if (season.schema === LIVE_DAY_CYCLE_SEASON_SCHEMA && season.socialWindow.day !== 1) {
        throw new Error('LIVE day cycle must retain its Day 1 window')
      }
    }
    assertLiveSafetySocialWindow(authority, season.socialWindow)
    const expectedWindowPhase =
      season.schema !== LIVE_SAFETY_SEASON_SCHEMA || season.gameplay.phase === 'social_2'
        ? 'social_2'
        : ['pos_results', 'pos_ceremony', 'pos_ceremony_results'].includes(season.gameplay.phase)
          ? 'pos_results'
          : 'nomination_results'
    if (
      season.socialWindow.phase !== expectedWindowPhase ||
      !season.closedWindows ||
      typeof season.closedWindows !== 'object' ||
      Array.isArray(season.closedWindows) ||
      Object.hasOwn(season.closedWindows, season.socialWindow.id) ||
      !Object.hasOwn(season.closedWindows, `${season.seasonId}:1:social_1`)
    ) {
      throw new Error('Inconsistent LIVE Safety window history')
    }
    for (const [id, window] of Object.entries(season.closedWindows)) {
      if (
        window.id !== id ||
        !Number.isSafeInteger(window.day) ||
        window.day < 1 ||
        window.day > authority.context.day ||
        (season.schema === LIVE_DAY_CYCLE_SEASON_SCHEMA && window.day !== 1) ||
        window.id !== `${season.seasonId}:${window.day}:${window.phase}` ||
        window.weekendsEnabled !== false ||
        window.status !== 'CLOSED' ||
        window.closure?.receipt.type !== 'SOCIAL_WINDOW_CLOSED' ||
        window.closure.receipt.seasonId !== season.seasonId ||
        window.closure.receipt.windowId !== id ||
        window.closure.receipt.revision > authority.revision
      ) {
        throw new Error('Inconsistent LIVE Safety archived window')
      }
      if (window.phase === 'social_1') {
        if (window.schema !== 'live-social-window-spike/1') {
          throw new Error('Unsupported LIVE archived social window')
        }
      } else {
        assertLiveSafetySocialWindow(authority, window)
      }
    }
  } else if (socialWindow.phase !== 'social_1') {
    throw new Error('Unsupported LIVE legacy social window')
  }
  if (season.schema === LIVE_STORED_SEASON_SCHEMA) {
    if (authority.context.phase !== 'social_1') {
      throw new Error('Unsupported LIVE D0 phase')
    }
    return
  }
  if (season.schema === LIVE_NOMINATION_SEASON_SCHEMA) {
    assertLiveNominationState(season.gameplay, authority)
  }
  if (
    !season.operations ||
    typeof season.operations !== 'object' ||
    Array.isArray(season.operations) ||
    (season.schema === LIVE_NOMINATION_SEASON_SCHEMA &&
      season.gameplay.phase !== 'social_1' &&
      socialWindow.status !== 'CLOSED')
  ) {
    throw new Error('Inconsistent LIVE nomination window or receipt ledger')
  }
  assertOperationLedger(season)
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
      ...(socialWindow.phase === 'social_1' &&
      socialWindow.closure &&
      authority.context.phase === 'social_1'
        ? { handoff: { nextPhase: 'nominations', requiresGameAdapter: true } }
        : {}),
    },
    player: { id: authority.humanActorId, resources: { energy, influence, info } },
    activeActorIds: [...authority.context.activeActorIds],
    ...(season.schema === LIVE_NOMINATION_SEASON_SCHEMA
      ? { nominations: getLiveNominationView(season.gameplay, authority) }
      : {}),
    ...(season.schema === LIVE_SAFETY_SEASON_SCHEMA
      ? { safety: getLiveSafetyView(season.gameplay, authority) }
      : {}),
    ...(season.schema === LIVE_VOTING_SEASON_SCHEMA
      ? { voting: getLiveVotingView(season.gameplay, authority) }
      : {}),
    ...(season.schema === LIVE_DAY_CYCLE_SEASON_SCHEMA
      ? { dayCycle: getLiveDayCycleView(season.gameplay, authority) }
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

type CompetitionCommand = RevisionCommand & LiveSafetyCompetitionInput
type SafetyDecisionCommand = RevisionCommand & LiveSafetyDecisionInput
interface VoteCommand extends RevisionCommand {
  targetId: string
}
interface EvictionCommand extends RevisionCommand {
  evicteeId: string
}
type ParsedOperation =
  | LiveSocialCommand
  | NominateCommand
  | RevisionCommand
  | CompetitionCommand
  | SafetyDecisionCommand
  | VoteCommand
  | EvictionCommand

const safeCommandId = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}$/

function parseOperation(input: unknown, operation: LiveOperation): ParsedOperation | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null
  const value = input as Record<string, unknown>
  const allowed = new Set([
    'requestId',
    'expectedRevision',
    ...(operation === 'social' ? ['actionId', 'targetId', 'subjectId'] : []),
    ...(operation === 'nominate' ? ['nomineeIds'] : []),
    ...(operation === 'competition'
      ? ['challengeId', 'kind', ...(value.kind === 'choose' ? ['hand', 'wager', 'buyLife'] : [])]
      : []),
    ...(operation === 'safety_decision'
      ? ['kind', ...(value.kind === 'use' ? ['use'] : ['targetId'])]
      : []),
    ...(operation === 'vote' ? ['targetId'] : []),
    ...(operation === 'confirm_eviction' ? ['evicteeId'] : []),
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
  if (operation === 'competition') {
    if (
      typeof value.challengeId !== 'string' ||
      value.challengeId.length === 0 ||
      value.challengeId.length > 120 ||
      !/^[a-zA-Z0-9:_-]+$/.test(value.challengeId)
    )
      return null
    if (value.kind === 'advance') {
      return { ...common, challengeId: value.challengeId, kind: 'advance' }
    }
    if (
      value.kind !== 'choose' ||
      (value.hand !== 'rock' && value.hand !== 'paper' && value.hand !== 'scissors') ||
      (value.wager !== undefined &&
        (typeof value.wager !== 'number' ||
          !Number.isSafeInteger(value.wager) ||
          value.wager < 0)) ||
      (value.buyLife !== undefined && typeof value.buyLife !== 'boolean')
    )
      return null
    return {
      ...common,
      challengeId: value.challengeId,
      kind: 'choose',
      hand: value.hand,
      ...(value.wager === undefined ? {} : { wager: value.wager as number }),
      ...(value.buyLife === undefined ? {} : { buyLife: value.buyLife as boolean }),
    }
  }
  if (operation === 'safety_decision') {
    if (value.kind === 'use' && typeof value.use === 'boolean') {
      return { ...common, kind: 'use', use: value.use }
    }
    if (
      (value.kind === 'save' || value.kind === 'replace') &&
      typeof value.targetId === 'string' &&
      safeCommandId.test(value.targetId)
    ) {
      return { ...common, kind: value.kind, targetId: value.targetId }
    }
    return null
  }
  if (operation === 'vote') {
    return typeof value.targetId === 'string' && safeCommandId.test(value.targetId)
      ? { ...common, targetId: value.targetId }
      : null
  }
  if (operation === 'confirm_eviction') {
    return typeof value.evicteeId === 'string' && safeCommandId.test(value.evicteeId)
      ? { ...common, evicteeId: value.evicteeId }
      : null
  }
  return common
}

function competitionInput(command: CompetitionCommand): LiveSafetyCompetitionInput {
  return command.kind === 'advance'
    ? { challengeId: command.challengeId, kind: 'advance' }
    : {
        challengeId: command.challengeId,
        kind: 'choose',
        hand: command.hand,
        ...(command.wager === undefined ? {} : { wager: command.wager }),
        ...(command.buyLife === undefined ? {} : { buyLife: command.buyLife }),
      }
}

function safetyDecisionInput(command: SafetyDecisionCommand): LiveSafetyDecisionInput {
  return command.kind === 'use'
    ? { kind: 'use', use: command.use }
    : { kind: command.kind, targetId: command.targetId }
}

function operationFingerprint(operation: LiveOperation, command: ParsedOperation): string {
  if ('actionId' in command) {
    return JSON.stringify([
      operation,
      command.expectedRevision,
      command.actionId,
      command.targetId,
      command.subjectId ?? null,
    ])
  }
  if ('challengeId' in command) {
    return JSON.stringify([
      operation,
      command.expectedRevision,
      command.challengeId,
      command.kind,
      ...(command.kind === 'choose'
        ? [command.hand, command.wager ?? null, command.buyLife ?? null]
        : []),
    ])
  }
  if ('kind' in command) {
    return JSON.stringify([
      operation,
      command.expectedRevision,
      command.kind,
      command.kind === 'use' ? command.use : command.targetId,
    ])
  }
  if ('targetId' in command) {
    return JSON.stringify([operation, command.expectedRevision, command.targetId])
  }
  if ('evicteeId' in command) {
    return JSON.stringify([operation, command.expectedRevision, command.evicteeId])
  }
  return JSON.stringify([
    operation,
    command.expectedRevision,
    ...('nomineeIds' in command ? [command.nomineeIds] : []),
  ])
}

function replayOperation<R extends LiveOperationReceipt>(
  season: LiveCanonicalSeason,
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
  return {
    status: 'replayed',
    receipt: publicReceipt(season, operation, previous.receipt) as R,
    view: viewOf(season),
  }
}

function recordOperation<T extends LiveCanonicalSeason>(
  season: T,
  operation: LiveOperation,
  fingerprint: string,
  receipt: LiveOperationReceipt
): T {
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

function activeWindowParticipants(
  previous: LiveSeasonSocialWindow,
  authority: LiveAuthoritySnapshot
): string[] {
  return previous.phaseNpcParticipantIds.filter((id) => {
    const actor = Object.hasOwn(authority.actors, id) ? authority.actors[id] : undefined
    return actor?.active && !actor.isHuman && authority.context.activeActorIds.includes(id)
  })
}

/** Only a committed phase entry opens a window; receipts never run this path. */
function withSafetyTransition(
  season: LiveSafetySeason,
  gameplay: LiveSafetyState,
  authority: LiveAuthoritySnapshot
): LiveSafetySeason {
  const updated = { ...season, revision: season.revision + 1, gameplay, authority }
  if (
    gameplay.phase === season.gameplay.phase ||
    !['pos_results', 'social_2'].includes(gameplay.phase)
  ) {
    return updated
  }
  const socialWindow = createLiveSafetySocialWindow(
    authority,
    activeWindowParticipants(season.socialWindow, authority)
  )
  if (
    season.socialWindow.status !== 'CLOSED' ||
    season.socialWindow.id === socialWindow.id ||
    Object.hasOwn(season.closedWindows, socialWindow.id)
  ) {
    throw new Error('LIVE Safety window can only open once after its predecessor closes')
  }
  return {
    ...updated,
    socialWindow,
    closedWindows: {
      ...season.closedWindows,
      [season.socialWindow.id]: season.socialWindow,
    },
  }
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
          season.schema !== LIVE_STORED_SEASON_SCHEMA ? parseOperation(input, 'social') : null
        const fingerprint = command ? operationFingerprint('social', command) : ''
        if (season.schema !== LIVE_STORED_SEASON_SCHEMA) {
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
        if (
          !isActionReplay &&
          (season.socialWindow.status !== 'OPEN' ||
            season.socialWindow.phase !== season.authority.context.phase)
        ) {
          return { next: season, value: { status: 'rejected', reason: 'closed_window' } }
        }
        const result = applyLiveSocialCommand(season.authority, access, command ?? input)
        if (result.status === 'rejected') {
          return { next: season, value: { status: 'rejected', reason: result.reason } }
        }
        let updated: LiveStoredSeason =
          result.status === 'applied'
            ? { ...season, revision: season.revision + 1, authority: result.state }
            : season
        if (
          season.schema === LIVE_SAFETY_SEASON_SCHEMA &&
          updated.schema === LIVE_SAFETY_SEASON_SCHEMA &&
          result.status === 'applied'
        ) {
          updated = {
            ...updated,
            gameplay: noteLiveSafetySocialCommandApplied(
              season.gameplay,
              season.authority,
              result.state,
              command as LiveSocialCommand
            ),
          }
        }
        const next =
          updated.schema !== LIVE_STORED_SEASON_SCHEMA && result.status === 'applied'
            ? recordOperation(updated, 'social', fingerprint, result.receipt)
            : updated
        assertStoredSeason(next)
        return {
          next,
          value: {
            status: result.status,
            receipt: publicReceipt(next, 'social', result.receipt),
            view: viewOf(next),
          },
        }
      }
    )
    return transaction.found ? transaction.value : { status: 'rejected', reason: 'not_found' }
  }

  closeWindow(
    seasonId: string,
    access: LiveVerifiedAccess,
    input: unknown
  ): LiveCommandResponse<LiveWindowReceipt> {
    const denied = authorize(access)
    if (denied) return denied
    const transaction = this.store.transact<LiveCommandResponse<LiveWindowReceipt>>(
      seasonId,
      access.authenticatedAccountId!,
      (season) => {
        assertStoredSeason(season)
        const command =
          season.schema !== LIVE_STORED_SEASON_SCHEMA ? parseOperation(input, 'close') : null
        const fingerprint = command ? operationFingerprint('close', command) : ''
        if (season.schema !== LIVE_STORED_SEASON_SCHEMA) {
          if (!command) {
            return { next: season, value: { status: 'rejected', reason: 'invalid_command' } }
          }
          const replay = replayOperation<LiveWindowReceipt>(season, 'close', command, fingerprint)
          if (replay) return { next: season, value: replay }
          if (season.socialWindow.status !== 'OPEN') {
            return { next: season, value: { status: 'rejected', reason: 'closed_window' } }
          }
        }
        if (season.schema === LIVE_SAFETY_SEASON_SCHEMA) {
          const result = closeLiveSafetySocialWindow(
            season.authority,
            season.socialWindow,
            access,
            command
          )
          if (result.status === 'rejected') {
            return { next: season, value: { status: 'rejected', reason: result.reason } }
          }
          const next =
            result.status === 'applied'
              ? recordOperation(
                  {
                    ...season,
                    revision: season.revision + 1,
                    authority: result.authority,
                    socialWindow: result.window,
                  },
                  'close',
                  fingerprint,
                  result.receipt
                )
              : season
          assertStoredSeason(next)
          return {
            next,
            value: {
              status: result.status,
              receipt: publicReceipt(next, 'close', result.receipt),
              view: viewOf(next),
            },
          }
        }
        if (
          season.schema === LIVE_VOTING_SEASON_SCHEMA ||
          season.schema === LIVE_DAY_CYCLE_SEASON_SCHEMA
        ) {
          return { next: season, value: { status: 'rejected', reason: 'closed_window' } }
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
          value: {
            status: result.status,
            receipt: publicReceipt(next, 'close', result.receipt),
            view: viewOf(next),
          },
        }
      }
    )
    return transaction.found ? transaction.value : { status: 'rejected', reason: 'not_found' }
  }

  advance(
    seasonId: string,
    access: LiveVerifiedAccess,
    input: unknown
  ): LiveCommandResponse<LivePhaseReceipt> {
    return this.transitionGameplay(seasonId, access, input, 'advance')
  }

  nominate(
    seasonId: string,
    access: LiveVerifiedAccess,
    input: unknown
  ): LiveCommandResponse<LiveNominationReceipt> {
    return this.transitionGameplay(seasonId, access, input, 'nominate')
  }

  beginSafety(
    seasonId: string,
    access: LiveVerifiedAccess,
    input: unknown
  ): LiveCommandResponse<LiveSafetyReceipt> {
    return this.transitionGameplay(seasonId, access, input, 'begin_safety')
  }

  competition(
    seasonId: string,
    access: LiveVerifiedAccess,
    input: unknown
  ): LiveCommandResponse<LiveSafetyReceipt> {
    return this.transitionGameplay(seasonId, access, input, 'competition')
  }

  safetyDecision(
    seasonId: string,
    access: LiveVerifiedAccess,
    input: unknown
  ): LiveCommandResponse<LiveSafetyReceipt> {
    return this.transitionGameplay(seasonId, access, input, 'safety_decision')
  }

  beginVoting(
    seasonId: string,
    access: LiveVerifiedAccess,
    input: unknown
  ): LiveCommandResponse<LiveVotingReceipt> {
    return this.transitionGameplay(seasonId, access, input, 'begin_voting')
  }

  vote(
    seasonId: string,
    access: LiveVerifiedAccess,
    input: unknown
  ): LiveCommandResponse<LiveVotingReceipt> {
    return this.transitionGameplay(seasonId, access, input, 'vote')
  }

  confirmEviction(
    seasonId: string,
    access: LiveVerifiedAccess,
    input: unknown
  ): LiveCommandResponse<LiveVotingReceipt> {
    return this.transitionGameplay(seasonId, access, input, 'confirm_eviction')
  }

  beginDayCycle(
    seasonId: string,
    access: LiveVerifiedAccess,
    input: unknown
  ): LiveCommandResponse<LiveDayCycleReceipt> {
    return this.transitionGameplay(seasonId, access, input, 'begin_day_cycle')
  }

  private transitionGameplay(
    seasonId: string,
    access: LiveVerifiedAccess,
    input: unknown,
    operation: 'nominate'
  ): LiveCommandResponse<LiveNominationReceipt>
  private transitionGameplay(
    seasonId: string,
    access: LiveVerifiedAccess,
    input: unknown,
    operation: 'begin_safety' | 'competition' | 'safety_decision'
  ): LiveCommandResponse<LiveSafetyReceipt>
  private transitionGameplay(
    seasonId: string,
    access: LiveVerifiedAccess,
    input: unknown,
    operation: 'begin_voting' | 'vote' | 'confirm_eviction'
  ): LiveCommandResponse<LiveVotingReceipt>
  private transitionGameplay(
    seasonId: string,
    access: LiveVerifiedAccess,
    input: unknown,
    operation: 'begin_day_cycle'
  ): LiveCommandResponse<LiveDayCycleReceipt>
  private transitionGameplay(
    seasonId: string,
    access: LiveVerifiedAccess,
    input: unknown,
    operation: 'advance'
  ): LiveCommandResponse<LivePhaseReceipt>
  private transitionGameplay(
    seasonId: string,
    access: LiveVerifiedAccess,
    input: unknown,
    operation:
      | 'advance'
      | 'nominate'
      | 'begin_safety'
      | 'competition'
      | 'safety_decision'
      | 'begin_voting'
      | 'vote'
      | 'confirm_eviction'
      | 'begin_day_cycle'
  ): LiveCommandResponse<LivePhaseReceipt> {
    const denied = authorize(access)
    if (denied) return denied
    const transaction = this.store.transact<LiveCommandResponse<LivePhaseReceipt>>(
      seasonId,
      access.authenticatedAccountId!,
      (season) => {
        assertStoredSeason(season)
        const command = parseOperation(input, operation)
        if (!command) {
          return { next: season, value: { status: 'rejected', reason: 'invalid_command' } }
        }
        if (season.schema === LIVE_STORED_SEASON_SCHEMA) {
          return { next: season, value: { status: 'rejected', reason: 'unsupported_snapshot' } }
        }
        const fingerprint = operationFingerprint(operation, command)
        const replay = replayOperation<LivePhaseReceipt>(season, operation, command, fingerprint)
        if (replay) return { next: season, value: replay }
        if (command.expectedRevision !== season.authority.revision) {
          return { next: season, value: { status: 'rejected', reason: 'stale_revision' } }
        }
        if (operation === 'begin_day_cycle') {
          if (season.schema !== LIVE_VOTING_SEASON_SCHEMA) {
            return {
              next: season,
              value: {
                status: 'rejected',
                reason:
                  season.schema === LIVE_DAY_CYCLE_SEASON_SCHEMA
                    ? 'closed_window'
                    : 'unsupported_snapshot',
              },
            }
          }
          if (
            season.gameplay.phase !== 'eviction_results' ||
            season.socialWindow.status !== 'CLOSED'
          ) {
            return { next: season, value: { status: 'rejected', reason: 'closed_window' } }
          }
          const result = beginLiveDayCycle(season.gameplay, season.authority)
          if (result.status === 'rejected') {
            return { next: season, value: { status: 'rejected', reason: result.reason } }
          }
          const receipt: LiveDayCycleReceipt = {
            type: 'DAY_CYCLE_STARTED',
            requestId: command.requestId,
            seasonId: season.seasonId,
            revision: result.authority.revision,
            fromDay: season.authority.context.day,
            day: result.authority.context.day,
            fromPhase: season.gameplay.phase,
            phase: result.gameplay.phase,
          }
          const promoted: LiveDayCycleSeason = {
            ...season,
            schema: LIVE_DAY_CYCLE_SEASON_SCHEMA,
            revision: season.revision + 1,
            authority: result.authority,
            gameplay: result.gameplay,
          }
          const next = recordOperation(promoted, operation, fingerprint, receipt)
          assertStoredSeason(next)
          return { next, value: { status: 'applied', receipt, view: viewOf(next) } }
        }
        if (season.schema === LIVE_DAY_CYCLE_SEASON_SCHEMA) {
          if (operation !== 'advance') {
            return { next: season, value: { status: 'rejected', reason: 'closed_window' } }
          }
          const result = advanceLiveDayCycle(season.gameplay, season.authority)
          if (result.status === 'rejected') {
            return { next: season, value: { status: 'rejected', reason: result.reason } }
          }
          const receipt: LiveDayCycleReceipt = {
            type: 'DAY_CYCLE_ADVANCED',
            requestId: command.requestId,
            seasonId: season.seasonId,
            revision: result.authority.revision,
            fromDay: season.authority.context.day,
            day: result.authority.context.day,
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
        if (operation === 'begin_voting') {
          if (season.schema !== LIVE_SAFETY_SEASON_SCHEMA) {
            return {
              next: season,
              value: {
                status: 'rejected',
                reason:
                  season.schema === LIVE_VOTING_SEASON_SCHEMA
                    ? 'closed_window'
                    : 'unsupported_snapshot',
              },
            }
          }
          if (season.gameplay.phase !== 'social_2' || season.socialWindow.status !== 'CLOSED') {
            return { next: season, value: { status: 'rejected', reason: 'closed_window' } }
          }
          const result = beginLiveVoting(season.gameplay, season.authority)
          if (result.status === 'rejected') {
            return { next: season, value: { status: 'rejected', reason: result.reason } }
          }
          const receipt: LiveVotingReceipt = {
            type: 'VOTING_STARTED',
            requestId: command.requestId,
            seasonId: season.seasonId,
            revision: result.authority.revision,
            fromPhase: season.gameplay.phase,
            phase: result.gameplay.phase,
          }
          const promoted: LiveVotingSeason = {
            ...season,
            schema: LIVE_VOTING_SEASON_SCHEMA,
            revision: season.revision + 1,
            authority: result.authority,
            gameplay: result.gameplay,
          }
          const next = recordOperation(promoted, operation, fingerprint, receipt)
          assertStoredSeason(next)
          return { next, value: { status: 'applied', receipt, view: viewOf(next) } }
        }
        if (season.schema === LIVE_VOTING_SEASON_SCHEMA) {
          if (operation !== 'advance' && operation !== 'vote' && operation !== 'confirm_eviction') {
            return { next: season, value: { status: 'rejected', reason: 'closed_window' } }
          }
          const result =
            operation === 'advance'
              ? advanceLiveVoting(season.gameplay, season.authority)
              : operation === 'vote'
                ? applyLiveVote(
                    season.gameplay,
                    season.authority,
                    (command as VoteCommand).targetId
                  )
                : confirmLiveEviction(
                    season.gameplay,
                    season.authority,
                    (command as EvictionCommand).evicteeId
                  )
          if (result.status === 'rejected') {
            return { next: season, value: { status: 'rejected', reason: result.reason } }
          }
          const receipt: LiveVotingReceipt = {
            type:
              operation === 'advance'
                ? 'VOTING_PHASE_ADVANCED'
                : operation === 'vote'
                  ? 'VOTE_COMMITTED'
                  : 'EVICTION_CONFIRMED',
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
        if (operation === 'vote' || operation === 'confirm_eviction') {
          return { next: season, value: { status: 'rejected', reason: 'unsupported_snapshot' } }
        }
        if (operation === 'begin_safety') {
          if (season.schema !== LIVE_NOMINATION_SEASON_SCHEMA) {
            return { next: season, value: { status: 'rejected', reason: 'closed_window' } }
          }
          if (season.socialWindow.status !== 'CLOSED') {
            return { next: season, value: { status: 'rejected', reason: 'closed_window' } }
          }
          const result = beginLiveSafety(season.gameplay, season.authority)
          if (result.status === 'rejected') {
            return { next: season, value: { status: 'rejected', reason: result.reason } }
          }
          const receipt: LiveSafetyReceipt = {
            type: 'SAFETY_STARTED',
            requestId: command.requestId,
            seasonId: season.seasonId,
            revision: result.authority.revision,
            fromPhase: season.gameplay.phase,
            phase: result.gameplay.phase,
          }
          const promoted: LiveSafetySeason = {
            ...season,
            schema: LIVE_SAFETY_SEASON_SCHEMA,
            revision: season.revision + 1,
            authority: result.authority,
            gameplay: result.gameplay,
            socialWindow: createLiveSafetySocialWindow(
              result.authority,
              activeWindowParticipants(season.socialWindow, result.authority)
            ),
            closedWindows: { [season.socialWindow.id]: season.socialWindow },
          }
          const next = recordOperation(promoted, operation, fingerprint, receipt)
          assertStoredSeason(next)
          return { next, value: { status: 'applied', receipt, view: viewOf(next) } }
        }
        if (season.schema === LIVE_SAFETY_SEASON_SCHEMA) {
          if (operation === 'nominate') {
            return { next: season, value: { status: 'rejected', reason: 'closed_window' } }
          }
          if (
            operation === 'advance' &&
            ['nomination_results', 'pos_results'].includes(season.gameplay.phase) &&
            season.socialWindow.status !== 'CLOSED'
          ) {
            return { next: season, value: { status: 'rejected', reason: 'closed_window' } }
          }
          const result =
            operation === 'advance'
              ? advanceLiveSafety(season.gameplay, season.authority)
              : operation === 'competition'
                ? applyLiveSafetyCompetition(
                    season.gameplay,
                    season.authority,
                    competitionInput(command as CompetitionCommand)
                  )
                : applyLiveSafetyDecision(
                    season.gameplay,
                    season.authority,
                    safetyDecisionInput(command as SafetyDecisionCommand)
                  )
          if (result.status === 'rejected') {
            return { next: season, value: { status: 'rejected', reason: result.reason } }
          }
          const receipt: LiveSafetyReceipt = {
            type:
              operation === 'advance'
                ? 'SAFETY_PHASE_ADVANCED'
                : operation === 'competition'
                  ? 'SAFETY_COMPETITION_APPLIED'
                  : 'SAFETY_DECISION_APPLIED',
            requestId: command.requestId,
            seasonId: season.seasonId,
            revision: result.authority.revision,
            fromPhase: season.gameplay.phase,
            phase: result.gameplay.phase,
          }
          const next = recordOperation(
            withSafetyTransition(season, result.gameplay, result.authority),
            operation,
            fingerprint,
            receipt
          )
          assertStoredSeason(next)
          return { next, value: { status: 'applied', receipt, view: viewOf(next) } }
        }
        if (operation === 'competition' || operation === 'safety_decision') {
          return { next: season, value: { status: 'rejected', reason: 'unsupported_snapshot' } }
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
          if (
            season.socialWindow.status !== 'OPEN' ||
            season.socialWindow.phase !== season.authority.context.phase
          ) {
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

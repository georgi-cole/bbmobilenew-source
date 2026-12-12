import {
  REALITY_ACTION_BY_ID,
  evaluateRealityCandidate,
  hasRealityActionCooldown,
  type RealityActorSnapshot,
} from '../social/reality/actionContract'
import { runRealityOpportunity } from '../social/reality/orchestrator'
import type {
  RealityContext,
  RealityDomainState,
  RealitySocialEvent,
} from '../social/reality/types'
import type { RealitySimulationState } from '../social/realitySimulation'
import { SOCIAL_ACTIONS } from '../social/socialActions'
import { getSocialResourceEffect, type SocialResourceEffect } from '../social/socialResourceEconomy'

/** Experimental shared transition. No HTTP endpoint or paid access is enabled by this module. */
export const LIVE_AUTHORITY_SCHEMA = 'live-authority-spike/1' as const
export const LIVE_SPIKE_RULES_REVISION = 'd1acbc67f5b4877ed40bf7294492839846137da3' as const
const supportedActions = ['compliment', 'protect', 'ask_use_safety'] as const
export type LiveSpikeAction = (typeof supportedActions)[number]
export type LiveControllerMode = 'LIVE_AI' | 'SIMULATED_ONLINE' | 'SIMULATED_LOCAL'
const socialWindows = new Set([
  'social_1',
  'social_2',
  'nomination_results',
  'pos_results',
  'live_vote',
])
const safeId = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}$/

export interface LiveSocialCommand {
  requestId: string
  expectedRevision: number
  actionId: LiveSpikeAction
  targetId: string
  subjectId?: string
}

/** Constructed by the server verified-auth/allowlist adapter, never from a request body. */
export interface LiveVerifiedAccess {
  authenticatedAccountId: string | null
  enabledForAccount: boolean
}

export interface LiveSocialReceipt {
  requestId: string
  seasonId: string
  revision: number
  controllerMode: LiveControllerMode
  actionId: LiveSpikeAction
  targetId: string
  eventId: string
  outcome: RealitySocialEvent['outcome']
  costs: RealityActorSnapshot['resources']
  resourceEffects: SocialResourceEffect
  remainingResources: RealityActorSnapshot['resources']
}

/** Server-only state. Return a receipt/projection to a client, never this snapshot. */
export interface LiveAuthoritySnapshot {
  schema: typeof LIVE_AUTHORITY_SCHEMA
  rulesRevision: typeof LIVE_SPIKE_RULES_REVISION
  seasonId: string
  ownerAccountId: string
  humanActorId: string
  revision: number
  controllerMode: LiveControllerMode
  context: RealityContext
  actors: Record<string, RealityActorSnapshot>
  domain: RealityDomainState
  simulation: RealitySimulationState
  receipts: Record<string, { fingerprint: string; receipt: LiveSocialReceipt }>
}

export type LiveSocialRejection =
  | 'feature_disabled'
  | 'unauthenticated'
  | 'not_owner'
  | 'invalid_command'
  | 'unsupported_snapshot'
  | 'local_controller'
  | 'idempotency_conflict'
  | 'stale_revision'
  | 'closed_window'
  | 'invalid_actor'
  | 'invalid_target'
  | 'invalid_subject'
  | 'repeat_not_supported'
  | 'illegal_action'

export type LiveSocialResult =
  | { status: 'applied' | 'replayed'; state: LiveAuthoritySnapshot; receipt: LiveSocialReceipt }
  | { status: 'rejected'; state: LiveAuthoritySnapshot; reason: LiveSocialRejection }

function parseCommand(value: unknown): LiveSocialCommand | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const command = value as Record<string, unknown>
  const keys = new Set(['requestId', 'expectedRevision', 'actionId', 'targetId', 'subjectId'])
  if (Object.keys(command).some((key) => !keys.has(key))) return null
  if (typeof command.requestId !== 'string' || !safeId.test(command.requestId)) return null
  if (typeof command.targetId !== 'string' || !safeId.test(command.targetId)) return null
  if (!Number.isSafeInteger(command.expectedRevision) || Number(command.expectedRevision) < 0)
    return null
  if (!supportedActions.includes(command.actionId as LiveSpikeAction)) return null
  if (
    command.subjectId !== undefined &&
    (typeof command.subjectId !== 'string' || !safeId.test(command.subjectId))
  )
    return null
  return command as unknown as LiveSocialCommand
}

function commandFingerprint(command: LiveSocialCommand): string {
  return JSON.stringify([
    command.expectedRevision,
    command.actionId,
    command.targetId,
    command.subjectId ?? null,
  ])
}

/**
 * One real existing Reality transition, using server-owned context, seed and actors.
 * A durable adapter MUST load/apply/save this under one transaction or revision CAS.
 * This pure function alone does not serialize concurrent workers or verify a JWT.
 * Bundled action contracts deliberately ignore mutable browser/admin overrides.
 */
export function applyLiveSocialCommand(
  state: LiveAuthoritySnapshot,
  access: LiveVerifiedAccess,
  input: unknown
): LiveSocialResult {
  const reject = (reason: LiveSocialRejection): LiveSocialResult => ({
    status: 'rejected',
    state,
    reason,
  })
  if (!access.authenticatedAccountId) return reject('unauthenticated')
  if (access.authenticatedAccountId !== state.ownerAccountId) return reject('not_owner')
  if (!access.enabledForAccount) return reject('feature_disabled')
  if (
    state.schema !== LIVE_AUTHORITY_SCHEMA ||
    state.rulesRevision !== LIVE_SPIKE_RULES_REVISION ||
    state.context.socialIntensity !== 'REALITY' ||
    !Number.isSafeInteger(state.revision) ||
    state.revision < 0 ||
    state.revision >= Number.MAX_SAFE_INTEGER ||
    !['LIVE_AI', 'SIMULATED_ONLINE', 'SIMULATED_LOCAL'].includes(state.controllerMode)
  )
    return reject('unsupported_snapshot')
  if (state.controllerMode === 'SIMULATED_LOCAL') return reject('local_controller')
  const command = parseCommand(input)
  if (!command) return reject('invalid_command')
  const fingerprint = commandFingerprint(command)
  const previous = Object.hasOwn(state.receipts, command.requestId)
    ? state.receipts[command.requestId]
    : undefined
  if (previous) {
    return previous.fingerprint === fingerprint
      ? { status: 'replayed', state, receipt: previous.receipt }
      : reject('idempotency_conflict')
  }
  if (command.expectedRevision !== state.revision) return reject('stale_revision')
  if (
    state.context.gameMode !== 'CLASSIC' ||
    !socialWindows.has(state.context.phase) ||
    state.context.blockingUiState
  )
    return reject('closed_window')
  const actor = Object.hasOwn(state.actors, state.humanActorId)
    ? state.actors[state.humanActorId]
    : undefined
  const target = Object.hasOwn(state.actors, command.targetId)
    ? state.actors[command.targetId]
    : undefined
  if (
    !actor?.isHuman ||
    !actor.active ||
    actor.id !== state.humanActorId ||
    !state.context.activeActorIds.includes(actor.id) ||
    Object.values(actor.resources).some((value) => !Number.isFinite(value) || value < 0)
  )
    return reject('invalid_actor')
  if (
    !target?.active ||
    target.isHuman ||
    target.id !== command.targetId ||
    !state.context.activeActorIds.includes(target.id)
  )
    return reject('invalid_target')
  if (command.actionId === 'ask_use_safety') {
    const subject =
      command.subjectId && Object.hasOwn(state.actors, command.subjectId)
        ? state.actors[command.subjectId]
        : undefined
    if (!subject?.active || !state.context.atRiskActorIds.includes(subject.id))
      return reject('invalid_subject')
  } else if (command.subjectId !== undefined) return reject('invalid_subject')
  const action = REALITY_ACTION_BY_ID.get(command.actionId)
  const definition = SOCIAL_ACTIONS.find((entry) => entry.id === command.actionId)
  if (!action || !definition || action.aiOnly) return reject('illegal_action')
  // The D0 scope covers first uses only. Repeated human moves require the full
  // existing repetition/backfire adapter before they can be enabled in LIVE.
  if (hasRealityActionCooldown(state.domain, actor.id, command.actionId, state.context)) {
    return reject('repeat_not_supported')
  }
  const opportunity = {
    actorId: actor.id,
    direction: 'HUMAN_TO_AI' as const,
    context: state.context,
    actors: state.actors,
    candidates: [{ action, targetIds: [target.id], subjectId: command.subjectId }],
  }
  const eligibility = evaluateRealityCandidate({
    action,
    actor,
    targetIds: [target.id],
    actors: state.actors,
    context: state.context,
    reality: state.domain,
    direction: 'HUMAN_TO_AI',
  })
  if (!eligibility.eligible) return reject('illegal_action')
  const result = runRealityOpportunity({
    domain: state.domain,
    simulation: state.simulation,
    opportunity,
  })
  if (!result.event) return reject('illegal_action')
  const costs = { ...action.costs[state.context.socialIntensity] }
  const outcomeEffect = getSocialResourceEffect(
    definition,
    result.response?.accepted ? 'success' : 'failure'
  )
  const resourceEffects = {
    influence: Math.max(outcomeEffect.influence, -(actor.resources.influence - costs.influence)),
    info: Math.max(outcomeEffect.info, -(actor.resources.info - costs.info)),
  }
  const remainingResources = {
    energy: actor.resources.energy - costs.energy,
    influence: actor.resources.influence - costs.influence + resourceEffects.influence,
    info: actor.resources.info - costs.info + resourceEffects.info,
  }
  const receipt: LiveSocialReceipt = {
    requestId: command.requestId,
    seasonId: state.seasonId,
    revision: state.revision + 1,
    controllerMode: state.controllerMode,
    actionId: command.actionId,
    targetId: command.targetId,
    eventId: result.event.id,
    outcome: result.event.outcome,
    costs,
    resourceEffects,
    remainingResources,
  }
  const next: LiveAuthoritySnapshot = {
    ...state,
    revision: receipt.revision,
    domain: result.domain,
    simulation: result.simulation,
    actors: { ...state.actors, [actor.id]: { ...actor, resources: remainingResources } },
    receipts: { ...state.receipts, [command.requestId]: { fingerprint, receipt } },
  }
  return { status: 'applied', state: next, receipt }
}

/** Trusted controller operation; NPC-pool exhaustion is intentionally not a season-wide reason. */
export function continueLiveSeasonWithSimulation(
  state: LiveAuthoritySnapshot,
  reason: 'season_quota' | 'confirmed_chat_budget' | 'confirmed_total_budget'
): LiveAuthoritySnapshot {
  if (state.controllerMode !== 'LIVE_AI') return state
  if (!['season_quota', 'confirmed_chat_budget', 'confirmed_total_budget'].includes(reason))
    return state
  if (
    !Number.isSafeInteger(state.revision) ||
    state.revision < 0 ||
    state.revision >= Number.MAX_SAFE_INTEGER
  ) {
    throw new Error('Invalid LIVE revision')
  }
  return { ...state, revision: state.revision + 1, controllerMode: 'SIMULATED_ONLINE' }
}

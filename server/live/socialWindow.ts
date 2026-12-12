import {
  LIVE_AUTHORITY_SCHEMA,
  LIVE_SPIKE_RULES_REVISION,
  type LiveAuthoritySnapshot,
  type LiveSocialRejection,
  type LiveVerifiedAccess,
} from '../../src/live/authority'
import { computeNomBias } from '../../src/social/nominationBias'
import { projectRealityRelationshipsIntoLegacy } from '../../src/social/reality/legacyRelationshipProjection'
import type { RelationshipsMap } from '../../src/social/types'

const WINDOW_SCHEMA = 'live-social-window-spike/1' as const
const SAFETY_WINDOW_SCHEMA = 'live-social-window/2' as const
const safeId = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}$/
const safetyPhases = ['nomination_results', 'pos_results', 'social_2'] as const
export type LiveSafetySocialPhase = (typeof safetyPhases)[number]

export interface LiveSocialWindowReceipt {
  type: 'SOCIAL_WINDOW_CLOSED'
  requestId: string
  seasonId: string
  windowId: string
  revision: number
  /** This receipt does not run the Classic game/advance transition. */
  handoff: { nextPhase: 'nominations'; requiresGameAdapter: true }
}

/** Server-only state; nomination weights must not be sent to a player. */
export interface LiveSocialWindow {
  schema: typeof WINDOW_SCHEMA
  id: string
  day: number
  phase: 'social_1'
  weekendsEnabled: false
  phaseNpcParticipantIds: string[]
  status: 'OPEN' | 'CLOSED'
  closure?: {
    fingerprint: string
    receipt: LiveSocialWindowReceipt
    nominationWeights: Record<string, Record<string, number>>
  }
}

export interface LiveSafetySocialWindowReceipt {
  type: 'SOCIAL_WINDOW_CLOSED'
  requestId: string
  seasonId: string
  windowId: string
  revision: number
  phase: LiveSafetySocialPhase
}

export interface LiveSafetySocialWindow {
  schema: typeof SAFETY_WINDOW_SCHEMA
  id: string
  day: number
  phase: LiveSafetySocialPhase
  weekendsEnabled: false
  phaseNpcParticipantIds: string[]
  status: 'OPEN' | 'CLOSED'
  closure?: { fingerprint: string; receipt: LiveSafetySocialWindowReceipt }
}

export type LiveSeasonSocialWindow = LiveSocialWindow | LiveSafetySocialWindow

export type LiveSafetySocialWindowResult =
  | {
      status: 'applied' | 'replayed'
      authority: LiveAuthoritySnapshot
      window: LiveSafetySocialWindow
      receipt: LiveSafetySocialWindowReceipt
    }
  | {
      status: 'rejected'
      authority: LiveAuthoritySnapshot
      window: LiveSafetySocialWindow
      reason: LiveSocialWindowRejection
    }

export type LiveSocialWindowRejection = LiveSocialRejection | 'invalid_window' | 'pending_work'

export type LiveSocialWindowResult =
  | {
      status: 'applied' | 'replayed'
      authority: LiveAuthoritySnapshot
      window: LiveSocialWindow
      receipt: LiveSocialWindowReceipt
    }
  | {
      status: 'rejected'
      authority: LiveAuthoritySnapshot
      window: LiveSocialWindow
      reason: LiveSocialWindowRejection
    }

interface CloseCommand {
  requestId: string
  expectedRevision: number
}

function parseCommand(value: unknown): CloseCommand | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const command = value as Record<string, unknown>
  if (Object.keys(command).some((key) => key !== 'requestId' && key !== 'expectedRevision'))
    return null
  if (typeof command.requestId !== 'string' || !safeId.test(command.requestId)) return null
  if (!Number.isSafeInteger(command.expectedRevision) || Number(command.expectedRevision) < 0)
    return null
  return command as unknown as CloseCommand
}

function windowId(authority: LiveAuthoritySnapshot): string {
  return `${authority.seasonId}:${authority.context.day}:social_1`
}

function supportedAuthority(authority: LiveAuthoritySnapshot): boolean {
  return (
    authority.schema === LIVE_AUTHORITY_SCHEMA &&
    authority.rulesRevision === LIVE_SPIKE_RULES_REVISION &&
    authority.context.gameMode === 'CLASSIC' &&
    authority.context.socialIntensity === 'REALITY' &&
    authority.context.phase === 'social_1' &&
    Number.isSafeInteger(authority.context.day) &&
    authority.context.day >= 1 &&
    Number.isSafeInteger(authority.revision) &&
    authority.revision >= 0 &&
    authority.revision < Number.MAX_SAFE_INTEGER &&
    ['LIVE_AI', 'SIMULATED_ONLINE', 'SIMULATED_LOCAL'].includes(authority.controllerMode)
  )
}

function validParticipants(
  authority: LiveAuthoritySnapshot,
  ids: readonly string[],
  historical = false
): boolean {
  return (
    Array.isArray(ids) &&
    new Set(ids).size === ids.length &&
    ids.every((id) => {
      const actor = Object.hasOwn(authority.actors, id) ? authority.actors[id] : undefined
      return (
        typeof id === 'string' &&
        safeId.test(id) &&
        actor?.id === id &&
        !actor.isHuman &&
        (historical || (actor.active && authority.context.activeActorIds.includes(id)))
      )
    })
  )
}

function supportedSafetyAuthority(authority: LiveAuthoritySnapshot): boolean {
  return (
    authority.schema === LIVE_AUTHORITY_SCHEMA &&
    authority.rulesRevision === LIVE_SPIKE_RULES_REVISION &&
    authority.context.gameMode === 'CLASSIC' &&
    authority.context.socialIntensity === 'REALITY' &&
    safetyPhases.includes(authority.context.phase as LiveSafetySocialPhase) &&
    Number.isSafeInteger(authority.context.day) &&
    authority.context.day >= 1 &&
    Number.isSafeInteger(authority.revision) &&
    authority.revision >= 0 &&
    authority.revision < Number.MAX_SAFE_INTEGER &&
    ['LIVE_AI', 'SIMULATED_ONLINE', 'SIMULATED_LOCAL'].includes(authority.controllerMode)
  )
}

export function createLiveSafetySocialWindow(
  authority: LiveAuthoritySnapshot,
  phaseNpcParticipantIds: readonly string[]
): LiveSafetySocialWindow {
  if (!supportedSafetyAuthority(authority) || authority.controllerMode === 'SIMULATED_LOCAL') {
    throw new TypeError('Unsupported authority for LIVE Safety social window')
  }
  if (!validParticipants(authority, phaseNpcParticipantIds)) {
    throw new TypeError('Invalid LIVE Safety social window participants')
  }
  const phase = authority.context.phase as LiveSafetySocialPhase
  return {
    schema: SAFETY_WINDOW_SCHEMA,
    id: `${authority.seasonId}:${authority.context.day}:${phase}`,
    day: authority.context.day,
    phase,
    weekendsEnabled: false,
    phaseNpcParticipantIds: [...phaseNpcParticipantIds],
    status: 'OPEN',
  }
}

/** Closed windows retain their original clock; OPEN windows match the current day and phase. */
export function assertLiveSafetySocialWindow(
  authority: LiveAuthoritySnapshot,
  window: LiveSafetySocialWindow
): void {
  if (
    window.schema !== SAFETY_WINDOW_SCHEMA ||
    !safetyPhases.includes(window.phase) ||
    window.id !== `${authority.seasonId}:${window.day}:${window.phase}` ||
    !Number.isSafeInteger(window.day) ||
    window.day < 1 ||
    window.day > authority.context.day ||
    window.weekendsEnabled !== false ||
    !validParticipants(authority, window.phaseNpcParticipantIds, window.status === 'CLOSED') ||
    !(
      (window.status === 'OPEN' &&
        window.day === authority.context.day &&
        window.phase === authority.context.phase &&
        window.closure === undefined) ||
      (window.status === 'CLOSED' &&
        window.closure?.receipt.type === 'SOCIAL_WINDOW_CLOSED' &&
        window.closure.receipt.seasonId === authority.seasonId &&
        window.closure.receipt.windowId === window.id &&
        window.closure.receipt.phase === window.phase &&
        window.closure.receipt.revision <= authority.revision)
    )
  ) {
    throw new Error('Unsupported or inconsistent LIVE Safety social window')
  }
}

/** Closure never advances a phase, resets resources or consumes either random stream. */
export function closeLiveSafetySocialWindow(
  authority: LiveAuthoritySnapshot,
  window: LiveSafetySocialWindow,
  access: LiveVerifiedAccess,
  input: unknown
): LiveSafetySocialWindowResult {
  const reject = (reason: LiveSocialWindowRejection): LiveSafetySocialWindowResult => ({
    status: 'rejected',
    authority,
    window,
    reason,
  })
  if (!access.authenticatedAccountId) return reject('unauthenticated')
  if (access.authenticatedAccountId !== authority.ownerAccountId) return reject('not_owner')
  if (!access.enabledForAccount) return reject('feature_disabled')
  if (!supportedSafetyAuthority(authority)) return reject('unsupported_snapshot')
  if (authority.controllerMode === 'SIMULATED_LOCAL') return reject('local_controller')
  try {
    assertLiveSafetySocialWindow(authority, window)
  } catch {
    return reject('invalid_window')
  }
  const command = parseCommand(input)
  if (!command) return reject('invalid_command')
  if (Object.hasOwn(authority.receipts, command.requestId)) return reject('idempotency_conflict')
  const fingerprint = JSON.stringify([window.id, command.expectedRevision])
  if (window.closure?.receipt.requestId === command.requestId) {
    return window.closure.fingerprint === fingerprint
      ? { status: 'replayed', authority, window, receipt: window.closure.receipt }
      : reject('idempotency_conflict')
  }
  if (window.status !== 'OPEN') return reject('closed_window')
  if (command.expectedRevision !== authority.revision) return reject('stale_revision')
  if (
    authority.context.blockingUiState ||
    Object.values(authority.domain.interactions).some(
      (entry) => entry.status === 'PENDING' || entry.status === 'AWAITING_HUMAN'
    ) ||
    Object.values(authority.domain.allianceManagement.requests).some(
      (entry) => entry.status === 'VOTING' || entry.status === 'CONSENT'
    ) ||
    Object.values(authority.domain.facadeAgreements).some(
      (entry) => entry.status === 'PROPOSED' || entry.status === 'ACCEPTED'
    )
  )
    return reject('pending_work')
  const receipt: LiveSafetySocialWindowReceipt = {
    type: 'SOCIAL_WINDOW_CLOSED',
    requestId: command.requestId,
    seasonId: authority.seasonId,
    windowId: window.id,
    revision: authority.revision + 1,
    phase: window.phase,
  }
  return {
    status: 'applied',
    authority: { ...authority, revision: receipt.revision },
    window: { ...window, status: 'CLOSED', closure: { fingerprint, receipt } },
    receipt,
  }
}

/**
 * Open a restricted server-owned D0 window. The caller supplies the NPCs for
 * which it opened phase participation, not every NPC merely present in the game.
 * This is not a Classic save importer: legacy inbox, scheduler, Drama and game
 * decision state are not represented in this experimental authority snapshot.
 */
export function createLiveSocialWindow(
  authority: LiveAuthoritySnapshot,
  phaseNpcParticipantIds: readonly string[]
): LiveSocialWindow {
  if (!supportedAuthority(authority) || authority.controllerMode === 'SIMULATED_LOCAL') {
    throw new TypeError('Unsupported authority for LIVE social window')
  }
  if (!validParticipants(authority, phaseNpcParticipantIds)) {
    throw new TypeError('Invalid LIVE social window participants')
  }
  return {
    schema: WINDOW_SCHEMA,
    id: windowId(authority),
    day: authority.context.day,
    phase: 'social_1',
    weekendsEnabled: false,
    phaseNpcParticipantIds: [...phaseNpcParticipantIds],
    status: 'OPEN',
  }
}

function validWindow(authority: LiveAuthoritySnapshot, window: LiveSocialWindow): boolean {
  return (
    window.schema === WINDOW_SCHEMA &&
    window.id === windowId(authority) &&
    window.day === authority.context.day &&
    window.phase === 'social_1' &&
    window.weekendsEnabled === false &&
    validParticipants(authority, window.phaseNpcParticipantIds) &&
    ((window.status === 'OPEN' && window.closure === undefined) ||
      (window.status === 'CLOSED' &&
        window.closure?.receipt.type === 'SOCIAL_WINDOW_CLOSED' &&
        window.closure.receipt.seasonId === authority.seasonId &&
        window.closure.receipt.windowId === window.id &&
        window.closure.receipt.revision <= authority.revision))
  )
}

/**
 * Close one supported social window and prepare its canonical nomination-bias
 * output under the caller's transaction. No game phase, nominees, ceremonies,
 * legacy inbox/autonomy, game seed or simulation RNG is advanced here. The full
 * Classic transition must later consume the handoff exactly once.
 */
export function closeLiveSocialWindow(
  authority: LiveAuthoritySnapshot,
  window: LiveSocialWindow,
  access: LiveVerifiedAccess,
  input: unknown
): LiveSocialWindowResult {
  const reject = (reason: LiveSocialWindowRejection): LiveSocialWindowResult => ({
    status: 'rejected',
    authority,
    window,
    reason,
  })
  if (!access.authenticatedAccountId) return reject('unauthenticated')
  if (access.authenticatedAccountId !== authority.ownerAccountId) return reject('not_owner')
  if (!access.enabledForAccount) return reject('feature_disabled')
  if (!supportedAuthority(authority)) return reject('unsupported_snapshot')
  if (authority.controllerMode === 'SIMULATED_LOCAL') return reject('local_controller')
  if (!validWindow(authority, window)) return reject('invalid_window')
  const command = parseCommand(input)
  if (!command) return reject('invalid_command')
  if (Object.hasOwn(authority.receipts, command.requestId)) return reject('idempotency_conflict')
  const fingerprint = JSON.stringify([window.id, command.expectedRevision])
  if (window.closure?.receipt.requestId === command.requestId) {
    return window.closure.fingerprint === fingerprint
      ? { status: 'replayed', authority, window, receipt: window.closure.receipt }
      : reject('idempotency_conflict')
  }
  if (window.status === 'CLOSED') return reject('closed_window')
  if (command.expectedRevision !== authority.revision) return reject('stale_revision')
  if (
    authority.context.blockingUiState ||
    Object.values(authority.domain.interactions).some(
      (entry) => entry.status === 'PENDING' || entry.status === 'AWAITING_HUMAN'
    ) ||
    Object.values(authority.domain.allianceManagement.requests).some(
      (entry) => entry.status === 'VOTING' || entry.status === 'CONSENT'
    ) ||
    Object.values(authority.domain.facadeAgreements).some(
      (entry) => entry.status === 'PROPOSED' || entry.status === 'ACCEPTED'
    )
  ) {
    return reject('pending_work')
  }

  const relationships: RelationshipsMap = {}
  projectRealityRelationshipsIntoLegacy(authority.domain, relationships)
  const influenceState = { social: { relationships } }
  const nominationWeights = Object.fromEntries(
    window.phaseNpcParticipantIds.map((actorId) => [
      actorId,
      Object.fromEntries(
        authority.context.activeActorIds
          .filter((targetId) => targetId !== actorId)
          .map((targetId) => [targetId, computeNomBias(actorId, targetId, influenceState)])
      ),
    ])
  )
  const receipt: LiveSocialWindowReceipt = {
    type: 'SOCIAL_WINDOW_CLOSED',
    requestId: command.requestId,
    seasonId: authority.seasonId,
    windowId: window.id,
    revision: authority.revision + 1,
    handoff: { nextPhase: 'nominations', requiresGameAdapter: true },
  }
  return {
    status: 'applied',
    authority: { ...authority, revision: receipt.revision },
    window: {
      ...window,
      status: 'CLOSED',
      closure: { fingerprint, receipt, nominationWeights },
    },
    receipt,
  }
}

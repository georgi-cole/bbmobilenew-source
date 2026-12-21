import { normalizeSocialParticipation } from './socialParticipation'
import { SOCIAL_INITIAL_STATE } from './constants'
import { socialConfig } from './socialConfig'
import { normalizeDramaSocialNetwork } from './dramaModeEngine'
import { normalizeRelationshipsForTags } from './socialAlliance'
import { SOCIAL_STATE_VERSION, type SocialStateWithHistory } from './socialHistory'
import { getSocialRuntimeConfig } from './socialRuntimeConfig'
import type { SocialActionLogEntry, SocialState } from './types'
import { normalizeRealitySimulationState } from './realitySimulation'
import { normalizeRealityDomainState } from './reality/state'
import { normalizeIncomingInteractionContract } from './incomingInteractionFactory'
import { migrateDramaAlliances } from './reality/relationshipForms'

export type SocialResourceKind = 'energy' | 'influence' | 'info'

function finiteOrZero(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0
}

export function getSocialResourceCap(kind: SocialResourceKind): number {
  const config = getSocialRuntimeConfig()
  if (kind === 'energy') {
    return Math.max(config.economy.normal.energyCap, config.economy.drama.energyCap)
  }
  return kind === 'influence' ? config.economy.influenceCap : config.economy.infoCap
}

export function clampSocialResource(value: unknown, kind: SocialResourceKind): number {
  return Math.max(0, Math.min(getSocialResourceCap(kind), finiteOrZero(value)))
}

function sanitiseBank(raw: unknown, kind: SocialResourceKind): Record<string, number> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const result: Record<string, number> = {}
  for (const [playerId, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!playerId) continue
    result[playerId] = clampSocialResource(value, kind)
  }
  return result
}

function cloneInitialState(): SocialState {
  return {
    ...SOCIAL_INITIAL_STATE,
    participation: normalizeSocialParticipation(),
    energyBank: {},
    influenceBank: {},
    infoBank: {},
    relationships: {},
    sessionLogs: [],
    incomingInteractions: [],
    incomingInteractionLogs: [],
    scheduledIncomingInteractions: [],
    incomingInteractionDelivery: {
      ...SOCIAL_INITIAL_STATE.incomingInteractionDelivery,
    },
    socialMemory: {},
    commitments: [],
    dramaNetwork: normalizeDramaSocialNetwork(),
    influenceWeights: {},
    weekStartRelSnapshot: {},
    realitySimulation: normalizeRealitySimulationState(undefined),
    reality: normalizeRealityDomainState(undefined),
    intelligenceDeliveries: [],
  }
}

/**
 * Upgrade older social saves without discarding fields introduced after they
 * were created. Invalid resource values are repaired instead of poisoning the
 * simulation with negative balances or NaN.
 */
export function migrateSocialState(raw: SocialState): SocialState {
  const input = (raw ?? {}) as SocialStateWithHistory
  const base = cloneInitialState()
  const historyLimit = getSocialRuntimeConfig().history.maxActionHistory
  const incomingInteractionLogLimit = socialConfig.incomingInteractionDebugConfig.maxLogEntries
  const legacyHistory = Array.isArray(input.actionHistory)
    ? input.actionHistory
    : Array.isArray(input.sessionLogs)
      ? input.sessionLogs
      : []

  const migrated: SocialStateWithHistory = {
    ...base,
    ...input,
    participation: normalizeSocialParticipation(input.participation),
    socialStateVersion: SOCIAL_STATE_VERSION,
    realitySimulation: normalizeRealitySimulationState(input.realitySimulation),
    energyBank: sanitiseBank(input.energyBank, 'energy'),
    influenceBank: sanitiseBank(input.influenceBank, 'influence'),
    infoBank: sanitiseBank(input.infoBank, 'info'),
    relationships: normalizeRelationshipsForTags(input.relationships ?? {}),
    sessionLogs:
      historyLimit > 0 && Array.isArray(input.sessionLogs)
        ? input.sessionLogs.slice(-historyLimit)
        : [],
    actionHistory:
      historyLimit > 0 ? (legacyHistory as SocialActionLogEntry[]).slice(-historyLimit) : [],
    inquiryHistory: Array.isArray(input.inquiryHistory) ? input.inquiryHistory.slice(-300) : [],
    intelligenceDeliveries: Array.isArray(input.intelligenceDeliveries)
      ? input.intelligenceDeliveries.slice(-120)
      : [],
    incomingInteractions: Array.isArray(input.incomingInteractions)
      ? input.incomingInteractions.map((interaction) => {
          const normalized = normalizeIncomingInteractionContract(interaction)
          const linkedId = normalized.payload?.realityInteractionId
          if (
            !normalized.resolutionOrigin &&
            normalized.resolved &&
            typeof linkedId === 'string' &&
            input.reality?.interactions?.[linkedId]?.status === 'INVALIDATED'
          )
            return { ...normalized, resolutionOrigin: 'invalidation' as const }
          return normalized
        })
      : [],
    incomingInteractionLogs:
      incomingInteractionLogLimit > 0 && Array.isArray(input.incomingInteractionLogs)
        ? input.incomingInteractionLogs.slice(-incomingInteractionLogLimit)
        : [],
    scheduledIncomingInteractions: Array.isArray(input.scheduledIncomingInteractions)
      ? input.scheduledIncomingInteractions.map((scheduled) => ({
          ...scheduled,
          scheduledForDay: scheduled.scheduledForDay ?? scheduled.scheduledForWeek,
          interaction: normalizeIncomingInteractionContract(scheduled.interaction),
        }))
      : [],
    incomingInteractionDelivery: {
      ...base.incomingInteractionDelivery,
      ...(input.incomingInteractionDelivery ?? {}),
      deliveredThisPhase: Math.max(
        0,
        Math.round(finiteOrZero(input.incomingInteractionDelivery?.deliveredThisPhase))
      ),
    },
    socialMemory:
      input.socialMemory && typeof input.socialMemory === 'object' ? input.socialMemory : {},
    commitments: Array.isArray(input.commitments) ? input.commitments : [],
    dramaNetwork: normalizeDramaSocialNetwork(input.dramaNetwork),
    influenceWeights:
      input.influenceWeights && typeof input.influenceWeights === 'object'
        ? input.influenceWeights
        : {},
    // Panel visibility is transient UI state. Never resurrect an open overlay
    // from a saved season; the player can open either module again themselves.
    panelOpen: false,
    incomingInboxOpen: false,
    weekStartRelSnapshot:
      input.weekStartRelSnapshot && typeof input.weekStartRelSnapshot === 'object'
        ? input.weekStartRelSnapshot
        : {},
  }

  migrated.reality = normalizeRealityDomainState(input.reality, migrated.relationships)
  migrateDramaAlliances(migrated.reality, migrated.dramaNetwork.alliances)

  const reward = input.rewardedSocialEnergy
  if (
    typeof reward?.gameId === 'string' &&
    typeof reward.playerId === 'string' &&
    Number.isInteger(reward.day) &&
    typeof reward.remaining === 'number' &&
    Number.isFinite(reward.remaining) &&
    reward.remaining > 0 &&
    (migrated.energyBank[reward.playerId] ?? 0) > 0
  ) {
    migrated.rewardedSocialEnergy = {
      ...reward,
      remaining: Math.min(reward.remaining, migrated.energyBank[reward.playerId]),
    }
  } else {
    delete migrated.rewardedSocialEnergy
  }

  return migrated
}

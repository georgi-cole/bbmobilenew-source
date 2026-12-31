import { getAll } from '../data/houseguests'
import { dampenBellaRelationship, getTwinRelationshipEchoes } from './relationshipUpdateEffects'
import {
  ALLIANCE_TAG,
  enforceRelationshipTagAffinity,
  tagsAfterAllianceDecay,
} from './socialAlliance'
import { projectRealityEdgeIntoLegacy } from './reality/legacyRelationshipProjection'
import {
  applyLegacyRelationshipUpdateToReality,
  applyRealityRelationshipChange,
} from './reality/relationships'
import { ensureRealityActors } from './reality/state'
import { usesLiveSocialProgression } from './liveSocialProgression'
import type { RealityDomainState } from './reality/types'
import type { RelationshipsMap, SocialMemoryEntry, SocialMemoryMap } from './types'

export type WeekSeedRelationshipUpdate = {
  source: string
  target: string
  delta: number
  tags?: string[]
  /** Origin of the action that produced this relationship change. */
  actionSource?: 'manual' | 'system'
  /** Whether this projection represents a direct, meaningful interaction. */
  realityMeaningful?: boolean
  /** Compatibility-only writes must not feed the same consequence back into Reality. */
  skipRealityProjection?: boolean
}

export type WeekSeedAmbientRelationshipUpdate = {
  sourceId: string
  targetId: string
  socialDelta: number
  day: number
  phase?: string
  familiarityGain?: number
}

export type WeekSeedMoodUpdate = {
  actorId: string
  valenceDelta: number
  arousalDelta: number
  stressDelta: number
  socialEnergyDelta: number
}

export type WeekSeedOperation =
  | { kind: 'relationship'; payload: WeekSeedRelationshipUpdate }
  | { kind: 'ambientRelationship'; payload: WeekSeedAmbientRelationshipUpdate }

export type WeekSeedBatch = {
  operations: WeekSeedOperation[]
  moods: WeekSeedMoodUpdate[]
}

export interface WeekSeedState {
  game: {
    players: readonly { id: string; status: string; isUser?: boolean }[]
    seed: number
    week: number
    dramaSocialMode?: boolean
    liveSeason?: { enabled: true; classicHybrid?: true; houseStoryVersion?: 1 | 2 }
  }
  social: {
    relationships: Record<string, Record<string, { affinity: number; tags: string[] }>>
    socialMemory?: SocialMemoryMap
  }
  settings?: {
    gameUX?: { dramaMode?: boolean }
  }
  vip?: {
    isActive?: boolean
    entitlements?: { dramaMode?: boolean }
  }
}

function makeLcg(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0
    return state / 0x1_0000_0000
  }
}

const HOUSEGUEST_PROFILE_BY_ID = Object.fromEntries(
  getAll().map((houseguest) => [houseguest.id, houseguest])
)

function seedStaticRelationshipChemistry(
  operations: WeekSeedOperation[],
  activePlayerIds: string[]
): void {
  const activeIds = new Set(activePlayerIds)
  for (const actorId of activePlayerIds) {
    const profile = HOUSEGUEST_PROFILE_BY_ID[actorId]
    if (!profile) continue
    profile.allies.forEach((targetId) => {
      if (!activeIds.has(targetId)) return
      operations.push({
        kind: 'relationship',
        payload: {
          source: actorId,
          target: targetId,
          delta: 8,
          actionSource: 'system',
          realityMeaningful: false,
        },
      })
    })
    profile.enemies.forEach((targetId) => {
      if (!activeIds.has(targetId)) return
      operations.push({
        kind: 'relationship',
        payload: {
          source: actorId,
          target: targetId,
          delta: -8,
          actionSource: 'system',
          realityMeaningful: false,
        },
      })
    })
  }
}

function seedStaticRelationshipTags(
  operations: WeekSeedOperation[],
  activePlayerIds: string[]
): void {
  const activeIds = new Set(activePlayerIds)
  for (const actorId of activePlayerIds) {
    const profile = HOUSEGUEST_PROFILE_BY_ID[actorId]
    if (!profile) continue
    profile.allies.forEach((targetId) => {
      if (!activeIds.has(targetId)) return
      operations.push({
        kind: 'relationship',
        payload: {
          source: actorId,
          target: targetId,
          delta: 0,
          tags: ['alliance'],
          actionSource: 'system',
          realityMeaningful: false,
        },
      })
    })
    profile.enemies.forEach((targetId) => {
      if (!activeIds.has(targetId)) return
      operations.push({
        kind: 'relationship',
        payload: {
          source: actorId,
          target: targetId,
          delta: 0,
          tags: ['target'],
          actionSource: 'system',
          realityMeaningful: false,
        },
      })
    })
  }
}

export function getRelationshipContinuityDelta(entry?: SocialMemoryEntry): number {
  if (!entry) return 0
  const positive = entry.gratitude * 0.7 + Math.max(0, entry.trustMomentum) * 1.1
  const negative =
    entry.resentment * 0.8 + entry.neglect * 0.55 + Math.max(0, -entry.trustMomentum) * 1.1
  const signal = positive - negative
  if (Math.abs(signal) < 2.5) return 0
  return Math.max(-2, Math.min(2, Math.round(signal / 4)))
}

export function getAmbientRelationshipDelta(
  roll: number,
  options: { humanInvolved?: boolean; week?: number } = {}
): number {
  const safeRoll = Math.max(0, Math.min(0.999_999, Number.isFinite(roll) ? roll : 0.5))
  const earlyHumanWarmth = options.humanInvolved === true && (options.week ?? 1) <= 3
  if (earlyHumanWarmth) {
    if (safeRoll < 0.07) return -2
    if (safeRoll < 0.22) return -1
    if (safeRoll < 0.55) return 0
    if (safeRoll < 0.87) return 1
    return 2
  }
  if (safeRoll < 0.12) return -2
  if (safeRoll < 0.32) return -1
  if (safeRoll < 0.68) return 0
  if (safeRoll < 0.88) return 1
  return 2
}

/**
 * Seed or refresh relationships at week start.
 *
 * - Week 1 keeps the established roster chemistry behavior.
 * - Brand-new pairs receive deterministic chemistry between -12 and +25.
 * - Existing pairs receive at most ±3 from memory plus low-amplitude ambient
 *   house life. Human-involved edges get a small early warmth bias, not immunity.
 * - Contestant mood, stress, and social energy settle a little each day.
 */
export function buildWeekSeedBatch(state: WeekSeedState): WeekSeedBatch | null {
  const players = state.game?.players ?? []
  const week = state.game?.week ?? 1
  const gameSeed = state.game?.seed ?? 0
  const relationships = state.social?.relationships ?? {}
  const socialMemory = state.social?.socialMemory ?? {}
  const progressive = usesLiveSocialProgression(state.game)

  const active = players.filter((player) => player.status !== 'evicted' && player.status !== 'jury')
  if (active.length < 2) return null

  const batch: WeekSeedBatch = { operations: [], moods: [] }

  if (week === 1) {
    const activeIds = active.map((player) => player.id)
    if (
      progressive ||
      state.settings?.gameUX?.dramaMode === true ||
      state.game.dramaSocialMode === true
    ) {
      seedStaticRelationshipChemistry(batch.operations, activeIds)
    } else {
      seedStaticRelationshipTags(batch.operations, activeIds)
    }
  }

  const rng = makeLcg(gameSeed ^ (week * 2654435761))

  for (let actorIndex = 0; actorIndex < active.length; actorIndex += 1) {
    for (let targetIndex = 0; targetIndex < active.length; targetIndex += 1) {
      if (actorIndex === targetIndex) continue
      const actor = active[actorIndex]
      const target = active[targetIndex]
      const existing = relationships[actor.id]?.[target.id]
      const continuity = getRelationshipContinuityDelta(socialMemory[actor.id]?.[target.id])
      const delta = existing
        ? Math.max(
            -3,
            Math.min(
              3,
              continuity +
                getAmbientRelationshipDelta(rng(), {
                  humanInvolved: actor.isUser === true || target.isUser === true,
                  week,
                })
            )
          )
        : Math.round(-12 + rng() * 37)

      if (delta !== 0) {
        batch.operations.push({
          kind: 'relationship',
          payload: {
            source: actor.id,
            target: target.id,
            delta,
            actionSource: 'system',
            // Day-start background chemistry is not a direct conversation.
            realityMeaningful: false,
          },
        })
      }
      // Everyone active in the Hub shares the day's public routines. The
      // reducer grants one familiarity point per directed pair and day, even
      // when the ambient relationship roll itself is neutral.
      batch.operations.push({
        kind: 'ambientRelationship',
        payload: {
          sourceId: actor.id,
          targetId: target.id,
          socialDelta: existing ? (progressive ? continuity : delta) : 0,
          day: week,
          ...(progressive && { familiarityGain: week <= 2 ? 1 : 2 }),
        },
      })
    }
  }

  for (const player of active) {
    batch.moods.push({
      actorId: player.id,
      valenceDelta: Math.round((rng() - 0.48) * 10),
      arousalDelta: Math.round((rng() - 0.5) * 8),
      stressDelta: Math.round((rng() - 0.52) * 6),
      socialEnergyDelta: Math.round((rng() - 0.5) * 8),
    })
  }

  return batch
}

/** Expand the same Bella/twin writes used by the browser's individual actions. */
export function prepareWeekSeedBatch(
  state: WeekSeedState,
  options: { dramaMode: boolean; familyGroups: Readonly<Record<string, string>> }
): WeekSeedBatch | null {
  const batch = buildWeekSeedBatch(state)
  if (!batch) return null
  if (options.dramaMode) {
    const expandedOperations: WeekSeedOperation[] = []
    for (const operation of batch.operations) {
      if (operation.kind !== 'relationship') {
        expandedOperations.push(operation)
        continue
      }
      const payload = dampenBellaRelationship(operation.payload)
      expandedOperations.push({ kind: 'relationship', payload })
      for (const echo of getTwinRelationshipEchoes(
        payload,
        state.game.players,
        state.game.week,
        options.familyGroups
      )) {
        expandedOperations.push({
          kind: 'relationship',
          payload: dampenBellaRelationship(echo),
        })
      }
    }
    batch.operations = expandedOperations
  } else {
    for (const operation of batch.operations) {
      if (operation.kind !== 'relationship') continue
      operation.payload = dampenBellaRelationship(operation.payload)
    }
  }
  return batch
}

export interface WeekSeedSocialState {
  reality: RealityDomainState
  relationships: RelationshipsMap
}

/** Mutates a draft or isolated clone with the existing legacy/Reality write order. */
export function applyWeekSeedLegacyRelationshipUpdate(
  state: WeekSeedSocialState,
  payload: WeekSeedRelationshipUpdate
): void {
  const { source, target, delta, tags, skipRealityProjection, realityMeaningful } = payload
  const safeDelta = Number.isFinite(delta) ? delta : 0
  const preserveIncomingAlliance = tags?.includes(ALLIANCE_TAG) ?? false
  if (!state.relationships[source]) {
    state.relationships[source] = {}
  }
  const rel = state.relationships[source][target]
  if (rel) {
    rel.affinity = Math.max(-100, Math.min(100, rel.affinity + safeDelta))
    if (tags) {
      rel.tags = Array.from(new Set([...rel.tags, ...tags]))
    }
    rel.tags = tagsAfterAllianceDecay(rel.tags, rel.affinity, preserveIncomingAlliance)
    if (safeDelta === 0 && tags && tags.length > 0) {
      rel.affinity = enforceRelationshipTagAffinity(rel.affinity, rel.tags)
    }
  } else {
    if (safeDelta === 0 && (!tags || tags.length === 0)) {
      return
    }
    const relationshipTags = tags ?? []
    state.relationships[source][target] = {
      affinity:
        safeDelta === 0
          ? enforceRelationshipTagAffinity(safeDelta, relationshipTags)
          : Math.max(-100, Math.min(100, safeDelta)),
      tags: relationshipTags,
    }
  }
  if (!skipRealityProjection) {
    applyLegacyRelationshipUpdateToReality(
      state.reality,
      source,
      target,
      safeDelta,
      tags,
      0,
      'legacy',
      realityMeaningful
    )
  }
}

export function applyWeekSeedAmbientMood(
  state: WeekSeedSocialState,
  payload: WeekSeedMoodUpdate
): void {
  const { actorId, valenceDelta, arousalDelta, stressDelta, socialEnergyDelta } = payload
  ensureRealityActors(state.reality, [actorId])
  const contestant = state.reality.contestants[actorId]
  const clamp = (value: number, minimum: number, maximum: number) =>
    Math.max(minimum, Math.min(maximum, Number.isFinite(value) ? value : 0))
  contestant.mood.valence = clamp(contestant.mood.valence + valenceDelta, -100, 100)
  contestant.mood.arousal = clamp(contestant.mood.arousal + arousalDelta, -100, 100)
  contestant.stress = clamp(contestant.stress + stressDelta, 0, 100)
  contestant.socialEnergy = clamp(contestant.socialEnergy + socialEnergyDelta, -100, 100)
  if (valenceDelta > 0) {
    contestant.emotions.joy = clamp(contestant.emotions.joy + valenceDelta * 0.6, 0, 100)
  } else if (valenceDelta < 0) {
    contestant.emotions.anger = clamp(
      contestant.emotions.anger + Math.abs(valenceDelta) * 0.35,
      0,
      100
    )
  }
}

export function applyWeekSeedAmbientRelationship(
  state: WeekSeedSocialState,
  payload: WeekSeedAmbientRelationshipUpdate
): void {
  const { sourceId, targetId, socialDelta, day, phase = 'week_start' } = payload
  if (sourceId === targetId) return
  ensureRealityActors(state.reality, [sourceId, targetId])
  const magnitude = Math.min(3, Math.abs(socialDelta))
  const cooling = socialDelta > 0
  const edge = state.reality.relationships[sourceId]?.[targetId]
  const familiarityDelta =
    (edge?.lastAmbientFamiliarityDay ?? -1) >= day ? 0 : (payload.familiarityGain ?? 1)
  const hasUnresolvedGrievance =
    (state.reality.relationships[sourceId]?.[targetId]?.unresolvedGrievanceIds.length ?? 0) > 0
  applyRealityRelationshipChange(state.reality, {
    sourceId,
    targetId,
    day,
    phase,
    eventId: `ambient:${day}:${phase}:${sourceId}:${targetId}`,
    meaningful: false,
    deltas: {
      ...(socialDelta === 0
        ? {}
        : cooling
          ? {
              warmth: magnitude,
              trust: magnitude * 0.6,
              resentment: hasUnresolvedGrievance ? 0 : -magnitude * 3,
              suspicion: hasUnresolvedGrievance ? 0 : -magnitude * 2.5,
              fear: hasUnresolvedGrievance ? 0 : -magnitude * 1.5,
              perceivedThreat: -magnitude,
            }
          : {
              warmth: -magnitude,
              trust: -magnitude * 0.7,
              resentment: magnitude * 6,
              suspicion: magnitude * 4,
              fear: magnitude * 2,
              perceivedThreat: magnitude * 2,
            }),
      familiarity: familiarityDelta,
    },
  })
  const updatedEdge = state.reality.relationships[sourceId][targetId]
  updatedEdge.lastAmbientFamiliarityDay = Math.max(
    updatedEdge.lastAmbientFamiliarityDay ?? day,
    day
  )
  projectRealityEdgeIntoLegacy(state.reality, state.relationships, sourceId, targetId)
}

/** Apply one prepared batch without Redux, timers, storage or extra RNG draws. */
export function applyWeekSeedBatchToSocialState(
  state: WeekSeedSocialState,
  batch: WeekSeedBatch
): void {
  for (const operation of batch.operations) {
    if (operation.kind === 'relationship') {
      applyWeekSeedLegacyRelationshipUpdate(state, operation.payload)
    } else {
      applyWeekSeedAmbientRelationship(state, operation.payload)
    }
  }
  for (const mood of batch.moods) applyWeekSeedAmbientMood(state, mood)
}

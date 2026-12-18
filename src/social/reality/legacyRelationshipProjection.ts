/** Shared compatibility projection; mutates only the supplied relationship map. */
import type { RelationshipsMap } from '../types'
import { isCurrentAlliance } from './allianceIdentity'
import {
  getRealityBetrayalStatus,
  getRealityFormerCommitmentTag,
  hasRealityRomanticBond,
} from './relationshipFacts'
import { projectRealityAffinity } from './relationships'
import type { RealityDomainState } from './types'

const REALITY_PROJECTED_TAGS = new Set([
  'alliance',
  'broken_alliance',
  'former_group',
  'ended_pact',
  'romance',
  'bromance',
  'rivalry',
  'betrayal',
  'betrayed_them',
  'repaired_betrayal',
  'safety_promise',
  'protection',
  'target',
  'suspicious',
  'unreliable',
])
const EXITED_ALLIANCE_EVENT_TYPES = new Set([
  'ALLIANCE_MEMBER_LEFT',
  'ALLIANCE_MEMBER_DEFECTED',
  'ALLIANCE_MEMBER_EXPELLED',
  'ALLIANCE_MEMBER_EVICTED',
])

type RelationshipPairSet = Map<string, Set<string>>
type RealityProjectionIndex = {
  formalAlliances: Map<string, Map<string, { current: boolean; ended: boolean }>>
  exitedSharedAlliances: RelationshipPairSet
  betrayals: RelationshipPairSet
  betrayedOthers: RelationshipPairSet
  strainedRelationships: RelationshipPairSet
  safetyPromises: RelationshipPairSet
  allianceTargets: RelationshipPairSet
  nemeses: RelationshipPairSet
}

type ProjectedRelationshipPair = { sourceId: string; targetId: string }

function addRelationshipPair(pairs: RelationshipPairSet, sourceId: string, targetId: string): void {
  let targets = pairs.get(sourceId)
  if (!targets) {
    targets = new Set<string>()
    pairs.set(sourceId, targets)
  }
  targets.add(targetId)
}

function hasRelationshipPair(
  pairs: RelationshipPairSet,
  sourceId: string,
  targetId: string
): boolean {
  return pairs.get(sourceId)?.has(targetId) ?? false
}

function forEachProjectedPairInGroup(
  actorIds: readonly string[],
  projectedPairs: RelationshipPairSet,
  visit: (sourceId: string, targetId: string) => void
): void {
  if (actorIds.length < 2) return
  const participants = new Set(actorIds)
  for (const sourceId of participants) {
    const targets = projectedPairs.get(sourceId)
    if (!targets) continue
    for (const targetId of targets) {
      if (sourceId !== targetId && participants.has(targetId)) visit(sourceId, targetId)
    }
  }
}

function createRealityProjectionIndex(
  reality: RealityDomainState,
  allianceRecords: RealityDomainState['alliances'][string][],
  projectedPairs: RelationshipPairSet
): RealityProjectionIndex {
  const index: RealityProjectionIndex = {
    formalAlliances: new Map(),
    exitedSharedAlliances: new Map(),
    betrayals: new Map(),
    betrayedOthers: new Map(),
    strainedRelationships: new Map(),
    safetyPromises: new Map(),
    allianceTargets: new Map(),
    nemeses: new Map(),
  }

  for (const alliance of allianceRecords) {
    const current = isCurrentAlliance(alliance)
    const ended = alliance.status === 'FRACTURED' || alliance.status === 'DISSOLVED'
    for (const sourceId of alliance.memberIds) {
      for (const targetId of alliance.memberIds) {
        if (sourceId === targetId || !hasRelationshipPair(projectedPairs, sourceId, targetId))
          continue
        let targets = index.formalAlliances.get(sourceId)
        if (!targets) {
          targets = new Map()
          index.formalAlliances.set(sourceId, targets)
        }
        const pair = targets.get(targetId) ?? { current: false, ended: false }
        pair.current ||= current
        pair.ended ||= ended
        targets.set(targetId, pair)
      }
    }
  }

  for (const alliance of allianceRecords) {
    if (alliance.status !== 'ACTIVE' && alliance.status !== 'PROBATIONARY') continue
    for (const sourceId of alliance.memberIds) {
      for (const targetId of alliance.currentTargetIds) {
        if (hasRelationshipPair(projectedPairs, sourceId, targetId))
          addRelationshipPair(index.allianceTargets, sourceId, targetId)
      }
    }
  }

  for (const event of reality.events) {
    if (EXITED_ALLIANCE_EVENT_TYPES.has(event.type)) {
      forEachProjectedPairInGroup(event.participantIds, projectedPairs, (sourceId, targetId) => {
        if (event.targetIds.includes(sourceId) || event.targetIds.includes(targetId))
          addRelationshipPair(index.exitedSharedAlliances, sourceId, targetId)
      })
    }
    if (
      event.type === 'ALLIANCE_BETRAYAL' ||
      event.actionId === 'betray' ||
      event.tags.some((tag) => tag.toLowerCase() === 'betrayal')
    ) {
      if (event.actorId) {
        for (const targetId of event.targetIds) {
          if (hasRelationshipPair(projectedPairs, event.actorId, targetId))
            addRelationshipPair(index.betrayedOthers, event.actorId, targetId)
          if (hasRelationshipPair(projectedPairs, targetId, event.actorId))
            addRelationshipPair(index.betrayals, targetId, event.actorId)
        }
      }
    }
  }

  for (const grievance of Object.values(reality.grievances)) {
    if (grievance.id.startsWith('grievance:alliance:')) {
      addRelationshipPair(index.betrayals, grievance.holderId, grievance.againstId)
      addRelationshipPair(index.betrayedOthers, grievance.againstId, grievance.holderId)
    }
    if (
      grievance.status !== 'RESOLVED' &&
      grievance.severity >= 65 &&
      hasRelationshipPair(projectedPairs, grievance.holderId, grievance.againstId)
    ) {
      addRelationshipPair(index.strainedRelationships, grievance.holderId, grievance.againstId)
    }
  }
  for (const promise of Object.values(reality.promises)) {
    if (
      promise.status !== 'ACTIVE' ||
      (!promise.kind.toLowerCase().includes('protect') &&
        !promise.kind.toLowerCase().includes('safety'))
    ) {
      continue
    }
    for (const targetId of promise.beneficiaryIds) {
      if (hasRelationshipPair(projectedPairs, promise.promisorId, targetId))
        addRelationshipPair(index.safetyPromises, promise.promisorId, targetId)
    }
  }
  for (const nemesis of Object.values(reality.relationshipAutonomy.nemeses)) {
    if (
      nemesis.status === 'ACTIVE' &&
      hasRelationshipPair(projectedPairs, nemesis.ownerId, nemesis.targetId)
    ) {
      addRelationshipPair(index.nemeses, nemesis.ownerId, nemesis.targetId)
    }
  }

  return index
}

function projectRealityTags(
  reality: RealityDomainState,
  sourceId: string,
  targetId: string,
  existingTags: readonly string[],
  projectionIndex?: RealityProjectionIndex
): string[] {
  const tags = existingTags.filter((tag) => !REALITY_PROJECTED_TAGS.has(tag))
  const edge = reality.relationships[sourceId]?.[targetId]
  const formalPair = projectionIndex?.formalAlliances.get(sourceId)?.get(targetId)
  const formalPairAlliances = projectionIndex
    ? undefined
    : Object.values(reality.alliances).filter(
        (alliance) => alliance.memberIds.includes(sourceId) && alliance.memberIds.includes(targetId)
      )
  const hasLiveFormalAlliance = projectionIndex
    ? (formalPair?.current ?? false)
    : (formalPairAlliances?.some((alliance) => isCurrentAlliance(alliance)) ?? false)
  const exitedSharedAlliance = projectionIndex
    ? hasRelationshipPair(projectionIndex.exitedSharedAlliances, sourceId, targetId)
    : reality.events.some(
        (event) =>
          [
            'ALLIANCE_MEMBER_LEFT',
            'ALLIANCE_MEMBER_DEFECTED',
            'ALLIANCE_MEMBER_EXPELLED',
            'ALLIANCE_MEMBER_EVICTED',
          ].includes(event.type) &&
          event.participantIds.includes(sourceId) &&
          event.participantIds.includes(targetId) &&
          (event.targetIds.includes(sourceId) || event.targetIds.includes(targetId))
      )
  // Normal Mode pacts use the legacy tag. Preserve it only when the Reality
  // domain has no formal history or departure event for this pair.
  if (hasLiveFormalAlliance) {
    tags.push('alliance')
  }
  if (
    !hasLiveFormalAlliance &&
    (exitedSharedAlliance ||
      (projectionIndex
        ? (formalPair?.ended ?? false)
        : (formalPairAlliances?.some(
            (alliance) => alliance.status === 'FRACTURED' || alliance.status === 'DISSOLVED'
          ) ?? false)))
  )
    tags.push(getRealityFormerCommitmentTag(reality, sourceId, targetId) ?? 'ended_pact')
  if (hasRealityRomanticBond(reality, sourceId, targetId)) {
    tags.push('romance')
  }
  if (edge?.perceivedLabel === 'RIVAL' || edge?.perceivedLabel === 'ENEMY') tags.push('rivalry')
  if ((edge?.suspicion ?? 0) >= 55) tags.push('suspicious')
  if ((edge?.reliability ?? 0) <= -35) tags.push('unreliable')
  // The index caches who harmed whom, not whether that harm is still unresolved.
  // Repair can change during a batch even when the event history stays fixed.
  const received =
    !projectionIndex || hasRelationshipPair(projectionIndex.betrayals, sourceId, targetId)
      ? getRealityBetrayalStatus(reality, sourceId, targetId)
      : 'NONE'
  const caused =
    !projectionIndex || hasRelationshipPair(projectionIndex.betrayedOthers, sourceId, targetId)
      ? getRealityBetrayalStatus(reality, targetId, sourceId)
      : 'NONE'
  if (received === 'UNRESOLVED') tags.push('betrayal')
  if (caused === 'UNRESOLVED') tags.push('betrayed_them')
  if (received === 'REPAIRED' || caused === 'REPAIRED') tags.push('repaired_betrayal')
  if (
    projectionIndex
      ? hasRelationshipPair(projectionIndex.strainedRelationships, sourceId, targetId)
      : Object.values(reality.grievances).some(
          (grievance) =>
            grievance.holderId === sourceId &&
            grievance.againstId === targetId &&
            grievance.status !== 'RESOLVED' &&
            grievance.severity >= 65
        )
  ) {
    tags.push('strained')
  }
  if (
    projectionIndex
      ? hasRelationshipPair(projectionIndex.safetyPromises, sourceId, targetId)
      : Object.values(reality.promises).some(
          (promise) =>
            promise.status === 'ACTIVE' &&
            promise.promisorId === sourceId &&
            promise.beneficiaryIds.includes(targetId) &&
            (promise.kind.toLowerCase().includes('protect') ||
              promise.kind.toLowerCase().includes('safety'))
        )
  ) {
    tags.push('safety_promise', 'protection')
  }
  if (
    projectionIndex
      ? hasRelationshipPair(projectionIndex.allianceTargets, sourceId, targetId)
      : Object.values(reality.alliances).some(
          (alliance) =>
            (alliance.status === 'ACTIVE' || alliance.status === 'PROBATIONARY') &&
            alliance.memberIds.includes(sourceId) &&
            alliance.currentTargetIds.includes(targetId)
        )
  ) {
    tags.push('target')
  }
  if (
    projectionIndex
      ? hasRelationshipPair(projectionIndex.nemeses, sourceId, targetId)
      : Object.values(reality.relationshipAutonomy.nemeses).some(
          (nemesis) =>
            nemesis.status === 'ACTIVE' &&
            nemesis.ownerId === sourceId &&
            nemesis.targetId === targetId
        )
  ) {
    tags.push('target', 'rivalry')
  }
  return [...new Set(tags)].filter(
    (tag) => hasLiveFormalAlliance || !['primary_alliance', 'ride_or_die'].includes(tag)
  )
}

export function projectRealityEdgeIntoLegacy(
  reality: RealityDomainState,
  relationships: RelationshipsMap,
  sourceId: string,
  targetId: string,
  projectionIndex?: RealityProjectionIndex,
  includeReciprocal = true
): void {
  const edge = reality.relationships[sourceId]?.[targetId]
  if (sourceId === targetId) return
  // Pair facts such as reconciliation and mutual romance can change when only
  // one directed edge was touched. Keep the reverse compatibility read current.
  if (!projectionIndex && includeReciprocal)
    projectRealityEdgeIntoLegacy(reality, relationships, targetId, sourceId, undefined, false)
  relationships[sourceId] ??= {}
  const existing = relationships[sourceId][targetId]
  const affinity = edge ? projectRealityAffinity(edge) : (existing?.affinity ?? 0)
  const projectedTags = projectRealityTags(
    reality,
    sourceId,
    targetId,
    existing?.tags ?? [],
    projectionIndex
  )
  const tagsUnchanged =
    existing !== undefined &&
    existing.tags.length === projectedTags.length &&
    existing.tags.every((tag, index) => tag === projectedTags[index])
  const romance = Object.values(reality.romances).find(
    (entry) =>
      ['ACTIVE', 'STRAINED'].includes(entry.status) &&
      entry.participantIds.includes(sourceId) &&
      entry.participantIds.includes(targetId)
  )
  const decisionRead = edge
    ? {
        trust: edge.trust,
        loyalty: edge.loyalty,
        resentment: edge.resentment,
        suspicion: edge.suspicion,
        fear: edge.fear,
        ...(romance
          ? {
              romanticSincerity: romance.genuineIntent[sourceId] ?? 0,
              romanticStrategy: romance.strategicIntent[sourceId] ?? 0,
            }
          : {}),
      }
    : undefined
  const readUnchanged = decisionRead
    ? existing?.reality !== undefined &&
      Object.keys(existing.reality).length === Object.keys(decisionRead).length &&
      Object.entries(decisionRead).every(
        ([key, value]) => existing.reality?.[key as keyof typeof decisionRead] === value
      )
    : existing?.reality === undefined
  if (existing && Object.is(existing.affinity, affinity) && tagsUnchanged && readUnchanged) return
  relationships[sourceId][targetId] = {
    affinity,
    tags: existing && tagsUnchanged ? existing.tags : projectedTags,
    ...(decisionRead ? { reality: readUnchanged ? existing?.reality : decisionRead } : {}),
  }
}

export function projectRealityRelationshipsIntoLegacy(
  reality: RealityDomainState,
  relationships: RelationshipsMap
): void {
  const allianceRecords = Object.values(reality.alliances)
  const currentAlliances = allianceRecords.filter(isCurrentAlliance)
  const projectedPairs: RelationshipPairSet = new Map()
  const pairs: ProjectedRelationshipPair[] = []
  const addProjectedPair = (sourceId: string, targetId: string) => {
    if (sourceId === targetId) return
    let targets = projectedPairs.get(sourceId)
    if (!targets) {
      targets = new Set<string>()
      projectedPairs.set(sourceId, targets)
    }
    if (targets.has(targetId)) return
    targets.add(targetId)
    pairs.push({ sourceId, targetId })
  }

  // Membership projects independently of affinity and pre-existing relationship edges.
  for (const alliance of currentAlliances) {
    for (const sourceId of alliance.memberIds)
      for (const targetId of alliance.memberIds) addProjectedPair(sourceId, targetId)
  }
  for (const [sourceId, targets] of Object.entries(reality.relationships)) {
    relationships[sourceId] ??= {}
    delete relationships[sourceId][sourceId]
    for (const targetId of Object.keys(targets)) addProjectedPair(sourceId, targetId)
  }

  const projectionIndex = createRealityProjectionIndex(reality, allianceRecords, projectedPairs)
  for (const { sourceId, targetId } of pairs) {
    projectRealityEdgeIntoLegacy(reality, relationships, sourceId, targetId, projectionIndex)
  }
}

/** Share the scans across a commit, and read its plain domain rather than an Immer proxy. */
export function projectRealityPairsIntoLegacy(
  reality: RealityDomainState,
  relationships: RelationshipsMap,
  pairs: readonly ProjectedRelationshipPair[]
): void {
  if (!pairs.length) return
  const projectedPairs: RelationshipPairSet = new Map()
  for (const { sourceId, targetId } of pairs) {
    addRelationshipPair(projectedPairs, sourceId, targetId)
    addRelationshipPair(projectedPairs, targetId, sourceId)
  }
  const index = createRealityProjectionIndex(
    reality,
    Object.values(reality.alliances),
    projectedPairs
  )
  for (const [sourceId, targets] of projectedPairs) {
    for (const targetId of targets) {
      projectRealityEdgeIntoLegacy(reality, relationships, sourceId, targetId, index)
    }
  }
}

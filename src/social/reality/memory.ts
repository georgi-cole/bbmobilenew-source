import type { RealityClock, RealityDomainState, RealityMemory } from './types'
import { current as readCurrent, isDraft } from 'immer'
import { compareSocialClock } from './clock'
import { isVisibilityEntitled } from './knowledge'

export const MAX_REALITY_MEMORIES_PER_ACTOR = 160
type RecallEntry = { memory: RealityMemory; score: number; index: number }
const recallOrder = new WeakMap<RealityMemory[], { day: number; entries: RecallEntry[] }>()

interface ReliabilityReflection {
  keptEventIds: string[]
  brokenEventIds: string[]
}

const observablePromises = new Set([
  'protect',
  'use_safety_on_player',
  'hold_safety',
  'keep_confidence',
])

/** Separate observed follow-through from a person's reputation. Private ballot
 * resolutions never become evidence of who kept their word. */
export function reflectOnObservedCommitments(
  reality: RealityDomainState,
  observerId: string,
  at: RealityClock
): ReadonlyMap<string, ReliabilityReflection> {
  const promises = Object.values(reality.promises)
  const events = new Map(reality.events.map((event) => [event.id, event]))
  const reflections = new Map<string, ReliabilityReflection>()
  for (const promise of promises) {
    if (
      !observablePromises.has(promise.kind) ||
      (promise.status !== 'KEPT' && promise.status !== 'BROKEN') ||
      !promise.resolvedAt ||
      at.day - promise.resolvedAt.day > 6 ||
      compareSocialClock(promise.resolvedAt, at) > 0 ||
      (!promise.beneficiaryIds.includes(observerId) && !promise.witnessIds.includes(observerId))
    )
      continue
    const event = events.get(promise.resolutionEventId ?? '')
    if (
      !event ||
      !isVisibilityEntitled(event.visibility, observerId, event.participantIds, event.witnessIds)
    )
      continue
    const reflection = reflections.get(promise.promisorId) ?? {
      keptEventIds: [],
      brokenEventIds: [],
    }
    const evidence = promise.status === 'KEPT' ? reflection.keptEventIds : reflection.brokenEventIds
    if (!evidence.includes(event.id)) evidence.push(event.id)
    reflections.set(promise.promisorId, reflection)
  }
  return reflections
}

export function memoryRecallScore(memory: RealityMemory, day: number): number {
  const age = Math.max(0, day - memory.day)
  const decay = Math.max(0.15, 1 - age * 0.035)
  return (
    memory.recallStrength *
    decay *
    (0.35 +
      memory.importance * 0.25 +
      memory.emotionalIntensity * 0.2 +
      memory.strategicRelevance * 0.2)
  )
}

export function remember(state: RealityDomainState, memory: RealityMemory): void {
  const stored = state.memoriesByOwner[memory.ownerId] ?? []
  // Read the current transaction's values without creating a proxy for every
  // historical memory. The complete retained list is assigned once below.
  const current = [...(isDraft(stored) ? readCurrent(stored) : stored)]
  const existingIndex = current.findIndex((entry) => entry.id === memory.id)
  if (existingIndex >= 0) current[existingIndex] = memory
  else current.push(memory)
  // Read proxy-backed dimensions once per record, rather than once per sort
  // comparison. Preserve the exact pair-dependent clock and arithmetic order.
  const ranked = current.map((entry) => ({
    memory: entry,
    day: entry.day,
    id: entry.id,
    strength: entry.recallStrength,
    weight:
      0.35 +
      entry.importance * 0.25 +
      entry.emotionalIntensity * 0.2 +
      entry.strategicRelevance * 0.2,
  }))
  const score = (entry: (typeof ranked)[number], day: number) =>
    entry.strength * Math.max(0.15, 1 - Math.max(0, day - entry.day) * 0.035) * entry.weight
  state.memoriesByOwner[memory.ownerId] = ranked
    .sort(
      (left, right) =>
        score(left, Math.max(left.day, right.day)) - score(right, Math.max(left.day, right.day)) ||
        left.id.localeCompare(right.id)
    )
    .slice(-MAX_REALITY_MEMORIES_PER_ACTOR)
    .map((entry) => entry.memory)
}

export function retrieveMemories(
  state: RealityDomainState,
  ownerId: string,
  input: {
    day: number
    participantIds?: readonly string[]
    tags?: readonly string[]
    limit?: number
    /** Restrict recall to records this listener or room can legitimately hear. */
    allowedEventIds?: ReadonlySet<string>
    activePromiseIds?: readonly string[]
    preferPersonal?: boolean
  }
): RealityMemory[] {
  const participants = new Set(input.participantIds ?? [])
  const tags = new Set(input.tags ?? [])
  const matches = (memory: RealityMemory) =>
    (!input.allowedEventIds || input.allowedEventIds.has(memory.eventId)) &&
    (participants.size === 0 ||
      memory.participantIds.some((id) => participants.has(id)) ||
      memory.tags.some((tag) => tags.has(tag)))
  const stored = state.memoriesByOwner[ownerId] ?? []
  const draft = isDraft(stored)
  const memories = draft ? readCurrent(stored) : stored
  const selectedMemories = (entries: RecallEntry[]) => {
    let relevant = entries.filter(({ memory }) => matches(memory))
    if (input.preferPersonal || input.activePromiseIds?.length) {
      const active = new Set(input.activePromiseIds)
      const seen = new Set<string>()
      relevant = relevant
        .map((entry) => {
          const { memory } = entry
          const relatedPromise = memory.relatedPromiseIds.some((id) => active.has(id))
          const personal =
            input.preferPersonal &&
            memory.sourceType === 'DIRECT' &&
            memory.participantIds.some((id) => participants.has(id))
          return {
            ...entry,
            score:
              entry.score +
              (relatedPromise ? 0.34 : 0) +
              (personal ? Math.min(0.26, Math.max(0, memory.emotionalIntensity) * 0.3) : 0),
          }
        })
        .sort((a, b) => b.score - a.score || a.memory.id.localeCompare(b.memory.id))
        .filter(({ memory }) => {
          if (seen.has(memory.eventId)) return false
          seen.add(memory.eventId)
          return true
        })
    }
    return relevant
      .slice(0, input.limit ?? 8)
      .map(({ memory, index }) => (draft ? stored[index] : memory))
  }
  const immutable = Object.isFrozen(memories)
  let ranked = immutable ? recallOrder.get(memories) : undefined
  if (!ranked || ranked.day !== input.day) {
    const scored = memories.map((memory, index) => ({
      memory,
      index,
      score: memoryRecallScore(memory, input.day),
    }))
    // Legacy malformed scores can make the old comparator non-transitive.
    // Preserve its exact filtered-input behavior for those saves.
    if (scored.some(({ score }) => !Number.isFinite(score)))
      return selectedMemories(
        scored
          .filter(({ memory }) => matches(memory))
          .sort((a, b) => b.score - a.score || a.memory.id.localeCompare(b.memory.id))
      )
    ranked = {
      day: input.day,
      entries: scored.sort((a, b) => b.score - a.score || a.memory.id.localeCompare(b.memory.id)),
    }
    if (immutable && memories.every(Object.isFrozen)) recallOrder.set(memories, ranked)
  }
  return selectedMemories(ranked.entries)
}

export function decayMemories(state: RealityDomainState, day: number): void {
  for (const [ownerId, memories] of Object.entries(state.memoriesByOwner)) {
    state.memoriesByOwner[ownerId] = memories
      .map((memory) => ({
        ...memory,
        recallStrength: Math.max(
          memory.importance >= 0.8 ? 0.35 : 0.05,
          memory.recallStrength * (memory.day < day ? 0.965 : 1)
        ),
      }))
      .filter(
        (memory) =>
          memory.importance >= 0.75 ||
          memory.tags.includes('anchor') ||
          memory.recallStrength >= 0.08
      )
      .slice(-MAX_REALITY_MEMORIES_PER_ACTOR)
  }
}

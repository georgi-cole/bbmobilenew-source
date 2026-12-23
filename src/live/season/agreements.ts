import { isRealityPromiseOutcomeKnownTo } from '../../social/reality/promiseKnowledge'
import type { RealityPromise } from '../../social/reality/types'
import type { SocialCommitment } from '../../social/types'
import type { LiveSeasonContext } from './protocol'

type LivePromise = LiveSeasonContext['actor']['promises'][number]

const commitmentPhases = {
  protect_from_nomination: 'nomination_results',
  use_safety_on_player: 'pos_ceremony_results',
  vote_to_keep: 'live_vote',
  tie_break_keep: 'eviction_results',
} as const

export function livePromiseFollowUpPriority(promise: LivePromise, day: number): number {
  const { status, terms, deadline } = promise
  if (status === 'ACTIVE' && deadline?.day === day) return 3
  if (terms?.outcomePrivate) return 0
  const resolvedDay = terms?.resolvedDay
  if (
    (status === 'KEPT' || status === 'BROKEN') &&
    typeof resolvedDay === 'number' &&
    resolvedDay >= day - 1
  )
    return 2
  return status === 'ACTIVE' && terms?.agreedDay === day ? 1 : 0
}

export function buildLivePromises({
  promises,
  commitments,
  humanId,
  actorId,
  audienceIds = [humanId, actorId],
  day,
}: {
  promises: readonly RealityPromise[]
  commitments?: readonly SocialCommitment[]
  humanId: string
  actorId: string
  audienceIds?: readonly string[]
  day: number
}): LivePromise[] {
  const visible = promises.flatMap((promise): LivePromise[] => {
    const participants = [promise.promisorId, ...promise.beneficiaryIds, ...promise.witnessIds]
    if (
      promise.createdAt.day > day ||
      !participants.includes(actorId) ||
      (promise.visibility !== 'HOUSE_PUBLIC' &&
        !audienceIds.every((id) => participants.includes(id)))
    )
      return []
    const resolved = promise.status === 'KEPT' || promise.status === 'BROKEN'
    const actorKnows = isRealityPromiseOutcomeKnownTo(promise, actorId)
    const audienceKnows = audienceIds.every((id) => isRealityPromiseOutcomeKnownTo(promise, id))
    const terms = Object.fromEntries(
      Object.entries(promise.scope)
        .filter(
          ([key]) => !['privateBallot', 'resolutionRevealed'].includes(key) && !key.startsWith('_')
        )
        .slice(0, 9)
        .map(([key, value]) => [
          key.slice(0, 80),
          typeof value === 'string' ? value.slice(0, 240) : value,
        ])
    )
    return [
      {
        id: promise.id,
        kind: promise.kind.slice(0, 120),
        promisorId: promise.promisorId,
        beneficiaryIds: promise.beneficiaryIds.slice(0, 8),
        status: resolved && !actorKnows ? 'UNVERIFIED' : promise.status,
        terms: {
          ...terms,
          agreedDay: promise.createdAt.day,
          ...(resolved && !audienceKnows ? { outcomePrivate: true } : {}),
          ...(audienceKnows && promise.resolvedAt ? { resolvedDay: promise.resolvedAt.day } : {}),
        },
        ...(promise.deadline && {
          deadline: { day: promise.deadline.day, phase: promise.deadline.phase.slice(0, 64) },
        }),
      },
    ]
  })

  if (audienceIds.length === 2) {
    for (const commitment of commitments ?? []) {
      if (
        commitment.promisorId !== humanId ||
        commitment.beneficiaryId !== actorId ||
        commitment.createdWeek > day ||
        visible.some(
          (promise) =>
            promise.promisorId === humanId &&
            promise.beneficiaryIds.includes(actorId) &&
            promise.kind === commitment.kind &&
            promise.deadline?.day === commitment.dueWeek
        )
      )
        continue
      // The recipient of an incoming deal cannot infer the player's private ballot.
      const privateOutcome =
        commitment.kind === 'vote_to_keep' &&
        (commitment.status === 'kept' || commitment.status === 'broken')
      visible.push({
        id: commitment.id,
        kind: commitment.kind,
        promisorId: humanId,
        beneficiaryIds: [actorId],
        status: privateOutcome
          ? 'UNVERIFIED'
          : commitment.status === 'pending'
            ? 'ACTIVE'
            : commitment.status.toUpperCase(),
        deadline: { day: commitment.dueWeek, phase: commitmentPhases[commitment.kind] },
        terms: {
          agreedDay: commitment.createdWeek,
          ...(privateOutcome ? { outcomePrivate: true } : {}),
          ...(!privateOutcome && commitment.resolvedWeek
            ? { resolvedDay: commitment.resolvedWeek }
            : {}),
        },
      })
    }
  }

  const isDirect = (promise: LivePromise) =>
    (promise.promisorId === humanId && promise.beneficiaryIds.includes(actorId)) ||
    (promise.promisorId === actorId && promise.beneficiaryIds.includes(humanId))
  const open = (promise: LivePromise) => ['ACTIVE', 'PROPOSED'].includes(promise.status)
  return visible
    .sort(
      (a, b) =>
        Number(isDirect(b)) - Number(isDirect(a)) ||
        livePromiseFollowUpPriority(b, day) - livePromiseFollowUpPriority(a, day) ||
        Number(open(b)) - Number(open(a)) ||
        Number(b.terms?.agreedDay ?? 0) - Number(a.terms?.agreedDay ?? 0)
    )
    .slice(0, 8)
}

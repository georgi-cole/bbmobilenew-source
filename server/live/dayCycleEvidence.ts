import type { LiveAuthoritySnapshot } from '../../src/live/authority'
import type { PulseActionRead } from '../../src/social/pulseChronicle'
import type { ParticipationActionRead } from '../../src/social/socialParticipation'

export type LiveDayActionEvidence = PulseActionRead &
  ParticipationActionRead & {
    realityEventId: string
  }

/**
 * Reconstruct only supported manual actions that have both an authoritative
 * receipt and their actual canonical event. The legacy timestamp slot is an
 * explicit revision-order cursor here, never a reconstructed wall-clock time.
 */
export function buildLiveDayActionEvidence(
  authority: LiveAuthoritySnapshot
): LiveDayActionEvidence[] {
  const records = Object.entries(authority.receipts).sort(
    (a, b) => a[1].receipt.revision - b[1].receipt.revision
  )
  const seenRevisions = new Set<number>()
  const seenEvents = new Set<string>()
  return records.map(([requestId, record]) => {
    const fail = (): never => {
      throw new Error('Unsupported or incomplete LIVE day action evidence')
    }
    const receipt = record.receipt
    const parts: unknown = JSON.parse(record.fingerprint)
    if (!Array.isArray(parts)) throw new Error('Unsupported LIVE action fingerprint')
    const event = authority.domain.events.find((candidate) => candidate.id === receipt.eventId)
    if (
      parts.length !== 4 ||
      !Number.isSafeInteger(parts[0]) ||
      Number(parts[0]) < 0 ||
      Number(parts[0]) + 1 !== receipt.revision ||
      parts[1] !== receipt.actionId ||
      parts[2] !== receipt.targetId ||
      (parts[3] !== null &&
        (typeof parts[3] !== 'string' || !Object.hasOwn(authority.actors, parts[3]))) ||
      receipt.requestId !== requestId ||
      receipt.seasonId !== authority.seasonId ||
      !Number.isSafeInteger(receipt.revision) ||
      receipt.revision > authority.revision ||
      seenRevisions.has(receipt.revision) ||
      seenEvents.has(receipt.eventId) ||
      !['compliment', 'protect', 'ask_use_safety'].includes(receipt.actionId) ||
      !event ||
      event.type !== 'SOCIAL_INTERACTION_RESOLVED' ||
      event.day !== 1 ||
      event.actorId !== authority.humanActorId ||
      event.actionId !== receipt.actionId ||
      event.outcome !== receipt.outcome ||
      event.targetIds.length !== 1 ||
      event.targetIds[0] !== receipt.targetId ||
      !Object.hasOwn(authority.actors, receipt.targetId) ||
      !['social_1', 'nomination_results', 'pos_results', 'social_2'].includes(event.phase)
    )
      fail()
    seenRevisions.add(receipt.revision)
    seenEvents.add(receipt.eventId)
    const actual = event!
    return {
      id: receipt.eventId,
      realityEventId: receipt.eventId,
      actionId: receipt.actionId,
      actorId: authority.humanActorId,
      targetId: receipt.targetId,
      targetIds: [...actual.targetIds],
      ...(parts[3] === null ? {} : { subjectId: String(parts[3]) }),
      week: 1,
      phase: actual.phase,
      outcome: actual.outcome === 'SUCCESS' ? 'success' : 'failure',
      source: 'manual',
      visibility: actual.visibility,
      timestamp: receipt.revision,
    }
  })
}

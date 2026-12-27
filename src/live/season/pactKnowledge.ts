import { getRealityAllianceKnowledgeView } from '../../social/reality/allianceKnowledge'
import { allianceKind, isCurrentAlliance } from '../../social/reality/allianceIdentity'
import type { LiveSeasonContextState } from './context'

/** Record the speaker's own current pact facts for private dialogue authority. */
export function projectLiveOwnPacts(
  state: LiveSeasonContextState,
  actorId: string,
  humanId: string
) {
  const { reality } = state.social
  const active = new Set(
    state.game.players
      .filter(({ status }) => !['evicted', 'jury'].includes(status))
      .map(({ id }) => id)
  )
  const partners = new Map<string, { partnerId: string; knownToListener: boolean }>()
  for (const pact of Object.values(reality.alliances)) {
    if (!isCurrentAlliance(pact) || allianceKind(pact) !== 'PACT' || pact.memberIds.length !== 2)
      continue
    if (!pact.memberIds.includes(actorId)) continue
    const partnerId = pact.memberIds.find((id) => id !== actorId)
    if (!partnerId || !active.has(partnerId)) continue
    const view = getRealityAllianceKnowledgeView(reality, pact.id, humanId)
    const knownToListener =
      partnerId === humanId ||
      (view.fullMembershipKnown && pact.memberIds.every((id) => view.knownMemberIds.includes(id)))
    partners.set(partnerId, {
      partnerId,
      knownToListener: knownToListener || partners.get(partnerId)?.knownToListener === true,
    })
  }
  return [...partners.values()].sort((left, right) => left.partnerId.localeCompare(right.partnerId))
}

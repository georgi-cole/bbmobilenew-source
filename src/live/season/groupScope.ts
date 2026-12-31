import type { GameState } from '../../types'
import type { IncomingInteraction, SocialState } from '../../social/types'
import { allianceKind, isCurrentAlliance } from '../../social/reality/allianceIdentity'

export interface LiveAllianceScope {
  id: string
  name: string
  memberIds: string[]
}

export function matchesLiveAllianceAudience(
  currentIds: readonly string[],
  authoredIds: unknown
): boolean {
  return (
    Array.isArray(authoredIds) &&
    authoredIds.length === currentIds.length &&
    currentIds.every((id) => authoredIds.includes(id))
  )
}

export function getLiveIncomingAllianceScope(
  state: Parameters<typeof getLiveAllianceScope>[0],
  interaction: IncomingInteraction
): LiveAllianceScope | null {
  if (
    interaction.payload?.liveAllianceThread !== true ||
    typeof interaction.payload.allianceId !== 'string'
  )
    return null
  const scope = getLiveAllianceScope(state, interaction.payload.allianceId, interaction.fromId)
  return scope &&
    matchesLiveAllianceAudience(scope.memberIds, interaction.payload.liveAllianceAudienceIds)
    ? scope
    : null
}

/** A group thread never reveals a roster that its participants do not know. */
export function getLiveAllianceScope(
  state: { game: Pick<GameState, 'players' | 'liveSeason'>; social: Pick<SocialState, 'reality'> },
  allianceId: string,
  targetId: string
): LiveAllianceScope | null {
  if (!state.game.liveSeason?.enabled) return null
  const alliance = state.social.reality.alliances[allianceId]
  const human = state.game.players.find((player) => player.isUser)
  if (!human || !isCurrentAlliance(alliance) || allianceKind(alliance) !== 'GROUP') return null
  const memberIds = alliance.memberIds.filter((id) =>
    state.game.players.some(
      (player) => player.id === id && !['evicted', 'jury'].includes(player.status)
    )
  )
  if (targetId === human.id || !memberIds.includes(human.id) || !memberIds.includes(targetId))
    return null
  if (
    memberIds.some((id) => {
      const known = alliance.rosterKnowledgeByActor?.[id]?.memberIds
      return known && memberIds.some((memberId) => !known.includes(memberId))
    })
  )
    return null
  return { id: alliance.id, name: alliance.name || 'Alliance', memberIds: [...memberIds].sort() }
}

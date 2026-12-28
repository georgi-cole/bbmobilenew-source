import type { LiveConversationIntent } from '../../src/live/season/conversationTypes'
import type { LiveSeasonContext } from '../../src/live/season/protocol'
import { ALLIANCE_LIMITS } from '../../src/social/reality/allianceIdentity'

/** Use the game’s current move shapes to bind model output to this conversation. */
export function bindLiveConversationMove(
  context: LiveSeasonContext,
  intent: LiveConversationIntent
): LiveConversationIntent | null {
  const { moves, alliance, actor } = context
  if (!moves) return intent // An outstanding request can predate the move projection.
  const { actionId, subjectId, interactionId, choiceId, allianceId, untilDay, leaveAllianceId } =
    intent

  if (intent.kind === 'social') {
    if (!actionId || untilDay !== undefined || !Object.hasOwn(moves.social, actionId)) return null
    const subjects = moves.social[actionId]
    if (subjects && (!subjectId || !subjects.includes(subjectId))) return null
    if (alliance && allianceId && allianceId !== alliance.id) return null
    const groupId =
      actionId === 'consult_alliance'
        ? (alliance?.id ?? allianceId)
        : actionId === 'pitch_target'
          ? alliance?.id
          : undefined
    if (
      groupId &&
      groupId !== alliance?.id &&
      !actor.sharedAlliances?.some((group) => group.id === groupId && group.kind === 'GROUP')
    )
      return null
    return {
      kind: 'social',
      actionId,
      ...(subjects ? { subjectId } : {}),
      ...(groupId ? { allianceId: groupId } : {}),
    }
  }

  if (intent.kind === 'incoming') {
    if (alliance || !interactionId || !choiceId) return null
    const offer = actor.incomingOffers?.find((item) => item.id === interactionId)
    const allowed = moves.incoming
      ? moves.incoming[interactionId]?.includes(choiceId)
      : offer?.choices.some((choice) => choice.id === choiceId)
    return offer && allowed ? { kind: 'incoming', interactionId, choiceId } : null
  }

  if (intent.kind === 'vote_commitment')
    return !alliance &&
      subjectId &&
      moves.voteTargets.includes(subjectId) &&
      (untilDay === undefined || untilDay === context.day)
      ? { kind: 'vote_commitment', subjectId, ...(untilDay === undefined ? {} : { untilDay }) }
      : null

  if (intent.kind === 'investigate') {
    if (alliance || untilDay !== undefined) return null
    if (actionId === 'lobby_nomination')
      return subjectId && moves.nominationLobbyContacts?.includes(subjectId)
        ? { kind: 'investigate', actionId, subjectId }
        : null
    if (actionId === 'check_report')
      return moves.reportContacts.length && (!subjectId || moves.reportContacts.includes(subjectId))
        ? { kind: 'investigate', actionId, ...(subjectId ? { subjectId } : {}) }
        : null
    return subjectId && moves.investigationContacts.includes(subjectId)
      ? { kind: 'investigate', subjectId }
      : null
  }

  if (!actionId || untilDay !== undefined || (leaveAllianceId && actionId !== 'accept')) return null
  if (actionId === 'pact')
    return moves.pact &&
      !alliance &&
      !allianceId &&
      !interactionId &&
      !subjectId &&
      !intent.participantIds?.length
      ? { kind: 'alliance', actionId }
      : null
  if (actionId === 'found') {
    const name = intent.name?.trim().replace(/\s+/gu, ' ')
    const members = [...new Set([context.humanId, actor.id, ...(intent.participantIds ?? [])])]
    return moves.found &&
      !alliance &&
      name &&
      name.length >= 2 &&
      name.length <= 28 &&
      members.length >= 3 &&
      members.length <= ALLIANCE_LIMITS.groupMembers &&
      members.every((id) => context.activeIds.includes(id))
      ? { kind: 'alliance', actionId, name, participantIds: members }
      : null
  }

  if (['accept', 'decline', 'withdraw'].includes(actionId)) {
    const offer = actor.allianceOffers?.find((item) => item.id === interactionId)
    return offer?.availableActions?.includes(actionId) &&
      (!allianceId || offer.allianceId === allianceId) &&
      (!alliance || offer.allianceId === alliance.id)
      ? {
          kind: 'alliance',
          actionId,
          interactionId: offer.id,
          ...(offer.allianceId ? { allianceId: offer.allianceId } : {}),
          ...(leaveAllianceId ? { leaveAllianceId } : {}),
        }
      : null
  }

  if (!allianceId || (alliance && alliance.id !== allianceId)) return null
  const allianceActions = moves.alliances[allianceId]
  if (
    !alliance &&
    moves.pact &&
    actionId === 'admit' &&
    subjectId === actor.id &&
    actor.namedInvitationGroups?.some((group) => group.id === allianceId)
  )
    return { kind: 'alliance', actionId, allianceId, subjectId }

  if (!allianceActions || !Object.hasOwn(allianceActions, actionId)) return null
  if (!actor.sharedAlliances?.some((group) => group.id === allianceId)) return null
  const subjects = allianceActions[actionId]
  if (subjects && (!subjectId || !subjects.includes(subjectId))) return null
  const rename = actionId === 'rename' || actionId === 'suggest_rename'
  const name = rename ? intent.name?.trim().replace(/\s+/gu, ' ') : undefined
  if (rename && (!name || name.length < 2 || name.length > 28)) return null
  return {
    kind: 'alliance',
    actionId,
    allianceId,
    ...(subjects ? { subjectId } : {}),
    ...(name ? { name } : {}),
  }
}

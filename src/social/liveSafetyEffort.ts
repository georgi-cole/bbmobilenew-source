import type { GameState } from '../types'
import type { IncomingInteraction } from './types'
import type { RealityDomainState } from './reality/types'
import { getSocialPersonality } from './socialPersonalityBank'
import { isProtectedSocialAlly } from './allianceTargetContinuity'
import { usesLiveSocialProgression } from './liveSocialProgression'

export const LIVE_SAFETY_EFFORT_OFFER = 'live_safety_effort_offer'

type EffortState = Pick<
  GameState,
  | 'week'
  | 'mode'
  | 'phase'
  | 'liveSeason'
  | 'players'
  | 'lohId'
  | 'nomineeIds'
  | 'voxPopuli'
  | 'cupidArrow'
>

export function canEaseOffInSafety(
  game: EffortState,
  reality: RealityDomainState,
  actorId: string,
  humanId: string
) {
  if (
    !usesLiveSocialProgression(game) ||
    game.mode !== 'classic' ||
    game.week < 5 ||
    game.voxPopuli?.status === 'active' ||
    game.cupidArrow?.status === 'active' ||
    !game.nomineeIds.includes(humanId) ||
    game.lohId === actorId ||
    game.nomineeIds.includes(actorId)
  )
    return false
  const actor = game.players.find(({ id }) => id === actorId)
  const human = game.players.find(({ id }) => id === humanId)
  if (
    !actor ||
    !human?.isUser ||
    actor.isUser ||
    [actor.status, human.status].some((status) => status === 'evicted' || status === 'jury') ||
    !isProtectedSocialAlly(reality, undefined, actorId, humanId)
  )
    return false
  const voice = getSocialPersonality(actorId, true)
  const edge = reality.relationships[actorId]?.[humanId]
  return Boolean(
    edge &&
    edge.trust >= 30 &&
    edge.suspicion < 30 &&
    voice.strategicCalculation >= 0.53 &&
    voice.loyalty >= 0.53
  )
}

/** Recheck the board and actual participants. A chat offer cannot determine the winner. */
export function acceptedSafetyEffortOffers(
  game: EffortState,
  reality: RealityDomainState,
  interactions: readonly IncomingInteraction[],
  participants: readonly string[]
): Set<string> {
  if (game.phase !== 'pos_comp') return new Set()
  const human = game.players.find(({ isUser }) => isUser)
  if (!human || !participants.includes(human.id)) return new Set()
  return new Set(
    interactions
      .filter(
        (interaction) =>
          interaction.payload?.scenarioKey === LIVE_SAFETY_EFFORT_OFFER &&
          interaction.payload?.subjectId === human.id &&
          (interaction.createdDay ?? interaction.createdWeek) === game.week &&
          interaction.resolvedWeek === game.week &&
          interaction.resolutionOrigin === 'player' &&
          interaction.resolvedWith === 'accept' &&
          participants.includes(interaction.fromId) &&
          canEaseOffInSafety(game, reality, interaction.fromId, human.id)
      )
      .map(({ fromId }) => fromId)
  )
}

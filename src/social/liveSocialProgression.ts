import type { RealityDomainState } from './reality/types'

export function usesLiveSocialProgression(
  game: { liveSeason?: { enabled: boolean; houseStoryVersion?: number } } | undefined
) {
  return game?.liveSeason?.enabled === true && game.liveSeason.houseStoryVersion === 2
}

export function liveSocialStage(day: number) {
  return day <= 2 ? 'introductions' : day <= 4 ? 'forming_groups' : 'established'
}

/** Knowing someone around the house is different from having earned their confidence. */
export function hasSpentTimeTogether(
  reality: RealityDomainState,
  actorId: string,
  otherId: string
) {
  const edge = reality.relationships[actorId]?.[otherId]
  return Boolean(
    edge &&
    (edge.lastMeaningfulInteraction || edge.positiveAnchorEventIds.length > 0) &&
    (edge.familiarity >= 8 || edge.intimacy >= 12 || edge.trust >= 20)
  )
}

const allianceOpenings = new Set(['proposeAlliance', 'ride_or_die'])

/** This applies to unsolicited moves. A player can still initiate early or keep an existing pact. */
export function canInitiateProgressiveSocialMove(day: number, actionId: string, familiar: boolean) {
  if (!allianceOpenings.has(actionId) && actionId !== 'flirt') return true
  if (liveSocialStage(day) === 'introductions') return false
  return familiar
}

export type NpcDecision = 'nominations' | 'safety' | 'eviction' | 'relationships'

export interface NpcPlannedMove {
  decision: NpcDecision
  /** A plan is an intention. Its candidates are checked again by the decision owner. */
  targetId: string | null
  fallbackId: string | null
}

export interface NpcSeasonPlan {
  /** People this player would ask for protection or support, in order. */
  coreIds: string[]
  moves: NpcPlannedMove[]
  /** A member the actor believes they can afford to lose at the present vote. */
  opportunityTargetId?: string
}

export interface NpcPlanningSnapshot {
  gameId: string
  day: number
  checkpoint: string
  reason: 'opening' | 'block' | 'public_save' | 'safety_holder' | 'safety_result' | 'vote' | 'exit'
  plans: Record<string, NpcSeasonPlan>
}

interface NpcPlanGame {
  gameId?: string
  week: number
  npcPlanning?: NpcPlanningSnapshot
}

export function readNpcPlan(game: NpcPlanGame, actorId: string): NpcSeasonPlan | undefined {
  const snapshot = game.npcPlanning
  if (snapshot && snapshot.gameId === game.gameId && snapshot.day === game.week)
    return snapshot.plans[actorId]
  return undefined
}

export function plannedNpcMove(
  game: NpcPlanGame,
  actorId: string,
  decision: NpcDecision
): NpcPlannedMove | undefined {
  return readNpcPlan(game, actorId)?.moves.find((move) => move.decision === decision)
}

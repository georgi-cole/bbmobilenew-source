import type { MiddlewareAPI } from '@reduxjs/toolkit'
import type { GameState, Player } from '../types'
import type { SocialState } from './types'

export { seededUnit } from './seededUnit'

export type StrategyApi = Pick<MiddlewareAPI, 'dispatch'>

export type StrategyState = {
  game: GameState
  social: SocialState
  challenge?: {
    history?: Array<{
      partial?: boolean
      participants?: string[]
    }>
  }
}

export interface BehaviorPressure {
  partialExitCount: number
  quietStreak: number
  exitPressure: number
  quietPressure: number
  total: number
}

export interface DayEndPlan {
  pressure: BehaviorPressure
  observerIds: string[]
  misinformationListenerIds: string[]
}

export function activeStrategyPlayers(state: StrategyState): Player[] {
  return state.game.players.filter(
    (player) => player.status !== 'evicted' && player.status !== 'jury'
  )
}

export function strategyHumanPlayer(state: StrategyState): Player | null {
  return activeStrategyPlayers(state).find((player) => player.isUser) ?? null
}

export function strategyAffinity(state: StrategyState, sourceId: string, targetId: string): number {
  return state.social.relationships[sourceId]?.[targetId]?.affinity ?? 0
}

export function strategyTags(
  state: StrategyState,
  sourceId: string,
  targetId: string
): Set<string> {
  return new Set(state.social.relationships[sourceId]?.[targetId]?.tags ?? [])
}

export function isActiveStrategyNemesis(
  state: StrategyState,
  ownerId: string,
  targetId: string
): boolean {
  return Object.values(state.social.reality?.relationshipAutonomy?.nemeses ?? {}).some(
    (nemesis) =>
      nemesis.status === 'ACTIVE' && nemesis.ownerId === ownerId && nemesis.targetId === targetId
  )
}

export function sortScoredPlayers(
  left: { player: Player; score: number },
  right: { player: Player; score: number }
): number {
  return right.score - left.score || left.player.id.localeCompare(right.player.id)
}

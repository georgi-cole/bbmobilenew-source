import type { GameState } from '../types'

/** A reset placeholder is active but has no season to adopt or autosave yet. */
export function hasMeaningfulGameProgress(
  game: Pick<
    GameState,
    'mode' | 'week' | 'phase' | 'houseWelcome' | 'runId' | 'pendingEviction' | 'seasonFinale'
  >
): boolean {
  return (
    game.mode === 'survival' ||
    game.week > 1 ||
    (game.phase !== 'season_start' && game.phase !== 'week_start') ||
    Boolean(game.houseWelcome) ||
    Boolean(game.runId) ||
    Boolean(game.pendingEviction) ||
    Boolean(game.seasonFinale)
  )
}

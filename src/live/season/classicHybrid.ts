import type { GameState } from '../../types'

export function canEnableClassicLiveChat(game: GameState): boolean {
  return (
    !game.liveSeason &&
    game.mode !== 'survival' &&
    !game.expansionMode &&
    game.status !== 'completed' &&
    game.status !== 'failed' &&
    game.seasonFinale?.phase !== 'seasonComplete' &&
    !game.players.some((player) => player.isWinner)
  )
}

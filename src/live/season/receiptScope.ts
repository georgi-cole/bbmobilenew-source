import type { GameState } from '../../types'
import { getSocialModuleAvailability } from '../../social/socialModuleAvailability'
import { isLiveSeasonChatPhase } from './protocol'

export interface LiveSeasonReplyScope {
  requestId: string
  seasonId: string
  day: number
  phase: string
  targetId: string
}

/** A provider response is usable only in the conversation that requested it. */
export function canApplyLiveSeasonReply(game: GameState, receipt: LiveSeasonReplyScope): boolean {
  if (
    game.liveSeason?.version !== 1 ||
    game.liveSeason.enabled !== true ||
    game.gameId !== receipt.seasonId ||
    game.week !== receipt.day ||
    game.phase !== receipt.phase ||
    !isLiveSeasonChatPhase(game.phase) ||
    !getSocialModuleAvailability(game).canOpen ||
    game.players.some((player) => player.isWinner === true) ||
    typeof receipt.requestId !== 'string' ||
    receipt.requestId.trim().length === 0 ||
    receipt.requestId.length > 160 ||
    game.liveSeason.appliedReplyIds.includes(receipt.requestId)
  )
    return false

  const human = game.players.find((player) => player.isUser)
  const actor = game.players.find((player) => player.id === receipt.targetId)
  return Boolean(
    human &&
    actor &&
    !actor.isUser &&
    human.status !== 'evicted' &&
    human.status !== 'jury' &&
    actor.status !== 'evicted' &&
    actor.status !== 'jury'
  )
}

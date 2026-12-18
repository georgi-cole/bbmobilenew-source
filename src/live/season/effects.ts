import type { Dispatch, UnknownAction } from '@reduxjs/toolkit'
import { recordLiveConversationReaction } from '../../social/socialSlice'
import { markLiveSeasonReplyApplied } from '../../store/gameSlice'
import type { GameState } from '../../types'
import { canApplyLiveSeasonReply, type LiveSeasonReplyScope } from './receiptScope'

export interface LiveSeasonReplyReceipt extends LiveSeasonReplyScope {
  effect: { warmth: number; trust: number; respect: number; suspicion: number }
  text?: string
}

/**
 * Apply the acknowledged emotional reaction exactly once. Typed action replies
 * are handled by the conversation coordinator and use the ordinary action's
 * consequences instead of adding a second model-generated relationship delta.
 */
export function applyLiveSeasonReplyEffect(
  dispatch: Dispatch<UnknownAction>,
  getState: () => { game: GameState },
  receipt: LiveSeasonReplyReceipt
): boolean {
  const game = getState().game
  if (!canApplyLiveSeasonReply(game, receipt) || !receipt.effect) return false
  const dimensions = ['warmth', 'trust', 'respect', 'suspicion'] as const
  if (dimensions.some((dimension) => !Number.isFinite(receipt.effect[dimension]))) return false
  const deltas = Object.fromEntries(
    dimensions.map((dimension) => {
      const intensity = Math.max(-2, Math.min(2, Math.round(receipt.effect[dimension])))
      // Meaningful exchanges use the same relationship scale as a scripted bond or setback.
      const scale = dimension === 'warmth' ? 2.5 : dimension === 'suspicion' ? 3.5 : 2
      return [dimension, Math.sign(intensity) * Math.round(Math.abs(intensity) * scale)]
    })
  ) as LiveSeasonReplyReceipt['effect']
  const human = game.players.find((player) => player.isUser)!
  const { requestId, seasonId, day, phase, targetId } = receipt
  dispatch(markLiveSeasonReplyApplied({ requestId, seasonId, day, phase, targetId }))
  if (!getState().game.liveSeason?.appliedReplyIds.includes(receipt.requestId)) return false
  if (dimensions.every((dimension) => deltas[dimension] === 0)) return true
  dispatch(
    recordLiveConversationReaction({
      receiptId: `live:${receipt.seasonId}:${receipt.requestId}`,
      sourceId: receipt.targetId,
      targetId: human.id,
      deltas,
      day: receipt.day,
      phase: receipt.phase,
    })
  )
  return true
}

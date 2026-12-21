import type { Reducer, UnknownAction } from '@reduxjs/toolkit'
import socialReducer, { expireRewardedSocialEnergy } from '../social/socialSlice'
import type { SocialState } from '../social/types'
import {
  getSocialEnergyRechargeCount,
  grantSocialEnergyAdReward,
  SOCIAL_ENERGY_RECHARGE_DAILY_LIMIT,
  type AdsState,
} from './adsSlice'

interface RechargeState {
  game: {
    gameId: string
    week: number
    players: ReadonlyArray<{ id: string; isUser?: boolean; status: string }>
  }
  social: SocialState
  ads: AdsState
}

/** Reconcile the bank in the same update as a day transition or save restore. */
export function withRewardedSocialEnergy<
  State extends RechargeState,
  Preloaded extends Partial<State>,
>(reducer: Reducer<State, UnknownAction, Preloaded>): Reducer<State, UnknownAction, Preloaded> {
  return (state, action) => {
    if (grantSocialEnergyAdReward.match(action)) {
      const { gameId, day, date, playerId } = action.payload
      const game = state?.game
      if (
        game?.gameId !== gameId ||
        game.week !== day ||
        getSocialEnergyRechargeCount(state?.ads, date) >= SOCIAL_ENERGY_RECHARGE_DAILY_LIMIT ||
        !game.players.some(
          (player) =>
            player.id === playerId && player.isUser && !['evicted', 'jury'].includes(player.status)
        )
      ) {
        return reducer(state, { type: 'ads/ignoreSocialEnergyAdReward' })
      }
    }

    const next = reducer(state, action)
    const reward = next.social.rewardedSocialEnergy
    if (!reward || (reward.gameId === next.game.gameId && reward.day === next.game.week)) {
      return next
    }
    return { ...next, social: socialReducer(next.social, expireRewardedSocialEnergy()) }
  }
}

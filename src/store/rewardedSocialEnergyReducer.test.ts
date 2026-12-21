import { combineReducers, configureStore, createSlice } from '@reduxjs/toolkit'
import { describe, expect, it } from 'vitest'
import social, {
  applyEnergyDelta,
  engineReady,
  hydrateSocial,
  setEnergyBankEntry,
} from '../social/socialSlice'
import ads, { getSocialEnergyRechargeCount, grantSocialEnergyAdReward } from './adsSlice'
import { withRewardedSocialEnergy } from './rewardedSocialEnergyReducer'

const game = createSlice({
  name: 'game',
  initialState: {
    gameId: 'season',
    week: 2,
    players: [{ id: 'human', isUser: true, status: 'active' }],
  },
  reducers: {
    advance(state) {
      state.week++
    },
  },
})
const reducer = withRewardedSocialEnergy(combineReducers({ ads, game: game.reducer, social }))
const reward = (day = 2, date = '2026-12-21', gameId = 'season') =>
  grantSocialEnergyAdReward({ gameId, day, date, playerId: 'human' })

describe('rewarded Social Energy', () => {
  it('grants three energy per completed ad and retains the daily count across game days and reloads', () => {
    const store = configureStore({ reducer })
    for (let completed = 1; completed <= 5; completed++) {
      store.dispatch(reward())
      expect(store.getState().social.energyBank.human).toBe(3)
      expect(getSocialEnergyRechargeCount(store.getState().ads, '2026-12-21')).toBe(completed)
      store.dispatch(applyEnergyDelta({ playerId: 'human', delta: -3 }))
    }

    const reloaded = configureStore({
      reducer,
      preloadedState: JSON.parse(JSON.stringify(store.getState())),
    })
    reloaded.dispatch(game.actions.advance())
    reloaded.dispatch(reward(3))
    expect(reloaded.getState().social.energyBank.human).toBe(0)
    expect(getSocialEnergyRechargeCount(reloaded.getState().ads, '2026-12-21')).toBe(5)

    reloaded.dispatch(reward(3, '2026-12-22'))
    expect(reloaded.getState().social.energyBank.human).toBe(3)
    expect(getSocialEnergyRechargeCount(reloaded.getState().ads, '2026-12-22')).toBe(1)
  })

  it('spends ad energy first and expires only the unused amount on the next game day', () => {
    const store = configureStore({ reducer })
    store.dispatch(reward())
    store.dispatch(applyEnergyDelta({ playerId: 'human', delta: 5 }))
    store.dispatch(setEnergyBankEntry({ playerId: 'human', value: 7 }))
    store.dispatch(engineReady({ budgets: { human: 7 } }))
    store.dispatch(hydrateSocial(store.getState().social))
    expect(store.getState().social.energyBank.human).toBe(7)
    expect(store.getState().social.rewardedSocialEnergy?.remaining).toBe(2)

    store.dispatch(game.actions.advance())
    expect(store.getState().social.energyBank.human).toBe(5)
    expect(store.getState().social.rewardedSocialEnergy).toBeUndefined()
    store.dispatch(game.actions.advance())
    expect(store.getState().social.energyBank.human).toBe(5)
  })

  it('discards an expired bank on save restore and rejects late rewards from another day or season', () => {
    const store = configureStore({ reducer })
    store.dispatch(reward())
    const saved = store.getState().social
    store.dispatch(game.actions.advance())
    store.dispatch(hydrateSocial(saved))
    store.dispatch(reward())
    store.dispatch(reward(3, '2026-12-21', 'other-season'))

    expect(store.getState().social.energyBank.human).toBe(0)
    expect(store.getState().social.rewardedSocialEnergy).toBeUndefined()
    expect(getSocialEnergyRechargeCount(store.getState().ads, '2026-12-21')).toBe(1)
  })

  it('keeps the normal balance when a competition replaces the whole energy bank', () => {
    const store = configureStore({ reducer })
    store.dispatch(reward())
    store.dispatch(setEnergyBankEntry({ playerId: 'human', value: 7, discardRewardedEnergy: true }))
    store.dispatch(game.actions.advance())
    expect(store.getState().social.energyBank.human).toBe(7)
  })
})

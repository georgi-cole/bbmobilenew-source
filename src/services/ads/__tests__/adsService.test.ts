import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { installSafetyFixture } from '../../../safety/__tests__/safetyFixture'
import { declarePlayerAge, setOptionalPlayerFeature } from '../../../safety/playerSafety'
import type { RootState } from '../../../store/store'
import {
  canShowAd,
  clearRewardHandler,
  initAdBridge,
  getAdAvailabilityMessage,
  showInterstitial,
  showRewarded,
} from '../adsService'

function makeState(
  overrides?: Partial<RootState['ads']>,
  vipOverrides?: Partial<RootState['vip']>
): RootState {
  return {
    game: { gameId: 'season', week: 2, players: [{ id: 'human', isUser: true }] },
    ads: {
      hasNoAdsPack: false,
      dailyUsage: {},
      automaticBreaks: {},
      lastCompLastPlaceType: null,
      ...overrides,
    },
    vip: {
      isActive: false,
      entitlements: {
        survivalMode: false,
        publicMode: false,
        tribunalHouse: false,
        dramaMode: false,
        noAds: false,
      },
      ...vipOverrides,
    },
  } as RootState
}

describe('adsService bridge guards', () => {
  beforeEach(() => {
    installSafetyFixture(28)
  })
  afterEach(() => {
    vi.restoreAllMocks()
    clearRewardHandler('social_energy_recharge')
    delete window.GameAds
    delete window.onAdRewardGranted
  })

  it('does not call an ad bridge for a teen or grant an old pending adult reward', () => {
    const bridge = vi.fn()
    const reward = vi.fn()
    window.GameAds = { showInterstitial: bridge, showRewarded: bridge }
    initAdBridge()
    expect(showRewarded('social_energy_recharge', makeState(), vi.fn(), reward)).toBe(true)
    declarePlayerAge(15)
    expect(showInterstitial('live_vote_auto', makeState(), vi.fn())).toBe(false)
    expect(showRewarded('social_energy_recharge', makeState(), vi.fn(), reward)).toBe(false)
    window.onAdRewardGranted?.('social_energy_recharge')
    expect(bridge).toHaveBeenCalledOnce()
    expect(reward).not.toHaveBeenCalled()
  })

  it('requests automatic and voluntary ads for adults despite the legacy local opt-out', () => {
    setOptionalPlayerFeature('ads', false)
    const bridge = vi.fn()
    window.GameAds = { showInterstitial: bridge, showRewarded: bridge }
    expect(showInterstitial('live_vote_auto', makeState(), vi.fn())).toBe(true)
    expect(showRewarded('eviction_vote_breakdown', makeState(), vi.fn(), vi.fn())).toBe(true)
    expect(bridge).toHaveBeenCalledTimes(2)
    clearRewardHandler('eviction_vote_breakdown')
  })

  it.each([12, undefined])(
    'keeps automatic breaks eligible with a contextual unit (age %s)',
    (age) => {
      installSafetyFixture(age)
      const interstitial = vi.fn()
      window.GameAds = {
        supportsContextualInterstitials: true,
        showInterstitial: interstitial,
        showRewarded: vi.fn(),
      }
      expect(canShowAd('live_vote_auto', makeState())).toBe(true)
      expect(showInterstitial('live_vote_auto', makeState(), vi.fn())).toBe(true)
      expect(interstitial).toHaveBeenCalledWith('live_vote_auto')
      expect(canShowAd('live_vote_auto', makeState({ hasNoAdsPack: true }))).toBe(false)
      expect(canShowAd('live_vote_auto', makeState(undefined, { isActive: true }))).toBe(false)
      expect(canShowAd('competition_retry', makeState())).toBe(false)
    }
  )

  it('explains missing age and bridge readiness without an advertising opt-in gate', () => {
    installSafetyFixture()
    expect(getAdAvailabilityMessage()).toContain('Enter your age')
    declarePlayerAge(28)
    expect(getAdAvailabilityMessage()).toContain('not available in this build')
    window.GameAds = { showInterstitial: vi.fn(), showRewarded: vi.fn() }
    expect(getAdAvailabilityMessage()).toBeNull()
    declarePlayerAge(15)
    expect(getAdAvailabilityMessage()).toContain('under 18')
    expect(canShowAd('competition_retry', makeState())).toBe(false)
  })

  it('does not record usage for interstitials when the native bridge is missing', () => {
    const dispatch = vi.fn()

    expect(showInterstitial('live_vote_auto', makeState(), dispatch)).toBe(false)
    expect(dispatch).not.toHaveBeenCalled()
  })

  it('does not record usage for rewarded ads when the native bridge is missing', () => {
    const dispatch = vi.fn()

    expect(showRewarded('social_energy_recharge', makeState(), dispatch, vi.fn())).toBe(false)
    expect(dispatch).not.toHaveBeenCalled()
  })

  it('records rewarded usage only after completion, not merely a request', () => {
    const dispatch = vi.fn()
    const showRewardedBridge = vi.fn()
    window.GameAds = {
      showInterstitial: vi.fn(),
      showRewarded: showRewardedBridge,
    }

    initAdBridge()
    expect(showRewarded('social_energy_recharge', makeState(), dispatch, vi.fn())).toBe(true)
    expect(dispatch).not.toHaveBeenCalled()
    window.onAdRewardGranted?.('social_energy_recharge')
    expect(dispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'ads/grantSocialEnergyAdReward',
        payload: expect.objectContaining({ gameId: 'season', day: 2, playerId: 'human' }),
      })
    )
    expect(showRewardedBridge).toHaveBeenCalledWith('social_energy_recharge')
  })

  it('keeps the calendar-day recharge quota across different in-game days', () => {
    const today = new Date().toISOString().slice(0, 10)
    const dailyUsage = { social_energy_recharge: today }
    expect(canShowAd('social_energy_recharge', makeState({ dailyUsage }))).toBe(true)
    expect(
      canShowAd('social_energy_recharge', makeState({ dailyUsage, socialEnergyRechargeCount: 4 }))
    ).toBe(true)
    const exhausted = makeState({ dailyUsage, socialEnergyRechargeCount: 5 })
    expect(
      canShowAd('social_energy_recharge', { ...exhausted, game: { ...exhausted.game, week: 3 } })
    ).toBe(false)
    expect(
      canShowAd(
        'social_energy_recharge',
        makeState({
          dailyUsage: { social_energy_recharge: '2000-01-01' },
          socialEnergyRechargeCount: 5,
        })
      )
    ).toBe(true)
  })

  it('keeps the original game and day on a recharge completed later', () => {
    const dispatch = vi.fn()
    window.GameAds = {
      showInterstitial: vi.fn(),
      showRewarded: vi.fn(),
    }
    initAdBridge()

    const state = makeState()
    expect(showRewarded('social_energy_recharge', state, dispatch, vi.fn())).toBe(true)
    state.game.week = 3
    window.onAdRewardGranted?.('social_energy_recharge')

    expect(dispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'ads/grantSocialEnergyAdReward',
        payload: expect.objectContaining({ gameId: 'season', day: 2, playerId: 'human' }),
      })
    )
  })

  it('removes the reward handler before invoking it so re-entrant callbacks cannot grant twice', () => {
    const dispatch = vi.fn()
    window.GameAds = {
      showInterstitial: vi.fn(),
      showRewarded: vi.fn(),
    }
    initAdBridge()
    const onReward = vi.fn(() => {
      window.onAdRewardGranted?.('social_energy_recharge', { source: 'duplicate' })
    })

    expect(showRewarded('social_energy_recharge', makeState(), dispatch, onReward)).toBe(true)
    window.onAdRewardGranted?.('social_energy_recharge', { source: 'native' })
    window.onAdRewardGranted?.('social_energy_recharge', { source: 'late-duplicate' })

    expect(onReward).toHaveBeenCalledTimes(1)
    expect(onReward).toHaveBeenCalledWith({ source: 'native' })
  })

  it('allows only one in-flight rewarded request for the same placement', () => {
    const dispatch = vi.fn()
    const showRewardedBridge = vi.fn()
    window.GameAds = {
      showInterstitial: vi.fn(),
      showRewarded: showRewardedBridge,
    }

    expect(showRewarded('social_energy_recharge', makeState(), dispatch, vi.fn())).toBe(true)
    expect(showRewarded('social_energy_recharge', makeState(), dispatch, vi.fn())).toBe(false)
    expect(dispatch).not.toHaveBeenCalled()
    expect(showRewardedBridge).toHaveBeenCalledTimes(1)
  })

  it('recovers when the rewarded native bridge throws without recording usage', () => {
    const dispatch = vi.fn()
    window.GameAds = {
      showInterstitial: vi.fn(),
      showRewarded: vi.fn(() => {
        throw new Error('native rewarded bridge failed')
      }),
    }

    expect(showRewarded('social_energy_recharge', makeState(), dispatch, vi.fn())).toBe(false)
    expect(dispatch).not.toHaveBeenCalled()

    window.GameAds.showRewarded = vi.fn()
    expect(showRewarded('social_energy_recharge', makeState(), dispatch, vi.fn())).toBe(true)
    expect(dispatch).not.toHaveBeenCalled()
  })

  it('releases a cancelled native reward without consuming its daily allowance', async () => {
    const dispatch = vi.fn()
    const onReward = vi.fn()
    const onDismissed = vi.fn()
    window.GameAds = { showInterstitial: vi.fn(), showRewarded: vi.fn().mockResolvedValue(false) }
    initAdBridge()
    expect(
      showRewarded('social_energy_recharge', makeState(), dispatch, onReward, { onDismissed })
    ).toBe(true)
    await vi.waitFor(() => expect(onDismissed).toHaveBeenCalledOnce())
    expect(dispatch).not.toHaveBeenCalled()
    expect(onReward).not.toHaveBeenCalled()
    expect(showRewarded('social_energy_recharge', makeState(), dispatch, onReward)).toBe(true)
    await Promise.resolve()
  })

  it('grants exactly once when the asynchronous native request earns its reward', async () => {
    const dispatch = vi.fn()
    const onReward = vi.fn()
    window.GameAds = { showInterstitial: vi.fn(), showRewarded: vi.fn().mockResolvedValue(true) }
    initAdBridge()
    expect(showRewarded('social_energy_recharge', makeState(), dispatch, onReward)).toBe(true)
    await vi.waitFor(() => expect(onReward).toHaveBeenCalledOnce())
    window.onAdRewardGranted?.('social_energy_recharge')
    expect(onReward).toHaveBeenCalledOnce()
    expect(
      dispatch.mock.calls.filter(([action]) => action.type === 'ads/grantSocialEnergyAdReward')
    ).toHaveLength(1)
  })

  it('does not grant a late native result to a replacement request', async () => {
    let complete!: (earned: boolean) => void
    window.GameAds = {
      showInterstitial: vi.fn(),
      showRewarded: vi.fn(
        () =>
          new Promise<boolean>((resolve) => {
            complete = resolve
          })
      ),
    }
    initAdBridge()
    const oldReward = vi.fn()
    const newReward = vi.fn()
    showRewarded('social_energy_recharge', makeState(), vi.fn(), oldReward)
    const oldComplete = complete
    clearRewardHandler('social_energy_recharge')
    showRewarded('social_energy_recharge', makeState(), vi.fn(), newReward)
    oldComplete(true)
    await Promise.resolve()
    expect(oldReward).not.toHaveBeenCalled()
    expect(newReward).not.toHaveBeenCalled()
    complete(false)
    await Promise.resolve()
  })

  it('recovers when the interstitial native bridge throws without recording usage', () => {
    const dispatch = vi.fn()
    window.GameAds = {
      showInterstitial: vi.fn(() => {
        throw new Error('native interstitial bridge failed')
      }),
      showRewarded: vi.fn(),
    }

    expect(showInterstitial('live_vote_auto', makeState(), dispatch)).toBe(false)
    expect(dispatch).not.toHaveBeenCalled()
  })
})

describe('canShowAd guard logic', () => {
  it('exempts VIP and both No Ads ownership paths from Survival elimination ads', () => {
    installSafetyFixture(28, ['ads'])
    expect(canShowAd('survival_elimination_auto', makeState())).toBe(true)
    expect(canShowAd('survival_elimination_auto', makeState({ hasNoAdsPack: true }))).toBe(false)
    expect(canShowAd('survival_elimination_auto', makeState(undefined, { isActive: true }))).toBe(
      false
    )
    const standalone = makeState()
    standalone.vip.entitlements.noAds = true
    expect(canShowAd('survival_elimination_auto', standalone)).toBe(false)
    expect(canShowAd('survival_continue', standalone)).toBe(true)
  })

  it('blocks automatic interstitials when the legacy No Ads Pack is owned', () => {
    expect(canShowAd('live_vote_auto', makeState({ hasNoAdsPack: true }))).toBe(false)
  })

  it('blocks automatic interstitials for standalone No Ads owners', () => {
    expect(
      canShowAd(
        'live_vote_auto',
        makeState(undefined, {
          entitlements: {
            survivalMode: false,
            publicMode: false,
            tribunalHouse: false,
            dramaMode: false,
            cupidArrow: false,
            voxPopuli: false,
            premiumChallenges: false,
            noAds: true,
          },
        })
      )
    ).toBe(false)
  })

  it('blocks automatic interstitials for VIP owners', () => {
    expect(canShowAd('live_vote_auto', makeState(undefined, { isActive: true }))).toBe(false)
  })

  it('does not block voluntary rewarded ads when No Ads Pack is owned', () => {
    expect(canShowAd('social_energy_recharge', makeState({ hasNoAdsPack: true }))).toBe(true)
    expect(canShowAd('public_meter_audience_insight', makeState({ hasNoAdsPack: true }))).toBe(true)
    expect(canShowAd('competition_retry', makeState({ hasNoAdsPack: true }))).toBe(true)
  })

  it('does not block voluntary rewarded ads for VIP owners', () => {
    expect(
      canShowAd('public_meter_audience_insight', makeState(undefined, { isActive: true }))
    ).toBe(true)
  })

  it('blocks competition_retry during the final-3 week', () => {
    expect(canShowAd('competition_retry', makeState(), { isFinal3Week: true })).toBe(false)
  })

  it('allows competition_retry outside the final-3 week', () => {
    expect(canShowAd('competition_retry', makeState(), { isFinal3Week: false })).toBe(true)
    expect(canShowAd('competition_retry', makeState())).toBe(true)
  })

  it('still blocks audience insight when already shown today', () => {
    const today = new Date().toISOString().slice(0, 10)
    expect(
      canShowAd(
        'public_meter_audience_insight',
        makeState({ dailyUsage: { public_meter_audience_insight: today } })
      )
    ).toBe(false)
  })

  it('allows daily-limited placements when last shown on a different day', () => {
    expect(
      canShowAd(
        'social_energy_recharge',
        makeState({ dailyUsage: { social_energy_recharge: '2000-01-01' } })
      )
    ).toBe(true)
  })
})

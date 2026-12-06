import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { installSafetyFixture } from '../../../safety/__tests__/safetyFixture'
import { declarePlayerAge, setOptionalPlayerFeature } from '../../../safety/playerSafety'
import { resolveAdMobConfig } from '../admobConfig'

const CONTEXTUAL_TEST_UNIT = 'ca-app-pub-1000000000000000/1000000001'

const mock = vi.hoisted(() => ({
  native: true,
  handlers: new Map<string, (...args: unknown[]) => void>(),
  initialize: vi.fn(),
  consent: vi.fn(),
  form: vi.fn(),
  prepare: vi.fn(),
  show: vi.fn(),
  remove: vi.fn(),
  privacy: vi.fn(),
}))
vi.mock('@capacitor/core', () => ({
  Capacitor: {
    isNativePlatform: () => mock.native,
    getPlatform: () => 'ios',
  },
}))
vi.mock('@capacitor-community/admob', () => ({
  AdMob: {
    initialize: mock.initialize,
    requestConsentInfo: mock.consent,
    showConsentForm: mock.form,
    showPrivacyOptionsForm: mock.privacy,
    prepareRewardVideoAd: mock.prepare,
    prepareInterstitial: mock.prepare,
    showRewardVideoAd: mock.show,
    showInterstitial: mock.show,
    addListener: vi.fn(async (event: string, handler: (...args: unknown[]) => void) => {
      mock.handlers.set(event, handler)
      return {
        remove: async () => {
          mock.handlers.delete(event)
          mock.remove()
        },
      }
    }),
  },
  MaxAdContentRating: { Teen: 'Teen', General: 'General' },
  AdmobConsentStatus: { REQUIRED: 'REQUIRED' },
  RewardAdPluginEvents: {
    Rewarded: 'earned',
    Dismissed: 'closed',
    FailedToShow: 'failed',
    AdImpression: 'paid',
  },
  InterstitialAdPluginEvents: {
    Dismissed: 'closed',
    FailedToShow: 'failed',
    AdImpression: 'paid',
  },
}))

describe('native AdMob integration', () => {
  beforeEach(() => {
    vi.resetModules()
    vi.clearAllMocks()
    mock.handlers.clear()
    mock.native = true
    mock.prepare.mockResolvedValue({})
    mock.initialize.mockResolvedValue(undefined)
    mock.show.mockImplementation(() => new Promise(() => {}))
    mock.consent.mockResolvedValue({ canRequestAds: true, status: 'NOT_REQUIRED' })
    mock.privacy.mockResolvedValue(undefined)
    installSafetyFixture(28)
    vi.stubEnv('VITE_ADMOB_MODE', 'test')
  })
  afterEach(() => {
    delete window.GameAds
    vi.unstubAllEnvs()
  })

  async function install() {
    const { installAdMobBridge } = await import('../admobBridge')
    installAdMobBridge()
  }

  it('never installs on web or when advertising is disabled', async () => {
    mock.native = false
    await install()
    expect(window.GameAds).toBeUndefined()
    mock.native = true
    vi.stubEnv('VITE_ADMOB_MODE', 'off')
    await install()
    expect(window.GameAds).toBeUndefined()
    expect(mock.initialize).not.toHaveBeenCalled()
  })

  it('installs without initializing the SDK and accepts an adult with the legacy ad flag off', async () => {
    installSafetyFixture(28)
    await install()
    expect(mock.initialize).not.toHaveBeenCalled()
    const result = window.GameAds!.showRewarded('eviction_vote_breakdown')
    await vi.waitFor(() => expect(mock.show).toHaveBeenCalledOnce())
    mock.handlers.get('earned')!()
    mock.handlers.get('closed')!()
    expect(await result).toBe(true)
  })

  function enableLiveAdFixtures() {
    vi.stubEnv('VITE_ADMOB_MODE', 'live')
    vi.stubEnv('VITE_ADMOB_INTERSTITIAL_ID', 'ca-app-pub-1000000000000000/1000000002')
    vi.stubEnv('VITE_ADMOB_REWARDED_ID', 'ca-app-pub-1000000000000000/1000000003')
  }

  function enableRevenueFixtures() {
    enableLiveAdFixtures()
    vi.stubEnv('VITE_AD_REVENUE_ANALYTICS_ENABLED', 'true')
    vi.stubEnv('VITE_APP_ENVIRONMENT', 'production')
    vi.stubEnv('VITE_BUILD_TARGET', 'release')
    vi.stubEnv('MODE', 'ios')
    vi.stubEnv('DEV', false)
    installSafetyFixture(28, ['analytics'])
  }

  it.each(['rewarded', 'interstitial'] as const)(
    'records one valid paid %s impression independently of reward delivery',
    async (format) => {
      enableRevenueFixtures()
      await install()
      const { subscribeProductEvents } = await import('../../liveOps/productTelemetry')
      const observed = vi.fn()
      const unsubscribe = subscribeProductEvents(observed)
      try {
        const rewarded = format === 'rewarded'
        const placement = rewarded ? 'competition_retry' : 'live_vote_auto'
        const result = rewarded
          ? window.GameAds!.showRewarded(placement)
          : window.GameAds!.showInterstitial(placement)
        await vi.waitFor(() => expect(mock.show).toHaveBeenCalledOnce())
        const paid = mock.handlers.get('paid')!
        const data = {
          adUnitId: rewarded
            ? 'ca-app-pub-1000000000000000/1000000003'
            : 'ca-app-pub-1000000000000000/1000000002',
          valueMicros: 4500,
          currencyCode: 'EUR',
          precision: 1,
          impressionId: 'native-response-id',
          networkName: 'native-network',
        }
        paid({ ...data, adUnitId: 'another-ad' })
        paid({ ...data, valueMicros: -1 })
        expect(observed).not.toHaveBeenCalled()
        paid(data)
        paid(data)
        expect(observed).toHaveBeenCalledOnce()
        expect(observed).toHaveBeenCalledWith(
          expect.objectContaining({
            name: 'ad_revenue_paid',
            properties: {
              ad_format: format,
              ad_placement: placement,
              value_micros: 4500,
              currency: 'EUR',
              precision: 1,
            },
          }),
          null
        )
        mock.handlers.get('closed')!()
        expect(await result).toBe(!rewarded)
        expect(mock.handlers.size).toBe(0)
      } finally {
        unsubscribe()
      }
    }
  )

  it.each(['test_ads', 'qa_build', 'no_consent', 'rollout_off'] as const)(
    'does not attach revenue measurement for %s',
    async (scenario) => {
      enableRevenueFixtures()
      if (scenario === 'test_ads') vi.stubEnv('VITE_ADMOB_MODE', 'test')
      if (scenario === 'qa_build') vi.stubEnv('VITE_APP_ENVIRONMENT', 'qa')
      if (scenario === 'no_consent') installSafetyFixture(28)
      if (scenario === 'rollout_off') vi.stubEnv('VITE_AD_REVENUE_ANALYTICS_ENABLED', 'false')
      await install()
      const result = window.GameAds!.showRewarded('competition_retry')
      await vi.waitFor(() => expect(mock.show).toHaveBeenCalledOnce())
      expect(mock.handlers.has('paid')).toBe(false)
      mock.handlers.get('earned')!()
      mock.handlers.get('closed')!()
      expect(await result).toBe(true)
    }
  )

  it('discards a paid callback after usage-measurement consent is withdrawn', async () => {
    enableRevenueFixtures()
    await install()
    const { subscribeProductEvents } = await import('../../liveOps/productTelemetry')
    const safety = await import('../../../safety/playerSafety')
    const observed = vi.fn()
    const unsubscribe = subscribeProductEvents(observed)
    try {
      const result = window.GameAds!.showRewarded('competition_retry')
      await vi.waitFor(() => expect(mock.show).toHaveBeenCalledOnce())
      safety.setOptionalPlayerFeature('analytics', false)
      mock.handlers.get('paid')!({
        adUnitId: 'ca-app-pub-1000000000000000/1000000003',
        valueMicros: 4500,
        currencyCode: 'EUR',
        precision: 1,
      })
      expect(observed).not.toHaveBeenCalled()
      mock.handlers.get('closed')!()
      expect(await result).toBe(false)
    } finally {
      unsubscribe()
    }
  })

  it('sanitizes paid-event data and rejects invalid monetary values at the queue boundary', async () => {
    const { sanitizeAnalyticsEvent } = await import('../../backend/analyticsSchema')
    const event = {
      name: 'ad_revenue_paid',
      occurredAt: '2026-12-06T12:00:00Z',
      sessionId: 'session',
      properties: {
        ad_format: 'rewarded',
        ad_placement: 'competition_retry',
        value_micros: 4500,
        currency: 'EUR',
        precision: 1,
        impression_id: 'private-response',
      },
    }
    expect(sanitizeAnalyticsEvent(event)?.properties).toEqual({
      ad_format: 'rewarded',
      ad_placement: 'competition_retry',
      value_micros: 4500,
      currency: 'EUR',
      precision: 1,
    })
    expect(
      sanitizeAnalyticsEvent({
        ...event,
        properties: { ...event.properties, value_micros: -1 },
      })
    ).toBeNull()
  })

  it.each([undefined, 12, 15, 17])(
    'uses only child-treated interstitials for age %s',
    async (age) => {
      installSafetyFixture(age)
      enableLiveAdFixtures()
      vi.stubEnv('VITE_ADMOB_CONTEXTUAL_INTERSTITIAL_ID', CONTEXTUAL_TEST_UNIT)
      await install()
      expect(window.GameAds!.supportsContextualInterstitials).toBe(true)
      expect(await window.GameAds!.showRewarded('competition_retry')).toBe(false)
      const result = window.GameAds!.showInterstitial('live_vote_auto')
      await vi.waitFor(() => expect(mock.show).toHaveBeenCalledOnce())
      expect(mock.consent).toHaveBeenCalledWith({ tagForUnderAgeOfConsent: true })
      expect(mock.form).not.toHaveBeenCalled()
      expect(mock.initialize).toHaveBeenCalledWith({
        tagForChildDirectedTreatment: true,
        maxAdContentRating: 'General',
      })
      expect(mock.prepare).toHaveBeenCalledWith(
        expect.objectContaining({
          adId: CONTEXTUAL_TEST_UNIT,
          npa: true,
        })
      )
      mock.handlers.get('closed')!()
      expect(await result).toBe(true)
    }
  )

  it('requires a separate configured live unit before attempting contextual ads', async () => {
    installSafetyFixture()
    enableLiveAdFixtures()
    vi.stubEnv('VITE_ADMOB_CONTEXTUAL_INTERSTITIAL_ID', 'ca-app-pub-1000000000000000/1000000002')
    await install()
    expect(window.GameAds!.supportsContextualInterstitials).toBe(false)
    expect(await window.GameAds!.showInterstitial('live_vote_auto')).toBe(false)
    expect(mock.initialize).not.toHaveBeenCalled()
    expect(mock.consent).not.toHaveBeenCalled()
  })

  it('does not show a consent form or request an ad when the child-tagged consent check declines', async () => {
    installSafetyFixture(12)
    enableLiveAdFixtures()
    vi.stubEnv('VITE_ADMOB_CONTEXTUAL_INTERSTITIAL_ID', CONTEXTUAL_TEST_UNIT)
    mock.consent.mockResolvedValue({
      canRequestAds: false,
      isConsentFormAvailable: true,
      status: 'REQUIRED',
    })
    await install()
    expect(await window.GameAds!.showInterstitial('live_vote_auto')).toBe(false)
    expect(mock.form).not.toHaveBeenCalled()
    expect(mock.prepare).not.toHaveBeenCalled()
  })

  it('keeps the restricted SDK configuration until restart if an adult declares their age mid-session', async () => {
    installSafetyFixture()
    await install()
    const result = window.GameAds!.showInterstitial('live_vote_auto')
    await vi.waitFor(() => expect(mock.show).toHaveBeenCalledOnce())
    mock.handlers.get('closed')!()
    await result
    declarePlayerAge(28)
    expect(await window.GameAds!.showRewarded('competition_retry')).toBe(false)
    expect(mock.initialize).toHaveBeenCalledTimes(1)
  })

  it('does not treat dismissal as a reward and releases the native slot', async () => {
    await install()
    const result = window.GameAds!.showRewarded('competition_retry')
    await vi.waitFor(() => expect(mock.show).toHaveBeenCalledOnce())
    expect(await window.GameAds!.showRewarded('social_energy_recharge')).toBe(false)
    mock.handlers.get('closed')!()
    expect(await result).toBe(false)
    expect(mock.remove).toHaveBeenCalledTimes(3)
    expect(mock.handlers.size).toBe(0)
  })

  it('requires the SDK earned event and waits for dismissal before allowing another ad', async () => {
    await install()
    const result = window.GameAds!.showRewarded('competition_retry')
    await vi.waitFor(() => expect(mock.show).toHaveBeenCalledOnce())
    mock.handlers.get('earned')!()
    expect(await window.GameAds!.showInterstitial('live_vote_auto')).toBe(false)
    mock.handlers.get('closed')!()
    expect(await result).toBe(true)
    expect(mock.prepare).toHaveBeenCalledWith(
      expect.objectContaining({ adId: 'ca-app-pub-3940256099942544/1712485313', isTesting: false })
    )
  })

  it('cancels a loaded ad when the player is reclassified as under 18', async () => {
    mock.prepare.mockImplementationOnce(async () => {
      declarePlayerAge(15)
    })
    await install()
    expect(await window.GameAds!.showRewarded('competition_retry')).toBe(false)
    expect(mock.show).not.toHaveBeenCalled()
  })

  it('preserves the explicit iOS demo interstitial ID without the plugin Android override', async () => {
    await install()
    const result = window.GameAds!.showInterstitial('live_vote_auto')
    await vi.waitFor(() => expect(mock.show).toHaveBeenCalledOnce())
    expect(mock.prepare).toHaveBeenCalledWith(
      expect.objectContaining({
        adId: 'ca-app-pub-3940256099942544/4411468910',
        isTesting: false,
      })
    )
    expect(mock.show).toHaveBeenCalledWith({ adId: 'ca-app-pub-3940256099942544/4411468910' })
    mock.handlers.get('closed')!()
    expect(await result).toBe(true)
  })

  it('rechecks eligibility after loading so a new No Ads purchase suppresses a pending break', async () => {
    let eligible = true
    const { installAdMobBridge } = await import('../admobBridge')
    installAdMobBridge(() => eligible)
    mock.prepare.mockImplementationOnce(async () => {
      eligible = false
    })
    expect(await window.GameAds!.showInterstitial('live_vote_auto')).toBe(false)
    expect(mock.show).not.toHaveBeenCalled()
  })

  it('does not present an old run’s pending ad after changing seasons', async () => {
    const { installAdMobBridge, invalidateAdMobRequests } = await import('../admobBridge')
    installAdMobBridge()
    mock.prepare.mockImplementationOnce(async () => {
      invalidateAdMobRequests()
    })
    expect(await window.GameAds!.showRewarded('competition_retry')).toBe(false)
    expect(mock.show).not.toHaveBeenCalled()
  })

  it('requests UMP permission before initializing a live SDK', async () => {
    vi.stubEnv('VITE_ADMOB_MODE', 'live')
    vi.stubEnv('VITE_ADMOB_INTERSTITIAL_ID', 'ca-app-pub-9243398419153145/1852027238')
    vi.stubEnv('VITE_ADMOB_REWARDED_ID', 'ca-app-pub-9243398419153145/2733864063')
    mock.consent.mockResolvedValue({
      canRequestAds: false,
      status: 'REQUIRED',
      isConsentFormAvailable: true,
    })
    mock.form.mockResolvedValue({ canRequestAds: false })
    await install()
    expect(await window.GameAds!.showRewarded('competition_retry')).toBe(false)
    expect(mock.consent).toHaveBeenCalledOnce()
    expect(mock.form).toHaveBeenCalledOnce()
    expect(mock.initialize).not.toHaveBeenCalled()
    expect(mock.prepare).not.toHaveBeenCalled()
    const { getAdAvailabilityMessage } = await import('../adAvailability')
    expect(getAdAvailabilityMessage()).toContain('Advertising permission is not ready')
  })

  it('checks consent setup explicitly without loading or playing an ad', async () => {
    vi.stubEnv('VITE_ADMOB_MODE', 'live')
    vi.stubEnv('VITE_ADMOB_INTERSTITIAL_ID', 'ca-app-pub-9243398419153145/1852027238')
    vi.stubEnv('VITE_ADMOB_REWARDED_ID', 'ca-app-pub-9243398419153145/2733864063')
    const { installAdMobBridge, checkAdMobAvailability } = await import('../admobBridge')
    installAdMobBridge()
    expect(await checkAdMobAvailability()).toBeNull()
    expect(mock.consent).toHaveBeenCalledOnce()
    expect(mock.initialize).toHaveBeenCalledOnce()
    expect(mock.prepare).not.toHaveBeenCalled()
    expect(mock.show).not.toHaveBeenCalled()
    setOptionalPlayerFeature('ads', false)
    expect(await checkAdMobAvailability()).toBeNull()
    expect(mock.consent).toHaveBeenCalledOnce()
  })

  it.each(['rewarded', 'interstitial'] as const)(
    'explains a failed %s load and permits a later successful request',
    async (kind) => {
      mock.prepare.mockRejectedValueOnce(new Error('No fill'))
      await install()
      const request = () =>
        kind === 'rewarded'
          ? window.GameAds!.showRewarded('competition_retry')
          : window.GameAds!.showInterstitial('live_vote_auto')
      expect(await request()).toBe(false)
      const { getAdAvailabilityMessage } = await import('../adAvailability')
      expect(getAdAvailabilityMessage()).toContain('No ad is available right now')
      const retry = request()
      await vi.waitFor(() => expect(mock.show).toHaveBeenCalledOnce())
      expect(getAdAvailabilityMessage()).toBeNull()
      if (kind === 'rewarded') mock.handlers.get('earned')!()
      mock.handlers.get('closed')!()
      expect(await retry).toBe(true)
    }
  )

  it('reports failed privacy setup and releases its slot for another attempt', async () => {
    vi.stubEnv('VITE_ADMOB_MODE', 'live')
    vi.stubEnv('VITE_ADMOB_INTERSTITIAL_ID', 'ca-app-pub-9243398419153145/1852027238')
    vi.stubEnv('VITE_ADMOB_REWARDED_ID', 'ca-app-pub-9243398419153145/2733864063')
    mock.consent.mockRejectedValueOnce(new Error('Consent unavailable'))
    const { installAdMobBridge, checkAdMobAvailability } = await import('../admobBridge')
    installAdMobBridge()
    expect(await checkAdMobAvailability()).toContain('privacy choices could not load')
    expect(mock.initialize).not.toHaveBeenCalled()
    expect(await checkAdMobAvailability()).toBeNull()
    expect(mock.initialize).toHaveBeenCalledOnce()
  })

  it('uses demo units in test mode even when live IDs exist, and rejects incomplete live config', () => {
    expect(resolveAdMobConfig('ios', { VITE_ADMOB_MODE: 'live' })).toBeNull()
    expect(
      resolveAdMobConfig('android', {
        VITE_ADMOB_MODE: 'test',
        VITE_ADMOB_REWARDED_ID: 'a-live-id',
      })?.rewardedId
    ).toBe('ca-app-pub-3940256099942544/5224354917')
  })

  it('keeps Google privacy choices accessible without initializing advertising', async () => {
    vi.stubEnv('VITE_ADMOB_MODE', 'live')
    vi.stubEnv('VITE_ADMOB_INTERSTITIAL_ID', 'ca-app-pub-9243398419153145/1852027238')
    vi.stubEnv('VITE_ADMOB_REWARDED_ID', 'ca-app-pub-9243398419153145/2733864063')
    setOptionalPlayerFeature('ads', false)
    const { openAdMobPrivacyOptions } = await import('../admobBridge')
    await openAdMobPrivacyOptions()
    expect(mock.consent).toHaveBeenCalledOnce()
    expect(mock.privacy).toHaveBeenCalledOnce()
    expect(mock.initialize).not.toHaveBeenCalled()
  })
})

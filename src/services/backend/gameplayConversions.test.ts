import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  allowed: true,
  debug: false,
  source: 'google_play',
  setCollection: vi.fn(),
  logMilestone: vi.fn(),
  onConsentChange: undefined as (() => void) | undefined,
}))

vi.mock('@capacitor/core', () => ({
  Capacitor: { getPlatform: () => 'android', isNativePlatform: () => true },
  registerPlugin: () => ({
    setCollection: mocks.setCollection,
    logMilestone: mocks.logMilestone,
  }),
}))
vi.mock('../../safety/playerSafety', () => ({
  canUseOptionalFeature: () => mocks.allowed,
  subscribePlayerSafety: (listener: () => void) => {
    mocks.onConsentChange = listener
  },
}))
vi.mock('../../utils/debugMode', () => ({ canAccessSpecialSettings: () => mocks.debug }))
vi.mock('./appDistribution', () => ({
  readAppDistribution: async () => ({ fields: { distribution_channel: mocks.source } }),
}))

beforeEach(() => {
  vi.resetModules()
  vi.clearAllMocks()
  vi.stubEnv('VITE_APP_ENVIRONMENT', 'production')
  vi.stubEnv('VITE_ANDROID_CAMPAIGN_MEASUREMENT', 'true')
  mocks.allowed = true
  mocks.debug = false
  mocks.source = 'google_play'
  mocks.logMilestone.mockResolvedValue({ recorded: true })
  localStorage.clear()
})

afterEach(() => vi.unstubAllEnvs())

describe('Android campaign milestones', () => {
  it('records each milestone once per local player without sending profile identifiers', async () => {
    const { recordGameplayMilestone, startGameplayConversionConsent } =
      await import('./gameplayConversions')
    startGameplayConversionConsent()
    recordGameplayMilestone('first_challenge_completed', 'profile-1')
    recordGameplayMilestone('first_challenge_completed', 'profile-1')
    recordGameplayMilestone('first_eviction_reached', 'profile-1')
    await vi.waitFor(() => expect(mocks.logMilestone).toHaveBeenCalledTimes(2))
    expect(mocks.logMilestone.mock.calls).toEqual([
      [{ name: 'first_challenge_completed' }],
      [{ name: 'first_eviction_reached' }],
    ])
    recordGameplayMilestone('first_challenge_completed', 'profile-2')
    await vi.waitFor(() => expect(mocks.logMilestone).toHaveBeenCalledTimes(3))
  })

  it('applies consent revocation and declines subsequent milestones', async () => {
    const { recordGameplayMilestone, startGameplayConversionConsent } =
      await import('./gameplayConversions')
    startGameplayConversionConsent()
    await vi.waitFor(() => expect(mocks.setCollection).toHaveBeenCalledWith({ enabled: true }))
    mocks.allowed = false
    mocks.onConsentChange?.()
    recordGameplayMilestone('first_eviction_reached', null)
    await vi.waitFor(() => expect(mocks.setCollection).toHaveBeenLastCalledWith({ enabled: false }))
    expect(mocks.logMilestone).not.toHaveBeenCalled()
  })

  it.each(['qa', 'sideloaded', 'debug'])('excludes %s sessions', async (kind) => {
    if (kind === 'qa') vi.stubEnv('VITE_APP_ENVIRONMENT', 'qa')
    if (kind === 'sideloaded') mocks.source = 'sideloaded'
    if (kind === 'debug') mocks.debug = true
    const { recordGameplayMilestone, startGameplayConversionConsent } =
      await import('./gameplayConversions')
    startGameplayConversionConsent()
    recordGameplayMilestone('first_challenge_completed', null)
    if (kind !== 'qa') {
      await vi.waitFor(() => expect(mocks.setCollection).toHaveBeenCalledWith({ enabled: false }))
    }
    expect(mocks.logMilestone).not.toHaveBeenCalled()
  })
})

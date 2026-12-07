import { describe, expect, it } from 'vitest'
import {
  hasEffectiveRealityModeAccess,
  hasEffectiveStoreEntitlement,
  isEffectiveVipActive,
  type VipEntitlementStateLike,
} from './effectiveEntitlements'

const EMPTY_VIP: VipEntitlementStateLike = {
  isActive: false,
  entitlements: {
    survivalMode: false,
    publicMode: false,
    tribunalHouse: false,
    dramaMode: false,
    cupidArrow: false,
    voxPopuli: false,
    premiumChallenges: false,
    noAds: false,
  },
}

describe('effective entitlements', () => {
  it('preserves real VIP ownership when developer unlocks are off', () => {
    expect(isEffectiveVipActive({ ...EMPTY_VIP, isActive: true }, false)).toBe(true)
    expect(isEffectiveVipActive(EMPTY_VIP, false)).toBe(false)
  })

  it('preserves standalone ownership when developer unlocks are off', () => {
    expect(
      hasEffectiveStoreEntitlement(
        {
          ...EMPTY_VIP,
          entitlements: { ...EMPTY_VIP.entitlements!, dramaMode: true },
        },
        'dramaMode',
        false
      )
    ).toBe(true)
    expect(hasEffectiveStoreEntitlement(EMPTY_VIP, 'dramaMode', false)).toBe(false)
  })

  it('grants VIP and every standalone entitlement through the developer override', () => {
    expect(isEffectiveVipActive(EMPTY_VIP, true)).toBe(true)
    expect(hasEffectiveStoreEntitlement(EMPTY_VIP, 'dramaMode', true)).toBe(true)
    expect(hasEffectiveStoreEntitlement(EMPTY_VIP, 'premiumChallenges', true)).toBe(true)
    expect(hasEffectiveStoreEntitlement(EMPTY_VIP, 'noAds', true)).toBe(true)
  })

  it('grants all VIP access through the session-only QA override', () => {
    const qaVip = { ...EMPTY_VIP, debugUnlocked: true }

    expect(isEffectiveVipActive(qaVip, false)).toBe(true)
    expect(hasEffectiveStoreEntitlement(qaVip, 'dramaMode', false)).toBe(true)
    expect(hasEffectiveStoreEntitlement(qaVip, 'premiumChallenges', false)).toBe(true)
  })

  it('grants preview access to Reality Mode without adding permanent ownership or VIP', () => {
    const preview = { ...EMPTY_VIP, realityModePreviewActive: true }
    expect(hasEffectiveRealityModeAccess(preview)).toBe(true)
    expect(isEffectiveVipActive(preview, false)).toBe(false)
    expect(hasEffectiveStoreEntitlement(preview, 'dramaMode', false)).toBe(false)
    expect(hasEffectiveStoreEntitlement(preview, 'premiumChallenges', false)).toBe(false)
    expect(hasEffectiveRealityModeAccess({ ...preview, realityModePreviewActive: false })).toBe(
      false
    )
  })
})

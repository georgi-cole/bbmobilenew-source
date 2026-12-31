import { beforeEach, describe, expect, it } from 'vitest'
import { loadCachedVipEntitlement } from './vipStorage'

const VIP_STORAGE_KEY = 'bbmobilenew:vip:v2'

describe('cached VIP tester grants', () => {
  beforeEach(() => localStorage.removeItem(VIP_STORAGE_KEY))

  it('keeps legacy permanent VIP cache entries active', () => {
    localStorage.setItem(
      VIP_STORAGE_KEY,
      JSON.stringify({ isActive: true, entitlements: {}, lastVerifiedAt: null })
    )

    expect(loadCachedVipEntitlement()).toMatchObject({
      isActive: true,
      isPermanentVipOwned: true,
      vipTrialExpiresAt: null,
    })
  })

  it('keeps a trial cached offline only until its recorded expiry', () => {
    const expiresAt = new Date(Date.now() + 60_000).toISOString()
    localStorage.setItem(
      VIP_STORAGE_KEY,
      JSON.stringify({
        isActive: true,
        isPermanentVipOwned: false,
        vipTrialExpiresAt: expiresAt,
        entitlements: {},
        lastVerifiedAt: null,
      })
    )

    expect(loadCachedVipEntitlement()).toMatchObject({
      isActive: true,
      isPermanentVipOwned: false,
      vipTrialExpiresAt: expiresAt,
    })

    localStorage.setItem(
      VIP_STORAGE_KEY,
      JSON.stringify({
        isActive: true,
        isPermanentVipOwned: false,
        vipTrialExpiresAt: new Date(Date.now() - 60_000).toISOString(),
        entitlements: {},
        lastVerifiedAt: null,
      })
    )
    expect(loadCachedVipEntitlement().isActive).toBe(false)
  })
})

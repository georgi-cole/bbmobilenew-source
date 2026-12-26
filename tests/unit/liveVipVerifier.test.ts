import { generateKeyPairSync } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import {
  createLiveVipVerifier,
  liveVipProductIds,
} from '../../supabase/functions/_shared/liveVip.mjs'

const bundleId = 'com.georgicole.thebigeye'
const vipTrialProductId = 'com.georgicole.thebigeye.vip.trial90d'
const trialDurationMs = 90 * 24 * 60 * 60 * 1000

function makeVerifier(purchase) {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const googleKey = JSON.stringify({
    client_email: 'play-verifier@example.com',
    private_key: privateKey.export({ format: 'pem', type: 'pkcs8' }),
  })
  const fetchStore = vi.fn(async (url) => {
    if (String(url) === 'https://oauth2.googleapis.com/token') {
      return Response.json({ access_token: 'play-access-token', expires_in: 3600 })
    }
    return Response.json(purchase)
  })
  const verify = createLiveVipVerifier({
    bundleId,
    productIds: liveVipProductIds(),
    verifyApple: vi.fn(),
    googleKey,
    fetchStore,
  })
  return { verify, fetchStore }
}

describe('server verification for the Play VIP tester grant', () => {
  it('accepts a verified trial purchase inside its 90-day window', async () => {
    const purchase = {
      purchaseState: 0,
      acknowledgementState: 1,
      consumptionState: 0,
      productId: vipTrialProductId,
      purchaseTimeMillis: String(Date.now() - 10 * 24 * 60 * 60 * 1000),
    }
    const { verify, fetchStore } = makeVerifier(purchase)

    await expect(
      verify('tester-account', {
        platform: 'android',
        productId: vipTrialProductId,
        proof: 'a-valid-purchase-token-123',
      })
    ).resolves.toMatch(/^[a-f0-9]{64}$/)
    expect(fetchStore).toHaveBeenCalledTimes(2)
  })

  it('rejects expired or revoked trial purchases', async () => {
    const proof = {
      platform: 'android',
      productId: vipTrialProductId,
      proof: 'a-valid-purchase-token-123',
    }
    const expired = makeVerifier({
      purchaseState: 0,
      acknowledgementState: 1,
      consumptionState: 0,
      productId: vipTrialProductId,
      purchaseTimeMillis: String(Date.now() - trialDurationMs - 1),
    })
    await expect(expired.verify('tester-account', proof)).resolves.toBeNull()

    const revoked = makeVerifier({
      purchaseState: 1,
      acknowledgementState: 1,
      consumptionState: 0,
      productId: vipTrialProductId,
      purchaseTimeMillis: String(Date.now() - 10 * 24 * 60 * 60 * 1000),
    })
    await expect(revoked.verify('tester-account', proof)).resolves.toBeNull()
  })
})

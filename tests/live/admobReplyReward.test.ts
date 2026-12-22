import { generateKeyPairSync, sign } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import { createAdMobReplyRewardVerifier } from '../../server/live/admobReplyReward'

describe('Live Chat rewarded ad verification', () => {
  it('accepts the signed AdMob reward for a configured unit and uses the exact callback bytes', async () => {
    const unit = '1234567890'
    const claim = '0980b452-b7b7-4e31-bf24-ede37cb47644'
    const transactionId = '13f73731894ad6d0192d3410a3e8b287'
    const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
    const fetchKeys = vi.fn<typeof fetch>(async () =>
      Response.json({
        keys: [{ keyId: 7, pem: publicKey.export({ type: 'spki', format: 'pem' }) }],
      })
    )
    const verifier = createAdMobReplyRewardVerifier([unit], fetchKeys)
    const fields = `ad_unit=${unit}&custom_data=live%3A${claim}&reward_item=reply%20credits&transaction_id=${transactionId}`
    const signature = sign('sha256', Buffer.from(fields), privateKey).toString('base64url')
    const callback = (params: string) =>
      new URL(`https://example.supabase.co/admob?${params}&signature=${signature}&key_id=7`)

    expect(await verifier(callback(fields))).toEqual({ claim, transactionId, adUnit: unit })
    expect(await verifier(callback(fields.replace('%20', '+')))).toBeNull()
    expect(await verifier(callback(fields.replace(unit, '5555555555')))).toBeNull()
    expect(fetchKeys).toHaveBeenCalledOnce()
  })
})

import { Buffer } from 'node:buffer'
import { createHash, sign } from 'node:crypto'

const googleTokenUrl = 'https://oauth2.googleapis.com/token'
const googleScope = 'https://www.googleapis.com/auth/androidpublisher'
const vipTrialProductId = 'com.georgicole.thebigeye.vip.trial90d'
const vipTrialDurationMs = 90 * 24 * 60 * 60 * 1000

/** Only the store can establish the purchase. The client supplies evidence, never the tier. */
export function createLiveVipVerifier({
  bundleId,
  productIds,
  verifyApple,
  googleKey,
  fetchStore = fetch,
}) {
  let accessToken
  let expiresAt = 0

  async function googleAccessToken() {
    if (accessToken && Date.now() < expiresAt) return accessToken
    if (!googleKey) throw new Error('Google Play verification is unavailable')
    const { client_email, private_key } = JSON.parse(googleKey)
    const issued = Math.floor(Date.now() / 1000)
    const base64 = (value) => Buffer.from(JSON.stringify(value)).toString('base64url')
    const unsigned =
      base64({ alg: 'RS256', typ: 'JWT' }) +
      '.' +
      base64({
        iss: client_email,
        scope: googleScope,
        aud: googleTokenUrl,
        iat: issued,
        exp: issued + 300,
      })
    const assertion =
      unsigned + '.' + sign('RSA-SHA256', Buffer.from(unsigned), private_key).toString('base64url')
    const response = await fetchStore(googleTokenUrl, {
      method: 'POST',
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion,
      }),
      redirect: 'error',
      signal: AbortSignal.timeout(6000),
    })
    if (!response.ok) throw new Error('Google Play verification is unavailable')
    const { access_token, expires_in } = await response.json()
    if (typeof access_token !== 'string' || !Number.isFinite(expires_in))
      throw new Error('Invalid Google Play credentials')
    accessToken = access_token
    expiresAt = Date.now() + Math.max(0, expires_in - 60) * 1000
    return accessToken
  }

  return async (owner, input) => {
    if (
      !input ||
      typeof input.proof !== 'string' ||
      typeof input.productId !== 'string' ||
      input.proof.length > 20000 ||
      !productIds.includes(input.productId)
    )
      return null
    if (input.platform === 'ios') {
      if (!/^[\w-]+\.[\w-]+\.[\w-]+$/.test(input.proof)) return null
      const transaction = await verifyApple(input.proof)
      if (
        !transaction ||
        transaction.bundleId !== bundleId ||
        transaction.productId !== input.productId ||
        transaction.type !== 'Non-Consumable' ||
        transaction.revocationDate ||
        (transaction.appAccountToken && transaction.appAccountToken.toLowerCase() !== owner) ||
        !/^\d+$/.test(transaction.originalTransactionId ?? '')
      )
        return null
      return createHash('sha256')
        .update('ios:' + transaction.environment + ':' + transaction.originalTransactionId)
        .digest('hex')
    }
    if (input.platform !== 'android' || !/^[^\s\x00-\x1f]{12,4096}$/.test(input.proof)) return null
    const base = 'https://androidpublisher.googleapis.com/androidpublisher/v3/applications/'
    const path = [bundleId, 'purchases', 'products', input.productId, 'tokens', input.proof]
      .map(encodeURIComponent)
      .join('/')
    const response = await fetchStore(base + path, {
      headers: { authorization: 'Bearer ' + (await googleAccessToken()) },
      redirect: 'error',
      signal: AbortSignal.timeout(6000),
    })
    if (response.status === 400 || response.status === 404 || response.status === 410) return null
    if (!response.ok) throw new Error('Google Play verification is unavailable')
    const purchase = await response.json()
    if (
      purchase.purchaseState !== 0 ||
      purchase.acknowledgementState !== 1 ||
      purchase.consumptionState !== 0 ||
      (purchase.productId && purchase.productId !== input.productId) ||
      (purchase.obfuscatedExternalAccountId && purchase.obfuscatedExternalAccountId !== owner)
    )
      return null
    if (input.productId === vipTrialProductId) {
      const purchasedAt = Number(purchase.purchaseTimeMillis)
      if (!Number.isFinite(purchasedAt) || purchasedAt + vipTrialDurationMs <= Date.now())
        return null
    }
    return createHash('sha256')
      .update('android:' + input.proof)
      .digest('hex')
  }
}

export const liveVipProductIds = (override) => [
  override || 'com.georgicole.thebigeye.vip',
  ...[1849, 1699, 1549, 1399, 1249, 1099, 949, 799, 649, 499].map(
    (tier) => 'com.georgicole.thebigeye.vip.upgrade' + tier
  ),
  vipTrialProductId,
]

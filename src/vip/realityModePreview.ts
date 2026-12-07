import { Capacitor } from '@capacitor/core'
import { NativePurchases, PURCHASE_TYPE, type Transaction } from '@capgo/native-purchases'
import type { GameHistoryEvent } from '../types'
import { getBackendConfig, isPlayerSignInConfigured } from '../services/backend/config'
import { withBackendAuthLock } from '../services/backend/supabaseTransport'
import { IS_MOBILE_DEV_BUILD } from '../config/buildTarget'
import { configureNativePurchaseLifecycle } from './nativePurchaseLifecycle'
import { REALITY_MODE_PREVIEW } from './vipConfig'

const endpoint = 'reality-mode-preview'
const productIdentifier = REALITY_MODE_PREVIEW.appleProductId

type PreviewStatusResponse = { expiresAt: string | null; serverNow: number }
export type RealityPreviewClaim = {
  expiresAt: number
  wallDeadline: number
  monotonicDeadline: number
}

export function hasCompletedPreviewEviction(
  history: readonly GameHistoryEvent[] | undefined,
  playerId: string
): boolean {
  return (
    history?.some(
      (event) =>
        event.type === 'seasonExit' &&
        event.data.playerId === playerId &&
        typeof event.data.exitMethod === 'string' &&
        event.data.exitMethod !== 'selfEviction'
    ) ?? false
  )
}

export function readRealityPreviewClaim(result: PreviewStatusResponse): RealityPreviewClaim | null {
  if (!result.expiresAt) return null
  const expiresAt = Date.parse(result.expiresAt)
  if (!Number.isFinite(expiresAt) || !Number.isFinite(result.serverNow)) {
    throw new Error('Invalid preview expiry.')
  }
  const remaining = Math.max(0, expiresAt - result.serverNow)
  return {
    expiresAt,
    wallDeadline: Date.now() + remaining,
    monotonicDeadline: performance.now() + remaining,
  }
}

export function remainingPreviewTime(claim: RealityPreviewClaim): number {
  return Math.max(
    0,
    Math.min(claim.wallDeadline - Date.now(), claim.monotonicDeadline - performance.now())
  )
}

export function getRealityPreviewPlatform() {
  if (IS_MOBILE_DEV_BUILD || !isPlayerSignInConfigured()) return null
  const platform = Capacitor.getPlatform()
  return platform === 'ios' || platform === 'android' ? platform : null
}

export async function fetchRealityPreviewAvailability(): Promise<boolean> {
  const platform = getRealityPreviewPlatform()
  const config = getBackendConfig()
  if (!platform || !config) return false
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 8000)
  try {
    const response = await fetch(`${config.url}/functions/v1/${endpoint}`, {
      method: 'POST',
      headers: { apikey: config.key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'availability', platform }),
      signal: controller.signal,
    })
    return response.ok && (await response.json()).available === true
  } finally {
    clearTimeout(timeout)
  }
}

function requestPreview(action: 'status' | 'claim', accountId: string, signedTransaction?: string) {
  return withBackendAuthLock('player_account', async (client) => {
    const platform = getRealityPreviewPlatform()
    const {
      data: { session },
      error: sessionError,
    } = await client.auth.getSession()
    if (!platform || sessionError || session?.user.id !== accountId)
      throw new Error('Sign in again to continue.')
    const { data, error } = await client.functions.invoke<PreviewStatusResponse>(endpoint, {
      headers: { Authorization: `Bearer ${session.access_token}` },
      body: { action, platform, signedTransaction },
    })
    if (!data || error) throw new Error('The preview service could not be reached.')
    return readRealityPreviewClaim(data)
  })
}

function isApplePreviewTransaction(
  transaction: Transaction,
  accountId: string
): transaction is Transaction & { jwsRepresentation: string } {
  return (
    transaction.productIdentifier === productIdentifier &&
    transaction.appAccountToken?.toLowerCase() === accountId.toLowerCase() &&
    !transaction.revocationDate &&
    Boolean(transaction.jwsRepresentation)
  )
}

async function findApplePreview(accountId: string) {
  await configureNativePurchaseLifecycle()
  const { purchases } = await NativePurchases.getPurchases({
    productType: PURCHASE_TYPE.INAPP,
    onlyCurrentEntitlements: true,
  })
  return purchases.find((transaction): transaction is Transaction & { jwsRepresentation: string } =>
    isApplePreviewTransaction(transaction, accountId)
  )
}

async function redeemApplePreview(
  transaction: Transaction & { jwsRepresentation: string },
  accountId: string
) {
  const claim = await requestPreview('claim', accountId, transaction.jwsRepresentation)
  if (claim) {
    // StoreKit may already have finished a restored transaction.
    await NativePurchases.finishTransaction({ transactionId: transaction.transactionId }).catch(
      () => undefined
    )
  }
  return claim
}

export async function restoreRealityPreview(accountId: string) {
  const existing = await requestPreview('status', accountId)
  if (existing || getRealityPreviewPlatform() !== 'ios') return existing
  const transaction = await findApplePreview(accountId)
  return transaction ? redeemApplePreview(transaction, accountId) : null
}

export async function claimRealityPreview(accountId: string) {
  const platform = getRealityPreviewPlatform()
  if (!platform) throw new Error('The preview is not available on this platform.')
  const existing = await restoreRealityPreview(accountId)
  if (existing) return existing
  if (platform === 'android') return requestPreview('claim', accountId)

  const { products } = await NativePurchases.getProducts({
    productIdentifiers: [productIdentifier],
    productType: PURCHASE_TYPE.INAPP,
  })
  if (
    !products.some((product) => product.identifier === productIdentifier && product.price === 0)
  ) {
    throw new Error('The free App Store trial is not available.')
  }
  const transaction = await NativePurchases.purchaseProduct({
    productIdentifier,
    productType: PURCHASE_TYPE.INAPP,
    appAccountToken: accountId,
    isConsumable: false,
    autoAcknowledgePurchases: false,
  })
  if (!isApplePreviewTransaction(transaction, accountId))
    throw new Error('The App Store trial is not complete.')
  return redeemApplePreview(transaction, accountId)
}

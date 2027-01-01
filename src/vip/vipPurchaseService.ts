import { Capacitor } from '@capacitor/core'
import {
  NativePurchases,
  PURCHASE_TYPE,
  type Product,
  type Transaction,
} from '@capgo/native-purchases'
import {
  STORE_PRODUCT_CATALOG,
  getStoreProductDefinition,
  type StoreEntitlementKey,
  type StoreProductDefinition,
  type StoreProductKey,
} from './vipConfig'
import {
  createEmptyStoreEntitlements,
  loadCachedVipEntitlement,
  saveLocalWebStoreEntitlement,
  type StoreEntitlements,
} from './vipStorage'
import {
  getVipBillingProductId,
  isVipBillingProductId,
  resolveVipUpgradeOffer,
  VIP_BASE_PRICE_CENTS,
  VIP_STANDALONE_NOMINAL_PRICE_CENTS,
} from './vipUpgrade'
import { TEMPORARY_STORE_UNLOCKS_ENABLED } from './effectiveEntitlements'
import { IS_MOBILE_DEV_BUILD } from '../config/buildTarget'
import { LOCAL_WEB_STORE_SANDBOX } from '../config/localWebStoreSandbox'
import { configureNativePurchaseLifecycle } from './nativePurchaseLifecycle'
import { withNativeBilling } from './nativeBillingQueue'

export interface StoreProduct {
  key: StoreProductKey
  productId: string
  title: string
  description: string
  price: string
}

export interface VipStoreSnapshot {
  billingAvailable: boolean
  isActive: boolean
  entitlements: StoreEntitlements
  products: Partial<Record<StoreProductKey, StoreProduct>>
  verifiedAt: string | null
}

function loadLocalWebStoreSnapshot(): VipStoreSnapshot {
  const { isActive, entitlements, lastVerifiedAt } = loadCachedVipEntitlement()
  const upgrade = resolveVipUpgradeOffer(entitlements)
  const formatPrice = new Intl.NumberFormat('en-IE', { style: 'currency', currency: 'EUR' })
  const products: Partial<Record<StoreProductKey, StoreProduct>> = {}
  for (const definition of STORE_PRODUCT_CATALOG) {
    if (!definition.availableInRelease) continue
    const { key, title, description } = definition
    const priceCents =
      key === 'vip'
        ? (upgrade?.tier.priceCents ?? VIP_BASE_PRICE_CENTS)
        : VIP_STANDALONE_NOMINAL_PRICE_CENTS[key]
    products[key] = {
      key,
      title,
      description,
      productId: key === 'vip' ? getVipBillingProductId(entitlements) : definition.productId,
      price: priceCents == null ? 'Test price' : formatPrice.format(priceCents / 100),
    }
  }
  return { billingAvailable: true, isActive, entitlements, products, verifiedAt: lastVerifiedAt }
}

function toStoreProduct(
  product: Product,
  definition: StoreProductDefinition,
  productId = definition.productId
): StoreProduct {
  return {
    key: definition.key,
    productId,
    title: definition.key === 'vip' ? definition.title : product.title || definition.title,
    description:
      definition.key === 'vip'
        ? definition.description
        : product.description || definition.description,
    price: product.priceString,
  }
}

function productMatchesIdentifier(product: Product, productId: string): boolean {
  return product.identifier === productId || product.planIdentifier === productId
}

export function isOwnedStoreTransaction(
  transaction: Transaction,
  productKey: StoreProductKey,
  platform: string = Capacitor.getPlatform()
): boolean {
  const definition = getStoreProductDefinition(productKey)
  if (
    productKey === 'vip'
      ? !isVipBillingProductId(transaction.productIdentifier)
      : transaction.productIdentifier !== definition.productId
  ) {
    return false
  }

  if (platform === 'android') {
    const isCompleted =
      transaction.purchaseState === '1' || transaction.purchaseState === 'PURCHASED'
    return isCompleted && transaction.isAcknowledged === true
  }

  if (transaction.revocationDate || transaction.subscriptionState === 'revoked') return false
  // getPurchases({ onlyCurrentEntitlements: true }) scopes iOS results to
  // currently owned non-consumables. Some StoreKit versions omit isActive for IAP.
  return transaction.isActive !== false
}

export function isActiveVipTransaction(
  transaction: Transaction,
  platform: string = Capacitor.getPlatform()
): boolean {
  return isOwnedStoreTransaction(transaction, 'vip', platform)
}

function isNativeBillingPlatform(): boolean {
  return (
    Capacitor.isNativePlatform() &&
    (Capacitor.getPlatform() === 'android' || Capacitor.getPlatform() === 'ios')
  )
}

export type LiveVipPurchaseProof = {
  platform: 'ios' | 'android'
  productId: string
  proof: string
}

/** Read the same current StoreKit/Play ownership that powers the Marketplace. */
export async function getLiveVipPurchaseProof(): Promise<LiveVipPurchaseProof | null> {
  const platform = Capacitor.getPlatform()
  if (!isNativeBillingPlatform() || (platform !== 'ios' && platform !== 'android')) return null
  const { purchases } = await withNativeBilling(
    () =>
      NativePurchases.getPurchases({
        productType: PURCHASE_TYPE.INAPP,
        onlyCurrentEntitlements: true,
      }),
    { retryDisconnected: true }
  )
  for (const purchase of purchases) {
    if (!isActiveVipTransaction(purchase, platform)) continue
    const proof = platform === 'ios' ? purchase.jwsRepresentation : purchase.purchaseToken
    if (proof) return { platform, productId: purchase.productIdentifier, proof }
  }
  return null
}

async function loadProducts(
  entitlements: StoreEntitlements
): Promise<Partial<Record<StoreProductKey, StoreProduct>>> {
  const releasedProducts = STORE_PRODUCT_CATALOG.filter(
    (definition) => definition.availableInRelease
  )
  const vipBillingProductId = getVipBillingProductId(entitlements)
  const requestedProductIds = releasedProducts.map((definition) =>
    definition.key === 'vip' ? vipBillingProductId : definition.productId
  )
  const { products } = await withNativeBilling(
    () =>
      NativePurchases.getProducts({
        productIdentifiers: requestedProductIds,
        productType: PURCHASE_TYPE.INAPP,
      }),
    { retryDisconnected: true }
  )
  const catalog: Partial<Record<StoreProductKey, StoreProduct>> = {}
  for (const definition of releasedProducts) {
    const productId = definition.key === 'vip' ? vipBillingProductId : definition.productId
    const product = products.find((candidate) => productMatchesIdentifier(candidate, productId))
    if (product) catalog[definition.key] = toStoreProduct(product, definition, productId)
  }
  return catalog
}

function ownershipFromTransactions(purchases: Transaction[]): {
  isActive: boolean
  entitlements: StoreEntitlements
} {
  const entitlements = createEmptyStoreEntitlements()
  let isActive = false

  for (const definition of STORE_PRODUCT_CATALOG) {
    const owned = purchases.some((purchase) => isOwnedStoreTransaction(purchase, definition.key))
    if (definition.key === 'vip') {
      isActive = owned
    } else if (definition.entitlement) {
      entitlements[definition.entitlement] = owned
    }
  }

  return { isActive, entitlements }
}

async function loadOwnership(): Promise<{
  isActive: boolean
  entitlements: StoreEntitlements
}> {
  const { purchases } = await withNativeBilling(
    () =>
      NativePurchases.getPurchases({
        productType: PURCHASE_TYPE.INAPP,
        onlyCurrentEntitlements: true,
      }),
    { retryDisconnected: true }
  )
  return ownershipFromTransactions(purchases)
}

function permanentProductForTransaction(
  transaction: Transaction
): StoreProductDefinition | undefined {
  return STORE_PRODUCT_CATALOG.find((definition) =>
    definition.key === 'vip'
      ? isVipBillingProductId(transaction.productIdentifier)
      : definition.productId === transaction.productIdentifier
  )
}

async function finishPermanentPurchase(transaction: Transaction): Promise<boolean> {
  const definition = permanentProductForTransaction(transaction)
  if (!definition || !transaction.transactionId?.trim()) return false
  if (
    transaction.revocationDate ||
    transaction.subscriptionState === 'revoked' ||
    transaction.isActive === false
  )
    return false
  if (Capacitor.getPlatform() === 'android') {
    if (
      (transaction.purchaseState !== '1' && transaction.purchaseState !== 'PURCHASED') ||
      !transaction.purchaseToken
    )
      return false
    if (!transaction.isAcknowledged)
      await withNativeBilling(() =>
        NativePurchases.acknowledgePurchase({ purchaseToken: transaction.purchaseToken! })
      )
  } else {
    await NativePurchases.finishTransaction({ transactionId: transaction.transactionId })
  }
  return true
}

async function finishUnfinishedPermanentPurchases(): Promise<void> {
  // All permanent products are one-time purchases. Android's unfinished helper
  // also queries subscriptions and can fail an otherwise valid in-app catalog.
  const transactions =
    Capacitor.getPlatform() === 'android'
      ? (
          await withNativeBilling(
            () => NativePurchases.getPurchases({ productType: PURCHASE_TYPE.INAPP }),
            { retryDisconnected: true }
          )
        ).purchases
      : (await NativePurchases.getUnfinishedTransactions()).transactions
  for (const transaction of transactions) await finishPermanentPurchase(transaction)
}

export async function loadVipStoreSnapshot(options?: {
  restore?: boolean
}): Promise<VipStoreSnapshot> {
  if (LOCAL_WEB_STORE_SANDBOX) return loadLocalWebStoreSnapshot()
  const verifiedAt = new Date().toISOString()

  // A locally installed mobile-dev build deliberately does not contact StoreKit
  // or Google Play. Raw ownership stays false; the effective entitlement layer
  // supplies developer access without pretending a purchase occurred.
  if (IS_MOBILE_DEV_BUILD) {
    return {
      billingAvailable: false,
      isActive: false,
      entitlements: createEmptyStoreEntitlements(),
      products: {},
      verifiedAt,
    }
  }

  if (!isNativeBillingPlatform()) {
    return {
      billingAvailable: false,
      isActive: TEMPORARY_STORE_UNLOCKS_ENABLED,
      entitlements: createEmptyStoreEntitlements(),
      products: {},
      verifiedAt,
    }
  }

  const cachedSnapshot = (): VipStoreSnapshot => {
    const cached = loadCachedVipEntitlement()
    return {
      billingAvailable: false,
      isActive: cached.isActive,
      entitlements: cached.entitlements,
      products: {},
      verifiedAt: cached.lastVerifiedAt,
    }
  }
  // Store unavailability is not a verified revocation of a permanent purchase.
  // Avoid querying billing offline and preserve the original verification time.
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return cachedSnapshot()

  const { isBillingSupported } = await withNativeBilling(() => NativePurchases.isBillingSupported())
  if (!isBillingSupported) {
    return cachedSnapshot()
  }

  await configureNativePurchaseLifecycle()
  // Google Play ownership is restored by the INAPP query and acknowledgment
  // below. The Android restore helper starts queries before its promise settles.
  if (options?.restore && Capacitor.getPlatform() !== 'android')
    await NativePurchases.restorePurchases()
  // Manual native finishing protects consumables. Permanent unlocks remain
  // restorable, so acknowledge their completed transactions before ownership refresh.
  await finishUnfinishedPermanentPurchases()
  const ownership = await loadOwnership()
  const products = await loadProducts(ownership.entitlements)
  return {
    billingAvailable: true,
    ...ownership,
    products,
    verifiedAt,
  }
}

export async function purchaseStoreProduct(productKey: StoreProductKey): Promise<VipStoreSnapshot> {
  if (LOCAL_WEB_STORE_SANDBOX) {
    const definition = getStoreProductDefinition(productKey)
    if (!definition.availableInRelease) throw new Error('This product is unavailable.')
    const owned = loadCachedVipEntitlement()
    if (owned.isActive || (definition.entitlement && owned.entitlements[definition.entitlement])) {
      return loadLocalWebStoreSnapshot()
    }
    if (definition.entitlement) owned.entitlements[definition.entitlement] = true
    else owned.isActive = true
    owned.lastVerifiedAt = new Date().toISOString()
    saveLocalWebStoreEntitlement(owned)
    return loadLocalWebStoreSnapshot()
  }
  if (IS_MOBILE_DEV_BUILD) {
    throw new Error('Purchases are disabled in the mobile developer build.')
  }
  if (!isNativeBillingPlatform()) {
    throw new Error('Purchases are only available in the iOS and Android app.')
  }

  await configureNativePurchaseLifecycle()

  const definition = getStoreProductDefinition(productKey)
  if (!definition.availableInRelease) {
    throw new Error('This product is not available in the current release.')
  }
  const billingProductId =
    productKey === 'vip'
      ? getVipBillingProductId((await loadOwnership()).entitlements)
      : definition.productId
  const transaction = await withNativeBilling(() =>
    NativePurchases.purchaseProduct({
      productIdentifier: billingProductId,
      productType: PURCHASE_TYPE.INAPP,
      isConsumable: false,
      autoAcknowledgePurchases: false,
    })
  )

  // Check payment state before manual acknowledgment. Consumable transactions
  // never reach this permanent-entitlement path.
  let finished = false
  if (
    transaction.productIdentifier === billingProductId &&
    (Capacitor.getPlatform() !== 'android' ||
      transaction.purchaseState === '1' ||
      transaction.purchaseState === 'PURCHASED')
  ) {
    finished = await finishPermanentPurchase(transaction)
  }

  if (
    transaction.productIdentifier !== billingProductId ||
    !finished ||
    !isOwnedStoreTransaction(
      Capacitor.getPlatform() === 'android'
        ? { ...transaction, isAcknowledged: true }
        : transaction,
      productKey
    )
  ) {
    const pending =
      transaction.productIdentifier === billingProductId &&
      Capacitor.getPlatform() === 'android' &&
      (transaction.purchaseState === '2' || transaction.purchaseState === 'PENDING')
    throw new Error(
      pending
        ? 'Your purchase is pending. It will unlock after the store confirms payment.'
        : 'The store did not return this purchase as owned yet. Try Restore Purchases in a moment.'
    )
  }

  return loadVipStoreSnapshot()
}

export function hasStoreEntitlement(
  snapshot: Pick<VipStoreSnapshot, 'isActive' | 'entitlements'>,
  entitlement: StoreEntitlementKey
): boolean {
  return snapshot.isActive || snapshot.entitlements[entitlement]
}

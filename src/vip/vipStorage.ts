import { isPracticeDayRuntime } from '../onboarding/practiceDayRuntime'
import type { StoreEntitlementKey } from './vipConfig'
import { getSeasonLaunchIntent } from '../modes/seasonLaunchIntent'
import { hasEffectiveStoreEntitlement, isEffectiveVipActive } from './effectiveEntitlements'
import { LOCAL_WEB_STORE_SANDBOX } from '../config/localWebStoreSandbox'

const VIP_STORAGE_KEY = 'bbmobilenew:vip:v2'
const LOCAL_WEB_STORE_KEY = 'bbmobilenew:qa-web-store:v1'

export interface StoreEntitlements {
  survivalMode: boolean
  publicMode: boolean
  tribunalHouse: boolean
  dramaMode: boolean
  cupidArrow: boolean
  voxPopuli: boolean
  premiumChallenges: boolean
  noAds: boolean
}

export interface PersistedVipEntitlement {
  isActive: boolean
  entitlements: StoreEntitlements
  lastVerifiedAt: string | null
}

export function createEmptyStoreEntitlements(): StoreEntitlements {
  return {
    survivalMode: false,
    publicMode: false,
    tribunalHouse: false,
    dramaMode: false,
    cupidArrow: false,
    voxPopuli: false,
    premiumChallenges: false,
    noAds: false,
  }
}

function normalizeEntitlements(raw: unknown): StoreEntitlements {
  const value =
    raw && typeof raw === 'object' ? (raw as Partial<Record<StoreEntitlementKey, unknown>>) : {}
  return {
    survivalMode: value.survivalMode === true,
    publicMode: value.publicMode === true,
    tribunalHouse: value.tribunalHouse === true,
    dramaMode: value.dramaMode === true,
    cupidArrow: value.cupidArrow === true,
    voxPopuli: value.voxPopuli === true,
    premiumChallenges: value.premiumChallenges === true,
    noAds: value.noAds === true,
  }
}

export function loadCachedVipEntitlement(): PersistedVipEntitlement {
  try {
    const raw = isPracticeDayRuntime
      ? null
      : localStorage.getItem(LOCAL_WEB_STORE_SANDBOX ? LOCAL_WEB_STORE_KEY : VIP_STORAGE_KEY)
    if (!raw) {
      return {
        isActive: false,
        entitlements: createEmptyStoreEntitlements(),
        lastVerifiedAt: null,
      }
    }
    const parsed = JSON.parse(raw) as Partial<PersistedVipEntitlement>
    return {
      // Every store item is a permanent non-consumable. Ownership remains
      // available offline and is reconciled on the next successful store refresh.
      isActive: parsed.isActive === true,
      entitlements: normalizeEntitlements(parsed.entitlements),
      lastVerifiedAt: typeof parsed.lastVerifiedAt === 'string' ? parsed.lastVerifiedAt : null,
    }
  } catch {
    return {
      isActive: false,
      entitlements: createEmptyStoreEntitlements(),
      lastVerifiedAt: null,
    }
  }
}

export function saveCachedVipEntitlement(value: PersistedVipEntitlement): void {
  if (LOCAL_WEB_STORE_SANDBOX) return
  try {
    localStorage.setItem(VIP_STORAGE_KEY, JSON.stringify(value))
  } catch {
    // Storage may be unavailable in private browsing. Native refresh still works.
  }
}

export function saveLocalWebStoreEntitlement(value: PersistedVipEntitlement): void {
  if (!LOCAL_WEB_STORE_SANDBOX) throw new Error('The local store sandbox is disabled.')
  localStorage.setItem(LOCAL_WEB_STORE_KEY, JSON.stringify(value))
}

export function resetLocalWebStoreEntitlements(): void {
  if (!LOCAL_WEB_STORE_SANDBOX) throw new Error('The local store sandbox is disabled.')
  localStorage.removeItem(LOCAL_WEB_STORE_KEY)
}

export function hasCachedVipAccess(): boolean {
  return isEffectiveVipActive(loadCachedVipEntitlement())
}

export function hasCachedStoreAccess(entitlement: StoreEntitlementKey): boolean {
  // Valentine's Day and Season 14 are built-in Classic Cupid events rather than
  // paid-expansion launches. During Classic construction, let the scheduler
  // evaluate those two automatic rules even when Cupid's menu entitlement is absent.
  if (entitlement === 'cupidArrow' && getSeasonLaunchIntent() === 'classic') return true

  return hasEffectiveStoreEntitlement(loadCachedVipEntitlement(), entitlement)
}

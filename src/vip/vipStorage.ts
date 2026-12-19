import { isPracticeDayRuntime } from '../onboarding/practiceDayRuntime'
import type { StoreEntitlementKey } from './vipConfig'
import { getSeasonLaunchIntent } from '../modes/seasonLaunchIntent'
import { hasEffectiveStoreEntitlement, isEffectiveVipActive } from './effectiveEntitlements'

const VIP_STORAGE_KEY = 'bbmobilenew:vip:v2'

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
  /** Permanent purchase ownership; false for the expiring Play tester grant. */
  isPermanentVipOwned?: boolean
  /** ISO expiry of the separate 90-day Google Play tester product. */
  vipTrialExpiresAt?: string | null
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
    const raw = isPracticeDayRuntime ? null : localStorage.getItem(VIP_STORAGE_KEY)
    if (!raw) {
      return {
        isActive: false,
        isPermanentVipOwned: false,
        vipTrialExpiresAt: null,
        entitlements: createEmptyStoreEntitlements(),
        lastVerifiedAt: null,
      }
    }
    const parsed = JSON.parse(raw) as Partial<PersistedVipEntitlement>
    // Older cache entries only knew about permanent purchases, so retain their
    // access. New entries carry explicit ownership markers and time out grants.
    const hasTrialMetadata =
      typeof parsed.isPermanentVipOwned === 'boolean' || 'vipTrialExpiresAt' in parsed
    const isPermanentVipOwned = hasTrialMetadata
      ? parsed.isPermanentVipOwned === true
      : parsed.isActive === true
    const vipTrialExpiresAt =
      typeof parsed.vipTrialExpiresAt === 'string' ? parsed.vipTrialExpiresAt : null
    const trialExpiry = vipTrialExpiresAt ? Date.parse(vipTrialExpiresAt) : Number.NaN
    const hasActiveTrial = Number.isFinite(trialExpiry) && trialExpiry > Date.now()
    return {
      isActive: isPermanentVipOwned || hasActiveTrial,
      isPermanentVipOwned,
      vipTrialExpiresAt,
      entitlements: normalizeEntitlements(parsed.entitlements),
      lastVerifiedAt: typeof parsed.lastVerifiedAt === 'string' ? parsed.lastVerifiedAt : null,
    }
  } catch {
    return {
      isActive: false,
      isPermanentVipOwned: false,
      vipTrialExpiresAt: null,
      entitlements: createEmptyStoreEntitlements(),
      lastVerifiedAt: null,
    }
  }
}

export function saveCachedVipEntitlement(value: PersistedVipEntitlement): void {
  try {
    localStorage.setItem(VIP_STORAGE_KEY, JSON.stringify(value))
  } catch {
    // Storage may be unavailable in private browsing. Native refresh still works.
  }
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

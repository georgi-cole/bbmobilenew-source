import type { StoreEntitlementKey } from './vipConfig'
import { IS_ADMIN_BUILD, IS_MOBILE_DEV_BUILD } from '../config/buildTarget'
import { LOCAL_WEB_STORE_SANDBOX } from '../config/localWebStoreSandbox'

export interface VipEntitlementStateLike {
  isActive?: boolean
  debugUnlocked?: boolean
  entitlements?: Partial<Record<StoreEntitlementKey, boolean>>
  realityModePreviewActive?: boolean
}

/**
 * Development-only entitlement bypass. The dedicated mobile-dev target uses
 * production gameplay choreography while treating every paid entitlement as
 * available. Store-release validation rejects this target and the legacy env
 * override so it cannot be used by an App Store / Play Store build by accident.
 */
export const TEMPORARY_STORE_UNLOCKS_ENABLED =
  !LOCAL_WEB_STORE_SANDBOX &&
  (IS_ADMIN_BUILD || IS_MOBILE_DEV_BUILD || import.meta.env.VITE_VIP_DEV_ENTITLEMENT === 'true')

export function isEffectiveVipActive(
  vip: VipEntitlementStateLike | undefined,
  temporaryUnlocksEnabled = TEMPORARY_STORE_UNLOCKS_ENABLED
): boolean {
  return temporaryUnlocksEnabled || vip?.debugUnlocked === true || vip?.isActive === true
}

export function hasEffectiveStoreEntitlement(
  vip: VipEntitlementStateLike | undefined,
  entitlement: StoreEntitlementKey,
  temporaryUnlocksEnabled = TEMPORARY_STORE_UNLOCKS_ENABLED
): boolean {
  return (
    isEffectiveVipActive(vip, temporaryUnlocksEnabled) || vip?.entitlements?.[entitlement] === true
  )
}

export function hasEffectiveRealityModeAccess(vip: VipEntitlementStateLike | undefined): boolean {
  return vip?.realityModePreviewActive === true || hasEffectiveStoreEntitlement(vip, 'dramaMode')
}

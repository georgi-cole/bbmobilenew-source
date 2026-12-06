import type { AdMobRevenueData } from '@capacitor-community/admob'
import { canUseOptionalFeature } from '../../safety/playerSafety'
import {
  trackBackendProductEvent,
  type EventProperties,
} from '../liveOps/productTelemetry'

export const AD_REVENUE_EVENT = 'ad_revenue_paid'

export function adRevenueTrackingEnabled(): boolean {
  return (
    import.meta.env.VITE_AD_REVENUE_ANALYTICS_ENABLED === 'true' &&
    import.meta.env.VITE_APP_ENVIRONMENT === 'production' &&
    import.meta.env.VITE_BUILD_TARGET === 'release' &&
    !import.meta.env.DEV &&
    !['test', 'admin', 'betrayals-qa'].includes(import.meta.env.MODE) &&
    canUseOptionalFeature('analytics')
  )
}

/** Accept only bounded monetary metadata, never native impression IDs or ad unit IDs. */
export function sanitizeAdRevenueProperties(input: EventProperties): EventProperties | null {
  const { ad_format, ad_placement, value_micros, currency, precision } = input
  if (
    (ad_format !== 'rewarded' && ad_format !== 'interstitial') ||
    typeof ad_placement !== 'string' ||
    !/^[a-z][a-z0-9_]{0,63}$/.test(ad_placement) ||
    typeof value_micros !== 'number' ||
    !Number.isSafeInteger(value_micros) ||
    value_micros < 0 ||
    typeof currency !== 'string' ||
    !/^[A-Z]{3}$/.test(currency) ||
    typeof precision !== 'number' ||
    !Number.isInteger(precision) ||
    precision < 0 ||
    precision > 3
  )
    return null
  return { ad_format, ad_placement, value_micros, currency, precision }
}

/** Each native full-screen request can produce at most one observed paid impression. */
export function createAdRevenueReporter(options: {
  adId: string
  format: 'rewarded' | 'interstitial'
  placement: string
  isCurrent: () => boolean
}): (data: AdMobRevenueData) => void {
  let recorded = false
  return (data) => {
    try {
      if (
        recorded ||
        !adRevenueTrackingEnabled() ||
        !options.isCurrent() ||
        data.adUnitId !== options.adId
      )
        return
      const properties = sanitizeAdRevenueProperties({
        ad_format: options.format,
        ad_placement: options.placement,
        value_micros: data.valueMicros,
        currency: data.currencyCode,
        precision: data.precision,
      })
      if (!properties) return
      recorded = true
      // Revenue belongs to the installation's analytics identity, not a local game profile.
      trackBackendProductEvent(AD_REVENUE_EVENT, properties, null)
    } catch {
      // Reporting is best effort; never affect a reward or an ad lifecycle.
    }
  }
}

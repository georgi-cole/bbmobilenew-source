/**
 * adsSlice — Redux state for ad-gate logic.
 *
 * Persisted to localStorage so daily limits and No Ads Pack ownership survive
 * page reloads. Uses the same simple load/save pattern as settingsSlice.
 */

import { createAction, createSlice, type PayloadAction } from '@reduxjs/toolkit'
import type { RootState } from './store'
import { hasEffectiveStoreEntitlement } from '../vip/effectiveEntitlements'

const STORAGE_KEY = 'bbmobilenew_ads_v1'
const SOCIAL_ENERGY_RECHARGE_PLACEMENT = 'social_energy_recharge'
export const SOCIAL_ENERGY_RECHARGE_DAILY_LIMIT = 5

export const grantSocialEnergyAdReward = createAction<{
  gameId: string
  day: number
  playerId: string
  date: string
}>('ads/grantSocialEnergyAdReward')

export function todayAdDate(): string {
  return new Date().toISOString().slice(0, 10)
}

export function getSocialEnergyRechargeCount(state: AdsState | undefined, date: string): number {
  if (state?.dailyUsage[SOCIAL_ENERGY_RECHARGE_PLACEMENT] !== date) return 0
  // Saves from the once-per-day rule only record the date of the first ad.
  return state.socialEnergyRechargeCount ?? 1
}

export interface AdsState {
  /** True when the user has purchased the No Ads Pack in-game store. */
  hasNoAdsPack: boolean
  /**
   * Map of placement → ISO date-string (YYYY-MM-DD) of the last time that
   * placement was shown. Used to enforce daily limits.
   */
  dailyUsage: Record<string, string>
  /** Completed Social Energy ads on the date stored for that placement. */
  socialEnergyRechargeCount?: number
  /**
   * Automatic commercial beats already handled for this installation.
   * Keys include the game id + in-game day + placement so reloads and
   * re-renders cannot stack the same interstitial.
   */
  automaticBreaks: Record<string, true>
  /**
   * Tracks the last competition where the user finished in last place.
   * Set by the adsMiddleware as a transient marker. Retry UI now lives in the
   * competition scoreboard/results flow, and GameScreen clears this legacy flag.
   */
  lastCompLastPlaceType: 'loh' | 'pos' | null
}

const DEFAULT_ADS_STATE: AdsState = {
  hasNoAdsPack: false,
  dailyUsage: {},
  automaticBreaks: {},
  lastCompLastPlaceType: null,
}

// ── Persistence helpers ───────────────────────────────────────────────────

export function loadAdsState(): AdsState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return DEFAULT_ADS_STATE
    const parsed = JSON.parse(raw) as Partial<AdsState>
    return {
      hasNoAdsPack: typeof parsed.hasNoAdsPack === 'boolean' ? parsed.hasNoAdsPack : false,
      dailyUsage:
        parsed.dailyUsage && typeof parsed.dailyUsage === 'object' ? parsed.dailyUsage : {},
      ...(typeof parsed.socialEnergyRechargeCount === 'number' &&
      Number.isInteger(parsed.socialEnergyRechargeCount) &&
      parsed.socialEnergyRechargeCount >= 1
        ? { socialEnergyRechargeCount: parsed.socialEnergyRechargeCount }
        : {}),
      automaticBreaks:
        parsed.automaticBreaks && typeof parsed.automaticBreaks === 'object'
          ? (parsed.automaticBreaks as Record<string, true>)
          : {},
      // lastCompLastPlaceType is transient — never persist across page reloads.
      lastCompLastPlaceType: null,
    }
  } catch {
    return DEFAULT_ADS_STATE
  }
}

export function saveAdsState(state: AdsState): void {
  try {
    const persistedState = {
      hasNoAdsPack: state.hasNoAdsPack,
      dailyUsage: state.dailyUsage,
      socialEnergyRechargeCount: state.socialEnergyRechargeCount,
      automaticBreaks: state.automaticBreaks,
    }
    localStorage.setItem(STORAGE_KEY, JSON.stringify(persistedState))
  } catch {
    // ignore (e.g. private browsing quota)
  }
}

// ── Slice ─────────────────────────────────────────────────────────────────

const adsSlice = createSlice({
  name: 'ads',
  initialState: DEFAULT_ADS_STATE as AdsState,
  reducers: {
    /**
     * Grant or revoke the No Ads Pack for the user.
     * Automatic interstitials will be suppressed while this is true.
     * Optional rewarded ads remain available regardless.
     */
    setNoAdsPack(state, action: PayloadAction<boolean>) {
      state.hasNoAdsPack = action.payload
    },

    /**
     * Record that a placement was shown today.
     * Stores today's ISO date string (YYYY-MM-DD) for the given placement key.
     */
    recordAdShown(state, action: PayloadAction<string>) {
      state.dailyUsage[action.payload] = todayAdDate()
    },

    /** Clear all daily usage records (e.g. at day boundary or for testing). */
    resetDailyUsage(state) {
      state.dailyUsage = {}
      delete state.socialEnergyRechargeCount
    },

    /**
     * Mark one automatic commercial beat as handled. The bounded ledger
     * prevents reload/re-render duplicates without growing forever.
     */
    recordAutomaticBreakHandled(state, action: PayloadAction<string>) {
      state.automaticBreaks[action.payload] = true
      const keys = Object.keys(state.automaticBreaks)
      if (keys.length > 160) {
        for (const key of keys.slice(0, keys.length - 160)) {
          delete state.automaticBreaks[key]
        }
      }
    },

    /** Record that the user finished last in a competition (LOH or POS). */
    recordLastCompLastPlace(state, action: PayloadAction<'loh' | 'pos'>) {
      state.lastCompLastPlaceType = action.payload
    },

    /** Clear the transient last-competition last-place record. */
    clearLastCompLastPlace(state) {
      state.lastCompLastPlaceType = null
    },
  },
  extraReducers: (builder) => {
    builder.addCase(grantSocialEnergyAdReward, (state, { payload }) => {
      state.socialEnergyRechargeCount = getSocialEnergyRechargeCount(state, payload.date) + 1
      state.dailyUsage[SOCIAL_ENERGY_RECHARGE_PLACEMENT] = payload.date
    })
  },
})

export const {
  setNoAdsPack,
  recordAdShown,
  resetDailyUsage,
  recordAutomaticBreakHandled,
  recordLastCompLastPlace,
  clearLastCompLastPlace,
} = adsSlice.actions

export const selectAdsState = (state: RootState) => state.ads
export const selectHasNoAdsPack = (state: RootState) =>
  (state.ads?.hasNoAdsPack ?? false) || hasEffectiveStoreEntitlement(state.vip, 'noAds')

export default adsSlice.reducer

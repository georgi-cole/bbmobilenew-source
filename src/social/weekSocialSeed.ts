/** Browser dispatch adapter for the shared deterministic day-start rules. */
import { applyWeekSeedBatch } from './socialSlice'
import { getEffectiveSocialMode } from './socialMode'
import { getSocialRuntimeConfig } from './socialRuntimeConfig'
import { prepareWeekSeedBatch, type WeekSeedState } from './weekSocialSeedCore'

export {
  buildWeekSeedBatch,
  getAmbientRelationshipDelta,
  getRelationshipContinuityDelta,
} from './weekSocialSeedCore'

interface StoreAPI {
  dispatch: (action: unknown) => unknown
  getState: () => unknown
}

export function seedWeekRelationships(store: StoreAPI): void {
  const state = store.getState() as WeekSeedState
  const batch = prepareWeekSeedBatch(state, {
    dramaMode: getEffectiveSocialMode(state) === 'drama',
    familyGroups: getSocialRuntimeConfig().familyGroups,
  })
  if (batch) store.dispatch(applyWeekSeedBatch(batch))
}

/**
 * SocialInfluence — nomination/veto bias computation and influence update events.
 *
 * Public API:
 *   initInfluence(store)                                   — wire Redux store
 *   computeNomBias(actorId, nominatedId, state)            → number (−0.15 … 0.15)
 *   computeVetoBias(vetoHolderId, nomineeId, state)        → number (−0.1 … 0.2)
 *   update(actorId, decisionType, eligibleTargets)         — dispatches social/influenceUpdated
 *
 * Debug: window.__socialInfluence exposes { computeNomBias, computeVetoBias } in browsers.
 */

import { computeNomBias, computeVetoBias, type StateForInfluence } from './nominationBias'
export { computeNomBias, computeVetoBias } from './nominationBias'
import { influenceUpdated } from './socialSlice'

// ── Internal store reference ──────────────────────────────────────────────

interface StoreAPI {
  dispatch: (action: unknown) => unknown
  getState: () => unknown
}

let _store: StoreAPI | null = null

/** Provide the Redux store so update() can dispatch influenceUpdated actions. */
export function initInfluence(store: StoreAPI): void {
  _store = store
}

// ── Influence update ──────────────────────────────────────────────────────

/**
 * Compute influence weights for each eligible target and dispatch
 * `social/influenceUpdated` so the Redux store is kept in sync.
 * Has no effect if the store has not been initialised via initInfluence().
 */
export function update(actorId: string, decisionType: string, eligibleTargets: string[]): void {
  if (!_store) return

  const state = _store.getState() as StateForInfluence
  const weights: Record<string, number> = {}

  for (const targetId of eligibleTargets) {
    if (decisionType === 'nomination') {
      weights[targetId] = computeNomBias(actorId, targetId, state)
    } else if (decisionType === 'veto') {
      weights[targetId] = computeVetoBias(actorId, targetId, state)
    } else {
      weights[targetId] = 0
    }
  }

  _store.dispatch(influenceUpdated({ actorId, decisionType, weights }))
}

// ── Debug export ──────────────────────────────────────────────────────────

if (typeof window !== 'undefined') {
  ;(window as unknown as Record<string, unknown>)['__socialInfluence'] = {
    computeNomBias,
    computeVetoBias,
  }
}

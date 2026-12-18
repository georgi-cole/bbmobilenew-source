import type { RealityPromise } from './types'

/** Being told a promise is different from knowing how a secret ballot settled it. */
export function isRealityPromiseOutcomeKnownTo(
  promise: RealityPromise,
  observerId: string
): boolean {
  return (
    promise.scope.privateBallot !== true ||
    promise.scope.resolutionRevealed === true ||
    promise.promisorId === observerId
  )
}

import type { PolicyContext } from './types'
import type { StrategicPlanningRead } from './strategicTypes'
import {
  resolveActorStrategicRead,
  resolveStrategicModeContext,
  type StrategicGameRead,
} from './strategicModeContext'

export type { StrategicPlanningRead } from './strategicTypes'

/** Read-only adapter. Live preference changes require a separate explicit opt-in. */
export function withStrategicPlanningContext(
  context: PolicyContext,
  game: StrategicGameRead,
  actorId: string
): PolicyContext & { strategicContext: StrategicPlanningRead } {
  return {
    ...context,
    strategicContext: {
      rules: resolveStrategicModeContext(game),
      actor: resolveActorStrategicRead(game, actorId),
    },
  }
}

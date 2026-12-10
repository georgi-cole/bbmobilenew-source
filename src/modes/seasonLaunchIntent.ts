import type { SeasonRuleset } from './seasonRulesets'

let activeSeasonLaunchIntent: SeasonRuleset | null = null
let activeWelcomeSeasonId: string | undefined
let activeSeasonLaunchGameId: string | undefined

/**
 * Exposes the user's selected season ruleset only while a new season is being
 * synchronously constructed. This lets reset-time schedulers distinguish a
 * Classic launch from explicit expansion launches without persisting transient
 * menu state into saves.
 */
export function withSeasonLaunchIntent<T>(
  ruleset: SeasonRuleset,
  launch: () => T,
  welcomeSeasonId?: string,
  gameId?: string
): T {
  const previousIntent = activeSeasonLaunchIntent
  const previousWelcomeSeasonId = activeWelcomeSeasonId
  const previousGameId = activeSeasonLaunchGameId
  activeSeasonLaunchIntent = ruleset
  activeWelcomeSeasonId = welcomeSeasonId
  activeSeasonLaunchGameId = gameId
  try {
    return launch()
  } finally {
    activeSeasonLaunchIntent = previousIntent
    activeWelcomeSeasonId = previousWelcomeSeasonId
    activeSeasonLaunchGameId = previousGameId
  }
}

export function getSeasonLaunchIntent(): SeasonRuleset | null {
  return activeSeasonLaunchIntent
}

export function getWelcomeSeasonId(): string | undefined {
  return activeWelcomeSeasonId
}

/** Preserve an existing run identity without issuing a Classic Reality welcome grant. */
export function getSeasonLaunchGameId(): string | undefined {
  return activeSeasonLaunchGameId
}

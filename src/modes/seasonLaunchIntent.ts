import type { SeasonRuleset } from './seasonRulesets'

let activeSeasonLaunchIntent: SeasonRuleset | null = null
let activeWelcomeSeasonId: string | undefined

/**
 * Exposes the user's selected season ruleset only while a new season is being
 * synchronously constructed. This lets reset-time schedulers distinguish a
 * Classic launch from explicit expansion launches without persisting transient
 * menu state into saves.
 */
export function withSeasonLaunchIntent<T>(
  ruleset: SeasonRuleset,
  launch: () => T,
  welcomeSeasonId?: string
): T {
  const previousIntent = activeSeasonLaunchIntent
  const previousWelcomeSeasonId = activeWelcomeSeasonId
  activeSeasonLaunchIntent = ruleset
  activeWelcomeSeasonId = welcomeSeasonId
  try {
    return launch()
  } finally {
    activeSeasonLaunchIntent = previousIntent
    activeWelcomeSeasonId = previousWelcomeSeasonId
  }
}

export function getSeasonLaunchIntent(): SeasonRuleset | null {
  return activeSeasonLaunchIntent
}

export function getWelcomeSeasonId(): string | undefined {
  return activeWelcomeSeasonId
}

import type { GameCategory } from '../minigames/registryBase'

export const ONLINE_MINIGAME_MAX_BYTES = 2 * 1024 * 1024
export const ONLINE_MINIGAME_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
export const CONTENT_REVISION = /^[a-f0-9]{64}$/

export interface OnlineMinigameAsset {
  revision: string
  bytes: number
}

export interface OnlineMinigame extends OnlineMinigameAsset {
  id: string
  title: string
  description: string
  instructions: string[]
  category: GameCategory
  timeLimitMs: number
  /** Version 1 entries implicitly use score mode. */
  mode?: 'score' | 'standings'
  minPlayers?: number
  maxPlayers?: number
  /** Number of scored rounds, or one round against each other contestant. */
  roundCount?: number | 'opponents'
}

export interface OnlineMinigameCatalog {
  schemaVersion: 1 | 2
  onlineChance: number
  games: OnlineMinigame[]
}

const categories = new Set(['arcade', 'endurance', 'logic', 'trivia'])

export function isOnlineMinigameAsset(value: unknown): value is OnlineMinigameAsset {
  if (!value || typeof value !== 'object') return false
  const asset = value as Partial<OnlineMinigameAsset>
  return (
    typeof asset.revision === 'string' &&
    CONTENT_REVISION.test(asset.revision) &&
    typeof asset.bytes === 'number' &&
    Number.isSafeInteger(asset.bytes) &&
    asset.bytes > 0 &&
    asset.bytes <= ONLINE_MINIGAME_MAX_BYTES
  )
}

function isText(value: unknown, limit: number): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= limit
}

function isOnlineMinigame(value: unknown, version: 1 | 2): value is OnlineMinigame {
  if (!isOnlineMinigameAsset(value)) return false
  const entry = value as Partial<OnlineMinigame>
  return (
    isText(entry.id, 64) &&
    ONLINE_MINIGAME_ID.test(entry.id) &&
    isText(entry.title, 80) &&
    isText(entry.description, 240) &&
    Array.isArray(entry.instructions) &&
    entry.instructions.length > 0 &&
    entry.instructions.length <= 8 &&
    entry.instructions.every((instruction) => isText(instruction, 240)) &&
    entry.category !== undefined &&
    categories.has(entry.category) &&
    typeof entry.timeLimitMs === 'number' &&
    Number.isSafeInteger(entry.timeLimitMs) &&
    entry.timeLimitMs >= 5_000 &&
    entry.timeLimitMs <= 300_000 &&
    (version === 1
      ? entry.mode === undefined &&
        entry.minPlayers === undefined &&
        entry.maxPlayers === undefined &&
        entry.roundCount === undefined
      : (entry.mode === 'score' || entry.mode === 'standings') &&
        typeof entry.minPlayers === 'number' &&
        Number.isSafeInteger(entry.minPlayers) &&
        entry.minPlayers >= 4 &&
        typeof entry.maxPlayers === 'number' &&
        Number.isSafeInteger(entry.maxPlayers) &&
        entry.maxPlayers <= 16 &&
        entry.maxPlayers >= entry.minPlayers &&
        (entry.mode === 'score'
          ? entry.roundCount === undefined
          : entry.roundCount === 'opponents' ||
            (typeof entry.roundCount === 'number' &&
              Number.isSafeInteger(entry.roundCount) &&
              entry.roundCount >= 1 &&
              entry.roundCount <= 32)))
  )
}

export function parseOnlineMinigameCatalog(value: unknown): OnlineMinigameCatalog | null {
  if (!value || typeof value !== 'object') return null
  const catalog = value as Partial<OnlineMinigameCatalog>
  if (
    (catalog.schemaVersion !== 1 && catalog.schemaVersion !== 2) ||
    typeof catalog.onlineChance !== 'number' ||
    !Number.isFinite(catalog.onlineChance) ||
    catalog.onlineChance < 0 ||
    catalog.onlineChance > 1 ||
    !Array.isArray(catalog.games) ||
    catalog.games.length > 100 ||
    !catalog.games.every((entry) => isOnlineMinigame(entry, catalog.schemaVersion!)) ||
    new Set(catalog.games.map((game) => game.id)).size !== catalog.games.length
  ) {
    return null
  }
  return {
    schemaVersion: catalog.schemaVersion,
    onlineChance: catalog.onlineChance,
    games: catalog.games,
  }
}

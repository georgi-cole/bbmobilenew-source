import {
  parseOnlineMinigameCatalog,
  type OnlineMinigameAsset,
  type OnlineMinigameCatalog,
} from '../content/onlineMinigameCatalog'
import { loadPublishedJson, USE_PUBLISHED_CONTENT } from '../content/publishedContent'
import { mulberry32 } from '../store/rng'
import type { GameCategory, GameRegistryEntry } from './registryBase'

export interface OnlineMinigameLaunch extends OnlineMinigameAsset {
  fallbackGameKey: string
}

export const USE_ONLINE_MINIGAMES =
  USE_PUBLISHED_CONTENT || import.meta.env.VITE_ONLINE_MINIGAMES === 'true'

let pendingCatalog: Promise<OnlineMinigameCatalog | null> | undefined

export function loadOnlineMinigameCatalog(): Promise<OnlineMinigameCatalog | null> {
  if (globalThis.navigator?.onLine === false) return Promise.resolve(null)
  pendingCatalog ??= loadPublishedJson('online-minigames', parseOnlineMinigameCatalog)
    .then((content) => content?.value ?? null)
    .finally(() => {
      pendingCatalog = undefined
    })
  return pendingCatalog
}

export function pickOnlineMinigame({
  catalog,
  seed,
  bundled,
  category,
  excludedKeys,
  playedKeys,
}: {
  catalog: OnlineMinigameCatalog
  seed: number
  bundled: GameRegistryEntry
  category?: GameCategory
  excludedKeys?: string[]
  playedKeys: string[]
}): GameRegistryEntry {
  if (globalThis.navigator?.onLine === false) return bundled
  const sourceRoll = mulberry32(seed ^ 0x02e5be29)()
  if (sourceRoll >= catalog.onlineChance) return bundled

  const eligible = catalog.games.filter(
    (game) =>
      (!category || game.category === category) && !excludedKeys?.includes(`online:${game.id}`)
  )
  const unplayed = eligible.filter((game) => !playedKeys.includes(`online:${game.id}`))
  const pool = unplayed.length ? unplayed : eligible
  const gameRoll = mulberry32(seed ^ 0x68ace7e9)()
  const game = pool[Math.floor(gameRoll * pool.length)]
  if (!game) return bundled

  return {
    key: `online:${game.id}`,
    title: game.title,
    description: game.description,
    instructions: game.instructions,
    metricKind: 'points',
    metricLabel: 'Points',
    timeLimitMs: game.timeLimitMs,
    authoritative: false,
    scoringAdapter: 'raw',
    scoringParams: { minRaw: 0, maxRaw: 100 },
    implementation: 'online',
    online: { revision: game.revision, bytes: game.bytes, fallbackGameKey: bundled.key },
    legacy: false,
    weight: 1,
    category: game.category,
    retired: false,
  }
}

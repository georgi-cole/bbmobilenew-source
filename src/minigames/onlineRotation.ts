import {
  parseOnlineMinigameCatalog,
  type OnlineMinigameAsset,
  type OnlineMinigame,
  type OnlineMinigameCatalog,
} from '../content/onlineMinigameCatalog'
import { loadPublishedJson, USE_PUBLISHED_CONTENT } from '../content/publishedContent'
import { mulberry32 } from '../store/rng'
import type { GameCategory, GameRegistryEntry } from './registryBase'

export interface OnlineMinigameLaunch extends OnlineMinigameAsset {
  fallbackGameKey: string
  mode?: OnlineMinigame['mode']
  roundCount?: OnlineMinigame['roundCount']
  minPlayers?: number
  maxPlayers?: number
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
  participantCount,
}: {
  catalog: OnlineMinigameCatalog
  seed: number
  bundled: GameRegistryEntry
  category?: GameCategory
  excludedKeys?: string[]
  playedKeys: string[]
  participantCount: number
}): GameRegistryEntry {
  if (globalThis.navigator?.onLine === false) return bundled
  const sourceRoll = mulberry32(seed ^ 0x02e5be29)()
  if (sourceRoll >= catalog.onlineChance) return bundled

  const eligible = catalog.games.filter(
    (game) =>
      (!category || game.category === category) &&
      !excludedKeys?.includes(`online:${game.id}`) &&
      participantCount >= (game.minPlayers ?? 4) &&
      participantCount <= (game.maxPlayers ?? 16)
  )
  const unplayed = eligible.filter((game) => !playedKeys.includes(`online:${game.id}`))
  const pool = unplayed.length ? unplayed : eligible
  const gameRoll = mulberry32(seed ^ 0x68ace7e9)()
  const game = pool[Math.floor(gameRoll * pool.length)]
  if (!game) return bundled

  return makeOnlineGameEntry(game, bundled.key)
}

/** Shared by campaign rotation and the development minigame lab. */
export function makeOnlineGameEntry(
  game: OnlineMinigame,
  fallbackGameKey: string
): GameRegistryEntry {
  const standings = game.mode === 'standings'
  return {
    key: `online:${game.id}`,
    title: game.title,
    description: game.description,
    instructions: game.instructions,
    metricKind: 'points',
    metricLabel: 'Points',
    timeLimitMs: game.timeLimitMs,
    authoritative: standings,
    scoringAdapter: 'raw',
    scoringParams: standings ? { minRaw: 0 } : { minRaw: 0, maxRaw: 100 },
    implementation: 'online',
    online: {
      revision: game.revision,
      bytes: game.bytes,
      fallbackGameKey,
      mode: game.mode,
      roundCount: game.roundCount,
      minPlayers: game.minPlayers,
      maxPlayers: game.maxPlayers,
    },
    minPlayers: game.minPlayers,
    maxPlayers: game.maxPlayers,
    legacy: false,
    weight: 1,
    category: game.category,
    retired: false,
  }
}

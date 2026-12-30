import { createHash, webcrypto } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { configureStore } from '@reduxjs/toolkit'
import { describe, expect, it, vi } from 'vitest'
import {
  parseOnlineMinigameCatalog,
  type OnlineMinigameCatalog,
} from '../../../src/content/onlineMinigameCatalog'
import { createPublishedContentClient } from '../../../src/content/publishedContent'
import { pickOnlineMinigame } from '../../../src/minigames/onlineRotation'
import { getGame } from '../../../src/minigames/registry'
import challengeReducer, {
  beginChallengeAttempt,
  replaceUnavailableOnlineChallenge,
  startChallenge,
} from '../../../src/store/challengeSlice'
import { createInitialGameState } from '../../../src/store/gameSlice'
import { store as appStore, type RootState } from '../../../src/store/store'

const base = 'https://content.example.test/'
const html = '<!doctype html><title>Test</title>'
const asset = { revision: createHash('sha256').update(html).digest('hex'), bytes: html.length }
const entry = {
  ...asset,
  id: 'test-game',
  title: 'Test game',
  description: 'Game metadata used by the rotation tests.',
  instructions: ['Tap to finish.'],
  category: 'arcade' as const,
  timeLimitMs: 30_000,
}
const catalog: OnlineMinigameCatalog = { schemaVersion: 1, onlineChance: 0.5, games: [entry] }

function competition(phase: RootState['game']['phase']) {
  const game = createInitialGameState({ seed: 104, seasonArchives: [] })
  game.mode = 'classic'
  game.status = 'active'
  game.phase = phase
  game.week = 2
  game.players = game.players.slice(0, 8).map((player, index) => ({
    ...player,
    isUser: index === 0,
    status: 'active',
  }))
  const initial: RootState = { ...appStore.getState(), game }
  return {
    participants: game.players.map((player) => player.id),
    store: configureStore({
      reducer: (state: RootState = initial, action): RootState => ({
        ...state,
        challenge: challengeReducer(state.challenge, action),
      }),
    }),
  }
}

describe('published online minigames', () => {
  it('covers every actual 4–16 player bracket with the same 50/50 source chance', () => {
    const source = JSON.parse(
      readFileSync('content/online-minigames.json', 'utf8')
    ) as OnlineMinigameCatalog
    const published = parseOnlineMinigameCatalog({
      ...source,
      games: source.games.map((game) => {
        const body = readFileSync(`content/online-minigames/${game.id}/index.html`)
        return {
          ...game,
          revision: createHash('sha256').update(body).digest('hex'),
          bytes: body.length,
        }
      }),
    })!
    expect(published.onlineChance).toBe(0.5)
    const bundled = getGame('quickTap')!
    for (let participantCount = 4; participantCount <= 16; participantCount++) {
      const expected =
        participantCount <= 6
          ? 'glass-bloom'
          : participantCount <= 9
            ? 'nothing-to-declare'
            : 'splashback'
      const picks = Array.from({ length: 1000 }, (_, seed) =>
        pickOnlineMinigame({ catalog: published, bundled, seed, participantCount, playedKeys: [] })
      ).filter((game) => game.online)
      expect(picks.length).toBeGreaterThan(450)
      expect(picks.length).toBeLessThan(550)
      expect(new Set(picks.map((game) => game.key))).toEqual(new Set([`online:${expected}`]))
    }
  })
  it('accepts an empty catalog and rejects unsafe identifiers and duplicates', () => {
    expect(parseOnlineMinigameCatalog({ ...catalog, games: [] })?.games).toEqual([])
    expect(parseOnlineMinigameCatalog({ ...catalog, games: [entry, entry] })).toBeNull()
    expect(
      parseOnlineMinigameCatalog({ ...catalog, games: [{ ...entry, id: '../other' }] })
    ).toBeNull()
    expect(parseOnlineMinigameCatalog({ ...catalog, onlineChance: 1.1 })).toBeNull()
  })

  it('keeps the online chance at 50% as the online pool grows', () => {
    const bundled = getGame('quickTap')!
    const twentyGames = {
      ...catalog,
      games: Array.from({ length: 20 }, (_, i) => ({ ...entry, id: `test-game-${i}` })),
    }
    const selections = Array.from({ length: 1_000 }, (_, seed) => {
      const pick = (source: OnlineMinigameCatalog) =>
        pickOnlineMinigame({ catalog: source, seed, bundled, playedKeys: [], participantCount: 8 })
      const first = pick(catalog)
      expect(Boolean(first.online)).toBe(Boolean(pick(twentyGames).online))
      return first
    })
    const online = selections.filter((game) => game.online !== undefined)
    expect(online.length).toBeGreaterThan(450)
    expect(online.length).toBeLessThan(550)
    expect(online[0].online?.fallbackGameKey).toBe(bundled.key)
  })

  it('keeps the exact bundled game when offline or no game matches the category', () => {
    const bundled = getGame('quickTap')!
    const opts = {
      catalog: { ...catalog, onlineChance: 1 },
      seed: 1,
      bundled,
      playedKeys: [],
      participantCount: 8,
    }
    expect(pickOnlineMinigame({ ...opts, category: 'trivia' })).toBe(bundled)
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    try {
      expect(pickOnlineMinigame(opts)).toBe(bundled)
    } finally {
      online.mockRestore()
    }
  })

  it('uses the actual contestant count, not the house size, and preserves native points', () => {
    const game = {
      ...entry,
      mode: 'standings' as const,
      minPlayers: 7,
      maxPlayers: 9,
      roundCount: 'opponents' as const,
    }
    const next = { schemaVersion: 2 as const, onlineChance: 1, games: [game] }
    expect(parseOnlineMinigameCatalog(next)).toEqual(next)
    expect(parseOnlineMinigameCatalog({ ...next, schemaVersion: 1 })).toBeNull()
    expect(parseOnlineMinigameCatalog({ ...next, games: [{ ...game, minPlayers: 3 }] })).toBeNull()
    expect(parseOnlineMinigameCatalog({ ...next, games: [{ ...game, maxPlayers: 6 }] })).toBeNull()
    expect(parseOnlineMinigameCatalog({ ...next, games: [{ ...game, roundCount: 0 }] })).toBeNull()
    const bundled = getGame('quickTap')!
    for (const participantCount of [4, 6, 10, 16]) {
      expect(
        pickOnlineMinigame({ catalog: next, seed: 1, bundled, playedKeys: [], participantCount })
      ).toBe(bundled)
    }
    for (const participantCount of [7, 8, 9]) {
      expect(
        pickOnlineMinigame({ catalog: next, seed: 1, bundled, playedKeys: [], participantCount })
      ).toMatchObject({
        key: 'online:test-game',
        authoritative: true,
        scoringParams: { minRaw: 0 },
        online: { mode: 'standings', minPlayers: 7, maxPlayers: 9, roundCount: 'opponents' },
      })
    }
    const { store, participants } = competition('pos_comp')
    expect(
      store.dispatch(
        startChallenge(104, participants.slice(0, 6), { prizeType: 'POS', onlineCatalog: next })
      ).online
    ).toBeUndefined()
  })

  it('requires the exact published bytes before running a game', async () => {
    vi.stubGlobal('crypto', webcrypto)
    try {
      const fetchContent = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(new Response(html))
        .mockResolvedValueOnce(new Response(html.replace('Test', 'Fake')))
        .mockRejectedValueOnce(new TypeError('Network unavailable'))
      const client = createPublishedContentClient(base, fetchContent)
      await expect(client.loadOnlineMinigameHtml(asset)).resolves.toBe(html)
      await expect(client.loadOnlineMinigameHtml(asset)).resolves.toBeNull()
      await expect(client.loadOnlineMinigameHtml(asset)).resolves.toBeNull()
      expect(fetchContent).toHaveBeenNthCalledWith(
        1,
        `${base}online-minigames/games/${asset.revision}.txt`,
        expect.objectContaining({ credentials: 'omit', cache: 'no-store' })
      )
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('restarts an unavailable online competition with its original bundled selection', () => {
    const { store, participants } = competition('pos_comp')
    const onlineCatalog = { ...catalog, onlineChance: 1 }
    const game = store.dispatch(
      startChallenge(104, participants, { prizeType: 'POS', onlineCatalog })
    )
    expect(game.key).toBe('online:test-game')
    const pending = store.getState().challenge.pending!
    const reference = { id: pending.id, number: 0 }
    store.dispatch(beginChallengeAttempt(reference))
    expect(store.dispatch(replaceUnavailableOnlineChallenge(reference))).toBe(true)
    expect(store.getState().challenge.pending).toMatchObject({
      game: { key: game.online!.fallbackGameKey },
      participants,
      prizeType: 'POS',
      attempt: { status: 'ready' },
    })
    expect(store.getState().challenge.history).toEqual([])
    expect(store.dispatch(replaceUnavailableOnlineChallenge(reference))).toBe(false)
  })

  it.each([
    ['final3_comp1_minigame', 'finalThreeCircuit'],
    ['final3_comp2_minigame', 'finalThreeCircuit'],
    ['final3_comp3_minigame', 'downMemoryLane'],
  ] as const)('leaves %s on its campaign game even at 100%% online', (phase, expected) => {
    const { store, participants } = competition(phase)
    const onlineCatalog = { ...catalog, onlineChance: 1 }
    const game = store.dispatch(startChallenge(104, participants.slice(0, 3), { onlineCatalog }))
    expect(game.key).toBe(expected)
  })
})

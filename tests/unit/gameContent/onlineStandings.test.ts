import { describe, expect, it } from 'vitest'
import {
  createOnlineStandingsContext,
  parseOnlineStandings,
} from '../../../src/minigames/onlineStandings'
import {
  makeOnlineGameEntry,
  type OnlineMinigameLaunch,
} from '../../../src/minigames/onlineRotation'
import { rankChallengeResults } from '../../../src/store/challengeResults'
import type { PendingChallenge } from '../../../src/store/challengeSlice'
import type { StrategicAllianceSnapshot } from '../../../src/types'

const game: OnlineMinigameLaunch = {
  mode: 'standings',
  minPlayers: 4,
  maxPlayers: 6,
  roundCount: 3,
  revision: 'a'.repeat(64),
  bytes: 42,
  fallbackGameKey: 'quickTap',
}
const players = ['human', 'ally', 'enemy', 'neutral'].map((id) => ({
  id,
  name: id,
  isHuman: id === 'human',
}))
const pact: StrategicAllianceSnapshot = {
  id: 'pact',
  memberIds: ['human', 'ally'],
  leaderIds: ['ally'],
  status: 'ACTIVE',
  cohesion: 0.96,
  fractureRisk: 0.04,
  currentTargetIds: [],
  fallbackTargetIds: [],
  memberCommitment: { human: 0.98, ally: 0.99 },
  memberPerceivedStatus: { human: 'CORE', ally: 'CORE' },
  memberPlanBeliefs: {},
  infiltratorIds: [],
}
const context = createOnlineStandingsContext(game, players, 23, {
  alliances: [pact],
  relationships: { human: { enemy: { affinity: -60, tags: ['rivalry'] } } },
})!
const rows = [
  { id: 'human', score: 9, tiebreaker: 2, roundScores: [3, 5, 1] },
  { id: 'ally', score: 9, tiebreaker: 2, roundScores: [2, 4, 3] },
  { id: 'enemy', score: 9, tiebreaker: 4, roundScores: [9, 0, 0] },
  { id: 'neutral', score: 8, tiebreaker: 9, roundScores: [2, 3, 3] },
]

describe('online standings contract', () => {
  it('passes only display identity and the shared enemy/neutral/committed-ally preference', () => {
    expect(context.targetPriorities.human.enemy).toBeGreaterThan(
      context.targetPriorities.human.neutral
    )
    expect(context.targetPriorities.human.neutral).toBeGreaterThan(
      context.targetPriorities.human.ally
    )
    expect(context.targetPriorities.human.human).toBeUndefined()
    const extended = players.map((player) => ({
      ...player,
      avatar: 'secret',
      precomputedScore: 100,
    }))
    expect(createOnlineStandingsContext(game, extended, 23, {})?.participants).toEqual(players)
    expect(createOnlineStandingsContext(game, [players[0], ...players], 23, {})).toBeNull()
    expect(createOnlineStandingsContext(game, players.slice(0, 3), 23, {})).toBeNull()
    expect(
      createOnlineStandingsContext(
        game,
        players.map((p) => ({ ...p, isHuman: false })),
        23,
        {}
      )
    ).toBeNull()
  })

  it('uses native points, the secondary statistic, reverse round scores, and the same season ranking', () => {
    const result = parseOnlineStandings(rows, game, context)!
    expect(result).toMatchObject({
      rawValue: 9,
      authoritativeWinnerId: 'enemy',
      authoritativeLastPlaceId: 'neutral',
      authoritativeRankedIds: ['enemy', 'ally', 'human', 'neutral'],
      rawResults: { human: 9, ally: 9, enemy: 9, neutral: 8 },
    })
    expect(parseOnlineStandings([...rows].reverse(), game, context)).toEqual(result)
    const registryEntry = makeOnlineGameEntry(
      {
        ...game,
        id: 'fixture',
        title: 'Fixture',
        description: 'fixture',
        instructions: ['fixture'],
        category: 'logic',
        timeLimitMs: 120000,
      },
      'quickTap'
    )
    const challenge = {
      game: registryEntry,
      participants: players.map((p) => p.id),
      seed: 23,
    } as PendingChallenge
    expect(
      rankChallengeResults(
        challenge,
        rows.map(({ id, score }) => ({ playerId: id, rawValue: score })),
        { authoritativeRankedIds: result.authoritativeRankedIds }
      ).map(({ playerId, rank, points }) => [playerId, rank, points])
    ).toEqual([
      ['enemy', 1, 9],
      ['ally', 2, 9],
      ['human', 3, 9],
      ['neutral', 4, 8],
    ])
  })

  it('resolves exact ties with a deterministic unbiased draw independent of roster order', () => {
    const tied = players.map(({ id }) => ({ id, score: 0, tiebreaker: 0, roundScores: [0, 0, 0] }))
    const counts = Object.fromEntries(players.map(({ id }) => [id, 0]))
    for (let seed = 0; seed < 1000; seed++) {
      const current = createOnlineStandingsContext(game, players, seed, {})!
      expect(
        createOnlineStandingsContext(game, [...players].reverse(), seed, {})?.tieOrder
      ).toEqual(current.tieOrder)
      const receipt = parseOnlineStandings(tied, game, current)!
      expect(receipt.authoritativeRankedIds).toEqual(current.tieOrder)
      counts[receipt.authoritativeWinnerId!]++
    }
    for (const wins of Object.values(counts)) expect(wins).toBeGreaterThan(200)
    for (const wins of Object.values(counts)) expect(wins).toBeLessThan(300)
  })

  it('rejects spoofed, incomplete, duplicate, inconsistent and nonfinite receipts', () => {
    for (const invalid of [
      null,
      {},
      rows.slice(0, 3),
      [...rows, rows[0]],
      [rows[0], rows[0], ...rows.slice(2)],
      [{ ...rows[0], id: 'unknown' }, ...rows.slice(1)],
      [{ ...rows[0], score: NaN }, ...rows.slice(1)],
      [{ ...rows[0], score: Infinity }, ...rows.slice(1)],
      [{ ...rows[0], score: 10 }, ...rows.slice(1)],
      [{ ...rows[0], roundScores: [3, 6] }, ...rows.slice(1)],
      [{ ...rows[0], roundScores: [3, 8, -2] }, ...rows.slice(1)],
      [{ ...rows[0], tiebreaker: 0.5 }, ...rows.slice(1)],
    ]) {
      expect(parseOnlineStandings(invalid, game, context)).toBeNull()
    }
    expect(parseOnlineStandings(rows, { ...game, roundCount: 'opponents' }, context)).not.toBeNull()
  })
})

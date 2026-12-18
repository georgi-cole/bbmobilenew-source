import { describe, expect, it } from 'vitest'
import { getDefaultCompetitionSeasonState } from '../../src/ai/competition/competitionPerception'
import { updateCompetitionSeasonStateByPlayerId } from '../../src/ai/competition/competitionSeasonUpdate'
import { buildRpsCompetitionResult } from '../../src/minigames/socialChallenges/rps/result'
import {
  advanceTournament,
  createTournament,
  finalStandings,
  HANDS,
  playShowdown,
  playWagerWave,
  wagerLimits,
  type Tournament,
} from '../../src/minigames/socialChallenges/rps/rules'
import { socialPreference } from '../../src/minigames/socialChallenges/sharedCore'

const CAST = ['human', 'lia', 'rae', 'finn', 'mimi', 'aria', 'ali', 'nova']

function playNext(game: Tournament): Tournament {
  const humanPlays = game.pairs.some((pair) => pair.includes('human'))
  const hand = HANDS[(game.wave + game.showdownRound) % HANDS.length]
  if (game.phase === 'wager') {
    return playWagerWave(
      game,
      humanPlays ? [{ playerId: 'human', hand, wager: wagerLimits(game, 'human').min }] : [],
      (from, to) =>
        socialPreference(
          {
            relationships: { lia: { human: { affinity: 70, tags: ['alliance'] } } },
            alliances: [{ status: 'ACTIVE', memberIds: ['human', 'lia'] }],
          },
          from,
          to
        )
    )
  }
  if (game.phase === 'showdown') {
    return playShowdown(game, humanPlays ? [{ playerId: 'human', hand }] : [])
  }
  return advanceTournament(game)
}

describe('Node-safe canonical RPS and competition kernels', () => {
  it('does not publish an outcome before the canonical tournament finishes', () => {
    const game = createTournament(CAST, 17)
    expect(buildRpsCompetitionResult(game, 'human')).toBeNull()
    expect(buildRpsCompetitionResult(playNext(game), 'human')).toBeNull()
  })

  it('retains the champion, complete order and tied exits in the browser completion format', () => {
    const game: Tournament = {
      ...createTournament(CAST, 17),
      phase: 'finished',
      champion: 'human',
      pairs: [],
      bankrolls: Object.fromEntries(CAST.map((id) => [id, id === 'human' ? 200 : 100])),
      lives: Object.fromEntries(CAST.map((id) => [id, ['human', 'lia'].includes(id) ? 2 : 0])),
      eliminated: [
        ['rae', 'finn', 'mimi'],
        ['aria', 'ali', 'nova'],
      ],
    }
    const before = structuredClone(game)
    expect(buildRpsCompetitionResult(game, 'aria')).toEqual({
      rawValue: 6,
      partial: false,
      completion: {
        authoritativeWinnerId: 'human',
        authoritativeWinnerIds: ['human'],
        authoritativeLastPlaceId: null,
        authoritativeLastPlaceIds: ['rae', 'finn', 'mimi'],
        authoritativeRankedIds: ['human', 'lia', 'aria', 'ali', 'nova', 'rae', 'finn', 'mimi'],
        authoritativeTiedGroups: [
          ['human'],
          ['lia'],
          ['aria', 'ali', 'nova'],
          ['rae', 'finn', 'mimi'],
        ],
        lastPlaceType: 'scored',
        rawValue: 6,
        rawResults: { human: 8, lia: 7, aria: 6, ali: 6, nova: 6, rae: 3, finn: 3, mimi: 3 },
      },
    })
    expect(game).toEqual(before)
  })

  it.each([0, 17, 42, 0xffffffff])(
    'resumes every canonical step and preserves the same final result for seed %i',
    (seed) => {
      let continuous = createTournament(CAST, seed)
      let resumed = structuredClone(continuous)
      for (let steps = 0; steps < 100 && continuous.phase !== 'finished'; steps += 1) {
        const before = structuredClone(continuous)
        const next = playNext(continuous)
        expect(continuous).toEqual(before)
        continuous = next
        resumed = playNext(JSON.parse(JSON.stringify(resumed)) as Tournament)
        expect(resumed).toEqual(continuous)
      }
      expect(continuous.phase).toBe('finished')
      const result = buildRpsCompetitionResult(continuous, 'human')
      expect(result).not.toBeNull()
      expect(result?.completion.authoritativeWinnerId).toBe(continuous.champion)
      expect(result?.completion.authoritativeTiedGroups).toEqual(finalStandings(continuous))
      expect(result?.completion.authoritativeRankedIds).toHaveLength(8)
      expect(new Set(result?.completion.authoritativeRankedIds).size).toBe(8)
      expect(buildRpsCompetitionResult(resumed, 'human')).toEqual(result)
    }
  )

  it('preserves winner-only campaign modifiers for a feature-owned result', () => {
    const prior = {
      resting: { ...getDefaultCompetitionSeasonState(), form: 1, confidence: 1, fatigue: 2 },
    }
    const before = structuredClone(prior)
    const next = updateCompetitionSeasonStateByPlayerId(prior, {
      playerIds: [...CAST, 'resting'],
      participants: CAST,
      scores: Object.fromEntries(CAST.map((id, index) => [id, 1000 - index])),
      winnerId: 'nova',
      includePlacementBonuses: false,
    })
    expect(next.nova).toEqual({
      ...getDefaultCompetitionSeasonState(),
      form: 1,
      confidence: 0.5,
      fatigue: 0.75,
    })
    for (const id of CAST.filter((id) => id !== 'nova')) {
      expect(next[id]).toEqual({ ...getDefaultCompetitionSeasonState(), fatigue: 0.75 })
    }
    expect(next.resting).toEqual({
      ...getDefaultCompetitionSeasonState(),
      form: 0.5,
      confidence: 0.5,
      fatigue: 1.5,
    })
    expect(prior).toEqual(before)
  })
})

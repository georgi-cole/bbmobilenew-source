import { describe, expect, it } from 'vitest'
import {
  buildOrdinaryClassicSeasonExitData,
  getClassicEvictedStatus,
  getSeasonExitPlacement,
  type ClassicExitPlayerRead,
} from '../../src/store/classicEvictionFinalization'

const roster = (): ClassicExitPlayerRead[] =>
  Array.from({ length: 8 }, (_, index) => ({ id: `player-${index}`, status: 'active' }))

describe('shared Classic eviction finalization reads', () => {
  it('keeps the first exit before the five-member Tribunal in an eight-player season', () => {
    const players = roster()
    expect(getClassicEvictedStatus({ players, startingCastSize: 8 }, players[0])).toBe('evicted')
    expect(getSeasonExitPlacement({ players, playerId: players[0].id, week: 1 })).toEqual({
      evictedAtWeek: 1,
      seasonPlacement: 8,
    })
    players[0].status = 'evicted'
    expect(getClassicEvictedStatus({ players, startingCastSize: 8 }, players[1])).toBe('jury')
    expect(
      getClassicEvictedStatus(
        { players, startingCastSize: 8, admittedContestantCount: 1 },
        players[1]
      )
    ).toBe('evicted')
    expect(
      getClassicEvictedStatus({ players, startingCastSize: 8 }, { tribunalEligible: false })
    ).toBe('evicted')
    expect(
      getClassicEvictedStatus({ players, startingCastSize: 8, voxPopuliActive: true }, players[1])
    ).toBe('evicted')
  })

  it('retains the original placement when a returning player exits again', () => {
    const players = roster()
    players[0].seasonPlacement = 8
    players[7].status = 'jury'
    expect(getSeasonExitPlacement({ players, playerId: players[0].id, week: 5 })).toEqual({
      evictedAtWeek: 5,
      seasonPlacement: 8,
    })
    expect(getSeasonExitPlacement({ players, playerId: 'missing', week: 5 })).toBeNull()
  })

  it('archives the original locked ballot receipt after transient vote UI state is cleared', () => {
    const pending = {
      week: 1,
      leaderIds: ['leader'],
      nomineeIds: ['left', 'right'],
      votesByVoterId: { first: 'left', second: 'right', third: 'left' },
      voteCounts: { left: 2, right: 1 },
    }
    const data = buildOrdinaryClassicSeasonExitData({
      playerId: 'left',
      week: 1,
      players: [
        { id: 'left', name: 'Left' },
        { id: 'right', name: 'Right' },
      ],
      lohId: 'leader',
      nomineeIds: [],
      votes: {},
      voteResults: null,
      pendingExitContext: pending,
    })
    expect(data).toEqual({
      playerId: 'left',
      mode: 'classic',
      playerNamesById: { left: 'Left', right: 'Right' },
      leaderIds: ['leader'],
      nomineeIds: ['left', 'right'],
      votesByVoterId: pending.votesByVoterId,
      voteCounts: { left: 2, right: 1 },
      decisionMakerId: null,
      exitMethod: 'vote',
      doubleElimination: false,
      voxPopuli: false,
      nominationVoteCounts: undefined,
      publicVotePercentages: undefined,
      automaticNomineeId: undefined,
    })
    pending.nomineeIds.length = 0
    pending.votesByVoterId.first = 'right'
    expect(data.nomineeIds).toEqual(['left', 'right'])
    expect(data.votesByVoterId.first).toBe('left')
  })

  it('ignores a prior-day pending exit when archiving the current ordinary vote', () => {
    const data = buildOrdinaryClassicSeasonExitData({
      playerId: 'left',
      week: 2,
      players: [],
      lohId: 'leader',
      nomineeIds: ['left', 'right'],
      votes: { voter: 'left' },
      voteResults: { left: 1, right: 0 },
      pendingExitContext: {
        week: 1,
        leaderIds: ['old-leader'],
        nomineeIds: ['old-target'],
        votesByVoterId: {},
        voteCounts: {},
      },
    })
    expect(data.leaderIds).toEqual(['leader'])
    expect(data.nomineeIds).toEqual(['left', 'right'])
    expect(data.votesByVoterId).toEqual({ voter: 'left' })
    expect(data.voteCounts).toEqual({ left: 1, right: 0 })
  })
})

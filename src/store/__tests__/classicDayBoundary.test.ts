import { describe, expect, it } from 'vitest'
import gameReducer, {
  advance,
  createInitialGameState,
  getNominationTargetScore,
} from '../gameSlice'
import { getClassicDayStartPlayerStatus, projectClassicDayStartReset } from '../classicDayBoundary'
import { advanceClassicGameSeed } from '../classicNominationEntry'
import { withLohNominationPlanning } from '../lohNominationPlanning'
import type { PlayerStatus } from '../../types/playerStatus'

const classicReducer = withLohNominationPlanning(gameReducer, getNominationTargetScore)

describe('shared Classic day boundary reset', () => {
  it('retains the original nomination record and completed tally across the real Day 1 boundary', () => {
    const state = createInitialGameState({
      seed: 17,
      houseWelcomeCast: false,
      twinShockConsumed: true,
    })
    state.week = 1
    state.phase = 'eviction_results'
    state.mode = 'classic'
    state.publicModeEnabled = false
    state.weekendsEnabledForSeason = false
    state.players = state.players.slice(0, 8).map((player, index) => ({
      ...player,
      status: index === 1 ? 'loh' : index === 7 ? 'evicted' : 'active',
    }))
    const lohId = state.players[1].id
    const nomineeIds = [state.players[2].id, state.players[7].id]
    state.lohId = lohId
    state.posWinnerId = null
    state.nomineeIds = []
    state.pendingEviction = null
    state.currentWeekNominationRecord = { week: 1, lohId, nomineeIds }
    state.votes = { [state.players[3].id]: nomineeIds[1] }
    state.voteResults = { [nomineeIds[0]]: 2, [nomineeIds[1]]: 3 }
    state.lohNominationPlan = {
      week: 1,
      lohId,
      targetId: nomineeIds[1],
      backupTargetId: state.players[4].id,
      pawnIds: [nomineeIds[0]],
      initialNomineeIds: nomineeIds,
      strategy: 'direct',
      status: 'initial_block_set',
      selectionBasis: 'strategy',
      targetScore: 0,
      backdoorChance: 0,
    }
    const firstSeed = advanceClassicGameSeed(state.seed)
    const ended = classicReducer(state, advance())
    expect(ended.phase).toBe('week_end')
    expect(ended.week).toBe(1)
    expect(ended.seed).toBe(firstSeed)
    expect(ended.votes).toEqual(state.votes)
    expect(ended.currentWeekNominationRecord).toEqual(state.currentWeekNominationRecord)
    expect(
      ended.tvFeed.some(
        (entry) => entry.text === 'Day 1 has come to an end. A new day begins soon…'
      )
    ).toBe(true)

    const projection = projectClassicDayStartReset({
      week: ended.week,
      enteringDayOne: false,
      lohId: ended.lohId,
      currentWeekNominationRecord: ended.currentWeekNominationRecord,
    })
    const started = classicReducer(ended, advance())
    expect(started.phase).toBe('week_start')
    expect(started.seed).toBe(advanceClassicGameSeed(firstSeed))
    expect(started).toMatchObject({
      ...projection.rollover,
      ...projection.weekly,
      ...projection.leadership,
      lohNominationPlan: null,
      voteResults: state.voteResults,
    })
    expect(started.lastWeekNominationRecord).toEqual({ week: 1, lohId, nomineeIds })
    expect(started.players.filter((player) => player.status === 'active')).toHaveLength(7)
    expect(started.players[7].status).toBe('evicted')
    expect(started.tvFeed.some((entry) => entry.text === 'Day 2 has begun. Get ready.')).toBe(true)
  })

  it('keeps the first-day rollover empty and does not reset unrelated result or season fields', () => {
    const input = {
      week: 1,
      enteringDayOne: true,
      lohId: null,
      currentWeekNominationRecord: null,
    }
    const before = JSON.stringify(input)
    const projection = projectClassicDayStartReset(input)
    expect(projection.rollover).toBeNull()
    expect(projection.weekly).not.toHaveProperty('voteResults')
    expect(projection.weekly).not.toHaveProperty('seed')
    expect(projection.weekly).not.toHaveProperty('lohNominationPlan')
    expect(projection.weekly).not.toHaveProperty('season')
    expect(JSON.stringify(input)).toBe(before)
    const next = projectClassicDayStartReset(input)
    projection.weekly.nomineeIds.push('transient')
    expect(next.weekly.nomineeIds).toEqual([])
  })

  it.each([
    ['active', 'active'],
    ['loh', 'active'],
    ['nominated', 'active'],
    ['pos', 'active'],
    ['loh+pos', 'active'],
    ['nominated+pos', 'active'],
    ['jury', 'jury'],
    ['evicted', 'evicted'],
  ] as const)('maps only weekly role status %s to %s', (before, after) => {
    expect(getClassicDayStartPlayerStatus(before as PlayerStatus)).toBe(after)
  })
})

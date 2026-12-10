import { beforeEach, describe, expect, it } from 'vitest'
import { withSeasonLaunchIntent } from '../../modes/seasonLaunchIntent'
import gameReducer, { createInitialGameState, resetGame } from '../gameSlice'
import { saveProfilesState } from '../profilesSlice'

describe('per-season Twin Shock archives', () => {
  beforeEach(() => localStorage.clear())

  it('repairs a legacy current-season archive using the activation season marker', () => {
    const initial = createInitialGameState({ seed: 23 })
    const state = {
      ...initial,
      season: 4,
      twinShockConsumed: true,
      twinShockActivatedSeason: 3,
      seasonArchives: [
        {
          seasonIndex: 4,
          seasonId: 'season-4',
          twinShockConsumed: true,
          playerSummaries: [],
        },
      ],
    }

    const next = gameReducer(state, resetGame())

    expect(next.season).toBe(5)
    expect(next.seasonArchives?.[0]?.twinShockConsumed).toBe(false)
    expect(next.twinShockConsumed).toBe(true)
  })

  it('infers the original Twin Shock season when a legacy save has repeated flags', () => {
    const initial = createInitialGameState({ seed: 29 })
    const state = {
      ...initial,
      season: 4,
      twinShockConsumed: true,
      twinShockActivatedSeason: null,
      seasonArchives: [
        { seasonIndex: 3, seasonId: 'season-3', twinShockConsumed: true, playerSummaries: [] },
        { seasonIndex: 4, seasonId: 'season-4', twinShockConsumed: true, playerSummaries: [] },
      ],
    }

    const next = gameReducer(state, resetGame())

    expect(next.seasonArchives?.map((archive) => archive.twinShockConsumed)).toEqual([true, false])
    expect(next.twinShockConsumed).toBe(true)
  })

  it('starts a new profile with the original opening instead of the previous profile story', () => {
    const previous = {
      ...createInitialGameState({ seed: 33 }),
      season: 7,
      twinShockConsumed: true,
      twinShockActivatedSeason: 3,
      twinShockResolution: 'discovered' as const,
      twinShockResolvedDay: 4,
      twinShockDiscoveredByUser: true,
      seasonArchives: [
        { seasonIndex: 6, seasonId: 'old-season', twinShockConsumed: true, playerSummaries: [] },
      ],
    }
    saveProfilesState({
      profiles: [{ id: 'fresh', name: 'Fresh', avatar: '👤', createdAt: '2026-12-10' }],
      activeProfileId: 'fresh',
      isGuest: false,
    })

    const next = withSeasonLaunchIntent('classic', () => gameReducer(previous, resetGame([])))

    expect(next).toMatchObject({
      season: 1,
      seasonArchives: [],
      twinShockConsumed: false,
      twinShockActivatedSeason: null,
      twinShockResolution: null,
      twinShockResolvedDay: null,
      twinShockDiscoveredByUser: false,
      liaForcedUntilTwinShockResolved: true,
      houseWelcome: { version: 2, beat: 'arrival', guestIds: ['lia', 'finn', 'rae'] },
    })
    expect(
      ['lia', 'finn', 'rae'].every((id) => next.players.some((player) => player.id === id))
    ).toBe(true)
    expect(next.players.some((player) => player.id === 'bella')).toBe(false)
    expect(next.firstSeasonReality).toBeUndefined()
  })

  it('keeps the selected profile lifetime history when its archive is empty', () => {
    const previous = createInitialGameState({ seed: 35, seasonArchives: [] })
    saveProfilesState({
      profiles: [
        {
          id: 'returning',
          name: 'Returning',
          avatar: '👤',
          createdAt: '2026-11-01',
          bellaProgress: {
            twinShockConsumedEver: true,
            unlocked: true,
            hasAppeared: true,
            mandatorySkipConsumed: false,
          },
        },
      ],
      activeProfileId: 'returning',
      isGuest: false,
    })

    const next = withSeasonLaunchIntent('classic', () => gameReducer(previous, resetGame([])))

    expect(next.twinShockConsumed).toBe(true)
    expect(next.liaForcedUntilTwinShockResolved).toBe(false)
    expect(next.players.some((player) => ['lia', 'ali', 'lia_ali'].includes(player.id))).toBe(false)
    expect(next.houseWelcome).toBeUndefined()
    expect(next.firstSeasonReality).toBeUndefined()
  })

  it('takes an explicit profile history from its own archives without another profile resolution', () => {
    const previous = {
      ...createInitialGameState({ seed: 37 }),
      twinShockConsumed: true,
      twinShockActivatedSeason: 9,
      twinShockResolution: 'discovered' as const,
      twinShockResolvedDay: 4,
      twinShockDiscoveredByUser: true,
    }
    const archives = [
      { seasonIndex: 2, seasonId: 'selected-season', twinShockConsumed: true, playerSummaries: [] },
    ]

    const next = gameReducer(previous, resetGame(archives))

    expect(next).toMatchObject({
      season: 3,
      seasonArchives: archives,
      twinShockConsumed: true,
      twinShockActivatedSeason: 2,
      twinShockResolution: null,
      twinShockResolvedDay: null,
      twinShockDiscoveredByUser: false,
      liaForcedUntilTwinShockResolved: false,
    })
  })

  it('preserves same-profile story resolution on a normal new-season reset', () => {
    const previous = {
      ...createInitialGameState({ seed: 39 }),
      twinShockConsumed: true,
      twinShockActivatedSeason: 1,
      twinShockResolution: 'discovered' as const,
      twinShockResolvedDay: 4,
      twinShockDiscoveredByUser: true,
    }

    const next = gameReducer(previous, resetGame())

    expect(next).toMatchObject({
      twinShockConsumed: true,
      twinShockActivatedSeason: 1,
      twinShockResolution: 'discovered',
      twinShockResolvedDay: 4,
      twinShockDiscoveredByUser: true,
      liaForcedUntilTwinShockResolved: false,
    })
  })
})

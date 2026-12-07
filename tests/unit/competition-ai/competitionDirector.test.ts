import { describe, expect, it } from 'vitest'
import {
  COMPETITION_DIRECTOR_PREFERENCES,
  getCompetitionDirectorCandidates,
  pickCompetitionDirectorGame,
  type DirectorContext,
} from '../../../src/ai/competition/competitionDirector'
import { supportsPlayerCount } from '../../../src/minigames/registry'
import {
  CLASSIC_CAMPAIGN_CALIBRATION_GAME_KEYS,
  CLASSIC_CAMPAIGN_ELIGIBLE_GAME_KEYS,
} from '../../../src/ai/competition/bracketTemplate'

function context(
  playerCount: number,
  compType: 'LOH' | 'POS',
  day = 10,
  playedGameKeys: string[] = []
): DirectorContext {
  return { day, playerCount, compType, playedGameKeys }
}

function keys(input: DirectorContext): string[] {
  return getCompetitionDirectorCandidates(input).map(({ game }) => game.key)
}

describe('Competition Director V1', () => {
  it('has LOH and POS candidates for every field size from 16 down to 4', () => {
    const calibration = new Set<string>(CLASSIC_CAMPAIGN_CALIBRATION_GAME_KEYS)
    for (let size = 4; size <= 16; size++) {
      for (const type of ['LOH', 'POS'] as const) {
        expect(
          COMPETITION_DIRECTOR_PREFERENCES[size][type].every((key) => !calibration.has(key))
        ).toBe(true)
        const candidates = getCompetitionDirectorCandidates(context(size, type))
        expect(candidates.length, `${size} players / ${type}`).toBeGreaterThan(0)
        expect(
          candidates.every(({ game }) => !game.retired && supportsPlayerCount(game, size))
        ).toBe(true)
      }
    }
  })

  it('keeps the premiere fixed and retired/special-purpose games excluded', () => {
    expect(keys(context(16, 'LOH', 1))).toEqual(['majorityRules', 'percentagePanic'])
    expect(keys(context(16, 'POS', 1))).toEqual(['quickTap'])
    expect(keys(context(16, 'LOH', 2))).not.toContain('percentagePanic')

    for (const size of [4, 5, 6, 8, 10, 12, 16]) {
      for (const type of ['LOH', 'POS'] as const) {
        const available = keys(context(size, type))
        expect(available).not.toContain('bigSpender')
        expect(available).not.toContain('gridOfLuck')
        expect(available).not.toContain('capitalization')
        expect(available).not.toContain('finalThreeCircuit')
        expect(available).not.toContain('downMemoryLane')
      }
    }
  })

  it('draws Day 1 LOH from Majority Rules and Percentage Panic at equal odds', () => {
    const premiere = context(16, 'LOH', 1)
    const candidates = getCompetitionDirectorCandidates(premiere)
    expect(candidates.map(({ game }) => game.key)).toEqual(['majorityRules', 'percentagePanic'])

    const totals = { majorityRules: 0, percentagePanic: 0 }
    for (let seed = 1; seed <= 2000; seed += 1) {
      const selected = pickCompetitionDirectorGame(premiere, seed)
      if (selected?.key === 'majorityRules') totals.majorityRules += 1
      if (selected?.key === 'percentagePanic') totals.percentagePanic += 1
    }

    expect(totals.majorityRules).toBeGreaterThan(900)
    expect(totals.majorityRules).toBeLessThan(1100)
    expect(totals.percentagePanic).toBeGreaterThan(900)
    expect(totals.percentagePanic).toBeLessThan(1100)
  })

  it('introduces Hold the Wall on Day 5 and favors Timing Bar for an early LOH', () => {
    for (const day of [1, 2, 3, 4]) {
      for (const prize of ['LOH', 'POS'] as const) {
        expect(keys(context(14, prize, day))).not.toContain('holdWall')
      }
    }

    for (const size of [14, 15]) {
      expect(getCompetitionDirectorCandidates(context(size, 'LOH', 2))).toContainEqual(
        expect.objectContaining({ game: expect.objectContaining({ key: 'timingBar' }), weight: 2 })
      )
    }
    for (const prize of ['LOH', 'POS'] as const) {
      expect(keys(context(11, prize, 5))).toContain('holdWall')
    }
  })

  it('reuses Fit Me In’s director priority slots for Bigg Gates', () => {
    for (const size of [5, 6, 8, 9, 10]) {
      expect(COMPETITION_DIRECTOR_PREFERENCES[size]?.POS).toContain('gatesOfTheEye')
      expect(keys(context(size, 'POS'))).toContain('gatesOfTheEye')
    }
  })

  it('offers Battery Low for both prizes and enforces the Bigg Gates cast limit', () => {
    const loh = keys(context(14, 'LOH', 2))
    const pos = keys(context(15, 'POS', 2))
    expect(loh).toContain('batteryLow')
    expect(loh).not.toContain('gatesOfTheEye')
    expect(pos).not.toContain('gatesOfTheEye')
    expect(pos).toContain('batteryLow')
  })

  it('offers every approved daily game as POS across its eligible days and rosters', () => {
    const offered = new Set<string>()
    for (const day of [2, 7, 8, 10]) {
      for (let size = 4; size <= 16; size++) {
        for (const key of keys(context(size, 'POS', day, ['glass_bridge_brutal']))) offered.add(key)
      }
    }
    expect(offered).toEqual(
      new Set(CLASSIC_CAMPAIGN_ELIGIBLE_GAME_KEYS.filter((key) => key !== 'capitalization'))
    )
  })

  it('can still draw a new POS game after the old POS pool is exhausted on Day 6', () => {
    const played = [
      'quickTap',
      'riskWheel',
      'colorMatch',
      'cardClash',
      'quickTapSeasons',
      'boxedOut',
    ]
    const draw = context(11, 'POS', 6, played)
    expect(keys(draw)).toContain('timingBar')
    expect(keys(draw)).not.toContain('gatesOfTheEye')
    const selected = pickCompetitionDirectorGame(draw, 106, played)
    expect(selected).toBeDefined()
    expect(played).not.toContain(selected?.key)
  })

  it('offers Boxpocalypse to LOH casts of 8–16 and never to smaller casts', () => {
    for (const size of [8, 9, 10, 11, 12, 13, 14, 15, 16]) {
      expect(keys(context(size, 'LOH'))).toContain('boxedOut')
      expect(COMPETITION_DIRECTOR_PREFERENCES[size]?.LOH).toContain('boxedOut')
    }
    for (const size of [4, 5, 6, 7, 17]) {
      expect(keys(context(size, 'LOH'))).not.toContain('boxedOut')
    }
  })
  it('introduces Infinity only after the original Crystal Path', () => {
    for (const prize of ['LOH', 'POS'] as const) {
      expect(keys(context(8, prize, 6))).not.toContain('glass_bridge_brutal')
      expect(keys(context(8, prize, 7))).toContain('glass_bridge_brutal')
      expect(keys(context(8, prize, 10))).not.toContain('crystal_path_shattered')
      expect(keys(context(8, prize, 9, ['glass_bridge_brutal']))).toContain(
        'crystal_path_shattered'
      )
      expect(keys(context(9, prize, 7, ['glass_bridge_brutal']))).not.toContain(
        'crystal_path_shattered'
      )
    }
  })

  it('adapts to returnees and enforces technical and pacing limits', () => {
    const seven = keys(context(7, 'LOH'))
    const nine = keys(context(9, 'LOH'))
    expect(seven).not.toContain('trapAuction')
    expect(nine).toContain('trapAuction')
    expect(nine).not.toContain('wildcardWestern')
    expect(seven).toContain('wildcardWestern')
    expect(keys(context(6, 'POS'))).not.toContain('mysticChamber')
    expect(keys(context(5, 'POS'))).toContain('mysticChamber')
  })

  it('keeps The Last Light and Rock, Paper, Scissors available for supported casts', () => {
    for (const size of [4, 5, 8, 9]) {
      for (const prize of ['LOH', 'POS'] as const) {
        const available = keys(context(size, prize, 2))
        expect(available.includes('lastLight')).toBe(size >= 5 && size <= 8)
        expect(available.includes('rockPaperScissors')).toBe(size >= 5 && size <= 8)
      }
    }
  })

  it('uses the same no-repeat history for LOH and POS across a season', () => {
    const aliveCounts = [16, 15, 14, 13, 12, 11, 9, 8, 7, 5, 5, 4]
    const calibration = new Set<string>(CLASSIC_CAMPAIGN_CALIBRATION_GAME_KEYS)
    for (let seed = 1; seed <= 32; seed += 1) {
      const played: string[] = []
      for (const [index, alive] of aliveCounts.entries()) {
        const day = index + 1
        for (const prize of ['LOH', 'POS'] as const) {
          const participants = prize === 'LOH' && day > 1 ? alive - 1 : alive
          const draw = context(participants, prize, day, played)
          const available = keys(draw)
          const unused = available.filter((key) => !played.includes(key))
          const selected = pickCompetitionDirectorGame(draw, seed * 100 + day, played)
          expect(available.every((key) => !calibration.has(key))).toBe(true)
          expect(unused.length > 0 ? unused : available).toContain(selected?.key)
          played.unshift(selected!.key)
        }
      }
    }
  })

  it('never repeats while a compatible unused LOH or POS game exists', () => {
    for (const size of [4, 6, 8, 10, 12]) {
      for (const type of ['LOH', 'POS'] as const) {
        const eligible = keys(context(size, type))
        expect(eligible.length).toBeGreaterThan(1)
        const played = eligible.slice(0, Math.min(5, eligible.length - 1))
        const selected = pickCompetitionDirectorGame(context(size, type, 10, played), 20261020)
        expect(played, `${size}/${type}`).not.toContain(selected?.key)
      }
    }
  })

  it('repeats only if the entire eligible set is exhausted', () => {
    const played = keys(context(8, 'POS', 10, ['glass_bridge_brutal']))
    const picked = pickCompetitionDirectorGame(context(8, 'POS', 10, played), 101)
    expect(played).toContain(picked?.key)
  })

  it('uses Democracia carry priority only on the next LOH day', () => {
    const skipped = { day: 7, playerCount: 9 }
    const regular = getCompetitionDirectorCandidates(context(8, 'LOH', 8))
    const carried = getCompetitionDirectorCandidates({
      ...context(8, 'LOH', 8),
      democraciaCarry: skipped,
    })
    const findWeight = (items: typeof regular, key: string) =>
      items.find(({ game }) => game.key === key)?.weight

    expect(findWeight(regular, 'glass_bridge_brutal')).toBe(2)
    expect(findWeight(carried, 'glass_bridge_brutal')).toBe(3)

    const nextPos = getCompetitionDirectorCandidates({
      ...context(8, 'POS', 8),
      democraciaCarry: skipped,
    })
    expect(nextPos).toEqual(getCompetitionDirectorCandidates(context(8, 'POS', 8)))

    const later = getCompetitionDirectorCandidates({
      ...context(8, 'LOH', 9),
      democraciaCarry: skipped,
    })
    expect(later).toEqual(getCompetitionDirectorCandidates(context(8, 'LOH', 9)))
  })

  it('is deterministic for identical seeded inputs', () => {
    const input = context(10, 'LOH', 8)
    const first = pickCompetitionDirectorGame(input, 707)
    const second = pickCompetitionDirectorGame(input, 707)
    expect(first?.key).toBe(second?.key)
  })
})

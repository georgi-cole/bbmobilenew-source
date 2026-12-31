import { describe, expect, it } from 'vitest'
import {
  applyWeekSeedAmbientRelationship,
  applyWeekSeedBatchToSocialState,
  prepareWeekSeedBatch,
  type WeekSeedSocialState,
  type WeekSeedState,
} from '../../src/social/weekSocialSeedCore'
import {
  createInitialRealityDomainState,
  ensureRealityActors,
} from '../../src/social/reality/state'

describe('Node day-start relationship rules', () => {
  it('makes modern LIVE housemates acquainted by Day 5 without seeding an alliance', () => {
    const social: WeekSeedSocialState = {
      relationships: {},
      reality: createInitialRealityDomainState(),
    }
    const game: WeekSeedState['game'] = {
      week: 1,
      seed: 39,
      players: [
        { id: 'kian', status: 'active' },
        { id: 'lux', status: 'active' },
      ],
      liveSeason: { enabled: true, houseStoryVersion: 2 },
    }
    const familiarityByDay: number[] = []
    for (let week = 1; week <= 5; week++) {
      const batch = prepareWeekSeedBatch(
        { game: { ...game, week }, social },
        {
          dramaMode: false,
          familyGroups: {},
        }
      )!
      expect(batch.operations).not.toContainEqual(
        expect.objectContaining({
          payload: expect.objectContaining({ tags: expect.arrayContaining(['alliance']) }),
        })
      )
      applyWeekSeedBatchToSocialState(social, batch)
      const edge = social.reality.relationships.kian.lux
      familiarityByDay.push(edge.familiarity)
      expect(edge.lastMeaningfulInteraction).toBeUndefined()
    }
    expect(
      familiarityByDay.slice(1).map((value, index) => value - familiarityByDay[index]!)
    ).toEqual([1, 2, 2, 2])
    expect(social.reality.relationships.kian.lux.familiarity).toBeGreaterThanOrEqual(8)
    expect(Object.values(social.reality.alliances)).toHaveLength(0)
  })

  it('pins twin echoes and applies no new ambient writes to inactive actors', () => {
    const relationships = {
      lia: { rae: { affinity: 10, tags: [] } },
      ali: { rae: { affinity: 10, tags: [] } },
      rae: { lia: { affinity: 10, tags: [] }, ali: { affinity: 10, tags: [] } },
    }
    const state: WeekSeedState = {
      game: {
        week: 2,
        seed: 843,
        dramaSocialMode: true,
        players: [
          { id: 'lia', status: 'active' },
          { id: 'ali', status: 'active' },
          { id: 'rae', status: 'active', isUser: true },
          { id: 'nova', status: 'evicted' },
        ],
      },
      social: { relationships, socialMemory: {} },
    }
    const pinned = prepareWeekSeedBatch(state, {
      dramaMode: true,
      familyGroups: { lia: 'twins', ali: 'twins' },
    })!
    const withoutFamilies = prepareWeekSeedBatch(state, {
      dramaMode: true,
      familyGroups: {},
    })!
    expect(pinned.operations.length).toBeGreaterThan(withoutFamilies.operations.length)
    expect(pinned.moods.map((mood) => mood.actorId)).toEqual(['lia', 'ali', 'rae'])
    expect(JSON.stringify(pinned)).not.toContain('nova')

    const social: WeekSeedSocialState = {
      relationships: structuredClone(relationships),
      reality: createInitialRealityDomainState(relationships),
    }
    ensureRealityActors(social.reality, ['lia', 'ali', 'rae', 'nova'])
    const inactiveBefore = structuredClone(social.reality.contestants.nova)
    applyWeekSeedBatchToSocialState(social, pinned)
    expect(social.reality.contestants.nova).toEqual(inactiveBefore)
    expect(social.reality.relationships.lia.rae.lastAmbientFamiliarityDay).toBe(2)
    expect(social.reality.events).toEqual([])
  })

  it('keeps an unresolved grievance while ambient familiarity grows only once per day', () => {
    const relationships = { lia: { rae: { affinity: -20, tags: [] } } }
    const social: WeekSeedSocialState = {
      relationships: structuredClone(relationships),
      reality: createInitialRealityDomainState(relationships),
    }
    const edge = social.reality.relationships.lia.rae
    edge.unresolvedGrievanceIds = ['prior-betrayal']
    edge.resentment = 42
    edge.suspicion = 31
    edge.fear = 17
    const familiarity = edge.familiarity
    const payload = { sourceId: 'lia', targetId: 'rae', socialDelta: 2, day: 2 }

    applyWeekSeedAmbientRelationship(social, payload)
    applyWeekSeedAmbientRelationship(social, payload)

    expect(edge.unresolvedGrievanceIds).toEqual(['prior-betrayal'])
    expect(edge.resentment).toBe(42)
    expect(edge.suspicion).toBe(31)
    expect(edge.fear).toBe(17)
    expect(edge.familiarity).toBe(familiarity + 1)
    expect(edge.lastAmbientFamiliarityDay).toBe(2)
  })

  it('settles mood within its canonical bounds without inventing memories', () => {
    const social: WeekSeedSocialState = {
      relationships: {},
      reality: createInitialRealityDomainState(),
    }
    ensureRealityActors(social.reality, ['lia'])
    const contestant = social.reality.contestants.lia
    contestant.mood.valence = 99
    contestant.mood.arousal = -99
    contestant.stress = 1
    contestant.socialEnergy = 99
    contestant.emotions.joy = 99

    applyWeekSeedBatchToSocialState(social, {
      operations: [],
      moods: [
        {
          actorId: 'lia',
          valenceDelta: 5,
          arousalDelta: -4,
          stressDelta: -3,
          socialEnergyDelta: 4,
        },
      ],
    })

    expect(contestant.mood).toEqual({ valence: 100, arousal: -100, control: 0 })
    expect(contestant.stress).toBe(0)
    expect(contestant.socialEnergy).toBe(100)
    expect(contestant.emotions.joy).toBe(100)
    expect(social.reality.memoriesByOwner).toEqual({})
  })
})

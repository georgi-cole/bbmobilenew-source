import { describe, expect, it } from 'vitest'
import HOUSEGUESTS from '../../data/houseguests'
import { RESERVE_HOUSEGUESTS } from '../../data/reserveHouseguests'
import { MYSTERY_WILDCARD_BIOS } from '../../components/HousematesBioCinematic/housematesBioData'
import { plannedNpcMove } from '../../ai/npcSeasonPlan'
import {
  createConversationFixture,
  conversationTestPlayer,
} from '../../live/season/conversationTestFixtures'
import { applyMinigameWinner, publishCompetitionResult } from '../../store/gameSlice'
import type { GameState } from '../../types'
import { getHousemateCharacter, readHousemateMood } from '../housemateCharacter'
import { npcSeasonPlanningMiddleware, planNpcSeason } from '../npcSeasonPlanning'
import { recordRealityCeremonyOutcome } from '../reality/ceremonies'
import { reflectOnObservedCommitments, retrieveMemories } from '../reality/memory'
import { appendRealityEvent } from '../reality/events'
import {
  planRelationshipStoryBeat,
  resolveRelationshipStoryResponse,
} from '../reality/relationshipAutonomy'
import { getRealityRelationship } from '../reality/relationships'
import { createInitialRealityDomainState } from '../reality/state'
import type { RealityMemory } from '../reality/types'

const dedicatedLive = {
  version: 1,
  enabled: true,
  weekendsEnabled: false,
  appliedReplyIds: [],
  houseStoryVersion: 2,
} satisfies NonNullable<GameState['liveSeason']>

describe('housemate characters', () => {
  it('gives each named main and reserve player an individual voice in both languages', () => {
    const ids = [
      ...new Set(
        [...HOUSEGUESTS, ...RESERVE_HOUSEGUESTS, ...MYSTERY_WILDCARD_BIOS].map(({ id }) => id)
      ),
    ]
    const characters = ids.map(getHousemateCharacter)
    expect(new Set(characters.map(({ voice }) => voice.en.friend)).size).toBe(ids.length)
    expect(new Set(characters.map(({ voice }) => voice.bg.friend)).size).toBe(ids.length)
    expect(getHousemateCharacter('custom-housemate')).toEqual(
      getHousemateCharacter('custom-housemate')
    )
    expect(getHousemateCharacter('kian').traits.loyalty).toBeGreaterThan(
      getHousemateCharacter('zed').traits.loyalty
    )
    expect(getHousemateCharacter('lux').traits.gossipPropensity).toBeLessThan(
      getHousemateCharacter('nova').traits.gossipPropensity
    )
  })

  it('gives the same published win different emotional consequences for friends and rivals', () => {
    const reality = createInitialRealityDomainState()
    Object.assign(getRealityRelationship(reality, 'mimi', 'lux'), {
      trust: 85,
      warmth: 88,
      intimacy: 50,
      loyalty: 72,
    })
    Object.assign(getRealityRelationship(reality, 'rae', 'lux'), {
      trust: -50,
      suspicion: 60,
      perceivedThreat: 80,
    })
    const record = {
      kind: 'POWER_WON' as const,
      day: 3,
      phase: 'loh_results',
      actorId: 'lux',
      targetIds: [],
      witnessIds: ['mimi', 'rae', 'lux'],
      tags: ['loh'],
      characterReactions: true,
      publicEligible: false,
    }
    const first = recordRealityCeremonyOutcome(reality, record)
    expect(readHousemateMood(reality, 'non-witness')).toBe('composed')
    expect(reality.contestants.mimi.emotions.joy).toBeGreaterThan(14)
    expect(reality.contestants.rae.emotions.joy).toBe(0)
    expect(reality.contestants.rae.emotions.fear).toBeGreaterThan(
      reality.contestants.mimi.emotions.fear
    )
    const fear = reality.contestants.rae.emotions.fear
    expect(recordRealityCeremonyOutcome(reality, record).id).toBe(first.id)
    expect(reality.contestants.rae.emotions.fear).toBe(fear)

    const second = recordRealityCeremonyOutcome(reality, {
      ...record,
      phase: 'pos_results',
      tags: ['safety'],
    })
    expect(second.id).not.toBe(first.id)
    expect(reality.contestants.rae.emotions.fear).toBeGreaterThan(fear)
  })

  it('plans and appraises first-frame Safety knowledge before the award changes the phase', () => {
    const { state, dispatch } = createConversationFixture(
      {
        phase: 'pos_comp',
        liveSeason: dedicatedLive,
        posWinnerId: null,
      },
      20,
      { middleware: [npcSeasonPlanningMiddleware] }
    )
    const game = state().game
    const publication = publishCompetitionResult({
      gameId: game.gameId,
      day: game.week,
      phase: 'pos_comp',
      winnerIds: ['finn'],
    })
    dispatch(publication)
    expect(state().game.phase).toBe('pos_comp')
    expect(state().game.posWinnerId).toBeNull()
    expect(state().game.npcPlanning?.reason).toBe('safety_holder')
    expect(
      state().social.reality.events.find((event) => event.tags.includes('safety'))?.actorId
    ).toBe('finn')
    const joy = state().social.reality.contestants.finn.emotions.joy

    dispatch(publication)
    dispatch(applyMinigameWinner({ winnerId: 'finn', skipSeasonUpdate: true }))
    expect(state().game.posWinnerId).toBe('finn')
    expect(
      state().social.reality.events.filter((event) => event.tags.includes('safety'))
    ).toHaveLength(1)
    expect(state().social.reality.contestants.finn.emotions.joy).toBe(joy)
  })

  it.each([false, true])(
    'lets a specific past favor change Safety preference with Public Mode %s',
    (publicModeEnabled) => {
      const players = [
        conversationTestPlayer('dex', 'Dex', 'loh'),
        conversationTestPlayer('mimi', 'Mimi', 'pos'),
        conversationTestPlayer('finn', 'Finn', 'nominated'),
        conversationTestPlayer('aria', 'Aria', 'nominated'),
        conversationTestPlayer('human', 'You'),
      ]
      const root = structuredClone(
        createConversationFixture({
          players,
          nomineeIds: ['finn', 'aria'],
          posWinnerId: 'mimi',
          phase: 'pos_results',
          publicModeEnabled,
          liveSeason: dedicatedLive,
        }).state()
      )
      for (const id of ['finn', 'aria']) {
        Object.assign(getRealityRelationship(root.social.reality, 'mimi', id), { trust: 55 })
      }
      const before = planNpcSeason(root)
      expect(before?.reason).toBe('safety_holder')
      root.game.npcPlanning = before ?? undefined
      expect(plannedNpcMove(root.game, 'mimi', 'safety')?.targetId).toBe('aria')
      getRealityRelationship(root.social.reality, 'mimi', 'finn').gratitude = 80
      const after = planNpcSeason(root, new Set(['mimi']))
      expect(after?.plans.dex).toBe(before?.plans.dex)
      root.game.npcPlanning = after ?? undefined
      expect(plannedNpcMove(root.game, 'mimi', 'safety')?.targetId).toBe('finn')
    }
  )

  it('preserves witness scope and recalls the active commitment before unrelated strong memories', () => {
    const reality = createInitialRealityDomainState()
    const base: RealityMemory = {
      id: 'memory',
      ownerId: 'lux',
      eventId: '',
      day: 1,
      phase: 'social_1',
      participantIds: ['lux', 'human'],
      sourceType: 'DIRECT',
      sourceChain: [],
      confidence: 1,
      importance: 0.6,
      surprise: 0.4,
      emotionalValence: 0.4,
      emotionalIntensity: 0.7,
      secrecy: 0.6,
      strategicRelevance: 0.75,
      visibility: 'PAIR_ONLY',
      tags: [],
      relatedPromiseIds: [],
      relatedSecretIds: [],
      recallStrength: 1,
    }
    reality.memoriesByOwner.lux = [
      { ...base, id: 'one', eventId: 'good' },
      { ...base, id: 'secret', eventId: 'secret', importance: 0.99 },
      {
        ...base,
        id: 'commitment',
        eventId: 'deal',
        recallStrength: 0.8,
        relatedPromiseIds: ['promise'],
      },
      { ...base, id: 'duplicate', eventId: 'deal', recallStrength: 0.64 },
    ]
    expect(
      retrieveMemories(reality, 'lux', {
        day: 3,
        participantIds: ['human'],
        preferPersonal: true,
        activePromiseIds: ['promise'],
        allowedEventIds: new Set(['good', 'deal']),
        limit: 3,
      }).map(({ id }) => id)
    ).toEqual(['commitment', 'one'])
  })

  it('updates a private reliability read only when the observer can learn the resolution', () => {
    const reality = createInitialRealityDomainState()
    const at = { day: 3, phase: 'social_2' }
    const event = appendRealityEvent(reality, {
      ...at,
      actorId: 'lux',
      targetIds: ['mimi'],
      participantIds: ['lux', 'mimi'],
      witnessIds: [],
      type: 'CONFIDENCE_BROKEN',
      visibility: 'PAIR_ONLY',
      outcome: 'SUCCESS',
      reason: 'One direct participant disclosed the confidence.',
      tags: [],
      relatedFactIds: [],
      relatedPromiseIds: [],
      relatedThreadIds: [],
      publicEligible: false,
      juryEligible: false,
    })
    reality.promises.agreement = {
      id: 'agreement',
      kind: 'keep_confidence',
      promisorId: 'lux',
      beneficiaryIds: ['mimi'],
      witnessIds: ['kian'],
      createdAt: { day: 2, phase: 'social_1' },
      resolvedAt: at,
      resolutionEventId: event.id,
      stakes: 0.6,
      scope: {},
      status: 'BROKEN',
    }
    expect(reflectOnObservedCommitments(reality, 'kian', at).size).toBe(0)
    expect(reflectOnObservedCommitments(reality, 'mimi', at).get('lux')).toEqual({
      keptEventIds: [],
      brokenEventIds: [event.id],
    })
    expect(reflectOnObservedCommitments(reality, 'mimi', { day: 3, phase: 'social_1' }).size).toBe(
      0
    )
    expect(reflectOnObservedCommitments(reality, 'mimi', { day: 10, phase: 'social_1' }).size).toBe(
      0
    )
  })

  it('lets cautious and direct characters respond differently to the same unease and respects a refusal', () => {
    const reality = createInitialRealityDomainState()
    const at = { day: 3, phase: 'social_1' }
    for (const id of ['rae', 'lux']) {
      getRealityRelationship(reality, id, 'human').suspicion = 60
    }
    const beat = (ownerId: string) =>
      planRelationshipStoryBeat(reality, {
        at,
        ownerId,
        targetId: 'human',
        characterAware: true,
      })
    expect(beat('rae')?.intent).toBe('CONFRONT')
    expect(beat('lux')?.intent).toBe('SEEK_REASSURANCE')
    resolveRelationshipStoryResponse(reality, {
      ownerId: 'lux',
      targetId: 'human',
      intent: 'SEEK_REASSURANCE',
      at,
      responseType: 'decline',
      eventId: 'human-declines-discussion',
    })
    expect(beat('lux')).toBeNull()
    expect(beat('rae')?.intent).toBe('CONFRONT')
  })
})

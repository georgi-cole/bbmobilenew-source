import { beforeEach, describe, expect, it } from 'vitest'
import { buildLiveSeasonContext, type LiveSeasonContextState } from '../../src/live/season/context'
import { getLiveSeasonContextKey } from '../../src/live/season/protocol'
import { createInitialGameState } from '../../src/store/gameSlice'
import {
  createDirectedRelationship,
  createInitialRealityDomainState,
} from '../../src/social/reality/state'
import { appendRealityEvent } from '../../src/social/reality/events'
import { remember } from '../../src/social/reality/memory'
import type { RealityMemory, RealityPromise } from '../../src/social/reality/types'
import type { GameState } from '../../src/types'

function fixture(): LiveSeasonContextState {
  const game = createInitialGameState({ seed: 42 })
  game.gameId = 'live-context-season'
  game.liveSeason = { version: 1, enabled: true, weekendsEnabled: false, appliedReplyIds: [] }
  game.week = 7
  game.phase = 'social_2'
  game.players = [
    { id: 'human', name: 'Georgi', isUser: true, status: 'active', sex: 'Male', avatar: '' },
    ...['lia', 'ali', 'rae', 'nova', 'finn'].map((id) => ({
      id,
      name: id,
      status: 'active' as const,
      sex: id === 'finn' ? 'Male' : 'Female',
      avatar: '',
    })),
  ]
  game.lohId = 'lia'
  game.nomineeIds = ['nova', 'finn']
  game.posWinnerId = 'rae'
  game.povSavedId = 'ali'
  game.povProtectedIds = ['ali']
  game.votes = { rae: 'PRIVATE_BALLOT_SENTINEL' }
  game.tvFeed = [{ id: 'future', text: 'PRIVATE_TV_SENTINEL', type: 'game', timestamp: 0 }]
  game.lohNominationPlan = { targetId: 'PRIVATE_PLAN_SENTINEL' } as GameState['lohNominationPlan']
  game.twinShockConsumed = false
  game.twinShockDiscoveredByUser = false
  game.twinShock!.status = 'day4_pending'
  const reality = createInitialRealityDomainState()
  reality.relationships.lia = { human: createDirectedRelationship('lia', 'human', 20) }
  reality.relationships.rae = {
    human: { ...createDirectedRelationship('rae', 'human'), perceivedLabel: 'ENEMY' },
  }
  return {
    game,
    social: { reality },
    finale: { isComplete: false, finalistIds: [] },
    settings: { localization: { language: 'bg-BG' } },
  }
}

function addEvent(
  state: LiveSeasonContextState,
  kind: string,
  participantIds: string[],
  visibility: 'PRIVATE' | 'HOUSE_PUBLIC'
) {
  return appendRealityEvent(state.social.reality, {
    day: 6,
    phase: 'social_1',
    type: kind,
    actorId: participantIds[0],
    participantIds,
    targetIds: participantIds.slice(1),
    witnessIds: [],
    visibility,
    outcome: 'SUCCESS',
    reason: 'PRIVATE_REASON_NOT_PROJECTED',
    tags: [],
    relatedFactIds: [],
    relatedPromiseIds: [],
    relatedThreadIds: [],
    publicEligible: visibility === 'HOUSE_PUBLIC',
    juryEligible: false,
  })
}

describe('LIVE actor context from the real game', () => {
  beforeEach(() => localStorage.clear())

  it('uses the current day, phase, actual block and saved Safety outcome without future decisions', () => {
    const state = fixture()
    const context = buildLiveSeasonContext(state, 'lia')!
    expect(context).toMatchObject({
      seasonId: state.game.gameId,
      day: 7,
      phase: 'social_2',
      language: 'bg',
      lohId: 'lia',
      nomineeIds: ['nova', 'finn'],
      safetyWinnerId: 'rae',
      safetySavedId: 'ali',
      immuneIds: ['lia', 'ali'],
      humanActive: true,
      gameOver: false,
    })
    // Holding Safety is distinct from being saved by it.
    expect(context.immuneIds).not.toContain('rae')
    // Older saves can record the completed save without a separate protected list.
    delete state.game.povProtectedIds
    expect(buildLiveSeasonContext(state, 'lia')!.immuneIds).toContain('ali')
    expect(context.actor.relationships).toEqual([
      expect.objectContaining({ targetId: 'human', warmth: 20 }),
    ])
    expect(JSON.stringify(context)).not.toMatch(/PRIVATE_(BALLOT|TV|PLAN)_SENTINEL/)
    expect(context.actor.relationships.some((edge) => edge.label === 'ENEMY')).toBe(false)
    const key = getLiveSeasonContextKey(context)
    state.game.nomineeIds = ['human', 'finn']
    expect(getLiveSeasonContextKey(buildLiveSeasonContext(state, 'lia')!)).not.toBe(key)
  })

  it('projects only this actor’s memories, beliefs, promises and visible events', () => {
    const state = fixture()
    const ownEvent = addEvent(state, 'OWN_PRIVATE_CONVERSATION', ['lia', 'human'], 'PRIVATE')
    const hiddenEvent = addEvent(state, 'HIDDEN_OTHER_CONVERSATION', ['rae', 'nova'], 'PRIVATE')
    addEvent(state, 'PUBLIC_CEREMONY', ['rae'], 'HOUSE_PUBLIC')
    const memory = (ownerId: string, eventId: string, id: string): RealityMemory => ({
      id,
      ownerId,
      eventId,
      day: 6,
      phase: 'social_1',
      participantIds: ['human', ownerId],
      sourceType: 'DIRECT',
      sourceChain: [],
      confidence: 1,
      importance: 1,
      surprise: 0,
      emotionalValence: 0,
      emotionalIntensity: 1,
      secrecy: 1,
      strategicRelevance: 1,
      visibility: 'PRIVATE',
      tags: ['anchor'],
      relatedPromiseIds: [],
      relatedSecretIds: [],
      recallStrength: 1,
    })
    remember(state.social.reality, memory('lia', ownEvent.id, 'own-memory'))
    remember(state.social.reality, memory('rae', hiddenEvent.id, 'other-memory'))
    state.social.reality.beliefsByOwner.lia = {
      own: {
        id: 'own',
        ownerId: 'lia',
        propositionType: 'OWN_BELIEF',
        subjectIds: ['human'],
        value: 'known',
        confidence: 1,
        supportingMemoryIds: [],
        contradictingBeliefIds: [],
        sourceChain: [],
        lastUpdatedDay: 6,
        status: 'ACTIVE',
      },
    }
    state.social.reality.beliefsByOwner.rae = {
      hidden: {
        ...state.social.reality.beliefsByOwner.lia.own,
        id: 'hidden',
        ownerId: 'rae',
        propositionType: 'HIDDEN_OTHER_BELIEF',
      },
    }
    const promise = (id: string, promisorId: string): RealityPromise => ({
      id,
      kind: id,
      promisorId,
      beneficiaryIds: ['human'],
      witnessIds: [],
      createdAt: { day: 6, phase: 'social_1' },
      stakes: 1,
      scope: {},
      status: 'ACTIVE',
    })
    state.social.reality.promises = {
      own: promise('OWN_PROMISE', 'lia'),
      hidden: promise('HIDDEN_OTHER_PROMISE', 'rae'),
    }
    const context = buildLiveSeasonContext(state, 'lia')!
    expect(context.actor.events.map((event) => event.kind)).toEqual([
      'OWN_PRIVATE_CONVERSATION',
      'PUBLIC_CEREMONY',
    ])
    expect(context.actor.memories).toEqual([
      expect.objectContaining({ kind: 'OWN_PRIVATE_CONVERSATION' }),
    ])
    expect(context.actor.beliefs.map((belief) => belief.kind)).toEqual(['OWN_BELIEF'])
    expect(context.actor.promises.map((entry) => entry.kind)).toEqual(['OWN_PROMISE'])
    expect(JSON.stringify(context)).not.toMatch(/HIDDEN_OTHER|PRIVATE_REASON_NOT_PROJECTED/)
  })

  it('keeps unrevealed twins private, recognizes either reveal, and expires welcome protection', () => {
    const state = fixture()
    expect(buildLiveSeasonContext(state, 'rae')!.twinsPublic).toBe(false)
    state.game.players.find((player) => player.id === 'lia')!.twinMode = 'combined'
    expect(buildLiveSeasonContext(state, 'rae')!.twinsPublic).toBe(true)
    delete state.game.players.find((player) => player.id === 'lia')!.twinMode
    state.game.twinShockConsumed = true
    state.game.twinShock!.status = 'resolved_mission_success'
    expect(buildLiveSeasonContext(state, 'rae')!.twinsPublic).toBe(true)
    state.game.houseWelcome = {
      version: 2,
      beat: 'done',
      guestIds: ['lia', 'rae', 'finn'],
      wheelSafeIds: ['human'],
    }
    state.game.week = 1
    expect(buildLiveSeasonContext(state, 'lia')!.immuneIds).toContain('human')
    state.game.week = 2
    expect(buildLiveSeasonContext(state, 'lia')!.immuneIds).not.toContain('human')
  })

  it('uses current cast exits and finalist status, and rejects non-LIVE or invalid actors', () => {
    const state = fixture()
    state.game.players.forEach((player) => {
      if (['ali', 'rae', 'nova'].includes(player.id)) player.status = 'jury'
    })
    const context = buildLiveSeasonContext(state, 'lia')!
    expect(context.activeIds).toEqual(['human', 'lia', 'finn'])
    expect(context.juryIds).toEqual(['ali', 'rae', 'nova'])
    expect(context.finalistIds).toEqual(['human', 'lia', 'finn'])
    state.finale!.isComplete = true
    expect(buildLiveSeasonContext(state, 'lia')!.gameOver).toBe(true)
    expect(buildLiveSeasonContext(state, 'human')).toBeNull()
    expect(buildLiveSeasonContext(state, 'missing')).toBeNull()
    delete state.game.liveSeason
    expect(buildLiveSeasonContext(state, 'lia')).toBeNull()
  })
})

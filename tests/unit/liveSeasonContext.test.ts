import { beforeEach, describe, expect, it } from 'vitest'
import { buildLiveSeasonContext, type LiveSeasonContextState } from '../../src/live/season/context'
import { getLiveSeasonContextKey } from '../../src/live/season/protocol'
import { createInitialGameState } from '../../src/store/gameSlice'
import {
  createDirectedRelationship,
  createInitialRealityDomainState,
} from '../../src/social/reality/state'
import { appendRealityEvent } from '../../src/social/reality/events'
import { recordRealityCeremonyOutcome } from '../../src/social/reality/ceremonies'
import { remember } from '../../src/social/reality/memory'
import { createRealityAlliance } from '../../src/social/reality/relationshipForms'
import { createIncomingInteraction } from '../../src/social/incomingInteractionFactory'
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

  it('keeps published day results alongside newer chat and gives each speaker their own agenda', () => {
    const state = fixture()
    const { game } = state
    const domain = state.social.reality
    const watch = {
      day: game.week,
      witnessIds: game.players.map((player) => player.id),
      publicEligible: false,
      reason: 'PRIVATE_ENGINE_REASON',
    }
    recordRealityCeremonyOutcome(domain, {
      ...watch,
      kind: 'POWER_WON',
      phase: 'loh_results',
      actorId: 'lia',
      targetIds: [],
      tags: ['loh'],
    })
    recordRealityCeremonyOutcome(domain, {
      ...watch,
      kind: 'NOMINATIONS_LOCKED',
      phase: 'nomination_results',
      actorId: 'lia',
      targetIds: ['ali', 'nova'],
      nominationStage: 'INITIAL_NOMINATION',
    })
    recordRealityCeremonyOutcome(domain, {
      ...watch,
      kind: 'SAFETY_USED',
      phase: 'pos_ceremony_results',
      actorId: 'rae',
      targetIds: ['ali'],
    })
    recordRealityCeremonyOutcome(domain, {
      ...watch,
      kind: 'NOMINATIONS_LOCKED',
      phase: 'pos_ceremony_results',
      actorId: 'lia',
      targetIds: ['finn'],
      nominationStage: 'REPLACEMENT',
    })
    for (let i = 0; i < 12; i++)
      addEvent(state, 'LIVE_CONVERSATION', ['lia', 'human'], 'PRIVATE').day = game.week

    const identity = {
      competitionDrive: 0.4,
      emotionalVolatility: 0.4,
      audienceFocus: 0.4,
      survivalFocus: 0.4,
    }
    game.players.find(({ id }) => id === 'lia')!.aiGameIdentity = {
      ...identity,
      archetype: 'loyal_anchor',
      temperament: 'calm',
    }
    game.players.find(({ id }) => id === 'rae')!.aiGameIdentity = {
      ...identity,
      archetype: 'strategic_operator',
      temperament: 'secretive',
    }

    const lia = buildLiveSeasonContext(state, 'lia')!.actor
    const rae = buildLiveSeasonContext(state, 'rae')!.actor
    expect(lia.events.filter(({ kind }) => kind.startsWith('CEREMONY_'))).toEqual([
      expect.objectContaining({ actorId: 'lia', detail: 'Won Leader of the Hub.' }),
      expect.objectContaining({
        actorId: 'lia',
        targetIds: ['ali', 'nova'],
        detail: 'Opening nominations were announced.',
      }),
      expect.objectContaining({
        actorId: 'rae',
        targetIds: ['ali'],
        detail: 'Used Safety to save the listed housemates.',
      }),
      expect.objectContaining({
        actorId: 'lia',
        targetIds: ['finn'],
        detail: 'These housemates were added as replacements.',
      }),
    ])
    expect(lia.events.at(-1)?.kind).toBe('LIVE_CONVERSATION')
    expect(rae.events.some(({ kind }) => kind === 'LIVE_CONVERSATION')).toBe(false)
    expect(lia.objectives).toEqual([
      { kind: 'PRIMARY_GAME_GOAL', targetId: 'lia', detail: 'manage nomination fallout' },
      { kind: 'STRATEGIC_TEMPERAMENT', targetId: 'lia', detail: 'loyal anchor, calm' },
    ])
    expect(rae.objectives).toEqual([
      { kind: 'PRIMARY_GAME_GOAL', targetId: 'rae', detail: 'defend safety decision' },
      { kind: 'STRATEGIC_TEMPERAMENT', targetId: 'rae', detail: 'strategic operator, secretive' },
    ])
    expect(JSON.stringify({ lia, rae })).not.toContain('PRIVATE_ENGINE_REASON')

    game.week++
    game.phase = 'social_1'
    expect(buildLiveSeasonContext(state, 'lia')!.actor.objectives).toEqual([
      { kind: 'STRATEGIC_TEMPERAMENT', targetId: 'lia', detail: 'loyal anchor, calm' },
    ])
  })

  it('waits for the opening nominations to be public before adding their result or fallout', () => {
    const state = fixture()
    const { game } = state
    game.phase = 'nominations'
    recordRealityCeremonyOutcome(state.social.reality, {
      day: game.week,
      phase: 'nominations',
      kind: 'NOMINATIONS_LOCKED',
      actorId: 'lia',
      targetIds: ['nova', 'finn'],
      witnessIds: game.players.map((player) => player.id),
      publicEligible: true,
    })
    const before = buildLiveSeasonContext(state, 'nova')!.actor
    expect(before.events).toEqual([])
    expect(before.memories).toEqual([])
    expect(before.beliefs).toEqual([])
    expect(before.objectives).toEqual([])
    game.phase = 'nomination_results'
    const after = buildLiveSeasonContext(state, 'nova')!.actor
    expect(after.events.at(-1)).toMatchObject({
      actorId: 'lia',
      targetIds: ['nova', 'finn'],
      kind: 'CEREMONY_NOMINATIONS_LOCKED',
    })
    expect(after.objectives).toContainEqual({
      kind: 'PRIMARY_GAME_GOAL',
      targetId: 'nova',
      detail: 'survive the vote',
    })
  })

  it('remembers the slate Finn told his alliance and the real nominations that broke it up', () => {
    const state = fixture()
    const {
      game,
      social: { reality },
    } = state
    game.players = [
      game.players[0],
      ...['Finn', 'Quinn', 'Ash', 'Kai', 'Jax', 'Kian'].map((name) => ({
        id: name.toLowerCase(),
        name,
        status: 'active' as const,
        avatar: '',
        sex: 'Male' as const,
      })),
    ]
    const members = ['human', 'finn', 'quinn', 'ash']
    createRealityAlliance(reality, {
      id: 'group',
      kind: 'GROUP',
      founderIds: members,
      memberIds: [],
      purpose: 'Mutual protection',
      name: 'The Watch',
      at: { day: game.week, phase: 'social_1' },
      leaderId: 'finn',
    }).status = 'ACTIVE'
    game.lohId = 'finn'
    game.phase = 'nomination_results'
    game.nomineeIds = ['ash', 'kian']
    game.liveSeason!.conversationEntries = [
      {
        id: 'opening-line',
        requestId: 'opening-line',
        targetId: 'finn',
        allianceId: 'group',
        audienceIds: members,
        day: game.week,
        phase: 'social_1',
        createdAt: 1,
        source: 'ai',
        reply: 'I’m planning to nominate Kai and Jax.',
        status: 'completed',
      },
    ]
    const witnessIds = game.players.map((player) => player.id)
    recordRealityCeremonyOutcome(reality, {
      kind: 'NOMINATIONS_LOCKED',
      actorId: 'finn',
      targetIds: game.nomineeIds,
      day: game.week,
      phase: game.phase,
      witnessIds,
      eligibleAlternativeIds: ['kai', 'jax'],
      publicEligible: false,
    })
    const ash = buildLiveSeasonContext(state, 'ash', '', 'group')!.actor
    expect(ash.events).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'ALLIANCE_BETRAYAL', actorId: 'finn', targetIds: ['ash'] }),
        expect.objectContaining({
          kind: 'LIVE_NOMINATION_PLAN_CHANGED',
          actorId: 'finn',
          targetIds: ['ash', 'kian'],
          detail: expect.stringContaining('planned to nominate Kai and Jax'),
        }),
      ])
    )
    expect(
      buildLiveSeasonContext(state, 'kai')!.actor.events.some(({ kind }) =>
        ['LIVE_NOMINATION_PLAN_CHANGED', 'ALLIANCE_BETRAYAL'].includes(kind)
      )
    ).toBe(false)

    recordRealityCeremonyOutcome(reality, {
      kind: 'SAFETY_USED',
      actorId: 'jax',
      targetIds: ['kian'],
      day: game.week,
      phase: 'pos_ceremony_results',
      witnessIds,
      publicEligible: false,
    })
    game.nomineeIds = ['ash', 'quinn']
    game.phase = 'social_2'
    recordRealityCeremonyOutcome(reality, {
      kind: 'NOMINATIONS_LOCKED',
      actorId: 'finn',
      targetIds: ['quinn'],
      day: game.week,
      phase: game.phase,
      nominationStage: 'REPLACEMENT',
      witnessIds,
      eligibleAlternativeIds: ['kai'],
      publicEligible: false,
    })
    expect(buildLiveSeasonContext(state, 'quinn', '', 'group')).toBeNull()
    const quinn = buildLiveSeasonContext(state, 'quinn')!.actor
    expect(quinn.sharedAlliances).toEqual([])
    expect(quinn.events).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: 'ALLIANCE_ENDED',
          detail: 'The Watch broke up after a second member was put on the block by an ally.',
        }),
        expect.objectContaining({
          kind: 'LIVE_NOMINATION_PLAN_CHANGED',
          targetIds: ['ash', 'kian'],
        }),
      ])
    )
  })

  it('projects only this actor’s memories, beliefs, promises and visible events', () => {
    const state = fixture()
    const ownEvent = addEvent(state, 'OWN_PRIVATE_CONVERSATION', ['lia', 'human'], 'PRIVATE')
    ownEvent.reason = 'I remember our private agreement about the risk.'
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
      expect.objectContaining({ kind: 'OWN_PRIVATE_CONVERSATION', detail: ownEvent.reason }),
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

  it('keeps the LOH own plan and per-listener decoy private from other actors', () => {
    const state = fixture()
    state.game.lohNominationPlan = {
      week: 7,
      lohId: 'lia',
      revision: 3,
      targetId: 'nova',
      backupTargetId: 'rae',
      pawnIds: ['ali'],
      initialNomineeIds: ['nova', 'ali'],
      strategy: 'direct',
      status: 'planned',
      selectionBasis: 'strategy',
      targetScore: 10,
      backdoorChance: 0,
    }
    state.game.lohSocialPlan = {
      week: 7,
      lohId: 'lia',
      currentTargetId: 'nova',
      backupTargetId: 'rae',
      askCountsByPlayerId: { human: 1 },
      disclosedTargetByPlayerId: { human: 'finn' },
      disclosureOutcomeByPlayerId: { human: 'false' },
    }
    const own = buildLiveSeasonContext(state, 'lia')!
    expect(own.actor.ownNominationPlan).toMatchObject({
      targetId: 'nova',
      nomineeIds: ['nova', 'ali'],
      revision: 3,
    })
    expect(own.actor.listenerDisclosure).toEqual({
      outcome: 'false',
      targetId: 'finn',
      askCount: 1,
    })
    expect(buildLiveSeasonContext(state, 'rae')!.actor.ownNominationPlan).toBeUndefined()
    const key = getLiveSeasonContextKey(own)
    state.game.lohNominationPlan.revision = 4
    expect(getLiveSeasonContextKey(buildLiveSeasonContext(state, 'lia')!)).not.toBe(key)
  })

  it('prioritizes mentioned late-roster relationships without changing the social revision', () => {
    const state = fixture()
    for (let index = 0; index < 14; index++) {
      const id = `guest${index}`
      state.game.players.push({ id, name: id, status: 'active', avatar: '' })
      state.social.reality.relationships.lia[id] = createDirectedRelationship('lia', id, index)
    }
    const ordinary = buildLiveSeasonContext(state, 'lia')!
    const focused = buildLiveSeasonContext(state, 'lia', 'Can I trust guest13?')!
    expect(focused.actor.relationships[0].targetId).toBe('human')
    expect(focused.actor.relationships[1].targetId).toBe('guest13')
    expect(ordinary.actor.relationships.some((edge) => edge.targetId === 'guest13')).toBe(false)
    expect(getLiveSeasonContextKey(focused)).toBe(getLiveSeasonContextKey(ordinary))
    state.social.reality.relationships.lia.human.trust += 1
    expect(getLiveSeasonContextKey(buildLiveSeasonContext(state, 'lia')!)).not.toBe(
      getLiveSeasonContextKey(ordinary)
    )
  })

  it('includes current offers, canonical outcomes and actual investigation status', () => {
    const state = fixture()
    const offer = createIncomingInteraction({
      id: 'existing-offer',
      fromId: 'lia',
      type: 'deal_offer',
      text: 'Can we compare plans?',
      week: 7,
      phase: 'social_2',
      responsePolicy: 'required',
    })
    state.social.incomingInteractions = [offer]
    state.game.liveSeason!.conversationEntries = [
      {
        id: 'entry',
        requestId: 'real-action',
        targetId: 'lia',
        day: 7,
        phase: 'social_2',
        createdAt: 1,
        source: 'guided',
        reply: 'The pact was accepted.',
        status: 'completed',
      },
    ]
    state.game.liveSeason!.tasks = [
      {
        id: 'task',
        requesterId: 'human',
        actorId: 'lia',
        contactId: 'rae',
        topic: 'safety_plan',
        day: 7,
        phase: 'social_2',
        status: 'scheduled',
        result: 'NOT_YET_REPORTED',
      },
    ]
    const context = buildLiveSeasonContext(state, 'lia')!
    expect(context.actor.incomingOffers).toEqual([
      expect.objectContaining({ id: offer.id, choices: expect.any(Array) }),
    ])
    expect(context.actor.canonicalConversation?.[0].reply).toBe('The pact was accepted.')
    expect(context.actor.tasks?.[0]).toMatchObject({ status: 'scheduled' })
    expect(JSON.stringify(context)).not.toContain('NOT_YET_REPORTED')
    const key = getLiveSeasonContextKey(context)
    offer.resolved = true
    expect(buildLiveSeasonContext(state, 'lia')!.actor.incomingOffers).toEqual([])
    expect(getLiveSeasonContextKey(buildLiveSeasonContext(state, 'lia')!)).not.toBe(key)
  })

  it('conceals unrevealed private promise outcomes from beneficiaries but not the promisor', () => {
    const state = fixture()
    state.social.reality.promises.vote = {
      id: 'vote',
      kind: 'campaign_vote',
      promisorId: 'rae',
      beneficiaryIds: ['lia', 'human'],
      witnessIds: [],
      createdAt: { day: 7, phase: 'social_2' },
      deadline: { day: 7, phase: 'live_vote' },
      stakes: 1,
      scope: { targetId: 'nova', privateBallot: true, resolutionRevealed: false },
      status: 'BROKEN',
    }
    expect(buildLiveSeasonContext(state, 'lia')!.actor.promises[0]).toMatchObject({
      status: 'UNVERIFIED',
      terms: { targetId: 'nova' },
    })
    expect(buildLiveSeasonContext(state, 'rae')!.actor.promises[0]).toMatchObject({
      status: 'BROKEN',
      terms: { outcomePrivate: true },
    })
    state.social.reality.promises.vote.scope.resolutionRevealed = true
    expect(buildLiveSeasonContext(state, 'lia')!.actor.promises[0].status).toBe('BROKEN')
  })

  it('recalls a kept Safety deal from Incoming while filtering other players’ private agreements', () => {
    const state = fixture()
    state.social.commitments = [
      {
        id: 'keep-safety-deal',
        interactionId: 'safety-pitch',
        promisorId: 'human',
        beneficiaryId: 'lia',
        kind: 'use_safety_on_player',
        status: 'kept',
        createdWeek: 7,
        dueWeek: 7,
        resolvedWeek: 7,
      },
    ]
    state.social.reality.promises.hidden = {
      id: 'hidden-pair-deal',
      kind: 'protect',
      promisorId: 'lia',
      beneficiaryIds: ['rae'],
      witnessIds: [],
      createdAt: { day: 7, phase: 'social_1' },
      stakes: 1,
      scope: { targetId: 'rae' },
      status: 'ACTIVE',
      visibility: 'PAIR_ONLY',
    }

    expect(buildLiveSeasonContext(state, 'lia')!.actor.promises).toEqual([
      {
        id: 'keep-safety-deal',
        kind: 'use_safety_on_player',
        promisorId: 'human',
        beneficiaryIds: ['lia'],
        status: 'KEPT',
        deadline: { day: 7, phase: 'pos_ceremony_results' },
        terms: { agreedDay: 7, resolvedDay: 7 },
      },
    ])
    expect(buildLiveSeasonContext(state, 'rae')!.actor.promises).toEqual([])
  })

  it('addresses shared alliances and eligible pending offers without exposing another private roster', () => {
    const state = fixture()
    const domain = state.social.reality
    const shared = createRealityAlliance(domain, {
      id: 'shared-group',
      founderIds: ['human'],
      memberIds: ['lia', 'nova'],
      purpose: 'Mutual protection',
      at: { day: 7, phase: 'social_1' },
    })
    shared.name = 'Our Circle'
    shared.rosterKnowledgeByActor = {
      human: { memberIds: ['human', 'lia'], rosterRevision: 1, name: 'Our Circle' },
      lia: { memberIds: ['human', 'lia', 'nova'], rosterRevision: 2, name: 'Our Circle' },
    }
    createRealityAlliance(domain, {
      id: 'npc-private-group',
      founderIds: ['lia'],
      memberIds: ['ali', 'rae'],
      purpose: 'Private strategy',
      at: { day: 7, phase: 'social_1' },
    })
    domain.allianceManagement.requests['pending-group'] = {
      id: 'pending-group',
      kind: 'FOUND',
      status: 'CONSENT',
      proposerId: 'lia',
      memberIds: ['human', 'lia', 'finn'],
      electorateIds: [],
      officerIds: [],
      votes: {},
      consents: { lia: true },
      name: 'New Circle',
      purpose: 'Protect each other',
      createdAt: { day: 7, phase: 'social_1' },
      deadline: { day: 7, phase: 'week_end' },
    }
    const context = buildLiveSeasonContext(state, 'lia')!
    expect(context.actor.sharedAlliances).toEqual([
      expect.objectContaining({
        id: 'shared-group',
        name: 'Our Circle',
        memberIds: ['human', 'lia'],
      }),
    ])
    expect(context.actor.allianceOffers).toEqual([
      expect.objectContaining({ id: 'pending-group', name: 'New Circle', kind: 'FOUND' }),
    ])
    const key = getLiveSeasonContextKey(context)
    domain.allianceManagement.requests['pending-group'].consents.human = true
    const next = buildLiveSeasonContext(state, 'lia')!
    expect(next.actor.allianceOffers).toEqual([])
    expect(getLiveSeasonContextKey(next)).not.toBe(key)
  })

  it('follows normal Social availability beyond the original two chat windows', () => {
    const state = fixture()
    for (const phase of ['pos_results', 'pos_ceremony', 'live_vote', 'eviction_results'] as const) {
      state.game.phase = phase
      expect(buildLiveSeasonContext(state, 'lia')!.socialAvailable).toBe(true)
    }
    state.game.mode = 'survival'
    expect(buildLiveSeasonContext(state, 'lia')!.socialAvailable).toBe(false)
  })

  it('projects only shared group history and common knowledge, retaining the actual speaker', () => {
    const state = fixture()
    const domain = state.social.reality
    const group = createRealityAlliance(domain, {
      id: 'group',
      founderIds: ['human'],
      memberIds: ['lia', 'ali'],
      purpose: 'Group strategy',
      at: { day: 7, phase: 'social_1' },
    })
    group.kind = 'GROUP'
    const audience = ['human', 'lia', 'ali']
    group.rosterKnowledgeByActor = Object.fromEntries(
      audience.map((id) => [
        id,
        {
          memberIds: [...audience],
          rosterRevision: 1,
        },
      ])
    )
    createRealityAlliance(domain, {
      id: 'secret-pact',
      founderIds: ['lia'],
      memberIds: ['finn'],
      purpose: 'SECRET_MEMBERSHIP',
      at: { day: 7, phase: 'social_1' },
    })
    const privateEvent = addEvent(state, 'PRIVATE_DM_SENTINEL', ['lia', 'human'], 'PRIVATE')
    privateEvent.reason = 'PRIVATE_DM_REASON'
    domain.promises.secret = {
      id: 'secret-promise',
      kind: 'protect',
      promisorId: 'lia',
      beneficiaryIds: ['human'],
      witnessIds: [],
      createdAt: { day: 7, phase: 'social_1' },
      stakes: 1,
      status: 'ACTIVE',
      scope: { terms: 'PRIVATE_PROMISE_SENTINEL' },
    }
    state.game.liveSeason!.conversationEntries = [
      {
        id: 'dm',
        requestId: 'dm',
        targetId: 'lia',
        day: 7,
        phase: 'social_1',
        source: 'ai',
        createdAt: 1,
        reply: 'PRIVATE_CANONICAL_SENTINEL',
        status: 'completed',
      },
      {
        id: 'shared',
        requestId: 'shared',
        targetId: 'lia',
        day: 7,
        phase: 'social_1',
        source: 'ai',
        createdAt: 2,
        reply: 'Lia made this shared statement.',
        status: 'completed',
        allianceId: 'group',
        audienceIds: audience,
      },
    ]
    const projected = buildLiveSeasonContext(state, 'ali', '', 'group')!
    expect(projected.alliance).toMatchObject({ id: 'group', memberIds: ['ali', 'human', 'lia'] })
    expect(projected.actor.canonicalConversation).toEqual([
      expect.objectContaining({ speakerId: 'lia', reply: 'Lia made this shared statement.' }),
    ])
    const lia = buildLiveSeasonContext(state, 'lia', '', 'group')!
    expect(JSON.stringify(lia)).not.toMatch(
      /PRIVATE_DM|PRIVATE_PROMISE|PRIVATE_CANONICAL|SECRET_MEMBERSHIP/
    )
    expect(lia.actor.allies).not.toContain('finn')
    expect(lia.actor.sharedAlliances?.map((entry) => entry.id)).toEqual(['group'])
    expect(lia.actor.incomingOffers).toEqual([])
    const dm = buildLiveSeasonContext(state, 'lia')!
    expect(dm.actor.canonicalConversation?.map((entry) => entry.requestId)).toEqual(['dm'])
    expect(buildLiveSeasonContext(state, 'nova', '', 'group')).toBeNull()
    expect(buildLiveSeasonContext(state, 'lia', '', 'secret-pact')).toBeNull()
    const key = getLiveSeasonContextKey(lia)
    group.memberIds.push('rae')
    for (const id of group.memberIds)
      group.rosterKnowledgeByActor![id] = {
        memberIds: [...group.memberIds],
        rosterRevision: 2,
      }
    const expanded = buildLiveSeasonContext(state, 'rae', '', 'group')!
    expect(expanded.actor.canonicalConversation).toEqual([])
    expect(getLiveSeasonContextKey(buildLiveSeasonContext(state, 'lia', '', 'group')!)).not.toBe(
      key
    )
    group.rosterKnowledgeByActor!.human.memberIds = ['human', 'lia', 'ali']
    expect(buildLiveSeasonContext(state, 'lia', '', 'group')).toBeNull()
  })
})

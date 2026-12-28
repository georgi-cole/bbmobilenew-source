import { describe, expect, it, vi } from 'vitest'
import { prepareLiveSeasonReply } from '../../server/live/seasonChatContext'
import {
  createRealityAlliance,
  removeRealityAllianceMember,
} from '../../src/social/reality/relationshipForms'
import {
  buildAllianceConsultationPlan,
  executeHumanRealityAction,
} from '../../src/social/reality/humanFlow'
import { recordRealityCeremonyOutcome } from '../../src/social/reality/ceremonies'
import { replaceRealityDomain } from '../../src/social/socialSlice'
import { hydrateGame } from '../../src/store/gameSlice'
import { createConversationFixture } from '../../src/live/season/conversationTestFixtures'
import { buildLiveSeasonContext, getLiveSeasonContextKey } from '../../src/live/season/context'
import {
  getLiveConversationMoves,
  confirmLiveAllianceDeparture,
} from '../../src/live/season/commands'
import { applyLiveConversationReceipt } from '../../src/live/season/coordinator'
import {
  getLiveSafetyHuddle,
  recordLiveSafetyPosition,
} from '../../src/live/season/allianceSafetyAdvice'
import { processLiveConversationTasks } from '../../src/live/season/tasks'
import type { LiveSeasonChatRequest } from '../../src/live/season/protocol'
import type { GameState } from '../../src/types'

vi.mock('../../src/live/season/runtime', () => ({
  isLiveSeasonRuntime: true,
  isLocalLiveSeasonRuntime: true,
}))

type Fixture = ReturnType<typeof createConversationFixture>
const zero = { warmth: 0, trust: 0, respect: 0, suspicion: 0 }

function fixture(game: Partial<GameState> = {}) {
  return createConversationFixture(game, 20, { planning: true })
}

function group(instance: Fixture, members: string[] = ['human', 'dex', 'lia']) {
  const domain = structuredClone(instance.state().social.reality)
  const alliance = createRealityAlliance(domain, {
    id: 'group',
    name: 'The Guard',
    kind: 'GROUP',
    founderIds: members,
    memberIds: [],
    purpose: 'Play together',
    at: { day: 1, phase: 'social_1' },
  })
  alliance.status = 'ACTIVE'
  if (members.includes('lia'))
    removeRealityAllianceMember(domain, {
      allianceId: alliance.id,
      actorId: 'lia',
      memberId: 'lia',
      kind: 'VOLUNTARY',
      at: { day: 1, phase: 'social_1' },
    })
  instance.dispatch(replaceRealityDomain(domain))
  return alliance.id
}

function turn(
  instance: Fixture,
  targetId: string,
  text: string,
  requestId: string,
  allianceId?: string
): LiveSeasonChatRequest {
  const context = buildLiveSeasonContext(instance.state(), targetId, text, allianceId)!
  return {
    requestId,
    kind: 'chat',
    text,
    context: {
      ...context,
      language: 'en',
      moves: getLiveConversationMoves(instance.state(), context),
    },
  }
}

function deliver(instance: Fixture, request: LiveSeasonChatRequest) {
  const context = request.context
  const draft = {
    text: 'I heard you.',
    effect: zero,
    intent: { kind: 'social' as const, actionId: 'protect' },
  }
  const reply = prepareLiveSeasonReply(request, draft)
  return applyLiveConversationReceipt(
    instance.dispatch,
    instance.state,
    {
      requestId: request.requestId,
      kind: 'chat',
      seasonId: context.seasonId,
      day: context.day,
      phase: context.phase,
      contextKey: getLiveSeasonContextKey(context),
      targetId: context.actor.id,
      text: reply.text,
      effect: reply.effect,
      ...(reply.intent ? { intent: reply.intent } : {}),
      ...(context.alliance
        ? { allianceId: context.alliance.id, audienceIds: context.alliance.memberIds }
        : {}),
    },
    request.text
  )
}

describe('LIVE chat uses the current game action and its owner', () => {
  it('records an optional alliance departure and changes membership once only on confirmation', () => {
    const instance = fixture()
    const id = group(instance)
    const { state, dispatch } = instance
    const request = turn(instance, 'dex', 'i am leaving the alliance', 'leave-offer', id)
    expect(deliver(instance, request)).toMatchObject({
      status: 'pending',
      confirmAllianceLeave: true,
    })
    expect(state().social.reality.alliances[id].memberIds).toContain('human')
    expect(dispatch(confirmLiveAllianceDeparture(request.requestId, false, false))).toContain(
      'leave it there'
    )
    expect(state().social.reality.alliances[id].memberIds).toContain('human')
    expect(dispatch(confirmLiveAllianceDeparture(request.requestId, true, false))).toBeUndefined()
    const second = turn(instance, 'dex', 'I want to quit The Guard', 'second-leave-offer', id)
    expect(deliver(instance, second)).toMatchObject({
      status: 'pending',
      confirmAllianceLeave: true,
    })
    dispatch(confirmLiveAllianceDeparture(second.requestId, true, false))
    expect(state().social.reality.alliances[id].memberIds).not.toContain('human')
    expect(dispatch(confirmLiveAllianceDeparture(second.requestId, true, false))).toBeUndefined()
    expect(
      state().social.reality.events.filter(
        ({ type, actorId }) => type === 'ALLIANCE_MEMBER_LEFT' && actorId === 'human'
      )
    ).toHaveLength(1)
  })

  it('cannot leave on an addressed question, legacy capability or stale phase', () => {
    const instance = fixture()
    const id = group(instance, ['human', 'finn', 'lia'])
    const { state, dispatch } = instance
    const question = turn(instance, 'finn', 'can you leave the alliance?', 'npc-directed', id)
    expect(
      prepareLiveSeasonReply(question, {
        text: 'I hear you.',
        effect: zero,
        intent: { kind: 'alliance', actionId: 'leave', allianceId: id },
      }).intent
    ).toBeUndefined()
    const request = turn(instance, 'finn', 'напускам съюза', 'stale-departure', id)
    const legacy = {
      ...request,
      context: {
        ...request.context,
        moves: { ...request.context.moves!, confirmAllianceLeave: false },
      },
    }
    expect(
      prepareLiveSeasonReply(legacy, { text: 'I hear you.', effect: zero }).intent
    ).toBeUndefined()
    expect(deliver(instance, request)).toMatchObject({ status: 'pending' })
    dispatch(hydrateGame({ ...state().game, phase: 'social_2' }))
    expect(dispatch(confirmLiveAllianceDeparture(request.requestId, true, false))).toContain(
      'moved on'
    )
    expect(state().social.reality.alliances[id].memberIds).toContain('human')
  })

  it('holds a relayed nomination request until the next step, with the right people and a single result', () => {
    const instance = fixture()
    const { state, dispatch } = instance
    const request = turn(instance, 'finn', 'i need u to tell Dex not to nominate me', 'relay')
    expect(deliver(instance, request)).toMatchObject({
      status: 'pending',
      reply: expect.stringContaining('make your case to Dex'),
    })
    expect(state().game.liveSeason?.tasks).toMatchObject([
      {
        topic: 'nomination_protection',
        requesterId: 'human',
        actorId: 'finn',
        contactId: 'dex',
      },
    ])
    expect(Object.values(state().social.reality.promises)).toHaveLength(0)
    processLiveConversationTasks(dispatch, state)
    processLiveConversationTasks(dispatch, state)
    expect(state().game.liveSeason?.tasks).toMatchObject([{ status: 'reported' }])
    expect(
      state().game.liveSeason?.conversationEntries?.filter(({ source }) => source === 'task')
    ).toHaveLength(1)
    expect(Object.values(state().social.reality.promises)).toMatchObject([
      { kind: 'protect', promisorId: 'dex', beneficiaryIds: ['human'] },
    ])
  })

  it.each([
    ['KEPT', ['nico', 'finn'], ['blue']],
    ['BROKEN', ['blue', 'finn'], ['nico']],
    ['VOID', ['blue', 'finn'], ['lia']],
  ] as const)(
    'settles a verified nomination promise as %s and applies one consequence',
    (status, nominees, legalAlternatives) => {
      const instance = fixture()
      const { dispatch, state } = instance
      const knownGroup = group(instance)
      const ordinary = turn(instance, 'dex', "Let's nominate Nico", 'ordinary-pitch', knownGroup)
      expect(deliver(instance, ordinary)?.intent?.actionId).toBe('pitch_target')
      expect(Object.values(state().social.reality.promises)).toHaveLength(0)
      const request = turn(instance, 'dex', "Promise me you'll nominate Nico", 'explicit-promise')
      const entry = deliver(instance, request)
      expect(entry?.reply).toContain('You have my word')
      expect(entry?.replySpeaker).toBe('housemate')
      const domain = structuredClone(state().social.reality)
      const before = domain.relationships.human.dex.trust
      const ceremony = {
        kind: 'NOMINATIONS_LOCKED' as const,
        actorId: 'dex',
        day: 2,
        phase: 'nomination_results',
        targetIds: [...nominees],
        eligibleAlternativeIds: [...legalAlternatives],
        publicEligible: true,
        witnessIds: ['human', 'finn'],
      }
      const event = recordRealityCeremonyOutcome(domain, ceremony)
      expect(recordRealityCeremonyOutcome(domain, ceremony).id).toBe(event.id)
      expect(Object.values(domain.promises)).toMatchObject([
        { status, kind: 'nominate_target', scope: { targetId: 'nico' } },
      ])
      expect(Object.values(domain.grievances)).toHaveLength(status === 'BROKEN' ? 1 : 0)
      if (status === 'BROKEN') expect(domain.relationships.human.dex.trust).toBe(before - 12)
      dispatch(replaceRealityDomain(domain))
      dispatch(hydrateGame({ ...state().game, phase: 'social_2', nomineeIds: [...nominees] }))
      const followup = turn(
        instance,
        'dex',
        'u promised that but u never nominated him',
        'follow-up'
      )
      const answer = prepareLiveSeasonReply(followup, {
        text: 'I am keeping those names to myself.',
        effect: zero,
      })
      expect(answer.text).toContain(
        status === 'BROKEN'
          ? 'different slate'
          : status === 'KEPT'
            ? 'announced slate'
            : 'promise ended'
      )
    }
  )

  it('does not make a vote or protection request into an offer of protection from the player', () => {
    const instance = fixture({ phase: 'social_2', nomineeIds: ['blue', 'nico'] })
    const { state } = instance
    for (const [actorId, words, id] of [
      ['finn', 'will u protect me from Blue', 'protection'],
      ['dex', 'i want nico out', 'eviction-preference'],
    ]) {
      const result = deliver(instance, turn(instance, actorId, words, id))
      expect(result?.intent).toBeUndefined()
      expect(result?.replySpeaker).not.toBe('system')
    }
    expect(Object.values(state().social.reality.promises)).toHaveLength(0)
  })

  it('saves Safety and replacement advice and accepts a stance without performing a ceremony', () => {
    const instance = fixture({
      phase: 'pos_results',
      posWinnerId: 'human',
      nomineeIds: ['blue', 'nico'],
    })
    const id = group(instance)
    const { state, dispatch } = instance
    const alliance = state().social.reality.alliances[id]
    const plan = buildAllianceConsultationPlan(state(), alliance, 'human')!
    expect(plan.summary).toContain('Dex recommends saving')
    expect(plan.summary).toContain('if a replacement seat opens')
    expect(plan.summary).toContain('You decide whether to use Safety.')
    expect(plan.safety?.advice).toEqual([expect.objectContaining({ advisorId: 'dex' })])
    const result = dispatch(
      executeHumanRealityAction({
        actorId: 'human',
        targetId: 'dex',
        actionId: 'consult_alliance',
        consultationAllianceId: id,
        consultationScope: 'alliance',
      })
    )
    expect(result.summary).toContain('You decide whether to use Safety.')
    const huddle = getLiveSafetyHuddle(state(), id, 'dex')!
    expect(huddle).toBeDefined()
    dispatch(recordLiveSafetyPosition(id, 'dex', huddle.event.id, { saveTargetId: 'blue' }))
    dispatch(recordLiveSafetyPosition(id, 'dex', huddle.event.id, { saveTargetId: 'lia' }))
    const replacementTargetId = huddle.replacement[0].id
    dispatch(recordLiveSafetyPosition(id, 'dex', huddle.event.id, { replacementTargetId }))
    expect(getLiveSafetyHuddle(state(), id, 'dex')?.advice.positions?.human).toMatchObject({
      saveTargetId: 'blue',
      replacementTargetId,
    })
    expect(state().game.povSavedId).toBeNull()
    expect(state().game.nomineeIds).toEqual(['blue', 'nico'])
    dispatch(hydrateGame({ ...state().game, phase: 'social_2' }))
    expect(getLiveSafetyHuddle(state(), id, 'dex')).toBeUndefined()
  })
})

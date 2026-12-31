import { describe, expect, it, vi } from 'vitest'
import { createRealityAlliance } from '../../social/reality/relationshipForms'
import { visibleRealityEvents } from '../../social/reality/events'
import { replaceRealityDomain } from '../../social/socialSlice'
import { recordLiveConversationEntry } from './conversationState'
import { executeLiveConversationCommand } from './commands'
import { conversationTimeline } from './conversationTimeline'
import { createConversationFixture } from './conversationTestFixtures'
import { liveConversationMiddleware } from './liveConversationMiddleware'
import { getLiveAllianceScope } from './groupScope'
import { applyLiveConversationReceipt } from './coordinator'
import { buildLiveSeasonContext, getLiveSeasonContextKey } from './context'

vi.mock('./runtime', () => ({ isLiveSeasonRuntime: true, isLocalLiveSeasonRuntime: true }))

function groupFixture() {
  const fixture = createConversationFixture({}, 20, { middleware: [liveConversationMiddleware] })
  const domain = structuredClone(fixture.state().social.reality)
  createRealityAlliance(domain, {
    id: 'group-one',
    kind: 'GROUP',
    name: 'The Watch',
    createdById: 'human',
    founderIds: ['human', 'finn', 'lia'],
    memberIds: ['human', 'finn', 'lia'],
    purpose: 'Mutual support',
    at: { day: 2, phase: 'social_1' },
  })
  fixture.dispatch(replaceRealityDomain(domain))
  return fixture
}

describe('shared LIVE alliance conversations', () => {
  it('limits group scope to current known active members', () => {
    const { state } = groupFixture()
    expect(getLiveAllianceScope(state(), 'group-one', 'finn')).toMatchObject({
      id: 'group-one',
      name: 'The Watch',
      memberIds: ['finn', 'human', 'lia'],
    })
    expect(getLiveAllianceScope(state(), 'group-one', 'dex')).toBeNull()
    const domain = structuredClone(state().social.reality)
    domain.alliances['group-one'].rosterKnowledgeByActor!.finn.memberIds = ['human', 'finn']
    expect(
      getLiveAllianceScope(
        { ...state(), social: { ...state().social, reality: domain } },
        'group-one',
        'finn'
      )
    ).toBeNull()
  })

  it('shares an accepted group turn once with its audience, without giving bystanders consent or relationship rewards', () => {
    const fixture = groupFixture()
    const context = buildLiveSeasonContext(
      fixture.state(),
      'finn',
      'How should we work together?',
      'group-one'
    )!
    const priorLiaTrust = fixture.state().social.reality.relationships.lia.human.trust
    const receipt = {
      requestId: 'group-reply',
      seasonId: context.seasonId,
      day: 2,
      phase: 'social_1',
      targetId: 'finn',
      allianceId: 'group-one',
      audienceIds: context.alliance!.memberIds,
      contextKey: getLiveSeasonContextKey(context),
      kind: 'chat' as const,
      text: 'I want us to compare information before making promises.',
      effect: { warmth: 0, trust: 1, respect: 0, suspicion: 0 },
    }
    const entry = applyLiveConversationReceipt(
      fixture.dispatch,
      fixture.state,
      receipt,
      'How should we work together?'
    )
    expect(entry?.status).toBe('completed')
    const domain = fixture.state().social.reality
    const event = domain.events.find((item) => item.type === 'LIVE_ALLIANCE_CONVERSATION')!
    expect(event.participantIds).toEqual(['finn', 'human', 'lia'])
    expect(visibleRealityEvents(domain, { actorId: 'lia' })).toContainEqual(event)
    expect(visibleRealityEvents(domain, { actorId: 'dex' })).not.toContainEqual(event)
    expect(domain.memoriesByOwner.lia.some((memory) => memory.eventId === event.id)).toBe(true)
    expect(domain.relationships.lia.human.trust).toBe(priorLiaTrust)
    expect(Object.values(domain.promises)).toHaveLength(0)
    applyLiveConversationReceipt(
      fixture.dispatch,
      fixture.state,
      receipt,
      'How should we work together?'
    )
    expect(
      fixture
        .state()
        .social.reality.events.filter((item) => item.type === 'LIVE_ALLIANCE_CONVERSATION')
    ).toHaveLength(1)
  })

  it('shares guided group outcomes too and does not share private or stale replies', () => {
    const { state, dispatch } = groupFixture()
    const base = {
      targetId: 'finn',
      allianceId: 'group-one',
      audienceIds: ['finn', 'human', 'lia'],
      day: 2,
      phase: 'social_1',
      source: 'guided' as const,
      createdAt: 1,
      userText: 'Let’s discuss the alliance.',
      reply: 'We will review the current shared plan.',
      status: 'completed' as const,
    }
    dispatch(
      recordLiveConversationEntry({
        seasonId: state().game.gameId,
        entry: { ...base, id: 'guided', requestId: 'guided' },
      })
    )
    dispatch(
      recordLiveConversationEntry({
        seasonId: state().game.gameId,
        entry: { ...base, id: 'stale', requestId: 'stale', status: 'stale' },
      })
    )
    dispatch(
      recordLiveConversationEntry({
        seasonId: state().game.gameId,
        entry: {
          ...base,
          id: 'private',
          requestId: 'private',
          allianceId: undefined,
          audienceIds: undefined,
        },
      })
    )
    expect(
      state().social.reality.events.filter((item) => item.type === 'LIVE_ALLIANCE_CONVERSATION')
    ).toHaveLength(1)
  })

  it('records an Incoming menu choice only in the alliance audience that saw it', () => {
    const { state, dispatch } = groupFixture()
    const requestId = 'live-incoming:strategy:response'
    dispatch(
      recordLiveConversationEntry({
        seasonId: state().game.gameId,
        entry: {
          id: requestId,
          requestId,
          targetId: 'finn',
          allianceId: 'group-one',
          audienceIds: ['finn', 'human', 'lia'],
          day: 2,
          phase: 'social_1',
          source: 'incoming',
          createdAt: 1,
          incomingChoice: 'Ask how firm the slate is',
          reply: 'I’m still weighing my options.',
          replySpeaker: 'housemate',
          status: 'completed',
        },
      })
    )

    const domain = state().social.reality
    const event = domain.events.find((item) => item.type === 'LIVE_ALLIANCE_CONVERSATION')!
    expect(event.reason).toContain('human chose in Incoming: Ask how firm the slate is')
    expect(visibleRealityEvents(domain, { actorId: 'lia' })).toContainEqual(event)
    expect(visibleRealityEvents(domain, { actorId: 'dex' })).not.toContainEqual(event)
    const entries = state().game.liveSeason?.conversationEntries ?? []
    expect(conversationTimeline([], entries, 'finn')).toEqual([])
    expect(conversationTimeline([], entries, undefined, 'group-one', 'human')).toMatchObject([
      { role: 'action', text: 'Ask how firm the slate is' },
      { role: 'assistant', text: 'I’m still weighing my options.' },
    ])
  })

  it('displays group rule warnings without creating a housemate memory of the warning', () => {
    const { state, dispatch, command } = groupFixture()
    const entry = dispatch(
      executeLiveConversationCommand(
        command({ kind: 'social', actionId: 'ask_loh_target' }, 'finn', {
          allianceId: 'group-one',
          userText: 'Can you tell me what the LOH is planning?',
        })
      )
    )
    expect(entry.status).toBe('unavailable')
    expect(conversationTimeline([], [entry], undefined, 'group-one', 'human').at(-1)).toMatchObject(
      {
        role: 'system',
        text: expect.stringContaining('private conversation'),
      }
    )
    expect(
      state().social.reality.events.some((item) => item.type === 'LIVE_ALLIANCE_CONVERSATION')
    ).toBe(false)
  })

  it('rejects a reply for a changed membership instead of broadcasting it to a new audience', () => {
    const fixture = groupFixture()
    const context = buildLiveSeasonContext(fixture.state(), 'finn', '', 'group-one')!
    const domain = structuredClone(fixture.state().social.reality)
    domain.alliances['group-one'].memberIds = ['human', 'finn', 'dex']
    domain.alliances['group-one'].rosterKnowledgeByActor = undefined
    fixture.dispatch(replaceRealityDomain(domain))
    const result = applyLiveConversationReceipt(
      fixture.dispatch,
      fixture.state,
      {
        requestId: 'late-group',
        seasonId: context.seasonId,
        day: 2,
        phase: 'social_1',
        targetId: 'finn',
        allianceId: 'group-one',
        audienceIds: context.alliance!.memberIds,
        kind: 'chat',
        contextKey: getLiveSeasonContextKey(context),
        text: 'Our old plan is settled.',
        effect: { warmth: 1, trust: 1, respect: 0, suspicion: 0 },
      },
      'What is the plan?'
    )
    expect(result?.status).toBe('stale')
    expect(
      fixture
        .state()
        .social.reality.events.some((event) => event.type === 'LIVE_ALLIANCE_CONVERSATION')
    ).toBe(false)
  })
})

import { describe, expect, it, vi } from 'vitest'
import { hydrateGame } from '../../store/gameSlice'
import { recordLiveConversationReaction, replaceRealityDomain } from '../../social/socialSlice'
import { getCurrentPact } from '../../social/reality/allianceIdentity'
import { participationForDay } from '../../social/socialParticipation'
import { applyLiveConversationReceipt } from './coordinator'
import { buildLiveSeasonContext, getLiveSeasonContextKey } from './context'
import { createConversationFixture } from './conversationTestFixtures'
import { conversationTimeline } from './conversationTimeline'
import type { LiveSeasonReplyReceipt } from './protocol'
import { executeLiveConversationCommand } from './commands'

vi.mock('./runtime', () => ({ isLiveSeasonRuntime: true, isLocalLiveSeasonRuntime: true }))

function makeReceipt(
  fixture: ReturnType<typeof createConversationFixture>,
  overrides: Partial<LiveSeasonReplyReceipt> = {}
): LiveSeasonReplyReceipt {
  const context = buildLiveSeasonContext(fixture.state(), overrides.targetId ?? 'finn')!
  return {
    requestId: 'reply-1',
    seasonId: context.seasonId,
    day: context.day,
    phase: context.phase,
    targetId: context.actor.id,
    contextKey: getLiveSeasonContextKey(context),
    kind: 'chat',
    text: 'I appreciate you checking in. Let’s keep talking.',
    effect: { warmth: 1, trust: 1, respect: 0, suspicion: 0 },
    ...overrides,
  }
}

describe('canonical LIVE reply coordination', () => {
  it.each([
    {
      text: 'should we make it official pact?',
      actionId: 'found',
      allianceId: 'lia_user_pact',
      name: 'Anchor Pact',
    },
    {
      text: 'well yeah thats whatg i suggested a pact between you and I',
      actionId: 'pact',
      name: 'Lia and User',
    },
  ])(
    'lets Lia decide a private pact from $actionId and records it exactly once',
    ({ text, ...meta }) => {
      const fixture = createConversationFixture()
      const { state, dispatch } = fixture
      const domain = structuredClone(state().social.reality)
      Object.assign(domain.relationships.lia.human, { trust: 95, reliability: 95 })
      dispatch(replaceRealityDomain(domain))
      const receipt = makeReceipt(fixture, {
        targetId: 'lia',
        text: 'I would love to make it official.',
        intent: {
          kind: 'alliance',
          ...meta,
          subjectId: 'human',
          participantIds: ['lia', 'human'],
        },
      })
      const entry = applyLiveConversationReceipt(dispatch, state, receipt, text)
      const reality = state().social.reality
      const request = Object.values(reality.allianceManagement.requests)[0]
      expect(entry).toMatchObject({
        status: 'completed',
        replySpeaker: 'housemate',
        reply: request.responsesByActorId?.lia.reason,
      })
      expect(entry?.intent).toEqual({ kind: 'alliance', actionId: 'pact' })
      expect(request).toMatchObject({ kind: 'PACT', status: 'ACCEPTED', consents: { lia: true } })
      expect(getCurrentPact(reality, 'human', 'lia')?.id).toBe(request.resultAllianceId)
      expect(reality.relationships.lia.human.loyalty).toBeGreaterThan(
        domain.relationships.lia.human.loyalty
      )
      expect(conversationTimeline([], [entry!], 'lia').at(-1)?.role).toBe('assistant')
      expect(applyLiveConversationReceipt(dispatch, state, receipt, text)).toEqual(entry)
      expect(state().social.energyBank.human).toBe(18)
      expect(Object.values(state().social.reality.alliances)).toHaveLength(1)
    }
  )

  it('shows Lia’s actual refusal even if the provider drafted an acceptance', () => {
    const fixture = createConversationFixture()
    const domain = structuredClone(fixture.state().social.reality)
    Object.assign(domain.relationships.lia.human, {
      trust: -100,
      warmth: -100,
      reliability: -100,
      suspicion: 100,
      resentment: 100,
    })
    fixture.dispatch(replaceRealityDomain(domain))
    const entry = applyLiveConversationReceipt(
      fixture.dispatch,
      fixture.state,
      makeReceipt(fixture, {
        targetId: 'lia',
        intent: { kind: 'alliance', actionId: 'pact' },
        text: 'Yes, we have a deal.',
      }),
      'Will you and I look out for each other from here on?'
    )
    const reality = fixture.state().social.reality
    const request = Object.values(reality.allianceManagement.requests)[0]
    expect(entry).toMatchObject({
      status: 'declined',
      replySpeaker: 'housemate',
      reply: request.responsesByActorId?.lia.reason,
    })
    expect(entry?.reply).not.toContain('we have a deal')
    expect(getCurrentPact(reality, 'human', 'lia')).toBeUndefined()
  })

  it('records a meaningful private chat once, changes the correct relationship and counts participation', () => {
    const fixture = createConversationFixture()
    const { state, dispatch } = fixture
    const receipt = makeReceipt(fixture)
    const prior = state().social.reality.relationships.finn.human.trust
    const entry = applyLiveConversationReceipt(
      dispatch,
      state,
      receipt,
      'How are you feeling after the competition?'
    )
    expect(entry?.status).toBe('completed')
    expect(state().social.reality.relationships.finn.human.trust).toBe(prior + 1)
    expect(participationForDay(state(), 'human', 2)).toMatchObject({
      credits: 2,
      visible: false,
      contacts: ['finn'],
    })
    const events = state().social.reality.events.length
    expect(
      applyLiveConversationReceipt(
        dispatch,
        state,
        receipt,
        'How are you feeling after the competition?'
      )
    ).toEqual(entry)
    expect(state().social.reality.events).toHaveLength(events)
    expect(state().social.actionHistory).toHaveLength(1)
    expect(state().game.liveSeason?.appliedReplyIds).toEqual(['reply-1'])
  })

  it.each([
    ['i am quite nervous, this is my first reality', 'reassure'],
    ['I need an achor as well...', 'build_quiet_bond'],
    ['I hope we can stay in touch.', 'build_quiet_bond'],
  ])('keeps Lia’s reply to %s and recovers older saved dialogue', (text, actionId) => {
    const fixture = createConversationFixture()
    const { state, dispatch, command } = fixture
    const reply = 'Take it one breath at a time. You are not alone in this.'
    const intent = {
      kind: 'social' as const,
      actionId,
      subjectId: 'human',
      participantIds: ['lia', 'human'],
    }
    const receipt = makeReceipt(fixture, { targetId: 'lia', text: reply, intent })
    const response = applyLiveConversationReceipt(dispatch, state, receipt, text)
    expect(response).toMatchObject({ status: 'completed', reply })
    expect(response?.intent).toBeUndefined()
    expect(state().social.energyBank.human).toBe(20)

    const old = dispatch(
      executeLiveConversationCommand({
        ...command(intent, 'lia'),
        source: 'ai',
        userText: text,
      })
    )
    expect(old.status).toBe('unavailable')
    const history = conversationTimeline(
      [
        {
          id: 'legacy-message',
          requestId: old.requestId,
          targetId: 'lia',
          role: 'assistant',
          text: reply,
          day: old.day,
          phase: old.phase,
          kind: 'chat',
        },
      ],
      [old],
      'lia',
      undefined,
      'human'
    )
    expect(history.at(-1)).toMatchObject({ role: 'assistant', text: reply, status: 'completed' })
    const oldRuleNotice = {
      ...old,
      status: 'declined' as const,
      reply: 'This action requires a different role holder.',
    }
    expect(conversationTimeline([], [oldRuleNotice], 'lia').at(-1)?.role).toBe('system')
    expect(
      buildLiveSeasonContext(state(), 'lia')?.actor.canonicalConversation?.some(
        (entry) => entry.requestId === old.requestId
      )
    ).toBe(false)
  })

  it('executes a typed inquiry using the saved slate, without the model’s extra emotional bonus', () => {
    const fixture = createConversationFixture()
    const receipt = makeReceipt(fixture, {
      targetId: 'dex',
      text: 'I am putting up Kai and Blue.',
      effect: { warmth: 2, trust: 2, respect: 2, suspicion: -2 },
      intent: { kind: 'social', actionId: 'ask_loh_target' },
    })
    const result = applyLiveConversationReceipt(
      fixture.dispatch,
      fixture.state,
      receipt,
      'Who are you nominating?'
    )
    expect(result?.reply).toContain('Nico and Finn')
    expect(result?.reply).not.toContain('Kai and Blue')
    expect(
      fixture.state().social.actionHistory?.filter((entry) => entry.actionId === 'ask_loh_target')
    ).toHaveLength(1)
    expect(
      fixture.state().social.actionHistory?.some((entry) => entry.actionId === 'live_conversation')
    ).toBe(false)
    expect(
      fixture
        .state()
        .social.reality.events.some(
          (event) => event.id === `live:${receipt.seasonId}:${receipt.requestId}`
        )
    ).toBe(false)
    const timeline = conversationTimeline(
      [
        {
          id: 'ai-reply',
          requestId: receipt.requestId,
          targetId: 'dex',
          role: 'assistant',
          text: receipt.text,
          day: 2,
          phase: 'social_1',
          kind: 'chat',
        },
      ],
      fixture.state().game.liveSeason?.conversationEntries ?? [],
      'dex'
    )
    expect(timeline.at(-1)?.text).toBe(result?.reply)
    expect(timeline.some((line) => line.text.includes('Kai and Blue'))).toBe(false)
  })

  it('keeps follow-up requests for names in the LOH conversation and preserves a saved guarded answer', () => {
    const fixture = createConversationFixture()
    const { dispatch, state, command } = fixture
    const first = dispatch(
      executeLiveConversationCommand(command({ kind: 'social', actionId: 'ask_loh_target' }))
    )
    const game = state().game
    const savedAnswer = { ...first, reply: 'Dex kept the opening nomination plan vague.' }
    dispatch(
      hydrateGame({
        ...game,
        lohSocialPlan: {
          ...game.lohSocialPlan!,
          disclosureOutcomeByPlayerId: { human: 'vague' },
          disclosedTargetByPlayerId: {},
        },
        liveSeason: { ...game.liveSeason!, conversationEntries: [savedAnswer] },
      })
    )
    const spoken = 'I am keeping my opening nominations to myself for now.'
    expect(conversationTimeline([], [savedAnswer], 'dex').at(-1)).toMatchObject({
      role: 'assistant',
      text: spoken,
    })
    expect(buildLiveSeasonContext(state(), 'dex')?.actor.canonicalConversation?.[0].reply).toBe(
      spoken
    )

    const energy = state().social.energyBank.human
    const result = applyLiveConversationReceipt(
      dispatch,
      state,
      makeReceipt(fixture, {
        targetId: 'dex',
        intent: {
          kind: 'social',
          actionId: 'ask_loh_target',
          subjectId: 'lia',
          participantIds: ['human', 'lia', 'blue'],
          allianceId: 'null',
          interactionId: 'null',
        },
        text: 'I am looking closely at Lia and Blue as potential nominees.',
      }),
      'Give me some names and i can helpo you with them'
    )
    expect(result?.reply).toBe(spoken)
    expect(result?.intent).toEqual({ kind: 'social', actionId: 'ask_loh_target' })
    expect(state().social.energyBank.human).toBe(energy)
    expect(state().game.lohSocialPlan?.askCountsByPlayerId.human).toBe(1)
  })

  it('rejects a reply after relationship state changes even when day and phase are unchanged', () => {
    const fixture = createConversationFixture()
    const receipt = makeReceipt(fixture, { intent: { kind: 'social', actionId: 'protect' } })
    fixture.dispatch(
      recordLiveConversationReaction({
        receiptId: 'other-conversation',
        sourceId: 'finn',
        targetId: 'human',
        deltas: { warmth: -1, trust: -2, respect: 0, suspicion: 1 },
        day: 2,
        phase: 'social_1',
      })
    )
    const energy = fixture.state().social.energyBank.human
    const entry = applyLiveConversationReceipt(
      fixture.dispatch,
      fixture.state,
      receipt,
      'Can we protect each other?'
    )
    expect(entry?.status).toBe('stale')
    expect(entry?.reply).not.toBe(receipt.text)
    expect(fixture.state().social.energyBank.human).toBe(energy)
    expect(fixture.state().social.actionHistory).toHaveLength(0)
    expect(fixture.state().game.liveSeason?.appliedReplyIds).toEqual([])
  })

  it.each(['phase', 'day', 'nominees', 'winner'] as const)(
    'rejects a late reply when %s changes and retains an honest transcript',
    (change) => {
      const fixture = createConversationFixture()
      const receipt = makeReceipt(fixture)
      const game = structuredClone(fixture.state().game)
      if (change === 'phase') game.phase = 'social_2'
      if (change === 'day') game.week += 1
      if (change === 'nominees') game.nomineeIds = ['nico', 'finn']
      if (change === 'winner') game.players[0].isWinner = true
      fixture.dispatch(hydrateGame(game))
      expect(
        applyLiveConversationReceipt(fixture.dispatch, fixture.state, receipt, 'What is your plan?')
          ?.status
      ).toBe('stale')
      expect(fixture.state().social.actionHistory).toHaveLength(0)
    }
  )

  it('does not grant engagement or relationship points for unsolicited initiative messages', () => {
    const fixture = createConversationFixture()
    const prior = fixture.state().social.reality.relationships.finn.human.trust
    applyLiveConversationReceipt(
      fixture.dispatch,
      fixture.state,
      makeReceipt(fixture, { kind: 'initiative' })
    )
    expect(participationForDay(fixture.state(), 'human', 2).credits).toBe(0)
    expect(fixture.state().social.reality.relationships.finn.human.trust).toBe(prior)
  })

  it('caps repeated positive free-chat effects per actor/day while preserving harmful consequences', () => {
    const fixture = createConversationFixture()
    const initial = fixture.state().social.reality.relationships.finn.human.trust
    for (let turn = 0; turn < 8; turn += 1) {
      applyLiveConversationReceipt(
        fixture.dispatch,
        fixture.state,
        makeReceipt(fixture, {
          requestId: `positive-${turn}`,
          effect: { warmth: 2, trust: 2, respect: 2, suspicion: -2 },
        }),
        'I really appreciate your support today.'
      )
    }
    expect(fixture.state().social.reality.relationships.finn.human.trust).toBe(initial + 6)
    applyLiveConversationReceipt(
      fixture.dispatch,
      fixture.state,
      makeReceipt(fixture, {
        requestId: 'negative',
        effect: { warmth: -2, trust: -2, respect: -2, suspicion: 2 },
      }),
      'I will break the promise I gave you.'
    )
    expect(fixture.state().social.reality.relationships.finn.human.trust).toBe(initial + 4)
  })

  it('allows dialogue during results and voting where ordinary Social remains open', () => {
    for (const phase of [
      'nomination_results',
      'pos_comp',
      'live_vote',
      'eviction_results',
    ] as const) {
      const fixture = createConversationFixture({ phase })
      const result = applyLiveConversationReceipt(
        fixture.dispatch,
        fixture.state,
        makeReceipt(fixture),
        'How do you feel about what just happened?'
      )
      expect(result?.status, phase).toBe('completed')
    }
  })
})

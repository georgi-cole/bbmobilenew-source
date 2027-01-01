import { describe, expect, it, vi } from 'vitest'
import { hydrateGame, publishCompetitionResult } from '../../store/gameSlice'
import { setGameUX } from '../../store/settingsSlice'
import { executeAllianceManagementCommand } from '../../social/allianceManagementActions'
import {
  applyEnergyDelta,
  recordLiveConversationReaction,
  replaceRealityDomain,
} from '../../social/socialSlice'
import { getCurrentPact } from '../../social/reality/allianceIdentity'
import { projectRealityAffinity } from '../../social/reality/relationships'
import { appendRealityEvent } from '../../social/reality/events'
import { participationForDay } from '../../social/socialParticipation'
import { applyLiveConversationReceipt } from './coordinator'
import { buildLiveSeasonContext, getLiveSeasonContextKey } from './context'
import { conversationTestPlayer, createConversationFixture } from './conversationTestFixtures'
import { conversationTimeline } from './conversationTimeline'
import type { LiveSeasonReplyReceipt } from './protocol'
import { executeLiveConversationCommand, getLiveConversationMoves } from './commands'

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
  it('invalidates an obsolete result reply when the badge appears without a phase change', () => {
    const fixture = createConversationFixture({ phase: 'pos_comp' }, 1)
    const { dispatch, state } = fixture
    const sent = buildLiveSeasonContext(state(), 'finn')!
    const receipt = makeReceipt(fixture, { requestId: 'before-reveal', socialEnergyCost: 1 })
    dispatch(
      publishCompetitionResult({
        gameId: sent.seasonId,
        day: sent.day,
        phase: 'pos_comp',
        winnerIds: ['finn'],
      })
    )
    expect(state().game.phase).toBe('pos_comp')
    expect(buildLiveSeasonContext(state(), 'finn')?.publishedResults?.at(-1)?.actorIds).toEqual([
      'finn',
    ])
    expect(
      applyLiveConversationReceipt(dispatch, state, receipt, 'Who just won?', sent)?.status
    ).toBe('stale')
    expect(state().social.energyBank.human).toBe(1)
    const current = buildLiveSeasonContext(state(), 'finn')!
    expect(
      applyLiveConversationReceipt(
        dispatch,
        state,
        makeReceipt(fixture, { requestId: 'after-reveal' }),
        'Who just won?',
        current
      )?.status
    ).toBe('completed')
  })

  it('applies a matching receipt from a gateway that did not negotiate results', () => {
    const fixture = createConversationFixture({ phase: 'pos_results', posWinnerId: 'finn' })
    const { dispatch, state } = fixture
    const sent = buildLiveSeasonContext(state(), 'finn')!
    expect(sent.publishedResults?.some(({ kind }) => kind === 'safety')).toBe(true)
    delete sent.publishedResults
    const receipt = makeReceipt(fixture, { contextKey: getLiveSeasonContextKey(sent) })
    expect(
      applyLiveConversationReceipt(dispatch, state, receipt, 'Who won Safety?', sent)?.status
    ).toBe('completed')
  })

  it('keeps an in-flight turn valid during someone else’s private background conversation', () => {
    const fixture = createConversationFixture()
    const { dispatch, state } = fixture
    const sent = buildLiveSeasonContext(state(), 'finn')!
    const receipt = makeReceipt(fixture, { requestId: 'independent-turn' })
    const domain = structuredClone(state().social.reality)
    appendRealityEvent(domain, {
      day: sent.day,
      phase: sent.phase,
      type: 'SHARE_INTEL',
      actorId: 'dex',
      targetIds: ['lia'],
      participantIds: ['dex', 'lia'],
      witnessIds: [],
      visibility: 'PAIR_ONLY',
      outcome: 'SUCCESS',
      reason: 'Two housemates checked in privately.',
      tags: ['BACKGROUND_EXCHANGE'],
      relatedFactIds: [],
      relatedPromiseIds: [],
      relatedThreadIds: [],
      publicEligible: false,
      juryEligible: false,
    })
    dispatch(replaceRealityDomain(domain))
    expect(
      applyLiveConversationReceipt(dispatch, state, receipt, 'How are you?', sent)?.status
    ).toBe('completed')
  })

  it('charges only a current, delivered VIP chat turn and charges its recovery once', () => {
    const fixture = createConversationFixture({}, 1)
    const { dispatch, state } = fixture
    const complete = (receipt: LiveSeasonReplyReceipt) =>
      applyLiveConversationReceipt(dispatch, state, receipt, 'I appreciate that.')
    expect(complete(makeReceipt(fixture, { requestId: 'free-turn' }))?.status).toBe('completed')
    expect(state().social.energyBank.human).toBe(1)

    const stale = makeReceipt(fixture, {
      requestId: 'stale-turn',
      socialEnergyCost: 1,
      contextKey: 'old-revision',
    })
    expect(complete(stale)?.status).toBe('stale')
    expect(state().social.energyBank.human).toBe(1)

    const paid = makeReceipt(fixture, { requestId: 'paid-turn', socialEnergyCost: 1 })
    expect(complete(paid)?.status).toBe('completed')
    expect(state().social.energyBank.human).toBe(0)
    expect(complete(paid)?.status).toBe('completed')
    expect(state().social.energyBank.human).toBe(0)

    const depleted = makeReceipt(fixture, { requestId: 'empty-wallet', socialEnergyCost: 1 })
    expect(complete(depleted)).toMatchObject({
      status: 'unavailable',
      replySpeaker: 'system',
      reply: 'Live Chat is out of Social Energy.',
    })
    expect(state().social.energyBank.human).toBe(0)
  })

  it('uses the displayed balance for a paid vote action and does not charge it twice', () => {
    const players = [
      conversationTestPlayer('human', 'You'),
      conversationTestPlayer('rae', 'Rae'),
      conversationTestPlayer('bea', 'Bea', 'nominated'),
      conversationTestPlayer('nico', 'Nico', 'nominated'),
    ]
    const fixture = createConversationFixture(
      { phase: 'social_2', players, nomineeIds: ['bea', 'nico'] },
      2
    )
    const { dispatch, state } = fixture
    const makeVoteReply = (requestId: string) =>
      makeReceipt(fixture, {
        requestId,
        targetId: 'rae',
        socialEnergyCost: 1,
        intent: { kind: 'social', actionId: 'rally_votes_against', subjectId: 'bea' },
      })
    const send = (receipt: LiveSeasonReplyReceipt) =>
      applyLiveConversationReceipt(dispatch, state, receipt, 'Please vote Bea out.')
    const blocked = makeVoteReply('cannot-afford-vote-action')
    const failed = send(blocked)
    expect(failed).toMatchObject({
      status: 'unavailable',
      reply: 'This action needs 3 Social Energy (you have 2).',
      requiredResources: { energy: 3 },
    })
    expect(conversationTimeline([], [failed!], 'rae')).toEqual([])
    expect(state().social.energyBank.human).toBe(2)
    expect(state().social.actionHistory).toEqual([])

    dispatch(applyEnergyDelta({ playerId: 'human', delta: 1 }))
    expect(send(blocked)).toEqual(failed)
    expect(state().social.energyBank.human).toBe(3)

    const retry = makeVoteReply('vote-action-after-recharge')
    const completed = send(retry)
    expect(completed?.status).toBe('completed')
    expect(state().social.energyBank.human).toBe(0)
    expect(state().social.actionHistory).toEqual([
      expect.objectContaining({ actionId: 'rally_votes_against', cost: 3 }),
    ])
    expect(send(retry)).toEqual(completed)
    expect(state().social.actionHistory).toHaveLength(1)
  })

  it('reports the real pact price and preserves the player balance when it is unaffordable', () => {
    const fixture = createConversationFixture({}, 1)
    const receipt = makeReceipt(fixture, {
      targetId: 'lia',
      socialEnergyCost: 1,
      intent: { kind: 'alliance', actionId: 'pact' },
    })
    const result = applyLiveConversationReceipt(
      fixture.dispatch,
      fixture.state,
      receipt,
      'Can we make a pact?'
    )
    expect(result).toMatchObject({
      status: 'unavailable',
      reply: 'This action needs 2 Social Energy (you have 1).',
      requiredResources: { energy: 2 },
    })
    expect(fixture.state().social.energyBank.human).toBe(1)
    expect(fixture.state().social.reality.allianceManagement.requests).toEqual({})
  })

  it.each([
    ['rae', 'r u gonna vote me off?', 'rally_votes_against'],
    ['rae', 'can i count on your vote', 'rally_votes_against'],
    ['ash', 'i wanna work with u', 'whisper'],
  ])('keeps %s in character when interpreting "%s"', (targetId, message, actionId) => {
    const players = [
      conversationTestPlayer('human', 'You', 'nominated'),
      conversationTestPlayer('rae', 'Rae'),
      conversationTestPlayer('ash', 'Ash'),
      conversationTestPlayer('bea', 'Bea', 'nominated'),
    ]
    const fixture = createConversationFixture(
      { phase: 'social_2', players, nomineeIds: ['human', 'bea'] },
      3
    )
    const receipt = makeReceipt(fixture, {
      targetId,
      socialEnergyCost: 1,
      text: 'I am open to hearing where you stand.',
      intent: {
        kind: 'social',
        actionId,
        ...(actionId === 'rally_votes_against' ? { subjectId: 'bea' } : {}),
      },
    })
    const entry = applyLiveConversationReceipt(fixture.dispatch, fixture.state, receipt, message)
    expect(entry?.intent).toBeUndefined()
    expect(conversationTimeline([], [entry!], targetId).at(-1)).toMatchObject({
      role: 'assistant',
      text: receipt.text,
      targetId,
      status: 'completed',
    })
    expect(fixture.state().social.energyBank.human).toBe(2)
    expect(fixture.state().social.actionHistory?.map(({ actionId }) => actionId)).toEqual([
      'live_conversation',
    ])
  })

  it('asks in Nova’s chat, keeps Nico’s chat ordinary, and accepts only Nova’s confirmation', () => {
    const players = [
      conversationTestPlayer('human', 'You'),
      conversationTestPlayer('dex', 'Dex', 'loh'),
      conversationTestPlayer('nova', 'Nova'),
      conversationTestPlayer('nico', 'Nico'),
      conversationTestPlayer('kian', 'Kian'),
    ]
    const fixture = createConversationFixture({ players })
    const { state, dispatch } = fixture
    const misreadVote = { kind: 'vote_commitment', subjectId: 'kian' } as const
    const reply = (targetId: string, requestId: string, userText: string, text?: string) =>
      applyLiveConversationReceipt(
        dispatch,
        state,
        makeReceipt(fixture, {
          targetId,
          requestId,
          intent: misreadVote,
          ...(text ? { text } : {}),
        }),
        userText
      )
    const promises = () => Object.values(state().social.reality.promises)

    expect(reply('nova', 'ambiguous', "No let's attack Kian")).toMatchObject({
      status: 'completed',
      reply: expect.stringMatching(/vote to evict Kian today\? Reply yes to confirm/),
    })
    expect(promises()).toHaveLength(0)
    expect(reply('nico', 'yes-in-wrong-chat', 'Yes', 'Promise recorded.')).toMatchObject({
      status: 'completed',
      reply: 'I hear you. Tell me more.',
    })
    expect(promises()).toHaveLength(0)

    const accepted = reply('nova', 'yes-to-nova', 'Yes')
    expect(accepted).toMatchObject({
      targetId: 'nova',
      status: 'completed',
      reply: expect.stringMatching(/^Promise recorded: .*Kian/),
    })
    expect(promises()).toEqual([expect.objectContaining({ beneficiaryIds: ['nova'] })])
    expect(state().game.votes).toEqual({})
    expect(
      reply('nico', 'like-nico', 'Hey I like you', 'That’s sweet of you to say.')
    ).toMatchObject({
      status: 'completed',
      reply: 'That’s sweet of you to say.',
    })
    expect(promises()).toHaveLength(1)

    const nico = buildLiveSeasonContext(state(), 'nico')!.actor
    expect(nico.promises).toEqual([])
    expect(nico.events.some((event) => event.kind === 'LIVE_VOTE_PROMISE')).toBe(false)
    expect(
      nico.canonicalConversation?.some((entry) => entry.reply.includes('Promise recorded'))
    ).toBe(false)
    const entries = state().game.liveSeason?.conversationEntries ?? []
    expect(conversationTimeline([], entries, 'nico').some((line) => line.role === 'system')).toBe(
      false
    )
    expect(
      conversationTimeline([], entries, 'nova').filter((line) => line.role === 'system')
    ).toHaveLength(1)
  })

  it('records an explicit eviction commitment from the player’s words even when the model chooses the wrong name', () => {
    const fixture = createConversationFixture()
    const result = applyLiveConversationReceipt(
      fixture.dispatch,
      fixture.state,
      makeReceipt(fixture, { intent: { kind: 'vote_commitment', subjectId: 'blue' } }),
      'I promise I’ll vote for Nico today.'
    )
    expect(result).toMatchObject({
      status: 'completed',
      intent: { kind: 'vote_commitment', subjectId: 'nico' },
    })
    expect(Object.values(fixture.state().social.reality.promises)).toEqual([
      expect.objectContaining({
        beneficiaryIds: ['finn'],
        scope: expect.objectContaining({ targetId: 'nico' }),
      }),
    ])
  })

  it('respects the Classic Reality lock while keeping an existing Incoming pact answerable', () => {
    const fixture = createConversationFixture({
      liveSeason: { version: 1, enabled: true, classicHybrid: true, appliedReplyIds: [] },
    })
    const { state, dispatch } = fixture
    dispatch(setGameUX({ dramaMode: false }))
    const proposal = { kind: 'alliance', actionId: 'pact' } as const
    const context = buildLiveSeasonContext(state(), 'lia')!
    expect(getLiveConversationMoves(state(), context)).toMatchObject({
      pact: false,
      found: false,
      alliances: {},
    })
    const blocked = applyLiveConversationReceipt(
      dispatch,
      state,
      makeReceipt(fixture, { targetId: 'lia', intent: proposal }),
      'Can we make a personal pact?'
    )
    expect(blocked).toMatchObject({ status: 'unavailable', reply: 'Reality Mode required' })
    expect(Object.values(state().social.reality.allianceManagement.requests)).toEqual([])
    expect(state().social.energyBank.human).toBe(20)

    const offered = dispatch(
      executeAllianceManagementCommand({
        type: 'PROPOSE',
        kind: 'PACT',
        actorId: 'lia',
        candidateId: 'human',
      })
    )
    expect(buildLiveSeasonContext(state(), 'lia')?.actor.allianceOffers).toEqual([
      expect.objectContaining({ id: offered.requestId, availableActions: ['accept', 'decline'] }),
    ])
    const accepted = applyLiveConversationReceipt(
      dispatch,
      state,
      makeReceipt(fixture, {
        requestId: 'accept-existing',
        targetId: 'lia',
        intent: { ...proposal, actionId: 'accept', interactionId: offered.requestId },
      }),
      'I accept your pact offer.'
    )
    expect(accepted?.status).toBe('completed')
    expect(getCurrentPact(state().social.reality, 'human', 'lia')).toBeDefined()
    expect(state().social.energyBank.human).toBe(20)

    dispatch(setGameUX({ dramaMode: true }))
    expect(
      getLiveConversationMoves(state(), buildLiveSeasonContext(state(), 'finn')!)
    ).toMatchObject({ pact: true, found: true })
  })

  it('reads a scripted alliance in chat and refuses a delayed duplicate founding proposal', () => {
    const fixture = createConversationFixture()
    const { state, dispatch } = fixture
    const members = ['human', 'finn', 'lia']
    const name = 'The Watch'
    const receipt = makeReceipt(fixture, {
      requestId: 'late-found',
      text: "I agree. Let's start The Watch.",
      intent: { kind: 'alliance', actionId: 'found', name, participantIds: members },
    })

    const result = dispatch(
      executeAllianceManagementCommand({
        type: 'PROPOSE',
        kind: 'FOUND',
        actorId: 'human',
        memberIds: members,
        name,
      })
    )
    expect(result.status).toBe('APPLIED')
    const reality = state().social.reality
    const request = reality.allianceManagement.requests[result.requestId!]
    expect(request.status).toBe('ACCEPTED')
    const allianceId = request.resultAllianceId!
    expect(buildLiveSeasonContext(state(), 'finn')?.actor.sharedAlliances).toEqual([
      expect.objectContaining({ id: allianceId, name, kind: 'GROUP', memberIds: members }),
    ])
    expect(buildLiveSeasonContext(state(), 'finn', '', allianceId)?.alliance).toEqual({
      id: allianceId,
      name,
      memberIds: ['finn', 'human', 'lia'],
    })
    expect(buildLiveSeasonContext(state(), 'dex', '', allianceId)).toBeNull()

    const entry = applyLiveConversationReceipt(
      dispatch,
      state,
      receipt,
      "Let's form a group alliance called The Watch with Lia."
    )
    expect(entry?.status).toBe('stale')
    expect(state().social.reality).toBe(reality)
    expect(state().social.energyBank.human).toBe(17)
    expect(state().social.influenceBank.human).toBe(95)
    expect(Object.values(reality.allianceManagement.requests)).toHaveLength(1)
  })

  it('uses the updated group roster for chat after a scripted member removal', () => {
    const fixture = createConversationFixture()
    const { state, dispatch } = fixture
    const founding = dispatch(
      executeAllianceManagementCommand({
        type: 'PROPOSE',
        kind: 'FOUND',
        actorId: 'human',
        memberIds: ['human', 'finn', 'lia', 'kai'],
        name: 'The Watch',
      })
    )
    const allianceId =
      state().social.reality.allianceManagement.requests[founding.requestId!].resultAllianceId!
    const before = buildLiveSeasonContext(state(), 'finn', '', allianceId)!
    const delayed = makeReceipt(fixture, {
      requestId: 'late-group-rename',
      allianceId,
      audienceIds: before.alliance!.memberIds,
      contextKey: getLiveSeasonContextKey(before),
      intent: { kind: 'alliance', actionId: 'rename', allianceId, name: 'The Lantern' },
    })

    const removal = dispatch(
      executeAllianceManagementCommand({
        type: 'REMOVE',
        actorId: 'human',
        allianceId,
        targetId: 'lia',
      })
    )
    expect(removal.status).toBe('APPLIED')
    expect(buildLiveSeasonContext(state(), 'finn', '', allianceId)?.alliance?.memberIds).toEqual([
      'finn',
      'human',
      'kai',
    ])
    expect(buildLiveSeasonContext(state(), 'lia', '', allianceId)).toBeNull()
    const message = 'Rename our alliance to The Lantern.'
    expect(applyLiveConversationReceipt(dispatch, state, delayed, message)?.status).toBe('stale')
    expect(state().social.reality.alliances[allianceId].name).toBe('The Watch')

    const current = buildLiveSeasonContext(state(), 'finn', '', allianceId)!
    const fresh = {
      ...delayed,
      requestId: 'current-group-rename',
      contextKey: getLiveSeasonContextKey(current),
      audienceIds: current.alliance!.memberIds,
    }
    expect(applyLiveConversationReceipt(dispatch, state, fresh, message)?.status).toBe('completed')
    expect(state().social.reality.alliances[allianceId].name).toBe('The Lantern')
    expect(state().social.energyBank.human).toBe(16)
    expect(state().social.influenceBank.human).toBe(95)
  })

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
    expect(state().social.reality.relationships.finn.human.trust).toBe(prior + 2)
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

  it('recovers the housemate’s original reply when an old vote question executed a move', () => {
    const saved = {
      id: 'legacy-vote-question',
      requestId: 'legacy-vote-question',
      targetId: 'rae',
      day: 4,
      phase: 'social_2' as const,
      createdAt: 1,
      source: 'ai' as const,
      userText: 'r u gonna vote me off?',
      reply: 'Rae left with a different way to read the week.',
      replySpeaker: 'system' as const,
      status: 'completed' as const,
      intent: { kind: 'social' as const, actionId: 'ask_player_opinion', subjectId: 'human' },
    }
    const original = 'I haven’t decided. What would you do with another week here?'
    const history = conversationTimeline(
      [
        {
          id: 'legacy-vote-reply',
          requestId: saved.requestId,
          targetId: saved.targetId,
          day: saved.day,
          phase: saved.phase,
          kind: 'chat',
          role: 'assistant',
          text: original,
        },
      ],
      [saved],
      saved.targetId
    )
    expect(history).toMatchObject([
      { role: 'user', text: saved.userText },
      { role: 'assistant', text: original, status: 'completed' },
    ])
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

  it('projects the applied Day 3 inquiry while its opening decision is current', () => {
    const fixture = createConversationFixture()
    const { state, dispatch } = fixture
    dispatch(
      hydrateGame({
        ...state().game,
        week: 3,
        phase: 'loh_results',
        players: state().game.players.map((person) =>
          person.id === 'dex' ? { ...person, name: 'Aria' } : person
        ),
        lohNominationPlan: { ...state().game.lohNominationPlan!, week: 3 },
        lohSocialPlan: { ...state().game.lohSocialPlan!, week: 3 },
      })
    )
    const userText = "Any idea who's going up"
    const outcome = applyLiveConversationReceipt(
      dispatch,
      state,
      makeReceipt(fixture, {
        targetId: 'dex',
        text: 'I can tell you where I stand.',
        intent: { kind: 'social', actionId: 'ask_loh_target' },
      }),
      userText
    )
    expect(outcome).toMatchObject({
      status: 'completed',
      reply: expect.stringContaining('Nico and Finn'),
    })
    const projected = () => buildLiveSeasonContext(state(), 'dex')!.actor
    expect(buildLiveSeasonContext(state(), 'dex')?.nominationStage).toBe('opening')
    expect(projected()).toMatchObject({
      canonicalConversation: [
        { userText, reply: outcome?.reply, powerDecision: { kind: 'nomination', current: true } },
      ],
    })
    dispatch(hydrateGame({ ...state().game, phase: 'social_1' }))
    expect(projected().canonicalConversation?.at(-1)?.powerDecision?.current).toBe(true)
    dispatch(
      hydrateGame({
        ...state().game,
        lohNominationPlan: { ...state().game.lohNominationPlan!, revision: 2 },
      })
    )
    expect(projected().canonicalConversation?.at(-1)?.powerDecision?.current).toBe(false)
    dispatch(
      hydrateGame({
        ...state().game,
        phase: 'pos_ceremony_results',
        replacementNeeded: true,
        nomineeIds: ['nico'],
        povSavedId: 'finn',
      })
    )
    expect(buildLiveSeasonContext(state(), 'dex')?.nominationStage).toBe('replacement')
    expect(buildLiveSeasonContext(state(), 'finn')!.actor.canonicalConversation).toEqual([])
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

  it('updates the same visible relationship read as Social cards for warm and hostile replies', () => {
    const fixture = createConversationFixture()
    const visibleAffinity = () =>
      projectRealityAffinity(fixture.state().social.reality.relationships.human.finn)
    const original = visibleAffinity()
    const warmReply = makeReceipt(fixture, {
      effect: { warmth: 2, trust: 2, respect: 2, suspicion: 0 },
    })
    const first = applyLiveConversationReceipt(
      fixture.dispatch,
      fixture.state,
      warmReply,
      'Thank you for hearing me out earlier.'
    )
    expect(first?.status).toBe('completed')
    const warmer = visibleAffinity()
    expect(warmer).toBeGreaterThan(original)
    expect(fixture.state().social.relationships.human.finn.affinity).toBe(warmer)
    expect(
      applyLiveConversationReceipt(
        fixture.dispatch,
        fixture.state,
        warmReply,
        'Thank you for hearing me out earlier.'
      )
    ).toEqual(first)
    expect(visibleAffinity()).toBe(warmer)

    const harshReply = makeReceipt(fixture, {
      requestId: 'reply-2',
      text: 'I do not trust what you are telling me.',
      effect: { warmth: -2, trust: -2, respect: -2, suspicion: 2 },
    })
    expect(
      applyLiveConversationReceipt(
        fixture.dispatch,
        fixture.state,
        harshReply,
        'I do not believe a word you say.'
      )?.status
    ).toBe('completed')
    expect(visibleAffinity()).toBeLessThan(warmer)
    expect(fixture.state().social.relationships.human.finn.affinity).toBe(visibleAffinity())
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
    expect(fixture.state().social.reality.relationships.finn.human.trust).toBe(initial + 12)
    applyLiveConversationReceipt(
      fixture.dispatch,
      fixture.state,
      makeReceipt(fixture, {
        requestId: 'negative',
        effect: { warmth: -2, trust: -2, respect: -2, suspicion: 2 },
      }),
      'I will break the promise I gave you.'
    )
    expect(fixture.state().social.reality.relationships.finn.human.trust).toBe(initial + 8)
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

import { describe, expect, it, vi } from 'vitest'
import { hydrateGame } from '../../store/gameSlice'
import {
  addSocialCommitment,
  pushIncomingInteraction,
  replaceRealityDomain,
  scheduleIncomingInteraction,
  setInfoBankEntry,
} from '../../social/socialSlice'
import { isCurrentIncomingConversation } from '../../social/incomingDecisions'
import { isScheduledIncomingInteractionInvalidated } from '../../social/incomingInteractionValidity'
import type { IncomingInteraction } from '../../social/types'
import { getCurrentAlliancesBetween } from '../../social/reality/allianceIdentity'
import { executeAllianceManagementCommand } from '../../social/allianceManagementActions'
import { executeHumanRealityAction } from '../../social/reality/humanFlow'
import { executeLiveConversationCommand, getLiveConversationChoices } from './commands'
import { markLiveConversationCommandPending } from './conversationState'
import { conversationTimeline } from './conversationTimeline'
import { buildLiveSeasonContext } from './context'
import {
  createConversationFixture as fixture,
  conversationTestPlayer as player,
} from './conversationTestFixtures'

vi.mock('./runtime', () => ({ isLiveSeasonRuntime: true, isLocalLiveSeasonRuntime: true }))

describe('authoritative LIVE conversation commands', () => {
  it('presents the authoritative reassurance narrative as a Big Eye notice', () => {
    const { dispatch, state, command } = fixture()
    const result = dispatch(
      executeLiveConversationCommand(
        command({ kind: 'social', actionId: 'reassure' }, 'finn', {
          source: 'ai',
          userText: 'You have my word. I’ve got your back.',
        })
      )
    )
    expect(result.status).toBe('completed')
    expect(result.reply).toContain('Finn')
    expect(state().social.actionHistory).toContainEqual(
      expect.objectContaining({ actionId: 'reassure', targetId: 'finn' })
    )
    expect(conversationTimeline([], [result], 'finn').at(-1)).toMatchObject({
      role: 'system',
      text: result.reply,
    })
  })

  it('discloses the saved LOH slate, records the ordinary inquiry, and charges only once', () => {
    const { dispatch, state, command } = fixture()
    const ask = command({ kind: 'social', actionId: 'ask_loh_target' })
    const first = dispatch(executeLiveConversationCommand(ask))
    expect(first.status, first.reply).toBe('completed')
    expect(first.reply).toContain('Nico and Finn')
    expect(first.reply).not.toContain('Blue')
    const remaining = state().social.energyBank.human
    expect(remaining).toBeLessThan(20)
    expect(
      (state().social.actionHistory ?? []).filter((entry) => entry.actionId === 'ask_loh_target')
    ).toHaveLength(1)
    expect(dispatch(executeLiveConversationCommand(ask))).toEqual(first)
    expect(state().social.energyBank.human).toBe(remaining)
    expect(state().game.liveSeason?.conversationEntries).toHaveLength(1)
    const rephrased = dispatch(
      executeLiveConversationCommand(command({ kind: 'social', actionId: 'ask_loh_target' }))
    )
    expect(rephrased.reply).toBe(first.reply)
    expect(rephrased.decisionKey).toBe(first.decisionKey)
    expect(state().social.energyBank.human).toBe(remaining)
    expect(
      (state().social.actionHistory ?? []).filter((entry) => entry.actionId === 'ask_loh_target')
    ).toHaveLength(1)
    expect(state().game.lohSocialPlan?.askCountsByPlayerId.human).toBe(1)
  })

  it('reuses an ordinary Social inquiry and refreshes only when the canonical decision changes', () => {
    const { dispatch, state, command } = fixture()
    const ordinary = dispatch(
      executeHumanRealityAction({ actorId: 'human', targetId: 'dex', actionId: 'ask_loh_target' })
    )
    const remaining = state().social.energyBank.human
    const cached = dispatch(
      executeLiveConversationCommand(command({ kind: 'social', actionId: 'ask_loh_target' }))
    )
    expect(cached.reply).toBe(ordinary.summary)
    expect(state().social.energyBank.human).toBe(remaining)
    expect(
      (state().social.actionHistory ?? []).filter((entry) => entry.actionId === 'ask_loh_target')
    ).toHaveLength(1)
    dispatch(
      hydrateGame({
        ...state().game,
        lohNominationPlan: {
          ...state().game.lohNominationPlan!,
          revision: 2,
          targetId: 'blue',
          initialNomineeIds: ['blue', 'finn'],
        },
        lohSocialPlan: { ...state().game.lohSocialPlan!, currentTargetId: 'blue' },
      })
    )
    const updated = dispatch(
      executeLiveConversationCommand(command({ kind: 'social', actionId: 'ask_loh_target' }))
    )
    expect(updated.decisionKey).not.toBe(cached.decisionKey)
    expect(updated.reply).toContain('Blue')
    expect(state().social.energyBank.human).toBeLessThan(remaining)
  })

  it('acknowledges the current plan disclosed through a Scripted Social card in typed chat', () => {
    const { dispatch, state, command } = fixture()
    const previous = dispatch(
      executeHumanRealityAction({ actorId: 'human', targetId: 'dex', actionId: 'ask_loh_target' })
    )
    const remaining = state().social.energyBank.human
    const reply = dispatch(
      executeLiveConversationCommand(
        command({ kind: 'social', actionId: 'ask_loh_target' }, 'dex', {
          source: 'ai',
          userText: 'Who are you considering for nominations?',
        })
      )
    )
    expect(reply.reply).toContain('My answer from earlier still stands.')
    expect(reply.reply).toContain(previous.summary)
    expect(state().social.energyBank.human).toBe(remaining)
    expect(state().social.actionHistory).toHaveLength(1)
  })

  it('records an interrupted command as pending and never executes it a second time', () => {
    const { dispatch, state, command } = fixture()
    const request = command({ kind: 'social', actionId: 'compliment' }, 'finn')
    dispatch(
      markLiveConversationCommandPending({
        seasonId: request.seasonId,
        requestId: request.requestId,
      })
    )
    const pending = dispatch(executeLiveConversationCommand(request))
    expect(pending.status).toBe('pending')
    expect(conversationTimeline([], [pending], 'finn').at(-1)?.role).toBe('system')
    expect(state().game.liveSeason?.conversationEntries?.[0].status).toBe('pending')
    expect(state().social.energyBank.human).toBe(20)
    expect(state().social.actionHistory).toHaveLength(0)
  })

  it('does not charge again for the slate explicitly disclosed after an accepted target pitch', () => {
    const { dispatch, state, command } = fixture(
      { phase: 'nominations', publicModeEnabled: false },
      20,
      { planning: true }
    )
    const domain = structuredClone(state().social.reality)
    domain.relationships.dex.human.trust = 100
    domain.relationships.dex.human.loyalty = 100
    domain.relationships.dex.kai.trust = -70
    domain.relationships.dex.kai.loyalty = -70
    dispatch(replaceRealityDomain(domain))
    const pitch = dispatch(
      executeLiveConversationCommand(
        command({ kind: 'social', actionId: 'pitch_target', subjectId: 'kai' })
      )
    )
    expect(pitch.status, pitch.reply).toBe('completed')
    expect(state().game.lohNominationPlan?.targetId).toBe('kai')
    const energy = state().social.energyBank.human
    const response = dispatch(
      executeLiveConversationCommand(command({ kind: 'social', actionId: 'ask_loh_target' }))
    )
    expect(response.reply).toContain('Kai')
    expect(response.decisionKey).toBe(pitch.decisionKey)
    expect(state().social.energyBank.human).toBe(energy)
    expect(
      (state().social.actionHistory ?? []).filter((entry) => entry.actionId === 'ask_loh_target')
    ).toHaveLength(0)
  })

  it('rejects a stale command, unknown action and unavailable role without running actions', () => {
    const { dispatch, state, command } = fixture()
    const stale = command({ kind: 'social', actionId: 'compliment' }, 'finn', { day: 1 })
    expect(dispatch(executeLiveConversationCommand(stale)).status).toBe('stale')
    expect(
      dispatch(
        executeLiveConversationCommand(command({ kind: 'social', actionId: 'game/advance' }))
      ).status
    ).toBe('unavailable')
    expect(
      dispatch(
        executeLiveConversationCommand(
          command({ kind: 'social', actionId: 'ask_loh_target' }, 'finn')
        )
      ).status
    ).toBe('unavailable')
    expect(state().social.actionHistory).toHaveLength(0)
    expect(state().game.phase).toBe('social_1')
    expect(state().social.energyBank.human).toBe(20)
  })

  it('prices actions before execution and does not award free relationships when unaffordable', () => {
    const { dispatch, state, command } = fixture({}, 0)
    const before = state().social.reality
    const answer = dispatch(
      executeLiveConversationCommand(command({ kind: 'social', actionId: 'compliment' }, 'finn'))
    )
    expect(answer.status).toBe('unavailable')
    expect(answer.reply).toBe('This action needs 1 Social Energy (you have 0).')
    expect(state().social.reality).toBe(before)
    expect(state().social.actionHistory).toHaveLength(0)
    expect(
      getLiveConversationChoices(state(), 'finn').find(
        (choice) => choice.intent.actionId === 'compliment'
      )
    ).toMatchObject({ disabled: true, costs: { energy: 1 } })
  })

  it('names the missing Info when the player still has enough Social Energy', () => {
    const { dispatch, state, command } = fixture()
    dispatch(setInfoBankEntry({ playerId: 'human', value: 0 }))
    const answer = dispatch(
      executeLiveConversationCommand(command({ kind: 'social', actionId: 'share_intel' }, 'finn'))
    )
    expect(answer.status).toBe('unavailable')
    expect(answer.reply).toBe('This action needs 100 Info (you have 0).')
    expect(state().social.energyBank.human).toBe(20)
  })

  it('offers the same legal Safety conversations in pos_results', () => {
    const { dispatch, state, command } = fixture({
      phase: 'pos_results',
      posWinnerId: 'finn',
      nomineeIds: ['nico', 'blue'],
      players: [
        player('human', 'You'),
        player('dex', 'Dex', 'loh'),
        player('finn', 'Finn', 'pos'),
        player('nico', 'Nico', 'nominated'),
        player('blue', 'Blue', 'nominated'),
        player('kai', 'Kai'),
        player('lia', 'Lia'),
      ],
    })
    expect(
      getLiveConversationChoices(state(), 'finn').find(
        (choice) => choice.intent.actionId === 'ask_safety_plan'
      )
    ).toMatchObject({ disabled: false })
    const intent = { kind: 'social', actionId: 'ask_safety_plan' } as const
    const first = dispatch(executeLiveConversationCommand(command(intent, 'finn')))
    expect(first.reply).toBe('I am closest to Nico, but I will make my decision at the ceremony.')
    const remaining = state().social.energyBank.human
    const second = dispatch(executeLiveConversationCommand(command(intent, 'finn')))
    expect(second.reply).toBe(first.reply)
    expect(state().social.energyBank.human).toBe(remaining)
    expect(
      (state().social.actionHistory ?? []).filter((entry) => entry.actionId === 'ask_safety_plan')
    ).toHaveLength(1)
  })

  it('requires an exact current incoming offer and applies its normal reply once', () => {
    const { dispatch, state, command } = fixture()
    dispatch(
      pushIncomingInteraction({
        id: 'offer-finn',
        fromId: 'finn',
        type: 'compliment',
        text: 'Good work today.',
        createdAt: 100,
        createdWeek: 2,
        expiresAtWeek: 2,
        createdDay: 2,
        createdPhase: 'social_1',
        read: false,
        requiresResponse: true,
        resolved: false,
      })
    )
    const reply = getLiveConversationChoices(state(), 'finn').find(
      (choice) => choice.intent.kind === 'incoming'
    )!
    expect(reply).toBeDefined()
    expect(dispatch(executeLiveConversationCommand(command(reply.intent, 'dex'))).status).toBe(
      'unavailable'
    )
    expect(
      dispatch(
        executeLiveConversationCommand(
          command({ kind: 'incoming', choiceId: reply.intent.choiceId }, 'finn')
        )
      ).status
    ).toBe('unavailable')
    expect(state().social.incomingInteractions[0].resolved).toBe(false)
    const submitted = command(reply.intent, 'finn')
    const result = dispatch(executeLiveConversationCommand(submitted))
    expect(result.status).toBe('completed')
    expect(state().social.incomingInteractions[0]).toMatchObject({
      resolved: true,
      resolvedChoiceId: reply.intent.choiceId,
    })
    const reality = state().social.reality
    expect(dispatch(executeLiveConversationCommand(submitted))).toEqual(result)
    expect(state().social.reality).toBe(reality)
    expect(
      getLiveConversationChoices(state(), 'finn').some(
        (choice) => choice.intent.interactionId === 'offer-finn'
      )
    ).toBe(false)
  })

  it('continues a Safety thank-you with the actual housemate reaction in the thread', () => {
    const { dispatch, state, command } = fixture({ phase: 'social_2', povSavedId: 'finn' })
    const opener = 'You took my name off the block. I will not forget that.'
    dispatch(
      pushIncomingInteraction({
        id: 'safety-thanks',
        fromId: 'finn',
        type: 'compliment',
        text: opener,
        payload: { scenarioKey: 'post_veto_gratitude' },
        createdAt: 100,
        createdWeek: 2,
        expiresAtWeek: 2,
        createdDay: 2,
        createdPhase: 'social_2',
        read: false,
        requiresResponse: true,
        resolved: false,
      })
    )
    const choice = getLiveConversationChoices(state(), 'finn').find(
      (item) => item.intent.interactionId === 'safety-thanks'
    )!
    const result = dispatch(
      executeLiveConversationCommand(
        command(choice.intent, 'finn', { userText: 'Let’s share the relief.', source: 'ai' })
      )
    )
    expect(result).toMatchObject({ status: 'completed', replySpeaker: 'housemate' })
    expect(result.reply).not.toMatch(/^Finn (?:replies|says)/)
    expect(
      conversationTimeline([], state().game.liveSeason?.conversationEntries ?? [], 'finn')
    ).toMatchObject([
      { role: 'assistant', text: opener },
      { role: 'user', text: 'Let’s share the relief.' },
      { role: 'assistant', text: result.reply },
    ])
  })

  it('creates a priced, named group using real consent and preserves its roster on retry', () => {
    const { dispatch, state, command } = fixture()
    const proposal = command(
      {
        kind: 'alliance',
        actionId: 'found',
        name: 'The Watch',
        participantIds: ['finn', 'lia', 'human'],
      },
      'finn'
    )
    const result = dispatch(executeLiveConversationCommand(proposal))
    const requests = Object.values(state().social.reality.allianceManagement.requests)
    expect(requests).toHaveLength(1)
    expect(requests[0]).toMatchObject({ kind: 'FOUND', name: 'The Watch' })
    expect(requests[0].memberIds).toEqual(expect.arrayContaining(['human', 'finn', 'lia']))
    expect(state().social.energyBank.human).toBe(17)
    expect(state().social.influenceBank.human).toBe(95)
    expect(result.status).toBe(
      requests[0].status === 'ACCEPTED'
        ? 'completed'
        : requests[0].status === 'DECLINED'
          ? 'declined'
          : 'pending'
    )
    const alliances = state().social.reality.alliances
    dispatch(executeLiveConversationCommand(proposal))
    expect(state().social.energyBank.human).toBe(17)
    expect(state().social.reality.alliances).toBe(alliances)
  })

  it('exposes and accepts a specific NPC pact offer without granting unrelated offers', () => {
    const { dispatch, state, command } = fixture()
    const offered = dispatch(
      executeAllianceManagementCommand({
        type: 'PROPOSE',
        kind: 'PACT',
        actorId: 'finn',
        candidateId: 'human',
        commandId: 'npc-offer',
      })
    )
    expect(offered.requestId).toBeTruthy()
    const accept = getLiveConversationChoices(state(), 'finn').find(
      (choice) => choice.intent.kind === 'alliance' && choice.intent.actionId === 'accept'
    )!
    expect(accept.intent.interactionId).toBe(offered.requestId)
    const remaining = state().social.energyBank.human
    expect(dispatch(executeLiveConversationCommand(command(accept.intent, 'dex'))).status).toBe(
      'unavailable'
    )
    expect(dispatch(executeLiveConversationCommand(command(accept.intent, 'finn'))).status).toBe(
      'completed'
    )
    expect(state().social.reality.allianceManagement.requests[offered.requestId!].status).toBe(
      'ACCEPTED'
    )
    expect(state().social.energyBank.human).toBe(remaining)
  })

  it('creates a conditional, scoped vote promise without casting the vote or rewarding repeats', () => {
    const { dispatch, state, command } = fixture()
    const promise = { kind: 'vote_commitment', subjectId: 'nico' } as const
    expect(dispatch(executeLiveConversationCommand(command(promise))).status).toBe('completed')
    const recorded = Object.values(state().social.reality.promises)
    expect(recorded).toHaveLength(1)
    expect(recorded[0]).toMatchObject({
      kind: 'campaign_vote',
      promisorId: 'human',
      beneficiaryIds: ['dex'],
      status: 'ACTIVE',
      deadline: { day: 2, phase: 'live_vote' },
      scope: { targetId: 'nico', conditionalOnEligibility: true },
    })
    expect(state().game.votes).toEqual({})
    expect(
      (state().social.actionHistory ?? []).filter(
        (entry) => entry.actionId === 'live_vote_commitment'
      )
    ).toHaveLength(1)
    dispatch(executeLiveConversationCommand(command(promise)))
    expect(Object.values(state().social.reality.promises)).toHaveLength(1)
    expect(
      (state().social.actionHistory ?? []).filter(
        (entry) => entry.actionId === 'live_vote_commitment'
      )
    ).toHaveLength(1)
    expect(state().social.energyBank.human).toBe(20)
  })

  it('retires only the matching incoming campaign after a pledge in Live chat', () => {
    const { dispatch, state, command } = fixture({
      phase: 'live_vote',
      nomineeIds: ['nico', 'blue'],
    })
    const pitch: IncomingInteraction = {
      id: 'keep-nico',
      fromId: 'nico',
      type: 'deal_offer',
      text: 'I just need your word.',
      createdAt: 100,
      createdWeek: 2,
      expiresAtWeek: 2,
      createdDay: 2,
      createdPhase: 'live_vote',
      read: false,
      requiresResponse: true,
      resolved: false,
      payload: { scenarioKey: 'live_vote_pitch' },
    }
    const otherNominee = { ...pitch, id: 'keep-blue', fromId: 'blue' }
    const reciprocalDeal = {
      ...pitch,
      id: 'safety-in-exchange',
      payload: { scenarioKey: 'protection_deal_future_vote' },
    }
    dispatch(pushIncomingInteraction(pitch))
    dispatch(pushIncomingInteraction(otherNominee))
    dispatch(pushIncomingInteraction(reciprocalDeal))
    const scheduled = {
      interaction: { ...pitch, id: 'queued-keep-nico' },
      scheduledForDay: 2,
      scheduledForPhase: 'live_vote',
      priority: 'high' as const,
      scheduledAt: 50,
    }
    dispatch(scheduleIncomingInteraction(scheduled))
    expect(isCurrentIncomingConversation(state(), pitch)).toBe(true)

    const pledge = command({ kind: 'vote_commitment', subjectId: 'blue' }, 'nico', {
      source: 'ai',
      userText: 'I’ll vote to evict Blue today.',
    })
    expect(dispatch(executeLiveConversationCommand(pledge)).status).toBe('completed')
    expect(state().social.incomingInteractions.find((item) => item.id === pitch.id)).toMatchObject({
      resolved: true,
      read: true,
      resolvedLabel: 'Answered in Live chat',
    })
    expect(
      state().social.incomingInteractions.find((item) => item.id === otherNominee.id)?.resolved
    ).toBe(false)
    expect(
      state().social.incomingInteractions.find((item) => item.id === reciprocalDeal.id)?.resolved
    ).toBe(false)
    expect(state().social.scheduledIncomingInteractions).toEqual([])
    expect(isCurrentIncomingConversation(state(), pitch)).toBe(false)
    expect(
      isScheduledIncomingInteractionInvalidated(scheduled, state().game, state().social.reality)
    ).toBe(true)
    expect(
      isCurrentIncomingConversation(
        { ...state(), game: { ...state().game, nomineeIds: ['nico', 'blue', 'kai'] } },
        pitch
      )
    ).toBe(true)
    expect(state().game.votes).toEqual({})
  })

  it('recognizes the same active head-to-head promise made through an incoming card', () => {
    const { dispatch, state, command } = fixture({
      phase: 'live_vote',
      nomineeIds: ['nico', 'blue'],
    })
    dispatch(
      addSocialCommitment({
        id: 'existing-vote-commitment',
        kind: 'vote_to_keep',
        interactionId: 'existing-vote-pitch',
        promisorId: 'human',
        beneficiaryId: 'nico',
        createdWeek: 2,
        dueWeek: 2,
        status: 'pending',
      })
    )
    const reply = dispatch(
      executeLiveConversationCommand(
        command({ kind: 'vote_commitment', subjectId: 'blue' }, 'nico', {
          source: 'ai',
          userText: 'I promise to vote against Blue.',
        })
      )
    )
    expect(reply).toMatchObject({
      status: 'completed',
      reply: expect.stringMatching(/already recorded/),
    })
    expect(state().social.commitments).toHaveLength(1)
    expect(Object.values(state().social.reality.promises)).toHaveLength(0)
  })

  it.each([
    'Hey I like you',
    "Let's attack Nico",
    'Yes',
    'I won’t vote for Nico.',
    'I’ll vote to save Nico.',
    'I told Blue I’d vote for Nico.',
    'I’ll vote for Nico if you keep me safe.',
    'I’ll vote for Nico next week.',
    'I’ll vote for Nico or Blue.',
    'I’ll vote to evict Blue today.',
  ])('does not execute a vote promise for Nico from "%s"', (userText) => {
    const { dispatch, state, command } = fixture()
    const entry = dispatch(
      executeLiveConversationCommand(
        command({ kind: 'vote_commitment', subjectId: 'nico' }, 'dex', {
          source: 'ai',
          userText,
        })
      )
    )
    expect(entry.status).toBe('unavailable')
    expect(Object.values(state().social.reality.promises)).toEqual([])
    expect(state().game.votes).toEqual({})
  })

  it('reuses an existing Social pact when the same pair proposes it again in Live chat', () => {
    const { dispatch, state, command } = fixture()
    const proposed = dispatch(
      executeAllianceManagementCommand({
        type: 'PROPOSE',
        kind: 'PACT',
        actorId: 'finn',
        candidateId: 'human',
        commandId: 'social-pact-offer',
      })
    )
    const accepted = dispatch(
      executeAllianceManagementCommand({
        type: 'RESPOND',
        actorId: 'human',
        requestId: proposed.requestId!,
        accept: true,
        commandId: 'social-pact-answer',
      })
    )
    const energy = state().social.energyBank.human
    const reply = dispatch(
      executeLiveConversationCommand(
        command({ kind: 'alliance', actionId: 'pact' }, 'finn', { source: 'ai' })
      )
    )
    expect(reply).toMatchObject({
      status: 'completed',
      reply: 'We already have a pact. I remember what we agreed.',
    })
    expect(
      getCurrentAlliancesBetween(state().social.reality, 'human', 'finn').map(({ id }) => id)
    ).toEqual([accepted.allianceId])
    expect(state().social.energyBank.human).toBe(energy)
    expect(
      isCurrentIncomingConversation(state(), {
        id: 'later-repeat-pact-offer',
        fromId: 'finn',
        type: 'alliance_proposal',
        text: 'Consider a pact?',
        createdAt: 100,
        createdWeek: 2,
        expiresAtWeek: 2,
        createdPhase: 'social_1',
        read: false,
        requiresResponse: true,
        resolved: false,
      })
    ).toBe(false)
  })

  it('rejects a late vote promise, future expiry, and unsupported timed pact terms', () => {
    const { dispatch, state, command } = fixture()
    expect(
      dispatch(
        executeLiveConversationCommand(
          command({ kind: 'vote_commitment', subjectId: 'nico', untilDay: 3 })
        )
      ).status
    ).toBe('unavailable')
    expect(
      dispatch(
        executeLiveConversationCommand(
          command({ kind: 'social', actionId: 'proposeAlliance', untilDay: 3 }, 'finn')
        )
      ).status
    ).toBe('unavailable')
    dispatch(
      hydrateGame({
        ...state().game,
        phase: 'live_vote',
        nomineeIds: ['nico', 'blue'],
        votes: { human: 'blue' },
      })
    )
    expect(
      dispatch(
        executeLiveConversationCommand(command({ kind: 'vote_commitment', subjectId: 'nico' }))
      ).status
    ).toBe('unavailable')
    expect(state().game.votes?.human).toBe('blue')
    expect(Object.values(state().social.reality.promises)).toHaveLength(0)
  })

  it('attributes game-rule notices to The Big Eye while keeping real housemate replies', () => {
    const { dispatch, state, command } = fixture()
    const disclosure = dispatch(
      executeLiveConversationCommand(command({ kind: 'social', actionId: 'ask_loh_target' }))
    )
    const notice = dispatch(
      executeLiveConversationCommand(
        command({ kind: 'social', actionId: 'proposeAlliance', untilDay: 3 }, 'dex', {
          userText: 'Want to protect each other for one day?',
        })
      )
    )
    expect(notice.status).toBe('unavailable')
    const timeline = conversationTimeline([], [disclosure, notice], 'dex')
    expect(timeline.map(({ role }) => role)).toEqual(['assistant', 'user', 'system'])
    expect(timeline.at(-1)?.text).toBe(notice.reply)
    expect(
      buildLiveSeasonContext(state(), 'dex')?.actor.canonicalConversation?.at(-1)
    ).toMatchObject({
      speakerId: 'the-big-eye',
      reply: notice.reply,
    })
  })

  it('does not expose LIVE actions in a standard season or to an evicted human', () => {
    const standard = fixture({ liveSeason: undefined })
    expect(getLiveConversationChoices(standard.state(), 'finn')).toEqual([])
    const spectator = fixture({ players: [player('human', 'You', 'jury'), player('finn', 'Finn')] })
    expect(getLiveConversationChoices(spectator.state(), 'finn')).toEqual([])
  })
})

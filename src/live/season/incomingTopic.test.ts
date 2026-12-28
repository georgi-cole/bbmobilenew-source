import { describe, expect, it } from 'vitest'
import { groundIncomingTopicReply } from '../../../server/live/incomingTopicReply'
import { appendRealityEvent } from '../../social/reality/events'
import { createIncomingInteraction } from '../../social/incomingInteractionFactory'
import { parseLiveSeasonChatRequest } from './chatRequest'
import { buildLiveSeasonContext } from './context'
import { recordLiveConversationEntry } from './conversationState'
import { createConversationFixture } from './conversationTestFixtures'
import { recordLiveIncomingOpener } from './incoming'
import { captureLiveIncomingOrigin } from './incomingTopic'

const opener = 'Your name has heat on it. I can help keep it off you if we can trust each other.'

function openedProtection(nominatedId?: string, campaign?: 'shared' | 'confidential') {
  const { dispatch, state } = createConversationFixture({ phase: 'social_2' })
  const domain = structuredClone(state().social.reality)
  if (nominatedId)
    appendRealityEvent(domain, {
      day: 2,
      phase: 'nomination_results',
      type: 'CEREMONY_NOMINATIONS_LOCKED',
      actorId: 'dex',
      targetIds: [nominatedId],
      participantIds: [],
      witnessIds: [],
      visibility: 'CEREMONY_PUBLIC',
      outcome: 'SUCCESS',
      reason: '',
      tags: [],
      relatedFactIds: [],
      relatedPromiseIds: [],
      relatedThreadIds: [],
      publicEligible: true,
      juryEligible: true,
    })
  if (campaign)
    appendRealityEvent(domain, {
      day: 2,
      phase: 'nomination_results',
      type: 'SOCIAL_INTERACTION_RESOLVED',
      actionId: 'rally_votes_against',
      actorId: 'dex',
      subjectId: 'human',
      targetIds: ['finn'],
      participantIds: campaign === 'shared' ? ['dex', 'finn', 'human'] : ['dex', 'finn'],
      witnessIds: [],
      visibility: 'PAIR_ONLY',
      outcome: 'SUCCESS',
      reason: '',
      tags: [],
      relatedFactIds: [],
      relatedPromiseIds: [],
      relatedThreadIds: [],
      publicEligible: false,
      juryEligible: false,
    })
  const offer = createIncomingInteraction({
    id: 'ai-action-protect-finn-9',
    fromId: 'finn',
    type: 'deal_offer',
    text: opener,
    week: 2,
    phase: 'social_2',
    mode: 'drama',
    payload: { originActionId: 'protect', source: 'background_social' },
  })
  dispatch(recordLiveIncomingOpener(state().game, offer.id, offer.fromId, offer.text))
  const context = buildLiveSeasonContext(
    { ...state(), social: { reality: domain, incomingInteractions: [offer] } },
    'finn'
  )!
  return { ...context, language: 'en' as const }
}

describe('LIVE Inbox conversation origin', () => {
  it('uses the specific opener selected again without duplicating chat history', () => {
    const { dispatch, state } = createConversationFixture()
    const open = (id: string, text: string) =>
      dispatch(recordLiveIncomingOpener(state().game, id, 'finn', text))
    open('first-offer', opener)
    open('second-offer', 'We still need to talk about the group.')
    open('first-offer', opener)
    expect(state().game.liveSeason?.conversationEntries).toHaveLength(2)
    expect(buildLiveSeasonContext(state(), 'finn')?.actor.incomingTopic).toMatchObject({
      requestId: 'live-incoming:first-offer',
      subjectId: 'human',
    })
  })

  it('resumes the selected Inbox topic when it is reopened after an unrelated turn', () => {
    const { dispatch, state } = createConversationFixture()
    const open = () => dispatch(recordLiveIncomingOpener(state().game, 'warning', 'finn', opener))
    open()
    dispatch(
      recordLiveConversationEntry({
        seasonId: state().game.gameId,
        entry: {
          id: 'later-social-turn',
          requestId: 'later-social-turn',
          targetId: 'finn',
          day: 2,
          phase: 'social_1',
          createdAt: Date.now(),
          userText: 'How did Kai do in the challenge?',
          reply: 'Kai was close to winning.',
          replySpeaker: 'housemate',
          status: 'completed',
          source: 'ai',
        },
      })
    )
    const build = () => ({
      requestId: 'followup',
      kind: 'chat' as const,
      text: 'What did you mean?',
      context: { ...buildLiveSeasonContext(state(), 'finn')!, language: 'en' as const },
    })
    expect(groundIncomingTopicReply(build(), [])).toBeUndefined()
    open()
    const reopened = build()
    expect(
      parseLiveSeasonChatRequest(reopened)?.context.actor.incomingTopic?.openedAfterRequestId
    ).toBe('later-social-turn')
    expect(groundIncomingTopicReply(reopened, [])).toContain('my read of the room')
    expect(state().game.liveSeason?.conversationEntries?.map(({ requestId }) => requestId)).toEqual(
      ['live-incoming:warning', 'later-social-turn']
    )
  })

  it('explains whose name was at risk from a public decision and supports a short follow-up', () => {
    const context = openedProtection('human')
    const request = {
      requestId: 'question',
      kind: 'chat' as const,
      text: 'Who is putting that heat on me?',
      context,
    }
    expect(parseLiveSeasonChatRequest(request)?.context.actor.incomingTopic).toMatchObject({
      subjectId: 'human',
      sourceId: 'dex',
      basis: 'public_nomination',
      status: 'open',
    })
    expect(groundIncomingTopicReply(request, [])).toContain('Dex putting you on the block')
    expect(groundIncomingTopicReply({ ...request, text: 'What did you mean?' }, [])).toContain(
      'Dex'
    )
  })

  it('keeps a risk read subjective even when the sender was nominated and lets the player switch topics', () => {
    const context = openedProtection('finn')
    const request = {
      requestId: 'question',
      kind: 'chat' as const,
      text: 'u said my name had heat on it, give me the details',
      context,
    }
    expect(context.actor.incomingTopic).toMatchObject({ subjectId: 'human', basis: 'risk_read' })
    expect(context.actor.incomingTopic?.sourceId).toBeUndefined()
    expect(groundIncomingTopicReply(request, [])).toContain('my read of the room')
    expect(
      groundIncomingTopicReply({ ...request, text: 'Why did Dex nominate you?' }, [])
    ).toBeUndefined()
  })

  it.each([
    ['public_nomination', 'human', undefined, 'Dex', /ceremony itself/i],
    ['witnessed_campaign', undefined, 'shared', 'Dex', /line up votes/i],
    ['confidential_campaign', undefined, 'confidential', 'someone', /looking for support/i],
    ['risk_read', 'finn', undefined, 'my read of the room', /verify/i],
  ] as const)(
    'uses the %s evidence to answer a follow-up without repeating or amplifying it',
    (basis, nominatedId, campaign, firstSource, explanation) => {
      const context = openedProtection(nominatedId, campaign)
      expect(context.actor.incomingTopic?.basis).toBe(basis)
      const request = {
        requestId: 'question',
        kind: 'chat' as const,
        text: 'who is putting that heat',
        context,
      }
      const reply = groundIncomingTopicReply(request, [])!
      expect(reply).toContain(firstSource)
      const followup = {
        ...request,
        requestId: 'followup',
        text: 'u said above my name had heat on it, so i am asking for the details',
        context: {
          ...context,
          actor: {
            ...context.actor,
            canonicalConversation: [
              ...(context.actor.canonicalConversation ?? []),
              {
                requestId: request.requestId,
                day: 2,
                phase: 'social_2',
                userText: request.text,
                reply,
                status: 'completed',
                speakerId: 'finn',
              },
            ],
          },
        },
      }
      const answer = groundIncomingTopicReply(followup, [])
      expect(answer).toMatch(explanation)
      expect(answer).not.toBe(reply)
      if (campaign === 'confidential') expect(answer).not.toContain('Dex')
      followup.context.actor.canonicalConversation.push({
        requestId: 'other-topic',
        day: 2,
        phase: 'social_2',
        userText: 'How did you get on with Kai?',
        reply: 'We got on well.',
        status: 'completed',
        speakerId: 'finn',
      })
      expect(
        groundIncomingTopicReply({ ...followup, text: 'What did you mean?' }, [])
      ).toBeUndefined()
    }
  )

  it.each([
    [
      'finn',
      'social_2',
      'targeted_snark',
      'I gave you a heads up. What you do with it is up to you.',
      'about what my love',
      'draw attention',
    ],
    ['lia', 'social_1', 'ignored_warning', 'We still need to talk.', 'What about?', 'distance'],
    [
      'dex',
      'nomination_results',
      'nomination_aftershock',
      'That changed things for me.',
      'какво имаш предвид',
      'номинацията',
    ],
  ] as const)(
    'remembers the opening scene from %s in %s even after its Inbox entry is removed',
    (actorId, phase, scenarioKey, opener, followUp, meaning) => {
      const { state, dispatch } = createConversationFixture({ phase })
      const offer = createIncomingInteraction({
        id: 'scenario-' + scenarioKey,
        fromId: actorId,
        type: 'warning',
        text: opener,
        week: 2,
        phase,
        mode: 'drama',
        payload: { scenarioKey },
      })
      const origin = captureLiveIncomingOrigin(
        state(),
        actorId,
        'human',
        { day: 2, phase },
        opener,
        offer
      )
      dispatch(recordLiveIncomingOpener(state().game, offer.id, actorId, opener, true, origin))
      const context = buildLiveSeasonContext(state(), actorId)!
      expect(context.actor.incomingTopic).toMatchObject({ scenarioKey, status: 'recorded' })
      const language = followUp.startsWith('какво') ? 'bg' : 'en'
      const request = {
        requestId: 'continued',
        kind: 'chat' as const,
        text: followUp,
        context: { ...context, language } as const,
      }
      expect(parseLiveSeasonChatRequest(request)).not.toBeNull()
      expect(groundIncomingTopicReply(request, [])).toContain(meaning)
      expect(
        groundIncomingTopicReply({ ...request, text: 'Do you want to recruit someone?' }, [])
      ).toBeUndefined()
    }
  )
})

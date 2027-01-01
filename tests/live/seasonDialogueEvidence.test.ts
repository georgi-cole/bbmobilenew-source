import { describe, expect, it } from 'vitest'
import {
  buildLiveSeasonChatInput,
  prepareLiveSeasonReply,
} from '../../server/live/seasonChatContext'
import { localSeasonModelRequest } from '../../server/live/localSeasonDialogue'
import type { LiveSeasonChatRequest, LiveSeasonMessage } from '../../src/live/season/protocol'

const zero = { warmth: 0, trust: 0, respect: 0, suspicion: 0 }

function request(text: string, speakerId = 'dex'): LiveSeasonChatRequest {
  const cast = ['Alex', 'Dex', 'Ivy', 'Aria', 'Kai', 'Rae', 'Kian'].map((name) => ({
    id: name.toLowerCase(),
    name,
    status: 'active' as const,
    isHuman: name === 'Alex',
  }))
  return {
    requestId: 'player-turn',
    kind: 'chat',
    text,
    context: {
      seasonId: 'hub-chronicles',
      day: 4,
      phase: 'social_1',
      language: 'en',
      humanId: 'alex',
      humanActive: true,
      gameOver: false,
      cast,
      activeIds: cast.map(({ id }) => id),
      lohId: 'dex',
      nomineeIds: [],
      safetyWinnerId: null,
      safetySavedId: null,
      immuneIds: ['dex'],
      juryIds: [],
      finalistIds: [],
      twinsPublic: false,
      publicVote: false,
      actor: {
        id: speakerId,
        allies: [],
        relationships: [],
        beliefs: [],
        promises: [],
        events: [],
        memories: [],
      },
    },
  }
}

function exchange(
  user: string,
  answer: string,
  targetId = 'dex',
  requestId = 'previous-turn'
): LiveSeasonMessage[] {
  return (['user', 'assistant'] as const).map((role) => ({
    id: `${requestId}:${role}`,
    requestId,
    kind: 'chat',
    targetId,
    day: 4,
    phase: 'social_1',
    role,
    text: role === 'user' ? user : answer,
  }))
}

function shield(turn: LiveSeasonChatRequest) {
  turn.context.alliance = {
    id: 'shield',
    name: 'The Shield',
    memberIds: ['alex', 'dex', 'ivy', 'aria'],
  }
}

const offTopic = {
  text: 'I am keeping those names to myself for now.',
  effect: zero,
  intent: { kind: 'social', actionId: 'ask_loh_target' } as const,
}

describe('grounded LIVE dialogue', () => {
  it('keeps I in a short player answer tied to the human and the preceding question', () => {
    const turn = request('Aria and I', 'kian')
    const messages = exchange(
      'I have your back.',
      'Who are you actually thinking are the safest people today?',
      'kian'
    )
    const reply = prepareLiveSeasonReply(
      turn,
      { text: 'Aria and I are still solid.', effect: zero },
      messages
    )
    expect(reply.text).toMatch(/Aria/u)
    expect(reply.text).toMatch(/you(?:rself)?\b/u)
    expect(reply.text).not.toContain('Aria and I')
    expect(reply.intent).toBeUndefined()
  })

  it('does not use a question from a different audience to interpret a short player reply', () => {
    const turn = request('Aria and I')
    shield(turn)
    const question = { text: 'I heard you.', effect: zero }
    const privateHistory = exchange('Checking in', 'Who are the safest players?')
    expect(prepareLiveSeasonReply(turn, question, privateHistory)).toEqual(question)
    const olderAudience = privateHistory.map((line) => ({
      ...line,
      allianceId: 'shield',
      audienceIds: ['alex', 'dex', 'aria'],
    }))
    expect(prepareLiveSeasonReply(turn, question, olderAudience)).toEqual(question)
  })

  it('keeps a shared strategy slate available for an alliance discussion', () => {
    const turn = request('I think Kai should definitely go up')
    shield(turn)
    turn.context.actor.events.push({
      actorId: 'alex',
      targetIds: ['kai', 'rae'],
      kind: 'ALLIANCE_STRATEGY_MEETING',
      day: 4,
      phase: 'social_1',
      outcome: 'consulted',
      detail: 'Nomination slate: Kai and Rae. Dex recommends Rae and Kai.',
    })
    const reply = prepareLiveSeasonReply(turn, offTopic)
    expect(reply.text).toMatch(/Kai.*Rae/u)
    expect(reply.intent).toBeUndefined()
  })

  it('lets the speaker own their recommendation and distinguish the shortlist from the backup', () => {
    const turn = request('I think Kai should definitely go up')
    shield(turn)
    turn.context.actor.events.push({
      actorId: 'alex',
      targetIds: ['kai', 'rae', 'kian'],
      kind: 'ALLIANCE_STRATEGY_MEETING',
      day: 4,
      phase: 'social_1',
      outcome: 'SUCCESS',
      allianceStrategy: {
        agenda: 'nominations',
        targetIds: ['kai', 'rae'],
        fallbackTargetIds: ['kian'],
        recommendations: [
          { advisorId: 'dex', targetIds: ['rae', 'kai'] },
          { advisorId: 'aria', targetIds: ['kai', 'kian'] },
        ],
      },
    })
    const reply = prepareLiveSeasonReply(turn, offTopic)
    expect(reply.text).toBe(
      'I recommended Rae and Kai. Our shortlist was Kai and Rae. We kept Kian as a backup.'
    )
    expect(reply.intent).toBeUndefined()
  })

  it('does not present a named suggestion as the leader’s secret plan', () => {
    const turn = request('Kai could be a pawn if we have the votes')
    shield(turn)
    turn.context.actor.ownNominationPlan = {
      revision: 1,
      status: 'planned',
      strategy: 'direct',
      targetId: 'kai',
      nomineeIds: ['kai'],
      replacementId: 'rae',
      pawnIds: [],
    }
    const voteRead = { text: 'Kai as a pawn would be risky without enough votes.', effect: zero }
    expect(prepareLiveSeasonReply(turn, voteRead)).toEqual(voteRead)
    const leakedPlan = { ...voteRead, text: 'Kai is my target and Rae will be my replacement.' }
    const grounded = prepareLiveSeasonReply(turn, leakedPlan)
    expect(grounded.text).not.toMatch(/Kai|Rae/u)
  })

  it('answers a causal follow-up from the relevant member-visible incident', () => {
    const turn = request('but how exactly?')
    turn.context.actor.events.push({
      actorId: 'ivy',
      targetIds: ['dex', 'kai'],
      kind: 'ALLIANCE_BETRAYAL',
      day: 4,
      phase: 'social_1',
      outcome: 'fractured',
      detail: 'Ivy told Kai that Dex was backing a plan to put him on the block.',
    })
    const reply = prepareLiveSeasonReply(
      turn,
      { ...offTopic, text: 'It was Ivy. Same alliance, different sides of it.' },
      exchange('How did Ivy betray you?', 'Ivy broke the agreement we made when we joined.')
    )
    expect(reply.text).toContain('Ivy told Kai')
    expect(reply.intent).toBeUndefined()
  })

  it('distinguishes retaliation from the earlier breach and owns the later move', () => {
    const turn = request('Why did you nominate Ivy?')
    turn.context.phase = 'nomination_results'
    turn.context.nomineeIds = ['ivy']
    turn.context.actor.events.push(
      {
        actorId: 'ivy',
        targetIds: ['dex'],
        kind: 'ALLIANCE_BETRAYAL',
        day: 4,
        phase: 'social_1',
        outcome: 'fractured',
        detail: 'Ivy withdrew strategic backing from Dex.',
      },
      {
        actorId: 'dex',
        targetIds: ['ivy'],
        kind: 'ALLIANCE_NOMINATION_FALLOUT',
        day: 4,
        phase: 'nominations',
        outcome: 'disputed',
        detail: 'Dex put Ivy on the block after Ivy withdrew strategic backing from Dex.',
      }
    )
    const reply = prepareLiveSeasonReply(turn, offTopic)
    expect(reply.text).toContain('I put Ivy on the block after Ivy withdrew strategic backing')
    expect(reply.intent).toBeUndefined()
  })

  it('owns and addresses an executed Safety decision even when nominations are also mentioned', () => {
    const turn = request('Dex nominated Ivy and now u save her? Why?', 'aria')
    turn.context.phase = 'pos_ceremony_results'
    turn.context.safetyWinnerId = 'aria'
    turn.context.safetySavedId = 'ivy'
    shield(turn)
    const reply = prepareLiveSeasonReply(turn, {
      ...offTopic,
      text: 'Dex sets the block. Ask them what they are planning.',
    })
    expect(reply.text).toMatch(/I .*Safety on Ivy/u)
    expect(reply.intent).toBeUndefined()
  })

  it('explains that a recorded save did not settle the earlier alliance dispute', () => {
    const turn = request('Ivy broke the agreement, so why did you save her?', 'aria')
    turn.context.phase = 'social_2'
    turn.context.safetyWinnerId = 'aria'
    turn.context.safetySavedId = 'ivy'
    shield(turn)
    turn.context.actor.events.push({
      actorId: 'aria',
      targetIds: ['ivy'],
      kind: 'ALLIANCE_SAFETY_FALLOUT',
      day: 4,
      phase: 'pos_ceremony_results',
      outcome: 'disputed',
      detail: 'The vote to keep Ivy in the alliance was unresolved after the save.',
    })
    const reply = prepareLiveSeasonReply(turn, offTopic)
    expect(reply.text).toContain('I did use Safety on Ivy')
    expect(reply.text).toContain('alliance')
    expect(reply.intent).toBeUndefined()
  })

  it('does not recover a plan topic from an older turn across a topic switch', () => {
    const turn = request('what names?')
    const messages = [
      ...exchange('Who are your nominees?', 'You will hear at the ceremony.', 'dex', 'nom'),
      ...exchange('Who did you spend time with?', 'Some people from the challenge.', 'dex', 'fun'),
    ]
    const reply = prepareLiveSeasonReply(
      turn,
      {
        ...offTopic,
        text: 'I meant the people from the challenge.',
      },
      messages
    )
    expect(reply.text).toContain('people from the challenge')
    expect(reply.intent).toBeUndefined()
  })

  it('gives the compact local model the canonical speaker and incident behind a follow-up', () => {
    const turn = request('what did they actually say?')
    turn.context.actor.events.push({
      actorId: 'ivy',
      targetIds: ['dex'],
      kind: 'ALLIANCE_BETRAYAL',
      day: 4,
      phase: 'social_1',
      outcome: 'fractured',
      detail: 'Ivy repeated the terms of our pact.',
    })
    turn.context.actor.canonicalConversation = [
      {
        requestId: 'previous-turn',
        day: 4,
        phase: 'social_1',
        status: 'applied',
        speakerId: 'dex',
        userText: 'How did Ivy betray you?',
        reply: 'It was about the terms of our pact.',
      },
    ]
    const prompt = buildLiveSeasonChatInput(
      turn,
      exchange('How did Ivy betray you?', 'An outdated reply.')
    )
    const call = localSeasonModelRequest({ name: 'preview', port: 8768 }, turn, prompt)
    const payload = JSON.parse(call.init.body)
    expect(payload.messages[0].content).toContain('Alex')
    expect(payload.messages[1].content).toContain('Ivy repeated the terms')
    expect(payload.messages[1].content).toContain('It was about the terms')
    expect(payload.messages[1].content).not.toContain('An outdated reply')
  })
})

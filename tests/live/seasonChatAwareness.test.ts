import { Buffer } from 'node:buffer'
import { describe, expect, it } from 'vitest'
import {
  buildLiveSeasonChatInput,
  prepareLiveSeasonReply,
} from '../../server/live/seasonChatContext'
import type { LiveSeasonChatRequest, LiveSeasonContext } from '../../src/live/season/protocol'

const cast = [
  { id: 'human', name: 'Alex', status: 'nominated', isHuman: true },
  { id: 'rae', name: 'Rae', status: 'active', isHuman: false },
  { id: 'finn', name: 'Finn', status: 'pos', isHuman: false },
  { id: 'mimi', name: 'Mimi', status: 'nominated', isHuman: false },
  { id: 'dex', name: 'Dex', status: 'loh', isHuman: false },
]

function request(
  actorId = 'rae',
  actorEvidence: Partial<LiveSeasonContext['actor']> = {}
): LiveSeasonChatRequest {
  return {
    requestId: 'after-safety',
    kind: 'chat',
    text: 'Are we still good after what happened today?',
    context: {
      seasonId: 'awareness-season',
      day: 4,
      phase: 'social_2',
      language: 'en',
      humanId: 'human',
      humanActive: true,
      gameOver: false,
      cast,
      activeIds: cast.map(({ id }) => id),
      lohId: 'dex',
      nomineeIds: ['human', 'mimi'],
      safetyWinnerId: 'finn',
      safetySavedId: 'rae',
      immuneIds: ['rae', 'dex'],
      juryIds: [],
      finalistIds: [],
      twinsPublic: false,
      publicVote: false,
      actor: {
        id: actorId,
        allies: [],
        relationships: [],
        beliefs: [],
        promises: [],
        events: [],
        memories: [],
        ...actorEvidence,
      },
    },
  }
}

describe('day-aware housemate replies', () => {
  it('keeps today’s opening block and Safety result ahead of later routine chatter', () => {
    const milestones = [
      {
        day: 4,
        phase: 'nomination_results',
        kind: 'CEREMONY_NOMINATIONS_LOCKED',
        actorId: 'dex',
        targetIds: ['rae', 'mimi'],
        outcome: 'SYSTEM',
      },
      {
        day: 4,
        phase: 'pos_ceremony_results',
        kind: 'CEREMONY_SAFETY_USED',
        actorId: 'finn',
        targetIds: ['rae'],
        outcome: 'SYSTEM',
      },
    ]
    const conversation = Array.from({ length: 5 }, (_, index) => ({
      day: 4,
      phase: 'social_2',
      kind: 'LIVE_CONVERSATION',
      actorId: 'human',
      targetIds: ['rae'],
      outcome: 'SUCCESS',
      detail: `Routine chat ${index}. `.repeat(20),
    }))
    const promises = [
      {
        kind: 'use_safety_on_player',
        promisorId: 'finn',
        beneficiaryIds: ['rae'],
        status: 'KEPT',
        terms: { agreedDay: 4, resolvedDay: 4 },
      },
    ]
    const minimal = buildLiveSeasonChatInput(request('rae', { events: milestones, promises }), [])
    const budget = Buffer.byteLength(JSON.stringify(minimal)) + 100

    const prompt = buildLiveSeasonChatInput(
      request('rae', { events: [...milestones, ...conversation], promises }),
      [],
      budget
    )
    const input = JSON.parse(prompt.input)

    expect(input.visibleEvents).toEqual(milestones)
    expect(input.yourPromises).toEqual(promises)
    expect(input.publicState.nomineeIds).toEqual(['human', 'mimi'])
    expect(input.publicState.safetySavedId).toBe('rae')
    expect(Buffer.byteLength(JSON.stringify(prompt))).toBeLessThanOrEqual(budget)
    expect(prompt.instructions).toContain('how it changes your position')
  })

  it('gives each speaker their own character and current objectives on the same board', () => {
    const raeGoal = { kind: 'PRIMARY_GAME_GOAL', targetId: 'rae', detail: 'REPAY_SAFETY_DEBT' }
    const finnGoal = {
      kind: 'PRIMARY_GAME_GOAL',
      targetId: 'finn',
      detail: 'MANAGE_SAFETY_FALLOUT',
    }
    const raePrompt = buildLiveSeasonChatInput(request('rae', { objectives: [raeGoal] }), [])
    const finnPrompt = buildLiveSeasonChatInput(request('finn', { objectives: [finnGoal] }), [])

    const rae = JSON.parse(raePrompt.input)
    const finn = JSON.parse(finnPrompt.input)
    expect(rae.publicState).toEqual(finn.publicState)
    expect(rae.character).toMatchObject({ name: 'Rae', personality: { assertiveness: 0.86 } })
    expect(finn.character).toMatchObject({ name: 'Finn', personality: { assertiveness: 0.45 } })
    expect(rae.yourObjectives).toEqual([raeGoal])
    expect(finn.yourObjectives).toEqual([finnGoal])
    expect(raePrompt.instructions).toContain('Choose a stance using your own goals')
    expect(raePrompt.instructions).toContain('Keep private objectives and motives private')
  })

  it('treats a shared pact and an unverified vote promise as separate facts', () => {
    const turn = request('rae', {
      sharedAlliances: [
        {
          id: 'rae-alex-pact',
          name: 'Rae and Alex',
          kind: 'PACT',
          status: 'ACTIVE',
          memberIds: ['human', 'rae'],
        },
      ],
      promises: [
        {
          kind: 'VOTE',
          promisorId: 'human',
          beneficiaryIds: ['rae'],
          status: 'UNVERIFIED',
          terms: { targetId: 'mimi', agreedDay: 3 },
          deadline: { day: 3, phase: 'live_vote' },
        },
      ],
    })
    const prompt = buildLiveSeasonChatInput({ ...turn, kind: 'initiative' }, [])
    const input = JSON.parse(prompt.input)

    expect(input.sharedAlliances).toEqual(turn.context.actor.sharedAlliances)
    expect(input.yourPromises).toEqual(turn.context.actor.promises)
    expect(prompt.instructions).toContain('UNVERIFIED means you cannot know whether it was kept')
    expect(prompt.instructions).toContain('separate from any specific promise')
    expect(prompt.instructions).toContain('a shared agreement that needs attention')
  })
})

describe('recorded alliance decisions in chat', () => {
  const effect = { warmth: 0, trust: 0, respect: 0, suspicion: 0 }

  function groupTurn(text: string) {
    const turn = request('finn')
    turn.text = text
    const group = { id: 'watch', name: 'The Watch', memberIds: ['human', 'finn', 'dex'] }
    turn.context.alliance = group
    turn.context.actor.sharedAlliances = [{ ...group, kind: 'GROUP', status: 'ACTIVE' }]
    turn.context.moves = {
      social: { consult_alliance: null, pitch_target: ['rae', 'mimi'] },
      alliances: { watch: { leave: null, dissolve: null, remove: ['dex'], admit: ['mimi'] } },
      pact: false,
      found: false,
      voteTargets: [],
      investigationContacts: [],
      reportContacts: [],
    }
    return turn
  }

  it.each([
    ['Kick Dex out of our alliance', 'remove', 'dex'],
    ['Evict Dex from The Watch', 'remove', 'dex'],
    ['Please dissolve The Watch', 'dissolve', undefined],
    ['I want to leave the alliance', 'leave', undefined],
    ['Break away from The Watch', 'leave', undefined],
    ['Can you add Mimi to our alliance?', 'admit', 'mimi'],
  ])(
    'runs an explicit membership request even when the draft is only dialogue: %s',
    (text, actionId, subjectId) => {
      expect(
        prepareLiveSeasonReply(groupTurn(text), { text: 'I hear you.', effect }).intent
      ).toEqual({
        kind: 'alliance',
        actionId,
        allianceId: 'watch',
        ...(subjectId ? { subjectId } : {}),
      })
    }
  )

  it('uses the available removal suggestion and blocks imagined removals or dissolutions', () => {
    const turn = groupTurn('Remove Dex from the group')
    turn.context.moves!.alliances.watch = { leave: null, suggest_remove: ['dex'] }
    expect(prepareLiveSeasonReply(turn, { text: 'Okay.', effect }).intent).toMatchObject({
      actionId: 'suggest_remove',
      subjectId: 'dex',
    })
    turn.text = 'Dissolve The Watch now'
    expect(prepareLiveSeasonReply(turn, { text: 'Done.', effect })).toEqual({
      text: 'Only the alliance leader can dissolve the group.',
      effect,
    })
    turn.text = 'What if we evict Dex from the game?'
    expect(
      prepareLiveSeasonReply(turn, {
        text: 'I removed Dex from The Watch.',
        effect,
        intent: {
          kind: 'alliance',
          actionId: 'suggest_remove',
          allianceId: 'watch',
          subjectId: 'dex',
        },
      }).intent
    ).toBeUndefined()
  })

  it('does not turn a request to break a personal pact into dissolution of the group', () => {
    const turn = groupTurn('End my pact with Finn')
    expect(prepareLiveSeasonReply(turn, { text: 'Okay.', effect }).intent).toBeUndefined()
    delete turn.context.alliance
    turn.context.actor.sharedAlliances!.push({
      id: 'personal',
      name: 'Finn and Alex',
      kind: 'PACT',
      status: 'ACTIVE',
      memberIds: ['human', 'finn'],
    })
    turn.context.moves!.alliances.personal = { leave: null }
    expect(prepareLiveSeasonReply(turn, { text: 'Okay.', effect }).intent).toEqual({
      kind: 'alliance',
      actionId: 'leave',
      allianceId: 'personal',
    })
  })

  it('does not turn a recruitment discussion into a claimed invitation', () => {
    const turn = groupTurn('Should we invite Mimi?')
    expect(
      prepareLiveSeasonReply(turn, {
        text: 'I already invited Mimi. She has joined The Watch.',
        effect,
        intent: { kind: 'alliance', actionId: 'admit', subjectId: 'mimi', allianceId: 'watch' },
      })
    ).toEqual({ text: 'We can talk through whether they’d be a good fit first.', effect })
  })

  it('keeps the declared slate, accepts a named pitch, and asks about multiple targets', () => {
    const turn = groupTurn('Finn, who are you going to nominate?')
    turn.context.day = 1
    turn.context.phase = 'social_1'
    turn.context.lohId = 'finn'
    turn.context.nomineeIds = []
    turn.context.immuneIds = ['finn']
    turn.context.actor.ownNominationPlan = {
      revision: 1,
      status: 'planned',
      strategy: 'direct',
      nomineeIds: ['rae', 'mimi'],
      targetId: 'rae',
      replacementId: null,
      pawnIds: ['mimi'],
    }
    const draft = { text: 'I’ll put Dex up.', effect }
    expect(prepareLiveSeasonReply(turn, draft)).toMatchObject({
      text: 'I’m planning to nominate Rae and Mimi.',
      disclosedNomineeIds: ['rae', 'mimi'],
    })
    turn.text = 'Nominate Mimi'
    expect(prepareLiveSeasonReply(turn, draft).intent).toEqual({
      kind: 'social',
      actionId: 'pitch_target',
      subjectId: 'mimi',
      allianceId: 'watch',
    })
    turn.text = 'Nominate Mimi and Rae'
    expect(prepareLiveSeasonReply(turn, draft)).toEqual({
      text: 'I can reconsider one main target at a time. Who do you want me to focus on?',
      effect,
    })
    turn.text = 'Are we good?'
    expect(prepareLiveSeasonReply(turn, draft).text).not.toContain('Dex')
  })

  it('grounds a generic unity pitch in the visible alliance breakup', () => {
    const turn = request('rae', {
      events: [
        {
          day: 4,
          phase: 'social_2',
          kind: 'ALLIANCE_ENDED',
          actorId: 'finn',
          targetIds: [],
          outcome: 'SUCCESS',
          detail: 'The Watch broke up after the nominations.',
        },
      ],
    })
    turn.text = 'Should we keep the alliance?'
    expect(
      prepareLiveSeasonReply(turn, {
        text: 'Yes, we need to keep the alliance to survive.',
        effect,
      })
    ).toEqual({
      text: 'That alliance broke up. If we want to work together again, we need a new agreement.',
      effect,
    })
  })
})

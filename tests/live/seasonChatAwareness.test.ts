import { Buffer } from 'node:buffer'
import { describe, expect, it } from 'vitest'
import {
  buildLiveSeasonChatInput,
  getGroundedLiveDialogueText,
  prepareLiveSeasonReply,
} from '../../server/live/seasonChatContext'
import type { LiveSeasonChatRequest, LiveSeasonContext } from '../../src/live/season/protocol'
import { getLiveSeasonContextKey } from '../../src/live/season/protocol'
import { parseLiveSeasonChatRequest } from '../../src/live/season/chatRequest'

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
      confirmAllianceLeave: true,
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
    ['I am leaving the alliance', 'leave', undefined],
    ['Напускам съюза', 'leave', undefined],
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

describe('official results in LIVE conversations', () => {
  const proposal = {
    text: 'I won Safety, that’s the official result.',
    effect: { warmth: 0, trust: 0, respect: 0, suspicion: 0 },
  }

  it('uses the Vox authority at the final vote and corrects invented leadership claims', () => {
    const turn = request('rae')
    turn.context.lohId = null
    turn.context.expansionRules = { format: 'vox', finalFour: false, immunityId: 'dex' }
    turn.text = 'How are you feeling after the competition?'
    expect(prepareLiveSeasonReply(turn, { ...proposal, text: 'I won LOH.' }).text).toBe(
      'There’s no LOH in Vox Populi. Dex has immunity.'
    )
    turn.context.expansionRules.finaleStage = 'final_vote'
    turn.context.publishedResults = [
      {
        id: 'win:4',
        day: 4,
        phase: 'final3_decision',
        kind: 'immunity',
        contestPart: 3,
        actorIds: ['dex'],
        targetIds: [],
      },
    ]
    turn.text = 'Who decides the winner?'
    expect(getGroundedLiveDialogueText(turn, [])).toBe(
      'The audience chooses the season winner in the final public vote.'
    )
    turn.text = 'Кой решава кой печели?'
    turn.context.language = 'bg'
    expect(getGroundedLiveDialogueText(turn, [])).toMatch(/Публиката избира победителя/)
  })

  it('knows the automatic nominee while the rest of the Vox block is still pending', () => {
    const turn = request('rae')
    turn.context.phase = 'nomination_results'
    turn.context.lohId = null
    turn.context.nomineeIds = []
    turn.context.expansionRules = { format: 'vox', finalFour: false, automaticNomineeId: 'human' }
    turn.text = 'Who is on the block?'
    expect(getGroundedLiveDialogueText(turn, [])).toBe('The current block is Alex.')
    turn.text = 'Why am I nominated?'
    expect(getGroundedLiveDialogueText(turn, [])).toMatch(/because you finished last/)
  })

  it('does not carry current Cupid pairs forward after the spell breaks', () => {
    const turn = request('rae')
    turn.text = 'Who is my partner?'
    turn.context.expansionRules = { format: 'cupid', pairs: [['human', 'rae']] }
    const paired = getLiveSeasonContextKey(turn.context)
    expect(getGroundedLiveDialogueText(turn, [])).toBe('Alex and Rae are a Cupid pair.')
    turn.context.expansionRules = { format: 'cupid_broken' }
    expect(getLiveSeasonContextKey(turn.context)).not.toBe(paired)
    expect(getGroundedLiveDialogueText(turn, [])).toMatch(/playing individually/)
    turn.text = 'Who votes in the finale?'
    expect(getGroundedLiveDialogueText(turn, [])).toMatch(/The Tribunal/)
  })

  it('reads an announced badge while the competition phase and role are still settling', () => {
    const turn = request('rae')
    turn.context.phase = 'pos_comp'
    turn.context.safetyWinnerId = null
    turn.text = 'who just won?'
    const before = getLiveSeasonContextKey(turn.context)
    expect(getGroundedLiveDialogueText(turn, [])).toBe('Dex won the leadership.')
    turn.context.publishedResults = [
      {
        id: 'win:4',
        day: 4,
        phase: 'pos_results',
        kind: 'safety',
        actorIds: ['mimi'],
        targetIds: [],
      },
    ]
    expect(parseLiveSeasonChatRequest(turn)).toEqual(turn)
    expect(getLiveSeasonContextKey(turn.context)).not.toBe(before)
    expect(getGroundedLiveDialogueText(turn, [])).toBe('Mimi won Safety.')
    turn.context.language = 'bg'
    turn.text = 'Кой спечели?'
    expect(getGroundedLiveDialogueText(turn, [])).toBe('Mimi спечели Силата за спасение.')
  })

  it('distinguishes audience rescue, Safety use and a valid later replacement', () => {
    const turn = request('rae')
    turn.context.publicVote = true
    turn.context.nominationRules = { publicSavedId: 'human' }
    turn.context.phase = 'social_2'
    turn.context.publishedResults = [
      {
        id: 'public:4',
        day: 4,
        phase: 'pre_veto_public_save',
        kind: 'public_save',
        actorIds: [],
        targetIds: ['human'],
      },
      {
        id: 'safety:4',
        day: 4,
        phase: 'pos_ceremony_results',
        kind: 'safety_used',
        actorIds: ['finn'],
        targetIds: ['rae'],
      },
      {
        id: 'replacement:4',
        day: 4,
        phase: 'pos_ceremony_results',
        kind: 'replacement',
        actorIds: ['dex'],
        targetIds: ['human'],
      },
    ]
    turn.text = 'Who did the public save?'
    expect(getGroundedLiveDialogueText(turn, [])).toBe('The public saved Alex.')
    turn.text = 'Who got saved?'
    expect(getGroundedLiveDialogueText(turn, [])).toBe(
      'The public saved Alex. Safety was used to save Rae.'
    )
    turn.text = 'Who is on the block?'
    expect(getGroundedLiveDialogueText(turn, [])).toBe('The current block is Alex and Mimi.')
  })

  it('answers the gameplay implication and corrects a false third-person winner', () => {
    const turn = request('rae')
    turn.context.phase = 'pos_results'
    turn.text = 'Who won Safety and what does that mean for us?'
    expect(getGroundedLiveDialogueText(turn, [])).toBe(
      'Finn won Safety. If Safety comes into play, it can change who stays on the block.'
    )
    turn.text = 'What’s the mood in here?'
    expect(prepareLiveSeasonReply(turn, { ...proposal, text: 'Mimi won Safety.' }).text).toBe(
      'Finn won Safety.'
    )
  })

  it('distinguishes a shared power from the winner and identifies an earlier Final Three round', () => {
    const turn = request('rae')
    turn.context.phase = 'loh_results'
    turn.context.publishedResults = [
      {
        id: 'loh:4',
        day: 4,
        phase: 'loh_results',
        kind: 'loh',
        actorIds: ['dex'],
        holderIds: ['dex', 'mimi'],
        targetIds: [],
      },
    ]
    turn.text = 'Who just won?'
    expect(getGroundedLiveDialogueText(turn, [])).toBe(
      'Dex won the leadership. Dex and Mimi share the power.'
    )
    turn.text = 'Who is the Leader?'
    expect(getGroundedLiveDialogueText(turn, [])).toBe('Dex and Mimi share the leadership.')
    turn.context.phase = 'final3_comp3'
    turn.context.publishedResults.push(
      {
        id: 'round:1',
        day: 4,
        phase: 'final3_comp2',
        kind: 'competition',
        actorIds: ['mimi'],
        targetIds: [],
        contestPart: 1,
      },
      {
        id: 'round:2',
        day: 4,
        phase: 'final3_comp3',
        kind: 'competition',
        actorIds: ['rae'],
        targetIds: [],
        contestPart: 2,
      }
    )
    turn.text = 'Who won round 1?'
    expect(getGroundedLiveDialogueText(turn, [])).toBe('Mimi won Final Three round 1.')
    turn.text = 'Who just won?'
    expect(getGroundedLiveDialogueText(turn, [])).toBe('I won Final Three round 2.')
  })

  it.each([
    ['pos_results', 'rae', 'human', 'umm who won the safety?', 'You won Safety.'],
    [
      'pos_results',
      'rae',
      'human',
      'r u delusional u did not win the safety comp',
      'You won Safety.',
    ],
    ['pos_ceremony', 'rae', 'human', 'baby I won the safety u didnt', 'You won Safety.'],
    ['social_2', 'rae', 'finn', 'Who got the veto?', 'Finn won Safety.'],
    ['live_vote', 'finn', 'finn', 'Who was the Safety winner?', 'I won Safety.'],
    ['social_1', 'dex', null, 'Who won the veto?', 'The result hasn’t been announced yet.'],
  ])('grounds %s / %s / %s / %s', (phase, actor, holder, message, expected) => {
    const turn = request(actor)
    turn.context.phase = phase
    turn.context.safetyWinnerId = holder
    turn.text = message
    expect(getGroundedLiveDialogueText(turn, [])).toBe(expected)
    expect(prepareLiveSeasonReply(turn, proposal)).toEqual({
      text: expected,
      effect: proposal.effect,
    })
  })

  it('continues a recorded Safety result across phases in the same round and audience', () => {
    const turn = request('rae', {
      canonicalConversation: [
        {
          requestId: 'earlier-result',
          day: 4,
          phase: 'pos_results',
          userText: 'Who won Safety?',
          reply: 'You won Safety.',
          speakerId: 'rae',
          status: 'completed',
        },
      ],
    })
    turn.context.safetyWinnerId = 'human'
    turn.text = 'what???'
    expect(getGroundedLiveDialogueText(turn, [])).toBe('You won Safety.')
    turn.context.day += 1
    expect(getGroundedLiveDialogueText(turn, [])).toBeUndefined()
  })

  it('reports the current co-leaders, published block and actual Safety use in order', () => {
    const turn = request('rae', {
      events: [
        {
          day: 4,
          phase: 'pos_ceremony_results',
          kind: 'CEREMONY_SAFETY_USED',
          outcome: 'SYSTEM',
          actorId: 'finn',
          targetIds: ['rae'],
        },
      ],
    })
    turn.context.coLohIds = ['human', 'dex']
    turn.text = 'Who is the Leader?'
    expect(getGroundedLiveDialogueText(turn, [])).toBe('Alex and Dex share the leadership.')
    turn.text = 'Who is on the block?'
    expect(getGroundedLiveDialogueText(turn, [])).toBe('The current block is Alex and Mimi.')
    turn.text = 'Who got saved?'
    expect(getGroundedLiveDialogueText(turn, [])).toBe('Safety was used to save Rae.')
    turn.text = 'Кой спечели ветото?'
    turn.context.language = 'bg'
    expect(getGroundedLiveDialogueText(turn, [])).toBe('Finn спечели Силата за спасение.')
  })

  it('corrects an unsolicited false win claim while leaving a private Safety plan and past result alone', () => {
    const turn = request('rae')
    turn.text = 'How are you feeling about the challenge?'
    expect(prepareLiveSeasonReply(turn, proposal).text).toBe('Finn won Safety.')
    turn.text = 'Who won Safety yesterday?'
    expect(getGroundedLiveDialogueText(turn, [])).toBeUndefined()
    turn.context.phase = 'pos_results'
    turn.text = 'Who do you want Finn to save with Safety?'
    expect(getGroundedLiveDialogueText(turn, [])).toBeUndefined()
  })
})

describe('directed requests and the housemate who acts', () => {
  const unrelated = {
    text: 'I heard you.',
    effect: { warmth: 0, trust: 0, respect: 0, suspicion: 0 },
    intent: { kind: 'social' as const, actionId: 'protect' },
  }

  it.each([
    ['rae', 'together', 'will u protect me from Dex'],
    ['mimi', 'earlier', 'Can you back me against Rae?'],
    ['finn', 'together', 'можеш ли да ме пазиш'],
  ])('does not make the player give protection when asking %s for it', (actor, phase, message) => {
    const turn = request(actor)
    turn.context.phase = phase === 'earlier' ? 'social_1' : 'social_2'
    turn.text = message
    expect(prepareLiveSeasonReply(turn, unrelated).intent).toBeUndefined()
  })

  it('routes a specific Safety plea to the holder with the player as beneficiary', () => {
    const turn = request('finn')
    turn.context.phase = 'pos_results'
    turn.text = 'Please use Safety on me.'
    expect(prepareLiveSeasonReply(turn, unrelated).intent).toEqual({
      kind: 'social',
      actionId: 'ask_use_safety',
      subjectId: 'human',
    })
    turn.context.actor.id = 'rae'
    expect(prepareLiveSeasonReply(turn, unrelated).intent).toBeUndefined()
  })

  it('preserves the contact, beneficiary and open phase for an explicit delegated nomination request', () => {
    const turn = request('rae')
    turn.context.phase = 'social_1'
    turn.context.moves = {
      social: { whisper: null, share_intel: null },
      alliances: {},
      pact: false,
      found: false,
      voteTargets: [],
      investigationContacts: ['dex'],
      reportContacts: [],
      nominationLobbyContacts: ['dex'],
    }
    turn.text = 'i need u to tell Dex not to nominate me'
    expect(prepareLiveSeasonReply(turn, unrelated).intent).toEqual({
      kind: 'investigate',
      actionId: 'lobby_nomination',
      subjectId: 'dex',
    })
    delete turn.context.moves.nominationLobbyContacts
    expect(prepareLiveSeasonReply(turn, unrelated).intent).toBeUndefined()
    turn.context.phase = 'social_2'
    expect(prepareLiveSeasonReply(turn, unrelated).intent).toBeUndefined()
  })

  it.each([
    ['mimi', 'finn', 'i want mimi out', 'social_2', undefined],
    ['mimi', 'rae', 'u need to vote mimi out', 'live_vote', 'rally_votes_against'],
    ['mimi', 'finn', 'please vote Mimi out', 'social_1', undefined],
    ['dex', 'rae', 'искам Dex да отпадне', 'social_2', undefined],
  ])('addresses eviction of %s with %s in %s', (subject, actor, message, phase, action) => {
    const turn = request(actor)
    turn.context.phase = phase
    turn.text = message
    const reply = prepareLiveSeasonReply(turn, {
      ...unrelated,
      intent: { kind: 'social', actionId: 'ask_player_opinion', subjectId: subject },
    })
    expect(reply.intent?.actionId).toBe(action)
    expect(reply.text).toContain(cast.find(({ id }) => id === subject)!.name)
  })
})

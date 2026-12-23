import { Buffer } from 'node:buffer'
import { describe, expect, it } from 'vitest'
import { buildLiveSeasonChatInput } from '../../server/live/seasonChatContext'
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

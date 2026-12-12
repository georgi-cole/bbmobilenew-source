import { describe, expect, it } from 'vitest'
import {
  composePulseChronicle,
  composeCompletedPulseChronicleFromRead,
  archivePulseChronicleFromRead,
  type PulseActionRead,
  type PulseChronicle,
} from '../pulseChronicle'
import {
  participationForDay,
  settleFirstSocialParticipationDay,
  type ParticipationContext,
} from '../socialParticipation'
import { appendRealityEvent } from '../reality/events'
import { createInitialRealityDomainState } from '../reality/state'

function fixture() {
  const players = ['human', 'leader', 'holder', 'ally', 'other', 'finn', 'rae', 'evicted'].map(
    (id) => ({
      id,
      name: id,
      isUser: id === 'human',
      status: id === 'evicted' ? 'evicted' : 'active',
    })
  )
  const reality = createInitialRealityDomainState()
  const event = appendRealityEvent(reality, {
    day: 1,
    phase: 'eviction_results',
    type: 'CEREMONY_EVICTION',
    targetIds: ['evicted'],
    participantIds: ['evicted'],
    witnessIds: players.filter((player) => player.status !== 'evicted').map((player) => player.id),
    visibility: 'CEREMONY_PUBLIC',
    outcome: 'SYSTEM',
    reason: 'Official first exit',
    tags: [],
    relatedFactIds: [],
    relatedPromiseIds: [],
    relatedThreadIds: [],
    publicEligible: false,
    juryEligible: true,
  })
  const actions: PulseActionRead[] = [
    {
      id: 'human-protection',
      actionId: 'protect',
      actorId: 'human',
      targetId: 'ally',
      outcome: 'success',
      week: 1,
      phase: 'social_1',
      timestamp: 1,
      source: 'manual',
    },
  ]
  const participation: ParticipationContext = {
    game: {
      players,
      week: 1,
      phase: 'eviction_results',
      lohId: 'leader',
      posWinnerId: null,
      mode: 'classic',
    },
    social: { reality, actionHistory: actions, incomingInteractions: [], commitments: [] },
  }
  const pulse = {
    gameId: 'day-boundary-fixture',
    season: 1,
    day: 1,
    humanId: 'human',
    players,
    reality,
    actionHistory: actions,
    weather: 'cloudy',
  }
  return { participation, pulse, event }
}

describe('shared first-day participation and completed Pulse reads', () => {
  it('settles only the seven active actors, with real action credit and no Day 1 penalties', () => {
    const { participation } = fixture()
    const before = JSON.stringify(participation)
    const settled = settleFirstSocialParticipationDay(participation)!
    expect(Object.keys(settled.recordsByActor)).toEqual([
      'human',
      'leader',
      'holder',
      'ally',
      'other',
      'finn',
      'rae',
    ])
    expect(settled.processedDays).toEqual([1])
    expect(settled.recordsByActor.human).toEqual([
      {
        day: 1,
        credits: 2,
        contacts: ['ally'],
        visible: false,
        competitionWin: false,
      },
    ])
    expect(settled.recordsByActor.leader).toEqual([
      {
        day: 1,
        credits: 0,
        contacts: [],
        visible: true,
        competitionWin: true,
      },
    ])
    expect(settled.recordsByActor.holder[0].competitionWin).toBe(false)
    expect(settled.effectsByActor.human).toEqual({
      quietStreak: 0,
      backingByObserver: {},
      publicAdjustment: 0,
    })
    expect(settled.effectsByActor.leader).toEqual({
      quietStreak: 1,
      backingByObserver: {},
      publicAdjustment: 0,
    })
    expect(
      Object.values(settled.effectsByActor).every(
        (effect) =>
          Object.keys(effect.backingByObserver).length === 0 && effect.publicAdjustment === 0
      )
    ).toBe(true)
    expect(JSON.stringify(participation)).toBe(before)
    expect(
      settleFirstSocialParticipationDay({
        ...participation,
        social: { ...participation.social, participation: settled },
      })
    ).toBeNull()
  })

  it('retains the original participation gates and refuses nonfresh history', () => {
    const { participation } = fixture()
    for (const patch of [
      { week: 2 },
      { mode: 'survival' },
      { awaitingTieBreak: true },
      { awaitingHumanVote: true },
      { weekendInterlude: { active: true } },
    ])
      expect(
        settleFirstSocialParticipationDay({
          ...participation,
          game: { ...participation.game, ...patch },
        })
      ).toBeNull()
    expect(
      settleFirstSocialParticipationDay({
        ...participation,
        social: {
          ...participation.social,
          participation: {
            version: 1,
            recordsByActor: { human: [participationForDay(participation, 'human', 1)] },
            effectsByActor: {},
            processedDays: [],
          },
        },
      })
    ).toBeNull()
    const pending = settleFirstSocialParticipationDay({
      ...participation,
      game: { ...participation.game, pendingEviction: { evicteeId: 'ally' } },
    })!
    expect(pending.recordsByActor.ally).toHaveLength(1)
    expect(pending.effectsByActor).not.toHaveProperty('ally')
  })

  it('uses the existing deterministic composer and stores its exact evidence cutoffs once', () => {
    const { pulse, event } = fixture()
    const before = JSON.stringify(pulse)
    const composed = composeCompletedPulseChronicleFromRead(pulse)!
    expect(composed).toEqual({
      ...composePulseChronicle({
        ...pulse,
        complete: true,
        episode: { key: 'day:1', label: 'Day 1' },
        actionHistoryAfterTimestamp: 0,
        realityEventsAfterSequence: -1,
      }),
      capturedThroughTimestamp: 1,
      capturedThroughRealitySequence: pulse.reality.nextSequence - 1,
    })
    expect(composed.sourceEventIds).toContain(event.id)
    expect(composed.sourceEventIds).toContain('human-protection')
    const episodes = archivePulseChronicleFromRead([], 1, composed)!
    expect(episodes).toEqual([composed])
    expect(composeCompletedPulseChronicleFromRead({ ...pulse, episodes })).toBeNull()
    expect(archivePulseChronicleFromRead(episodes, 1, composed)).toBeNull()
    expect(JSON.stringify(pulse)).toBe(before)
  })

  it('excludes private events and preserves the original episode ordering and retention guards', () => {
    const { pulse } = fixture()
    const hidden = appendRealityEvent(pulse.reality, {
      day: 1,
      phase: 'social_2',
      type: 'ALLIANCE_FORMED',
      actorId: 'holder',
      targetIds: ['rae'],
      participantIds: ['holder', 'rae'],
      witnessIds: [],
      visibility: 'PRIVATE',
      outcome: 'SYSTEM',
      reason: 'secret-marker',
      tags: [],
      relatedFactIds: [],
      relatedPromiseIds: [],
      relatedThreadIds: [],
      publicEligible: false,
      juryEligible: false,
    })
    const composed = composeCompletedPulseChronicleFromRead(pulse)!
    expect(composed.sourceEventIds).not.toContain(hidden.id)
    expect(JSON.stringify(composed)).not.toContain('secret-marker')
    expect(archivePulseChronicleFromRead([], 2, composed)).toBeNull()
    expect(archivePulseChronicleFromRead([], 1, { ...composed, complete: false })).toBeNull()
    const existing: PulseChronicle[] = Array.from({ length: 90 }, (_, index) => ({
      ...composed,
      day: index + 2,
      episodeKey: `day:${index + 2}`,
      episodeLabel: `Day ${index + 2}`,
    }))
    const limited = archivePulseChronicleFromRead(existing, 1, {
      ...composed,
      day: 92,
      episodeKey: 'day:92',
      episodeLabel: 'Day 92',
    })!
    expect(limited).toHaveLength(90)
    expect(limited[0].day).toBe(3)
    expect(limited.at(-1)?.day).toBe(92)
    expect(existing).toHaveLength(90)
  })
})

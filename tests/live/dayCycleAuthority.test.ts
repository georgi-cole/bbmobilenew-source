import { beforeAll, describe, expect, it } from 'vitest'
import {
  advanceLiveDayCycle,
  assertLiveDayCycleState,
  beginLiveDayCycle,
  getLiveDayCycleView,
  type LiveDayCycleResult,
} from '../../server/live/dayCycleAuthority'
import { buildLiveDayActionEvidence } from '../../server/live/dayCycleEvidence'
import {
  advanceLiveNominations,
  createLiveNominationFixture,
} from '../../server/live/nominationAuthority'
import { beginLiveSafety } from '../../server/live/safetyAuthority'
import {
  advanceLiveVoting,
  applyLiveVote,
  beginLiveVoting,
  confirmLiveEviction,
  type LiveVotingResult,
} from '../../server/live/votingAuthority'
import { applyLiveSocialCommand, type LiveAuthoritySnapshot } from '../../src/live/authority'
import { composeCompletedPulseChronicleFromRead } from '../../src/social/pulseChronicle'
import { finishSafetyCeremony, playSafetyCompetition } from './safetyFixture'

function applied<T>(
  result:
    | { status: 'applied'; gameplay: T; authority: LiveAuthoritySnapshot }
    | { status: 'rejected'; reason: string }
) {
  if (result.status !== 'applied') throw new Error(result.reason)
  return result
}

type AppliedVoting = Extract<LiveVotingResult, { status: 'applied' }>
type AppliedCycle = Extract<LiveDayCycleResult, { status: 'applied' }>

function completedVoting(): AppliedVoting {
  const fixture = createLiveNominationFixture({ seed: 17 })
  for (const actionId of ['compliment', 'protect'] as const) {
    const result = applyLiveSocialCommand(
      fixture.authority,
      {
        authenticatedAccountId: fixture.authority.ownerAccountId,
        enabledForAccount: true,
      },
      {
        requestId: `evidence-${actionId}`,
        expectedRevision: fixture.authority.revision,
        actionId,
        targetId: 'lia',
      }
    )
    if (result.status !== 'applied') throw new Error(`Social fixture: ${result.status}`)
    fixture.authority = result.state
  }
  let nomination = applied(advanceLiveNominations(fixture.gameplay, fixture.authority))
  nomination = applied(advanceLiveNominations(nomination.gameplay, nomination.authority))
  const safety = finishSafetyCeremony(
    playSafetyCompetition(applied(beginLiveSafety(nomination.gameplay, nomination.authority))),
    false
  )
  let voting = applied(beginLiveVoting(safety.gameplay, safety.authority))
  voting = applied(advanceLiveVoting(voting.gameplay, voting.authority))
  if (voting.gameplay.awaitingHumanVote)
    voting = applied(
      applyLiveVote(voting.gameplay, voting.authority, voting.gameplay.nomineeIds[0])
    )
  voting = applied(advanceLiveVoting(voting.gameplay, voting.authority))
  return applied(
    confirmLiveEviction(
      voting.gameplay,
      voting.authority,
      voting.gameplay.pendingEviction!.evicteeId
    )
  )
}

describe('LIVE first-day boundary authority and journal', () => {
  let voting: AppliedVoting
  let promoted: AppliedCycle
  let ended: AppliedCycle
  let started: AppliedCycle

  beforeAll(() => {
    voting = completedVoting()
    promoted = applied(beginLiveDayCycle(voting.gameplay, voting.authority))
    ended = applied(advanceLiveDayCycle(promoted.gameplay, promoted.authority))
    started = applied(advanceLiveDayCycle(ended.gameplay, ended.authority))
  })

  it('orders real manual evidence by receipt revision without inventing timestamps or costs', () => {
    const authority = structuredClone(voting.authority)
    authority.receipts = Object.fromEntries(Object.entries(authority.receipts).reverse())
    const journal = buildLiveDayActionEvidence(authority)
    expect(journal.map((entry) => entry.actionId)).toEqual(['compliment', 'protect'])
    expect(journal.map((entry) => entry.timestamp)).toEqual([1, 2])
    for (const entry of journal) {
      const event = authority.domain.events.find((item) => item.id === entry.realityEventId)!
      expect(entry).toMatchObject({
        id: event.id,
        week: event.day,
        phase: event.phase,
        actorId: event.actorId,
        targetIds: event.targetIds,
        visibility: event.visibility,
        source: 'manual',
      })
      for (const key of ['cost', 'delta', 'newEnergy', 'createdAt', 'memories'])
        expect(entry).not.toHaveProperty(key)
    }
  })

  it.each([
    {
      name: 'missing source event',
      corrupt: (state: AppliedVoting) => {
        const eventId = state.authority.receipts['evidence-protect'].receipt.eventId
        state.authority.domain.events = state.authority.domain.events.filter(
          (event) => event.id !== eventId
        )
      },
    },
    {
      name: 'foreign request identity',
      corrupt: (state: AppliedVoting) => {
        state.authority.receipts['evidence-protect'].receipt.requestId = 'different-request'
      },
    },
    {
      name: 'wrong season identity',
      corrupt: (state: AppliedVoting) => {
        state.authority.receipts['evidence-protect'].receipt.seasonId = 'different-season'
      },
    },
    {
      name: 'mismatched command target',
      corrupt: (state: AppliedVoting) => {
        state.authority.receipts['evidence-protect'].fingerprint = JSON.stringify([
          1,
          'protect',
          'rae',
          null,
        ])
      },
    },
    {
      name: 'nonnumeric revision',
      corrupt: (state: AppliedVoting) => {
        state.authority.receipts['evidence-protect'].fingerprint = JSON.stringify([
          '1',
          'protect',
          'lia',
          null,
        ])
      },
    },
    {
      name: 'invalid fingerprint shape',
      corrupt: (state: AppliedVoting) => {
        state.authority.receipts['evidence-protect'].fingerprint = JSON.stringify({
          action: 'protect',
        })
      },
    },
    {
      name: 'different actual outcome',
      corrupt: (state: AppliedVoting) => {
        const eventId = state.authority.receipts['evidence-protect'].receipt.eventId
        const event = state.authority.domain.events.find((item) => item.id === eventId)!
        event.outcome = event.outcome === 'SUCCESS' ? 'FAILURE' : 'SUCCESS'
      },
    },
    {
      name: 'later-day evidence',
      corrupt: (state: AppliedVoting) => {
        const eventId = state.authority.receipts['evidence-protect'].receipt.eventId
        state.authority.domain.events.find((event) => event.id === eventId)!.day = 2
      },
    },
  ])('refuses promotion with $name without reconstructing a fictional journal', ({ corrupt }) => {
    const source = structuredClone(voting)
    corrupt(source)
    const before = structuredClone(source)
    expect(beginLiveDayCycle(source.gameplay, source.authority)).toEqual({
      status: 'rejected',
      reason: 'unsupported_snapshot',
    })
    expect(source).toEqual(before)
  })

  it('commits two immutable boundaries, preserves historical truth and stops before LOH/social resources', () => {
    const source = structuredClone(voting)
    const endBefore = structuredClone(ended)
    expect(beginLiveDayCycle(source.gameplay, source.authority)).toEqual(promoted)
    expect(source).toEqual(voting)
    expect(advanceLiveDayCycle(ended.gameplay, ended.authority)).toEqual(started)
    expect(ended).toEqual(endBefore)
    expect(started.gameplay).toMatchObject({ week: 2, phase: 'week_start', lohId: null })
    expect(started.gameplay.pulseChronicles).toEqual(ended.gameplay.pulseChronicles)
    expect(started.gameplay.participation).toEqual(ended.gameplay.participation)
    expect(started.gameplay.votingCheckpoint).toEqual(voting.gameplay)
    expect(ended.gameplay.dayEndDomain).toEqual(ended.authority.domain)
    expect(started.gameplay.dayEndDomain).toEqual(ended.gameplay.dayEndDomain)
    expect(started.gameplay.day1ActionEvidence).toEqual(promoted.gameplay.day1ActionEvidence)
    for (const actor of Object.values(started.authority.actors)) {
      if (actor.active) expect(actor.resources).toEqual(ended.authority.actors[actor.id].resources)
    }
    for (const event of ended.authority.domain.events)
      expect(started.authority.domain.events).toContainEqual(event)
    expect(advanceLiveDayCycle(started.gameplay, started.authority)).toEqual({
      status: 'rejected',
      reason: 'closed_window',
    })
  })

  it.each([
    {
      name: 'extra root data',
      corrupt: (state: AppliedCycle) => {
        Object.assign(state.gameplay, { privateImport: true })
      },
    },
    {
      name: 'edited receipt-derived journal',
      corrupt: (state: AppliedCycle) => {
        state.gameplay.day1ActionEvidence[0].timestamp = 500
      },
    },
    {
      name: 'rewritten historical Pulse',
      corrupt: (state: AppliedCycle) => {
        state.gameplay.pulseChronicles[0].title = 'Invented summary'
      },
    },
    {
      name: 'Pulse recomposed after discarding all Day 1 evidence',
      corrupt: (state: AppliedCycle) => {
        const reality = structuredClone(state.authority.domain)
        reality.nextSequence = 0
        reality.events = []
        for (const alliance of Object.values(reality.alliances))
          if (alliance.history) alliance.history = []
        for (const request of Object.values(reality.allianceManagement.requests))
          if (request.history) request.history = []
        const episode = composeCompletedPulseChronicleFromRead({
          gameId: state.gameplay.gameId,
          season: 1,
          day: 1,
          humanId: state.authority.humanActorId,
          players: state.gameplay.players,
          reality,
          actionHistory: state.gameplay.day1ActionEvidence,
          weather: state.gameplay.weatherDays.day1.condition,
          theme: { format: 'classic' },
          episodes: [],
        })
        if (!episode) throw new Error('Expected recomposed corrupt archive')
        state.gameplay.pulseChronicles = [episode]
      },
    },
    {
      name: 'duplicate archived Pulse',
      corrupt: (state: AppliedCycle) => {
        state.gameplay.pulseChronicles.push(structuredClone(state.gameplay.pulseChronicles[0]))
      },
    },
    {
      name: 'unconsumed Day 1 broadcast',
      corrupt: (state: AppliedCycle) => {
        state.gameplay.broadcasts[0].resolved = false
      },
    },
    {
      name: 'old current-day clock',
      corrupt: (state: AppliedCycle) => {
        state.authority.context.day = 1
      },
    },
    {
      name: 'old LOH role',
      corrupt: (state: AppliedCycle) => {
        state.authority.context.powerHolderIds = [state.gameplay.prevHohId!]
      },
    },
    {
      name: 'missing ambient snapshot pair',
      corrupt: (state: AppliedCycle) => {
        const [first, second] = state.gameplay.players.filter(
          (player) => player.status === 'active'
        )
        delete state.gameplay.weekStartRelSnapshot[first.id][second.id]
      },
    },
    {
      name: 'invented ambient affinity',
      corrupt: (state: AppliedCycle) => {
        const [first, second] = state.gameplay.players.filter(
          (player) => player.status === 'active'
        )
        const value = state.gameplay.weekStartRelSnapshot[first.id][second.id]
        state.gameplay.weekStartRelSnapshot[first.id][second.id] = value === 100 ? 99 : value + 1
      },
    },
    {
      name: 'retained inactive AI bank',
      corrupt: (state: AppliedCycle) => {
        state.authority.actors[state.gameplay.prunedActorIds[0]].resources.energy = 1
      },
    },
    {
      name: 'resurrected private cognition',
      corrupt: (state: AppliedCycle) => {
        const id = state.gameplay.prunedActorIds[0]
        state.authority.domain.contestants[id] = structuredClone(
          ended.authority.domain.contestants[id]
        )
      },
    },
  ])('rejects a restored state with $name', ({ corrupt }) => {
    const state = structuredClone(started)
    corrupt(state)
    expect(() => assertLiveDayCycleState(state.gameplay, state.authority)).toThrow()
    expect(advanceLiveDayCycle(state.gameplay, state.authority)).toEqual({
      status: 'rejected',
      reason: 'unsupported_snapshot',
    })
  })

  it('publishes the visible chronicle and separates it from private checkpoints and evidence', () => {
    const view = getLiveDayCycleView(started.gameplay, started.authority)
    expect(view.pulseChronicles).toHaveLength(1)
    expect(view.pulseChronicles[0].paragraphs.length).toBeGreaterThan(0)
    const serialized = JSON.stringify(view)
    for (const key of [
      'votingCheckpoint',
      'dayEndDomain',
      'day1ActionEvidence',
      'capturedThroughRealitySequence',
      'sourceEventIds',
      'participation',
      'memoriesByOwner',
      'beliefsByOwner',
      'votes',
      'receipts',
    ])
      expect(serialized).not.toContain(`"${key}":`)
    view.pulseChronicles[0].paragraphs.push('Client edit')
    expect(started.gameplay.pulseChronicles[0].paragraphs).not.toContain('Client edit')
  })
})

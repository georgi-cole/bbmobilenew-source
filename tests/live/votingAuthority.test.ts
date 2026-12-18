import { beforeAll, describe, expect, it } from 'vitest'
import {
  advanceLiveVoting,
  applyLiveVote,
  assertLiveVotingState,
  beginLiveVoting,
  confirmLiveEviction,
  getLiveVotingView,
  type LiveVotingResult,
} from '../../server/live/votingAuthority'
import { continueLiveSeasonWithSimulation } from '../../src/live/authority'
import { createSafetyFixture, finishSafetyCeremony, playSafetyCompetition } from './safetyFixture'

function applied(result: LiveVotingResult) {
  if (result.status !== 'applied') throw new Error(result.reason)
  return result
}

let safety: ReturnType<typeof finishSafetyCeremony>
beforeAll(() => {
  safety = finishSafetyCeremony(playSafetyCompetition(createSafetyFixture()))
})

function start() {
  return applied(beginLiveVoting(safety.gameplay, safety.authority))
}

function vote() {
  const initial = start()
  return applied(advanceLiveVoting(initial.gameplay, initial.authority))
}

function reveal() {
  let state = vote()
  if (state.gameplay.awaitingHumanVote)
    state = applied(applyLiveVote(state.gameplay, state.authority, state.gameplay.nomineeIds[0]))
  return applied(advanceLiveVoting(state.gameplay, state.authority))
}

describe('restricted LIVE voting authority', () => {
  it('promotes only completed Safety without changing RNG, social truth or resource balances', () => {
    const before = JSON.stringify(safety)
    const next = start()
    expect(next.gameplay.safetyCheckpoint).toEqual(safety.gameplay)
    expect(next.gameplay.seed).toBe(safety.gameplay.seed)
    expect(next.authority.domain).toEqual(safety.authority.domain)
    expect(next.authority.actors).toEqual(safety.authority.actors)
    expect(next.authority.revision).toBe(safety.authority.revision + 1)
    expect(JSON.stringify(safety)).toBe(before)
    const earlier = createSafetyFixture()
    expect(beginLiveVoting(earlier.gameplay, earlier.authority)).toEqual({
      status: 'rejected',
      reason: 'closed_window',
    })
  })

  it('waits for the legal human ballot and never accepts a vote for a safe contestant', () => {
    const current = vote()
    const before = JSON.stringify(current)
    expect(current.gameplay.awaitingHumanVote).toBe(true)
    expect(Object.keys(current.gameplay.votes)).toHaveLength(4)
    expect(advanceLiveVoting(current.gameplay, current.authority)).toEqual({
      status: 'rejected',
      reason: 'pending_work',
    })
    expect(applyLiveVote(current.gameplay, current.authority, current.gameplay.lohId)).toEqual({
      status: 'rejected',
      reason: 'invalid_target',
    })
    expect(JSON.stringify(current)).toBe(before)
    const committed = applied(
      applyLiveVote(current.gameplay, current.authority, current.gameplay.nomineeIds[0])
    )
    expect(committed.gameplay.seed).toBe(current.gameplay.seed)
    expect(committed.authority.domain.events).toEqual(current.authority.domain.events)
    expect(committed.authority.domain.voteIntents.human.actualTargetId).toBe(
      current.gameplay.nomineeIds[0]
    )
    expect(
      applyLiveVote(committed.gameplay, committed.authority, current.gameplay.nomineeIds[1])
    ).toEqual({ status: 'rejected', reason: 'closed_window' })
  })

  it('reveals only aggregate counts, preserves private actual votes and waits for acknowledgement', () => {
    const current = reveal()
    const view = getLiveVotingView(current.gameplay, current.authority)
    expect(Object.values(view.counts!)).toHaveLength(2)
    expect(Object.values(view.counts!).reduce((total, count) => total + count, 0)).toBe(5)
    expect(view.complete).toBe(false)
    expect(view.pendingEviction?.evicteeId).toBe(current.gameplay.pendingEviction!.evicteeId)
    expect(current.gameplay.players.every((player) => player.status !== 'evicted')).toBe(true)
    expect(current.gameplay.exitRecord).toBeNull()
    expect(current.gameplay.voteResultRecord?.visibility).toBe('public_result')
    expect(current.gameplay.broadcasts).toEqual(safety.gameplay.broadcasts)
    expect(view.voteSummary?.type).toBe('vote')
    expect(
      current.authority.domain.events.filter((event) => event.type === 'CEREMONY_VOTES_REVEALED')
    ).toHaveLength(1)
    expect(
      current.authority.domain.events.some((event) => event.type === 'CEREMONY_VOTE_CAST')
    ).toBe(false)
    for (const [voterId, targetId] of Object.entries(current.gameplay.votes)) {
      expect(current.authority.domain.voteIntents[voterId].actualTargetId).toBe(targetId)
    }
    for (const forbidden of [
      'votes',
      'safetyCheckpoint',
      'exitRecord',
      'pendingExitContext',
      'rankedCandidates',
      'domain',
      'decisionReasons',
    ]) {
      expect(view).not.toHaveProperty(forbidden)
    }
    expect(advanceLiveVoting(current.gameplay, current.authority)).toEqual({
      status: 'rejected',
      reason: 'pending_work',
    })
  })

  it('commits exactly the computed first exit, clears roles and preserves the immutable private receipt', () => {
    const pending = reveal()
    const evicteeId = pending.gameplay.pendingEviction!.evicteeId
    expect(
      confirmLiveEviction(pending.gameplay, pending.authority, pending.gameplay.lohId)
    ).toEqual({ status: 'rejected', reason: 'invalid_target' })
    const survivorId = pending.gameplay.nomineeIds.find((id) => id !== evicteeId)!
    const beforeBank = pending.authority.actors[survivorId].resources
    const completed = applied(confirmLiveEviction(pending.gameplay, pending.authority, evicteeId))
    expect(completed.gameplay.players.find((player) => player.id === evicteeId)).toMatchObject({
      status: 'evicted',
      evictedAtWeek: 1,
      seasonPlacement: 8,
    })
    expect(completed.authority.actors[evicteeId].active).toBe(false)
    expect(completed.authority.context.activeActorIds).toHaveLength(7)
    expect(completed.gameplay.nomineeIds).toEqual([])
    expect(completed.gameplay.posWinnerId).toBeNull()
    expect(completed.gameplay.povProtectedIds).toEqual([])
    expect(completed.gameplay.exitRecord).toMatchObject({
      playerId: evicteeId,
      votesByVoterId: pending.gameplay.votes,
      voteCounts: pending.gameplay.voteResults,
      nomineeIds: pending.gameplay.nomineeIds,
      exitMethod: 'vote',
    })
    expect(completed.gameplay.voteResults).toEqual(pending.gameplay.voteResults)
    expect(completed.gameplay.seed).toBe(pending.gameplay.seed)
    expect(completed.gameplay.phase).toBe('eviction_results')
    expect(completed.gameplay.week).toBe(1)
    expect(completed.authority.actors[survivorId].resources.energy).toBe(
      Math.min(30, beforeBank.energy + 2)
    )
    expect(completed.authority.actors[survivorId].resources.influence).toBe(
      beforeBank.influence + 8
    )
    const ceremony = completed.authority.domain.events.find(
      (event) => event.type === 'CEREMONY_EVICTION'
    )!
    expect(ceremony.targetIds).toEqual([evicteeId])
    expect(ceremony.witnessIds).toHaveLength(7)
    expect(ceremony.witnessIds).not.toContain(evicteeId)
    expect(confirmLiveEviction(completed.gameplay, completed.authority, evicteeId)).toEqual({
      status: 'rejected',
      reason: 'closed_window',
    })
    expect(advanceLiveVoting(completed.gameplay, completed.authority)).toEqual({
      status: 'rejected',
      reason: 'closed_window',
    })
    const restored = JSON.parse(JSON.stringify(completed)) as typeof completed
    expect(() => assertLiveVotingState(restored.gameplay, restored.authority)).not.toThrow()
    expect(getLiveVotingView(restored.gameplay, restored.authority).complete).toBe(true)
  })

  it('preserves carried Energy above the earning cap and clamps survivor Influence', () => {
    const pending = reveal()
    const evicteeId = pending.gameplay.pendingEviction!.evicteeId
    const survivorId = pending.gameplay.nomineeIds.find((id) => id !== evicteeId)!
    pending.authority.actors[survivorId].resources = { energy: 45, influence: 9999, info: 3 }
    const completed = applied(confirmLiveEviction(pending.gameplay, pending.authority, evicteeId))
    expect(completed.authority.actors[survivorId].resources).toEqual({
      energy: 45,
      influence: 10000,
      info: 3,
    })
  })

  it.each([
    'bonus_vote',
    'leader_vote',
    'unknown_target',
    'missing_ai_vote',
    'changed_tally',
    'changed_evictee',
    'exposed_extra_field',
    'changed_checkpoint',
    'changed_seed',
  ])('rejects corrupt persisted state: %s', (corruption) => {
    const current = reveal()
    const human = current.authority.humanActorId
    switch (corruption) {
      case 'bonus_vote':
        current.gameplay.votes[`${human}__dv2`] = current.gameplay.nomineeIds[0]
        break
      case 'leader_vote':
        current.gameplay.votes[current.gameplay.lohId] = current.gameplay.nomineeIds[0]
        break
      case 'unknown_target':
        current.gameplay.votes[human] = 'unknown'
        break
      case 'missing_ai_vote':
        delete current.gameplay.votes[
          Object.keys(current.gameplay.votes).find((id) => id !== human)!
        ]
        break
      case 'changed_tally':
        current.gameplay.voteResults![current.gameplay.nomineeIds[0]] += 1
        break
      case 'changed_evictee':
        current.gameplay.pendingEviction!.evicteeId = current.gameplay.nomineeIds.find(
          (id) => id !== current.gameplay.pendingEviction!.evicteeId
        )!
        break
      case 'exposed_extra_field':
        Object.assign(current.gameplay, { secret: 'private' })
        break
      case 'changed_checkpoint':
        current.gameplay.safetyCheckpoint.players[0].name = 'Another owner'
        break
      case 'changed_seed':
        current.gameplay.seed ^= 1
        break
    }
    expect(() => assertLiveVotingState(current.gameplay, current.authority)).toThrow(
      'Unsupported or inconsistent LIVE'
    )
    expect(advanceLiveVoting(current.gameplay, current.authority)).toEqual({
      status: 'rejected',
      reason: 'unsupported_snapshot',
    })
  })

  it('keeps the existing local-controller boundary after promotion', () => {
    const current = start()
    current.authority = continueLiveSeasonWithSimulation(
      current.authority,
      'confirmed_total_budget'
    )
    current.authority.controllerMode = 'SIMULATED_LOCAL'
    expect(advanceLiveVoting(current.gameplay, current.authority)).toEqual({
      status: 'rejected',
      reason: 'local_controller',
    })
  })
})

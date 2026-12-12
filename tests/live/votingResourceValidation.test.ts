import { beforeAll, describe, expect, it } from 'vitest'
import {
  advanceLiveNominations,
  createLiveNominationFixture,
} from '../../server/live/nominationAuthority'
import { beginLiveSafety } from '../../server/live/safetyAuthority'
import {
  advanceLiveVoting,
  assertLiveVotingState,
  beginLiveVoting,
  confirmLiveEviction,
  type LiveVotingResult,
} from '../../server/live/votingAuthority'
import type { LiveAuthoritySnapshot } from '../../src/live/authority'
import { createSafetyFixture, finishSafetyCeremony, playSafetyCompetition } from './safetyFixture'

function applied<T>(
  result:
    | { status: 'applied'; gameplay: T; authority: LiveAuthoritySnapshot }
    | { status: 'rejected'; reason: string }
) {
  if (result.status !== 'applied') throw new Error(result.reason)
  return result
}

type AppliedVoting = Extract<LiveVotingResult, { status: 'applied' }>

function completedHumanExit(): AppliedVoting {
  const initial = createLiveNominationFixture({ seed: 17 })
  // Select the human before any game transition. Nominees, Safety results and
  // the eventual evictee are all produced by their real authoritative rules.
  const humanId = initial.gameplay.lohNominationPlan!.initialNomineeIds[0]
  initial.authority.humanActorId = humanId
  for (const player of initial.gameplay.players) {
    player.isUser = player.id === humanId
    initial.authority.actors[player.id].isHuman = player.isUser
  }
  let nomination = applied(advanceLiveNominations(initial.gameplay, initial.authority))
  nomination = applied(advanceLiveNominations(nomination.gameplay, nomination.authority))
  const safety = finishSafetyCeremony(
    playSafetyCompetition(applied(beginLiveSafety(nomination.gameplay, nomination.authority))),
    false
  )
  let voting = applied(beginLiveVoting(safety.gameplay, safety.authority))
  expect(voting.gameplay.nomineeIds).toContain(humanId)
  voting = applied(advanceLiveVoting(voting.gameplay, voting.authority))
  expect(voting.gameplay.awaitingHumanVote).toBe(false)
  expect(Object.keys(voting.gameplay.votes)).toHaveLength(5)
  voting = applied(advanceLiveVoting(voting.gameplay, voting.authority))
  expect(voting.gameplay.pendingEviction?.evicteeId).toBe(humanId)
  return applied(confirmLiveEviction(voting.gameplay, voting.authority, humanId))
}

describe('LIVE voting persisted resource validation', () => {
  let ready: AppliedVoting
  let completed: AppliedVoting

  beforeAll(() => {
    const safety = finishSafetyCeremony(
      playSafetyCompetition(createSafetyFixture({ seed: 17 })),
      false
    )
    ready = applied(beginLiveVoting(safety.gameplay, safety.authority))
    completed = completedHumanExit()
    expect(() => assertLiveVotingState(ready.gameplay, ready.authority)).not.toThrow()
    expect(() => assertLiveVotingState(completed.gameplay, completed.authority)).not.toThrow()
  })

  it.each([
    { name: 'missing field', resources: { energy: 5, influence: 3 } },
    { name: 'nonnumeric field', resources: { energy: '5', influence: 3, info: 2 } },
    { name: 'null container', resources: null },
    { name: 'array container', resources: [5, 3, 2] },
    { name: 'extra field', resources: { energy: 5, influence: 3, info: 2, bonus: 1 } },
  ])('rejects a $name before any voting mutation', ({ resources }) => {
    const corrupted = structuredClone(ready)
    Object.assign(corrupted.authority.actors[corrupted.authority.humanActorId], { resources })

    expect(() => assertLiveVotingState(corrupted.gameplay, corrupted.authority)).toThrow(
      'Unsupported or inconsistent LIVE voting state'
    )
    expect(advanceLiveVoting(corrupted.gameplay, corrupted.authority)).toEqual({
      status: 'rejected',
      reason: 'unsupported_snapshot',
    })
  })

  it.each(['energy', 'influence', 'info'] as const)(
    'rejects retained %s after the actual human eviction',
    (resource) => {
      const corrupted = structuredClone(completed)
      const humanId = corrupted.authority.humanActorId
      expect(corrupted.gameplay.evictedId).toBe(humanId)
      expect(corrupted.authority.actors[humanId].active).toBe(false)
      expect(corrupted.authority.actors[humanId].resources).toEqual({
        energy: 0,
        influence: 0,
        info: 0,
      })
      corrupted.authority.actors[humanId].resources[resource] = 1

      expect(() => assertLiveVotingState(corrupted.gameplay, corrupted.authority)).toThrow(
        'Unsupported or inconsistent LIVE voting state'
      )
      expect(confirmLiveEviction(corrupted.gameplay, corrupted.authority, humanId)).toEqual({
        status: 'rejected',
        reason: 'unsupported_snapshot',
      })
    }
  )
})

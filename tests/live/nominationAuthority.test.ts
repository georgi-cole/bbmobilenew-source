import { describe, expect, it } from 'vitest'
import {
  advanceLiveNominations,
  assertLiveNominationState,
  commitLiveNominees,
  createLiveNominationFixture,
  getLiveNominationView,
  type LiveNominationResult,
} from '../../server/live/nominationAuthority'
import { applyLiveSocialCommand, continueLiveSeasonWithSimulation } from '../../src/live/authority'

function applied(result: LiveNominationResult) {
  expect(result.status).toBe('applied')
  if (result.status !== 'applied') throw new Error(result.reason)
  return result
}

function humanDecision() {
  const initial = createLiveNominationFixture({ humanLoh: true })
  const first = applied(advanceLiveNominations(initial.gameplay, initial.authority))
  return applied(advanceLiveNominations(first.gameplay, first.authority))
}

describe('restricted canonical LIVE nominations', () => {
  it('prepares the ceremony without revealing or rerolling the existing AI plan', () => {
    const initial = createLiveNominationFixture()
    const original = structuredClone(initial)
    const next = applied(advanceLiveNominations(initial.gameplay, initial.authority))
    expect(initial).toEqual(original)
    expect(next.gameplay.phase).toBe('nominations')
    expect(next.gameplay.nomineeIds).toEqual([])
    expect(next.gameplay.lohNominationPlan).toEqual(initial.gameplay.lohNominationPlan)
    expect(next.gameplay.seed).not.toBe(initial.gameplay.seed)
    expect(next.authority.context.phase).toBe('nominations')
    expect(next.authority.simulation).toEqual(initial.authority.simulation)
    expect(next.gameplay.broadcasts).toEqual([
      expect.objectContaining({
        text: 'Lia is preparing the nomination ceremony. 🎯',
        templateId: 'nominations.preparing',
      }),
    ])
    const view = getLiveNominationView(next.gameplay, next.authority)
    expect(view.nomineeIds).toEqual([])
    expect(view.eligibleNomineeIds).toEqual([])
    expect(JSON.stringify(view)).not.toMatch(
      /targetScore|initialNomineeIds|pawnIds|seed|decisionReasons|relationships/
    )
  })

  it('locks the planned AI pair, official record, roles, stats and ceremony in one transition', () => {
    const initial = createLiveNominationFixture()
    const prepared = applied(advanceLiveNominations(initial.gameplay, initial.authority))
    const next = applied(advanceLiveNominations(prepared.gameplay, prepared.authority))
    const ids = initial.gameplay.lohNominationPlan!.initialNomineeIds
    expect(next.gameplay.nomineeIds).toEqual(ids)
    expect(next.gameplay.lohNominationPlan?.status).toBe('initial_block_set')
    expect(next.gameplay.currentWeekNominationRecord).toEqual({
      week: 1,
      lohId: 'lia',
      nomineeIds: ids,
    })
    expect(next.authority.context).toMatchObject({
      phase: 'nomination_results',
      atRiskActorIds: ids,
      powerHolderIds: ['lia'],
    })
    for (const player of next.gameplay.players) {
      expect(player.stats.timesNominated).toBe(ids.includes(player.id) ? 1 : 0)
      expect(next.authority.actors[player.id].roles.includes('nominated')).toBe(
        ids.includes(player.id)
      )
    }
    expect(
      next.authority.domain.events.filter((event) => event.type === 'CEREMONY_NOMINATIONS_LOCKED')
    ).toEqual([
      expect.objectContaining({
        actorId: 'lia',
        targetIds: ids,
        publicEligible: false,
        visibility: 'CEREMONY_PUBLIC',
      }),
    ])
    expect(next.authority.revision).toBe(2)
    expect(next.authority.simulation).toEqual(initial.authority.simulation)
    expect(advanceLiveNominations(next.gameplay, next.authority)).toEqual({
      status: 'rejected',
      reason: 'closed_window',
    })
  })

  it('waits for a human LOH, accepts two legal choices and does not consume another game RNG draw', () => {
    const decision = humanDecision()
    expect(decision.gameplay.nomineeIds).toEqual([])
    expect(decision.gameplay.awaitingNominations).toBe(true)
    expect(decision.authority.context.nominationLeaderId).toBeUndefined()
    expect(advanceLiveNominations(decision.gameplay, decision.authority)).toEqual({
      status: 'rejected',
      reason: 'pending_work',
    })
    expect(getLiveNominationView(decision.gameplay, decision.authority)).toMatchObject({
      awaitingYourNominations: true,
      requiredNomineeCount: 2,
      eligibleNomineeIds: ['lia', 'rae', 'finn', 'mimi', 'aria', 'ali', 'nova'],
    })
    const next = applied(commitLiveNominees(decision.gameplay, decision.authority, ['rae', 'finn']))
    expect(next.gameplay.seed).toBe(decision.gameplay.seed)
    expect(next.gameplay.nomineeIds).toEqual(['rae', 'finn'])
    expect(next.gameplay.awaitingNominations).toBe(false)
    expect(next.authority.context.nominationLeaderId).toBeUndefined()
    expect(
      next.gameplay.broadcasts.find((event) => event.templateId === 'nominations.choose')?.resolved
    ).toBe(true)
    expect(commitLiveNominees(next.gameplay, next.authority, ['lia', 'nova'])).toEqual({
      status: 'rejected',
      reason: 'closed_window',
    })
  })

  it.each([['lia'], ['lia', 'lia'], ['human', 'lia'], ['missing', 'lia'], ['lia', 'rae', 'finn']])(
    'refuses an illegal human block %j without mutating state',
    (...ids) => {
      const decision = humanDecision()
      const original = structuredClone(decision)
      expect(commitLiveNominees(decision.gameplay, decision.authority, ids)).toEqual({
        status: 'rejected',
        reason: 'invalid_target',
      })
      expect(decision).toEqual(original)
    }
  )

  it('resolves a real protection promise as kept or broken through the official ceremony', () => {
    const initial = createLiveNominationFixture({ humanLoh: true })
    const protection = applyLiveSocialCommand(
      initial.authority,
      { authenticatedAccountId: initial.authority.ownerAccountId, enabledForAccount: true },
      { requestId: 'promise', expectedRevision: 0, actionId: 'protect', targetId: 'lia' }
    )
    expect(protection.status).toBe('applied')
    const promise = Object.values(protection.state.domain.promises)[0]
    expect(promise?.status).toBe('ACTIVE')
    const prepared = applied(advanceLiveNominations(initial.gameplay, protection.state))
    const decision = applied(advanceLiveNominations(prepared.gameplay, prepared.authority))
    const kept = applied(commitLiveNominees(decision.gameplay, decision.authority, ['rae', 'finn']))
    const broken = applied(
      commitLiveNominees(decision.gameplay, decision.authority, ['lia', 'finn'])
    )
    expect(kept.authority.domain.promises[promise.id].status).toBe('KEPT')
    expect(broken.authority.domain.promises[promise.id].status).toBe('BROKEN')
    expect(broken.authority.domain.relationships.lia.human.trust).toBeLessThan(
      kept.authority.domain.relationships.lia.human.trust
    )
    expect(broken.authority.domain.events.some((event) => event.type === 'ALLIANCE_BETRAYAL')).toBe(
      true
    )
    expect(decision.authority.domain.promises[promise.id].status).toBe('ACTIVE')
  })

  it.each([0, 1, 17, 42, 0xffffffff])(
    'preserves the Classic LOH pact-protection acknowledgement for seed %i',
    (seed) => {
      const initial = createLiveNominationFixture({ humanLoh: true, seed })
      expect(initial.authority.context.nominationLeaderId).toBe('human')
      const protection = applyLiveSocialCommand(
        initial.authority,
        { authenticatedAccountId: initial.authority.ownerAccountId, enabledForAccount: true },
        { requestId: 'promise', expectedRevision: 0, actionId: 'protect', targetId: 'lia' }
      )
      expect(protection.status).toBe('applied')
      expect(Object.values(protection.state.domain.promises)).toContainEqual(
        expect.objectContaining({ promisorId: 'human', beneficiaryIds: ['lia'], status: 'ACTIVE' })
      )
      const prepared = applied(advanceLiveNominations(initial.gameplay, protection.state))
      expect(prepared.authority.context.nominationLeaderId).toBeUndefined()
    }
  )

  it('never spreads unrecognized private broadcast properties into the public view', () => {
    const decision = humanDecision()
    Object.assign(decision.gameplay.broadcasts[0], { privatePlan: 'PRIVATE_SENTINEL' })
    expect(
      JSON.stringify(getLiveNominationView(decision.gameplay, decision.authority))
    ).not.toContain('PRIVATE_SENTINEL')
    expect(() => assertLiveNominationState(decision.gameplay, decision.authority)).toThrow(
      'Unsupported'
    )
  })

  it('refuses incomplete statistics and non-finite competition reads', () => {
    const invalidStats = createLiveNominationFixture()
    Object.assign(invalidStats.gameplay.players[0], { stats: {} })
    expect(advanceLiveNominations(invalidStats.gameplay, invalidStats.authority)).toEqual({
      status: 'rejected',
      reason: 'unsupported_snapshot',
    })
    const invalidCompetition = createLiveNominationFixture()
    invalidCompetition.gameplay.players[1].competitionProfile!.overall = Number.NaN
    expect(
      advanceLiveNominations(invalidCompetition.gameplay, invalidCompetition.authority)
    ).toEqual({ status: 'rejected', reason: 'unsupported_snapshot' })
  })

  it('keeps canonical choices and memories when paid work has switched to simulation', () => {
    const initial = createLiveNominationFixture()
    const fallback = continueLiveSeasonWithSimulation(initial.authority, 'confirmed_total_budget')
    expect(fallback.controllerMode).toBe('SIMULATED_ONLINE')
    const prepared = applied(advanceLiveNominations(initial.gameplay, fallback))
    const next = applied(advanceLiveNominations(prepared.gameplay, prepared.authority))
    expect(next.authority.controllerMode).toBe('SIMULATED_ONLINE')
    expect(next.gameplay.nomineeIds).toEqual(initial.gameplay.lohNominationPlan?.initialNomineeIds)
    expect(next.authority.domain.alliances['human-lia-pact']).toBeDefined()
  })

  it('retains the opening plan despite later affinity changes, and records current decision reads', () => {
    const initial = createLiveNominationFixture()
    const target = initial.gameplay.lohNominationPlan!.initialNomineeIds[0]
    const openingPlan = structuredClone(initial.gameplay.lohNominationPlan)
    initial.authority.domain.relationships.lia[target].warmth = 95
    initial.authority.domain.relationships.lia[target].trust = 95
    const prepared = applied(advanceLiveNominations(initial.gameplay, initial.authority))
    const next = applied(advanceLiveNominations(prepared.gameplay, prepared.authority))
    expect(prepared.gameplay.lohNominationPlan).toEqual(openingPlan)
    expect(next.gameplay.nomineeIds).toEqual(openingPlan?.initialNomineeIds)
    expect(next.gameplay.decisionReasons[target].factors.affinityPenalty).toBeLessThan(0)
  })

  it.each(['incomingQueue', 'scheduledIncoming', 'legacyCommitments', 'dramaArcs'] as const)(
    'rejects imported %s outside the paused profile',
    (field) => {
      const initial = createLiveNominationFixture()
      initial.gameplay.schedulers[field].push({ id: 'unconsumed' })
      expect(advanceLiveNominations(initial.gameplay, initial.authority)).toEqual({
        status: 'rejected',
        reason: 'unsupported_snapshot',
      })
    }
  )

  it.each([
    'publicModeEnabled',
    'weekendsEnabledForSeason',
    'pendingForcedShock',
    'storeNominationProtections',
  ])('does not silently ignore unsupported rule %s', (field) => {
    const initial = createLiveNominationFixture()
    Object.assign(initial.gameplay, { [field]: true })
    expect(advanceLiveNominations(initial.gameplay, initial.authority)).toEqual({
      status: 'rejected',
      reason: 'unsupported_snapshot',
    })
  })

  it('blocks required narration and local ownership while preserving the original state', () => {
    const initial = createLiveNominationFixture()
    initial.gameplay.pendingNarration = true
    expect(advanceLiveNominations(initial.gameplay, initial.authority)).toEqual({
      status: 'rejected',
      reason: 'pending_work',
    })
    initial.gameplay.pendingNarration = false
    initial.authority.controllerMode = 'SIMULATED_LOCAL'
    expect(advanceLiveNominations(initial.gameplay, initial.authority)).toEqual({
      status: 'rejected',
      reason: 'local_controller',
    })
  })

  it('refuses a corrupted plan or authority role mirror instead of selecting replacement targets', () => {
    const corruptedPlan = createLiveNominationFixture()
    corruptedPlan.gameplay.lohNominationPlan!.initialNomineeIds = ['lia', 'rae']
    expect(() =>
      assertLiveNominationState(corruptedPlan.gameplay, corruptedPlan.authority)
    ).toThrow('Unsupported')
    const corruptedRoles = createLiveNominationFixture()
    corruptedRoles.authority.context.atRiskActorIds = ['human']
    expect(advanceLiveNominations(corruptedRoles.gameplay, corruptedRoles.authority)).toEqual({
      status: 'rejected',
      reason: 'unsupported_snapshot',
    })
  })
})

import { describe, expect, it } from 'vitest'
import { runRealityOpportunity } from '../social/reality/orchestrator'
import { REALITY_ACTION_BY_ID } from '../social/reality/actionContract'
import { setRuntimeSocialActionOverrides } from '../social/socialActionManager'
import { resolveRealityPromise } from '../social/reality/commitments'
import {
  applyLiveSocialCommand,
  continueLiveSeasonWithSimulation,
  type LiveSocialCommand,
} from './authority'
import { createLiveAuthorityFixture } from './fixtures'

const access = { authenticatedAccountId: 'fixture-owner', enabledForAccount: true }
const command: LiveSocialCommand = {
  requestId: 'request-1',
  expectedRevision: 0,
  actionId: 'protect',
  targetId: 'lia',
}

describe('LIVE server authority experiment', () => {
  it('uses the real shared engine and debits resources in the same returned transition', () => {
    const state = createLiveAuthorityFixture()
    const before = structuredClone(state)
    const action = REALITY_ACTION_BY_ID.get('protect')!
    const direct = runRealityOpportunity({
      domain: state.domain,
      simulation: state.simulation,
      opportunity: {
        actorId: state.humanActorId,
        direction: 'HUMAN_TO_AI',
        context: state.context,
        actors: state.actors,
        candidates: [{ action, targetIds: ['lia'] }],
      },
    })
    const result = applyLiveSocialCommand(state, access, command)
    expect(result.status).toBe('applied')
    expect(result.state.domain).toEqual(direct.domain)
    expect(result.state.simulation).toEqual(direct.simulation)
    expect(result.state.actors.human.resources.energy).toBe(
      state.actors.human.resources.energy - action.costs.REALITY.energy
    )
    expect(result.state.actors.human.resources.influence).toBe(103)
    if (result.status !== 'rejected') expect(result.receipt.resourceEffects.influence).toBe(3)
    expect(Object.values(result.state.domain.promises)).toContainEqual(
      expect.objectContaining({ promisorId: 'human', beneficiaryIds: ['lia'], status: 'ACTIVE' })
    )
    expect(state).toEqual(before)
  })

  it('replays a persisted receipt without another resource debit, event or RNG draw', () => {
    const first = applyLiveSocialCommand(createLiveAuthorityFixture(), access, command)
    const restored = JSON.parse(JSON.stringify(first.state)) as typeof first.state
    const replay = applyLiveSocialCommand(restored, access, command)
    expect(replay.status).toBe('replayed')
    expect(replay.state).toBe(restored)
    if (replay.status !== 'rejected' && first.status !== 'rejected')
      expect(replay.receipt).toEqual(first.receipt)
    expect(
      applyLiveSocialCommand(restored, access, { ...command, targetId: 'finn' })
    ).toMatchObject({ status: 'rejected', reason: 'idempotency_conflict' })
    expect(
      applyLiveSocialCommand(restored, access, { ...command, requestId: 'parallel-2' })
    ).toMatchObject({ status: 'rejected', reason: 'stale_revision' })
  })

  it.each([
    [{ authenticatedAccountId: null, enabledForAccount: true }, 'unauthenticated'],
    [{ authenticatedAccountId: 'different-account', enabledForAccount: true }, 'not_owner'],
    [{ ...access, enabledForAccount: false }, 'feature_disabled'],
  ] as const)(
    'rejects unauthorized access before even replaying an accepted command',
    (candidate, reason) => {
      const first = applyLiveSocialCommand(createLiveAuthorityFixture(), access, command)
      expect(applyLiveSocialCommand(first.state, candidate, command)).toMatchObject({
        status: 'rejected',
        reason,
      })
    }
  )

  it.each([
    { ...command, actorId: 'rae' },
    { ...command, world: {} },
    { ...command, memorySummary: 'private' },
    { ...command, expectedRevision: NaN },
    { ...command, requestId: '__proto__' },
    { ...command, actionId: 'award_winner' },
  ])('rejects client-supplied authority and malformed commands', (input) => {
    expect(applyLiveSocialCommand(createLiveAuthorityFixture(), access, input)).toMatchObject({
      status: 'rejected',
      reason: 'invalid_command',
    })
  })

  it('rejects closed phases and insufficient resources without drawing the RNG', () => {
    const closed = createLiveAuthorityFixture()
    closed.context.phase = 'loh_comp'
    expect(applyLiveSocialCommand(closed, access, command)).toMatchObject({
      status: 'rejected',
      reason: 'closed_window',
      state: closed,
    })
    const poor = createLiveAuthorityFixture()
    poor.actors.human.resources.energy = 0
    expect(applyLiveSocialCommand(poor, access, command)).toMatchObject({
      status: 'rejected',
      reason: 'illegal_action',
      state: poor,
    })
  })

  it('validates Safety subjects and roles from canonical state', () => {
    const state = createLiveAuthorityFixture()
    state.context.phase = 'pos_results'
    const safety = { ...command, actionId: 'ask_use_safety', targetId: 'rae', subjectId: 'lia' }
    expect(applyLiveSocialCommand(state, access, safety).status).toBe('applied')
    expect(applyLiveSocialCommand(state, access, { ...safety, subjectId: 'finn' })).toMatchObject({
      status: 'rejected',
      reason: 'invalid_subject',
    })
    expect(applyLiveSocialCommand(state, access, { ...safety, targetId: 'finn' })).toMatchObject({
      status: 'rejected',
      reason: 'illegal_action',
    })
  })

  it('applies failed Safety resource effects after its cost, without allowing a negative balance', () => {
    let failures = 0
    for (let seed = 1; seed <= 30; seed += 1) {
      const state = createLiveAuthorityFixture(seed)
      state.context.phase = 'pos_results'
      state.actors.human.resources.influence = 150
      const safety = { ...command, actionId: 'ask_use_safety', targetId: 'rae', subjectId: 'lia' }
      const result = applyLiveSocialCommand(state, access, safety)
      if (result.status !== 'applied' || result.receipt.outcome === 'SUCCESS') continue
      failures += 1
      expect(result.receipt.resourceEffects.influence).toBe(-3)
      expect(result.receipt.remainingResources.influence).toBe(
        150 - result.receipt.costs.influence - 3
      )
      state.actors.human.resources.influence = result.receipt.costs.influence
      const clamped = applyLiveSocialCommand(state, access, safety)
      expect(clamped.status).toBe('applied')
      if (clamped.status !== 'rejected')
        expect(clamped.receipt.remainingResources.influence).toBe(0)
      break
    }
    expect(failures).toBe(1)
  })

  it('does not silently approximate repeated moves before the repetition adapter exists', () => {
    const first = applyLiveSocialCommand(createLiveAuthorityFixture(), access, command)
    expect(
      applyLiveSocialCommand(first.state, access, {
        ...command,
        requestId: 'different-request-same-move',
        expectedRevision: first.state.revision,
      })
    ).toMatchObject({ status: 'rejected', reason: 'repeat_not_supported' })
  })

  it('uses pinned bundled costs even if browser/admin overrides are changed', () => {
    try {
      setRuntimeSocialActionOverrides({ protect: { baseCost: 999 } })
      const state = createLiveAuthorityFixture()
      const result = applyLiveSocialCommand(state, access, command)
      expect(result.status).toBe('applied')
      if (result.status !== 'rejected')
        expect(result.receipt.costs).toEqual(REALITY_ACTION_BY_ID.get('protect')!.costs.REALITY)
    } finally {
      setRuntimeSocialActionOverrides({})
    }
  })

  it('keeps canonical promises and memories when continuing without AI', () => {
    const first = applyLiveSocialCommand(createLiveAuthorityFixture(), access, command)
    const simulated = continueLiveSeasonWithSimulation(first.state, 'season_quota')
    expect(simulated.domain).toBe(first.state.domain)
    expect(simulated.simulation).toBe(first.state.simulation)
    const next = applyLiveSocialCommand(simulated, access, {
      ...command,
      requestId: 'simulated-2',
      expectedRevision: simulated.revision,
      actionId: 'compliment',
      targetId: 'finn',
    })
    expect(next.status).toBe('applied')
    expect(next.state.controllerMode).toBe('SIMULATED_ONLINE')
    expect(Object.keys(next.state.domain.promises)).toEqual(
      Object.keys(first.state.domain.promises)
    )
    expect(continueLiveSeasonWithSimulation(simulated, 'season_quota')).toBe(simulated)
    expect(
      applyLiveSocialCommand({ ...simulated, controllerMode: 'SIMULATED_LOCAL' }, access, command)
    ).toMatchObject({ status: 'rejected', reason: 'local_controller' })
  })

  it('preserves different engine consequences for a promise kept versus broken', () => {
    const accepted = applyLiveSocialCommand(createLiveAuthorityFixture(), access, command)
    const promise = Object.values(accepted.state.domain.promises)[0]
    expect(promise).toBeDefined()
    const kept = structuredClone(accepted.state.domain)
    const broken = structuredClone(accepted.state.domain)
    resolveRealityPromise(kept, promise.id, 'KEPT', { day: 3, phase: 'live_vote' }, 'kept-fixture')
    resolveRealityPromise(
      broken,
      promise.id,
      'BROKEN',
      { day: 3, phase: 'live_vote' },
      'broken-fixture'
    )
    expect(kept.promises[promise.id].status).toBe('KEPT')
    expect(broken.promises[promise.id].status).toBe('BROKEN')
    expect(kept.alliances['human-lia-pact'].memberCommitment.human).toBeGreaterThan(
      broken.alliances['human-lia-pact'].memberCommitment.human
    )
  })

  it('does not put the private domain into a player receipt', () => {
    const state = createLiveAuthorityFixture()
    state.domain.facts.privateMarker = {
      id: 'privateMarker',
      propositionType: 'PRIVATE_FIXTURE',
      subjectIds: ['finn'],
      value: 'SECRET_CANARY',
      day: 3,
      phase: 'social_1',
      visibility: 'PRIVATE',
      participantIds: ['finn'],
      witnessIds: [],
      viewerVisible: false,
      publicVisible: false,
      juryVisible: false,
      sourceEventId: 'private-fixture-event',
    }
    const result = applyLiveSocialCommand(state, access, command)
    expect(result.status).toBe('applied')
    if (result.status !== 'rejected')
      expect(JSON.stringify(result.receipt)).not.toContain('SECRET_CANARY')
  })
})

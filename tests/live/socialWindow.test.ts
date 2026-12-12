import { describe, expect, it } from 'vitest'
import { closeLiveSocialWindow, createLiveSocialWindow } from '../../server/live/socialWindow'
import type {
  RealityAllianceRequestStatus,
  RealityFacadeAgreement,
  RealityInteractionStatus,
} from '../../src/social/reality/types'
import { applyLiveSocialCommand, type LiveAuthoritySnapshot } from '../../src/live/authority'
import { createLiveAuthorityFixture } from '../../src/live/fixtures'

const access = { authenticatedAccountId: 'fixture-owner', enabledForAccount: true }
const closeCommand = { requestId: 'close-1', expectedRevision: 0 }

function addInteraction(state: LiveAuthoritySnapshot, status: RealityInteractionStatus): void {
  state.domain.interactions.pending = {
    id: 'pending',
    actionId: 'protect',
    actorId: 'lia',
    targetIds: ['human'],
    direction: 'AI_TO_HUMAN',
    contextSnapshot: state.context,
    intentTags: [],
    visibility: 'PAIR_ONLY',
    witnessIds: [],
    status,
    responseOptions: [],
    outcomeEventIds: [],
    createdSequence: 1,
  }
}

function addAllianceRequest(
  state: LiveAuthoritySnapshot,
  status: RealityAllianceRequestStatus
): void {
  state.domain.allianceManagement.requests.pending = {
    id: 'pending',
    kind: 'ADMIT',
    status,
    proposerId: 'lia',
    memberIds: ['lia', 'human'],
    electorateIds: ['lia', 'human'],
    officerIds: ['lia'],
    votes: {},
    consents: {},
    purpose: 'Invite Finn',
    createdAt: { day: 3, phase: 'social_1' },
    deadline: { day: 3, phase: 'social_1' },
  }
}

function addFacade(state: LiveAuthoritySnapshot, status: RealityFacadeAgreement['status']): void {
  state.domain.facadeAgreements.pending = {
    id: 'pending',
    day: 3,
    lohId: 'rae',
    facadeId: 'lia',
    stage: 'INITIAL_NOMINATION',
    status,
    voluntary: true,
  }
}

describe('restricted LIVE social window closure', () => {
  it('pins no weekends and records only server-supplied phase participants', () => {
    const state = createLiveAuthorityFixture()
    const participants = ['lia']
    const window = createLiveSocialWindow(state, participants)
    participants.push('finn')
    expect(window).toMatchObject({
      id: `${state.seasonId}:3:social_1`,
      day: 3,
      phase: 'social_1',
      weekendsEnabled: false,
      status: 'OPEN',
      phaseNpcParticipantIds: ['lia'],
    })
    const closed = closeLiveSocialWindow(state, window, access, closeCommand)
    expect(closed.status).toBe('applied')
    expect(Object.keys(closed.window.closure!.nominationWeights)).toEqual(['lia'])
    expect(closed.window.closure!.nominationWeights.lia).toHaveProperty('human')
    expect(closed.window.closure!.nominationWeights.lia).not.toHaveProperty('lia')
  })

  it('closes after a real promise, preserving canonical state and RNG without advancing the phase', () => {
    const initial = createLiveAuthorityFixture()
    const window = createLiveSocialWindow(initial, ['lia', 'rae', 'finn'])
    const action = applyLiveSocialCommand(initial, access, {
      requestId: 'protect-1',
      expectedRevision: 0,
      actionId: 'protect',
      targetId: 'lia',
    })
    expect(action.status).toBe('applied')
    const state = action.state
    const before = structuredClone(state)
    const result = closeLiveSocialWindow(state, window, access, {
      ...closeCommand,
      expectedRevision: 1,
    })
    expect(result.status).toBe('applied')
    expect(result.authority.revision).toBe(2)
    expect(result.authority.context.phase).toBe('social_1')
    expect(result.authority.context).toBe(state.context)
    expect(result.authority.domain).toBe(state.domain)
    expect(result.authority.actors).toBe(state.actors)
    expect(result.authority.simulation).toBe(state.simulation)
    expect(result.authority.receipts).toBe(state.receipts)
    expect(Object.values(result.authority.domain.promises)).toContainEqual(
      expect.objectContaining({ promisorId: 'human', beneficiaryIds: ['lia'], status: 'ACTIVE' })
    )
    expect(state).toEqual(before)
    expect(window.status).toBe('OPEN')
    expect(result.window.status).toBe('CLOSED')
    expect(result.window.closure!.nominationWeights.lia.human).toBeLessThan(0)
    if (result.status !== 'rejected') {
      expect(result.receipt).toEqual({
        type: 'SOCIAL_WINDOW_CLOSED',
        requestId: 'close-1',
        seasonId: state.seasonId,
        windowId: window.id,
        revision: 2,
        handoff: { nextPhase: 'nominations', requiresGameAdapter: true },
      })
      expect(JSON.stringify(result.receipt)).not.toContain('nominationWeights')
      expect(JSON.stringify(result.receipt)).not.toContain('human-lia-pact')
    }
  })

  it('replays a JSON-restored close without changing revisions or private outputs', () => {
    const state = createLiveAuthorityFixture()
    const first = closeLiveSocialWindow(
      state,
      createLiveSocialWindow(state, ['lia']),
      access,
      closeCommand
    )
    const restored = JSON.parse(JSON.stringify(first)) as typeof first
    const replay = closeLiveSocialWindow(restored.authority, restored.window, access, closeCommand)
    expect(replay.status).toBe('replayed')
    expect(replay.authority).toBe(restored.authority)
    expect(replay.window).toBe(restored.window)
    if (replay.status !== 'rejected' && first.status !== 'rejected')
      expect(replay.receipt).toEqual(first.receipt)
    expect(
      closeLiveSocialWindow(restored.authority, restored.window, access, {
        ...closeCommand,
        expectedRevision: 1,
      })
    ).toMatchObject({ status: 'rejected', reason: 'idempotency_conflict' })
    expect(
      closeLiveSocialWindow(restored.authority, restored.window, access, {
        requestId: 'close-2',
        expectedRevision: 1,
      })
    ).toMatchObject({ status: 'rejected', reason: 'closed_window' })
  })

  it.each([
    [{ authenticatedAccountId: null, enabledForAccount: true }, 'unauthenticated'],
    [{ authenticatedAccountId: 'another-owner', enabledForAccount: true }, 'not_owner'],
    [{ ...access, enabledForAccount: false }, 'feature_disabled'],
  ] as const)('checks access before replay for %j', (candidate, reason) => {
    const state = createLiveAuthorityFixture()
    const first = closeLiveSocialWindow(
      state,
      createLiveSocialWindow(state, ['lia']),
      access,
      closeCommand
    )
    expect(
      closeLiveSocialWindow(first.authority, first.window, candidate, closeCommand)
    ).toMatchObject({ status: 'rejected', reason })
  })

  it('rejects stale close and close/action request-ID collision', () => {
    const state = createLiveAuthorityFixture()
    const window = createLiveSocialWindow(state, ['lia'])
    const action = applyLiveSocialCommand(state, access, {
      requestId: closeCommand.requestId,
      expectedRevision: 0,
      actionId: 'protect',
      targetId: 'lia',
    })
    expect(closeLiveSocialWindow(action.state, window, access, closeCommand)).toMatchObject({
      status: 'rejected',
      reason: 'idempotency_conflict',
    })
    expect(
      closeLiveSocialWindow(action.state, window, access, {
        ...closeCommand,
        requestId: 'new-close',
      })
    ).toMatchObject({ status: 'rejected', reason: 'stale_revision' })
  })

  it.each([
    null,
    [],
    {},
    { ...closeCommand, actorId: 'human' },
    { ...closeCommand, expectedRevision: -1 },
    { ...closeCommand, expectedRevision: 0.1 },
    { ...closeCommand, requestId: '__proto__' },
  ])('rejects an invalid close command %j', (input) => {
    const state = createLiveAuthorityFixture()
    expect(
      closeLiveSocialWindow(state, createLiveSocialWindow(state, ['lia']), access, input)
    ).toMatchObject({ status: 'rejected', reason: 'invalid_command' })
  })

  it.each(['PENDING', 'AWAITING_HUMAN'] as const)('blocks %s interactions', (status) => {
    const state = createLiveAuthorityFixture()
    addInteraction(state, status)
    expect(
      closeLiveSocialWindow(state, createLiveSocialWindow(state, ['lia']), access, closeCommand)
    ).toMatchObject({ status: 'rejected', reason: 'pending_work' })
  })

  it.each(['VOTING', 'CONSENT'] as const)('blocks %s alliance management', (status) => {
    const state = createLiveAuthorityFixture()
    addAllianceRequest(state, status)
    expect(
      closeLiveSocialWindow(state, createLiveSocialWindow(state, ['lia']), access, closeCommand)
    ).toMatchObject({ status: 'rejected', reason: 'pending_work' })
  })

  it.each(['PROPOSED', 'ACCEPTED'] as const)('blocks %s facade agreements', (status) => {
    const state = createLiveAuthorityFixture()
    addFacade(state, status)
    expect(
      closeLiveSocialWindow(state, createLiveSocialWindow(state, ['lia']), access, closeCommand)
    ).toMatchObject({ status: 'rejected', reason: 'pending_work' })
  })

  it('blocks required UI but permits settled records and an existing active pact', () => {
    const state = createLiveAuthorityFixture()
    addInteraction(state, 'RESOLVED')
    addAllianceRequest(state, 'ACCEPTED')
    addFacade(state, 'DECLINED')
    const window = createLiveSocialWindow(state, ['lia'])
    state.context.blockingUiState = 'required-decision'
    expect(closeLiveSocialWindow(state, window, access, closeCommand)).toMatchObject({
      status: 'rejected',
      reason: 'pending_work',
    })
    delete state.context.blockingUiState
    expect(closeLiveSocialWindow(state, window, access, closeCommand).status).toBe('applied')
    expect(state.domain.alliances['human-lia-pact']).toBeDefined()
  })

  it.each([{ ids: ['human'] }, { ids: ['absent'] }, { ids: ['lia', 'lia'] }])(
    'rejects invalid participants $ids',
    ({ ids }) => {
      expect(() => createLiveSocialWindow(createLiveAuthorityFixture(), ids)).toThrow(
        'Invalid LIVE social window participants'
      )
    }
  )

  it('requires active NPC participants and a matching pinned window', () => {
    const state = createLiveAuthorityFixture()
    const window = createLiveSocialWindow(state, ['lia'])
    state.actors.lia.active = false
    expect(() => createLiveSocialWindow(state, ['lia'])).toThrow()
    expect(closeLiveSocialWindow(state, window, access, closeCommand)).toMatchObject({
      status: 'rejected',
      reason: 'invalid_window',
    })
    state.actors.lia.active = true
    expect(
      closeLiveSocialWindow(state, { ...window, id: 'foreign-window' }, access, closeCommand)
    ).toMatchObject({ status: 'rejected', reason: 'invalid_window' })
    expect(closeLiveSocialWindow(state, { ...window, day: 4 }, access, closeCommand)).toMatchObject(
      { status: 'rejected', reason: 'invalid_window' }
    )
    expect(
      closeLiveSocialWindow(
        state,
        Object.assign({}, window, { weekendsEnabled: true }),
        access,
        closeCommand
      )
    ).toMatchObject({ status: 'rejected', reason: 'invalid_window' })
  })

  it('rejects unsupported phases, rules and local authority even on replay', () => {
    const state = createLiveAuthorityFixture()
    const window = createLiveSocialWindow(state, ['lia'])
    expect(
      closeLiveSocialWindow(
        { ...state, context: { ...state.context, phase: 'nominations' } },
        window,
        access,
        closeCommand
      )
    ).toMatchObject({ status: 'rejected', reason: 'unsupported_snapshot' })
    expect(
      closeLiveSocialWindow(
        Object.assign({}, state, { rulesRevision: 'unsupported' }),
        window,
        access,
        closeCommand
      )
    ).toMatchObject({ status: 'rejected', reason: 'unsupported_snapshot' })
    const first = closeLiveSocialWindow(state, window, access, closeCommand)
    expect(
      closeLiveSocialWindow(
        { ...first.authority, controllerMode: 'SIMULATED_LOCAL' },
        first.window,
        access,
        closeCommand
      )
    ).toMatchObject({ status: 'rejected', reason: 'local_controller' })
  })
})

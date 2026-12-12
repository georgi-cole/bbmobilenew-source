import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createLiveHttpHandler } from '../../server/live/httpHandler'
import { createLiveNominationFixture } from '../../server/live/nominationAuthority'
import {
  createLiveNominationSeason,
  createLiveStoredSeason,
  LIVE_SAFETY_SEASON_SCHEMA,
  LIVE_VOTING_SEASON_SCHEMA,
  LiveSeasonService,
  type LiveSeasonView,
  type LiveStoredSeason,
} from '../../server/live/seasonService'
import { SqliteLiveStore } from '../../server/live/sqliteStore'
import { createLiveAuthorityFixture } from '../../src/live/fixtures'
import { summarizeLiveBudget } from '../../src/live/budget'

const cleanup: Array<() => void> = []

function setup(
  options: Parameters<typeof createLiveNominationFixture>[0] = {},
  humanNominee = false
) {
  const directory = mkdtempSync(join(tmpdir(), 'live-voting-service-'))
  const path = join(directory, 'seasons.sqlite')
  const store = new SqliteLiveStore<LiveStoredSeason>(path)
  const fixture = createLiveNominationFixture(options)
  if (humanNominee) {
    // Choose the human's contestant before provisioning; every result still comes from real commands.
    const humanId = fixture.gameplay.lohNominationPlan!.initialNomineeIds[0]
    fixture.authority.humanActorId = humanId
    for (const player of fixture.gameplay.players) {
      player.isUser = player.id === humanId
      fixture.authority.actors[player.id].isHuman = player.isUser
    }
  }
  const initial = createLiveNominationSeason(
    fixture.authority,
    fixture.gameplay,
    fixture.gameplay.players.filter((player) => !player.isUser).map((player) => player.id)
  )
  store.create(initial)
  cleanup.push(() => {
    store.close()
    rmSync(directory, { recursive: true, force: true })
  })
  return {
    store,
    path,
    initial,
    service: new LiveSeasonService(store),
    access: { authenticatedAccountId: initial.ownerAccountId, enabledForAccount: true },
    seasonId: initial.seasonId,
    sequence: 0,
  }
}

type TestSeason = ReturnType<typeof setup>

function saved(state: TestSeason) {
  return state.store.readForOwner(state.seasonId, state.initial.ownerAccountId)!
}

function view(state: TestSeason): LiveSeasonView {
  const result = state.service.read(state.seasonId, state.access)
  if (result.status !== 'ok') throw new Error(`Unexpected read rejection: ${result.reason}`)
  return result.view
}

function command(state: TestSeason, prefix: string) {
  return { requestId: `${prefix}-${state.sequence++}`, expectedRevision: view(state).revision }
}

/** Reach the new boundary through real persisted commands and public RPS choices. */
function reachSocialTwo(state: TestSeason) {
  const firstClose = command(state, 'social-one-close')
  const closed = state.service.closeWindow(state.seasonId, state.access, firstClose)
  expect(closed.status).toBe('applied')
  for (let step = 0; step < 2; step += 1) {
    expect(
      state.service.advance(state.seasonId, state.access, command(state, 'nominations')).status
    ).toBe('applied')
  }
  if (view(state).nominations?.awaitingYourNominations) {
    expect(
      state.service.nominate(state.seasonId, state.access, {
        ...command(state, 'nominee-choice'),
        nomineeIds: ['rae', 'finn'],
      }).status
    ).toBe('applied')
  }
  const safetyStart = command(state, 'safety-start')
  const started = state.service.beginSafety(state.seasonId, state.access, safetyStart)
  expect(started.status).toBe('applied')
  for (let step = 0; step < 100 && view(state).phase !== 'social_2'; step += 1) {
    const current = view(state)
    const safety = current.safety!
    if (current.socialWindow.status === 'OPEN') {
      expect(
        state.service.closeWindow(state.seasonId, state.access, command(state, 'safety-close'))
          .status
      ).toBe('applied')
    } else if (current.phase === 'pos_comp') {
      const competition = safety.competition!
      const input = {
        ...command(state, 'rps'),
        challengeId: competition.id,
        ...(competition.awaitingYourChoice
          ? { kind: 'choose' as const, hand: 'rock' as const }
          : { kind: 'advance' as const }),
      }
      expect(state.service.competition(state.seasonId, state.access, input).status).toBe('applied')
    } else if (safety.awaitingYourSafetyDecision) {
      expect(
        state.service.safetyDecision(state.seasonId, state.access, {
          ...command(state, 'safety-decline'),
          kind: 'use',
          use: false,
        }).status
      ).toBe('applied')
    } else if (safety.awaitingYourReplacement) {
      expect(
        state.service.safetyDecision(state.seasonId, state.access, {
          ...command(state, 'replacement'),
          kind: 'replace',
          targetId: safety.eligibleReplacementIds[0],
        }).status
      ).toBe('applied')
    } else {
      expect(
        state.service.advance(state.seasonId, state.access, command(state, 'safety-advance')).status
      ).toBe('applied')
    }
  }
  expect(view(state).phase).toBe('social_2')
  expect(view(state).socialWindow.status).toBe('OPEN')
  return { firstClose, closed, safetyStart, started }
}

function beginVoting(state: TestSeason) {
  const history = reachSocialTwo(state)
  const socialClose = command(state, 'social-two-close')
  const closed = state.service.closeWindow(state.seasonId, state.access, socialClose)
  expect(closed.status).toBe('applied')
  const input = command(state, 'voting-start')
  const begun = state.service.beginVoting(state.seasonId, state.access, input)
  expect(begun.status).toBe('applied')
  return { ...history, socialClose, socialClosed: closed, input, begun }
}

function votingSaved(state: TestSeason) {
  const snapshot = saved(state)
  if (snapshot.schema !== LIVE_VOTING_SEASON_SCHEMA) throw new Error('Expected voting season')
  return snapshot
}

function enterVote(state: TestSeason) {
  const input = command(state, 'enter-vote')
  expect(state.service.advance(state.seasonId, state.access, input).status).toBe('applied')
  expect(view(state).phase).toBe('live_vote')
  return input
}

function revealEviction(state: TestSeason) {
  if (view(state).voting!.awaitingYourVote) {
    expect(
      state.service.vote(state.seasonId, state.access, {
        ...command(state, 'human-vote'),
        targetId: view(state).voting!.eligibleVoteTargetIds[0],
      }).status
    ).toBe('applied')
  }
  const input = command(state, 'reveal-vote')
  expect(state.service.advance(state.seasonId, state.access, input).status).toBe('applied')
  expect(view(state).phase).toBe('eviction_results')
  expect(view(state).voting!.pendingEviction).not.toBeNull()
  return input
}

function confirmEviction(state: TestSeason) {
  const evicteeId = view(state).voting!.pendingEviction!.evicteeId
  const input = { ...command(state, 'confirm-eviction'), evicteeId }
  const result = state.service.confirmEviction(state.seasonId, state.access, input)
  expect(result.status).toBe('applied')
  return { input, result }
}

afterEach(() => {
  for (const close of cleanup.splice(0).reverse()) close()
})

describe('durable LIVE voting service', () => {
  it('preserves the v3 stopping point and closes social_2 without replaying its resource grant', () => {
    const state = setup()
    reachSocialTwo(state)
    const before = saved(state)
    expect(before.schema).toBe(LIVE_SAFETY_SEASON_SCHEMA)
    expect(
      state.service.advance(state.seasonId, state.access, command(state, 'v3-open-advance'))
    ).toEqual({ status: 'rejected', reason: 'closed_window' })
    expect(saved(state)).toEqual(before)
    const close = command(state, 'social-two-close')
    expect(state.service.closeWindow(state.seasonId, state.access, close).status).toBe('applied')
    const after = saved(state)
    expect(after.authority).toEqual({
      ...before.authority,
      revision: before.authority.revision + 1,
    })
    if (after.schema !== LIVE_SAFETY_SEASON_SCHEMA || before.schema !== LIVE_SAFETY_SEASON_SCHEMA) {
      throw new Error('Expected canonical Safety boundary')
    }
    expect(after.gameplay).toEqual(before.gameplay)
    expect(
      state.service.advance(state.seasonId, state.access, command(state, 'v3-closed-advance'))
    ).toEqual({ status: 'rejected', reason: 'closed_window' })
    expect(saved(state)).toEqual(after)
  })

  it('requires an explicit v3 promotion after social_2 closure and never imports old profiles', () => {
    const state = setup()
    const legacy = createLiveStoredSeason(createLiveAuthorityFixture(), ['lia'])
    state.store.create(legacy)
    expect(
      state.service.beginVoting(
        legacy.seasonId,
        {
          authenticatedAccountId: legacy.ownerAccountId,
          enabledForAccount: true,
        },
        { requestId: 'v1-upgrade', expectedRevision: 0 }
      )
    ).toMatchObject({ reason: 'unsupported_snapshot' })
    expect(
      state.service.beginVoting(state.seasonId, state.access, command(state, 'v2-upgrade'))
    ).toMatchObject({ reason: 'unsupported_snapshot' })
    expect(saved(state)).toEqual(state.initial)
    reachSocialTwo(state)
    const before = saved(state)
    expect(
      state.service.beginVoting(state.seasonId, state.access, command(state, 'open-upgrade'))
    ).toMatchObject({ reason: 'closed_window' })
    expect(view(state)).not.toHaveProperty('voting')
    expect(saved(state)).toEqual(before)
    expect(state.store.readForOwner(legacy.seasonId, legacy.ownerAccountId)).toEqual(legacy)
  })

  it('promotes once without advancing RNG, changing resources, reopening windows or resetting history', () => {
    const state = setup()
    reachSocialTwo(state)
    state.service.closeWindow(state.seasonId, state.access, command(state, 'social-two-close'))
    const before = saved(state)
    if (before.schema !== LIVE_SAFETY_SEASON_SCHEMA) throw new Error('Expected Safety state')
    const input = command(state, 'upgrade')
    const result = state.service.beginVoting(state.seasonId, state.access, input)
    expect(result).toMatchObject({
      status: 'applied',
      view: { phase: 'social_2', socialWindow: { status: 'CLOSED' } },
    })
    const after = votingSaved(state)
    expect(after.gameplay.seed).toBe(before.gameplay.seed)
    expect(after.authority).toEqual({
      ...before.authority,
      revision: before.authority.revision + 1,
    })
    expect(after.socialWindow).toEqual(before.socialWindow)
    expect(after.closedWindows).toEqual(before.closedWindows)
    expect(after.budget).toEqual(before.budget)
    expect(after.revision).toBe(before.revision + 1)
    for (const [id, record] of Object.entries(before.operations))
      expect(after.operations[id]).toEqual(record)
    expect(state.service.beginVoting(state.seasonId, state.access, input)).toEqual({
      ...result,
      status: 'replayed',
    })
    expect(
      state.service.beginVoting(state.seasonId, state.access, command(state, 'upgrade-again'))
    ).toMatchObject({ reason: 'closed_window' })
    expect(saved(state)).toEqual(after)
  })

  it('holds private ballots until official reveal and resumes a committed human vote after restart', () => {
    const state = setup()
    const history = beginVoting(state)
    enterVote(state)
    const before = view(state)
    expect(before.voting).toMatchObject({
      awaitingYourVote: true,
      counts: null,
      pendingEviction: null,
      yourVote: null,
    })
    expect(
      state.service.advance(state.seasonId, state.access, command(state, 'missing-human-vote'))
    ).toMatchObject({ reason: 'pending_work' })
    const input = {
      ...command(state, 'cast-vote'),
      targetId: before.voting!.eligibleVoteTargetIds[0],
    }
    const voted = state.service.vote(state.seasonId, state.access, input)
    expect(voted).toMatchObject({
      status: 'applied',
      view: { voting: { counts: null, yourVote: input.targetId } },
    })
    if (voted.status !== 'rejected')
      expect(Object.keys(voted.receipt).sort()).toEqual([
        'fromPhase',
        'phase',
        'requestId',
        'revision',
        'seasonId',
        'type',
      ])
    const committed = saved(state)
    state.store.close()
    const reopened = new SqliteLiveStore<LiveStoredSeason>(state.path)
    cleanup.push(() => reopened.close())
    state.store = reopened
    state.service = new LiveSeasonService(reopened)
    expect(state.service.vote(state.seasonId, state.access, input)).toEqual({
      ...voted,
      status: 'replayed',
    })
    expect(saved(state)).toEqual(committed)
    revealEviction(state)
    const revealed = saved(state)
    const counts = view(state).voting!.counts!
    expect(Object.values(counts).reduce((sum, count) => sum + count, 0)).toBe(5)
    expect(state.service.vote(state.seasonId, state.access, input)).toMatchObject({
      status: 'replayed',
      view: { phase: 'eviction_results' },
    })
    expect(
      state.service.closeWindow(state.seasonId, state.access, history.firstClose)
    ).toMatchObject({ status: 'replayed' })
    expect(saved(state)).toEqual(revealed)
    for (const output of [voted, state.service.read(state.seasonId, state.access)]) {
      expect(JSON.stringify(output)).not.toMatch(
        /"(?:votes|voteResults|ballots|safetyCheckpoint|seed|operations|domain|decisionReasons|closedWindows)"\s*:/
      )
    }
  })

  it('serializes competing votes and preserves the global request namespace and strict payloads', () => {
    const state = setup()
    const history = beginVoting(state)
    enterVote(state)
    const targetId = view(state).voting!.eligibleVoteTargetIds[0]
    const input = { ...command(state, 'vote'), targetId }
    const device = new SqliteLiveStore<LiveStoredSeason>(state.path)
    cleanup.push(() => device.close())
    const second = new LiveSeasonService(device)
    expect(second.read(state.seasonId, state.access)).toMatchObject({
      view: { revision: input.expectedRevision },
    })
    expect(
      state.service.vote(state.seasonId, state.access, { ...history.firstClose, targetId })
    ).toMatchObject({ reason: 'idempotency_conflict' })
    for (const extra of [{ voterId: 'lia' }, { winnerId: 'human' }, { seed: 2 }, { votes: {} }]) {
      expect(
        state.service.vote(state.seasonId, state.access, { ...input, ...extra })
      ).toMatchObject({ reason: 'invalid_command' })
    }
    expect(
      state.service.vote(state.seasonId, state.access, { ...input, targetId: 'lia' })
    ).toMatchObject({ status: 'rejected' })
    const voted = state.service.vote(state.seasonId, state.access, input)
    expect(voted.status).toBe('applied')
    const after = saved(state)
    expect(second.vote(state.seasonId, state.access, input)).toEqual({
      ...voted,
      status: 'replayed',
    })
    expect(
      second.vote(state.seasonId, state.access, { ...input, requestId: 'other-vote' })
    ).toMatchObject({ reason: 'stale_revision' })
    expect(saved(state)).toEqual(after)
  })

  it('requires confirmation of the computed evictee, evicts once and stops at committed results', () => {
    const state = setup()
    const history = beginVoting(state)
    enterVote(state)
    revealEviction(state)
    const pending = votingSaved(state)
    const expectedId = view(state).voting!.pendingEviction!.evicteeId
    expect(
      state.service.advance(state.seasonId, state.access, command(state, 'unconfirmed'))
    ).toMatchObject({ reason: 'pending_work' })
    expect(
      state.service.confirmEviction(state.seasonId, state.access, {
        ...command(state, 'wrong-confirmation'),
        evicteeId: 'human',
      })
    ).toMatchObject({ status: 'rejected' })
    expect(saved(state)).toEqual(pending)
    const confirmation = confirmEviction(state)
    const after = votingSaved(state)
    expect(view(state)).toMatchObject({
      day: 1,
      phase: 'eviction_results',
      activeActorIds: expect.not.arrayContaining([expectedId]),
      voting: { pendingEviction: null, evictedId: expectedId, complete: true },
    })
    expect(after.authority.context.activeActorIds).toHaveLength(7)
    expect(after.socialWindow).toEqual(pending.socialWindow)
    expect(after.closedWindows).toEqual(pending.closedWindows)
    expect(state.service.confirmEviction(state.seasonId, state.access, confirmation.input)).toEqual(
      { ...confirmation.result, status: 'replayed' }
    )
    for (const output of [
      state.service.closeWindow(state.seasonId, state.access, history.firstClose),
      state.service.closeWindow(state.seasonId, state.access, history.socialClose),
      state.service.beginSafety(state.seasonId, state.access, history.safetyStart),
      state.service.beginVoting(state.seasonId, state.access, history.input),
    ])
      expect(output).toMatchObject({ status: 'replayed', view: { phase: 'eviction_results' } })
    expect(
      state.service.advance(state.seasonId, state.access, command(state, 'after-complete'))
    ).toMatchObject({ reason: 'closed_window' })
    expect(saved(state)).toEqual(after)
  })

  it('allows the human LOH to follow the vote while refusing an ordinary ballot from that role', () => {
    const state = setup({ humanLoh: true })
    beginVoting(state)
    enterVote(state)
    expect(view(state).voting).toMatchObject({ awaitingYourVote: false, eligibleVoteTargetIds: [] })
    const before = saved(state)
    expect(
      state.service.vote(state.seasonId, state.access, {
        ...command(state, 'loh-vote'),
        targetId: view(state).voting!.nomineeIds[0],
      })
    ).toMatchObject({ status: 'rejected' })
    expect(saved(state)).toEqual(before)
    revealEviction(state)
    confirmEviction(state)
    expect(view(state).voting?.complete).toBe(true)
  })

  it('lets an eliminated human owner confirm, read and replay history after restart', () => {
    const state = setup({ seed: 17 }, true)
    const humanId = state.initial.authority.humanActorId
    const history = beginVoting(state)
    const enter = enterVote(state)
    expect(view(state).voting).toMatchObject({
      awaitingYourVote: false,
      nomineeIds: expect.arrayContaining([humanId]),
    })
    revealEviction(state)
    expect(view(state).voting!.pendingEviction!.evicteeId).toBe(humanId)
    const confirmation = confirmEviction(state)
    const after = votingSaved(state)
    expect(view(state)).toMatchObject({
      player: { id: humanId, resources: { energy: 0, influence: 0, info: 0 } },
      voting: { complete: true, playerEliminated: true, evictedId: humanId },
    })
    expect(after.authority.actors[humanId].active).toBe(false)
    state.store.close()
    const reopened = new SqliteLiveStore<LiveStoredSeason>(state.path)
    cleanup.push(() => reopened.close())
    state.store = reopened
    state.service = new LiveSeasonService(reopened)
    expect(state.service.read(state.seasonId, state.access)).toMatchObject({ status: 'ok' })
    for (const result of [
      state.service.closeWindow(state.seasonId, state.access, history.firstClose),
      state.service.closeWindow(state.seasonId, state.access, history.socialClose),
      state.service.beginSafety(state.seasonId, state.access, history.safetyStart),
      state.service.beginVoting(state.seasonId, state.access, history.input),
      state.service.advance(state.seasonId, state.access, enter),
      state.service.confirmEviction(state.seasonId, state.access, confirmation.input),
    ])
      expect(result).toMatchObject({
        status: 'replayed',
        view: { voting: { playerEliminated: true } },
      })
    expect(
      state.service.act(state.seasonId, state.access, {
        ...command(state, 'eliminated-social'),
        actionId: 'compliment',
        targetId: 'lia',
      })
    ).toMatchObject({ reason: 'closed_window' })
    expect(saved(state)).toEqual(after)
  })

  it('continues authoritative voting in simulation and refuses a local-controller replay', () => {
    const state = setup()
    const history = beginVoting(state)
    expect(
      state.service.continueWithSimulation(
        state.seasonId,
        state.initial.ownerAccountId,
        'confirmed_chat_budget'
      )
    ).toMatchObject({ status: 'ok', view: { controllerMode: 'SIMULATED_ONLINE' } })
    enterVote(state)
    revealEviction(state)
    confirmEviction(state)
    expect(view(state)).toMatchObject({
      controllerMode: 'SIMULATED_ONLINE',
      voting: { complete: true },
    })
    state.store.transact(state.seasonId, state.initial.ownerAccountId, (current) => ({
      next: {
        ...current,
        revision: current.revision + 1,
        authority: {
          ...current.authority,
          revision: current.authority.revision + 1,
          controllerMode: 'SIMULATED_LOCAL',
        },
      },
      value: null,
    }))
    const before = saved(state)
    expect(state.service.beginVoting(state.seasonId, state.access, history.input)).toEqual({
      status: 'rejected',
      reason: 'local_controller',
    })
    expect(saved(state)).toEqual(before)
  })

  it('checks authenticated ownership and feature access before historical voting receipts', () => {
    const state = setup()
    const history = beginVoting(state)
    const before = saved(state)
    for (const [access, reason] of [
      [{ authenticatedAccountId: 'foreign-owner', enabledForAccount: true }, 'not_found'],
      [{ authenticatedAccountId: null, enabledForAccount: true }, 'unauthenticated'],
      [{ ...state.access, enabledForAccount: false }, 'feature_disabled'],
    ] as const) {
      for (const result of [
        state.service.beginVoting(state.seasonId, access, history.input),
        state.service.vote(state.seasonId, access, { ...history.input, targetId: 'rae' }),
        state.service.confirmEviction(state.seasonId, access, {
          ...history.input,
          evicteeId: 'rae',
        }),
      ])
        expect(result).toEqual({ status: 'rejected', reason })
    }
    expect(saved(state)).toEqual(before)
  })

  it('reconciles old provider spend after eviction without admitting new work or moving gameplay', () => {
    const state = setup()
    const request = { requestId: 'provider-before', purpose: 'chat' as const, maxCostMicroEur: 100 }
    expect(
      state.service.reserveProviderWork(state.seasonId, state.initial.ownerAccountId, request)
    ).toMatchObject({ status: 'reserved', canDispatch: true })
    beginVoting(state)
    enterVote(state)
    revealEviction(state)
    confirmEviction(state)
    const before = votingSaved(state)
    expect(
      state.service.reserveProviderWork(state.seasonId, state.initial.ownerAccountId, request)
    ).toMatchObject({ status: 'replayed', canDispatch: false })
    expect(
      state.service.reserveProviderWork(state.seasonId, state.initial.ownerAccountId, {
        ...request,
        requestId: 'late-provider',
      })
    ).toMatchObject({ reason: 'closed_window' })
    expect(
      state.service.settleProviderWork(state.seasonId, state.initial.ownerAccountId, {
        requestId: request.requestId,
        actualCostMicroEur: 80,
        outcome: 'delivered',
      }).status
    ).toBe('updated')
    const after = votingSaved(state)
    expect(after.authority).toEqual(before.authority)
    expect(after.gameplay).toEqual(before.gameplay)
    expect(after.operations).toEqual(before.operations)
    expect(after.revision).toBe(before.revision + 1)
    expect(summarizeLiveBudget(after.budget).total.settledMicroEur).toBe(80)
  })

  it('routes verified voting and confirmation commands and leaves all routes disabled by default', async () => {
    const state = setup()
    reachSocialTwo(state)
    state.service.closeWindow(state.seasonId, state.access, command(state, 'social-two-close'))
    let authCalls = 0
    const authenticate = async () => {
      authCalls += 1
      return { status: 'authenticated' as const, access: state.access }
    }
    const enabled = createLiveHttpHandler({ service: state.service, enabled: true, authenticate })
    const disabled = createLiveHttpHandler({ service: state.service, authenticate })
    const post = (handler: typeof enabled, path: string, input: unknown) =>
      handler(
        new Request(`https://live.test/live/seasons/${state.seasonId}/${path}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(input),
        })
      )
    const input = command(state, 'http-voting')
    for (const path of ['voting/start', 'vote', 'eviction/confirm'])
      expect((await post(disabled, path, input)).status).toBe(503)
    expect(authCalls).toBe(0)
    expect(
      (await post(enabled, 'voting/start', { ...input, ownerAccountId: 'spoof' })).status
    ).toBe(422)
    expect((await post(enabled, 'voting/start', input)).status).toBe(200)
    enterVote(state)
    expect(
      (await post(enabled, 'tie-break', { ...command(state, 'tie-break'), targetId: 'rae' })).status
    ).toBe(404)
    const vote = {
      ...command(state, 'http-vote'),
      targetId: view(state).voting!.eligibleVoteTargetIds[0],
    }
    expect((await post(enabled, 'vote', { ...vote, ballots: {} })).status).toBe(422)
    expect((await post(enabled, 'vote', vote)).status).toBe(200)
    revealEviction(state)
    const confirm = {
      ...command(state, 'http-confirm'),
      evicteeId: view(state).voting!.pendingEviction!.evicteeId,
    }
    expect(
      (await post(enabled, 'eviction/confirm', { ...confirm, outcome: 'evicted' })).status
    ).toBe(422)
    expect((await post(enabled, 'eviction/confirm', confirm)).status).toBe(200)
    expect((await post(enabled, 'eviction/confirm', confirm)).status).toBe(200)
  })
})

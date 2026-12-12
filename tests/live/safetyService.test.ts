import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createLiveHttpHandler } from '../../server/live/httpHandler'
import { createLiveNominationFixture } from '../../server/live/nominationAuthority'
import {
  createLiveNominationSeason,
  createLiveStoredSeason,
  LIVE_NOMINATION_SEASON_SCHEMA,
  LIVE_SAFETY_SEASON_SCHEMA,
  LiveSeasonService,
  type LiveSeasonView,
  type LiveStoredSeason,
} from '../../server/live/seasonService'
import { SqliteLiveStore } from '../../server/live/sqliteStore'
import { summarizeLiveBudget } from '../../src/live/budget'
import { createLiveAuthorityFixture } from '../../src/live/fixtures'
import type { Hand } from '../../src/minigames/socialChallenges/rps/rules'

const cleanup: Array<() => void> = []

function setup(humanLoh = false, seed = 17) {
  const directory = mkdtempSync(join(tmpdir(), 'live-safety-service-'))
  const path = join(directory, 'seasons.sqlite')
  const store = new SqliteLiveStore<LiveStoredSeason>(path)
  const fixture = createLiveNominationFixture({ humanLoh, seed })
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

function safetySaved(state: TestSeason) {
  const snapshot = saved(state)
  if (snapshot.schema !== LIVE_SAFETY_SEASON_SCHEMA) throw new Error('Expected Safety season')
  return snapshot
}

function view(state: TestSeason): LiveSeasonView {
  const result = state.service.read(state.seasonId, state.access)
  if (result.status !== 'ok') throw new Error(`Unexpected read rejection: ${result.reason}`)
  return result.view
}

function command(state: TestSeason, prefix: string) {
  return { requestId: `${prefix}-${state.sequence++}`, expectedRevision: view(state).revision }
}

function nominationResults(state: TestSeason) {
  const close = command(state, 'social-one-close')
  const closed = state.service.closeWindow(state.seasonId, state.access, close)
  expect(closed.status).toBe('applied')
  const enter = command(state, 'nomination-enter')
  const entered = state.service.advance(state.seasonId, state.access, enter)
  expect(entered.status).toBe('applied')
  const reveal = command(state, 'nomination-reveal')
  expect(state.service.advance(state.seasonId, state.access, reveal).status).toBe('applied')
  return { close, closed, enter, entered, reveal }
}

function beginSafety(state: TestSeason) {
  const original = nominationResults(state)
  if (view(state).nominations?.awaitingYourNominations) {
    expect(
      state.service.nominate(state.seasonId, state.access, {
        ...command(state, 'human-nominees'),
        nomineeIds: ['lia', 'rae'],
      }).status
    ).toBe('applied')
  }
  const begin = command(state, 'safety-start')
  const begun = state.service.beginSafety(state.seasonId, state.access, begin)
  expect(begun.status).toBe('applied')
  return { ...original, begin, begun }
}

function enterCompetition(state: TestSeason) {
  expect(
    state.service.closeWindow(state.seasonId, state.access, command(state, 'nomination-close'))
      .status
  ).toBe('applied')
  for (let steps = 0; steps < 2; steps += 1) {
    expect(
      state.service.advance(state.seasonId, state.access, command(state, 'safety-advance')).status
    ).toBe('applied')
  }
  expect(view(state).phase).toBe('pos_comp')
}

function competitionCommand(state: TestSeason, hand: Hand = 'rock') {
  const competition = view(state).safety?.competition
  if (!competition) throw new Error('Expected public competition')
  const common = { ...command(state, 'competition'), challengeId: competition.id }
  return competition.awaitingYourChoice
    ? {
        ...common,
        kind: 'choose' as const,
        hand,
        ...(competition.wagerLimits ? { wager: competition.wagerLimits.min } : {}),
      }
    : { ...common, kind: 'advance' as const }
}

function finishCompetition(state: TestSeason, hand: Hand = 'rock') {
  for (let steps = 0; steps < 100 && view(state).phase === 'pos_comp'; steps += 1) {
    expect(
      state.service.competition(state.seasonId, state.access, competitionCommand(state, hand))
        .status
    ).toBe('applied')
  }
  expect(view(state).phase).toBe('pos_results')
  expect(view(state).socialWindow.status).toBe('OPEN')
}

function enterCeremonyResult(state: TestSeason) {
  expect(
    state.service.advance(state.seasonId, state.access, command(state, 'open-safety-results'))
  ).toMatchObject({ reason: 'closed_window' })
  expect(
    state.service.closeWindow(state.seasonId, state.access, command(state, 'safety-results-close'))
      .status
  ).toBe('applied')
  for (let steps = 0; steps < 2; steps += 1) {
    expect(
      state.service.advance(state.seasonId, state.access, command(state, 'ceremony-advance')).status
    ).toBe('applied')
  }
  expect(view(state).phase).toBe('pos_ceremony_results')
}

function reachSocialTwo(state: TestSeason) {
  for (let steps = 0; steps < 4 && view(state).phase !== 'social_2'; steps += 1) {
    expect(
      state.service.advance(state.seasonId, state.access, command(state, 'final-advance')).status
    ).toBe('applied')
  }
  expect(view(state).phase).toBe('social_2')
  expect(view(state).socialWindow.status).toBe('OPEN')
}

afterEach(() => {
  for (const closeStore of cleanup.splice(0).reverse()) closeStore()
})

describe('durable LIVE Safety service', () => {
  it('requires explicit promotion of completed v2 nominations and never enriches v1 rows', () => {
    const state = setup(true)
    const legacy = createLiveStoredSeason(createLiveAuthorityFixture(), ['lia'])
    state.store.create(legacy)
    expect(
      state.service.beginSafety(
        legacy.seasonId,
        { authenticatedAccountId: legacy.ownerAccountId, enabledForAccount: true },
        { requestId: 'legacy-start', expectedRevision: 0 }
      )
    ).toEqual({ status: 'rejected', reason: 'unsupported_snapshot' })
    expect(state.store.readForOwner(legacy.seasonId, legacy.ownerAccountId)).toEqual(legacy)
    expect(
      state.service.beginSafety(state.seasonId, state.access, command(state, 'too-early'))
    ).toMatchObject({ status: 'rejected' })
    nominationResults(state)
    const before = saved(state)
    expect(view(state).nominations?.awaitingYourNominations).toBe(true)
    expect(view(state)).not.toHaveProperty('safety')
    expect(
      state.service.beginSafety(state.seasonId, state.access, command(state, 'unfinished'))
    ).toMatchObject({ status: 'rejected' })
    expect(saved(state)).toEqual(before)
    expect(saved(state).schema).toBe(LIVE_NOMINATION_SEASON_SCHEMA)
    expect(
      state.service.advance(state.seasonId, state.access, command(state, 'old-advance'))
    ).toMatchObject({ status: 'rejected' })
  })

  it('archives the old closure and applies the explicit upgrade once with current public views', () => {
    const state = setup()
    const original = beginSafety(state)
    const promoted = safetySaved(state)
    expect(promoted.revision).toBe(4)
    expect(promoted.authority.revision).toBe(4)
    expect(promoted.socialWindow).toMatchObject({ phase: 'nomination_results', status: 'OPEN' })
    expect(promoted.closedWindows[state.initial.socialWindow.id]).toMatchObject({
      status: 'CLOSED',
      closure: { receipt: { requestId: original.close.requestId } },
    })
    for (const [result, first] of [
      [state.service.closeWindow(state.seasonId, state.access, original.close), original.closed],
      [state.service.advance(state.seasonId, state.access, original.enter), original.entered],
      [state.service.beginSafety(state.seasonId, state.access, original.begin), original.begun],
    ]) {
      expect(result).toMatchObject({
        status: 'replayed',
        view: { revision: 4, phase: 'nomination_results', socialWindow: { status: 'OPEN' } },
      })
      if (result.status !== 'rejected' && first.status !== 'rejected') {
        expect(result.receipt).toEqual(first.receipt)
      }
    }
    expect(view(state).socialWindow).not.toHaveProperty('handoff')
    expect(
      state.service.beginSafety(state.seasonId, state.access, command(state, 'second-upgrade'))
    ).toMatchObject({ reason: 'closed_window' })
    expect(saved(state)).toEqual(promoted)
  })

  it('retains the season-wide namespace and historical social receipts in the new window', () => {
    const state = setup()
    const social = { ...command(state, 'old-social'), actionId: 'protect', targetId: 'lia' }
    const first = state.service.act(state.seasonId, state.access, social)
    expect(first.status).toBe('applied')
    const original = beginSafety(state)
    const before = saved(state)
    const replay = state.service.act(state.seasonId, state.access, social)
    expect(replay).toMatchObject({ status: 'replayed', view: { revision: 5 } })
    if (replay.status !== 'rejected' && first.status !== 'rejected') {
      expect(replay.receipt).toEqual(first.receipt)
    }
    for (const result of [
      state.service.beginSafety(state.seasonId, state.access, {
        ...original.close,
        expectedRevision: 5,
      }),
      state.service.competition(state.seasonId, state.access, {
        ...original.begin,
        challengeId: `${state.seasonId}:1:rockPaperScissors`,
        kind: 'advance',
      }),
      state.service.safetyDecision(state.seasonId, state.access, {
        ...original.begin,
        kind: 'use',
        use: false,
      }),
    ]) {
      expect(result).toMatchObject({ reason: 'idempotency_conflict' })
    }
    expect(saved(state)).toEqual(before)
    expect(
      state.service.act(state.seasonId, state.access, {
        ...command(state, 'fresh-social'),
        actionId: 'protect',
        targetId: 'lia',
      }).status
    ).toBe('applied')
  })

  it('serializes competing upgrades from two connections and rejects a stale fresh request', () => {
    const state = setup()
    nominationResults(state)
    const input = command(state, 'upgrade')
    const device = new SqliteLiveStore<LiveStoredSeason>(state.path)
    cleanup.push(() => device.close())
    const second = new LiveSeasonService(device)
    expect(second.read(state.seasonId, state.access)).toMatchObject({ view: { revision: 3 } })
    const first = state.service.beginSafety(state.seasonId, state.access, input)
    const before = saved(state)
    expect(second.beginSafety(state.seasonId, state.access, input)).toEqual({
      ...first,
      status: 'replayed',
    })
    expect(
      second.beginSafety(state.seasonId, state.access, { ...input, requestId: 'other-device' })
    ).toEqual({ status: 'rejected', reason: 'stale_revision' })
    expect(saved(state)).toEqual(before)
  })

  it('requires closure and closes without changing gameplay, resources or either random stream', () => {
    const state = setup()
    beginSafety(state)
    expect(
      state.service.advance(state.seasonId, state.access, command(state, 'open-advance'))
    ).toMatchObject({ reason: 'closed_window' })
    const before = safetySaved(state)
    const close = command(state, 'close-results')
    const result = state.service.closeWindow(state.seasonId, state.access, close)
    expect(result).toMatchObject({
      status: 'applied',
      receipt: { phase: 'nomination_results', revision: before.authority.revision + 1 },
    })
    const after = safetySaved(state)
    expect(after.gameplay).toEqual(before.gameplay)
    expect(after.authority).toEqual({
      ...before.authority,
      revision: before.authority.revision + 1,
    })
    expect(after.revision).toBe(before.revision + 1)
    expect(state.service.closeWindow(state.seasonId, state.access, close)).toEqual({
      ...result,
      status: 'replayed',
    })
    expect(
      state.service.act(state.seasonId, state.access, {
        ...command(state, 'late-social'),
        actionId: 'compliment',
        targetId: 'lia',
      })
    ).toMatchObject({ reason: 'closed_window' })
    expect(saved(state)).toEqual(after)
  })

  it('rejects forged fields and mismatched competition kinds before historical lookup', () => {
    const state = setup()
    const original = beginSafety(state)
    const before = saved(state)
    for (const input of [
      { ...original.begin, seed: 1 },
      { ...original.begin, ownerAccountId: 'spoof' },
      { ...original.begin, gameplay: {} },
      { ...original.begin, expectedRevision: NaN },
    ]) {
      expect(state.service.beginSafety(state.seasonId, state.access, input)).toMatchObject({
        reason: 'invalid_command',
      })
    }
    const common = { ...original.begin, challengeId: `${state.seasonId}:1:rockPaperScissors` }
    for (const input of [
      { ...common, kind: 'advance', hand: 'rock' },
      { ...common, kind: 'choose', hand: 'laser' },
      { ...common, kind: 'choose', hand: 'rock', wager: -1 },
      { ...common, kind: 'choose', hand: 'rock', buyLife: 'true' },
      { ...common, kind: 'choose', hand: 'rock', winnerId: 'human' },
      { ...common, kind: 'advance', result: { partial: false } },
    ]) {
      expect(state.service.competition(state.seasonId, state.access, input)).toMatchObject({
        reason: 'invalid_command',
      })
    }
    for (const input of [
      { ...original.begin, kind: 'use', use: false, targetId: 'lia' },
      { ...original.begin, kind: 'save', targetId: 'lia', use: true },
      { ...original.begin, kind: 'replace', targetId: '__proto__' },
    ]) {
      expect(state.service.safetyDecision(state.seasonId, state.access, input)).toMatchObject({
        reason: 'invalid_command',
      })
    }
    expect(saved(state)).toEqual(before)
  })

  it('persists a partial challenge, replays after restart and opens the result window only once', () => {
    const state = setup()
    const original = beginSafety(state)
    enterCompetition(state)
    const firstInput = competitionCommand(state)
    const before = safetySaved(state)
    const first = state.service.competition(state.seasonId, state.access, firstInput)
    expect(first).toMatchObject({ status: 'applied', view: { phase: 'pos_comp' } })
    const partial = safetySaved(state)
    expect(partial.gameplay.competition?.result).toBeNull()
    expect(partial.gameplay.posWinnerId).toBeNull()
    expect(partial.authority.revision).toBe(before.authority.revision + 1)
    expect(partial.revision).toBe(before.revision + 1)
    state.store.close()
    const reopened = new SqliteLiveStore<LiveStoredSeason>(state.path)
    cleanup.push(() => reopened.close())
    state.store = reopened
    state.service = new LiveSeasonService(reopened)
    expect(state.service.competition(state.seasonId, state.access, firstInput)).toEqual({
      ...first,
      status: 'replayed',
    })
    expect(saved(state)).toEqual(partial)
    expect(
      state.service.competition(state.seasonId, state.access, {
        ...firstInput,
        requestId: 'stale-device-choice',
      })
    ).toEqual({ status: 'rejected', reason: 'stale_revision' })
    finishCompetition(state)
    const final = safetySaved(state)
    expect(final.socialWindow.phase).toBe('pos_results')
    expect(final.closedWindows[`${state.seasonId}:1:nomination_results`].status).toBe('CLOSED')
    expect(final.gameplay.competition?.result?.partial).toBe(false)
    expect(
      final.gameplay.players.find((player) => player.id === final.gameplay.posWinnerId)?.stats
        .posWins
    ).toBe(1)
    for (const result of [
      state.service.closeWindow(state.seasonId, state.access, original.close),
      state.service.beginSafety(state.seasonId, state.access, original.begin),
      state.service.competition(state.seasonId, state.access, firstInput),
    ]) {
      expect(result).toMatchObject({
        status: 'replayed',
        view: { phase: 'pos_results', socialWindow: { status: 'OPEN' } },
      })
    }
    expect(saved(state)).toEqual(final)
  })

  it('keeps the original budget and permits delayed settlement without moving gameplay clocks', () => {
    const state = setup()
    const request = { requestId: 'provider-before', purpose: 'chat' as const, maxCostMicroEur: 100 }
    expect(
      state.service.reserveProviderWork(state.seasonId, state.initial.ownerAccountId, request)
    ).toMatchObject({ status: 'reserved', canDispatch: true })
    beginSafety(state)
    enterCompetition(state)
    const before = safetySaved(state)
    expect(
      state.service.reserveProviderWork(state.seasonId, state.initial.ownerAccountId, request)
    ).toMatchObject({ status: 'replayed', canDispatch: false })
    expect(
      state.service.reserveProviderWork(state.seasonId, state.initial.ownerAccountId, {
        ...request,
        requestId: 'closed-provider',
      })
    ).toMatchObject({ reason: 'closed_window' })
    const settlement = {
      requestId: request.requestId,
      actualCostMicroEur: 80,
      outcome: 'delivered' as const,
    }
    expect(
      state.service.settleProviderWork(state.seasonId, state.initial.ownerAccountId, settlement)
        .status
    ).toBe('updated')
    const after = safetySaved(state)
    expect(after.authority).toEqual(before.authority)
    expect(after.gameplay).toEqual(before.gameplay)
    expect(after.socialWindow).toEqual(before.socialWindow)
    expect(after.closedWindows).toEqual(before.closedWindows)
    expect(after.operations).toEqual(before.operations)
    expect(after.revision).toBe(before.revision + 1)
    expect(summarizeLiveBudget(after.budget).total.settledMicroEur).toBe(80)
    expect(
      state.service.settleProviderWork(state.seasonId, state.initial.ownerAccountId, settlement)
        .status
    ).toBe('replayed')
    expect(saved(state)).toEqual(after)
  })

  it.each([false, true])(
    'persists and replays a human Safety use=%s decision through social_2',
    (use) => {
      const state = setup(false, 24)
      const original = beginSafety(state)
      enterCompetition(state)
      finishCompetition(state)
      expect(view(state).safety?.posWinnerId).toBe('human')
      enterCeremonyResult(state)
      expect(view(state).safety?.awaitingYourSafetyDecision).toBe(true)
      expect(
        state.service.advance(state.seasonId, state.access, command(state, 'await-human'))
      ).toMatchObject({ reason: 'pending_work' })
      const decision = { ...command(state, 'use-safety'), kind: 'use', use }
      const before = safetySaved(state)
      const decided = state.service.safetyDecision(state.seasonId, state.access, decision)
      expect(decided.status).toBe('applied')
      expect(safetySaved(state).gameplay.seed).toBe(before.gameplay.seed)
      const afterDecision = safetySaved(state)
      expect(state.service.safetyDecision(state.seasonId, state.access, decision)).toEqual({
        ...decided,
        status: 'replayed',
      })
      expect(saved(state)).toEqual(afterDecision)
      if (use) {
        const targetId = view(state).safety!.eligibleSaveTargetIds[0]
        expect(view(state).safety?.awaitingYourSafetySave).toBe(true)
        const save = { ...command(state, 'save-nominee'), kind: 'save', targetId }
        expect(
          state.service.safetyDecision(state.seasonId, state.access, {
            ...save,
            targetId: 'human',
          })
        ).toMatchObject({ reason: 'invalid_target' })
        const savedTarget = state.service.safetyDecision(state.seasonId, state.access, save)
        expect(savedTarget).toMatchObject({
          status: 'applied',
          view: { safety: { savedIds: [targetId] } },
        })
        const savedOnce = saved(state)
        expect(state.service.safetyDecision(state.seasonId, state.access, save)).toEqual({
          ...savedTarget,
          status: 'replayed',
        })
        expect(saved(state)).toEqual(savedOnce)
        expect(view(state).safety?.nomineeIds).not.toContain(targetId)
      }
      reachSocialTwo(state)
      const final = safetySaved(state)
      expect(final.closedWindows[`${state.seasonId}:1:pos_results`].status).toBe('CLOSED')
      expect(final.gameplay.nomineeIds).toHaveLength(2)
      expect(state.service.safetyDecision(state.seasonId, state.access, decision)).toMatchObject({
        status: 'replayed',
        view: { phase: 'social_2', socialWindow: { status: 'OPEN' } },
      })
      expect(state.service.closeWindow(state.seasonId, state.access, original.close)).toMatchObject(
        {
          status: 'replayed',
          view: { phase: 'social_2', socialWindow: { status: 'OPEN' } },
        }
      )
      expect(saved(state)).toEqual(final)
    }
  )

  it('accepts a legal human LOH replacement once and rejects protected or stale replacement targets', () => {
    const state = setup(true, 2)
    beginSafety(state)
    enterCompetition(state)
    finishCompetition(state)
    expect(view(state).safety?.posWinnerId).toBe('rae')
    enterCeremonyResult(state)
    expect(view(state).safety?.awaitingYourReplacement).toBe(true)
    expect(view(state).safety?.savedIds).toEqual(['rae'])
    const targetId = view(state).safety!.eligibleReplacementIds[0]
    const input = { ...command(state, 'replacement'), kind: 'replace', targetId }
    const before = safetySaved(state)
    for (const invalidTarget of ['human', 'rae', before.gameplay.nomineeIds[0]]) {
      expect(
        state.service.safetyDecision(state.seasonId, state.access, {
          ...input,
          targetId: invalidTarget,
        })
      ).toMatchObject({ reason: 'invalid_target' })
    }
    expect(
      state.service.safetyDecision(state.seasonId, state.access, {
        ...input,
        kind: 'use',
        use: false,
      })
    ).toMatchObject({ reason: 'invalid_command' })
    expect(saved(state)).toEqual(before)
    const replacement = state.service.safetyDecision(state.seasonId, state.access, input)
    expect(replacement.status).toBe('applied')
    const after = safetySaved(state)
    expect(after.gameplay.seed).toBe(before.gameplay.seed)
    expect(after.gameplay.nomineeIds).toContain(targetId)
    expect(after.gameplay.nomineeIds).not.toContain('rae')
    expect(
      state.service.safetyDecision(state.seasonId, state.access, {
        ...input,
        requestId: 'stale-replacement',
      })
    ).toMatchObject({ reason: 'stale_revision' })
    expect(saved(state)).toEqual(after)
    reachSocialTwo(state)
    const final = saved(state)
    expect(state.service.safetyDecision(state.seasonId, state.access, input)).toMatchObject({
      status: 'replayed',
      view: { phase: 'social_2' },
    })
    expect(saved(state)).toEqual(final)
  })

  it('keeps server simulation authoritative and refuses local-controller command replays', () => {
    const state = setup()
    const original = beginSafety(state)
    state.service.continueWithSimulation(
      state.seasonId,
      state.initial.ownerAccountId,
      'confirmed_chat_budget'
    )
    expect(view(state).controllerMode).toBe('SIMULATED_ONLINE')
    enterCompetition(state)
    expect(
      state.service.competition(state.seasonId, state.access, competitionCommand(state))
    ).toMatchObject({
      status: 'applied',
      view: { controllerMode: 'SIMULATED_ONLINE' },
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
    expect(state.service.beginSafety(state.seasonId, state.access, original.begin)).toEqual({
      status: 'rejected',
      reason: 'local_controller',
    })
    expect(saved(state)).toEqual(before)
  })

  it('checks authenticated ownership and feature access before any new or historical command', () => {
    const state = setup()
    const original = beginSafety(state)
    const before = saved(state)
    for (const [access, reason] of [
      [{ authenticatedAccountId: 'foreign-owner', enabledForAccount: true }, 'not_found'],
      [{ authenticatedAccountId: null, enabledForAccount: true }, 'unauthenticated'],
      [{ ...state.access, enabledForAccount: false }, 'feature_disabled'],
    ] as const) {
      for (const result of [
        state.service.beginSafety(state.seasonId, access, original.begin),
        state.service.competition(state.seasonId, access, {
          ...original.begin,
          challengeId: `${state.seasonId}:1:rockPaperScissors`,
          kind: 'advance',
        }),
        state.service.safetyDecision(state.seasonId, access, {
          ...original.begin,
          kind: 'use',
          use: false,
        }),
      ]) {
        expect(result).toEqual({ status: 'rejected', reason })
      }
    }
    expect(saved(state)).toEqual(before)
  })

  it('projects only public Safety results and never returns archived state or answer seeds', () => {
    const state = setup()
    const original = beginSafety(state)
    enterCompetition(state)
    const competition = state.service.competition(
      state.seasonId,
      state.access,
      competitionCommand(state)
    )
    for (const result of [
      original.begun,
      competition,
      state.service.read(state.seasonId, state.access),
    ]) {
      const json = JSON.stringify(result)
      for (const field of [
        'seed',
        'tournament',
        'waves',
        'lohNominationPlan',
        'lohSafetyAdvice',
        'decisionReasons',
        'domain',
        'simulation',
        'actors',
        'budget',
        'operations',
        'closedWindows',
        'nominationWeights',
        'ownerAccountId',
        'openingEnergySpend',
      ]) {
        expect(json).not.toContain(`"${field}"`)
      }
    }
    expect(view(state).safety?.competition?.results.length).toBeGreaterThan(0)
    expect(view(state).safety?.competition?.champion).toBeNull()
  })

  it('exposes strict verified HTTP commands and keeps every new route disabled by default', async () => {
    const state = setup()
    nominationResults(state)
    const input = command(state, 'http-start')
    let authCalls = 0
    const authenticate = async () => {
      authCalls += 1
      return { status: 'authenticated' as const, access: state.access }
    }
    const disabled = createLiveHttpHandler({ service: state.service, authenticate })
    const enabled = createLiveHttpHandler({ service: state.service, authenticate, enabled: true })
    const post = (handler: typeof enabled, operation: string, body: unknown) =>
      handler(
        new Request(`https://live.test/live/seasons/${state.seasonId}/${operation}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        })
      )
    for (const operation of ['safety/start', 'competition', 'safety/decision']) {
      expect((await post(disabled, operation, input)).status).toBe(503)
    }
    expect(authCalls).toBe(0)
    expect(
      (await post(enabled, 'safety/start', { ...input, ownerAccountId: 'spoof' })).status
    ).toBe(422)
    const begun = await post(enabled, 'safety/start', input)
    expect(begun.status).toBe(200)
    expect(await begun.json()).toMatchObject({
      status: 'applied',
      view: { phase: 'nomination_results' },
    })
    enterCompetition(state)
    const choice = competitionCommand(state)
    expect((await post(enabled, 'competition', { ...choice, winnerId: 'human' })).status).toBe(422)
    expect((await post(enabled, 'competition', choice)).status).toBe(200)
    expect((await post(enabled, 'competition', choice)).status).toBe(200)
    expect(
      (
        await post(enabled, 'safety/decision', {
          ...command(state, 'forged-decision'),
          kind: 'use',
          use: false,
          seed: 1,
        })
      ).status
    ).toBe(422)
  })
})

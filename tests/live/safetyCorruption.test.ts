import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createLiveHttpHandler } from '../../server/live/httpHandler'
import { createLiveNominationFixture } from '../../server/live/nominationAuthority'
import {
  advanceLiveSafety,
  applyLiveSafetyCompetition,
  assertLiveSafetyState,
  getLiveSafetyView,
} from '../../server/live/safetyAuthority'
import {
  createLiveNominationSeason,
  LIVE_SAFETY_SEASON_SCHEMA,
  LiveSeasonService,
  type LiveStoredSeason,
} from '../../server/live/seasonService'
import { SqliteLiveStore } from '../../server/live/sqliteStore'
import { appliedSafety, createSafetyFixture } from './safetyFixture'

type SafetyFixture = ReturnType<typeof createSafetyFixture>
const cleanup: Array<() => void> = []

function competitionStart(): SafetyFixture {
  let state = createSafetyFixture()
  state = appliedSafety(advanceLiveSafety(state.gameplay, state.authority))
  return appliedSafety(advanceLiveSafety(state.gameplay, state.authority))
}

function settledWave(): SafetyFixture {
  const state = competitionStart()
  return appliedSafety(
    applyLiveSafetyCompetition(state.gameplay, state.authority, {
      challengeId: state.gameplay.competition!.id,
      kind: 'choose',
      hand: 'rock',
    })
  )
}

function tamperedReceiptSeason() {
  const directory = mkdtempSync(join(tmpdir(), 'live-safety-corruption-'))
  const store = new SqliteLiveStore<LiveStoredSeason>(join(directory, 'seasons.sqlite'))
  cleanup.push(() => {
    store.close()
    rmSync(directory, { recursive: true, force: true })
  })
  const fixture = createLiveNominationFixture()
  const initial = createLiveNominationSeason(
    fixture.authority,
    fixture.gameplay,
    fixture.gameplay.players.filter((player) => !player.isUser).map((player) => player.id)
  )
  store.create(initial)
  const access = { authenticatedAccountId: initial.ownerAccountId, enabledForAccount: true }
  const service = new LiveSeasonService(store)
  const seasonId = initial.seasonId
  service.closeWindow(seasonId, access, { requestId: 'close', expectedRevision: 0 })
  service.advance(seasonId, access, { requestId: 'nominations', expectedRevision: 1 })
  service.advance(seasonId, access, { requestId: 'nomination-results', expectedRevision: 2 })
  const input = { requestId: 'begin-safety', expectedRevision: 3 }
  expect(service.beginSafety(seasonId, access, input).status).toBe('applied')
  store.transact(seasonId, initial.ownerAccountId, (current) => {
    if (current.schema !== LIVE_SAFETY_SEASON_SCHEMA) throw new Error('Expected Safety state')
    const operations = structuredClone(current.operations)
    Object.assign(operations[input.requestId].receipt, {
      privatePlan: { seed: 987654, note: 'must-remain-private' },
    })
    return { next: { ...current, revision: current.revision + 1, operations }, value: null }
  })
  return { service, access, seasonId, input }
}

afterEach(() => {
  for (const close of cleanup.splice(0).reverse()) close()
})

describe('persisted LIVE Safety corruption boundaries', () => {
  const malformedStarts: Array<[string, (state: SafetyFixture) => void]> = [
    [
      'missing clash array',
      (state) => {
        Object.assign(state.gameplay.competition!.tournament, { results: null })
      },
    ],
    [
      'unknown actor in a future wave',
      (state) => {
        state.gameplay.competition!.tournament.waves[1][0] = ['human', 'missing']
      },
    ],
    [
      'omitted current pairs bypassing the human choice',
      (state) => {
        state.gameplay.competition!.tournament.pairs = []
      },
    ],
    [
      'challenge seed unrelated to the committed campaign seed',
      (state) => {
        state.gameplay.competition!.tournament.seed = state.gameplay.seed ^ 1
      },
    ],
    [
      'unknown eliminated actor',
      (state) => {
        state.gameplay.competition!.tournament.eliminated = [['missing']]
      },
    ],
  ]

  it.each(malformedStarts)(
    'rejects %s before accepting a competition command',
    (_label, mutate) => {
      const state = competitionStart()
      mutate(state)
      const before = structuredClone(state)
      expect(() => assertLiveSafetyState(state.gameplay, state.authority)).toThrow()
      expect(
        applyLiveSafetyCompetition(state.gameplay, state.authority, {
          challengeId: state.gameplay.competition!.id,
          kind: 'advance',
        })
      ).toEqual({ status: 'rejected', reason: 'unsupported_snapshot' })
      expect(state).toEqual(before)
    }
  )

  const malformedResults: Array<[string, (state: SafetyFixture) => void]> = [
    [
      'a private nested value inside the wager map',
      (state) => {
        Object.assign(state.gameplay.competition!.tournament.results[0].wagers, {
          privatePlan: { seed: 987654, note: 'must-remain-private' },
        })
      },
    ],
    [
      'a non-boolean purchase map value',
      (state) => {
        const result = state.gameplay.competition!.tournament.results[0]
        Object.assign(result.lifePurchases, { [result.pair[0]]: { privatePlan: 'secret' } })
      },
    ],
    [
      'a hand outside the canonical RPS alphabet',
      (state) => {
        Object.assign(state.gameplay.competition!.tournament.results[0], {
          hands: ['laser', 'rock'],
        })
      },
    ],
    [
      'a winner outside the settled pair',
      (state) => {
        const result = state.gameplay.competition!.tournament.results[0]
        result.winner = state.gameplay.players.find(
          (player) => !result.pair.includes(player.id)
        )!.id
      },
    ],
    [
      'a clash with a missing participant wager',
      (state) => {
        const result = state.gameplay.competition!.tournament.results[0]
        delete result.wagers[result.pair[0]]
      },
    ],
  ]

  it.each(malformedResults)('rejects %s before projecting public results', (_label, mutate) => {
    const state = settledWave()
    mutate(state)
    expect(() => assertLiveSafetyState(state.gameplay, state.authority)).toThrow()
    expect(() => getLiveSafetyView(state.gameplay, state.authority)).toThrow()
  })

  it('refuses a rewritten block before Safety has saved or replaced anyone', () => {
    const state = createSafetyFixture()
    const removed = state.gameplay.nomineeIds[0]
    const replacement = state.gameplay.players.find(
      (player) =>
        player.id !== state.gameplay.lohId && !state.gameplay.nomineeIds.includes(player.id)
    )!.id
    state.gameplay.nomineeIds[0] = replacement
    state.authority.context.atRiskActorIds = [...state.gameplay.nomineeIds]
    for (const id of [removed, replacement]) {
      const status = id === replacement ? 'nominated' : 'active'
      state.gameplay.players.find((player) => player.id === id)!.status = status
      state.authority.actors[id].roles = [status]
      state.authority.context.rolesByActor[id] = [status]
    }
    expect(() => assertLiveSafetyState(state.gameplay, state.authority)).toThrow()
  })

  it('rejects unknown private fields in a persisted receipt instead of returning them on replay', () => {
    const { service, access, seasonId, input } = tamperedReceiptSeason()
    expect(() => service.beginSafety(seasonId, access, input)).toThrow()
  })

  it('checks ownership before reading a corrupted receipt and returns a fixed HTTP failure to its owner', async () => {
    const { service, access, seasonId, input } = tamperedReceiptSeason()
    expect(
      service.beginSafety(seasonId, { ...access, authenticatedAccountId: 'foreign-owner' }, input)
    ).toEqual({
      status: 'rejected',
      reason: 'not_found',
    })
    const handler = createLiveHttpHandler({
      service,
      enabled: true,
      authenticate: async () => ({ status: 'authenticated', access }),
    })
    const response = await handler(
      new Request(`https://live.test/live/seasons/${seasonId}/safety/start`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      })
    )
    expect(response.status).toBe(503)
    expect(await response.json()).toEqual({ error: 'live_unavailable' })
  })
})

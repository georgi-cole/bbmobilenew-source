import { afterEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { SqliteLiveStore } from '../../server/live/sqliteStore'
import { applyLiveSocialCommand } from '../../src/live/authority'
import type { LiveAuthoritySnapshot } from '../../src/live/authority'
import { createLiveAuthorityFixture } from '../../src/live/fixtures'

const directories: string[] = []
const stores: Array<SqliteLiveStore<LiveAuthoritySnapshot>> = []
const access = { authenticatedAccountId: 'fixture-owner', enabledForAccount: true }
const command = {
  requestId: 'persisted-1',
  expectedRevision: 0,
  actionId: 'protect',
  targetId: 'lia',
}

function databasePath(): string {
  const directory = mkdtempSync(join(tmpdir(), 'live-sqlite-test-'))
  directories.push(directory)
  return join(directory, 'seasons.sqlite')
}

function store(path = databasePath(), maxSnapshotBytes?: number) {
  const value = new SqliteLiveStore<LiveAuthoritySnapshot>(path, { maxSnapshotBytes })
  stores.push(value)
  return value
}

afterEach(() => {
  for (const value of stores.splice(0)) value.close()
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true })
})

describe('file-backed LIVE SQLite transactions', () => {
  it('survives closing/reopening and replays the original engine receipt without another debit', () => {
    const path = databasePath()
    const first = store(path)
    const state = createLiveAuthorityFixture()
    expect(first.create(state)).toBe(true)
    const committed = first.transact(state.seasonId, state.ownerAccountId, (current) => {
      const result = applyLiveSocialCommand(current, access, command)
      return { next: result.state, value: result }
    })
    expect(committed).toMatchObject({ found: true, changed: true, value: { status: 'applied' } })
    first.close()
    const reopened = store(path)
    const saved = reopened.readForOwner(state.seasonId, state.ownerAccountId)!
    expect(saved.revision).toBe(1)
    expect(saved.actors.human.resources.energy).toBe(18)
    expect(saved.actors.human.resources.influence).toBe(103)
    const replay = reopened.transact(state.seasonId, state.ownerAccountId, (current) => {
      const result = applyLiveSocialCommand(current, access, command)
      return { next: result.state, value: result }
    })
    expect(replay).toMatchObject({ found: true, changed: false, value: { status: 'replayed' } })
    expect(reopened.readForOwner(state.seasonId, state.ownerAccountId)).toEqual(saved)
  })

  it('loads the newest revision inside the write lock for two independent connections', () => {
    const path = databasePath()
    const one = store(path)
    const two = store(path)
    const state = createLiveAuthorityFixture()
    one.create(state)
    const firstRead = one.readForOwner(state.seasonId, state.ownerAccountId)!
    const secondRead = two.readForOwner(state.seasonId, state.ownerAccountId)!
    expect(firstRead.revision).toBe(0)
    expect(secondRead.revision).toBe(0)
    one.transact(state.seasonId, state.ownerAccountId, (current) => {
      const result = applyLiveSocialCommand(current, access, command)
      return { next: result.state, value: result.status }
    })
    const stale = two.transact(state.seasonId, state.ownerAccountId, (current) => {
      expect(current.revision).toBe(1)
      const result = applyLiveSocialCommand(current, access, {
        ...command,
        requestId: 'other-device',
        expectedRevision: secondRead.revision,
      })
      return { next: result.state, value: result }
    })
    expect(stale).toMatchObject({
      found: true,
      changed: false,
      value: { status: 'rejected', reason: 'stale_revision' },
    })
    expect(one.readForOwner(state.seasonId, state.ownerAccountId)?.revision).toBe(1)
  })

  it('does not overwrite an existing season or expose it to another account', () => {
    const db = store()
    const state = createLiveAuthorityFixture()
    db.create(state)
    expect(db.create({ ...state, revision: 90, ownerAccountId: 'another-owner' })).toBe(false)
    expect(db.readForOwner(state.seasonId, 'another-owner')).toBeNull()
    let called = false
    expect(
      db.transact(state.seasonId, 'another-owner', (current) => {
        called = true
        return { next: current, value: null }
      })
    ).toEqual({ found: false })
    expect(called).toBe(false)
    expect(db.readForOwner(state.seasonId, state.ownerAccountId)).toEqual(state)
  })

  it('keeps identifiers in prepared statements, including SQL punctuation', () => {
    const db = store()
    const state = {
      ...createLiveAuthorityFixture(),
      seasonId: "season'; DROP TABLE live_season_snapshots; --",
    }
    db.create(state)
    expect(db.readForOwner(state.seasonId, state.ownerAccountId)).toEqual(state)
    expect(db.readForOwner("' OR 1 = 1 --", state.ownerAccountId)).toBeNull()
  })

  it.each([
    { seasonId: 'replacement' },
    { ownerAccountId: 'different-account' },
    { revision: 0, controllerMode: 'SIMULATED_ONLINE' as const },
    { revision: 2 },
    { revision: -1 },
    { revision: 1.5 },
  ])('rolls back invalid identity or revision changes', (change) => {
    const db = store()
    const state = createLiveAuthorityFixture()
    db.create(state)
    expect(() =>
      db.transact(state.seasonId, state.ownerAccountId, (current) => ({
        next: { ...current, revision: 1, ...change },
        value: null,
      }))
    ).toThrow()
    expect(db.readForOwner(state.seasonId, state.ownerAccountId)).toEqual(state)
  })

  it('rolls back a thrown callback and remains usable for a later successful commit', () => {
    const db = store()
    const state = createLiveAuthorityFixture()
    db.create(state)
    expect(() =>
      db.transact(state.seasonId, state.ownerAccountId, (current) => {
        applyLiveSocialCommand(current, access, command)
        throw new Error('deliberate interruption before commit')
      })
    ).toThrow('deliberate interruption')
    expect(db.readForOwner(state.seasonId, state.ownerAccountId)).toEqual(state)
    expect(
      db.transact(state.seasonId, state.ownerAccountId, (current) => {
        const result = applyLiveSocialCommand(current, access, command)
        return { next: result.state, value: result.status }
      })
    ).toMatchObject({ found: true, changed: true, value: 'applied' })
  })

  it('prevents same-reference mutations and asynchronous transaction callbacks', async () => {
    const db = store()
    const state = createLiveAuthorityFixture()
    db.create(state)
    expect(() =>
      db.transact(state.seasonId, state.ownerAccountId, (current) => {
        current.actors.human.resources.energy = 0
        return { next: current, value: null }
      })
    ).toThrow()
    type Callback = (current: LiveAuthoritySnapshot) => { next: LiveAuthoritySnapshot; value: null }
    const asyncCallback = (async (current: LiveAuthoritySnapshot) => ({
      next: current,
      value: null,
    })) as unknown as Callback
    expect(() => db.transact(state.seasonId, state.ownerAccountId, asyncCallback)).toThrow(
      'must be synchronous'
    )
    await Promise.resolve()
    expect(db.readForOwner(state.seasonId, state.ownerAccountId)).toEqual(state)
  })

  it('rejects invalid, lossy and oversized snapshots before persistence', () => {
    const db = store(databasePath(), 128)
    expect(() => db.create(createLiveAuthorityFixture())).toThrow('size limit')
    const normal = store()
    const state = createLiveAuthorityFixture()
    expect(() => normal.create({ ...state, revision: NaN })).toThrow('non-JSON')
    state.actors.human.resources.energy = Infinity
    expect(() => normal.create(state)).toThrow('non-JSON')
    expect(normal.readForOwner(state.seasonId, state.ownerAccountId)).toBeNull()
  })

  it.each([
    ['Map', new Map([['private', 5]])],
    ['Set', new Set(['private'])],
    ['Date', new Date('2026-01-01T00:00:00.000Z')],
    ['typed array', new Uint8Array([1, 2])],
  ])('rejects lossy %s values without changing stored bytes or revision', (_name, value) => {
    const path = databasePath()
    const db = store(path)
    const state = createLiveAuthorityFixture()
    db.create(state)
    const observer = new DatabaseSync(path)
    try {
      const row = observer.prepare('SELECT revision, snapshot_json FROM live_season_snapshots')
      const original = row.get()
      const dataVersion = observer.prepare('PRAGMA data_version').get()
      expect(() =>
        db.transact(state.seasonId, state.ownerAccountId, (current) => ({
          next: { ...current, revision: current.revision + 1, serializationProbe: value },
          value: null,
        }))
      ).toThrow('non-JSON')
      const invalidNew = { ...state, seasonId: 'invalid-new', serializationProbe: value }
      expect(() => db.create(invalidNew)).toThrow('non-JSON')
      expect(db.readForOwner('invalid-new', state.ownerAccountId)).toBeNull()
      expect(row.get()).toEqual(original)
      expect(observer.prepare('PRAGMA data_version').get()).toEqual(dataVersion)
    } finally {
      observer.close()
    }
  })

  it('rejects serialization hooks, accessors and hidden fields without invoking them', () => {
    const db = store()
    const state = createLiveAuthorityFixture()
    let calls = 0
    const toJSON = () => {
      calls += 1
      return 'silently changed'
    }
    const accessor = Object.defineProperty({}, 'value', { enumerable: true, get: toJSON })
    const hidden = Object.defineProperty({}, 'value', { value: 'silently omitted' })
    for (const serializationProbe of [
      { toJSON },
      accessor,
      hidden,
      { [Symbol('hidden')]: 'silently omitted' },
      [undefined],
      Array(1),
    ]) {
      const invalid = { ...state, serializationProbe }
      expect(() => db.create(invalid)).toThrow('non-JSON')
    }
    const identityAccessor = Object.defineProperty({ ...state }, 'seasonId', {
      enumerable: true,
      get: toJSON,
    })
    expect(() => db.create(identityAccessor)).toThrow('non-JSON')
    expect(calls).toBe(0)
    expect(db.readForOwner(state.seasonId, state.ownerAccountId)).toBeNull()
  })

  it('allows shared plain references and optional object fields while rejecting cycles', () => {
    const db = store()
    const state = createLiveAuthorityFixture()
    const shared = { value: 'preserved' }
    const snapshot = { ...state, first: shared, second: shared, optional: undefined }
    expect(db.create(snapshot)).toBe(true)
    const saved = db.readForOwner(state.seasonId, state.ownerAccountId)
    expect(saved).toMatchObject({ first: shared, second: shared })
    expect(saved).not.toHaveProperty('optional')
    const circular: { self?: unknown } = {}
    circular.self = circular
    expect(() =>
      db.transact(state.seasonId, state.ownerAccountId, (current) => ({
        next: { ...current, revision: current.revision + 1, circular },
        value: null,
      }))
    ).toThrow()
    expect(db.readForOwner(state.seasonId, state.ownerAccountId)).toEqual(saved)
  })

  it('enforces JSON identity in the database schema as well as in the adapter', () => {
    const path = databasePath()
    const db = store(path)
    const state = createLiveAuthorityFixture()
    db.create(state)
    const raw = new DatabaseSync(path)
    try {
      expect(() =>
        raw
          .prepare('UPDATE live_season_snapshots SET revision = 2 WHERE season_id = ?')
          .run(state.seasonId)
      ).toThrow()
      expect(() =>
        raw
          .prepare('UPDATE live_season_snapshots SET snapshot_json = ? WHERE season_id = ?')
          .run('{invalid', state.seasonId)
      ).toThrow()
      expect(() =>
        raw
          .prepare('UPDATE live_season_snapshots SET snapshot_json = ? WHERE season_id = ?')
          .run('{}', state.seasonId)
      ).toThrow()
    } finally {
      raw.close()
    }
    expect(db.readForOwner(state.seasonId, state.ownerAccountId)).toEqual(state)
  })

  it('rejects memory-only stores and operations after close', () => {
    expect(() => new SqliteLiveStore(':memory:')).toThrow('file path')
    const db = store()
    db.close()
    db.close()
    expect(() => db.readForOwner('season', 'owner')).toThrow('closed')
  })
})

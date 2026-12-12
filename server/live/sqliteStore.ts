import { Buffer } from 'node:buffer'
import { closeSync, mkdirSync, openSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

export interface LiveStoredIdentity {
  seasonId: string
  ownerAccountId: string
  revision: number
}

export type LiveStoreTransactionResult<R> =
  | { found: false }
  | { found: true; changed: boolean; value: R }

export interface LiveSqliteStoreOptions {
  busyTimeoutMs?: number
  maxSnapshotBytes?: number
}

interface SnapshotRow {
  season_id: string
  owner_account_id: string
  revision: number
  snapshot_json: string
}

const MAX_SNAPSHOT_BYTES = 16 * 1024 * 1024
const DEFAULT_SNAPSHOT_BYTES = 4 * 1024 * 1024
const SCHEMA_VERSION = 1

function validId(value: unknown): value is string {
  return (
    typeof value === 'string' && value.length > 0 && value.length <= 128 && value.trim() === value
  )
}

function assertIdentity(value: unknown): asserts value is LiveStoredIdentity {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError('LIVE snapshot must be an object')
  }
  const identity = value as Partial<LiveStoredIdentity>
  if (!validId(identity.seasonId) || !validId(identity.ownerAccountId)) {
    throw new TypeError('LIVE snapshot has invalid ownership identifiers')
  }
  if (!Number.isSafeInteger(identity.revision) || Number(identity.revision) < 0) {
    throw new TypeError('LIVE snapshot revision must be a nonnegative safe integer')
  }
}

/** Validate before stringify so hooks and lossy object conversions never run. */
function assertJsonData(value: unknown): void {
  const pending: unknown[] = [value]
  const seen = new WeakSet<object>()
  const invalid: () => never = () => {
    throw new TypeError('LIVE snapshot contains a non-JSON value')
  }
  while (pending.length > 0) {
    const item = pending.pop()
    if (item === null || typeof item === 'string' || typeof item === 'boolean') continue
    if (typeof item === 'number') {
      if (!Number.isFinite(item)) invalid()
      continue
    }
    if (typeof item !== 'object') invalid()
    if (seen.has(item)) continue
    seen.add(item)
    const length = Array.isArray(item) ? item.length : null
    const prototype: unknown = Object.getPrototypeOf(item)
    if (
      length !== null
        ? prototype !== Array.prototype
        : prototype !== Object.prototype && prototype !== null
    ) {
      invalid()
    }
    // Inspect descriptors instead of reading values, including inherited hooks.
    for (let owner: object | null = item; owner; owner = Object.getPrototypeOf(owner)) {
      const hook = Object.getOwnPropertyDescriptor(owner, 'toJSON')
      if (!hook) continue
      if (!('value' in hook) || typeof hook.value === 'function') invalid()
      break
    }
    let arrayEntries = 0
    for (const key of Reflect.ownKeys(item)) {
      if (typeof key !== 'string') invalid()
      if (length !== null && key === 'length') continue
      const descriptor = Object.getOwnPropertyDescriptor(item, key)!
      if (!('value' in descriptor) || !descriptor.enumerable) invalid()
      if (length !== null) {
        const index = Number(key)
        if (!Number.isSafeInteger(index) || index < 0 || index >= length || String(index) !== key)
          invalid()
        arrayEntries += 1
      }
      // The engine uses absent optional object fields; array omissions are lossy.
      if (descriptor.value !== undefined || length !== null) pending.push(descriptor.value)
    }
    if (length !== null && arrayEntries !== length) invalid()
  }
  // Shared references are valid; JSON.stringify below rejects actual cycles.
}

function freezeJson<T>(value: T): T {
  const pending: unknown[] = [value]
  while (pending.length > 0) {
    const item = pending.pop()
    if (item && typeof item === 'object' && !Object.isFrozen(item)) {
      for (const child of Object.values(item)) pending.push(child)
      Object.freeze(item)
    }
  }
  return value
}

/**
 * File-backed adapter for a controlled Node host with a persistent volume.
 * Requires Node 22.13+ for node:sqlite without a runtime flag. This is not a
 * browser store or a Cloudflare/serverless persistence implementation.
 *
 * Provider requests must happen OUTSIDE transact(). Its callback is synchronous
 * and runs under a SQLite write lock; persist a reservation before dispatching.
 */
export class SqliteLiveStore<T extends LiveStoredIdentity> {
  private readonly database: DatabaseSync
  private readonly maxSnapshotBytes: number
  private closed = false
  private inTransaction = false

  constructor(filePath: string, options: LiveSqliteStoreOptions = {}) {
    if (typeof filePath !== 'string' || !filePath.trim() || filePath === ':memory:') {
      throw new TypeError('LIVE SQLite storage requires a file path')
    }
    const busyTimeoutMs = options.busyTimeoutMs ?? 5_000
    const maxSnapshotBytes = options.maxSnapshotBytes ?? DEFAULT_SNAPSHOT_BYTES
    if (!Number.isSafeInteger(busyTimeoutMs) || busyTimeoutMs < 0 || busyTimeoutMs > 60_000) {
      throw new RangeError('Invalid LIVE SQLite busy timeout')
    }
    if (
      !Number.isSafeInteger(maxSnapshotBytes) ||
      maxSnapshotBytes < 128 ||
      maxSnapshotBytes > MAX_SNAPSHOT_BYTES
    ) {
      throw new RangeError('Invalid LIVE snapshot size limit')
    }
    this.maxSnapshotBytes = maxSnapshotBytes
    mkdirSync(dirname(filePath), { recursive: true, mode: 0o700 })
    // Restrict newly created database files; WAL/SHM inherit the database mode.
    closeSync(openSync(filePath, 'a', 0o600))
    this.database = new DatabaseSync(filePath)
    try {
      this.database.exec(`PRAGMA busy_timeout = ${busyTimeoutMs}`)
      this.database.exec('PRAGMA journal_mode = WAL')
      this.database.exec('PRAGMA synchronous = FULL')
      this.database.exec(`
        CREATE TABLE IF NOT EXISTS live_store_metadata (
          singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
          schema_version INTEGER NOT NULL
        ) STRICT;
        INSERT INTO live_store_metadata (singleton, schema_version)
        VALUES (1, ${SCHEMA_VERSION}) ON CONFLICT(singleton) DO NOTHING;
      `)
      const metadata = this.database
        .prepare('SELECT schema_version FROM live_store_metadata WHERE singleton = 1')
        .get()
      if (metadata?.schema_version !== SCHEMA_VERSION) {
        throw new Error('Unsupported LIVE SQLite schema version')
      }
      this.database.exec(`
        CREATE TABLE IF NOT EXISTS live_season_snapshots (
          season_id TEXT PRIMARY KEY NOT NULL CHECK (length(season_id) BETWEEN 1 AND 128),
          owner_account_id TEXT NOT NULL CHECK (length(owner_account_id) BETWEEN 1 AND 128),
          revision INTEGER NOT NULL CHECK (revision BETWEEN 0 AND 9007199254740991),
          snapshot_json TEXT NOT NULL CHECK (json_valid(snapshot_json))
            CHECK (json_type(snapshot_json) = 'object')
            CHECK (json_type(snapshot_json, '$.seasonId') IS 'text')
            CHECK (json_type(snapshot_json, '$.ownerAccountId') IS 'text')
            CHECK (json_type(snapshot_json, '$.revision') IS 'integer')
            CHECK (json_extract(snapshot_json, '$.seasonId') = season_id)
            CHECK (json_extract(snapshot_json, '$.ownerAccountId') = owner_account_id)
            CHECK (json_extract(snapshot_json, '$.revision') = revision)
            CHECK (length(CAST(snapshot_json AS BLOB)) <= ${MAX_SNAPSHOT_BYTES})
        ) STRICT;
      `)
    } catch (error) {
      this.database.close()
      this.closed = true
      throw error
    }
  }

  private assertAvailable(): void {
    if (this.closed) throw new Error('LIVE SQLite store is closed')
    if (this.inTransaction) throw new Error('Nested LIVE SQLite operations are not allowed')
  }

  private serialize(snapshot: T): string {
    assertJsonData(snapshot)
    assertIdentity(snapshot)
    const serialized = JSON.stringify(snapshot)
    if (
      typeof serialized !== 'string' ||
      Buffer.byteLength(serialized, 'utf8') > this.maxSnapshotBytes
    ) {
      throw new RangeError('LIVE snapshot exceeds the configured size limit')
    }
    const roundTrip: unknown = JSON.parse(serialized)
    assertIdentity(roundTrip)
    if (
      roundTrip.seasonId !== snapshot.seasonId ||
      roundTrip.ownerAccountId !== snapshot.ownerAccountId ||
      roundTrip.revision !== snapshot.revision
    ) {
      throw new TypeError('LIVE snapshot serialization changed its identity')
    }
    return serialized
  }

  private parse(row: SnapshotRow): T {
    if (Buffer.byteLength(row.snapshot_json, 'utf8') > this.maxSnapshotBytes) {
      throw new RangeError('Stored LIVE snapshot exceeds the configured size limit')
    }
    const snapshot: unknown = JSON.parse(row.snapshot_json)
    assertIdentity(snapshot)
    if (
      snapshot.seasonId !== row.season_id ||
      snapshot.ownerAccountId !== row.owner_account_id ||
      snapshot.revision !== row.revision
    ) {
      throw new Error('Stored LIVE snapshot identity does not match its row')
    }
    return snapshot as T
  }

  /** Creation is an internal server operation; clients must never upload a snapshot. */
  create(snapshot: T): boolean {
    this.assertAvailable()
    const json = this.serialize(snapshot)
    const inserted = this.database
      .prepare(
        `
      INSERT INTO live_season_snapshots (season_id, owner_account_id, revision, snapshot_json)
      VALUES (?, ?, ?, ?) ON CONFLICT(season_id) DO NOTHING
    `
      )
      .run(snapshot.seasonId, snapshot.ownerAccountId, snapshot.revision, json)
    return inserted.changes === 1
  }

  /** Returns a detached internal snapshot. Project it before sending anything to a client. */
  readForOwner(seasonId: string, ownerAccountId: string): T | null {
    this.assertAvailable()
    if (!validId(seasonId) || !validId(ownerAccountId)) return null
    const row = this.database
      .prepare(
        `
      SELECT season_id, owner_account_id, revision, snapshot_json
      FROM live_season_snapshots WHERE season_id = ? AND owner_account_id = ?
    `
      )
      .get(seasonId, ownerAccountId) as SnapshotRow | undefined
    return row ? this.parse(row) : null
  }

  transact<R>(
    seasonId: string,
    ownerAccountId: string,
    callback: (current: T) => { next: T; value: R }
  ): LiveStoreTransactionResult<R> {
    this.assertAvailable()
    if (!validId(seasonId) || !validId(ownerAccountId)) return { found: false }
    this.database.exec('BEGIN IMMEDIATE')
    this.inTransaction = true
    try {
      const row = this.database
        .prepare(
          `
        SELECT season_id, owner_account_id, revision, snapshot_json
        FROM live_season_snapshots WHERE season_id = ? AND owner_account_id = ?
      `
        )
        .get(seasonId, ownerAccountId) as SnapshotRow | undefined
      if (!row) {
        this.database.exec('COMMIT')
        return { found: false }
      }
      const current = freezeJson(this.parse(row))
      const transition = callback(current)
      if (transition && typeof (transition as { then?: unknown }).then === 'function') {
        // Consume a possible async rejection, but never let it hold/commit a lock.
        void Promise.resolve(transition).catch(() => undefined)
        throw new TypeError('LIVE SQLite transaction callbacks must be synchronous')
      }
      if (!transition || typeof transition !== 'object' || !Object.hasOwn(transition, 'next')) {
        throw new TypeError('Invalid LIVE SQLite transaction result')
      }
      const next = transition.next
      const json = this.serialize(next)
      if (next.seasonId !== row.season_id || next.ownerAccountId !== row.owner_account_id) {
        throw new Error('LIVE transaction cannot change season identity or ownership')
      }
      const changed = json !== row.snapshot_json
      if (changed) {
        if (next.revision !== row.revision + 1) {
          throw new Error('LIVE transaction must increment the revision exactly once')
        }
        const updated = this.database
          .prepare(
            `
          UPDATE live_season_snapshots SET revision = ?, snapshot_json = ?
          WHERE season_id = ? AND owner_account_id = ? AND revision = ?
        `
          )
          .run(next.revision, json, row.season_id, row.owner_account_id, row.revision)
        if (updated.changes !== 1) throw new Error('LIVE SQLite revision conflict')
      }
      this.database.exec('COMMIT')
      return { found: true, changed, value: transition.value }
    } catch (error) {
      this.database.exec('ROLLBACK')
      throw error
    } finally {
      this.inTransaction = false
    }
  }

  close(): void {
    if (this.closed) return
    if (this.inTransaction) throw new Error('Cannot close LIVE SQLite during a transaction')
    this.database.close()
    this.closed = true
  }
}

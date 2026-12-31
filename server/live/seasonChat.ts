import { boundedJson, fingerprint } from './seasonChatWire'
import { prepareLiveGroupSponsorship } from './liveGroupSponsorship'
import {
  localSeasonGreeting,
  localSeasonModelRequest,
  localSeasonModelResult,
  localSeasonReply,
  type LocalSeasonModel,
} from './localSeasonDialogue'
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { closeSync, mkdirSync, openSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
export { createLiveTesterAuth } from './testerAuth'
import {
  getLiveSeasonContextKey,
  isLiveSeasonChatPhase,
  LIVE_SEASON_TEST_POLICY,
  type LiveSeasonChatRequest,
  type LiveSeasonChatResponse,
  type LiveSeasonConfessionalRequest,
  type LiveSeasonConfessionalResponse,
  type LiveSeasonMessage,
  type LiveSeasonProvider,
  type LiveSeasonReplyReceipt,
  type LiveSeasonStatus,
} from '../../src/live/season/protocol'
import {
  createLiveBudget,
  LIVE_BUDGET_POLICY,
  markLiveBudgetUncertain,
  reserveLiveBudget,
  settleLiveBudget,
  summarizeLiveBudget,
  type LiveBudgetState,
} from '../../src/live/budget'
import {
  isPreviewChatProvider,
  LIVE_PREVIEW_CHAT_PROVIDERS,
  previewChatProviderRequest,
  previewChatProviderResult,
  validPreviewChatKey,
} from './previewChatProviders'
import {
  buildLiveConfessionalInput,
  buildLiveSeasonChatInput,
  getGroundedLiveDialogueText,
  isLiveSeasonDay,
  isLiveSeasonId,
  parseLiveConfessionalReply,
  parseLiveConfessionalRequest,
  parseLiveSeasonChatRequest,
  resolveLiveSeasonReply,
  LIVE_CONFESSIONAL_REPLY_SCHEMA,
  LIVE_SEASON_REPLY_SCHEMA,
} from './seasonChatContext'

const COOKIE = 'big_eye_live_season'
const CSRF = 'X-Live-CSRF'
const LIMIT = LIVE_SEASON_TEST_POLICY

function sessionCookie(name: string, token: string): string {
  return `${name}=${token}; Path=/live-season; HttpOnly; SameSite=Strict; Max-Age=31536000`
}
interface Session {
  owner_id: string
  csrf_token: string
  provider: LiveSeasonProvider
}
interface Season {
  season_id: string
  owner_id: string
  budget_json: string
}
type LiveSeasonTurn = LiveSeasonChatRequest | LiveSeasonConfessionalRequest

interface RequestRow {
  season_id: string
  request_id: string
  fingerprint: string
  kind: LiveSeasonTurn['kind']
  day: number
  created_at: number
  state: 'pending' | 'uncertain' | 'settled'
  committed: number
  outcome_json: string | null
}
interface Outcome {
  status: 'ok' | 'fallback'
  reason?: string
  receipt?: LiveSeasonReplyReceipt
  confessionalReply?: string
}

function response(value: unknown, code = 200, cookie?: string): Response {
  return new Response(JSON.stringify(value), {
    status: code,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...(cookie ? { 'Set-Cookie': cookie } : {}),
    },
  })
}

function exact(value: unknown, keys: string[]): value is Record<string, unknown> {
  return (
    !!value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.keys(value).length === keys.length &&
    keys.every((key) => Object.hasOwn(value, key))
  )
}

/**
 * Opt-in playtest. Redux supplies a validated, bounded projection and the service
 * owns credentials, chat receipts and money.
 */
export function createLiveSeasonChat(options: {
  databasePath: string
  fetchImpl?: typeof fetch
  timeoutMs?: number
  credentialProtection?: { seal: (key: string) => string; unseal: (ciphertext: string) => string }
  localRecovery?: { code: string; expiresAt: number }
  managedGeminiKey?: string
  localModel?: LocalSeasonModel
  authenticateTester?: (request: Request) => Promise<string | null>
}) {
  const timeoutMs = options.timeoutMs ?? 20_000
  if (!options.databasePath?.trim() || options.databasePath === ':memory:')
    throw new Error('Persistent local chat path required')
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 30_000)
    throw new Error('Invalid chat timeout')
  const { managedGeminiKey, authenticateTester, localModel } = options
  const reservation = localModel ? 0 : LIMIT.reservationMicroEur
  if (
    localModel &&
    (managedGeminiKey ||
      authenticateTester ||
      !localModel.name.trim() ||
      !Number.isInteger(localModel.port) ||
      localModel.port < 1024 ||
      localModel.port > 65535)
  )
    throw new Error('Invalid loopback LIVE model configuration')
  if (
    (managedGeminiKey !== undefined && !validPreviewChatKey('gemini', managedGeminiKey)) ||
    (authenticateTester && !managedGeminiKey)
  )
    throw new Error('Invalid or missing managed LIVE Gemini credential')
  mkdirSync(dirname(options.databasePath), { recursive: true, mode: 0o700 })
  closeSync(openSync(options.databasePath, 'a', 0o600))
  const db = new DatabaseSync(options.databasePath)
  const fetchImpl = options.fetchImpl ?? fetch
  const protection = options.credentialProtection
  const failedRestores = new Set<string>()
  let localRecovery = options.localRecovery
  let recoveryWindow = { expires: 0, attempts: 0 }
  let closed = false
  let managedKeyRejected = false
  const credentials = new Map<
    string,
    { provider: LiveSeasonProvider; key: string; verified: boolean; remembered: boolean }
  >()
  const pending = new Map<string, Promise<Outcome>>()
  const controllers = new Set<AbortController>()
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS live_season_chat_meta(name TEXT PRIMARY KEY,value TEXT NOT NULL) STRICT;
    INSERT INTO live_season_chat_meta(name,value) VALUES('schema','2') ON CONFLICT(name) DO NOTHING;
    CREATE TABLE IF NOT EXISTS live_season_chat_sessions(token_hash TEXT PRIMARY KEY,owner_id TEXT UNIQUE NOT NULL,csrf_token TEXT NOT NULL,provider TEXT NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS live_season_chat_credentials(owner_id TEXT PRIMARY KEY,provider TEXT NOT NULL,ciphertext TEXT NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS live_season_chat_runs(season_id TEXT PRIMARY KEY,owner_id TEXT NOT NULL,budget_json TEXT NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS live_season_chat_requests(
      season_id TEXT NOT NULL,request_id TEXT NOT NULL,fingerprint TEXT NOT NULL,kind TEXT NOT NULL,day INTEGER NOT NULL,
      created_at INTEGER NOT NULL,state TEXT NOT NULL,committed INTEGER NOT NULL,outcome_json TEXT,
      PRIMARY KEY(season_id,request_id)) STRICT;
    CREATE TABLE IF NOT EXISTS live_season_chat_messages(
      sequence INTEGER PRIMARY KEY AUTOINCREMENT,season_id TEXT NOT NULL,request_id TEXT NOT NULL,target_id TEXT NOT NULL,
      role TEXT NOT NULL,text TEXT NOT NULL,day INTEGER NOT NULL,phase TEXT NOT NULL,kind TEXT NOT NULL,
      alliance_id TEXT,audience_json TEXT,
      UNIQUE(season_id,request_id,role)) STRICT;
    CREATE INDEX IF NOT EXISTS live_season_chat_rate ON live_season_chat_requests(created_at);
  `)
  const schema = db
    .prepare("SELECT value FROM live_season_chat_meta WHERE name='schema'")
    .get()?.value
  if (schema !== '1' && schema !== '2') {
    db.close()
    throw new Error('Unsupported chat database schema')
  }
  if (schema === '1') {
    transaction(() => {
      const columns = db
        .prepare('PRAGMA table_info(live_season_chat_messages)')
        .all()
        .map((row) => row.name)
      if (!columns.includes('alliance_id'))
        db.exec('ALTER TABLE live_season_chat_messages ADD COLUMN alliance_id TEXT')
      if (!columns.includes('audience_json'))
        db.exec('ALTER TABLE live_season_chat_messages ADD COLUMN audience_json TEXT')
      db.prepare("UPDATE live_season_chat_meta SET value='2' WHERE name='schema'").run()
    })
  }

  function transaction<T>(work: () => T): T {
    db.exec('BEGIN IMMEDIATE')
    try {
      const value = work()
      db.exec('COMMIT')
      return value
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }
  function meta(name: string): number {
    return Number(
      db.prepare('SELECT value FROM live_season_chat_meta WHERE name=?').get(name)?.value ?? 0
    )
  }
  function setMeta(name: string, value: number) {
    db.prepare(
      'INSERT INTO live_season_chat_meta(name,value) VALUES(?,?) ON CONFLICT(name) DO UPDATE SET value=excluded.value'
    ).run(name, String(value))
  }
  function seasonFor(session: Session, seasonId: string): Season {
    let season = db
      .prepare('SELECT * FROM live_season_chat_runs WHERE season_id=?')
      .get(seasonId) as Season | undefined
    if (season && season.owner_id !== session.owner_id) throw new Error('season_owner_mismatch')
    if (!season) {
      if (
        Number(
          db
            .prepare('SELECT COUNT(*) AS n FROM live_season_chat_runs WHERE owner_id=?')
            .get(session.owner_id)?.n
        ) >= 512
      )
        throw new Error('season_limit')
      db.prepare('INSERT INTO live_season_chat_runs VALUES(?,?,?)').run(
        seasonId,
        session.owner_id,
        JSON.stringify(createLiveBudget())
      )
      season = {
        season_id: seasonId,
        owner_id: session.owner_id,
        budget_json: JSON.stringify(createLiveBudget()),
      }
    }
    return season
  }
  function budget(seasonId: string): LiveBudgetState {
    const row = db
      .prepare('SELECT budget_json FROM live_season_chat_runs WHERE season_id=?')
      .get(seasonId)
    if (!row) throw new Error('Missing chat season')
    return JSON.parse(String(row.budget_json)) as LiveBudgetState
  }
  function saveBudget(seasonId: string, value: LiveBudgetState) {
    db.prepare('UPDATE live_season_chat_runs SET budget_json=? WHERE season_id=?').run(
      JSON.stringify(value),
      seasonId
    )
  }
  function globalCommitted(): number {
    return Number(
      db.prepare('SELECT COALESCE(SUM(committed),0) AS n FROM live_season_chat_requests').get()
        ?.n ?? 0
    )
  }
  function history(seasonId: string, targetId?: string): LiveSeasonMessage[] {
    const sql =
      `SELECT m.request_id,m.target_id,m.role,m.text,m.day,m.phase,m.kind,m.alliance_id,m.audience_json,r.created_at
       FROM live_season_chat_messages m LEFT JOIN live_season_chat_requests r
       ON r.season_id=m.season_id AND r.request_id=m.request_id WHERE m.season_id=?` +
      (targetId ? ' AND m.target_id=?' : '') +
      ' ORDER BY m.sequence'
    const found = targetId ? db.prepare(sql).all(seasonId, targetId) : db.prepare(sql).all(seasonId)
    return found.map((row) => ({
      id: `${String(row.request_id)}:${String(row.role)}`,
      requestId: String(row.request_id),
      targetId: String(row.target_id),
      role: row.role as 'user' | 'assistant',
      text: String(row.text),
      day: Number(row.day),
      phase: String(row.phase),
      kind: row.kind as 'chat' | 'initiative',
      ...(typeof row.created_at === 'number' ? { createdAt: row.created_at } : {}),
      ...(row.alliance_id
        ? {
            allianceId: String(row.alliance_id),
            audienceIds: row.audience_json
              ? (JSON.parse(String(row.audience_json)) as string[])
              : [],
          }
        : {}),
    }))
  }
  function counts(seasonId: string, day: number) {
    const total = Number(
      db
        .prepare('SELECT COUNT(*) AS n FROM live_season_chat_requests WHERE season_id=?')
        .get(seasonId)?.n ?? 0
    )
    const delivered = Number(
      db
        .prepare(
          `SELECT
            (SELECT COUNT(*) FROM live_season_chat_messages WHERE season_id=? AND day=? AND role='assistant' AND kind='chat') +
            (SELECT COUNT(*) FROM live_season_chat_requests WHERE season_id=? AND day=? AND kind='confessional' AND state='settled' AND json_extract(outcome_json, '$.status')='ok') AS n`
        )
        .get(seasonId, day, seasonId, day)?.n ?? 0
    )
    const reserved = Number(
      db
        .prepare(
          "SELECT COUNT(*) AS n FROM live_season_chat_requests WHERE season_id=? AND day=? AND state='pending' AND kind IN ('chat', 'confessional')"
        )
        .get(seasonId, day)?.n ?? 0
    )
    const initiatives = Number(
      db
        .prepare(
          "SELECT COUNT(*) AS n FROM live_season_chat_requests WHERE season_id=? AND day=? AND kind='initiative'"
        )
        .get(seasonId, day)?.n ?? 0
    )
    const confessionalCommitted = Number(
      db
        .prepare(
          "SELECT COUNT(*) AS n FROM live_season_chat_requests WHERE season_id=? AND day=? AND kind='confessional' AND (state='pending' OR (state='settled' AND json_extract(outcome_json, '$.status')='ok'))"
        )
        .get(seasonId, day)?.n ?? 0
    )
    return { total, delivered, reserved, initiatives, confessionalCommitted }
  }
  function cooldown(): number {
    const now = Date.now()
    const rows = db
      .prepare(
        'SELECT created_at FROM live_season_chat_requests WHERE created_at>? ORDER BY created_at'
      )
      .all(now - 60_000)
    return Math.max(
      meta('cooldown'),
      rows.length >= LIMIT.requestsPerMinute
        ? Number(rows[rows.length - LIMIT.requestsPerMinute].created_at) + 60_000
        : 0
    )
  }
  function ownerPending(session: Session): boolean {
    return Boolean(
      db
        .prepare(
          "SELECT 1 FROM live_season_chat_requests q JOIN live_season_chat_runs r ON r.season_id=q.season_id WHERE r.owner_id=? AND q.state='pending' LIMIT 1"
        )
        .get(session.owner_id)
    )
  }
  function restoreCredential(session: Session) {
    if (localModel) return
    if (managedGeminiKey) {
      if (!credentials.has(session.owner_id))
        credentials.set(session.owner_id, {
          provider: 'gemini',
          key: managedGeminiKey,
          verified: false,
          remembered: false,
        })
      return
    }
    if (!protection || credentials.has(session.owner_id) || failedRestores.has(session.owner_id))
      return
    const saved = db
      .prepare('SELECT provider,ciphertext FROM live_season_chat_credentials WHERE owner_id=?')
      .get(session.owner_id)
    if (!saved) return
    try {
      if (!isPreviewChatProvider(saved.provider) || typeof saved.ciphertext !== 'string')
        throw new Error('Invalid stored credential')
      const key = protection.unseal(saved.ciphertext)
      if (!validPreviewChatKey(saved.provider, key)) throw new Error('Invalid stored credential')
      credentials.set(session.owner_id, {
        provider: saved.provider,
        key,
        verified: false,
        remembered: true,
      })
    } catch {
      failedRestores.add(session.owner_id)
    }
  }
  function forgetCredential(ownerId: string) {
    db.prepare('DELETE FROM live_season_chat_credentials WHERE owner_id=?').run(ownerId)
    credentials.delete(ownerId)
    failedRestores.delete(ownerId)
  }

  function unavailable(
    session: Session,
    seasonId: string,
    day: number,
    kind: LiveSeasonTurn['kind'] = 'chat'
  ): string | undefined {
    if (managedKeyRejected) return 'provider_auth_error'
    if (!localModel && !credentials.has(session.owner_id)) return 'provider_unconfigured'
    const summary = summarizeLiveBudget(budget(seasonId))
    if (meta('frozen') || summary.frozen) return 'accounting_frozen'
    if (ownerPending(session)) return 'chat_in_flight'
    if (cooldown() > Date.now()) return 'rate_limited'
    const count = counts(seasonId, day)
    if (count.total >= LIMIT.seasonRequests) return 'season_limit'
    if (kind !== 'initiative' && count.delivered + count.reserved >= LIMIT.dailyReplies)
      return 'daily_limit'
    if (kind === 'confessional' && count.confessionalCommitted >= LIMIT.dailyConfessionalReplies)
      return 'confessional_daily_limit'
    if (kind === 'initiative' && count.initiatives >= LIMIT.dailyInitiatives)
      return 'initiative_limit'
    if (localModel) return kind === 'initiative' ? 'initiative_limit' : undefined
    if (globalCommitted() + LIMIT.reservationMicroEur > LIMIT.globalLimitMicroEur)
      return 'global_budget_limit'
    const pool = kind === 'initiative' ? 'npc' : 'chat'
    if (
      summary.total.committedMicroEur + LIMIT.reservationMicroEur >
        LIVE_BUDGET_POLICY.aiLimitMicroEur ||
      summary.pools[pool].committedMicroEur + LIMIT.reservationMicroEur >
        LIVE_BUDGET_POLICY.pools[pool]
    )
      return 'season_budget_limit'
    return undefined
  }
  function status(session: Session, seasonId: string, day: number): LiveSeasonStatus {
    seasonFor(session, seasonId)
    const count = counts(seasonId, day)
    const key = credentials.get(session.owner_id)
    const reason = unavailable(session, seasonId, day)
    const until = cooldown()
    return {
      seasonId,
      csrfToken: session.csrf_token,
      available: !reason,
      directedConversationMoves: true,
      publishedResultsVersion: 1,
      expansionRulesVersion: 1,
      ...(reason ? { reason } : {}),
      provider: localModel ? 'local' : (key?.provider ?? session.provider),
      model:
        localModel?.name ?? LIVE_PREVIEW_CHAT_PROVIDERS[key?.provider ?? session.provider].model,
      configured: Boolean(localModel || key),
      ...(managedGeminiKey || localModel ? { managedConnection: true } : {}),
      verified: key?.verified ?? false,
      ...(protection && !managedGeminiKey
        ? { credentialStorageAvailable: true, credentialRemembered: key?.remembered ?? false }
        : {}),
      messages: history(seasonId),
      limit: {
        dailyReplies: LIMIT.dailyReplies,
        deliveredReplies: count.delivered,
        remainingReplies: Math.max(0, LIMIT.dailyReplies - count.delivered - count.reserved),
        confessionalPower: {
          daily: LIMIT.dailyConfessionalReplies,
          remaining: Math.max(
            0,
            Math.min(
              LIMIT.dailyConfessionalReplies - count.confessionalCommitted,
              LIMIT.dailyReplies - count.delivered - count.reserved,
              LIMIT.seasonRequests - count.total
            )
          ),
        },
        seasonRequests: count.total,
        seasonRequestLimit: LIMIT.seasonRequests,
        committedMicroEur: summarizeLiveBudget(budget(seasonId)).total.committedMicroEur,
        seasonLimitMicroEur: LIVE_BUDGET_POLICY.aiLimitMicroEur,
        globalCommittedMicroEur: globalCommitted(),
        globalLimitMicroEur: LIMIT.globalLimitMicroEur,
      },
      ...(until > Date.now() ? { cooldownUntil: until } : {}),
    }
  }
  function rowFor(seasonId: string, requestId: string): RequestRow | undefined {
    return db
      .prepare('SELECT * FROM live_season_chat_requests WHERE season_id=? AND request_id=?')
      .get(seasonId, requestId) as RequestRow | undefined
  }
  function storeOutcome(
    seasonId: string,
    requestId: string,
    state: RequestRow['state'],
    cost: number,
    outcome: Outcome
  ) {
    db.prepare(
      'UPDATE live_season_chat_requests SET state=?,committed=?,outcome_json=? WHERE season_id=? AND request_id=?'
    ).run(state, cost, JSON.stringify(outcome), seasonId, requestId)
  }
  function uncertain(
    seasonId: string,
    requestId: string,
    reason = 'provider_result_unknown'
  ): Outcome {
    const outcome: Outcome = { status: 'fallback', reason }
    if (closed) return outcome
    return transaction(() => {
      const row = rowFor(seasonId, requestId)
      if (!row) throw new Error('Missing request')
      if (row.outcome_json) return JSON.parse(row.outcome_json) as Outcome
      if (row.committed > 0) {
        const updated = markLiveBudgetUncertain(budget(seasonId), requestId)
        if (updated.status === 'denied') throw new Error('Invalid uncertain reservation')
        saveBudget(seasonId, updated.state)
      }
      storeOutcome(seasonId, requestId, 'uncertain', row.committed, outcome)
      return outcome
    })
  }
  // Never replay a previous process's unconfirmed provider work after restart.
  for (const row of db
    .prepare("SELECT season_id,request_id FROM live_season_chat_requests WHERE state='pending'")
    .all())
    uncertain(String(row.season_id), String(row.request_id))

  async function dispatch(
    session: Session,
    request: LiveSeasonTurn,
    prompt: { instructions: string; input: string },
    provider: LiveSeasonProvider,
    key: string,
    previousMessages: LiveSeasonMessage[]
  ): Promise<Outcome> {
    const controller = new AbortController()
    controllers.add(controller)
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      const scriptedReply =
        (request.kind === 'chat'
          ? (prepareLiveGroupSponsorship(request, previousMessages)?.text ??
            getGroundedLiveDialogueText(request, previousMessages))
          : undefined) ?? (localModel ? localSeasonGreeting(request) : undefined)
      const result = scriptedReply
        ? null
        : await Promise.race([
            (async () => {
              const wire = localModel
                ? localSeasonModelRequest(localModel, request, prompt)
                : previewChatProviderRequest(
                    provider,
                    key,
                    prompt,
                    LIMIT.maxOutputTokens,
                    request.kind === 'confessional'
                      ? LIVE_CONFESSIONAL_REPLY_SCHEMA
                      : LIVE_SEASON_REPLY_SCHEMA
                  )
              const received = await fetchImpl(wire.endpoint, {
                ...wire.init,
                redirect: 'error',
                signal: controller.signal,
              })
              const retry = received.headers.get('retry-after')
              const retrySeconds = retry && /^\d+$/.test(retry) ? Number(retry) : 0
              return {
                ok: received.ok,
                status: received.status,
                data: await boundedJson(received, 131_072),
                retrySeconds,
              }
            })(),
            new Promise<never>((_, reject) => {
              timer = setTimeout(() => {
                controller.abort()
                reject(new Error('Provider deadline'))
              }, timeoutMs)
            }),
          ])
      if (closed) return { status: 'fallback', reason: 'provider_result_unknown' }
      const parsed = result
        ? localModel
          ? localSeasonModelResult(request, result)
          : previewChatProviderResult(provider, result)
        : { costMicroEur: 0, reply: localSeasonReply(request, scriptedReply!) }
      if (parsed.invalidateKey) {
        if (managedGeminiKey) managedKeyRejected = true
        else forgetCredential(session.owner_id)
      }
      if (result?.status === 429)
        setMeta(
          'cooldown',
          Math.max(
            meta('cooldown'),
            Date.now() + Math.min(3600, Math.max(60, result.retrySeconds)) * 1000
          )
        )
      if (parsed.costMicroEur === null)
        return uncertain(
          request.context.seasonId,
          request.requestId,
          parsed.reason ?? 'provider_result_unknown'
        )
      const confessionalReply =
        request.kind === 'confessional' && parsed.reply
          ? parseLiveConfessionalReply(parsed.reply)
          : null
      const preparedReply =
        request.kind === 'confessional'
          ? null
          : resolveLiveSeasonReply(request, parsed.reply, previousMessages)
      const reply = preparedReply?.unavailableMove ? null : preparedReply
      return transaction(() => {
        const c = request.context
        const row = rowFor(c.seasonId, request.requestId)
        if (!row) throw new Error('Missing provider request')
        const deliver =
          Boolean(reply || confessionalReply) && !parsed.reason && row.state === 'pending'
        if (row.committed > 0) {
          const settled = settleLiveBudget(budget(c.seasonId), {
            requestId: request.requestId,
            actualCostMicroEur: parsed.costMicroEur!,
            outcome: deliver ? 'delivered' : 'failed',
          })
          if (settled.status === 'denied') throw new Error('Invalid provider settlement')
          saveBudget(c.seasonId, settled.state)
          if (settled.status === 'overrun') setMeta('frozen', 1)
        }
        let outcome: Outcome = {
          status: 'fallback',
          reason:
            parsed.reason ??
            (preparedReply?.unavailableMove
              ? 'conversation_move_unavailable'
              : reply || confessionalReply
                ? 'provider_result_unknown'
                : 'provider_result_incomplete'),
        }
        if (deliver && confessionalReply) outcome = { status: 'ok', confessionalReply }
        if (deliver && request.kind !== 'confessional' && reply) {
          const c = request.context
          const receipt: LiveSeasonReplyReceipt = {
            requestId: request.requestId,
            seasonId: c.seasonId,
            day: c.day,
            phase: c.phase,
            targetId: c.actor.id,
            contextKey: getLiveSeasonContextKey(c),
            kind: request.kind,
            text: reply.text,
            effect: reply.effect,
            ...(reply.disclosedNomineeIds
              ? { disclosedNomineeIds: reply.disclosedNomineeIds }
              : {}),
            ...(reply.intent ? { intent: reply.intent } : {}),
            ...(c.alliance
              ? { allianceId: c.alliance.id, audienceIds: [...c.alliance.memberIds] }
              : {}),
          }
          const insert = db.prepare(
            'INSERT INTO live_season_chat_messages(season_id,request_id,target_id,role,text,day,phase,kind,alliance_id,audience_json) VALUES(?,?,?,?,?,?,?,?,?,?)'
          )
          if (request.kind === 'chat')
            insert.run(
              c.seasonId,
              request.requestId,
              c.actor.id,
              'user',
              request.text,
              c.day,
              c.phase,
              request.kind,
              c.alliance?.id ?? null,
              c.alliance ? JSON.stringify(c.alliance.memberIds) : null
            )
          insert.run(
            c.seasonId,
            request.requestId,
            c.actor.id,
            'assistant',
            reply.text,
            c.day,
            c.phase,
            request.kind,
            c.alliance?.id ?? null,
            c.alliance ? JSON.stringify(c.alliance.memberIds) : null
          )
          outcome = { status: 'ok', receipt }
        }
        if (deliver && result) {
          const configured = credentials.get(session.owner_id)
          if (configured && configured.key === key && configured.provider === provider)
            configured.verified = true
        }
        storeOutcome(c.seasonId, request.requestId, 'settled', parsed.costMicroEur!, outcome)
        if (globalCommitted() > LIMIT.globalLimitMicroEur) setMeta('frozen', 1)
        return outcome
      })
    } catch {
      return uncertain(request.context.seasonId, request.requestId)
    } finally {
      if (timer !== undefined) clearTimeout(timer)
      controllers.delete(controller)
    }
  }

  function render(session: Session, request: LiveSeasonTurn, outcome: Outcome) {
    const result: LiveSeasonChatResponse | LiveSeasonConfessionalResponse = {
      ...outcome,
      chat: status(session, request.context.seasonId, request.context.day),
    }
    return response(result)
  }
  async function send(
    session: Session,
    request: LiveSeasonTurn,
    checkOnly = false
  ): Promise<Response> {
    const c = request.context
    seasonFor(session, c.seasonId)
    const digest = fingerprint(request)
    const previous = rowFor(c.seasonId, request.requestId)
    const pendingKey = JSON.stringify([c.seasonId, request.requestId])
    const reject = (reason: string, code = 409) =>
      response({ status: 'rejected', reason, chat: status(session, c.seasonId, c.day) }, code)
    if (previous) {
      if (previous.fingerprint !== digest) return reject('idempotency_conflict')
      const existing = pending.get(pendingKey)
      if (existing && !checkOnly) return render(session, request, await existing)
      if (previous.outcome_json)
        return render(session, request, JSON.parse(previous.outcome_json) as Outcome)
      return reject('chat_in_flight')
    }
    if (checkOnly) return reject('request_not_received', 404)
    let previousMessages: LiveSeasonMessage[] = []
    if (request.kind !== 'confessional') {
      const social = request.context
      if (!social.humanActive || social.gameOver || !social.activeIds.includes(social.humanId))
        return reject('invalid_actor')
      if (!social.activeIds.includes(social.actor.id) || social.actor.id === social.humanId)
        return reject('invalid_target', 422)
      if (social.socialAvailable === false || !isLiveSeasonChatPhase(social.phase))
        return reject('closed_window')
      previousMessages = history(social.seasonId, social.alliance ? undefined : social.actor.id)
    }
    let prompt: { instructions: string; input: string }
    try {
      // At the configured rates 24 KB can exceed the 20k-microEUR hold for
      // OpenAI's worst-case token/byte ratio; 16 KB leaves output/overhead room.
      // Structured-output schema is provider input too, so share that same
      // existing ceiling rather than adding schema tokens above the reservation.
      const inputBudget =
        (credentials.get(session.owner_id)?.provider ?? session.provider) === 'openai'
          ? 16_000
          : LIMIT.maxInputBytes
      const schemaBytes = Buffer.byteLength(
        JSON.stringify(
          request.kind === 'confessional'
            ? LIVE_CONFESSIONAL_REPLY_SCHEMA
            : LIVE_SEASON_REPLY_SCHEMA
        ),
        'utf8'
      )
      prompt =
        request.kind === 'confessional'
          ? buildLiveConfessionalInput(request)
          : buildLiveSeasonChatInput(request, previousMessages, inputBudget - schemaBytes)
      if (
        request.kind === 'confessional' &&
        Buffer.byteLength(JSON.stringify(prompt), 'utf8') + schemaBytes > inputBudget
      )
        return reject('context_limit', 422)
    } catch {
      return reject('context_limit', 422)
    }
    const denial = transaction(() => {
      const reason = unavailable(session, c.seasonId, c.day, request.kind)
      if (reason) return reason
      if (reservation > 0) {
        const reserved = reserveLiveBudget(budget(c.seasonId), {
          requestId: request.requestId,
          purpose: request.kind === 'initiative' ? 'npc' : 'chat',
          maxCostMicroEur: reservation,
        })
        if (reserved.status !== 'reserved') return 'budget_unavailable'
        saveBudget(c.seasonId, reserved.state)
      }
      db.prepare('INSERT INTO live_season_chat_requests VALUES(?,?,?,?,?,?,?,?,NULL)').run(
        c.seasonId,
        request.requestId,
        digest,
        request.kind,
        c.day,
        Date.now(),
        'pending',
        reservation
      )
      return undefined
    })
    if (denial) return reject(denial)
    const key = credentials.get(session.owner_id)
    const work = dispatch(
      session,
      request,
      prompt,
      key?.provider ?? session.provider,
      key?.key ?? '',
      previousMessages
    ).finally(() => pending.delete(pendingKey))
    pending.set(pendingKey, work)
    return render(session, request, await work)
  }

  async function handle(request: Request): Promise<Response> {
    if (closed) return response({ status: 'rejected', reason: 'service_unavailable' }, 503)
    try {
      const url = new URL(request.url)
      const origin = request.headers.get('origin')
      if (
        !authenticateTester &&
        (url.protocol !== 'http:' ||
          !['localhost', '127.0.0.1'].includes(url.hostname) ||
          url.username ||
          url.password ||
          (origin !== null && origin !== url.origin) ||
          request.headers.get('sec-fetch-site') === 'cross-site' ||
          (request.headers.has('host') && request.headers.get('host') !== url.host))
      )
        return response({ status: 'rejected', reason: 'invalid_origin' }, 403)
      const managedAccess = url.pathname === '/live-season/access'
      const credentialRoute = [
        '/live-season/configure',
        '/live-season/reconnect',
        '/live-season/disconnect',
      ].includes(url.pathname)
      if (
        ((managedGeminiKey || localModel) && credentialRoute) ||
        (managedAccess && !authenticateTester)
      )
        return response({ status: 'rejected', reason: 'not_found' }, 404)
      const isGet = url.pathname === '/live-season/session'
      if (
        ![
          '/live-season/session',
          '/live-season/configure',
          '/live-season/reconnect',
          '/live-season/disconnect',
          '/live-season/chat',
          '/live-season/check-reply',
          '/live-season/confessional',
          '/live-season/access',
        ].includes(url.pathname)
      )
        return response({ status: 'rejected', reason: 'not_found' }, 404)
      if (request.method !== (isGet || managedAccess ? 'GET' : 'POST'))
        return response({ status: 'rejected', reason: 'method_not_allowed' }, 405)
      const testerId = authenticateTester ? await authenticateTester(request) : null
      if (authenticateTester && !testerId)
        return response({ status: 'rejected', reason: 'tester_access_required' }, 401)
      if (managedAccess) return response({ available: true })
      // Browsers share cookies across ports; distinct names prevent parallel previews
      // from overwriting one another. Existing valid sessions migrate on the first GET.
      const cookieName = COOKIE + '_' + (url.port || '80')
      const cookies = request.headers
        .get('cookie')
        ?.split(';')
        .map((part) => part.trim())
      const cookieValue = (name: string) =>
        cookies?.find((part) => part.startsWith(name + '='))?.slice(name.length + 1)
      const currentCookie = testerId ? undefined : cookieValue(cookieName)
      const rawCookie = testerId ? undefined : (currentCookie ?? cookieValue(COOKIE))
      let session: Session | undefined = testerId
        ? { owner_id: `tester:${testerId}`, csrf_token: 'bearer', provider: 'gemini' }
        : rawCookie && /^[a-f0-9]{64}$/.test(rawCookie)
          ? (db
              .prepare(
                'SELECT owner_id,csrf_token,provider FROM live_season_chat_sessions WHERE token_hash=?'
              )
              .get(createHash('sha256').update(rawCookie).digest('hex')) as Session | undefined)
          : undefined
      if (isGet) {
        if (
          [...url.searchParams.keys()].some((key) => !['seasonId', 'day'].includes(key)) ||
          url.searchParams.getAll('seasonId').length !== 1 ||
          url.searchParams.getAll('day').length !== 1
        )
          return response({ status: 'rejected', reason: 'invalid_command' }, 422)
        const seasonId = url.searchParams.get('seasonId')
        const rawDay = url.searchParams.get('day') ?? ''
        const day = Number(rawDay)
        if (!isLiveSeasonId(seasonId) || !/^\d+$/.test(rawDay) || !isLiveSeasonDay(day))
          return response({ status: 'rejected', reason: 'invalid_command' }, 422)
        const owner = db
          .prepare('SELECT owner_id FROM live_season_chat_runs WHERE season_id=?')
          .get(seasonId)
        if (owner && owner.owner_id !== session?.owner_id)
          return response({ status: 'rejected', reason: 'invalid_session' }, 403)
        let cookie =
          session && rawCookie && !currentCookie ? sessionCookie(cookieName, rawCookie) : undefined
        if (!session) {
          if (
            Number(db.prepare('SELECT COUNT(*) AS n FROM live_season_chat_sessions').get()?.n) >=
            128
          )
            return response({ status: 'rejected', reason: 'session_limit' }, 503)
          const token = randomBytes(32).toString('hex')
          session = {
            owner_id: randomBytes(32).toString('hex'),
            csrf_token: randomBytes(32).toString('hex'),
            provider: 'gemini',
          }
          db.prepare('INSERT INTO live_season_chat_sessions VALUES(?,?,?,?)').run(
            createHash('sha256').update(token).digest('hex'),
            session.owner_id,
            session.csrf_token,
            session.provider
          )
          cookie = sessionCookie(cookieName, token)
        }
        restoreCredential(session)
        return response(status(session, seasonId, day), 200, cookie)
      }
      if (url.search) return response({ status: 'rejected', reason: 'not_found' }, 404)
      const isRecovery = url.pathname === '/live-season/reconnect'
      if (isRecovery) {
        if (origin !== url.origin)
          return response({ status: 'rejected', reason: 'invalid_origin' }, 403)
      } else {
        if (!session) return response({ status: 'rejected', reason: 'invalid_session' }, 401)
        if (!testerId && request.headers.get(CSRF) !== session.csrf_token)
          return response({ status: 'rejected', reason: 'invalid_csrf' }, 403)
      }
      if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json'))
        return response({ status: 'rejected', reason: 'invalid_content_type' }, 415)
      let body: unknown
      try {
        body = await boundedJson(request, LIMIT.maxRequestBytes)
      } catch {
        return response({ status: 'rejected', reason: 'invalid_command' }, 422)
      }
      if (isRecovery) {
        if (
          (!exact(body, ['seasonId', 'provider', 'apiKey']) &&
            !exact(body, ['seasonId', 'provider', 'apiKey', 'recoveryCode'])) ||
          !isLiveSeasonId(body.seasonId) ||
          !isPreviewChatProvider(body.provider) ||
          !validPreviewChatKey(body.provider, body.apiKey)
        )
          return response({ status: 'rejected', reason: 'invalid_api_key' }, 422)
        if (Date.now() >= recoveryWindow.expires)
          recoveryWindow = { expires: Date.now() + 60_000, attempts: 0 }
        if (recoveryWindow.attempts >= 6)
          return response({ status: 'rejected', reason: 'rate_limited' }, 429)
        recoveryWindow.attempts += 1
        const digest = (value: string) => createHash('sha256').update(value).digest()
        const useLocalRecovery = Object.hasOwn(body, 'recoveryCode')
        if (
          useLocalRecovery &&
          (!localRecovery ||
            Date.now() >= localRecovery.expiresAt ||
            typeof body.recoveryCode !== 'string' ||
            !timingSafeEqual(digest(localRecovery.code), digest(body.recoveryCode)))
        )
          return response({ status: 'rejected', reason: 'invalid_recovery_code' }, 403)
        const failure = () => response({ status: 'rejected', reason: 'saved_key_mismatch' }, 403)
        const owner = db
          .prepare(
            'SELECT s.owner_id,s.csrf_token,s.provider,c.provider AS remembered_provider FROM live_season_chat_runs r JOIN live_season_chat_sessions s ON r.owner_id=s.owner_id LEFT JOIN live_season_chat_credentials c ON c.owner_id=s.owner_id WHERE r.season_id=?'
          )
          .get(body.seasonId) as
          | (Session & { remembered_provider: LiveSeasonProvider | null })
          | undefined
        if (!owner || !protection) return failure()
        if (!useLocalRecovery) {
          if (owner.remembered_provider !== body.provider) return failure()
          restoreCredential(owner)
          const key = credentials.get(owner.owner_id)?.key
          if (!key || !timingSafeEqual(digest(key), digest(body.apiKey))) return failure()
        }
        if (ownerPending(owner))
          return response({ status: 'rejected', reason: 'chat_in_flight' }, 409)
        const token = randomBytes(32).toString('hex')
        const { provider, apiKey } = body
        let ciphertext: string | undefined
        if (useLocalRecovery) {
          try {
            ciphertext = protection.seal(apiKey)
            if (!ciphertext) throw new Error('Key protection unavailable')
          } catch {
            return response({ status: 'rejected', reason: 'credential_storage_unavailable' }, 503)
          }
        }
        transaction(() => {
          db.prepare(
            'UPDATE live_season_chat_sessions SET token_hash=?,csrf_token=?,provider=? WHERE owner_id=?'
          ).run(
            digest(token).toString('hex'),
            randomBytes(32).toString('hex'),
            provider,
            owner.owner_id
          )
          if (ciphertext)
            db.prepare(
              'INSERT INTO live_season_chat_credentials VALUES(?,?,?) ON CONFLICT(owner_id) DO UPDATE SET provider=excluded.provider,ciphertext=excluded.ciphertext'
            ).run(owner.owner_id, provider, ciphertext)
        })
        if (ciphertext) {
          localRecovery = undefined
          failedRestores.delete(owner.owner_id)
          credentials.set(owner.owner_id, {
            provider,
            key: apiKey,
            verified: false,
            remembered: true,
          })
        }
        return response({ status: 'configured' }, 200, sessionCookie(cookieName, token))
      }
      if (!session) return response({ status: 'rejected', reason: 'invalid_session' }, 401)
      if (managedGeminiKey) restoreCredential(session)
      if (url.pathname === '/live-season/disconnect') {
        if (!exact(body, []))
          return response({ status: 'rejected', reason: 'invalid_command' }, 422)
        if (ownerPending(session))
          return response({ status: 'rejected', reason: 'chat_in_flight' }, 409)
        forgetCredential(session.owner_id)
        return response({ status: 'disconnected' })
      }
      if (url.pathname === '/live-season/configure') {
        if (
          !(
            exact(body, ['provider', 'apiKey']) ||
            (exact(body, ['provider', 'apiKey', 'remember']) && typeof body.remember === 'boolean')
          ) ||
          !isPreviewChatProvider(body.provider) ||
          !validPreviewChatKey(body.provider, body.apiKey)
        )
          return response({ status: 'rejected', reason: 'invalid_api_key' }, 422)
        if (ownerPending(session))
          return response({ status: 'rejected', reason: 'chat_in_flight' }, 409)
        const { provider, apiKey } = body
        const remember = body.remember === true
        let ciphertext: string | undefined
        if (remember) {
          try {
            ciphertext = protection?.seal(apiKey)
            if (!ciphertext) throw new Error('Key protection unavailable')
          } catch {
            return response({ status: 'rejected', reason: 'credential_storage_unavailable' }, 503)
          }
        }
        transaction(() => {
          db.prepare('UPDATE live_season_chat_sessions SET provider=? WHERE owner_id=?').run(
            provider,
            session.owner_id
          )
          if (ciphertext)
            db.prepare(
              'INSERT INTO live_season_chat_credentials VALUES(?,?,?) ON CONFLICT(owner_id) DO UPDATE SET provider=excluded.provider,ciphertext=excluded.ciphertext'
            ).run(session.owner_id, provider, ciphertext)
          else
            db.prepare('DELETE FROM live_season_chat_credentials WHERE owner_id=?').run(
              session.owner_id
            )
        })
        failedRestores.delete(session.owner_id)
        credentials.set(session.owner_id, {
          provider,
          key: apiKey,
          verified: false,
          remembered: remember,
        })
        return response({ status: 'configured' })
      }
      const parsed =
        url.pathname === '/live-season/confessional'
          ? parseLiveConfessionalRequest(body)
          : parseLiveSeasonChatRequest(body)
      if (!parsed) return response({ status: 'rejected', reason: 'invalid_command' }, 422)
      return await send(session, parsed, url.pathname === '/live-season/check-reply')
    } catch (error) {
      const wrongOwner = error instanceof Error && error.message === 'season_owner_mismatch'
      return response(
        {
          status: 'rejected',
          reason: wrongOwner ? 'invalid_session' : 'service_unavailable',
        },
        wrongOwner ? 403 : 503
      )
    }
  }
  function close() {
    if (closed) return
    for (const controller of controllers) controller.abort()
    for (const row of db
      .prepare("SELECT season_id,request_id FROM live_season_chat_requests WHERE state='pending'")
      .all())
      uncertain(String(row.season_id), String(row.request_id))
    credentials.clear()
    closed = true
    db.close()
  }
  return { handle, close }
}

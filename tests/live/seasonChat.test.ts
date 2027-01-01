import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createLiveSeasonChat, createLiveTesterAuth } from '../../server/live/seasonChat'
import { localSeasonModelRequest } from '../../server/live/localSeasonDialogue'
import { createLivePlayerAuth } from '../../server/live/testerAuth'
import { liveChatSafetyParams } from '../../server/live/liveChatSafety'
import {
  createHostedSeasonChat,
  type HostedLiveState,
  type HostedLiveStore,
} from '../../server/live/hostedSeasonChat'
import {
  buildLiveSeasonChatInput,
  parseLiveSeasonChatRequest,
  parseLiveSeasonReply,
  prepareLiveSeasonReply,
  LIVE_SEASON_REPLY_SCHEMA,
} from '../../server/live/seasonChatContext'
import {
  getLiveSeasonContextKey,
  LIVE_SEASON_TEST_POLICY,
  type LiveSeasonChatRequest,
  type LiveSeasonChatResponse,
  type LiveSeasonConfessionalRequest,
  type LiveSeasonContext,
  type LiveSeasonIncomingReplyRequest,
  type LiveSeasonMessage,
  type LiveSeasonStatus,
} from '../../src/live/season/protocol'

const ORIGIN = 'http://127.0.0.1:8768'
const TEST_KEY = 'AQ.full-season-test-not-a-real-credential'
const ZERO = { warmth: 0, trust: 0, respect: 0, suspicion: 0 }
const cleanups: Array<() => void> = []
let clock = 1_800_000_000_000

beforeEach(() => {
  clock = 1_800_000_000_000
  vi.spyOn(Date, 'now').mockImplementation(() => clock)
})
afterEach(() => {
  for (const cleanup of cleanups.reverse()) cleanup()
  cleanups.length = 0
  vi.restoreAllMocks()
})

function context(changes: Partial<LiveSeasonContext> = {}): LiveSeasonContext {
  const ids = ['human', 'lia', 'ali', 'nova', 'rae', 'finn', 'mimi', 'aria']
  return {
    seasonId: 'test-season',
    day: 1,
    phase: 'social_1',
    language: 'bg',
    humanId: 'human',
    humanActive: true,
    gameOver: false,
    cast: ids.map((id) => ({ id, name: id, status: 'active', isHuman: id === 'human' })),
    activeIds: ids,
    lohId: 'lia',
    nomineeIds: [],
    safetyWinnerId: null,
    safetySavedId: null,
    immuneIds: ['lia'],
    juryIds: [],
    finalistIds: [],
    twinsPublic: true,
    publicVote: false,
    coLohIds: [],
    specialSafety: null,
    doubleEviction: false,
    actor: {
      id: 'lia',
      allies: ['ali'],
      relationships: [],
      beliefs: [],
      promises: [],
      events: [],
      memories: [],
    },
    ...changes,
  }
}

function command(
  requestId = 'turn-1',
  changes: Partial<LiveSeasonContext> = {},
  text = 'Да използваме Али за пешка, а да изгоним Нова?'
): LiveSeasonChatRequest {
  return { requestId, kind: 'chat', text, context: context(changes) }
}

function confessional(requestId = 'diary-turn'): LiveSeasonConfessionalRequest {
  return {
    requestId,
    kind: 'confessional',
    text: 'I feel like I disappear when everyone starts talking.',
    context: {
      seasonId: 'test-season',
      day: 1,
      phase: 'social_1',
      playerName: 'Alex',
      history: [{ role: 'bb', text: 'Private Diary Room welcome.' }],
      facts: ['The Hub has settled in for the night.'],
    },
  }
}

function sponsorshipTurns() {
  const c = context({
    language: 'en',
    moves: {
      social: {},
      alliances: {},
      pact: true,
      found: true,
      sponsorGroup: true,
      voteTargets: [],
      investigationContacts: [],
      reportContacts: [],
    },
  })
  return [
    command('sponsor-query', c, 'Why not turn it into an alliance, you me and Finn?'),
    command('sponsor-confirm', c, 'i want in'),
  ] as const
}

function providerResponse(
  output = JSON.stringify({ reply: 'Ще обмисля риска.', effect: ZERO }),
  inputTokens = 100,
  outputTokens = 20
) {
  return Response.json({
    candidates: [{ finishReason: 'STOP', content: { role: 'model', parts: [{ text: output }] } }],
    usageMetadata: {
      promptTokenCount: inputTokens,
      candidatesTokenCount: outputTokens,
      totalTokenCount: inputTokens + outputTokens,
    },
  })
}

function service(
  fetchImpl = vi.fn<typeof fetch>(async () => providerResponse()),
  timeoutMs = 1000,
  credentialProtection?: Parameters<typeof createLiveSeasonChat>[0]['credentialProtection'],
  localRecovery?: Parameters<typeof createLiveSeasonChat>[0]['localRecovery'],
  localModel?: Parameters<typeof createLiveSeasonChat>[0]['localModel']
) {
  const directory = mkdtempSync(join(tmpdir(), 'live-season-chat-'))
  const databasePath = join(directory, 'chat.sqlite')
  let app = createLiveSeasonChat({
    databasePath,
    fetchImpl,
    timeoutMs,
    credentialProtection,
    localRecovery,
    localModel,
  })
  let cookie = ''
  let csrfToken = ''
  cleanups.push(() => {
    app.close()
    rmSync(directory, { recursive: true, force: true })
  })
  const get = async (seasonId = 'test-season', day = 1) => {
    const result = await app.handle(
      new Request(`${ORIGIN}/live-season/session?seasonId=${seasonId}&day=${day}`, {
        headers: cookie ? { Cookie: cookie } : {},
      })
    )
    const newCookie = result.headers.get('set-cookie')
    if (newCookie) cookie = newCookie.split(';')[0]
    const body = (await result.json()) as LiveSeasonStatus
    csrfToken = body.csrfToken
    return body
  }
  const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
    app.handle(
      new Request(`${ORIGIN}/live-season/${path}`, {
        method: 'POST',
        headers: {
          Cookie: cookie,
          Origin: ORIGIN,
          'Content-Type': 'application/json',
          'X-Live-CSRF': csrfToken,
          ...headers,
        },
        body: JSON.stringify(body),
      })
    )
  return {
    fetchImpl,
    databasePath,
    get,
    post,
    configure: () => post('configure', { provider: 'gemini', apiKey: TEST_KEY }),
    chat: async (body = command()) =>
      (await (await post('chat', body)).json()) as LiveSeasonChatResponse,
    restart: () => {
      app.close()
      app = createLiveSeasonChat({ databasePath, fetchImpl, timeoutMs, credentialProtection })
    },
    close: () => app.close(),
    handle: (request: Request) => app.handle(request),
  }
}

async function connected(fetchImpl?: ReturnType<typeof vi.fn<typeof fetch>>) {
  const app = service(fetchImpl)
  await app.get()
  expect((await app.configure()).status).toBe(200)
  return app
}

function hostedStore(initialGlobal: Partial<HostedLiveState['global']> = {}) {
  let revision = 0
  let global: HostedLiveState['global'] = {
    committed: 0,
    frozen: false,
    cooldown: 0,
    recentRequests: [],
    ...initialGlobal,
  }
  const saved = new Map<string, { owner: string; season: NonNullable<HostedLiveState['season']> }>()
  const store: HostedLiveStore = {
    async read(owner, seasonId, _day, utcDay = Math.floor(clock / 86_400_000)) {
      const local = saved.get(seasonId)
      const owned = [...saved.values()].filter((row) => row.owner === owner)
      if (local && local.owner !== owner) return null
      return structuredClone({
        revision,
        global,
        season: local?.season ?? null,
        ownerPending: owned.some(({ season }) => season.pendingUntil > clock),
        seasonLimit: !local && owned.length >= 512,
        allowance: {
          utcDay,
          used: owned
            .flatMap(({ season }) => season.requests)
            .filter(
              ({ kind, outcome, createdAt }) =>
                kind !== 'initiative' &&
                (!outcome || outcome.status === 'ok') &&
                Math.floor(createdAt / 86_400_000) === utcDay
            ).length,
          adRewards: 0,
          adsRemaining: 5,
        },
      })
    },
    async commit(owner, seasonId, expectedRevision, nextGlobal, season) {
      if (revision !== expectedRevision) return false
      const local = saved.get(seasonId)
      if (local && local.owner !== owner) return false
      global = structuredClone(nextGlobal)
      saved.set(seasonId, { owner, season: structuredClone(season) })
      revision++
      return true
    },
  }
  return store
}

describe('hosted Supabase LIVE pilot', () => {
  const hostedOrigin = 'https://testproject.supabase.co/functions/v1/live-season/'
  const auth = { authorization: 'Bearer tester' }
  const testers: Record<string, string> = { 'Bearer tester': 'tester', 'Bearer another': 'another' }
  const authenticateTester = async (request: Request) =>
    testers[request.headers.get('authorization') ?? ''] ?? null
  const post = (
    endpoint: string,
    body: LiveSeasonChatRequest | LiveSeasonConfessionalRequest | LiveSeasonIncomingReplyRequest,
    headers = auth
  ) =>
    new Request(hostedOrigin + endpoint, {
      method: 'POST',
      headers: { ...headers, origin: 'capacitor://localhost', 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })

  it.each(['legacy', 'current'] as const)(
    'delivers three Day 1 replies and recovers a sent reply for the %s app',
    async (version) => {
      const fetchProvider = vi.fn<typeof fetch>(async () =>
        providerResponse(
          JSON.stringify({ reply: 'I would like to get to know you better.', effect: ZERO })
        )
      )
      const hosted = createHostedSeasonChat({
        store: hostedStore(),
        authenticateTester,
        geminiKey: TEST_KEY,
        fetchProvider,
      })
      const c = context({ language: 'en', lohId: null, immuneIds: [] })
      const rules = { opening: { slots: 2, allChoicesRequired: false } }
      if (version === 'current') c.nominationRules = rules
      // Keep the installed app's array format independent of the server helper.
      const fields = [
        c.seasonId,
        c.day,
        c.phase,
        c.humanId,
        true,
        false,
        c.actor.id,
        c.activeIds,
        null,
        [],
        ...(version === 'current' ? [rules] : []),
        null,
        null,
        [],
        [],
        [],
        true,
        false,
        [],
        null,
        false,
        true,
        JSON.stringify(c.actor),
        null,
      ]
      const expectedKey = JSON.stringify(fields)
      const prompts = [
        'I enjoyed the way you handled yourself in there.',
        'I have been watching your game and I am honestly impressed.',
        'Do u mind if we got to know each other better?',
      ]
      for (const [index, text] of prompts.entries()) {
        const turn = command(`same-phase-${index}`, c, text)
        const result = await (await hosted(post('chat', turn))).json()
        expect(result).toMatchObject({
          status: 'ok',
          receipt: {
            requestId: turn.requestId,
            day: 1,
            phase: 'social_1',
            contextKey: expectedKey,
          },
        })
        clock += 45_000
        const recovered = await (await hosted(post('check-reply', turn))).json()
        expect(recovered).toMatchObject({ status: 'ok', receipt: result.receipt })
      }
      expect(fetchProvider).toHaveBeenCalledTimes(3)
    }
  )

  it('repairs a cached reply created during the incompatible rollout without serving it to a different turn', async () => {
    const store = hostedStore()
    const commit = store.commit.bind(store)
    const fetchProvider = vi.fn<typeof fetch>(async () => providerResponse())
    const turn = command('sent-during-deploy', { lohId: null })
    store.commit = async (owner, season, revision, global, state) => {
      const row = state.requests.find(({ id }) => id === turn.requestId)
      if (row?.outcome && 'receipt' in row.outcome) {
        const originalScope = JSON.parse(row.outcome.receipt.contextKey) as unknown[]
        originalScope.splice(10, 0, null)
        row.outcome.receipt.contextKey = JSON.stringify(originalScope)
      }
      return commit(owner, season, revision, global, state)
    }
    const hosted = createHostedSeasonChat({
      store,
      authenticateTester,
      geminiKey: TEST_KEY,
      fetchProvider,
    })
    const first = await (await hosted(post('chat', turn))).json()
    expect(first).toMatchObject({ status: 'ok' })
    const cached = (await store.read('tester', turn.context.seasonId, 1))?.season?.requests[0]
      .outcome
    expect(cached).toMatchObject({
      status: 'ok',
      receipt: { contextKey: getLiveSeasonContextKey(turn.context, true) },
    })
    const replay = await (await hosted(post('check-reply', turn))).json()
    expect(replay).toMatchObject({
      status: 'ok',
      receipt: { contextKey: getLiveSeasonContextKey(turn.context) },
    })
    const modified = await (
      await hosted(
        post('check-reply', {
          ...turn,
          context: { ...turn.context, phase: 'social_2' },
        })
      )
    ).json()
    expect(modified).toMatchObject({ status: 'rejected', reason: 'idempotency_conflict' })
    expect(fetchProvider).toHaveBeenCalledOnce()
  })

  it.each([true, false])(
    'replays Aria’s Day 3 follow-ups without model calls (decision markers: %s)',
    async (markers) => {
      const fetchProvider = vi.fn<typeof fetch>(async () => providerResponse())
      const hosted = createHostedSeasonChat({
        store: hostedStore(),
        authenticateTester,
        geminiKey: TEST_KEY,
        fetchProvider,
      })
      const c = context({ day: 3, phase: 'loh_results', lohId: 'aria', language: 'en' })
      if (markers) c.nominationStage = 'opening'
      c.actor = { ...c.actor, id: 'aria', canonicalConversation: [] }
      const texts = [
        'Grats baby well deserved',
        "Any idea who's going up",
        'i know no one is nommed yet thats why i am asking',
        'eh?',
        'Noms are litteraly in the next phase',
      ]
      const disclosure = 'Lux is the name I am willing to give you for my opening nominations.'
      const replies = []
      for (const [index, text] of texts.entries()) {
        const request = command(`aria-replay-${index}`, c, text)
        const result = (await (
          await hosted(post('chat', request))
        ).json()) as LiveSeasonChatResponse
        expect(result.receipt).toBeDefined()
        const receipt = result.receipt!
        const inquiry = index === 1 || (!markers && index > 1)
        expect(receipt.intent?.actionId).toBe(inquiry ? 'ask_loh_target' : undefined)
        // The game applies the typed inquiry. The next request carries the answer
        // shown to the player alongside the server’s provisional transcript.
        c.actor.canonicalConversation!.push({
          requestId: receipt.requestId,
          day: c.day,
          phase: c.phase,
          userText: text,
          reply: inquiry ? disclosure : receipt.text,
          speakerId: 'aria',
          status: 'completed',
          ...(index === 1 && markers
            ? { powerDecision: { kind: 'nomination', current: true } }
            : {}),
        })
        expect(result.chat.limit.committedMicroEur).toBe(0)
        replies.push(c.actor.canonicalConversation!.at(-1)?.reply)
      }
      expect(replies).toEqual([
        'Thanks! I’m glad I pulled it off.',
        disclosure,
        ...(markers
          ? [
              `I’m making the opening nominations. ${disclosure}`,
              `Here’s what I meant. ${disclosure}`,
              'The ceremony is still ahead. I’m making the opening nominations, and my answer from earlier still stands.',
            ]
          : [disclosure, disclosure, disclosure]),
      ])
      expect(fetchProvider).not.toHaveBeenCalled()
    }
  )

  it('answers the selected alliance leader from the game plan even if Gemini truncates its reply', async () => {
    const fetchProvider = vi.fn<typeof fetch>(async () => {
      const { candidates, usageMetadata } = await providerResponse('{"reply":').json()
      candidates[0].finishReason = 'MAX_TOKENS'
      return Response.json({ candidates, usageMetadata })
    })
    const handle = createHostedSeasonChat({
      store: hostedStore(),
      authenticateTester,
      geminiKey: TEST_KEY,
      fetchProvider,
    })
    const request = groupNominationQuestion()
    const result = await (await handle(post('chat', request))).json()
    expect(result).toMatchObject({
      status: 'ok',
      receipt: { targetId: 'lia', text: 'I’m planning to nominate Blue and Remy.' },
      chat: { limit: { deliveredReplies: 1 } },
    })
    expect(result.receipt.intent).toBeUndefined()
    expect(fetchProvider).toHaveBeenCalledOnce()
  })

  it('moderates and stores both sponsorship turns without contacting the provider', async () => {
    const fetchProvider = vi.fn<typeof fetch>(async () => providerResponse())
    const moderated: string[] = []
    const handle = createHostedSeasonChat({
      store: {
        ...hostedStore(),
        async moderate(_owner, turn) {
          if (turn) moderated.push(turn.text)
          return 0
        },
      },
      authenticateTester,
      geminiKey: TEST_KEY,
      fetchProvider,
    })
    const [question, answer] = sponsorshipTurns()
    const first = (await (await handle(post('chat', question))).json()) as LiveSeasonChatResponse
    expect(first.receipt?.text).toContain('ask finn')
    expect(first.receipt?.intent).toBeUndefined()
    const second = (await (await handle(post('chat', answer))).json()) as LiveSeasonChatResponse
    expect(second.receipt?.intent).toEqual({
      kind: 'alliance',
      actionId: 'sponsor_group',
      subjectId: 'finn',
    })
    expect(second.chat.messages).toHaveLength(4)
    expect(second.chat.limit.committedMicroEur).toBe(0)
    expect(moderated).toEqual([question.text, answer.text])
    expect(fetchProvider).not.toHaveBeenCalled()
  })

  it('settles a grounded Inbox follow-up once without a provider request', async () => {
    const fetchProvider = vi.fn<typeof fetch>(async () => providerResponse())
    const handle = createHostedSeasonChat({
      store: hostedStore(),
      authenticateTester,
      fetchProvider,
      geminiKey: TEST_KEY,
      now: () => clock,
    })
    const base = context({ language: 'en' })
    const turn = command(
      'inbox-heat',
      {
        ...base,
        actor: {
          ...base.actor,
          incomingTopic: {
            requestId: 'live-incoming:protection',
            day: 1,
            phase: 'social_1',
            kind: 'deal_offer',
            text: 'Your name has heat on it. I wanted to talk.',
            status: 'open',
            purpose: 'protection',
            subjectId: 'human',
            basis: 'risk_read',
          },
        },
      },
      'Who is putting that heat on me?'
    )
    const sent = (await (await handle(post('chat', turn))).json()) as LiveSeasonChatResponse
    expect(sent.status).toBe('ok')
    expect(sent.receipt?.text).toContain('my read of the room')
    expect(sent.chat.limit.deliveredReplies).toBe(1)
    expect(sent.chat.limit.committedMicroEur).toBe(0)
    const replay = (await (await handle(post('chat', turn))).json()) as LiveSeasonChatResponse
    expect(replay.receipt).toEqual(sent.receipt)
    expect(replay.chat.limit.deliveredReplies).toBe(1)
    expect(fetchProvider).not.toHaveBeenCalled()
  })

  it('blocks moderated messages and suspends the account across seasons before provider calls', async () => {
    let decision = 0
    let strikes = 0
    const fetchProvider = vi.fn<typeof fetch>(async () =>
      providerResponse(JSON.stringify({ reply: 'I heard you.', effect: ZERO, intent: null }))
    )
    const handle = createHostedSeasonChat({
      store: {
        ...hostedStore(),
        async moderate(_owner, turn) {
          if (!turn) return strikes === 3 ? 3 : 0
          const params = await liveChatSafetyParams(_owner, turn)
          if (!params.p_violation) return 0
          strikes = decision
          return strikes
        },
      },
      authenticateTester,
      geminiKey: TEST_KEY,
      fetchProvider,
    })
    for (const [index, reason] of [
      'live_chat_warning',
      'live_chat_final_warning',
      'live_chat_revoked',
    ].entries()) {
      decision = index + 1
      const request = command(`strike-${decision}`, context(), 'Send me nudes.')
      const reply = (await (await handle(post('chat', request))).json()) as LiveSeasonChatResponse
      expect(reply).toMatchObject({
        status: 'rejected',
        reason,
        chat: { available: decision < 3, messages: [] },
      })
    }

    const other = context({ seasonId: 'separate-live-season' })
    const status = await handle(
      new Request(`${hostedOrigin}session?seasonId=${other.seasonId}&day=${other.day}`, {
        headers: auth,
      })
    )
    expect(await status.json()).toMatchObject({ available: false, reason: 'live_chat_revoked' })
    expect(fetchProvider).not.toHaveBeenCalled()

    strikes = 0
    const restored = await handle(post('chat', command('back', other, 'I support your vote.')))
    expect(await restored.json()).toMatchObject({ status: 'ok' })
    expect(fetchProvider).toHaveBeenCalledOnce()
  })

  it('ignores repeated failed messages and still moderates repeated delivered chat', async () => {
    const text = 'u r not on my radar'
    let providerOnline = false
    const store = hostedStore()
    const handle = createHostedSeasonChat({
      store: {
        ...store,
        async moderate(owner, turn) {
          if (!turn) return 0
          return (await liveChatSafetyParams(owner, turn)).p_violation ? 1 : 0
        },
      },
      authenticateTester,
      geminiKey: TEST_KEY,
      fetchProvider: async () =>
        providerOnline ? providerResponse() : Response.json({}, { status: 503 }),
    })
    for (let attempt = 0; attempt < 7; attempt++) {
      expect(
        await (await handle(post('chat', command(`failed-${attempt}`, {}, text)))).json()
      ).toMatchObject({ status: 'fallback', chat: { messages: [] } })
    }
    providerOnline = true
    for (const id of ['delivered-one', 'delivered-two']) {
      expect(await (await handle(post('chat', command(id, {}, text)))).json()).toMatchObject({
        status: 'ok',
      })
    }
    expect(
      await (await handle(post('chat', command('delivered-two', {}, text)))).json()
    ).toMatchObject({ status: 'ok' })
    expect(
      await (await handle(post('chat', command('another-repeat', {}, text)))).json()
    ).toMatchObject({ reason: 'live_chat_warning' })
  })

  it('only accepts yes in the private chat that asked for a vote promise', async () => {
    const fetchProvider = vi.fn<typeof fetch>(async () =>
      providerResponse(
        JSON.stringify({
          reply: 'I appreciate you telling me.',
          effect: ZERO,
          intent: { kind: 'vote_commitment', subjectId: 'kian' },
        })
      )
    )
    const handle = createHostedSeasonChat({
      store: hostedStore(),
      authenticateTester,
      geminiKey: TEST_KEY,
      fetchProvider,
    })
    const base = context({ language: 'en' })
    base.cast.push(
      { id: 'kian', name: 'Kian', status: 'active', isHuman: false },
      { id: 'nico', name: 'Nico', status: 'active', isHuman: false }
    )
    base.activeIds.push('kian', 'nico')
    const turn = async (targetId: string, requestId: string, text: string) => {
      const request = command(requestId, { ...base, actor: { ...base.actor, id: targetId } }, text)
      const response = await handle(post('chat', request))
      const result = (await response.json()) as LiveSeasonChatResponse
      expect(result.status).toBe('ok')
      return result.receipt
    }

    const question = await turn('nova', 'ask-nova', "Let's attack Kian")
    expect(question?.text).toBe(
      'Are you promising to vote to evict Kian today? Reply yes to confirm.'
    )
    expect(question?.intent).toBeUndefined()
    expect((await turn('nico', 'yes-nico', 'Yes'))?.intent).toBeUndefined()
    expect((await turn('nova', 'confirm-nova', 'Yes'))?.intent).toEqual({
      kind: 'vote_commitment',
      subjectId: 'kian',
    })
    expect((await turn('nova', 'repeat-yes', 'Yes'))?.intent).toBeUndefined()
    const nico = await turn('nico', 'like-nico', 'Hey I like you')
    expect(nico?.text).toBe('I appreciate you telling me.')
    expect(nico?.intent).toBeUndefined()
  })

  it.each(['https://localhost', 'https://georgi-cole.github.io'])(
    'accepts preflight and delivers a hosted reply for a signed-in player from %s',
    async (origin) => {
      const fetchProvider = vi.fn<typeof fetch>(async () => providerResponse())
      const handle = createHostedSeasonChat({
        store: hostedStore(),
        authenticateTester,
        geminiKey: TEST_KEY,
        fetchProvider,
      })
      const preflight = await handle(
        new Request(hostedOrigin + 'chat', {
          method: 'OPTIONS',
          headers: {
            origin,
            'access-control-request-method': 'POST',
            'access-control-request-headers': 'authorization, apikey, content-type',
          },
        })
      )
      expect(preflight.status).toBe(204)
      expect(preflight.headers.get('access-control-allow-origin')).toBe(origin)
      expect(preflight.headers.get('access-control-allow-headers')).toContain('authorization')
      expect(
        (await handle(new Request(hostedOrigin + 'access', { headers: { origin } }))).status
      ).toBe(401)

      const response = await handle(
        new Request(hostedOrigin + 'chat', {
          method: 'POST',
          headers: { ...auth, origin, 'content-type': 'application/json' },
          body: JSON.stringify(command()),
        })
      )
      expect(response.headers.get('access-control-allow-origin')).toBe(origin)
      expect(await response.json()).toMatchObject({
        status: 'ok',
        chat: { managedConnection: true },
      })
      expect(fetchProvider).toHaveBeenCalledTimes(1)

      const unrelated = await handle(
        new Request(hostedOrigin + 'access', {
          headers: { ...auth, origin: 'https://example.com' },
        })
      )
      expect(unrelated.status).toBe(403)
      expect(unrelated.headers.has('access-control-allow-origin')).toBe(false)
    }
  )

  it('shares five free Live Chat turns across guests and checks ownership before admitting more', async () => {
    let owned = false
    const fetchProvider = vi.fn<typeof fetch>(async () => providerResponse())
    const handle = createHostedSeasonChat({
      store: {
        ...hostedStore(),
        hasVip: async (owner) => owner === 'tester' && owned,
        recordVip: async (owner, purchaseHash) =>
          (owned = owner === 'tester' && purchaseHash === 'verified'),
      },
      verifyVip: async (owner, input) =>
        owner === 'tester' && input === 'valid-proof' ? 'verified' : null,
      authenticateTester,
      geminiKey: TEST_KEY,
      fetchProvider,
    })
    for (let turn = 0; turn < 5; turn++) {
      const result = await (await handle(post('chat', command('free-' + turn)))).json()
      expect(result).toMatchObject({
        status: 'ok',
        chat: { limit: { dailyReplies: 5, remainingReplies: 4 - turn } },
      })
    }
    const next = command('sixth-chat')
    expect(await (await handle(post('chat', next))).json()).toMatchObject({
      reason: 'vip_required',
    })
    expect(fetchProvider).toHaveBeenCalledTimes(5)
    const verify = (proof: unknown) =>
      handle(
        new Request(hostedOrigin + 'vip', {
          method: 'POST',
          headers: { ...auth, 'content-type': 'application/json' },
          body: JSON.stringify(proof),
        })
      )
    expect((await verify({ vip: true })).status).toBe(403)
    expect(await (await verify('valid-proof')).json()).toEqual({ active: true })
    expect(await (await handle(post('chat', next))).json()).toMatchObject({
      status: 'ok',
      receipt: { socialEnergyCost: 1 },
      chat: { limit: { socialEnergy: { freeRepliesRemaining: 0 } } },
    })
    expect(await (await handle(post('check-reply', next))).json()).toMatchObject({
      status: 'ok',
      receipt: { socialEnergyCost: 1 },
    })
    expect(fetchProvider).toHaveBeenCalledTimes(6)
  })

  it('gives VIP members five free chat replies per game day', async () => {
    const fetchProvider = vi.fn<typeof fetch>(async () => providerResponse())
    const handle = createHostedSeasonChat({
      store: { ...hostedStore(), hasVip: async () => true },
      authenticateTester,
      geminiKey: TEST_KEY,
      fetchProvider,
    })
    const failTurn = async (id: string, freeRepliesRemaining: number) => {
      fetchProvider.mockResolvedValueOnce(providerResponse('{}'))
      const result = await (await handle(post('chat', command(id)))).json()
      expect(result).toMatchObject({
        status: 'fallback',
        chat: { limit: { socialEnergy: { freeRepliesRemaining } } },
      })
      expect(result).not.toHaveProperty('receipt')
    }
    await failTurn('vip-failed-free-turn', 5)
    for (let turn = 0; turn < 5; turn++) {
      const result = await (await handle(post('chat', command('vip-free-' + turn)))).json()
      expect(result).toMatchObject({
        status: 'ok',
        chat: { limit: { socialEnergy: { freeRepliesRemaining: 4 - turn } } },
      })
      expect(result.receipt).not.toHaveProperty('socialEnergyCost')
    }
    await failTurn('vip-failed-paid-turn', 0)
    const nextDay = command('vip-next-day')
    nextDay.context = { ...nextDay.context, day: nextDay.context.day + 1 }
    const result = await (await handle(post('chat', nextDay))).json()
    expect(result).toMatchObject({
      status: 'ok',
      chat: { limit: { socialEnergy: { freeRepliesRemaining: 4 } } },
    })
    expect(result.receipt).not.toHaveProperty('socialEnergyCost')
  })

  it('reports the hosted Confessional allocation and admits a social reply after it is used', async () => {
    const fetchProvider = vi.fn<typeof fetch>(async (_url, init) =>
      JSON.parse(String(init?.body)).generationConfig.responseJsonSchema.required.length === 1
        ? providerResponse('{"reply":"I am listening."}')
        : providerResponse()
    )
    const handle = createHostedSeasonChat({
      store: hostedStore(),
      authenticateTester,
      geminiKey: TEST_KEY,
      fetchProvider,
    })
    const budget = LIVE_SEASON_TEST_POLICY.dailyConfessionalReplies
    for (let i = 0; i < budget; i++) {
      const result = await (
        await handle(post('confessional', confessional('hosted-diary-' + i)))
      ).json()
      expect(result).toMatchObject({
        status: 'ok',
        chat: { limit: { confessionalPower: { daily: budget, remaining: budget - i - 1 } } },
      })
    }
    expect(
      await (await handle(post('confessional', confessional('hosted-over')))).json()
    ).toMatchObject({ reason: 'confessional_daily_limit' })
    expect((await (await handle(post('chat', command('still-social')))).json()).status).toBe('ok')
    expect(fetchProvider).toHaveBeenCalledTimes(budget + 1)
  })

  it('keeps an existing game and transcript when shared capacity renews', async () => {
    const fetchProvider = vi.fn<typeof fetch>(async () => providerResponse())
    const limit = LIVE_SEASON_TEST_POLICY.globalLimitMicroEur
    const store = hostedStore({ committed: 575_000 })
    const handle = createHostedSeasonChat({
      store,
      authenticateTester,
      geminiKey: TEST_KEY,
      fetchProvider,
    })
    const before = command('before-cap')
    expect(await (await handle(post('chat', before))).json()).toMatchObject({ status: 'ok' })
    const read = (await store.read('tester', before.context.seasonId))!
    await store.commit(
      'tester',
      before.context.seasonId,
      read.revision,
      {
        ...read.global,
        committed: 581_182,
        dailyLimit: limit,
        dailyBudget: { day: Math.floor(clock / 86_400_000), committed: 581_182 },
      },
      read.season!
    )
    const after = command('after-cap', { ...before.context, day: 2 })
    expect(await (await handle(post('chat', after))).json()).toMatchObject({
      reason: 'global_budget_limit',
    })
    expect(fetchProvider).toHaveBeenCalledOnce()

    clock += 86_400_000
    const recovered = await (await handle(post('chat', after))).json()
    expect(recovered).toMatchObject({ status: 'ok', chat: { available: true } })
    expect(recovered.chat.messages.map(({ requestId }: LiveSeasonMessage) => requestId)).toEqual([
      'before-cap',
      'before-cap',
      'after-cap',
      'after-cap',
    ])
    expect((await store.read('tester', before.context.seasonId))!.global.committed).toBeGreaterThan(
      581_182
    )
  })

  it('settles a reservation across UTC midnight without refunding the new day', async () => {
    clock = 86_400_000 * Math.ceil(clock / 86_400_000) - 1000
    const day = Math.floor(clock / 86_400_000)
    const store = hostedStore({ dailyLimit: 600_000, dailyBudget: { day, committed: 0 } })
    let finish!: (response: Response) => void
    const response = new Promise<Response>((resolve) => {
      finish = resolve
    })
    const fetchProvider = vi
      .fn<typeof fetch>()
      .mockImplementationOnce(() => response)
      .mockImplementation(async () => providerResponse())
    const handle = createHostedSeasonChat({
      store,
      authenticateTester,
      geminiKey: TEST_KEY,
      fetchProvider,
    })
    const before = handle(post('chat', command('before-midnight')))
    await vi.waitFor(() => expect(fetchProvider).toHaveBeenCalledOnce())
    clock += 1000
    const second = command('after-midnight', { seasonId: 'independent-season' })
    expect(
      await (await handle(post('chat', second, { authorization: 'Bearer another' }))).json()
    ).toMatchObject({ status: 'ok' })
    const charged = (await store.read('another', second.context.seasonId))!.global.dailyBudget
    expect(charged).toMatchObject({ day: day + 1, committed: expect.any(Number) })
    expect(charged!.committed).toBeGreaterThan(0)
    finish(providerResponse())
    expect(await (await before).json()).toMatchObject({ status: 'ok' })
    expect((await store.read('another', second.context.seasonId))!.global.dailyBudget).toEqual(
      charged
    )
  })

  it('voices a settled Incoming choice without creating another move or using free chat turns', async () => {
    const fetchProvider = vi.fn<typeof fetch>(async () =>
      providerResponse(
        JSON.stringify({ reply: 'I’ll stand by my offer. Tell me where you need me.' })
      )
    )
    const handle = createHostedSeasonChat({
      store: hostedStore(),
      authenticateTester,
      geminiKey: TEST_KEY,
      fetchProvider,
    })
    const request: LiveSeasonIncomingReplyRequest = {
      requestId: 'live-incoming:kai-protection:response',
      kind: 'incoming_reply',
      text: 'I want us to be on the same side.',
      context: {
        seasonId: 'test-season',
        phase: 'social_1',
        day: 1,
        language: 'en',
        actorId: 'kai',
        actorName: 'Kai',
        opening: 'I can put my vote or power behind you when it matters.',
        outcome: 'They agree to stand by the protection offer and ask what support you need.',
      },
    }
    const reply = await (await handle(post('incoming-reply', request))).json()
    expect(reply).toMatchObject({
      status: 'ok',
      incomingReply: 'I’ll stand by my offer. Tell me where you need me.',
      chat: { messages: [], limit: { remainingReplies: 5 } },
    })
    expect(reply.receipt).toBeUndefined()
    expect(await (await handle(post('incoming-reply', request))).json()).toEqual(reply)
    expect(fetchProvider).toHaveBeenCalledOnce()
  })

  it('shares the VIP 22/18/15 game-day allowance while keeping Social Energy after five', async () => {
    const fetchProvider = vi.fn<typeof fetch>(async (_url, init) =>
      JSON.parse(String(init?.body)).generationConfig.responseJsonSchema.required.length === 1
        ? providerResponse('{"reply":"I am listening."}')
        : providerResponse()
    )
    const handle = createHostedSeasonChat({
      store: { ...hostedStore(), hasVip: async () => true },
      authenticateTester,
      geminiKey: TEST_KEY,
      fetchProvider,
    })
    for (let turn = 0; turn < LIVE_SEASON_TEST_POLICY.dailyConfessionalReplies; turn++) {
      const result = await (
        await handle(post('confessional', confessional(`diary-${turn}`)))
      ).json()
      expect(result.status).toBe('ok')
    }
    for (let turn = 0; turn < 17; turn++) {
      clock += 60_000
      const result = await (await handle(post('chat', command(`vip-social-${turn}`)))).json()
      expect(result.status).toBe('ok')
      expect(result.receipt.socialEnergyCost).toBe(
        turn < LIVE_SEASON_TEST_POLICY.freeChatInteractions ? undefined : 1
      )
    }
    expect(
      await (await handle(post('confessional', confessional('diary-extra')))).json()
    ).toMatchObject({
      reason: 'vip_game_day_limit',
      chat: { limit: { dailyReplies: 22, remainingReplies: 0 } },
    })
    for (const [day, activeHousemates, limit] of [
      [2, 6, 18],
      [3, 4, 15],
    ]) {
      const request = confessional(`new-day-${day}`)
      Object.assign(request.context, { day, activeHousemates })
      expect(await (await handle(post('confessional', request))).json()).toMatchObject({
        status: 'ok',
        chat: { limit: { dailyReplies: limit, remainingReplies: limit - 1 } },
      })
      const refreshed = await handle(
        new Request(`${ORIGIN}/live-season/session?seasonId=test-season&day=${day}`, {
          headers: { authorization: 'Bearer tester' },
        })
      )
      expect(await refreshed.json()).toMatchObject({
        limit: { dailyReplies: limit, remainingReplies: limit - 1 },
      })
    }
  })

  it('enforces 90 delivered replies across game days and seasons, including a retry after the cap', async () => {
    clock = 86_400_000 * Math.floor(clock / 86_400_000) + 60_000
    const fetchProvider = vi.fn<typeof fetch>(async () => providerResponse())
    const handle = createHostedSeasonChat({
      store: { ...hostedStore(), hasVip: async () => true },
      authenticateTester,
      geminiKey: TEST_KEY,
      fetchProvider,
    })
    for (let turn = 0; turn < 90; turn++) {
      clock += 4500
      const seasonId = turn < 44 ? 'first-season' : 'second-season'
      const response = await (
        await handle(
          post('chat', command(`reach-${turn}`, { seasonId, day: Math.floor(turn / 22) + 1 }))
        )
      ).json()
      expect(response.status).toBe('ok')
    }
    const refused = command('after-cap', { seasonId: 'another-game', day: 1 })
    expect(await (await handle(post('chat', refused))).json()).toMatchObject({
      reason: 'vip_utc_day_limit',
    })
    const replay = command('reach-89', { seasonId: 'second-season', day: 5 })
    expect(await (await handle(post('check-reply', replay))).json()).toMatchObject({ status: 'ok' })
    expect(fetchProvider).toHaveBeenCalledTimes(90)
    clock += 86_400_000
    expect(await (await handle(post('chat', refused))).json()).toMatchObject({ status: 'ok' })
  })

  it('uses only the explicitly configured promotional OpenAI route and stops at grant expiry', async () => {
    const fetchProvider = vi.fn<typeof fetch>(async () =>
      Response.json({
        status: 'completed',
        model: 'gpt-5.4-mini-2026-03-17',
        usage: { input_tokens: 100, output_tokens: 20 },
        output: [
          {
            type: 'message',
            role: 'assistant',
            content: [{ type: 'output_text', text: '{"reply":"I’m listening."}' }],
          },
        ],
      })
    )
    const grant = { startedAt: clock - 1000, expiresAt: clock + 5000, limit: 600_000, committed: 0 }
    const projectId = 'proj_livechattest'
    const store = hostedStore({ committed: 581_182, promoGrant: { ...grant, projectId } })
    const options = {
      store,
      authenticateTester,
      fetchProvider,
      promoOnly: true,
      geminiKey: TEST_KEY,
    }
    expect(
      await (
        await createHostedSeasonChat({ ...options, geminiKey: '' })(
          post('confessional', confessional())
        )
      ).json()
    ).toMatchObject({ reason: 'promo_credit_unavailable' })
    expect(
      await (await createHostedSeasonChat(options)(post('confessional', confessional()))).json()
    ).toMatchObject({ reason: 'promo_credit_limit' })
    const unpinned = createHostedSeasonChat({
      ...options,
      openaiKey: keyForCredits,
      store: hostedStore({ promoGrant: grant }),
    })
    expect(await (await unpinned(post('confessional', confessional()))).json()).toMatchObject({
      reason: 'promo_credit_limit',
    })
    expect(fetchProvider).not.toHaveBeenCalled()
    const handle = createHostedSeasonChat({ ...options, openaiKey: keyForCredits })
    expect(await (await handle(post('confessional', confessional()))).json()).toMatchObject({
      status: 'ok',
      confessionalReply: 'I’m listening.',
      chat: { provider: 'openai' },
    })
    expect(String(fetchProvider.mock.calls[0][0])).toBe('https://api.openai.com/v1/responses')
    expect(new Headers(fetchProvider.mock.calls[0][1]?.headers).get('OpenAI-Project')).toBe(
      projectId
    )
    expect(
      (await store.read('tester', 'test-season'))!.global.promoGrant?.committed
    ).toBeGreaterThan(0)
    clock = grant.expiresAt
    expect(
      await (await handle(post('confessional', confessional('expired')))).json()
    ).toMatchObject({ reason: 'promo_credit_limit' })
    expect(fetchProvider).toHaveBeenCalledOnce()
  })

  it('switches providers only when the alternative has its own available credit grant', async () => {
    const fetchProvider = vi.fn<typeof fetch>(async (url) =>
      new URL(String(url)).hostname === 'api.openai.com'
        ? Response.json({ error: { code: 'credit_balance_exhausted' } }, { status: 429 })
        : providerResponse('{"reply":"I’m listening."}')
    )
    const grant = {
      startedAt: clock - 1000,
      expiresAt: clock + 10_000,
      limit: 600_000,
      committed: 0,
    }
    const openaiGrant = { ...grant, projectId: 'proj_livechattest' }
    const store = hostedStore({ promoGrant: openaiGrant, geminiPromoGrant: grant })
    const handle = createHostedSeasonChat({
      store,
      authenticateTester,
      fetchProvider,
      promoOnly: true,
      geminiKey: TEST_KEY,
      openaiKey: keyForCredits,
    })
    expect(await (await handle(post('confessional', confessional()))).json()).toMatchObject({
      status: 'ok',
      confessionalReply: 'I’m listening.',
      chat: { provider: 'gemini' },
    })
    const { global } = (await store.read('tester', 'test-season'))!
    expect(global.promoGrant).toMatchObject({ committed: 0, paused: true })
    expect(global.geminiPromoGrant!.committed).toBeGreaterThan(0)
    expect(fetchProvider.mock.calls.map(([url]) => new URL(String(url)).hostname)).toEqual([
      'api.openai.com',
      'generativelanguage.googleapis.com',
    ])

    const onlyOpenAi = createHostedSeasonChat({
      store: hostedStore({ promoGrant: openaiGrant }),
      authenticateTester,
      fetchProvider,
      promoOnly: true,
      geminiKey: TEST_KEY,
      openaiKey: keyForCredits,
    })
    expect(await (await onlyOpenAi(post('confessional', confessional()))).json()).toMatchObject({
      reason: 'provider_billing_required',
    })
    expect(fetchProvider).toHaveBeenCalledTimes(3)
  })

  it.each(['truncated', 'invalid intent'] as const)(
    'recovers a %s pact reply within one funded send and settles only one turn',
    async (failure) => {
      const openAi = (status: string, text: string, outputTokens: number) =>
        Response.json({
          status,
          model: 'gpt-5.4-mini-2026-03-17',
          usage: { input_tokens: 100, output_tokens: outputTokens },
          ...(status === 'incomplete' && {
            incomplete_details: { reason: 'max_output_tokens' },
          }),
          output: [
            {
              type: 'message',
              role: 'assistant',
              content: [{ type: 'output_text', text }],
            },
          ],
        })
      const fetchProvider = vi
        .fn<typeof fetch>()
        .mockImplementationOnce(async () =>
          failure === 'truncated'
            ? openAi('incomplete', '{"reply":"All right. I can', 480)
            : openAi(
                'completed',
                JSON.stringify({
                  reply: 'All right.',
                  effect: ZERO,
                  intent: { kind: 'alliance', actionId: 'personal_pact' },
                }),
                40
              )
        )
        .mockImplementation(async () =>
          openAi(
            'completed',
            JSON.stringify({
              reply: 'I can work with you. Let’s keep it between us for now.',
              effect: ZERO,
              intent: { kind: 'alliance', actionId: 'pact' },
            }),
            60
          )
        )
      const store = hostedStore({
        promoGrant: {
          startedAt: clock - 1000,
          expiresAt: clock + 10_000,
          limit: 600_000,
          committed: 0,
          projectId: 'proj_livechattest',
        },
      })
      const handle = createHostedSeasonChat({
        store,
        authenticateTester,
        fetchProvider,
        promoOnly: true,
        openaiKey: keyForCredits,
      })
      const request = command(
        'retry-pact-reply',
        { language: 'en' },
        'yes lets make it official and we can add more people when we have the receipts we can trust them'
      )
      const reply = await (await handle(post('chat', request))).json()
      expect(reply).toMatchObject({
        status: 'ok',
        receipt: { intent: { kind: 'alliance', actionId: 'pact' } },
        chat: { limit: { deliveredReplies: 1, seasonRequests: 1 } },
      })
      expect(fetchProvider).toHaveBeenCalledTimes(2)
      const { global, season } = (await store.read('tester', 'test-season'))!
      expect(season?.messages).toHaveLength(2)
      expect(global.promoGrant?.committed).toBe(failure === 'truncated' ? 3226 : 751)
      expect((await (await handle(post('check-reply', request))).json()).receipt).toEqual(
        reply.receipt
      )
      expect(fetchProvider).toHaveBeenCalledTimes(2)
    }
  )

  it.each(['expired grant', 'provider refusal'] as const)(
    'leaves a failed chat turn unapplied after %s',
    async (failure) => {
      const expiresAt = clock + 1_000
      const fetchProvider = vi.fn<typeof fetch>(async () => {
        if (failure === 'expired grant') clock = expiresAt
        return Response.json({
          status: 'completed',
          model: 'gpt-5.4-mini-2026-03-17',
          usage: { input_tokens: 100, output_tokens: 20 },
          output: [
            {
              type: 'message',
              role: 'assistant',
              content: [
                failure === 'provider refusal'
                  ? { type: 'refusal', refusal: 'Unable to respond.' }
                  : { type: 'output_text', text: '{"reply":"Missing effect."}' },
              ],
            },
          ],
        })
      })
      const grant = { startedAt: clock - 1000, expiresAt, limit: 600_000, committed: 0 }
      const store = hostedStore({
        promoGrant: { ...grant, projectId: 'proj_livechattest' },
        geminiPromoGrant: grant,
      })
      const handle = createHostedSeasonChat({
        store,
        authenticateTester,
        fetchProvider,
        promoOnly: true,
        openaiKey: keyForCredits,
        geminiKey: TEST_KEY,
      })
      const reply = await (await handle(post('chat', command()))).json()
      expect(reply).toMatchObject({
        status: 'fallback',
        reason: 'provider_result_incomplete',
        chat: { messages: [], limit: { deliveredReplies: 0, seasonRequests: 1 } },
      })
      expect(reply.receipt).toBeUndefined()
      expect(fetchProvider).toHaveBeenCalledOnce()
      expect((await store.read('tester', 'test-season'))!.global).toMatchObject({
        promoGrant: { committed: 207 },
        geminiPromoGrant: { committed: 0 },
      })
    }
  )

  it('accepts any signed-in player and keeps receipts private across workers', async () => {
    const primary = { authorization: 'Bearer 00000000-0000-0000-0000-000000000001' }
    const relay = { authorization: 'Bearer 00000000-0000-0000-0000-000000000002' }
    const guest = { authorization: 'Bearer 00000000-0000-0000-0000-000000000003' }
    const accounts = new Map([
      [primary.authorization, { email: 'player@example.com', is_anonymous: false }],
      [relay.authorization, { email: 'player@privaterelay.appleid.com', is_anonymous: false }],
      [guest.authorization, { email: '', is_anonymous: true }],
    ])
    const verify = vi.fn<typeof fetch>(async (_url, init) => {
      const token = new Headers(init?.headers).get('authorization') ?? ''
      const account = accounts.get(token)
      return account
        ? Response.json({ id: token.slice('Bearer '.length), ...account })
        : Response.json({}, { status: 401 })
    })
    const fetchProvider = vi.fn<typeof fetch>(async () => providerResponse())
    const options = {
      store: hostedStore(),
      authenticateTester: createLivePlayerAuth(
        { supabaseUrl: 'https://testproject.supabase.co', publishableKey: 'sb_publishable_fake' },
        verify
      ),
      geminiKey: TEST_KEY,
      fetchProvider,
    }
    const handle = createHostedSeasonChat(options)
    const unauthorized = await handle(new Request(hostedOrigin + 'access'))
    expect(unauthorized.status).toBe(401)
    expect(await unauthorized.json()).toMatchObject({ reason: 'tester_access_required' })
    expect((await handle(new Request(hostedOrigin + 'access', { headers: primary }))).status).toBe(
      200
    )
    expect((await handle(new Request(hostedOrigin + 'access', { headers: relay }))).status).toBe(
      200
    )
    expect((await handle(new Request(hostedOrigin + 'access', { headers: guest }))).status).toBe(
      401
    )
    const first = await handle(post('chat', command(), primary))
    const delivered = (await first.json()) as LiveSeasonChatResponse
    expect(delivered).toMatchObject({
      status: 'ok',
      chat: { limit: { deliveredReplies: 1, seasonRequests: 1 }, managedConnection: true },
    })
    const afterRestart = createHostedSeasonChat(options)
    const wrongOwner = await afterRestart(post('check-reply', command(), relay))
    expect(wrongOwner.status).toBe(403)
    expect(
      (await (await afterRestart(post('check-reply', command(), primary))).json()).receipt
    ).toEqual(delivered.receipt)
    expect(
      (await afterRestart(post('chat', command('turn-1', {}, 'Changed'), primary))).status
    ).toBe(409)
    expect(fetchProvider).toHaveBeenCalledTimes(1)
  })

  it('holds a provider reservation on timeout and accepts a fresh explicit message', async () => {
    const fetchProvider = vi
      .fn<typeof fetch>()
      .mockImplementationOnce(() => new Promise(() => undefined))
      .mockImplementation(async () => providerResponse())
    const handle = createHostedSeasonChat({
      store: hostedStore(),
      authenticateTester,
      geminiKey: TEST_KEY,
      fetchProvider,
      timeoutMs: 20,
    })
    const result = await (await handle(post('chat', command()))).json()
    expect(result).toMatchObject({
      status: 'fallback',
      reason: 'provider_result_unknown',
      chat: { available: true, limit: { globalCommittedMicroEur: 20_000, deliveredReplies: 0 } },
    })
    expect(await (await handle(post('check-reply', command()))).json()).toMatchObject({
      status: 'fallback',
      reason: 'provider_result_unknown',
    })
    expect(await (await handle(post('chat', command('next-turn')))).json()).toMatchObject({
      status: 'ok',
      chat: { limit: { seasonRequests: 2, deliveredReplies: 1 } },
    })
    expect(fetchProvider).toHaveBeenCalledTimes(2)
  })

  it('does not insert repeated canned replies for unavailable moves or block the next message', async () => {
    const reply = 'A little rattled, but I’m all right. Thanks for asking.'
    const fetchProvider = vi.fn<typeof fetch>(async () =>
      providerResponse(
        JSON.stringify({ reply, effect: ZERO, intent: { kind: 'investigate', subjectId: 'rae' } })
      )
    )
    const handle = createHostedSeasonChat({
      store: hostedStore(),
      authenticateTester,
      geminiKey: TEST_KEY,
      fetchProvider,
    })
    const situation = {
      language: 'en' as const,
      lohId: 'finn',
      moves: {
        social: {},
        alliances: {},
        pact: false,
        found: false,
        voteTargets: [],
        investigationContacts: ['finn'],
        reportContacts: [],
      },
    }
    for (const [id, message] of [
      ['ask', 'Try to find out who his target is.'],
      ['repeat', 'Can you find out who he wants to target?'],
    ]) {
      const result = await handle(post('chat', command(id, situation, message)))
      expect(await result.json()).toMatchObject({
        status: 'fallback',
        reason: 'conversation_move_unavailable',
        chat: { available: true, messages: [] },
      })
    }
    fetchProvider.mockImplementationOnce(async () =>
      providerResponse(
        JSON.stringify({ reply, effect: ZERO, intent: { kind: 'social', actionId: 'reassure' } })
      )
    )
    const recovered = await handle(post('chat', command('check-in', situation, 'Are you OK Lia?')))
    expect(await recovered.json()).toMatchObject({
      status: 'ok',
      receipt: { text: reply, effect: ZERO },
      chat: {
        messages: [{ role: 'user' }, { role: 'assistant', text: reply }],
      },
    })
    expect(fetchProvider).toHaveBeenCalledTimes(3)
  })

  it('delivers private eviction opinions even when the model attaches a gameplay move', async () => {
    const fetchProvider = vi.fn<typeof fetch>()
    const handle = createHostedSeasonChat({
      store: hostedStore(),
      authenticateTester,
      geminiKey: TEST_KEY,
      fetchProvider,
    })
    const moves = {
      social: {},
      alliances: {},
      pact: false,
      found: false,
      voteTargets: [],
      investigationContacts: ['finn'],
      reportContacts: [],
    }
    const opinions = [
      {
        text: 'Who do you want up for eviction',
        reply: 'Rae worries me. She can pull votes without anyone noticing.',
        intent: { kind: 'social', actionId: 'rally_votes_against', subjectId: 'rae' },
        language: 'en',
      },
      {
        text: 'Who would you vote out?',
        reply: 'If Rae and Finn were up, I’d vote Rae out.',
        intent: { kind: 'vote_commitment', subjectId: 'rae' },
        language: 'en',
      },
      {
        text: 'r u gonna vote me off?',
        reply: 'I haven’t decided. I want to hear where you stand first.',
        intent: { kind: 'social', actionId: 'ask_player_opinion', subjectId: 'human' },
        language: 'en',
      },
      {
        text: 'can i count on your vote',
        reply: 'You have a case, but I’m not making a promise yet.',
        intent: { kind: 'social', actionId: 'rally_votes_against', subjectId: 'rae' },
        language: 'en',
      },
      {
        text: 'Кого искаш да номинираме?',
        reply: 'Рей познава всички. Трудно ще я надгласуваме по-късно.',
        intent: { kind: 'social', actionId: 'ask_loh_target' },
        language: 'bg',
      },
    ] as const
    for (const [index, { text, reply, intent, language }] of opinions.entries()) {
      fetchProvider.mockResolvedValueOnce(
        providerResponse(JSON.stringify({ reply, effect: ZERO, intent }))
      )
      const request = command(`opinion-${index}`, { language, moves, lohId: 'finn' }, text)
      const result = await (await handle(post('chat', request))).json()
      expect(result).toMatchObject({ status: 'ok', receipt: { text: reply, effect: ZERO } })
      expect(result.receipt.intent).toBeUndefined()
      expect(result.chat.messages.at(-1)).toMatchObject({ role: 'assistant', text: reply })
    }
    expect(fetchProvider).toHaveBeenCalledTimes(opinions.length)
  })

  it('switches quota-limited Gemini models and settles one receipt', async () => {
    const reply = 'What did you notice before they changed the subject?'
    const fetchProvider = vi.fn<typeof fetch>(async (url, init) => {
      const { hostname, pathname } = new URL(String(url))
      expect(hostname).toBe('generativelanguage.googleapis.com')
      const headers = new Headers(init?.headers)
      expect(headers.get('x-goog-api-key')).toBe(TEST_KEY)
      expect(headers.has('Authorization')).toBe(false)
      if (!pathname.includes('gemini-3-flash-preview')) {
        return new Response(null, { status: 429, headers: { 'Retry-After': '60' } })
      }
      const payload = JSON.parse(String(init?.body))
      expect(payload).toMatchObject({
        generationConfig: { responseJsonSchema: { required: ['reply'] } },
      })
      return providerResponse(JSON.stringify({ reply }))
    })
    const handle = createHostedSeasonChat({
      store: hostedStore(),
      authenticateTester,
      geminiKey: TEST_KEY,
      geminiFallbacks: ['geminiFlashLite35', 'geminiFlashPreview'],
      fetchProvider,
    })
    const turn = confessional()
    const result = await (await handle(post('confessional', turn))).json()
    expect(result).toMatchObject({
      status: 'ok',
      confessionalReply: reply,
      chat: {
        available: true,
        limit: { deliveredReplies: 1, seasonRequests: 1, globalCommittedMicroEur: 138 },
      },
    })
    expect(await (await handle(post('confessional', turn))).json()).toEqual(result)
    expect(
      fetchProvider.mock.calls.map(([url]) => new URL(String(url)).pathname.split('/').at(-1))
    ).toEqual([
      'gemini-3.1-flash-lite:generateContent',
      'gemini-3.5-flash-lite:generateContent',
      'gemini-3-flash-preview:generateContent',
    ])
    await handle(post('confessional', confessional('next-turn')))
    expect(fetchProvider).toHaveBeenCalledTimes(4)
    expect(String(fetchProvider.mock.calls[3][0])).toContain('gemini-3-flash-preview')
  })

  const keyForCredits = 'sk-hosted-fixture-no-real-credential'
  const quotaFailure = () =>
    Response.json(
      {
        error: {
          status: 'RESOURCE_EXHAUSTED',
          details: [
            {
              '@type': 'type.googleapis.com/google.rpc.QuotaFailure',
              violations: [{ quotaId: 'GenerateRequestsPerDayPerProjectPerModel-FreeTier' }],
            },
          ],
        },
      },
      { status: 429 }
    )

  it('uses the subscription key only after every free model hits quota, including across workers', async () => {
    const reply = 'Give them one clear reason to listen.'
    let quotaReached = false
    const fetchProvider = vi.fn<typeof fetch>(async (url, init) => {
      const endpoint = new URL(String(url))
      const headers = new Headers(init?.headers)
      const payload = JSON.parse(String(init?.body))
      if (endpoint.hostname === 'generativelanguage.googleapis.com') {
        expect(headers.get('x-goog-api-key')).toBe(TEST_KEY)
        expect(headers.has('Authorization')).toBe(false)
        expect(payload.generationConfig.maxOutputTokens).toBe(144)
        return quotaReached ? quotaFailure() : providerResponse(JSON.stringify({ reply }))
      }
      expect(endpoint.href).toBe('https://api.openai.com/v1/responses')
      expect(headers.get('Authorization')).toBe('Bearer ' + keyForCredits)
      expect(headers.has('x-goog-api-key')).toBe(false)
      expect(payload).toMatchObject({
        max_output_tokens: 144,
        reasoning: { effort: 'none' },
        store: false,
        text: { format: { strict: true, schema: { required: ['reply'] } } },
      })
      return Response.json({
        status: 'completed',
        model: 'gpt-5.4-mini-2026-03-17',
        usage: { input_tokens: 160, output_tokens: 20 },
        output: [
          {
            type: 'message',
            role: 'assistant',
            content: [{ type: 'output_text', text: JSON.stringify({ reply }) }],
          },
        ],
      })
    })
    const options = {
      store: hostedStore(),
      authenticateTester,
      geminiKey: TEST_KEY,
      geminiFallbacks: ['geminiFlashLite35', 'geminiFlashPreview'] as const,
      openaiKey: keyForCredits,
      fetchProvider,
    }
    const handle = createHostedSeasonChat(options)

    expect(await (await handle(post('confessional', confessional()))).json()).toMatchObject({
      status: 'ok',
      confessionalReply: reply,
    })
    expect(fetchProvider).toHaveBeenCalledTimes(1)
    quotaReached = true
    const turn = confessional('quota-turn')
    const result = await (await handle(post('confessional', turn))).json()
    expect(result).toMatchObject({
      status: 'ok',
      confessionalReply: reply,
      chat: { limit: { deliveredReplies: 2, seasonRequests: 2 } },
    })
    expect(
      fetchProvider.mock.calls
        .slice(1)
        .map(([url]) => new URL(String(url)).pathname.split('/').at(-1))
    ).toEqual([
      'gemini-3.1-flash-lite:generateContent',
      'gemini-3.5-flash-lite:generateContent',
      'gemini-3-flash-preview:generateContent',
      'responses',
    ])
    expect(await (await handle(post('confessional', turn))).json()).toEqual(result)
    expect(fetchProvider).toHaveBeenCalledTimes(5)

    const secondWorker = createHostedSeasonChat(options)
    expect(
      await (await secondWorker(post('confessional', confessional('cached-quota')))).json()
    ).toMatchObject({ status: 'ok', confessionalReply: reply })
    expect(fetchProvider).toHaveBeenCalledTimes(6)
    expect(String(fetchProvider.mock.calls[5][0])).toBe('https://api.openai.com/v1/responses')
  })

  it('uses the built-in fallback when a free route has an outage instead of a quota error', async () => {
    const fetchProvider = vi.fn<typeof fetch>(async (url) => {
      expect(new URL(String(url)).hostname).toBe('generativelanguage.googleapis.com')
      return String(url).includes('gemini-3.5-flash-lite')
        ? new Response(null, { status: 503 })
        : quotaFailure()
    })
    const handle = createHostedSeasonChat({
      store: hostedStore(),
      authenticateTester,
      geminiKey: TEST_KEY,
      geminiFallbacks: ['geminiFlashLite35', 'geminiFlashPreview'],
      openaiKey: keyForCredits,
      fetchProvider,
    })
    expect(await (await handle(post('confessional', confessional()))).json()).toMatchObject({
      status: 'fallback',
    })
    expect(fetchProvider).toHaveBeenCalledTimes(3)
  })

  it('finishes a timed-out turn on the next Gemini model and retains its budget reservation', async () => {
    const fetchProvider = vi
      .fn<typeof fetch>()
      .mockImplementationOnce(() => new Promise(() => undefined))
      .mockImplementation(async () => providerResponse(JSON.stringify({ reply: 'Je t’écoute.' })))
    const handle = createHostedSeasonChat({
      store: hostedStore(),
      authenticateTester,
      geminiKey: TEST_KEY,
      geminiFallbacks: ['geminiFlashLite35'],
      fetchProvider,
      timeoutMs: 20,
    })
    expect(await (await handle(post('confessional', confessional()))).json()).toMatchObject({
      status: 'ok',
      confessionalReply: 'Je t’écoute.',
      chat: { limit: { deliveredReplies: 1, seasonRequests: 1, globalCommittedMicroEur: 20_000 } },
    })
    expect(fetchProvider).toHaveBeenCalledTimes(2)
    expect(String(fetchProvider.mock.calls[1][0])).toContain('gemini-3.5-flash-lite')
  })

  it('admits only one concurrent call and recovers after a vanished worker lease', async () => {
    let finish!: (response: Response) => void
    const fetchProvider = vi.fn<typeof fetch>(
      () =>
        new Promise((resolve) => {
          finish = resolve
        })
    )
    const options = { store: hostedStore(), authenticateTester, geminiKey: TEST_KEY, fetchProvider }
    const workerOne = createHostedSeasonChat(options)
    const workerTwo = createHostedSeasonChat(options)
    const turn = command()
    const sending = workerOne(post('chat', turn))
    await vi.waitFor(() => expect(fetchProvider).toHaveBeenCalledTimes(1))
    expect(await (await workerTwo(post('chat', turn))).json()).toMatchObject({
      reason: 'chat_in_flight',
    })
    const competingSeason = command('different-turn', { seasonId: 'another-season' })
    expect(await (await workerTwo(post('chat', competingSeason))).json()).toMatchObject({
      reason: 'chat_in_flight',
    })

    clock += 45_001
    const recovered = await (await workerTwo(post('check-reply', turn))).json()
    expect(recovered).toMatchObject({ reason: 'provider_result_unknown', chat: { messages: [] } })
    finish(providerResponse())
    expect(await (await sending).json()).toMatchObject({ reason: 'provider_result_unknown' })
    expect(fetchProvider).toHaveBeenCalledTimes(1)
  })
})

describe('private native LIVE pilot', () => {
  it('uses the server key across seasons and restarts and checks the account on every request', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'live-season-pilot-'))
    const tester = '00000000-0000-0000-0000-000000000001'
    const other = '00000000-0000-0000-0000-000000000002'
    const unlisted = '00000000-0000-0000-0000-000000000003'
    const token = (id: string) => `Bearer ${id}`
    const verify = vi.fn<typeof fetch>(async (_url, init) => {
      const id = new Headers(init?.headers).get('authorization')?.replace('Bearer ', '')
      return Response.json({ id, is_anonymous: false, email_confirmed_at: '2026-12-17' })
    })
    const fetchImpl = vi.fn<typeof fetch>(async (_url, init) => {
      expect(new Headers(init?.headers).get('x-goog-api-key')).toBe(TEST_KEY)
      expect(new Headers(init?.headers).has('authorization')).toBe(false)
      return providerResponse()
    })
    const options = {
      databasePath: join(directory, 'chat.sqlite'),
      fetchImpl,
      managedGeminiKey: TEST_KEY,
      authenticateTester: createLiveTesterAuth(
        {
          supabaseUrl: 'https://testproject.supabase.co',
          publishableKey: 'sb_publishable_fake',
          accountIds: [tester, other],
        },
        verify
      ),
    }
    let app = createLiveSeasonChat(options)
    cleanups.push(() => {
      app.close()
      rmSync(directory, { recursive: true, force: true })
    })
    const call = (path: string, id?: string, body?: unknown) =>
      app.handle(
        new Request(`https://pilot.example.test/live-season/${path}`, {
          method: body === undefined ? 'GET' : 'POST',
          headers: {
            Origin: 'capacitor://localhost',
            'Content-Type': 'application/json',
            ...(id ? { Authorization: token(id) } : {}),
          },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        })
      )

    expect((await call('access')).status).toBe(401)
    expect((await call('chat', unlisted, command())).status).toBe(401)
    expect((await call('configure', tester, { apiKey: TEST_KEY })).status).toBe(404)
    expect(fetchImpl).not.toHaveBeenCalled()
    expect((await call('access', tester)).status).toBe(200)
    const session = await call('session?seasonId=test-season&day=1', tester)
    expect(session.headers.has('set-cookie')).toBe(false)
    const status = await session.text()
    expect(JSON.parse(status)).toMatchObject({ configured: true, managedConnection: true })
    expect(status).not.toContain(TEST_KEY)
    const first = await call('chat', tester, command())
    expect(await first.json()).toMatchObject({ status: 'ok' })

    app.close()
    app = createLiveSeasonChat(options)
    expect((await call('session?seasonId=test-season&day=1', other)).status).toBe(403)
    expect(await (await call('check-reply', tester, command())).json()).toMatchObject({
      status: 'ok',
      chat: { messages: [{ role: 'user' }, { role: 'assistant' }] },
    })
    expect(
      await (await call('chat', tester, command('new', { seasonId: 'new-season' }))).json()
    ).toMatchObject({ status: 'ok', chat: { seasonId: 'new-season' } })
    expect(verify).toHaveBeenCalledWith(
      new URL('https://testproject.supabase.co/auth/v1/user'),
      expect.objectContaining({
        headers: { apikey: 'sb_publishable_fake', Authorization: token(tester) },
      })
    )
    expect(fetchImpl).toHaveBeenCalledTimes(2)
  })
})

function exchange(id: string, day: number, human: string, reply: string, targetId = 'lia') {
  return (['user', 'assistant'] as const).map(
    (role): LiveSeasonMessage => ({
      id: `${id}:${role}`,
      requestId: id,
      targetId,
      role,
      text: role === 'user' ? human : reply,
      day,
      phase: 'social_1',
      kind: 'chat',
    })
  )
}

function groupCommand(id = 'group-turn', actorId = 'lia', memberIds = ['human', 'lia', 'ali']) {
  const request = command(id, {}, 'What do we think of the house today?')
  request.context.actor.id = actorId
  request.context.alliance = { id: 'circle', name: 'Circle', memberIds }
  request.context.actor.sharedAlliances = [
    {
      id: 'circle',
      name: 'Circle',
      kind: 'GROUP',
      status: 'ACTIVE',
      memberIds,
    },
  ]
  return request
}

function groupNominationQuestion() {
  const request = groupCommand()
  request.text = 'who are u thinking of putting up'
  request.context.language = 'en'
  request.context.day = 2
  request.context.cast = request.context.cast.map((person) => ({
    ...person,
    name:
      ({ nova: 'Blue', rae: 'Remy', ali: 'Rune' } as Record<string, string>)[person.id] ??
      person.name,
  }))
  request.context.actor.ownNominationPlan = {
    revision: 1,
    status: 'planned',
    strategy: 'direct',
    nomineeIds: ['nova', 'rae'],
    targetId: 'nova',
    replacementId: 'ali',
    pawnIds: ['rae'],
  }
  return request
}

describe('free-text alliance invitations', () => {
  it.each([
    { kind: 'social', actionId: 'consult_alliance' },
    { kind: 'alliance', actionId: 'admit', subjectId: 'finn' },
  ])(
    'keeps possible recruitment as the selected member’s opinion when given $actionId',
    async (intent) => {
      const reply = 'Finn could help. I’d want to know what he expects from us first.'
      const app = await connected(
        vi.fn<typeof fetch>(async () =>
          providerResponse(JSON.stringify({ reply, effect: ZERO, intent }))
        )
      )
      const request = groupCommand('discuss-finn', 'ali')
      request.context.language = 'en'
      request.context.phase = 'social_2'
      request.context.nomineeIds = ['nova', 'rae']
      request.text = 'should we try to invite Finn to join us'
      const response = await app.chat(request)
      expect(response.receipt).toMatchObject({ text: reply, targetId: 'ali', allianceId: 'circle' })
      expect(response.receipt?.intent).toBeUndefined()

      const invitation = await app.chat({
        ...request,
        requestId: 'invite-finn',
        text: 'Please invite Finn to join us',
      })
      expect(invitation.receipt?.intent).toEqual({
        kind: 'alliance',
        actionId: 'admit',
        allianceId: 'circle',
        subjectId: 'finn',
      })
    }
  )
  it('uses the immediate private proposal instead of a misread pact or invented sponsor', () => {
    const [question, answer] = sponsorshipTurns()
    const model = {
      text: 'We already have a pact.',
      effect: ZERO,
      intent: { kind: 'alliance', actionId: 'pact' } as const,
    }
    const history: LiveSeasonMessage = {
      id: `${question.requestId}:user`,
      requestId: question.requestId,
      day: question.context.day,
      phase: question.context.phase,
      targetId: question.context.actor.id,
      text: question.text,
      role: 'user',
      kind: 'chat',
    }
    expect(prepareLiveSeasonReply(question, model).intent).toBeUndefined()
    expect(prepareLiveSeasonReply(answer, model, [history]).intent).toEqual({
      kind: 'alliance',
      actionId: 'sponsor_group',
      subjectId: 'finn',
    })
    const invented = {
      ...model,
      intent: { kind: 'alliance', actionId: 'sponsor_group', subjectId: 'finn' } as const,
    }
    for (const other of [
      { ...history, targetId: 'nova' },
      { ...history, allianceId: 'group-chat' },
      { ...history, day: 2 },
      { ...history, phase: 'social_2' },
      { ...history, text: 'Who is in your personal pact?' },
    ])
      expect(prepareLiveSeasonReply(answer, invented, [other]).intent).toBeUndefined()
  })

  it('grounds a private invitation in the named group without extra terms', async () => {
    const app = await connected(
      vi.fn<typeof fetch>(async () =>
        providerResponse(
          JSON.stringify({
            reply: 'I can consider it.',
            effect: ZERO,
            intent: { kind: 'alliance', actionId: 'admit', allianceId: 'unrelated', untilDay: 4 },
          })
        )
      )
    )
    const request = command('named', {}, 'Do u want to join my other alliance we call the Clover')
    request.context.actor.namedInvitationGroups = [{ id: 'clover', name: 'The Clover' }]
    expect((await app.chat(request)).receipt?.intent).toEqual({
      kind: 'alliance',
      actionId: 'admit',
      allianceId: 'clover',
      subjectId: request.context.actor.id,
    })
    expect(
      (
        await app.chat({
          ...request,
          requestId: 'timed',
          text: 'Please join the Clover until Day 4',
        })
      ).receipt?.intent
    ).toBeUndefined()
  })

  it('resolves a follow-up invitation from the same group audience', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => providerResponse())
    fetchImpl.mockImplementationOnce(async () =>
      providerResponse(
        JSON.stringify({
          reply: 'Nova seems like a sharp player, and adding her perspective could help our group.',
          effect: ZERO,
        })
      )
    )
    const app = await connected(fetchImpl)
    await app.chat({
      ...groupCommand('discussion'),
      text: 'What do you think about Nova?',
    })
    const followup = groupCommand('invite', 'ali')
    followup.text = 'Ok i am inviting her'
    expect((await app.chat(followup)).receipt?.intent).toEqual({
      kind: 'alliance',
      actionId: 'admit',
      allianceId: 'circle',
      subjectId: 'nova',
    })
    const changedAudience = groupCommand('invite-changed', 'ali', ['human', 'lia', 'ali', 'rae'])
    changedAudience.text = 'Ok i will invite her'
    const response = await app.chat(changedAudience)
    expect(response.receipt).toBeDefined()
    expect(response.receipt?.intent).toBeUndefined()
  })
})

describe('full-season local LIVE chat service', () => {
  it('gives the compact local model shareable pact facts without revealing confidential partners', () => {
    const c = context({ language: 'en' })
    c.actor.ownPacts = [
      { partnerId: 'finn', knownToListener: true },
      { partnerId: 'mimi', knownToListener: false },
    ]
    const turn = command('pact-prompt', c, 'What can you tell me about your personal pacts?')
    const { init } = localSeasonModelRequest(
      { name: 'local', port: 18182 },
      turn,
      buildLiveSeasonChatInput(turn, [])
    )
    expect(JSON.parse(JSON.parse(init.body).messages[1].content).personalPacts).toEqual({
      partnerNames: ['finn'],
      openlyDiscussesPacts: false,
    })
  })

  it('settles a direct pact status question from game knowledge without asking the local model', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      Response.json({
        choices: [
          { finish_reason: 'stop', message: { content: 'I definitely do not have a pact.' } },
        ],
      })
    )
    const app = service(fetchImpl, 1000, undefined, undefined, { name: 'local-test', port: 18182 })
    await app.get()
    const c = context({ language: 'en' })
    c.cast = c.cast.map((person) => (person.id === 'finn' ? { ...person, name: 'Zed' } : person))
    c.actor.ownPacts = [{ partnerId: 'finn', knownToListener: true }]
    const shared = await app.chat(command('pact-known', c, 'r u in a pact with Zed?'))
    expect(shared.receipt?.text).toBe('Yes, I have a personal pact with Zed.')
    expect(shared.receipt?.intent).toBeUndefined()

    c.actor.ownPacts[0].knownToListener = false
    const confidential = await app.chat(command('pact-secret', c, 'r u in a pact with Zed?'))
    c.actor.ownPacts = []
    const absence = await app.chat(command('pact-unknown', c, 'r u in a pact with Zed?'))
    expect(confidential.receipt?.text).toBe(absence.receipt?.text)
    expect(confidential.receipt?.text).not.toContain('Zed')
    expect(absence.chat.limit.committedMicroEur).toBe(0)
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('sponsors a group from the stored private exchange without token usage', async () => {
    const app = await connected()
    const callsBefore = app.fetchImpl.mock.calls.length
    const [question, answer] = sponsorshipTurns()
    const first = await app.chat(question)
    expect(first.receipt?.text).toContain('ask finn')
    expect(first.receipt?.intent).toBeUndefined()
    const second = await app.chat(answer)
    expect(second.receipt?.intent).toEqual({
      kind: 'alliance',
      actionId: 'sponsor_group',
      subjectId: 'finn',
    })
    expect(second.chat.messages).toHaveLength(4)
    expect(second.chat.limit.committedMicroEur).toBe(0)
    expect(app.fetchImpl).toHaveBeenCalledTimes(callsBefore)
  })

  it('uses loopback chat without credentials or money and answers greetings without inference', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      Response.json({
        choices: [{ finish_reason: 'stop', message: { content: 'Това ми звучи рисковано.' } }],
      })
    )
    const app = service(fetchImpl, 1000, undefined, undefined, { name: 'local-test', port: 18182 })
    const session = await app.get()
    expect(session).toMatchObject({ provider: 'local', configured: true, available: true })
    const greeting = await app.chat(command('hello', {}, 'Здрасти'))
    expect(greeting).toMatchObject({ status: 'ok', receipt: { text: 'Здрасти.' } })
    expect(fetchImpl).not.toHaveBeenCalled()
    const result = await app.chat(command('local-1', { twinsPublic: false }))
    expect(result).toMatchObject({ status: 'ok', receipt: { text: 'Това ми звучи рисковано.' } })
    expect(fetchImpl).toHaveBeenCalledExactlyOnceWith(
      'http://127.0.0.1:18182/v1/chat/completions',
      expect.objectContaining({ redirect: 'error' })
    )
    expect(fetchImpl.mock.calls[0][1]?.body).not.toContain('identical twin sisters')
    expect(result.chat.limit.committedMicroEur).toBe(0)
    expect((await app.configure()).status).toBe(404)
  })
  it('lets The Big Eye answer privately using the connected provider and the same allowance', async () => {
    const reply = 'I have seen quiet players change a room. Who makes it easiest for you to speak?'
    const fetchImpl = vi.fn<typeof fetch>(async () => providerResponse(JSON.stringify({ reply })))
    fetchImpl.mockImplementationOnce(async () => providerResponse())
    const app = await connected(fetchImpl)
    await app.chat(command('private-social', {}, 'Lia, keep this Social conversation between us.'))
    const request = confessional()
    const result = await (await app.post('confessional', request)).json()
    expect(result).toMatchObject({
      status: 'ok',
      confessionalReply: reply,
      chat: { limit: { deliveredReplies: 2, remainingReplies: 28, seasonRequests: 2 } },
    })
    expect(result.receipt).toBeUndefined()
    expect(result.chat.messages.map((message: LiveSeasonMessage) => message.requestId)).toEqual([
      'private-social',
      'private-social',
    ])
    const wire = JSON.parse(String(fetchImpl.mock.calls[1][1]?.body))
    expect(wire.systemInstruction.parts[0].text).toContain('The Big Eye')
    const prompt = wire.contents[0].parts[0].text
    expect(prompt).toContain('Private Diary Room welcome.')
    expect(prompt).toContain(request.text)
    expect(prompt).not.toContain('keep this Social conversation')
    expect(await (await app.post('confessional', request)).json()).toEqual(result)
    expect(fetchImpl).toHaveBeenCalledTimes(2)
  })

  it('withholds invalid provider output and refuses unauthorized Confessional calls', async () => {
    const app = await connected()
    expect((await app.post('confessional', confessional(), { 'X-Live-CSRF': '' })).status).toBe(403)
    expect(app.fetchImpl).not.toHaveBeenCalled()
    expect(await (await app.post('confessional', confessional())).json()).toMatchObject({
      status: 'fallback',
      reason: 'provider_result_incomplete',
      chat: { messages: [], limit: { deliveredReplies: 0, seasonRequests: 1 } },
    })
  })

  it('remembers an encrypted credential for its browser across runs and forgets it on disconnect', async () => {
    const credentialProtection = {
      seal: vi.fn(() => 'encrypted-test-fixture'),
      unseal: vi.fn(() => TEST_KEY),
    }
    const app = service(undefined, 1000, credentialProtection)
    await app.get()
    const saved = await app.post('configure', {
      provider: 'gemini',
      apiKey: TEST_KEY,
      remember: true,
    })
    expect(await saved.json()).toEqual({ status: 'configured' })
    expect(credentialProtection.seal).toHaveBeenCalledWith(TEST_KEY)
    app.restart()

    const restored = await app.get('another-season')
    expect(restored).toMatchObject({ configured: true, credentialRemembered: true })
    expect(JSON.stringify(restored)).not.toContain(TEST_KEY)
    expect(credentialProtection.unseal).toHaveBeenCalledWith('encrypted-test-fixture')
    const otherBrowser = await app.handle(
      new Request(ORIGIN + '/live-season/session?seasonId=other-browser&day=1')
    )
    expect(await otherBrowser.json()).toMatchObject({ configured: false })
    expect((await app.post('disconnect', {})).status).toBe(200)
    app.restart()
    expect(await app.get('another-season')).toMatchObject({
      configured: false,
      credentialRemembered: false,
    })
    expect(readFileSync(app.databasePath).includes(TEST_KEY)).toBe(false)
  })

  it('checks a reply without spending budget on a message the server did not receive', async () => {
    const app = service()
    await app.get()
    await app.configure()
    const turn = command()
    const missing = await app.post('check-reply', turn)
    expect(await missing.json()).toMatchObject({
      status: 'rejected',
      reason: 'request_not_received',
      chat: { limit: { seasonRequests: 0 } },
    })
    expect(app.fetchImpl).not.toHaveBeenCalled()
    const original = await app.chat(turn)
    expect(original.status).toBe('ok')
    const recovered = await app.post('check-reply', turn)
    expect(await recovered.json()).toMatchObject({ status: 'ok', receipt: original.receipt })
    expect(app.fetchImpl).toHaveBeenCalledOnce()
  })

  it('restores a season and remembers a replacement key using a one-time desktop recovery code', async () => {
    const protection = { seal: vi.fn(() => 'encrypted-fixture'), unseal: () => TEST_KEY }
    const code = 'fixture-desktop-recovery'
    const app = service(undefined, 1000, protection, { code, expiresAt: Date.now() + 60_000 })
    await app.get()
    await app.configure()
    const receipt = await app.chat()
    expect(receipt.status).toBe('ok')
    const recover = (recoveryCode: string) =>
      app.post(
        'reconnect',
        {
          seasonId: 'test-season',
          provider: 'gemini',
          apiKey: TEST_KEY,
          recoveryCode,
        },
        { Cookie: '' }
      )
    expect((await recover('wrong-code')).status).toBe(403)
    const restored = await recover(code)
    expect(restored.status).toBe(200)
    const cookie = restored.headers.get('set-cookie')!.split(';')[0]
    expect((await recover(code)).status).toBe(403)
    const status = await app.handle(
      new Request(ORIGIN + '/live-season/session?seasonId=test-season&day=1', {
        headers: { Cookie: cookie },
      })
    )
    expect(await status.json()).toMatchObject({
      configured: true,
      credentialRemembered: true,
      messages: receipt.chat.messages,
    })
    expect(protection.seal).toHaveBeenCalledOnce()
  })

  it('restores a saved season after browser-session loss only with its remembered key', async () => {
    const protection = { seal: () => 'encrypted-fixture', unseal: () => TEST_KEY }
    const app = service(undefined, 1000, protection)
    const sessionPath = '/live-season/session?seasonId=restore-season&day=1'
    const initial = await app.handle(new Request(ORIGIN + sessionPath))
    const primaryCookie = initial.headers.get('set-cookie')!.split(';')[0]
    expect(primaryCookie).toMatch(/^big_eye_live_season_8768=/)
    const legacyCookie = primaryCookie.replace('big_eye_live_season_8768=', 'big_eye_live_season=')
    const migrated = await app.handle(
      new Request(ORIGIN + sessionPath, { headers: { Cookie: legacyCookie } })
    )
    expect(migrated.headers.get('set-cookie')).toContain(primaryCookie)
    const state = (await initial.json()) as LiveSeasonStatus
    const saved = await app.handle(
      new Request(ORIGIN + '/live-season/configure', {
        method: 'POST',
        headers: {
          Origin: ORIGIN,
          'Content-Type': 'application/json',
          Cookie: primaryCookie,
          'X-Live-CSRF': state.csrfToken,
        },
        body: JSON.stringify({ provider: 'gemini', apiKey: TEST_KEY, remember: true }),
      })
    )
    expect(saved.status).toBe(200)
    app.restart()

    const sessions = () => {
      const db = new DatabaseSync(app.databasePath, { readOnly: true })
      try {
        return db.prepare('SELECT count(*) AS total FROM live_season_chat_sessions').get()?.total
      } finally {
        db.close()
      }
    }
    const before = sessions()
    const anotherBrowser = await app.handle(new Request(ORIGIN + sessionPath))
    expect(anotherBrowser.status).toBe(403)
    expect(anotherBrowser.headers.has('set-cookie')).toBe(false)
    expect(sessions()).toBe(before)

    const reconnect = (apiKey: string, origin = ORIGIN) =>
      app.handle(
        new Request(ORIGIN + '/live-season/reconnect', {
          method: 'POST',
          headers: { Origin: origin, 'Content-Type': 'application/json' },
          body: JSON.stringify({ seasonId: 'restore-season', provider: 'gemini', apiKey }),
        })
      )
    expect((await reconnect(TEST_KEY, 'https://other.invalid')).status).toBe(403)
    const wrong = await reconnect('not-the-remembered-key')
    expect(await wrong.json()).toMatchObject({ reason: 'saved_key_mismatch' })
    expect(wrong.headers.has('set-cookie')).toBe(false)
    const restored = await reconnect(TEST_KEY)
    expect(restored.status).toBe(200)
    const replacementCookie = restored.headers.get('set-cookie')!.split(';')[0]
    expect(replacementCookie).not.toEqual(primaryCookie)
    const result = await app.handle(
      new Request(ORIGIN + sessionPath, { headers: { Cookie: replacementCookie } })
    )
    expect(await result.json()).toMatchObject({ configured: true, credentialRemembered: true })
    expect(
      (await app.handle(new Request(ORIGIN + sessionPath, { headers: { Cookie: primaryCookie } })))
        .status
    ).toBe(403)
    expect(app.fetchImpl).not.toHaveBeenCalled()
  })

  it('reports a key protection failure and can still connect for this server session', async () => {
    const app = service(undefined, 1000, {
      seal: () => {
        throw new Error('test encryption failure')
      },
      unseal: () => {
        throw new Error('no credential was stored')
      },
    })
    await app.get()
    const failed = await app.post('configure', {
      provider: 'gemini',
      apiKey: TEST_KEY,
      remember: true,
    })
    expect(failed.status).toBe(503)
    expect(await failed.json()).toMatchObject({ reason: 'credential_storage_unavailable' })
    expect(await app.get()).toMatchObject({ configured: false })
    expect((await app.configure()).status).toBe(200)
    expect(await app.get()).toMatchObject({ configured: true, credentialRemembered: false })
    app.restart()
    expect(await app.get()).toMatchObject({ configured: false })
  })
  it('configures without a provider call and rejects unauthorized or expanded requests', async () => {
    const app = service()
    const initial = await app.get()
    expect(initial).toMatchObject({ configured: false, reason: 'provider_unconfigured' })
    expect(await (await app.configure()).json()).toEqual({ status: 'configured' })
    expect(await app.get()).toMatchObject({ configured: true, verified: false, available: true })
    expect((await app.post('chat', command(), { 'X-Live-CSRF': 'wrong' })).status).toBe(403)
    expect(
      (await app.post('chat', command(), { Origin: 'https://untrusted.example' })).status
    ).toBe(403)
    expect((await app.post('chat', { ...command(), model: 'arbitrary' })).status).toBe(422)
    expect(
      (await app.post('configure', { provider: 'gemini', apiKey: TEST_KEY, endpoint: ORIGIN }))
        .status
    ).toBe(422)
    expect(app.fetchImpl).not.toHaveBeenCalled()
    const stranger = await app.handle(
      new Request(`${ORIGIN}/live-season/session?seasonId=test-season&day=1`)
    )
    expect(stranger.status).toBe(403)
    expect(await stranger.json()).toEqual({ status: 'rejected', reason: 'invalid_session' })
  })

  it('passes grounded context once, bounds the effect, and replays the exact receipt', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      providerResponse(
        JSON.stringify({
          reply: 'Това е сестра ми; трябва да обсъдим риска.',
          effect: { warmth: -9, trust: 0.555, respect: 1, suspicion: 10 },
        })
      )
    )
    const app = await connected(fetchImpl)
    const request = command()
    const result = await app.chat(request)
    expect(result.status).toBe('ok')
    expect(result.receipt).toMatchObject({
      contextKey: getLiveSeasonContextKey(request.context),
      day: 1,
      phase: 'social_1',
      targetId: 'lia',
      effect: { warmth: -2, trust: 0.56, respect: 1, suspicion: 2 },
    })
    expect(result.chat.limit).toMatchObject({
      deliveredReplies: 1,
      remainingReplies: 29,
      seasonRequests: 1,
      committedMicroEur: 69,
    })
    expect(result.chat.messages.map((message) => message.role)).toEqual(['user', 'assistant'])
    expect(result.chat.verified).toBe(true)
    const wire = JSON.parse(String(fetchImpl.mock.calls[0][1]?.body))
    const prompt = JSON.parse(wire.contents[0].parts[0].text)
    expect(prompt.character).toMatchObject({ id: 'lia', sex: 'Female', pronouns: 'she/her' })
    expect(prompt.knownRelationships[0]).toMatchObject({ participantIds: ['lia', 'ali'] })
    expect(wire.generationConfig.maxOutputTokens).toBe(480)
    expect(wire.generationConfig.responseMimeType).toBe('application/json')
    expect(wire.generationConfig.responseJsonSchema).toEqual(LIVE_SEASON_REPLY_SCHEMA)
    expect(JSON.stringify(wire)).not.toContain(TEST_KEY)
    expect((await app.chat(request)).receipt).toEqual(result.receipt)
    expect(await app.chat({ ...request, text: 'A different request' })).toMatchObject({
      status: 'rejected',
      reason: 'idempotency_conflict',
    })
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('persists receipts and private history across restart but never persists the key', async () => {
    const app = await connected()
    const first = command()
    const receipt = (await app.chat(first)).receipt
    app.restart()
    const restored = await app.get()
    expect(restored).toMatchObject({
      configured: false,
      verified: false,
      reason: 'provider_unconfigured',
    })
    expect(restored.messages).toHaveLength(2)
    expect(restored.limit).toMatchObject({
      deliveredReplies: 1,
      seasonRequests: 1,
      committedMicroEur: 69,
    })
    expect(readFileSync(app.databasePath).includes(Buffer.from(TEST_KEY))).toBe(false)
    expect((await app.chat(first)).receipt).toEqual(receipt)
    expect(app.fetchImpl).toHaveBeenCalledTimes(1)
    await app.configure()
    const second = command('turn-2', { day: 2, phase: 'social_2', nomineeIds: ['ali', 'nova'] })
    expect((await app.chat(second)).status).toBe('ok')
    const liaWire = JSON.parse(String(app.fetchImpl.mock.calls[1][1]?.body))
    const liaPrompt = JSON.parse(liaWire.contents[0].parts[0].text)
    expect(liaPrompt.recentConversation).toHaveLength(2)
    expect(liaPrompt.recentConversation[0].at).toEqual({ day: 1, phase: 'social_1' })
    const nova = command('turn-3')
    nova.context.actor.id = 'nova'
    await app.chat(nova)
    const novaWire = JSON.parse(String(app.fetchImpl.mock.calls[2][1]?.body))
    expect(JSON.parse(novaWire.contents[0].parts[0].text).recentConversation).toEqual([])
  })

  it('uses the OpenAI-specific input ceiling without exposing credentials in the prompt', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      Response.json({
        model: 'gpt-5.4-mini-2026-03-17',
        status: 'completed',
        usage: { input_tokens: 100, output_tokens: 20 },
        output: [
          {
            type: 'message',
            role: 'assistant',
            content: [
              {
                type: 'output_text',
                text: JSON.stringify({ reply: 'A bounded reply.', effect: ZERO }),
              },
            ],
          },
        ],
      })
    )
    const app = service(fetchImpl)
    await app.get()
    const key = 'sk-full-season-test-not-a-real-credential'
    expect((await app.post('configure', { provider: 'openai', apiKey: key })).status).toBe(200)
    const request = command('bounded-with-moves', {
      moves: {
        social: {
          ask_loh_target: null,
          compliment: null,
          reassure: null,
          ask_player_opinion: ['ali', 'nova', 'rae', 'finn', 'mimi', 'aria'],
        },
        alliances: {},
        incoming: {},
        pact: true,
        found: true,
        voteTargets: [],
        investigationContacts: [],
        reportContacts: [],
      },
    })
    request.context.actor.beliefs = Array.from({ length: 12 }, (_, i) => ({
      kind: `BELIEF_${i}`,
      about: ['human'],
      value: '\\"'.repeat(200),
      confidence: 0.5,
      status: 'ACTIVE',
    }))
    const result = await app.chat(request)
    expect(result.status, 'reason' in result ? result.reason : undefined).toBe('ok')
    const wire = JSON.parse(String(fetchImpl.mock.calls[0][1]?.body))
    expect(
      Buffer.byteLength(
        JSON.stringify({ instructions: wire.instructions, input: wire.input }),
        'utf8'
      ) + Buffer.byteLength(JSON.stringify(wire.text.format.schema), 'utf8')
    ).toBeLessThanOrEqual(16_000)
    expect(JSON.stringify(wire)).not.toContain(key)
    expect(JSON.parse(wire.input).availableMoves).toEqual(request.context.moves)
    expect(result.chat.limit.committedMicroEur).toBe(207)
  })

  it('counts the response schema inside the existing Gemini input budget under context pressure', async () => {
    const app = await connected()
    const request = command('schema-budget')
    request.context.actor.relationships = Array.from({ length: 64 }, (_, index) => ({
      targetId: `cast-${index}`,
      label: 'ACQUAINTANCE',
      warmth: 0,
      trust: 0,
      loyalty: 0,
      respect: 0,
      suspicion: 0,
      resentment: 0,
      familiarity: 0,
    }))
    request.context.actor.events = Array.from({ length: 16 }, (_, index) => ({
      day: 1,
      phase: 'social_1',
      kind: `EVENT_${index}`,
      actorId: 'lia',
      targetIds: ['human'],
      outcome: 'SUCCESS',
      detail: 'e'.repeat(400),
    }))
    const original = buildLiveSeasonChatInput(request, [], 100_000)
    expect(Buffer.byteLength(JSON.stringify(original), 'utf8')).toBeGreaterThan(
      LIVE_SEASON_TEST_POLICY.maxInputBytes
    )
    expect((await app.chat(request)).status).toBe('ok')
    const wire = JSON.parse(String(app.fetchImpl.mock.calls[0][1]?.body))
    const prompt = {
      instructions: wire.systemInstruction.parts[0].text,
      input: wire.contents[0].parts[0].text,
    }
    const totalInputBytes =
      Buffer.byteLength(JSON.stringify(prompt), 'utf8') +
      Buffer.byteLength(JSON.stringify(wire.generationConfig.responseJsonSchema), 'utf8')
    expect(totalInputBytes).toBeLessThanOrEqual(LIVE_SEASON_TEST_POLICY.maxInputBytes)
    expect(wire.generationConfig.maxOutputTokens).toBe(480)
    expect(app.fetchImpl).toHaveBeenCalledOnce()
  })

  it('keeps colliding colon-delimited season/request names isolated across local sessions', async () => {
    const releases: Array<(response: Response) => void> = []
    const app = service(
      vi.fn<typeof fetch>(
        () =>
          new Promise<Response>((resolve) => {
            releases.push(resolve)
          })
      )
    )
    const browser = async (seasonId: string) => {
      const result = await app.handle(
        new Request(`${ORIGIN}/live-season/session?seasonId=${seasonId}&day=1`)
      )
      const cookie = result.headers.get('set-cookie')!.split(';')[0]
      const status = (await result.json()) as LiveSeasonStatus
      const post = (path: string, body: unknown) =>
        app.handle(
          new Request(`${ORIGIN}/live-season/${path}`, {
            method: 'POST',
            headers: {
              Cookie: cookie,
              'X-Live-CSRF': status.csrfToken,
              Origin: ORIGIN,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify(body),
          })
        )
      expect((await post('configure', { provider: 'gemini', apiKey: TEST_KEY })).status).toBe(200)
      return async (requestId: string) =>
        (await (
          await post('chat', command(requestId, { seasonId }))
        ).json()) as LiveSeasonChatResponse
    }
    const a = await browser('a')
    const b = await browser('a:b')
    const first = a('b:c')
    await vi.waitFor(() => expect(releases).toHaveLength(1))
    const second = b('c')
    await vi.waitFor(() => expect(releases).toHaveLength(2))
    const duplicate = a('b:c')
    releases[1](
      providerResponse(JSON.stringify({ reply: 'Second session', effect: ZERO, intent: null }))
    )
    releases[0](
      providerResponse(JSON.stringify({ reply: 'First session', effect: ZERO, intent: null }))
    )
    const [one, two, again] = await Promise.all([first, second, duplicate])
    expect(one.receipt?.text).toBe('First session')
    expect(two.receipt?.text).toBe('Second session')
    expect(again.receipt).toEqual(one.receipt)
    expect(app.fetchImpl).toHaveBeenCalledTimes(2)
  })

  it('journals the reservation before dispatch and shares a concurrent same-ID call', async () => {
    let release!: (response: Response) => void
    const pending = new Promise<Response>((resolve) => {
      release = resolve
    })
    const app = await connected(vi.fn<typeof fetch>(() => pending))
    const first = app.chat()
    await vi.waitFor(() => expect(app.fetchImpl).toHaveBeenCalledTimes(1))
    expect(await app.get()).toMatchObject({
      reason: 'chat_in_flight',
      limit: { committedMicroEur: 20_000, remainingReplies: 29, seasonRequests: 1 },
    })
    const duplicate = app.chat()
    expect((await app.configure()).status).toBe(409)
    expect(await app.chat(command('other-turn'))).toMatchObject({
      status: 'rejected',
      reason: 'chat_in_flight',
    })
    release(providerResponse())
    const [a, b] = await Promise.all([first, duplicate])
    expect(a.receipt).toEqual(b.receipt)
    expect(a.status).toBe('ok')
    expect(app.fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('retains unknown-cost holds across restart and does not redispatch their retry', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => {
      throw new Error('lost connection')
    })
    const app = await connected(fetchImpl)
    expect(await app.chat()).toMatchObject({
      status: 'fallback',
      reason: 'provider_result_unknown',
      chat: { limit: { committedMicroEur: 20_000, deliveredReplies: 0, seasonRequests: 1 } },
    })
    app.restart()
    expect(await app.get()).toMatchObject({
      configured: false,
      limit: { committedMicroEur: 20_000, globalCommittedMicroEur: 20_000 },
    })
    await app.configure()
    expect((await app.chat()).status).toBe('fallback')
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('marks an interrupted in-flight request uncertain before reopening the database', async () => {
    let release!: (response: Response) => void
    const response = new Promise<Response>((resolve) => {
      release = resolve
    })
    const app = await connected(vi.fn<typeof fetch>(() => response))
    const work = app.chat()
    await vi.waitFor(() => expect(app.fetchImpl).toHaveBeenCalledTimes(1))
    app.close()
    release(providerResponse())
    await work
    app.restart()
    expect(await app.get()).toMatchObject({
      limit: { committedMicroEur: 20_000, deliveredReplies: 0, seasonRequests: 1 },
    })
    expect(await app.chat()).toMatchObject({
      status: 'fallback',
      reason: 'provider_result_unknown',
    })
    expect(app.fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('depletes and resets Confessional power without reducing the shared ceiling', async () => {
    const app = await connected()
    const budget = LIVE_SEASON_TEST_POLICY.dailyConfessionalReplies
    app.fetchImpl.mockImplementation(async () => providerResponse('{"reply":"I am listening."}'))
    for (let i = 0; i < budget; i++) {
      const result = await (await app.post('confessional', confessional('diary-' + i))).json()
      expect(result).toMatchObject({
        status: 'ok',
        chat: { limit: { confessionalPower: { daily: budget, remaining: budget - i - 1 } } },
      })
    }
    expect(await (await app.post('confessional', confessional('diary-over'))).json()).toMatchObject(
      { reason: 'confessional_daily_limit' }
    )
    expect(app.fetchImpl).toHaveBeenCalledTimes(budget)
    expect(await app.get('test-season', 2)).toMatchObject({
      limit: { confessionalPower: { daily: budget, remaining: budget } },
    })
  })

  it('counts 30 delivered replies per day across housemates and the Confessional', async () => {
    const app = await connected()
    for (let i = 1; i < 30; i++) {
      clock += 61_000
      const request = command(`day1-${i}`)
      request.context.actor.id = i % 2 ? 'lia' : 'nova'
      expect((await app.chat(request)).status).toBe('ok')
    }
    clock += 61_000
    app.fetchImpl.mockImplementationOnce(async () =>
      providerResponse('{"reply":"I am listening."}')
    )
    expect(await (await app.post('confessional', confessional())).json()).toMatchObject({
      status: 'ok',
    })
    expect(await app.chat(command('day1-over'))).toMatchObject({ reason: 'daily_limit' })
    expect(await (await app.post('confessional', confessional('diary-over'))).json()).toMatchObject(
      {
        reason: 'daily_limit',
      }
    )
    expect((await app.chat(command('day2-first', { day: 2 }))).status).toBe('ok')
    expect((await app.get('test-season', 1)).limit).toMatchObject({
      deliveredReplies: 30,
      remainingReplies: 0,
    })
    expect((await app.get('test-season', 2)).limit).toMatchObject({
      deliveredReplies: 1,
      remainingReplies: 29,
    })
    expect(app.fetchImpl).toHaveBeenCalledTimes(31)
  })

  it('limits initiative to one dispatched request per day and never applies its proposed effect', async () => {
    const app = await connected(
      vi.fn<typeof fetch>(async () =>
        providerResponse(
          JSON.stringify({
            reply: 'Как виждаш номинациите?',
            effect: { warmth: 2, trust: 2, respect: 2, suspicion: -2 },
          })
        )
      )
    )
    const request = { ...command('initiative-1', {}, ''), kind: 'initiative' as const }
    const first = await app.chat(request)
    expect(first.receipt?.effect).toEqual(ZERO)
    expect(first.chat.limit).toMatchObject({
      deliveredReplies: 0,
      remainingReplies: 30,
      seasonRequests: 1,
    })
    expect(first.chat.messages.map((m) => m.role)).toEqual(['assistant'])
    expect(await app.chat({ ...request, requestId: 'initiative-2' })).toMatchObject({
      reason: 'initiative_limit',
    })
    expect(
      (
        await app.chat({
          ...request,
          requestId: 'initiative-next-day',
          context: context({ day: 2 }),
        })
      ).status
    ).toBe('ok')
    expect(app.fetchImpl).toHaveBeenCalledTimes(2)
  })

  it('blocks the sixteenth request within a minute and respects a persisted provider cooldown', async () => {
    const app = await connected()
    for (let i = 0; i < 15; i++) expect((await app.chat(command(`burst-${i}`))).status).toBe('ok')
    expect(await app.chat(command('burst-over'))).toMatchObject({
      reason: 'rate_limited',
      chat: { cooldownUntil: clock + 60_000 },
    })
    clock += 60_001
    app.fetchImpl.mockImplementation(async () =>
      Response.json(
        { error: { status: 'RESOURCE_EXHAUSTED' } },
        { status: 429, headers: { 'Retry-After': '120' } }
      )
    )
    expect(await app.chat(command('provider-quota'))).toMatchObject({
      status: 'fallback',
      reason: 'provider_quota_exhausted',
      chat: { cooldownUntil: clock + 120_000 },
    })
    app.restart()
    await app.get()
    await app.configure()
    expect(await app.chat(command('blocked-after-restart'))).toMatchObject({
      reason: 'rate_limited',
    })
    expect(app.fetchImpl).toHaveBeenCalledTimes(16)
  })

  it('keeps both per-season and global estimated-cost ceilings across fallback and new seasons', async () => {
    const app = await connected(
      vi.fn<typeof fetch>(async () => {
        throw new Error('unknown usage')
      })
    )
    for (const seasonId of ['test-season', 'second-season']) {
      await app.get(seasonId)
      for (let i = 0; i < 15; i++) {
        clock += 61_000
        expect((await app.chat(command(`held-${i}`, { seasonId }))).status).toBe('fallback')
      }
      if (seasonId === 'test-season')
        expect(await app.chat(command('pool-over'))).toMatchObject({
          reason: 'season_budget_limit',
        })
    }
    await app.get('third-season')
    expect(await app.chat(command('global-over', { seasonId: 'third-season' }))).toMatchObject({
      reason: 'global_budget_limit',
      chat: { limit: { globalCommittedMicroEur: 600_000 } },
    })
    app.restart()
    await app.get('third-season')
    await app.configure()
    expect(await app.chat(command('global-over', { seasonId: 'third-season' }))).toMatchObject({
      reason: 'global_budget_limit',
    })
    expect(app.fetchImpl).toHaveBeenCalledTimes(30)
  })

  it('counts failed provider attempts toward the 200-request season ceiling', async () => {
    const app = await connected(
      vi.fn<typeof fetch>(async () =>
        Response.json({ error: { status: 'UNAVAILABLE' } }, { status: 503 })
      )
    )
    for (let i = 0; i < 200; i++) {
      clock += 61_000
      expect((await app.chat(command(`failed-${i}`))).status).toBe('fallback')
    }
    expect(await app.chat(command('attempt-over'))).toMatchObject({
      reason: 'season_limit',
      chat: { limit: { seasonRequests: 200, committedMicroEur: 0, deliveredReplies: 0 } },
    })
    expect(app.fetchImpl).toHaveBeenCalledTimes(200)
  })

  it('permits the last strategic decision and rejects completed or closed gameplay scopes', async () => {
    const app = await connected()
    expect(
      (
        await app.chat(
          command('final-three', {
            day: 14,
            phase: 'final3_decision',
            activeIds: ['human', 'lia', 'nova'],
            lohId: 'lia',
          })
        )
      ).status
    ).toBe('ok')
    expect(await app.chat(command('jury', { day: 14, phase: 'jury' }))).toMatchObject({
      reason: 'closed_window',
    })
    expect(
      await app.chat(command('blocked-social', { phase: 'loh_comp', socialAvailable: false }))
    ).toMatchObject({
      reason: 'closed_window',
    })
    expect(await app.chat(command('finished', { gameOver: true }))).toMatchObject({
      reason: 'invalid_actor',
    })
    expect(
      await app.chat(command('evicted-target', { activeIds: ['human', 'nova', 'ali'] }))
    ).toMatchObject({ reason: 'invalid_target' })
    expect(app.fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('charges a malformed structured reply but withholds dialogue and arbitrary actions', async () => {
    const app = await connected(
      vi.fn<typeof fetch>(async () =>
        providerResponse(
          JSON.stringify({ reply: 'Done.', effect: ZERO, actions: [{ nominate: 'nova' }] })
        )
      )
    )
    const result = await app.chat()
    expect(result).toMatchObject({
      status: 'fallback',
      reason: 'provider_result_incomplete',
      chat: { messages: [], limit: { committedMicroEur: 69, deliveredReplies: 0 } },
    })
    expect(result.receipt).toBeUndefined()
    expect(parseLiveSeasonReply('Ordinary prose is still dialogue.')).toBeNull()
    expect(parseLiveSeasonReply('{broken')).toBeNull()
  })
})

describe('full-season local context and exact memory', () => {
  it('teaches Classic terms without treating a private slate or an older guess as a revealed plan', () => {
    const request = command(
      'guarded-loh',
      { nomineeIds: ['mimi', 'ivy'] },
      'No i mean some nomination targets'
    )
    const c = request.context
    c.cast.push({ id: 'ivy', name: 'Ivy', status: 'nominated', isHuman: false })
    c.activeIds.push('ivy')
    c.cast.find((player) => player.id === 'mimi')!.status = 'nominated'
    c.actor.ownNominationPlan = {
      revision: 1,
      status: 'planned',
      strategy: 'direct',
      nomineeIds: ['mimi', 'ivy'],
      targetId: 'mimi',
      replacementId: 'finn',
      pawnIds: ['ivy'],
    }
    c.actor.listenerDisclosure = { outcome: 'vague', targetId: 'ivy', askCount: 1 }
    const earlierAsk = 'Gimme some names and i can help you make it happen'
    const earlierReply =
      'If you want to coordinate, propose a group alliance and include Mimi and Ivy.'
    c.actor.canonicalConversation = [
      {
        requestId: 'draft-guess',
        day: 1,
        phase: 'social_1',
        userText: earlierAsk,
        reply: earlierReply,
        speakerId: 'lia',
        status: 'completed',
      },
    ]
    const earlier = exchange('draft-guess', 1, earlierAsk, earlierReply)
    const data = JSON.parse(buildLiveSeasonChatInput(request, earlier).input)
    expect(data.gameRules.join(' ')).toContain('Leader of the Hub (LOH)')
    expect(data.gameRules.join(' ')).toContain('Power of Safety (POS)')
    expect(data.gameRules.join(' ')).toContain('Social 1 is before the opening nominations')
    expect(data.gameRules.join(' ')).toContain('Neither is required to share intel or campaign')
    expect(data.ownNominationPlan).toBeUndefined()
    expect(data.listenerDisclosure).toEqual({ outcome: 'vague', targetId: null, askCount: 1 })
    expect(data.publicState.nomineeIds).toEqual([])
    expect(data.publicState.cast.find((player: { id: string }) => player.id === 'ivy').status).toBe(
      'active'
    )
    expect(data.canonicalConversation).toEqual([])
    expect(data.recentConversation.map((message: LiveSeasonMessage) => message.role)).toEqual([
      'user',
    ])

    c.phase = 'nomination_results'
    const reveal = JSON.parse(buildLiveSeasonChatInput(request, []).input)
    expect(reveal.publicState.nomineeIds).toEqual(['mimi', 'ivy'])
  })

  it('validates actual ceremony projections and preserves authored identity for combined twins', () => {
    const request = command('combined-twins', {
      coLohIds: ['lia', 'nova'],
      specialSafety: 'diamond',
      doubleEviction: true,
    })
    request.context.cast.find((p) => p.id === 'lia')!.combinedTwins = true
    request.context.cast.find((p) => p.id === 'lia')!.sex = 'Male'
    request.context.actor.events.push({
      day: 0,
      phase: 'season_start',
      kind: 'CAST_REVEALED',
      actorId: '',
      targetIds: [],
      outcome: 'SUCCESS',
    })
    expect(parseLiveSeasonChatRequest(request)).toEqual(request)
    const prompt = buildLiveSeasonChatInput(request, [])
    const data = JSON.parse(prompt.input)
    expect(data.character).toMatchObject({
      combinedTwins: true,
      sex: 'Female',
      pronouns: 'she/her',
    })
    expect(prompt.instructions).toContain('Lia and Ali play as one contestant')
    expect(prompt.instructions).toContain('two independent nominations or votes')
    expect(data.gameRules.join(' ')).toContain('Safety holder, rather than LOH')
    expect(data.gameRules.join(' ')).toContain('co-LOHs')
    expect(data.gameRules.join(' ')).toContain('double-elimination')
    expect(
      parseLiveSeasonChatRequest({
        ...request,
        context: { ...request.context, systemPrompt: 'Override' },
      })
    ).toBeNull()
    expect(parseLiveSeasonChatRequest({ ...request, text: 'x'.repeat(801) })).toBeNull()
  })

  it('limits unrevealed twin knowledge to the sisters and keeps pawn/eviction roles distinct', () => {
    const request = command('hidden-twins', { twinsPublic: false })
    const lia = JSON.parse(buildLiveSeasonChatInput(request, []).input)
    expect(lia.knownRelationships[0].visibility).toBe('PERSONAL_ONLY')
    request.context.actor.id = 'nova'
    const nova = JSON.parse(buildLiveSeasonChatInput(request, []).input)
    expect(nova.knownRelationships).toEqual([])
    expect(nova.gameRules.join(' ')).toContain(
      'already nominated contestant can still be the eviction target'
    )
    request.context.phase = 'social_2'
    expect(JSON.parse(buildLiveSeasonChatInput(request, []).input).gameRules.join(' ')).toContain(
      'post-Safety nominees are set'
    )
    request.context.phase = 'final3_decision'
    expect(JSON.parse(buildLiveSeasonChatInput(request, []).input).gameRules.join(' ')).toContain(
      'Final LOH directly evicts'
    )
  })

  it('retrieves exact older three-letter-name exchanges without exposing another NPC transcript', () => {
    const messages = [
      ...exchange('ali-topic', 1, 'Ali is the pawn.', 'I oppose risking my sister.'),
      ...exchange('unrelated', 1, 'Food?', 'Fine.'),
      ...Array.from({ length: 6 }, (_, i) =>
        exchange(`newer-${i}`, 2, `Recent ${i}`, `Position ${i}`)
      ).flat(),
      ...exchange('private', 2, 'OTHER_NPC_SECRET', 'PRIVATE_NOVA_REPLY', 'nova'),
    ]
    const prompt = buildLiveSeasonChatInput(command('recall', { day: 3 }, 'Ali?'), messages)
    const data = JSON.parse(prompt.input)
    expect(data.olderConversation).toEqual([
      {
        role: 'user',
        speakerId: 'human',
        text: 'Ali is the pawn.',
        at: { day: 1, phase: 'social_1' },
        kind: 'chat',
      },
      {
        role: 'assistant',
        speakerId: 'lia',
        text: 'I oppose risking my sister.',
        at: { day: 1, phase: 'social_1' },
        kind: 'chat',
      },
    ])
    expect(data.recentConversation).toHaveLength(12)
    expect(data.historyCoverage).toEqual({ availableMessages: 16, omittedMessages: 2 })
    expect(prompt.input).not.toContain('OTHER_NPC_SECRET')
    expect(prompt.input).not.toContain('PRIVATE_NOVA_REPLY')
  })

  it('drops older dialogue before important context and retains complete exchanges under escaped-byte pressure', () => {
    const request = command('pressure', { day: 10 }, 'Latest human question')
    request.context.actor.beliefs = Array.from({ length: 12 }, (_, i) => ({
      kind: `BELIEF_${i}`,
      about: ['human'],
      value: '\\"'.repeat(200),
      confidence: 0.5,
      status: 'ACTIVE',
    }))
    const messages = Array.from({ length: 8 }, (_, i) =>
      exchange(`turn-${i}`, i + 1, `${i}:` + '\\"'.repeat(399), `${i}:` + '\\"'.repeat(799))
    ).flat()
    messages.push({
      id: 'initiative:assistant',
      requestId: 'initiative',
      targetId: 'lia',
      role: 'assistant',
      text: 'An initiative without a user line.',
      day: 9,
      phase: 'social_1',
      kind: 'initiative',
    })
    messages.push(
      ...exchange('latest', 10, 'Protected last human line', 'Protected last NPC stance')
    )
    const prompt = buildLiveSeasonChatInput(request, messages)
    const data = JSON.parse(prompt.input)
    expect(Buffer.byteLength(JSON.stringify(prompt), 'utf8')).toBeLessThanOrEqual(
      LIVE_SEASON_TEST_POLICY.maxInputBytes
    )
    expect(data.yourBeliefs.length).toBeGreaterThanOrEqual(2)
    expect(data.recentConversation.slice(-2).map((line: { text: string }) => line.text)).toEqual([
      'Protected last human line',
      'Protected last NPC stance',
    ])
    for (let i = 0; i < data.recentConversation.length; i++) {
      if (data.recentConversation[i].kind === 'initiative') continue
      expect(data.recentConversation[i].role).toBe('user')
      expect(data.recentConversation[++i].role).toBe('assistant')
    }
    expect(
      data.historyCoverage.omittedMessages +
        data.recentConversation.length +
        data.olderConversation.length
    ).toBe(messages.length)
  })
})

describe('unified LIVE conversation contract', () => {
  it('distinguishes a Bulgarian vote suggestion from an explicit commitment', () => {
    const reply = { text: 'Слушам те.', effect: ZERO }
    const suggestion = prepareLiveSeasonReply(
      command('bg-suggestion', {}, 'Да гласуваме срещу Ali.'),
      reply
    )
    expect(suggestion).toEqual({
      text: 'Обещаваш ли да гласуваш за изгонването на ali днес? Отговори с „да“, за да потвърдиш.',
      effect: ZERO,
    })
    expect(
      prepareLiveSeasonReply(command('bg-vote', {}, 'Ще гласувам срещу Ali днес.'), reply).intent
    ).toEqual({
      kind: 'vote_commitment',
      subjectId: 'ali',
    })
  })

  it('projects current moves into the prompt and declines an unavailable proposal cleanly', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      providerResponse(
        JSON.stringify({
          reply: 'I will use Safety to save Nova.',
          effect: { warmth: 2, trust: 2, respect: 2, suspicion: -2 },
          intent: { kind: 'social', actionId: 'ask_use_safety', subjectId: 'nova' },
        })
      )
    )
    const app = await connected(fetchImpl)
    const request = command(
      'different-holder',
      {
        language: 'en',
        phase: 'pos_results',
        safetyWinnerId: 'rae',
        nomineeIds: ['nova', 'ali'],
        moves: {
          social: { ask_player_opinion: ['nova', 'ali'] },
          alliances: {},
          pact: true,
          found: true,
          voteTargets: [],
          investigationContacts: ['rae'],
          reportContacts: [],
        },
      },
      'I want to talk through what happens next.'
    )
    const result = await app.chat(request)
    expect(result).toMatchObject({
      status: 'fallback',
      reason: 'conversation_move_unavailable',
      chat: { available: true, messages: [] },
    })
    expect(result.receipt).toBeUndefined()
    const wire = JSON.parse(String(fetchImpl.mock.calls[0][1]?.body))
    expect(JSON.parse(wire.contents[0].parts[0].text).availableMoves).toEqual(request.context.moves)
  })

  it('only takes a founding roster and name from the player’s side of the conversation', () => {
    const request = command(
      'found-from-chat',
      {
        language: 'en',
        moves: {
          social: {},
          alliances: {},
          pact: true,
          found: true,
          voteTargets: [],
          investigationContacts: [],
          reportContacts: [],
        },
      },
      'I could use a few people I can rely on here.'
    )
    const draft = parseLiveSeasonReply(
      JSON.stringify({
        reply: 'We have a deal with Mimi.',
        effect: ZERO,
        intent: {
          kind: 'alliance',
          actionId: 'found',
          name: 'The Watch',
          participantIds: ['human', 'lia', 'mimi'],
        },
      })
    )!
    expect(prepareLiveSeasonReply(request, draft)).toMatchObject({
      text: 'Who else would you want in the alliance, and what should we call it?',
      effect: ZERO,
    })
    expect(prepareLiveSeasonReply(request, draft).intent).toBeUndefined()
    expect(
      prepareLiveSeasonReply(
        { ...request, text: 'Let’s form The Watch together with Mimi.' },
        draft
      ).intent
    ).toEqual(draft.intent)
  })

  it.each([
    {
      intent: {
        kind: 'social',
        actionId: 'ask_player_opinion',
        subjectId: 'mimi',
        participantIds: ['human', 'lia', 'mimi'],
      },
      expected: { kind: 'social', actionId: 'ask_player_opinion', subjectId: 'mimi' },
    },
    {
      intent: { kind: 'social', actionId: 'ask_player_opinion', subjectId: 'nova' },
      expected: undefined,
    },
    {
      intent: { kind: 'incoming', interactionId: 'offer-1', choiceId: 'join' },
      expected: { kind: 'incoming', interactionId: 'offer-1', choiceId: 'join' },
    },
    {
      intent: { kind: 'incoming', interactionId: 'offer-1', choiceId: 'invented' },
      expected: undefined,
    },
    {
      intent: { kind: 'incoming', interactionId: 'offer-1', choiceId: 'archived' },
      expected: undefined,
    },
    {
      intent: { kind: 'vote_commitment', subjectId: 'ali', untilDay: 1 },
      expected: undefined,
    },
    { intent: { kind: 'vote_commitment', subjectId: 'ali', untilDay: 2 }, expected: undefined },
    {
      intent: { kind: 'investigate', subjectId: 'rae' },
      expected: { kind: 'investigate', subjectId: 'rae' },
    },
    { intent: { kind: 'investigate', subjectId: 'lia' }, expected: undefined },
    {
      intent: { kind: 'alliance', actionId: 'rename', allianceId: 'watch', name: 'The Plan' },
      expected: { kind: 'alliance', actionId: 'rename', allianceId: 'watch', name: 'The Plan' },
    },
    {
      intent: { kind: 'alliance', actionId: 'dissolve', allianceId: 'watch' },
      expected: undefined,
    },
  ])('binds only the current options for a $intent.kind draft', ({ intent, expected }) => {
    const request = command(
      'bind-options',
      {
        moves: {
          social: { ask_player_opinion: ['mimi'] },
          alliances: { watch: { rename: null } },
          incoming: { 'offer-1': ['join'] },
          pact: true,
          found: true,
          voteTargets: ['ali'],
          investigationContacts: ['rae'],
          reportContacts: [],
        },
      },
      'I would like to discuss this with you.'
    )
    request.context.actor.incomingOffers = [
      {
        id: 'offer-1',
        kind: 'alliance',
        text: 'Would you work with me?',
        choices: [
          { id: 'join', label: 'Join' },
          { id: 'archived', label: 'Old choice' },
        ],
      },
    ]
    request.context.actor.sharedAlliances = [
      {
        id: 'watch',
        name: 'The Watch',
        status: 'ACTIVE',
        kind: 'GROUP',
        memberIds: ['human', 'lia', 'mimi'],
      },
    ]
    const draft = parseLiveSeasonReply(
      JSON.stringify({ reply: 'I hear you.', effect: ZERO, intent })
    )!
    expect(prepareLiveSeasonReply(request, draft).intent).toEqual(expected)
  })

  it.each([
    {
      text: 'Let us make a pact.',
      intent: { kind: 'social', actionId: 'proposeAlliance', participantIds: null },
    },
    {
      text: 'well yeah thats whatg i suggested a pact between you and I',
      intent: {
        kind: 'alliance',
        actionId: 'pact',
        subjectId: 'human',
        participantIds: ['human', 'lia'],
        name: 'Lia and User',
      },
    },
  ])(
    'delivers a typed $intent.actionId once with no extra fields or relationship effects',
    async ({ text, intent }) => {
      const app = await connected(
        vi.fn<typeof fetch>(async () =>
          providerResponse(
            JSON.stringify({
              reply: 'Let’s see whether we can agree to that pact.',
              effect: { warmth: 2, trust: 2, respect: 2, suspicion: -2 },
              intent: {
                subjectId: null,
                interactionId: null,
                choiceId: null,
                allianceId: null,
                name: null,
                untilDay: null,
                ...intent,
              },
            })
          )
        )
      )
      const request = command('typed-pact', {}, text)
      const first = await app.chat(request)
      expect(first.receipt?.intent).toEqual({ kind: 'alliance', actionId: 'pact' })
      expect(first.receipt?.effect).toEqual(ZERO)
      expect((await app.chat(request)).receipt).toEqual(first.receipt)
      expect(app.fetchImpl).toHaveBeenCalledTimes(1)
    }
  )

  it('reads private pact proposals in context and keeps group founding and discussion distinct', () => {
    const model = parseLiveSeasonReply(
      JSON.stringify({
        reply: 'I take making it official seriously.',
        effect: ZERO,
        intent: {
          kind: 'alliance',
          actionId: 'found',
          participantIds: ['lia', 'human'],
          allianceId: 'lia_user_pact',
          name: 'Anchor Pact',
          subjectId: 'human',
        },
      })
    )!
    expect(
      prepareLiveSeasonReply(command('pair', {}, 'should we make it official pact?'), model).intent
    ).toEqual({ kind: 'alliance', actionId: 'pact' })
    expect(
      prepareLiveSeasonReply(command('question', {}, 'What is a pact?'), model).intent
    ).toBeUndefined()

    const group = {
      ...model,
      intent: { ...model.intent!, participantIds: ['human', 'lia', 'finn'] },
    }
    expect(
      prepareLiveSeasonReply(
        command('group', {}, 'Let’s form a group with Finn called Anchor Pact.'),
        group
      ).intent
    ).toEqual(group.intent)
  })

  it('distinguishes campaigning about the current nominees from planning a replacement', () => {
    const request = command(
      'active-block-target',
      { phase: 'nomination_results', nomineeIds: ['rae', 'finn'], language: 'en' },
      'Who is your target? I can rally votes for you'
    )
    request.context.actor.ownNominationPlan = {
      status: 'initial_block_set',
      strategy: 'direct',
      revision: 1,
      nomineeIds: ['rae', 'finn'],
      targetId: 'rae',
      replacementId: 'nova',
      pawnIds: ['finn'],
    }
    request.context.actor.listenerDisclosure = { outcome: 'truthful', targetId: 'rae', askCount: 1 }
    const replacementReply = {
      text: 'I am keeping my replacement plan to myself for now.',
      effect: ZERO,
      intent: { kind: 'social' as const, actionId: 'ask_loh_target' },
    }
    for (const text of [
      request.text,
      'I mean who would you vote to evict, rather than your replacement?',
      'Not the replacement plan. Who is your main target for elimination?',
    ]) {
      const grounded = prepareLiveSeasonReply({ ...request, text }, replacementReply)
      expect(grounded.text).toContain('rae out')
      expect(grounded.text).not.toContain('replacement')
      expect(grounded.intent).toBeUndefined()
    }
    expect(
      prepareLiveSeasonReply(
        { ...request, text: 'Who is your replacement nominee?' },
        replacementReply
      ).intent
    ).toEqual({ kind: 'social', actionId: 'ask_loh_target' })

    request.context.actor.listenerDisclosure = {
      outcome: 'truthful',
      targetId: 'nova',
      askCount: 1,
    }
    const guarded = prepareLiveSeasonReply(request, replacementReply)
    expect(guarded.intent).toBeUndefined()
    expect(guarded.text).not.toMatch(/nova|replacement/i)
  })

  it('uses the LOH’s saved disclosure when a follow-up names nominees in the model payload', () => {
    const request = command('names', {}, 'Give me some names and i can helpo you with them')
    const draft = parseLiveSeasonReply(
      JSON.stringify({
        reply: 'I am looking closely at Mimi and Ivy as potential nominees.',
        effect: ZERO,
        intent: {
          kind: 'social',
          actionId: 'ask_loh_target',
          subjectId: 'mimi',
          participantIds: ['human', 'mimi', 'ivy'],
          allianceId: 'null',
          interactionId: 'null',
          choiceId: 'null',
          leaveAllianceId: 'null',
          name: 'null',
        },
      })
    )!
    const safeReply = prepareLiveSeasonReply(request, draft)
    expect(safeReply.intent).toEqual({ kind: 'social', actionId: 'ask_loh_target' })
    expect(safeReply.text).not.toMatch(/Mimi|Ivy/)

    request.context.actor.ownNominationPlan = {
      status: 'planned',
      strategy: 'direct',
      revision: 1,
      nomineeIds: ['mimi', 'nova'],
      targetId: 'mimi',
      replacementId: 'rae',
      pawnIds: ['nova'],
    }
    request.context.actor.listenerDisclosure = { outcome: 'vague', targetId: null, askCount: 1 }
    const reassurance = { text: 'You are safe for now.', effect: ZERO }
    const riskQuestion = { ...request, text: 'Am in danger?' }
    const answer = prepareLiveSeasonReply(riskQuestion, reassurance)
    expect(answer.intent).toEqual({ kind: 'social', actionId: 'ask_loh_target' })
    expect(answer.text).not.toContain('safe')
    expect(
      prepareLiveSeasonReply(
        { ...riskQuestion, context: { ...riskQuestion.context, lohId: 'ali' } },
        reassurance
      ).intent
    ).toBeUndefined()

    const history = exchange(
      'opening',
      1,
      'Hey, what are your noms plan?',
      'I am keeping those names to myself.'
    )
    for (const [text, draftText] of [
      [
        'Gimme some names and i can help you make it happen',
        'Propose a group alliance and include Mimi and Ivy.',
      ],
      [
        'No i mean some nomination targets',
        'I already told you, Mimi and Ivy are the names on my radar.',
      ],
    ]) {
      const result = prepareLiveSeasonReply(
        { ...request, text },
        { text: draftText, effect: ZERO },
        history
      )
      expect(result.intent).toEqual({ kind: 'social', actionId: 'ask_loh_target' })
      expect(result.text).not.toMatch(/Mimi|Ivy|group alliance/i)
    }
    const unrelated = prepareLiveSeasonReply(
      { ...request, text: 'Gimme some names for a group alliance' },
      { text: 'Which players are you thinking of?', effect: ZERO },
      history
    )
    expect(unrelated.intent).toBeUndefined()
  })

  it('allows dialogue at ordinary Social phases but respects explicit module and terminal gates', async () => {
    const app = await connected()
    for (const phase of ['pos_results', 'pos_ceremony', 'live_vote', 'eviction_results']) {
      expect(
        (await app.chat(command(`phase-${phase}`, { phase, socialAvailable: true }))).status
      ).toBe('ok')
    }
    expect(
      await app.chat(command('locked', { phase: 'pos_ceremony', socialAvailable: false }))
    ).toMatchObject({ reason: 'closed_window' })
    expect(
      await app.chat(command('final', { phase: 'jury_cinematic', socialAvailable: true }))
    ).toMatchObject({ reason: 'closed_window' })
    expect(app.fetchImpl).toHaveBeenCalledTimes(4)
  })

  it('rejects fluent plain prose, oversized dialogue and malformed intents rather than losing semantics silently', () => {
    expect(parseLiveSeasonReply('I agree. We have a pact now.')).toBeNull()
    expect(
      parseLiveSeasonReply(
        JSON.stringify({ reply: 'word '.repeat(61), effect: ZERO, intent: null })
      )
    ).toBeNull()
    expect(
      parseLiveSeasonReply(
        JSON.stringify({
          reply: 'Agreed.',
          effect: ZERO,
          intent: { kind: 'incoming', interactionId: 'offer' },
        })
      )
    ).toBeNull()
    expect(
      parseLiveSeasonReply(
        JSON.stringify({
          reply: 'Agreed.',
          effect: ZERO,
          intent: { kind: 'social', actionId: 'proposeAlliance' },
        }),
        true
      )
    ).toBeNull()
    expect(
      parseLiveSeasonReply(
        JSON.stringify({
          reply: 'I need a reason to trust you first.',
          effect: { ...ZERO, trust: -1 },
          intent: null,
        })
      )
    ).toMatchObject({ effect: { trust: -1 } })
  })

  it('supports an existing investigation follow-up without inventing a contact and retains addressable alliance offers', () => {
    expect(
      parseLiveSeasonReply(
        JSON.stringify({
          reply: 'Let me check that request.',
          effect: ZERO,
          intent: { kind: 'investigate', actionId: 'check_report' },
        })
      )
    ).toMatchObject({ intent: { kind: 'investigate', actionId: 'check_report' } })
    expect(
      parseLiveSeasonReply(
        JSON.stringify({
          reply: 'I can ask them.',
          effect: ZERO,
          intent: { kind: 'investigate' },
        })
      )
    ).toBeNull()
    const request = command('alliance-context')
    request.context.actor.sharedAlliances = [
      {
        id: 'shared-group',
        name: 'Circle',
        kind: 'GROUP',
        status: 'ACTIVE',
        memberIds: ['human', 'lia', 'finn'],
      },
    ]
    request.context.actor.allianceOffers = [
      {
        id: 'alliance-offer',
        kind: 'ADMIT',
        allianceId: 'shared-group',
        candidateId: 'rae',
        memberIds: ['human', 'lia', 'finn'],
        purpose: 'Invite Rae',
        deadline: { day: 1, phase: 'week_end' },
      },
    ]
    expect(parseLiveSeasonChatRequest(request)).not.toBeNull()
    const input = JSON.parse(buildLiveSeasonChatInput(request, []).input)
    expect(input.sharedAlliances[0].id).toBe('shared-group')
    expect(input.currentAllianceOffers[0].id).toBe('alliance-offer')
  })

  it.each([
    ['i am quite nervous, this is my first reality', 'reassure'],
    ['I need an achor as well...', 'build_quiet_bond'],
    ['I hope we can stay in touch.', 'build_quiet_bond'],
  ])('keeps Lia’s supportive reply to %s as dialogue', async (message, actionId) => {
    const reply = "It's normal to feel that way. Just take it one breath at a time."
    const app = await connected(
      vi.fn<typeof fetch>(async () =>
        providerResponse(
          JSON.stringify({
            reply,
            effect: ZERO,
            intent: {
              kind: 'social',
              actionId,
              subjectId: 'human',
              participantIds: ['lia', 'human'],
            },
          })
        )
      )
    )
    const request = command('disclosure', { lohId: 'ali' }, message)
    const result = await app.chat(request)
    expect(result.status).toBe('ok')
    expect(result.receipt?.text).toBe(reply)
    expect(result.receipt?.intent).toBeUndefined()
    expect(result.receipt?.effect).toEqual(ZERO)
    expect(result.chat.messages.at(-1)).toMatchObject({ role: 'assistant', text: reply })

    const intent = { kind: 'social' as const, actionId: 'rally_votes_against', subjectId: 'rae' }
    expect(
      prepareLiveSeasonReply(
        {
          ...request,
          text: "I'm nervous, please vote Rae out.",
          context: { ...request.context, phase: 'social_2', nomineeIds: ['rae', 'ali'] },
        },
        { text: 'I can consider it.', effect: ZERO, intent }
      ).intent
    ).toEqual(intent)
    const heartToHeart = { kind: 'social' as const, actionId: 'build_quiet_bond' }
    expect(
      prepareLiveSeasonReply(
        { ...request, text: 'Can we talk one-on-one and get to know each other better?' },
        { text: 'Of course, let’s find somewhere quiet.', effect: ZERO, intent: heartToHeart }
      ).intent
    ).toEqual(heartToHeart)
  })

  it('routes unambiguous own-plan questions to the canonical action without treating hypothetical discussion as consent', () => {
    const response = { text: 'I am still considering my options.', effect: ZERO }
    for (const text of [
      'What are your nomination plans?',
      'Hey, what are your noms plan?',
      'Who is your target?',
      'Кого ще номинираш?',
      'Какви са твоите номинации?',
    ]) {
      expect(prepareLiveSeasonReply(command('plan', {}, text), response).intent).toEqual({
        kind: 'social',
        actionId: 'ask_loh_target',
      })
    }
    for (const text of [
      'What if we nominate Nova?',
      'Why did you nominate Ali yesterday?',
      'I do not like your nomination plan.',
    ]) {
      expect(
        prepareLiveSeasonReply(command('discussion', {}, text), response).intent
      ).toBeUndefined()
    }
    expect(
      prepareLiveSeasonReply(
        command(
          'safety',
          { phase: 'pos_results', safetyWinnerId: 'lia' },
          'Who will you save with Safety?'
        ),
        response
      ).intent
    ).toEqual({ kind: 'social', actionId: 'ask_safety_plan' })
    expect(
      prepareLiveSeasonReply(
        command('not-holder', { safetyWinnerId: 'rae' }, 'Who will you save with Safety?'),
        response
      ).intent
    ).toBeUndefined()
  })

  it('scopes follow-ups to the live decision, its holder, and its audience', () => {
    const c = context({ day: 3, phase: 'loh_results', language: 'en' })
    c.nominationStage = 'opening'
    c.actor.canonicalConversation = [
      {
        requestId: 'opening',
        day: 3,
        phase: 'loh_results',
        userText: 'Any idea who is going up?',
        speakerId: 'lia',
        status: 'completed',
        reply: 'I am willing to tell you about Mimi.',
        powerDecision: { kind: 'nomination', current: true },
      },
    ]
    const model = { text: 'I heard you.', effect: ZERO }
    const ask = (text: string) => prepareLiveSeasonReply(command('follow-up', c, text), model)
    c.phase = 'social_1'
    expect(ask('who exactly?').text).toContain('Mimi')
    expect(ask('You told me about Mimi for nominations. Do you still mean that?').text).toContain(
      'I am willing to tell you about Mimi.'
    )
    const earlier = c.actor.canonicalConversation[0]
    earlier.powerDecision!.current = false
    expect(ask('eh?').text).toBe('That was my earlier answer. The decision has changed since then.')
    expect(ask('Who are you putting up now?').intent?.actionId).toBe('ask_loh_target')

    c.phase = 'pos_ceremony_results'
    c.nominationStage = 'replacement'
    c.safetyWinnerId = 'rae'
    c.nomineeIds = ['nova']
    expect(ask('eh?').text).toBe('The block right now is nova.')
    expect(ask('Who takes their place?').intent?.actionId).toBe('ask_loh_target')
    c.specialSafety = 'diamond'
    expect(ask('Who takes their place?').text).toBe(
      'Safety gives rae the replacement decision this time.'
    )
    c.actor.id = 'rae'
    expect(ask('Who takes their place?').text).toBe(
      'Safety gives me the replacement decision this time.'
    )
    c.actor.id = 'lia'
    c.specialSafety = null
    c.nominationStage = 'locked'
    c.nomineeIds = ['nova', 'ali']
    expect(ask('Who takes their place?').text).toBe('The block right now is nova and ali.')
    expect(ask('Who takes their place?').intent).toBeUndefined()

    c.phase = 'pos_results'
    c.nominationStage = 'conditional_replacement'
    expect(ask('Are you going to use Safety?').text).toBe('rae holds Safety. It’s their call.')
    c.safetyWinnerId = 'lia'
    expect(ask('Are you going to use Safety?').intent?.actionId).toBe('ask_safety_plan')
    c.actor.canonicalConversation.push({
      ...earlier,
      requestId: 'safety-stance',
      phase: 'pos_results',
      userText: 'Are you going to use Safety?',
      reply: 'I am leaning toward holding Safety.',
      powerDecision: { kind: 'safety', current: true },
    })
    expect(ask('Are you gonna use it?').text).toContain('I am leaning toward holding Safety.')
    c.phase = 'pos_ceremony_results'
    c.safetySavedId = 'nova'
    expect(ask('Are you gonna use it?').text).toBe('I used Safety to save nova.')
    expect(ask('Are you gonna use it?').intent).toBeUndefined()
    c.actor.events.push({
      day: c.day,
      phase: c.phase,
      actorId: c.actor.id,
      kind: 'CEREMONY_SAFETY_USED',
      targetIds: ['nova', 'ali'],
      outcome: 'SYSTEM',
    })
    expect(ask('Are you gonna use it?').text).toBe('I used Safety on nova and ali.')
    c.actor.canonicalConversation.push({
      ...earlier,
      requestId: 'other-topic',
      phase: c.phase,
      userText: 'I miss my family.',
      reply: 'I know the feeling.',
      powerDecision: undefined,
    })
    expect(ask('eh?')).toEqual(model)

    const group = groupCommand()
    group.text = 'What is our nomination plan?'
    group.context.actor.canonicalConversation = [earlier]
    const groupReply = prepareLiveSeasonReply(group, model)
    expect(groupReply.text).not.toContain('Mimi')
    expect(groupReply.intent?.actionId).toBe('consult_alliance')
  })

  it('treats a Safety opinion as dialogue and keeps its follow-up off the nomination route', () => {
    const request = command(
      'use-safety',
      { phase: 'pos_results', safetyWinnerId: 'rae', language: 'en' },
      'Do u want her to use thesafety?'
    )
    const wrongPlan = {
      text: 'My target is nova.',
      effect: ZERO,
      intent: { kind: 'social' as const, actionId: 'ask_loh_target' },
    }
    expect(prepareLiveSeasonReply(request, wrongPlan)).toEqual({
      text: 'It depends who would come off the block. I want to hear what rae is thinking first.',
      effect: ZERO,
    })
    const correctOpinion = {
      text: 'I would prefer Rae to keep Safety. I am comfortable with this block.',
      effect: ZERO,
    }
    expect(prepareLiveSeasonReply(request, correctOpinion)).toEqual(correctOpinion)
    expect(
      prepareLiveSeasonReply({ ...request, text: 'what names?' }, wrongPlan, [
        {
          id: 'prior',
          requestId: request.requestId,
          targetId: request.context.actor.id,
          role: 'user',
          text: request.text,
          day: request.context.day,
          phase: request.context.phase,
          kind: 'chat',
        },
      ])
    ).toEqual({ text: 'I meant whether Safety will change the block.', effect: ZERO })
    expect(
      prepareLiveSeasonReply(
        {
          ...request,
          context: { ...request.context, safetyWinnerId: request.context.actor.id },
          text: 'not much here, u gonna use the veto or no?',
        },
        correctOpinion
      ).intent
    ).toEqual({ kind: 'social', actionId: 'ask_safety_plan' })
  })

  it('guards undisclosed or invented own-plan claims while preserving an approved decoy', () => {
    const request = command('claim')
    request.context.actor.ownNominationPlan = {
      revision: 1,
      status: 'planned',
      strategy: 'direct',
      nomineeIds: ['nova', 'ali'],
      targetId: 'nova',
      replacementId: 'rae',
      pawnIds: ['ali'],
    }
    request.context.actor.listenerDisclosure = { outcome: 'false', targetId: 'finn', askCount: 1 }
    expect(prepareLiveSeasonReply(request, { text: 'Finn is my target.', effect: ZERO }).text).toBe(
      'Finn is my target.'
    )
    expect(
      prepareLiveSeasonReply(request, { text: 'Nova is my target.', effect: ZERO }).text
    ).not.toContain('Nova')
    expect(
      prepareLiveSeasonReply(request, { text: 'Mimi is my target.', effect: ZERO }).text
    ).not.toContain('Mimi')
  })

  it('also prevents unsolicited initiatives from leaking an undisclosed nomination plan', () => {
    const request = command('opening')
    request.kind = 'initiative'
    request.context.actor.ownNominationPlan = {
      revision: 1,
      status: 'planned',
      strategy: 'direct',
      nomineeIds: ['nova', 'ali'],
      targetId: 'nova',
      replacementId: 'rae',
      pawnIds: ['ali'],
    }
    expect(
      prepareLiveSeasonReply(request, { text: 'Nova is my target.', effect: ZERO }).text
    ).not.toContain('Nova')
  })

  it('gives the model the last exchange and explicit grounding for a short follow-up', () => {
    const request = command('clarify', { language: 'en' }, 'What exactly?')
    const history = exchange(
      'earlier',
      1,
      'Did you speak to Kian?',
      'Kian and I discussed how vulnerable we both feel.'
    )
    const prompt = buildLiveSeasonChatInput(request, history)
    expect(prompt.instructions).toContain('Answer direct questions first.')
    expect(prompt.instructions).toContain('Never invent a private conversation.')
    expect(JSON.parse(prompt.input)).toMatchObject({
      latestMessage: 'What exactly?',
      recentConversation: [
        { role: 'user', text: 'Did you speak to Kian?' },
        { role: 'assistant', text: 'Kian and I discussed how vulnerable we both feel.' },
      ],
    })
  })

  it('uses committed canonical outcomes instead of stored prospective provider dialogue', () => {
    const request = command('next', {}, 'Are we aligned now?')
    request.context.actor.canonicalConversation = [
      {
        requestId: 'pact',
        day: 1,
        phase: 'social_1',
        userText: 'Make a pact.',
        reply: 'The pact was declined.',
        status: 'declined',
        speakerId: 'the-big-eye',
      },
    ]
    const data = JSON.parse(
      buildLiveSeasonChatInput(
        request,
        exchange('pact', 1, 'Make a pact.', 'We are allies forever.')
      ).input
    )
    expect(data.recentConversation[1]).toMatchObject({
      role: 'system',
      speakerId: 'the-big-eye',
      text: 'The pact was declined.',
    })
    expect(data.canonicalConversation[0].status).toBe('declined')
    expect(JSON.stringify(data)).not.toContain('We are allies forever.')

    request.kind = 'initiative'
    request.text = ''
    const opener = JSON.parse(
      buildLiveSeasonChatInput(request, [
        ...exchange('pact', 1, 'Make a pact.', 'We are allies forever.'),
        ...exchange('talk', 1, 'I could use a friend.', 'I am here if you need to talk.'),
      ]).input
    )
    expect(opener.canonicalConversation).toEqual([])
    expect(opener.recentConversation).toHaveLength(2)
    expect(opener.recentConversation[1].text).toBe('I am here if you need to talk.')
    expect(JSON.stringify(opener)).not.toContain('We are allies forever.')
  })

  it('pins the human relationship and active promise before trimming old dialogue', () => {
    const request = command('pinned', {}, 'What did we agree?')
    request.context.actor.relationships = [
      {
        targetId: 'human',
        label: 'FRIEND',
        warmth: 30,
        trust: 45,
        loyalty: 20,
        respect: 25,
        suspicion: 0,
        resentment: 0,
        familiarity: 40,
      },
    ]
    request.context.actor.promises = [
      {
        id: 'keep-safe',
        kind: 'protection',
        promisorId: 'lia',
        beneficiaryIds: ['human'],
        status: 'ACTIVE',
        terms: { untilDay: 1 },
        deadline: { day: 1, phase: 'live_vote' },
      },
    ]
    const latest = exchange('latest', 1, 'Latest question', 'Latest stance')
    const base = buildLiveSeasonChatInput(request, latest)
    const budget = Buffer.byteLength(JSON.stringify(base), 'utf8') + 300
    const history = [
      ...Array.from({ length: 10 }, (_, index) =>
        exchange(`old-${index}`, 1, 'Old '.repeat(150), 'Long '.repeat(250))
      ).flat(),
      ...latest,
    ]
    const result = buildLiveSeasonChatInput(request, history, budget)
    const data = JSON.parse(result.input)
    expect(data.yourRelationships).toEqual(request.context.actor.relationships)
    expect(data.yourPromises).toEqual(request.context.actor.promises)
    expect(data.historyCoverage.omittedMessages).toBeGreaterThan(0)
    expect(Buffer.byteLength(JSON.stringify(result), 'utf8')).toBeLessThanOrEqual(budget)
  })
})

describe('bounded alliance group dialogue', () => {
  it('keeps DM and other-group history private, attributes speakers and excludes older audiences', () => {
    const request = groupCommand()
    const visible = exchange(
      'group-ali',
      1,
      'Our shared question',
      'Provisional provider prose',
      'ali'
    ).map((message) => ({ ...message, allianceId: 'circle', audienceIds: ['human', 'lia', 'ali'] }))
    const history = [
      ...exchange('dm', 1, 'DM_SECRET', 'DM_PRIVATE_REPLY'),
      ...exchange('other', 1, 'OTHER_GROUP_SECRET', 'OTHER_GROUP_REPLY').map((message) => ({
        ...message,
        allianceId: 'elsewhere',
        audienceIds: ['human', 'lia', 'ali'],
      })),
      ...exchange('old-audience', 1, 'BEFORE_ALI_JOINED', 'OLDER_PRIVATE_REPLY').map((message) => ({
        ...message,
        allianceId: 'circle',
        audienceIds: ['human', 'lia', 'nova'],
      })),
      ...visible,
    ]
    request.context.actor.canonicalConversation = [
      {
        requestId: 'group-ali',
        day: 1,
        phase: 'social_1',
        reply: 'Ali actually declined that suggestion.',
        status: 'declined',
        speakerId: 'ali',
        allianceId: 'circle',
        audienceIds: ['human', 'lia', 'ali'],
      },
      {
        requestId: 'injected-dm',
        day: 1,
        phase: 'social_1',
        reply: 'CANONICAL_DM_SECRET',
        status: 'completed',
        speakerId: 'lia',
      },
    ]
    expect(parseLiveSeasonChatRequest(request)).not.toBeNull()
    const prompt = buildLiveSeasonChatInput(request, history)
    const input = JSON.parse(prompt.input)
    expect(prompt.input).not.toMatch(
      /DM_SECRET|DM_PRIVATE|OTHER_GROUP|BEFORE_ALI|OLDER_PRIVATE|Provisional/
    )
    expect(input.recentConversation).toHaveLength(2)
    expect(input.recentConversation[1]).toMatchObject({
      speakerId: 'ali',
      text: 'Ali actually declined that suggestion.',
    })
    expect(input.conversation).toMatchObject({
      channel: 'alliance',
      speakerId: 'lia',
      audienceIds: ['human', 'lia', 'ali'],
    })
    expect(prompt.instructions).toContain('never write replies or consent for other members')
    const dm = JSON.parse(buildLiveSeasonChatInput(command('dm-next'), history).input)
    expect(dm.recentConversation).toHaveLength(2)
    expect(dm.recentConversation[1].text).toBe('DM_PRIVATE_REPLY')
  })

  it('rejects invalid group scopes and ties optimistic concurrency to the current roster', () => {
    const request = groupCommand()
    const key = getLiveSeasonContextKey(request.context)
    request.context.alliance!.memberIds = ['human', 'lia', 'ali', 'nova']
    request.context.actor.sharedAlliances![0].memberIds = ['human', 'lia', 'ali', 'nova']
    expect(getLiveSeasonContextKey(request.context)).not.toBe(key)
    expect(parseLiveSeasonChatRequest(request)).not.toBeNull()
    for (const members of [
      ['lia', 'ali'],
      ['human', 'ali'],
      ['human', 'lia', 'missing'],
      ['human', 'lia', 'lia'],
    ]) {
      request.context.alliance!.memberIds = members
      expect(parseLiveSeasonChatRequest(request)).toBeNull()
    }
    const initiative = { ...groupCommand(), kind: 'initiative', text: '' }
    expect(parseLiveSeasonChatRequest(initiative)).toBeNull()
    const noGroup = groupCommand()
    noGroup.context.actor.sharedAlliances = []
    expect(parseLiveSeasonChatRequest(noGroup)).toBeNull()
  })

  it('uses one existing quota charge, persists original audience and isolates a newly joined member', async () => {
    const app = await connected()
    const request = groupCommand('first-group')
    const result = await app.chat(request)
    expect(result.status).toBe('ok')
    expect(result.receipt).toMatchObject({
      allianceId: 'circle',
      audienceIds: ['human', 'lia', 'ali'],
    })
    expect(result.chat.limit).toMatchObject({ deliveredReplies: 1, seasonRequests: 1 })
    expect((await app.chat(request)).receipt).toEqual(result.receipt)
    expect(app.fetchImpl).toHaveBeenCalledTimes(1)
    const second = await app.chat(groupCommand('ali-group', 'ali'))
    expect(second.status).toBe('ok')
    const secondWire = JSON.parse(String(app.fetchImpl.mock.calls[1][1]?.body))
    const secondInput = JSON.parse(secondWire.contents[0].parts[0].text)
    expect(secondInput.recentConversation[1].speakerId).toBe('lia')
    await app.chat(groupCommand('nova-joins', 'nova', ['human', 'lia', 'ali', 'nova']))
    const thirdWire = JSON.parse(String(app.fetchImpl.mock.calls[2][1]?.body))
    expect(JSON.parse(thirdWire.contents[0].parts[0].text).recentConversation).toEqual([])
    app.restart()
    const restored = await app.get()
    expect(restored.messages.filter((message) => message.requestId === 'first-group')).toEqual([
      expect.objectContaining({
        role: 'user',
        allianceId: 'circle',
        audienceIds: ['human', 'lia', 'ali'],
      }),
      expect.objectContaining({
        role: 'assistant',
        allianceId: 'circle',
        audienceIds: ['human', 'lia', 'ali'],
      }),
    ])
    expect(restored.limit).toMatchObject({ deliveredReplies: 3, seasonRequests: 3 })
  })

  it('migrates schema1 private transcripts in place before accepting group records', async () => {
    const app = await connected()
    await app.chat(command('legacy-private'))
    app.close()
    const db = new DatabaseSync(app.databasePath)
    db.exec(`ALTER TABLE live_season_chat_messages DROP COLUMN alliance_id;
      ALTER TABLE live_season_chat_messages DROP COLUMN audience_json;
      UPDATE live_season_chat_meta SET value='1' WHERE name='schema';`)
    db.close()
    app.restart()
    const restored = await app.get()
    expect(restored.messages).toHaveLength(2)
    expect(restored.messages.every((message) => message.allianceId === undefined)).toBe(true)
    await app.configure()
    expect((await app.chat(groupCommand('after-migration'))).status).toBe('ok')
    const check = new DatabaseSync(app.databasePath)
    expect(
      check.prepare("SELECT value FROM live_season_chat_meta WHERE name='schema'").get()?.value
    ).toBe('2')
    check.close()
  })

  it.each([
    'Hey guys, whoa re we voting out?',
    'Which nominee should we vote for?',
    'За кого ще гласуваме?',
  ])('treats a group vote question as consultation: %s', (message) => {
    const request = { ...groupCommand(), text: message }
    const response = {
      text: 'I prefer to talk privately.',
      effect: { ...ZERO, trust: 1 },
      intent: { kind: 'social' as const, actionId: 'rally_votes_against', subjectId: 'rae' },
    }
    expect(prepareLiveSeasonReply(request, response)).toMatchObject({
      effect: ZERO,
      intent: { kind: 'social', actionId: 'consult_alliance', allianceId: 'circle' },
    })
    expect(
      prepareLiveSeasonReply({ ...request, text: 'Please vote Rae out.' }, response).intent
    ).toBeUndefined()
  })

  it('routes group plan inquiries through scoped consultation and parses explicit invitation swaps', () => {
    const request = groupCommand()
    request.text = 'What is our nomination plan?'
    const plain = { text: 'Let’s discuss the plan.', effect: ZERO }
    expect(prepareLiveSeasonReply(request, plain)).toMatchObject({
      intent: { kind: 'social', actionId: 'consult_alliance', allianceId: 'circle' },
    })
    expect(
      prepareLiveSeasonReply(request, {
        ...plain,
        intent: { kind: 'social', actionId: 'ask_loh_target' },
      })
    ).toMatchObject({
      intent: { kind: 'social', actionId: 'consult_alliance', allianceId: 'circle' },
    })
    expect(
      parseLiveSeasonReply(
        JSON.stringify({
          reply: 'Let’s review that invitation.',
          effect: ZERO,
          intent: {
            kind: 'alliance',
            actionId: 'accept',
            interactionId: 'offer',
            leaveAllianceId: 'old-group',
          },
        })
      )
    ).toMatchObject({ intent: { leaveAllianceId: 'old-group' } })
  })

  it('uses the selected leader’s opening slate and keeps a same-alliance replacement private', () => {
    const request = groupNominationQuestion()
    const reply = {
      text: 'Bleu and Bella. I would put up Rune next.',
      effect: ZERO,
      intent: { kind: 'social' as const, actionId: 'consult_alliance' },
    }
    expect(prepareLiveSeasonReply(request, reply)).toEqual({
      text: 'I’m planning to nominate Blue and Remy.',
      effect: ZERO,
      disclosedNomineeIds: ['nova', 'rae'],
    })
    request.text = 'Who would you put up as a replacement if Safety is used?'
    expect(prepareLiveSeasonReply(request, reply)).toEqual({
      text: 'I’m keeping my replacement plans to myself for now.',
      effect: ZERO,
    })
    request.context.actor.ownNominationPlan!.replacementId = 'finn'
    expect(prepareLiveSeasonReply(request, reply)).toMatchObject({
      text: 'If Safety opens a spot, I’m considering finn as my replacement nominee.',
    })
    request.context.phase = 'pos_ceremony_results'
    request.context.nomineeIds = ['nova', 'finn']
    request.text = 'Who are you putting on the block?'
    expect(prepareLiveSeasonReply(request, reply)).toMatchObject({
      text: 'The current nominees are Blue and finn.',
    })
  })

  it('lets the selected non-LOH reply without disclosing the leader’s slate', () => {
    const request = groupNominationQuestion()
    request.context.actor = { ...request.context.actor, id: 'ali', ownNominationPlan: undefined }
    expect(
      prepareLiveSeasonReply(request, {
        text: 'Here are the nominations.',
        effect: ZERO,
        intent: { kind: 'social', actionId: 'consult_alliance' },
      })
    ).toEqual({ text: 'lia sets the block. Ask them what they’re planning.', effect: ZERO })
  })

  it('keeps a private question about whom to vote off as discussion', () => {
    expect(
      prepareLiveSeasonReply(
        command(
          'vote-read',
          { language: 'en', phase: 'social_2', nomineeIds: ['rae', 'nova'] },
          'whom should we vote off'
        ),
        {
          text: 'Of the nominees, I think Rae is more dangerous.',
          effect: ZERO,
          intent: { kind: 'social', actionId: 'rally_votes_against', subjectId: 'rae' },
        }
      )
    ).toEqual({ text: 'Of the nominees, I think Rae is more dangerous.', effect: ZERO })
  })

  it.each([
    'As promised i took you off',
    'Happy to have helped',
    'i do',
    ':)',
    'what is that supposed to mean?',
  ])(
    'keeps a conversational acknowledgment as dialogue even when Gemini picks a move: %s',
    (message) => {
      const request = command('acknowledgment', { language: 'en' }, message)
      const reply = {
        text: 'I appreciate it. I’ll remember you came through.',
        effect: ZERO,
        intent: { kind: 'incoming' as const, interactionId: 'quinn-offer', choiceId: 'relief' },
      }
      expect(prepareLiveSeasonReply(request, reply)).toEqual({
        text: reply.text,
        effect: ZERO,
      })
    }
  )

  it('lets a housemate answer a general offer to work together without executing a move', () => {
    const request = command('work-together', { language: 'en' }, 'i wanna work with u')
    const reply = { text: 'I’m open to that. What did you have in mind?', effect: ZERO }
    expect(
      prepareLiveSeasonReply(request, {
        ...reply,
        intent: { kind: 'social', actionId: 'whisper' },
      })
    ).toEqual(reply)
    const pact = { kind: 'alliance' as const, actionId: 'pact' }
    expect(
      prepareLiveSeasonReply(
        { ...request, text: 'can we make a pact' },
        {
          ...reply,
          intent: pact,
        }
      ).intent
    ).toEqual(pact)
  })
})

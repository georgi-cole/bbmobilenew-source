# LIVE D0 — durable social window

Status: isolated implementation on `feature/live-mode`, not a deployed or paid mode.
The persistent service supports the original v1 social fixture, v2 initial
nominations, v3 ordinary Safety, v4 voting through a confirmed first eviction
and v5 Day 1 wrap-up through Day 2 entry. See [nominations](nominations.md),
[Safety](safety.md), [voting](voting.md) and [day cycle](day-cycle.md) for the
explicit promotions and their limits. These do not complete the general Classic
phase adapter.

## Canonical document and transaction

`server/live/seasonService.ts` wraps the authority snapshot, budget ledger and
social-window record in one `LiveStoredSeason`. The storage revision changes on
every write. The gameplay revision changes only when gameplay/controller/window
state changes. A provider settlement therefore does not invalidate a player's
otherwise-current gameplay command.

`server/live/sqliteStore.ts` uses file-backed SQLite with WAL, FULL synchronous
writes and `BEGIN IMMEDIATE`. Owner lookup, reading the current snapshot, applying
the synchronous transition and writing the result happen inside the same lock.
An update must keep its season/owner and increment the storage revision exactly
once. Exceptions and invalid writes roll back. An unchanged replay performs no
update. Creation never replaces another season. Newly created database files use
private permissions; the default snapshot limit is 4 MiB.

The adapter targets a controlled Node host with a persistent local volume. It is
not a multi-region database or a Cloudflare implementation. Separate independent
database files do not coordinate with each other. The runtime baseline is Node
22.13+; the local evidence was produced on Node 24.24.0 and CI uses Node 22.
See the [Node SQLite API](https://nodejs.org/download/release/v22.13.0/docs/api/sqlite.html).

No auth request or AI network call runs inside the database transaction. A newly
committed reservation is the only result with `canDispatch: true`. Replayed
reservations never dispatch, including after process restart. A crash between
reservation and dispatch conservatively leaves that amount held: this is not yet
an outbox or a claim of exactly-once provider delivery. Unknown charges remain
reserved until verified reconciliation. Reconciliation remains available after
window closure or simulation fallback.

## Verified request boundary

`server/live/auth.ts` checks the supplied Bearer token through
[`supabase.auth.getUser(token)`](https://supabase.com/docs/reference/javascript/auth-getuser).
The account ID comes from that result. An absent server allowlist enables no one.
Anonymous, unconfirmed-email and analytics-admin identities are rejected. The
factory does not load browser sessions, decode JWT claims as proof, read VITE
credentials, or log bearer tokens. SDK transport is mocked in the tests; real
account verification against the deployment remains a separate gate.

`server/live/httpHandler.ts` is a disabled-by-default Web Request/Response adapter.
It creates no listener, network route, deployed service or paid entitlement.

| Route                                     | Request                                                             | Result                                    |
| ----------------------------------------- | ------------------------------------------------------------------- | ----------------------------------------- |
| `GET /live/seasons/:id`                   | Verified Bearer token                                               | Owner-only explicit player view           |
| `POST /live/seasons/:id/actions`          | Request ID, expected gameplay revision, supported action and target | Applied/replayed receipt and current view |
| `POST /live/seasons/:id/close`            | Request ID and expected gameplay revision                           | Bounded closure receipt and current view  |
| `POST /live/seasons/:id/advance`          | Request ID and expected gameplay revision                           | Supported v2/v3/v4/v5 phase transition    |
| `POST /live/seasons/:id/nominees`         | Request ID, expected gameplay revision, two nominee IDs             | v2 human LOH nomination commit            |
| `POST /live/seasons/:id/safety/start`     | Request ID and expected gameplay revision                           | Explicit v2 to v3 promotion               |
| `POST /live/seasons/:id/competition`      | Request ID, revision, challenge ID and permitted move               | Authoritative RPS progression             |
| `POST /live/seasons/:id/safety/decision`  | Request ID, revision and permitted Safety decision                  | Human use/save/replacement                |
| `POST /live/seasons/:id/voting/start`     | Request ID and expected gameplay revision                           | Closed social_2 v3 to v4 promotion        |
| `POST /live/seasons/:id/vote`             | Request ID, revision and target ID                                  | One eligible human ballot                 |
| `POST /live/seasons/:id/eviction/confirm` | Request ID, revision and computed evictee ID                        | Confirm the pending first exit            |
| `POST /live/seasons/:id/day-cycle/start`  | Request ID and expected gameplay revision                           | Confirmed v4 exit to v5 day-cycle profile |

The public view excludes private relationships, beliefs, memories, seeds, traces,
nomination weights and accounting. Historical receipts retain their original mode
and revision; the adjacent view carries the current ones. A stale LIVE receipt
cannot switch a resumed season back from simulation. Other owners receive the
same not-found result as an absent season.

POST bodies require JSON and are capped at 16 KiB while streaming, independent of
the Content-Length header. Extra state/identity fields are refused by command
parsers. There are no routes for uploading saves, creating purchases, granting
access, reserving/settling money or switching controllers. An eventual listener
still needs request/read deadlines, deployment limits, metrics and operational
configuration. Purchase verification, quotas and model access remain pending.

## Original v1 closure and its precise limit

The restricted fixture opens a server-owned `social_1` window with an explicit NPC
participant list and `weekendsEnabled: false`. Closing it calls the same relationship
projection and nomination-bias functions used by the existing game. These functions
now live in pure shared modules; their previous exports remain compatible.
Plain state/strategy/phase types were also separated from browser store imports,
so `tsconfig.live.json` checks the backend without loading UI or the main store.

The closure transaction records private nomination weights, the close fingerprint,
receipt and `CLOSED` status together with the unchanged canonical domain/resources/RNG.
It refuses pending interactions, alliance voting/consent, facade agreements and
blocking UI. Existing active pacts are valid. Action and close commands share an
idempotency namespace. A repeat close reuses its receipt; a fresh action after close
is rejected. Earlier committed actions can still replay.

The receipt says `SOCIAL_WINDOW_CLOSED` and supplies
`handoff: { nextPhase: 'nominations', requiresGameAdapter: true }`.
**The authority phase remains `social_1`.** No game seed, nominees, votes or ceremony
are changed. Full `game/advance` still needs the required-decision gates, phase
broadcast lifecycle, LOH planning, legacy inbox expiry, social strategy and alliance
middleware consequences under a single server writer. The current snapshot is not
an arbitrary Classic-save importer: absent inbox/Drama fields do not prove that a
running save has no unresolved work.

The v2 profile consumes that handoff in its new `advance` operation. It retains a
season-wide receipt ledger independent of the closed window, and permits budget
reconciliation after progression. Old v1 rows cannot advance or import game state.
The current v2 view omits the handoff once consumed; historical receipts still replay.
See [nominations](nominations.md) for the exact shared rules and paused scheduler
policy, including the distinction between preparation and initial nominee locking.

The explicit v3 `safety/start` operation now archives that v2 closure and opens a
new post-nomination social window. It retains all historical fingerprints and
budget reservations. Subsequent phase windows open after the actual RPS result
and on entry to `social_2`; each previous closure remains replayable without
changing the current window. Reads never migrate old seasons. See
[Safety](safety.md) for the narrow profile, move validation and required decisions.

## Explicit v5 day-cycle continuation

`LiveSeasonService.beginDayCycle` and `POST /day-cycle/start` explicitly promote
a v4 season whose first eviction is already confirmed. The input contains only
`requestId` and `expectedRevision`; it cannot supply a day, seed, resources or
game state. Earlier schemas are refused, and a pending eviction still requires
its original confirmation. Reads never migrate a stored document. Existing v4
`advance` continues to stop at the committed eviction result until promotion.

Promotion writes `live-stored-season/5` with one storage revision and one
gameplay revision. It preserves the day, phase, game RNG, canonical social state,
resources, budget ledger, operation history and all existing windows. The v5
`advance` operation then commits Day 1 wrap-up and Day 2 entry separately:

| Receipt              | From day | From phase         | Day | Phase              |
| -------------------- | -------- | ------------------ | --- | ------------------ |
| `DAY_CYCLE_STARTED`  | 1        | `eviction_results` | 1   | `eviction_results` |
| `DAY_CYCLE_ADVANCED` | 1        | `eviction_results` | 1   | `week_end`         |
| `DAY_CYCLE_ADVANCED` | 1        | `week_end`         | 2   | `week_start`       |

Each receipt also includes `requestId`, `seasonId` and its committed gameplay
revision. Receipt validation checks the allowed day/phase tuple and primitive
field types, then reconstructs the public fields. The adjacent `dayCycle` view
reports the current day, completion state, leadership, active roster, visible
Pulse chronicle and broadcasts. It excludes the private source checkpoint,
action evidence, social state and game RNG.

An eliminated human may still promote and finish Day 1. Their `week_end` is
terminal for this profile; a fresh advance into Day 2 is refused. A surviving
human stops at Day 2 `week_start`. This increment creates no next competition or
new social window. The current window remains the original CLOSED Day 1
`social_2` window, and its archived predecessors keep their original IDs and days.

All operations continue to share the season-wide request-ID namespace. After
owner verification and strict parsing, historical replay precedes current phase
and revision checks. Old close receipts bind to their retained CLOSED window and
original day rather than the current authority day. Replaying a Day 1 action,
closure or phase command on Day 2 returns its original receipt and the current
public view without another write, refill or phase transition.

The budget ledger remains season-wide. A late settlement or uncertain-cost
reconciliation on Day 2 advances only the storage clock; it does not change the
gameplay revision or reopen a window. A repeated provider reservation remains a
non-dispatching replay. Fresh provider and social work stay blocked because no
supported window is open. Simulation fallback remains in effect across both
day-boundary transitions.

## Reproducible evidence

```bash
npx vitest run --config vitest.live.config.ts
node scripts/run-live-mode-persistence.mjs --output test-results/live-mode-persistence.json
npm run check:pr
```

The persistence script builds the actual shared engine and launches two independent
Node processes against one SQLite file. Both reach a ready barrier before requests
are sent. It asserts:

- One action applied and one replayed when both processes submit the same intent.
- One action applied and one stale-revision rejection for competing fresh intents.
- One EUR 0.20 reservation admitted and the other denied in the EUR 0.30 chat pool.
- One window closure committed and the other replayed.
- After closing/reopening the database, promises, relationships, RNG, receipts,
  closure and the uncertain charge survive; new closed-window work is refused.
- A later synthetic failed-call charge can be reconciled after closure.
- Fresh v2 seasons race identical and competing advances, persist one AI ceremony,
  and race two human nominee submissions without writing a second block.
- After progression/restart, social/close/advance/nomination receipts replay while
  private planning remains excluded from the current player view.
- Separate v3 seasons race promotion, public-view-driven RPS choices, human Safety
  saves and replacement nominees, then reach `social_2` with one committed result.
- Old closures replay after new windows open; one final window remains open and
  another closes once. Database restart preserves both states and all receipts.
- A reservation made before promotion settles after the completed Safety route
  using only the accounting/storage clock.
- Both seasons then promote from the same closed `social_2` window to v4. Two
  processes race legal votes, restart before revealing the tally and race
  identical and competing eviction confirmations. The computed exit, survivor
  reward and private receipt commit once. Historical operations replay after a
  final restart even though the eliminated NPC is no longer active.
- Both surviving owners then explicitly promote to v5. Identical and competing
  requests race the two separate day-boundary commits. All writer connections
  restart at Day 1 `week_end` and again at Day 2 `week_start`; the snapshots,
  CLOSED Day 1 windows and season budget remain intact. Every earlier command
  replays with its original receipt and the current Day 2 view.

Focused v5 service tests also cover the eliminated-human Day 1 stopping point,
late provider settlement on Day 2, strict HTTP input, ownership, global request-ID
collisions and corrupted historical day/window/receipt metadata.

All money in this harness is synthetic. No AI provider is called and no infrastructure
or season cost is measured. The EUR 0.60 service target remains unproven.

## Next implementation gate

Initial nominations, ordinary Safety and the first house-vote eviction now have
restricted canonical adapters, including a server-run RPS tournament and explicit
scheduler ownership. The opt-in v5 profile adds Day 1 wrap-up, visible Pulse
archival and canonical Day 2 entry; v4 retains its original eviction stopping
point. Subsequent Day 2 phases and their social windows need a further canonical
adapter. Bounded model requests and the BG/EN quality/cost benchmark still need
provider access and prompt filtering.
Full-season authority, reply entitlements, mobile chat, sold allowance, true local
offline handoff and deployment remain open.

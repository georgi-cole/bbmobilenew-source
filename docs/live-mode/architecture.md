# LIVE authority experiment — D0

Status: implemented local experiment; production integration is not enabled.
Baseline: `d1acbc67f5b4877ed40bf7294492839846137da3`.

## Decision and working boundary

Reuse the existing Reality engine through narrow imports. The first experiment
bundles the shared TypeScript code and executes it in a plain Node process, without
the application store, DOM or browser-storage shims. This proves portability of one
real social transition, not portability of the complete Classic season.

The hosting decision is deliberately split from the domain decision. Node can run
the shared transition now. The follow-up experiment adds a transactional SQLite
store and a Supabase verified-account request adapter; see [persistence](persistence.md).
Production hosting, real account verification and deployment remain untested.
An existing Confessional endpoint accepting
installation identity and client world/memory is not that gateway. Cloudflare
runtime compatibility and deployment remain to be proved before selecting it as
the paid season host. No provider SDK, credentials or paid requests are introduced.

The canonical server snapshot owns:

- Account/season identity, schema, pinned rules revision and controller mode.
- Phase/day, actor membership, roles and social resources.
- Reality facts, relationships, commitments, memories and persisted RNG state.
- Revision and idempotent command receipts.

The command carries only a request ID, expected revision, permitted action ID,
target and optional Safety subject. It cannot provide an actor, role, world,
memory summary or replacement save. Access context comes from the server
verified-auth adapter, not request JSON. The request handler is disabled by default;
the experiment creates no public listener or deployed route.

## What executes today

[`authority.ts`](../../src/live/authority.ts) uses `runRealityOpportunity`, the
bundled action contracts and `getSocialResourceEffect`. It supports first uses of
`compliment`, `protect` and `ask_use_safety` in explicitly supported social windows,
with Reality intensity pinned. Canonical target, nominee, phase, role and resource
checks run before the transition. Cost and outcome-sensitive Influence/Info changes
are committed together with the event, RNG and receipt. Failure losses cannot make
a resource balance negative.

Duplicate commands return their original receipt and do not roll the RNG, charge
resources or create another event. Reusing an ID with different content fails.
Another command with a stale revision fails. The SQLite service now serializes
load/transition/save in one transaction. Two-process races and restart recovery
are exercised by the persistence harness. The pure function by itself remains
insufficient to coordinate independently loaded snapshots.

The limited experiment does not approximate the application's human repetition and
backfire rules: repeated use of the same action in its current window is refused
until that adapter is extracted. It does not cover group interactions, weekend
wallets, remote runtime overrides, complete legacy middleware effects or
full vote/finale authority. A separate fresh v2 profile now implements initial
nomination writes with shared Classic planning and canonical consequences; see
[nominations](nominations.md). An explicit v3 profile continues through a real
RPS competition and ordinary Safety to the final pre-vote social window; see
[Safety](safety.md). Explicit v4 promotion retains that closed window and continues
through five legal private ballots, the aggregate result and a confirmed first
eviction; see [voting](voting.md). Its eight-player profile cannot produce a legal
two-way tie and stops at `eviction_results`. Explicit v5 promotion now settles
the first day's participation and Pulse archive, then reaches Day 2 `week_start`
for a surviving human. The day reset, ambient relationship/mood update and inactive
AI retention use shared Classic kernels. See [day cycle](day-cycle.md). The first
social Energy allowance, next LOH competition and remaining daily route are not
yet enabled. Full authority remains LIVE-003/012/024 work.

Bundled contracts are used instead of the mutable Social Manager override map.
New seasons eventually need a pinned configuration snapshot/hash; changing process
globals per request would leak one season's policy into another. The fixture's
source revision is not a replacement for that production configuration contract.

The server-only snapshot is never a suitable client payload. The current receipt
contains the player's action, outcome, resource changes and event ID; it excludes
the private domain. Full actor-specific prompt/retrieval filtering is LIVE-008.

## Budget admission

[`budget.ts`](../../src/live/budget.ts) records integer millionths of a euro.
The AI envelope is EUR 0.40, split into EUR 0.30 player chat, EUR 0.07 NPC work and
EUR 0.03 bounded recovery. EUR 0.10 variable infrastructure and EUR 0.10 contingency
remain service targets, not values proven by this pure module.

Only a newly persisted reservation permits a provider dispatch. Replaying a
reservation never dispatches again. Admission includes settled, active and
uncertain charges in both the category and overall cap. An unknown provider result
keeps its reservation. Actual settled charges release unused reservation amounts;
duplicate settlement does not charge twice. A charge above its reserved maximum
is retained in full, recorded as an invariant breach, and freezes new spending.

Recovery permits one bounded retry of a known failed/uncertain primary operation.
It is not a general pool for another conversation. Player-visible reply credits are
a separate ledger; a failed delivery can consume provider budget without consuming
a visible reply. NPC-pool exhaustion does not disable available player chat, and
temporary reservation pressure does not permanently forfeit paid rights.

Financial requests still require verified pricing, conservative FX, bounded
context/output/reasoning/tool costs and provider reconciliation. Durable reservation
and settlement writes are now integrated into the isolated service.
Consequently this module does not complete LIVE-015 or guarantee an actual bill.

## Simulation and offline continuation

The experiment switches from `LIVE_AI` to `SIMULATED_ONLINE` at a committed
boundary, retains the same domain and RNG, and accepts a subsequent legal action.
A private promise created before the switch remains afterwards. That is a tested
social continuation, not a proof of finishing a full Classic season.

There is no reverse controller operation. `SIMULATED_LOCAL` rejects server writes.
Creating an actual local checkpoint, performing a one-way durable handoff and
finishing offline are LIVE-061. No API in this experiment pretends that losing the
network transfers authority to the device.

## No-weekend first profile

Following Georgi's implementation steering, the first LIVE profile omits weekends.
This keeps numbered days as the initial quota unit. The existing global weekend
toggle must remain unchanged for Classic. The new LIVE run must eventually pin both
`weekendsEnabledForSeason` and `weekendsEnabledAtSeasonStart` to false, and its
middleware must honor that pin; a one-time field assignment can be overwritten by
the current global-setting reconciler. This integration is not yet enabled here.

At six replies per eligible day, 100 replies require at least 17 conversation days.
The restricted 16-player, no-return path is expected to reach Final Three on
numbered day 14; actual legal conversation windows still need a full route test.
The marketed season allowance and release curve therefore remain undecided. The
EUR 0.30 chat budget stays fixed while this feasible allowance is measured.

## Local competition boundary and next experiment

A future skill-based minigame client submits a bounded result for a server-issued challenge instance
with season, actor, rules revision and idempotency ID. It cannot choose a new phase,
role, target list or winner. The server validates allowed shape/ranges, consumes
that instance once, then applies the shared phase transition. A signature validates
provenance, not whether an untrusted device played honestly. Competitive integrity
and paid entitlements must not rely on an arbitrary uploaded snapshot.
The current v3 RPS adapter instead runs the competition on the server and accepts
only permitted human moves; clients cannot upload a score or winner.

The v1 experiment closes a restricted social window and stores canonical
nomination weights without changing phase. A distinct v2 Day 1 profile now consumes
the handoff, enters preparation, then commits the actual AI block or waits for the
human LOH. It shares the Classic entry/planning/scoring kernels and Reality ceremony
engine, with explicitly paused empty incoming/Drama schedulers. Its durable operation
ledger preserves replay across phases. See [the scope and parity evidence](nominations.md).
V3 continues through the post-nomination social/Safety boundary and actual RPS
results. V4 adds private ballots, the aggregate result and a committed first
eviction. V5 adds the first day-end settlement and Day 2 entry while retaining
historical receipts and the season-wide budget. The next game boundary is the
Day 2 LOH competition and first social window.
The integration map still identifies independent writers for the remaining route.
This limited experiment does not validate the previous 51–95-day planning range.

## Reproduce

```bash
npm ci
npx vitest run --config vitest.live.config.ts
node scripts/run-live-mode-spike.mjs --output test-results/live-mode-spike.json
node scripts/run-live-mode-persistence.mjs --output test-results/live-mode-persistence.json
npm run check:pr
```

The script bundles the actual shared engine using the installed Vite dependency,
runs it outside Vitest/jsdom, emits a synthetic evidence report and removes its
temporary bundle. Its ledger amounts are fixtures, not measured API charges.

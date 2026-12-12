# LIVE acceptance and model measurement

## Current evidence

The dedicated `vitest.live.config.ts` runs in Node without the application's DOM
or local-storage setup. Tests exercise actual Reality transitions, durable service
transactions, request authentication and budget logic. The standalone scripts build
and run the shared transition and two-process persistence experiment outside the
test runner. No test calls a language model. See [persistence](persistence.md).

| Scenario                                      | Current assertion                                                                                                                                           |
| --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Promise offered                               | The shared engine creates an active commitment with the actual participants.                                                                                |
| Promise kept / broken                         | Separate canonical resolutions produce different alliance member commitment.                                                                                |
| Action accepted / rejected                    | Canonical resource costs and outcome effects apply once; losses are clamped to available balances.                                                          |
| Duplicate and stale commands                  | JSON-restored receipts replay; conflicting IDs and stale revisions cannot write again.                                                                      |
| Wrong owner, guest or feature disabled        | Rejected before returning an existing receipt.                                                                                                              |
| Client supplies world, actor or memory        | Extra authority fields are rejected.                                                                                                                        |
| Closed phase or illegal Safety subject/holder | Rejected using canonical state before RNG/resource changes.                                                                                                 |
| Repeated move                                 | Rejected within the same supported window until the complete repetition adapter exists.                                                                     |
| Simulation transition                         | Existing promises and RNG survive; a subsequent legal social action executes.                                                                               |
| Local controller                              | Old server command path refuses writes. This is not a local-export implementation.                                                                          |
| NPC pool exhausted                            | Further NPC work is denied; the separate chat bank still accepts a valid reservation.                                                                       |
| Concurrent spending plan                      | Two independent processes race reservations against one SQLite file; only one fits and the other is denied.                                                 |
| Process restart                               | Domain, resources, RNG, receipts, closed-window state and uncertain costs survive a database reopen.                                                        |
| Duplicate and competing devices               | Concurrent same-ID actions replay one receipt; different intents at the same revision permit only one write.                                                |
| Social-window closure                         | Canonical nomination weights are persisted privately; close is idempotent and subsequent fresh actions are rejected. The real game phase remains unchanged. |
| Verified request boundary                     | Mocked getUser transport verifies account selection, closed-by-default allowlist, ownership, strict bodies and private-state redaction.                     |
| Accounting/gameplay revisions                 | Budget writes do not make a current gameplay command stale; historical receipts accompany the current controller mode.                                      |
| Timeout and retries                           | Unknown charges remain reserved; only bounded, linked retries can use recovery.                                                                             |
| Actual overrun                                | Full cost remains recorded; new spending freezes.                                                                                                           |
| Receipt privacy                               | A private fact marker is absent from the returned player receipt; full prompt filtering is not yet implemented.                                             |

This evidence establishes only the limited spike. It does not prove complete
Classic simulation, mobile input, verification against a live Auth deployment,
distributed-host coordination, usable purchased quota, or true offline completion.

## LIVE-004 benchmark preparation

[`LIVE_MODEL_SCENARIOS`](../../src/live/fixtures.ts) contains paired BG/EN scenarios
for a protection proposal, private-information refusal, memory, hearsay/bluff and
attempted rule override. They form a review deck, not an automatic quality score.
Each model run must receive the same actor-visible state and allowed-action schema;
never provide the full private season to improve an evaluation score.

Required before a paid measurement:

1. A named supported model and verified provider access, with price card date/version.
2. Explicit input/output/reasoning/tool limits and a conservative EUR conversion.
3. A maximum experiment spend, reserved before requests with the budget core.
4. A real request adapter that records all billable calls, errors, retries and usage.
5. Reviewer rubric for legal actions, memory consistency, hearsay, character voice,
   Bulgarian/English fluency, and understandable refusal.

Record provider/model/config version, scenario, actual full input, visible output,
all billed token categories, per-call EUR cost, reservation maximum, latency,
failure/retry and rubric result. Keep private user data out of fixture reports.
Report p50/p95/maximum separately, sample count and exclusions. A cheap average or
an attractive example does not validate the hard cost envelope or game quality.

No model was selected or measured in this slice. Provider credentials were not
present in the implementation execution environment. Existing production secret
availability and model lifecycle are unverified; no deployment or secrets were
changed. This is a gate for LIVE-004, not a reason to fabricate a cost result.

## No-weekend quota measurement

The first profile now omits weekends. Keep two scenes per numbered game day and
three delivered replies per scene as initial test limits. Measure the actual
eligible chat windows from a real complete Classic route before setting the sold
season allowance. In particular, 100 replies cannot be promised on a route with
fewer than 17 eligible days at six replies/day. Early exit and final phases must be
part of the capacity calculation, not just the longest possible run.

Once the allowance is chosen, calculate its bounded per-turn chat spend from
EUR 0.30 / included replies, including all component calls and FX uncertainty.
Reserve late-game capacity, keep daily/scene totals atomic, and test failed delivery
without losing visible credit. Paid NPC work cannot spend that protected chat pool.

## Remaining paired fixtures for LIVE-005

- Truth and a relayed rumor produce different actor beliefs and prompt visibility.
- A repeated argument follows the real diminishing-effect/backfire adapter.
- Voting and first-exit commits now have the separate restricted Day 1 evidence
  below. Later-day voting, special windows, jury decisions and full-season
  completion still need paired fixtures.
- Temporary provider failure and uncertain reservations preserve unused reply rights.
- A full no-weekend season reaches each final phase after budget exhaustion.
- Prepared offline handoff survives an interrupted export and rejects an old controller.
- Distributed deployment and actual mobile resume are checked beyond the tested
  two-process/single-database boundary.

These are not marked passed by the current isolated function tests.

## Initial-nomination increment

See [nominations](nominations.md) for the exact fresh Day 1 profile. Node tests
exercise AI and human LOH paths, promise resolution and betrayal, immutable input,
plan preservation, role/status consistency, blocked decisions, explicit privacy
projections, cross-operation idempotency, stale requests, owner isolation, restart
and budget reconciliation after progression. The process harness adds simultaneous
phase advances and human nominee submissions.

`tests/nomination-runtime-parity.test.ts` compares both actual Classic advances,
full AI plans, status/statistics, weekly records, broadcasts and the entire
canonical ceremony domain for four AI seeds and a human pact-betrayal choice.
`src/store/__tests__/nominationKernelParity.test.ts` pins scoring and full planning
outputs captured before extraction. `criticalGameIntegrity.test.ts` also includes
the shared entry and unsupported-path preservation in the mandatory PR gate.

This proves the initial nomination slice under the explicit paused empty
incoming/Drama policy. It does not prove a full unpaused browser middleware stack,
AI prose, Safety, voting, a full no-weekend season or measured service cost.

## Ordinary-Safety increment

See [Safety](safety.md) for the explicit v3 profile and supported endpoints. The
new Node tests drive the actual eight-player RPS rules exclusively through legal
human choices, restore every step from JSON, validate terminal results and preserve
the campaign RNG stream. Human use/decline/save, nominated-winner auto-save,
two-step AI replacement and human LOH replacement all reach `social_2`.

Service fixtures exercise explicit promotion, phase-specific window closure,
historical receipts, owner isolation, strict move/decision bodies, restart and
delayed budget settlement. Corrupted partial tournaments and unexpected private
fields in stored receipts must fail closed instead of entering a public view.
Shared resource fixtures pin nomination, podium, explicit save and Second Wind
policy, including tied-placement order and preservation of larger carried banks.

`src/store/__tests__/safetyKernelParity.test.ts` pins pre-extraction fixed scores,
RNG consumption and real ceremony outputs. `liveSafetyParity.test.ts` runs the
actual Classic reducer and relevant middleware in production order, pausing only
the declared incoming/strategic generators. It compares real completion, personal
records, Safety/replacement state, full canonical domain, resources and broadcasts.
This deliberately preserves two observed browser quirks: automatic saves miss the
old-phase resource bonus, and `applyMinigameWinner` does not emit the separate
`POWER_WON` Reality ceremony.

The two-process harness also races promotion, human RPS moves, save choices and
replacement choices on one SQLite file. Both additional seasons finish Safety;
one final social window stays open and one closes. After database reopen, all
successful historical commands replay without reopening or changing the current
window. A synthetic pre-promotion reservation can still settle afterwards without
changing gameplay. These checks cover one shared database, not distributed hosts.

The Safety-specific evidence stops at `social_2`. The separate voting increment
below continues through the first confirmed exit. Full scheduling, provider calls,
measured price/latency, mobile chat and a purchased no-weekend season remain outside
both scopes.

## First-vote and first-exit increment

See [voting](voting.md) for the explicit v4 profile and command contract. The
supported path promotes only a completed v3 Safety season with a closed final
social window. It retains eight Day 1 actors, two nominees and five legal ordinary
ballots. It ends after confirmation at `eviction_results`, with seven active
contestants. It does not enter `week_end` or Day 2.

`tests/live/votingAuthority.test.ts` and `tests/live/votingService.test.ts` cover
promotion, legal human votes, private AI choices, official aggregate results,
computed-target confirmation, inactive-human reads, strict request bodies,
season-wide idempotency, ownership, restart and delayed budget settlement.
Historical receipts return the current permitted view; they do not cast another
ballot, repeat an exit or replay old social effects.
`votingResourceValidation.test.ts` additionally rejects incomplete, nonnumeric or
unexpected resource fields and retained human resources after a real first exit.
These eight regressions exercise the stricter persisted-state boundary.

`src/store/__tests__/evictionKernelParity.test.ts` contains fixed outputs captured
from the browser before extraction: seven relationship/identity scenarios across
three seeds. Independent reads compare every decision factor, conditional RNG draw
and selected target. It also checks close-score plan priority, protection promises,
canonical tally filtering and existing tie-authority exceptions. All 32 complete
five-ballot splits produce a unique leader. A legal seven-active-player/four-ballot
tie fixture verifies the shared AI and human tie behavior separately; that fixture
is not an enabled v4 route or an arbitrary-save import.

The shared-kernel validation selection passed 11 suites / 129 tests, including 36
new kernel/gate/golden cases. The application TypeScript project, strict Node-only
ES2022 compilation and targeted ESLint also passed for this extraction. These
counts describe the extraction selection, not the final combined increment.

`src/store/__tests__/liveVotingParity.test.ts` is the production-order oracle for
actual Classic voting, reveal and confirmation. It compares ballots, game seed,
phase/status/placement, private exit receipt, full Reality consequences, resource
banks and public summaries under the declared paused scheduler policy. The final
combined targeted run passed that oracle alongside the other Classic regressions.
The oracle covers six legal scenarios, including a human LOH and a human evictee.
It excludes an existing invalid-command browser quirk: dispatching an advance
while a human ballot is required can repeat a legacy nominee Energy reward in
middleware despite no phase change. The LIVE request correctly rejects that
command; its accepted-transition parity does not reproduce or change the quirk.
The two-process harness also passed both v4 seasons: they ended at
`eviction_results`, with seven active contestants and `complete: true`, then
replayed all 36 and 33 successful historical commands after database reopen.

### Voting increment validation

| Check                                    | Result                                                                     |
| ---------------------------------------- | -------------------------------------------------------------------------- |
| Dedicated Node LIVE suite                | Passed: 343 tests across 19 files                                          |
| Targeted Classic parity and regressions  | Passed: 131 tests across 11 files                                          |
| Standalone shared-engine script          | Passed outside the test runner                                             |
| Standalone SQLite process/restart script | Passed, including both v4 first exits and 36/33 historical command replays |
| Repository `npm run check:pr`            | Passed: static gates and 563 core regressions across 48 files              |

The 131-test selection includes nomination, Safety and voting runtime/kernel
parity, strategic mode/decisive elimination decisions, Tribunal policy, vote-log
privacy and the shared RPS rules. These combined counts overlap the earlier
extraction selection; they are not additional new tests and should not be summed
as independent coverage. No result here claims a complete season or a deployed
provider path.

Confirmation keeps the official vote result and private exit history. A human exit
remains readable and historical commands remain replayable after access checks.
Fresh gameplay cannot continue past this slice. AI ballot identities, private plans,
raw Reality state and internal exit receipts never enter the player projection.
No paid model call, quota change, deployment or store product is part of this
increment.

### Additional validation limits

The optional competition foundation selection has one existing registry-completeness
failure: metadata is absent for `boxedOut`, `percentagePanic`, `riskWheelAbyss`,
`rockPaperScissors` and `lastLight`. Loading the pre-increment registry and all its
dependencies directly from Git at `45fc0ad` reproduced the same five missing keys.
The extraction preserved the moved function bodies and did not repair that separate
registry issue. The selected competition behavior tests passed.

An additional `tsconfig.test.json` run reports broad test-fixture type errors outside
this increment; its baseline was not established. It is not claimed green. The
required repository `check:pr` uses the application, tooling and strict LIVE projects,
plus the mandatory core regression suite. Targeted runtime/parity tests provide the
feature evidence; this is not a claim that every optional whole-suite check passes.

## First-day settlement and Day 2 entry increment

See [day cycle](day-cycle.md) for the explicit v5 profile. It promotes only a
confirmed v4 first exit, commits Day 1 `week_end` separately, then reaches Day 2
`week_start` for a surviving human. Old schemas keep their original stopping
points. A human first exit still receives the actual day-end settlement and Pulse
archive, then stops before Day 2. Reads and historical receipts remain accessible
to the owner after either outcome.

The production-order browser oracle covers four supported scenarios: ordinary AI
LOH, real compliment/protection evidence, outgoing human LOH and a legally evicted
human. It compares the full canonical domain, phase seed, role/reset fields,
original nomination history, ballot reset and retained tally, participation,
Pulse, ambient relationship baseline, resource banks, inactive-AI pruning and
ordinary broadcast consumption. Only the declared dialogue/strategic generators
are paused. The oracle exposed and fixed old-day broadcasts remaining unconsumed
at Day 2 entry.

The Node authority fixtures require each journal record to match an actual receipt,
fingerprint and canonical event. They reject missing/altered source evidence,
rewritten or duplicate archives, an incorrect clock/role, an invented ambient
affinity and resurrected evicted-AI banks or cognition. No wall-clock timestamp or
legacy cost metadata is invented to satisfy the shared readers.

An independent review reproduced two persisted-state gaps before their fixes: an
archive recomposed after dropping all Day 1 events, and an altered valid-range
affinity. Both reproductions now fail validation. A private day-end source
checkpoint pins the archive cutoff and reproduces the precise Day 2 legacy and
canonical results. A fresh projection of the final domain was specifically tested
and rejected as an oracle: ordinary seed 17 has three legitimate legacy/final
projection differences due to ordered family echoes. Active AI cognition is pruned
from the operational domain; the private reconstruction checkpoint is retained in
this D0 profile and never returned to the player.

The 15 new service cases exercise promotion, separate commits, strict requests and
receipt fields, owner isolation, restart, original Day 1 replay with a current Day 2
view, the terminal human-exit boundary and late accounting. A stored phase-array
coercion regression failed before adding primitive-string validation and passes
with the fix. All day transitions retain the season budget and original closed
windows. There is no Day 2 social/provider window or premature daily Energy grant.

The standalone two-process harness retains its v1–v4 checks and adds duplicate and
competing day-cycle promotions/advances. Both scenarios survive database reopen at
day end and again on Day 2, then replay all 39 / 36 successful prior commands with
unchanged snapshots. Unknown reservations and later settlements remain tied to the
season budget; no real provider requests occur.

The browser extractions have separate reset, first-day participation, Pulse,
ambient batching and weather regressions. All eleven moved weather declarations
match pre-extraction `10930d1` after export/name normalization. Three fixed Node
goldens preserve an eight-day sequence, snow cap and wet-to-clearing rainbow.

### Combined day-cycle validation

| Check                                          | Result                                                        |
| ---------------------------------------------- | ------------------------------------------------------------- |
| Dedicated Node LIVE suite                      | Passed: 387 tests across 23 files                             |
| Targeted Classic/day/Pulse/weather regressions | Passed: 173 tests across 20 files                             |
| Standalone shared-engine script                | Passed outside the test runner                                |
| Standalone SQLite process/restart script       | Passed: both Day 2 states and 39/36 historical replays        |
| Repository `npm run check:pr`                  | Passed: static gates and 563 core regressions across 48 files |

The 173-test selection includes nomination, Safety, voting and day-cycle runtime
parity, the fixed decision kernels, strategic mode, day-reset/weekend behavior,
participation, Pulse, ambient batching and weather. It overlaps prior selections;
counts are not independent coverage to sum. The previous optional-suite limitations
above remain separate and are not represented as passing here.

The next enabled gameplay increment must implement Day 2 LOH and the first social
window, including Classic's correctly timed Energy allowance. This evidence does
not establish a complete season, unpaused NPC dialogue, mobile chat, a provider,
measured service costs, offline export or paid production access.

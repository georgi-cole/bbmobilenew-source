# First LIVE day boundary — D0 increment

Status: disabled backend prototype on `feature/live-mode`; no deployed or paid
season. This explicit v5 increment continues a confirmed v4 first eviction to
Day 1 `week_end` and, for a surviving human, Day 2 `week_start`. It stops before
the next LOH competition and before the next social window.

## Supported source and commands

The source is the existing eight-contestant ordinary Classic/Reality profile with
weekends, public mode, active expansions and autonomous dialogue generators off.
It has already committed the first exit, leaving seven active contestants. A
pending exit, arbitrary saved game, earlier schema or local controller cannot be
promoted. Existing v1–v4 stopping points remain unchanged.

`POST /live/seasons/:seasonId/day-cycle/start` explicitly promotes the completed
v4 state. Promotion increments the command revision but does not advance the game
seed, phase or day, replay rewards, or change the canonical social domain.
The existing advance endpoint then commits each boundary separately.

| Accepted command               | Result                       | Shared behavior                                                                                                                                                                                     |
| ------------------------------ | ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Start day cycle                | Day 1 `eviction_results`, v5 | Preserve the complete v4 checkpoint and original receipts; establish the narrow action journal and pinned weather policy                                                                            |
| Advance                        | Day 1 `week_end`             | Settle first-day participation, advance the phase seed once, maintain alliances, archive the visible Pulse episode and announce day end                                                             |
| Advance with a surviving human | Day 2 `week_start`           | Advance the seed once, archive the old LOH/nomination record, reset day roles, seed ambient relationships and moods, capture the relationship baseline and prune eligible inactive AI private state |

After a human first exit, the ordinary Classic callback still reaches `week_end`
and archives the day. Its normal game-over UI does not offer ordinary spectator
continuation. V5 follows that supported scope and rejects entry into Day 2. This
is a profile guard; the underlying general Classic reducer itself does not impose
an active-human guard. Owner reads and historical receipt replay remain available.

## Canonical day settlement

The reset projection is shared with the actual Classic reducer rather than copied
into a separate set of rules. The outgoing LOH and original nomination record move
to their history fields. Active role-bearing statuses become `active`; evicted and
jury statuses remain intact. The ballot map clears while the official `voteResults`
and first-exit record survive. The old private LOH plan clears at the same boundary
as the browser planning wrapper. Ordinary Day 1 broadcasts become consumed when
Day 2 begins, matching presentation middleware.

The first-day participation assessment uses the pre-reset Day 1 checkpoint and
the actual recorded manual actions and canonical events/promises. Day 1 records
activity and quiet streaks without applying a pressure penalty or creating a
strategy invitation. Later-day strategy pressure is outside this increment.

The Pulse archive uses the shared existing composer, visible-evidence filter,
episode identity, source cutoffs and duplicate guard. It is captured at day end,
before Day 2 updates the social domain. The player view contains the episode's
public text, not its private source identifiers or capture cursors. The fixed
weather policy is `BUNDLED_SAFE_FALLBACK`, generated through the same extracted pure
weather kernel. Browser remote tuning and weather-storage behavior remain intact;
this server profile does not claim to support arbitrary remote weather overrides.

## Day 2 relationships, resources and retention

The ordinary background relationship/mood update still runs even though Incoming,
Drama and strategic dialogue generators are paused. Shared logic preserves the
seeded pair order, family echo, familiarity changes, grievance-aware cooling and
contestant mood/energy behavior. Canonical memories are not given an invented
decay rule. Supported manual actions have no separate legacy social-memory writes;
the paused legacy incoming/commitment queues remain empty in this profile.

The relationship baseline is captured after ambient seeding. The actual outer
retention policy then prunes eligible evicted AI cognition and operational banks
on the following day. It preserves shared event history, relationships, alliances,
promises and the roster/exit record. In the server snapshot an inactive roster actor
retains identity with zero resource balances and an explicit `prunedActorIds` entry;
the browser's corresponding bank entries are absent. The parity fixture compares
both the zero value and the absence/pruning semantics.

**No daily social Energy is granted at `week_start`.** Classic gives the next
allowance on entry to `social_1`, which is not yet enabled here. Surviving actors'
resource balances are carried through unchanged. The closed Day 1 `social_2`
window remains retained for historical replay; Day 2 does not invent an open
conversation window or new spending right.

## Journal, persistence and accounting

`dayCycleEvidence.ts` derives a narrow journal only where an authoritative social
receipt matches its original canonical event and command fingerprint. It does not
fabricate missing actions, outcomes, costs or wall-clock timestamps. The legacy
timestamp-shaped slot explicitly uses an authority-revision ordering cursor,
recorded by `actionEvidenceClock: AUTHORITY_REVISION`. Missing or inconsistent
source evidence rejects promotion instead of inventing a day history.

The service persists an immutable voting checkpoint, a private day-end domain
checkpoint, the completed Pulse and participation state, weather policy,
relationship baseline and current day/phase. The exact day-end checkpoint pins the
Pulse capture cursor and allows Day 2 ambient writes to be replayed on an isolated
clone during validation. A fresh projection of the final domain would be wrong:
Classic's ordered family echoes can leave legitimate differences in the legacy
baseline. Validation compares both the reproduced baseline and the resulting
canonical domain, detecting an edited affinity or an archive that omits actual
Day 1 evidence. It also checks phase seed, roles, exact reset fields and pruned
operational state. This D0 checkpoint retains historical private source data for
reconstruction; active-AI pruning is not a purge of that separate source copy.
Full-season checkpoint compaction and retention remain future work.

Old operation receipts remain associated with
their original retained windows and original day. Replaying a Day 1 command from
Day 2 returns its original receipt and the current permitted view; it does not
apply the command a second time.

The financial ledger remains season-wide. Promotion and day advances do not reset
the EUR 0.40 AI envelope or any category pool. A late synthetic Day 1 reservation
can settle on Day 2 using only the storage revision; gameplay and the archive stay
unchanged. This is accounting evidence, not a measured provider or infrastructure
cost. The EUR 1.99 retail / EUR 0.60 service-cost targets remain unverified in a paid
production season.

## Evidence and remaining boundary

`liveDayCycleParity.test.ts` runs the real browser reducer and relevant middleware
in production order under the declared paused scheduler policy. Four scenarios
compare full canonical domains, game seed/reset fields, participation, Pulse,
ambient baseline, resources, pruning and broadcast consumption: an ordinary AI LOH,
actual compliment/protection evidence, a human LOH and a legally evicted human.

Node authority tests reject incomplete journals, rewritten archives, corrupt day
clocks/roles and resurrected evicted-AI banks or cognition. Service tests cover
explicit promotion, separate commits, strict requests/receipts, ownership, restart,
old-window replay, late accounting and concurrent connections. The process harness
races both day advances on one SQLite database, reopens at day end and again on
Day 2, then replays all preceding successful commands. Shared reset, participation,
Pulse, ambient and fixed pre-extraction weather regressions protect the browser
extractions. Combined command results are recorded in [acceptance](acceptance.md).

The next gameplay boundary is the Day 2 LOH competition and first social window,
including the correctly timed resource allowance and subsequent daily-cycle
reuse. Full-season completion, provider/model measurement, mobile free-text chat,
unpaused scheduling, purchases and local offline export remain separate work.

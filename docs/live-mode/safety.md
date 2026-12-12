# LIVE ordinary Safety increment

Status: disabled D0 backend prototype on `feature/live-mode`, following the
[initial nomination slice](nominations.md). It is not a purchasable season or a
mobile chat release. No provider, production database or store product is used.

## Supported profile

`live-classic-safety/1` pins `classic-day1-safety-paused-schedulers/1`: Day 1,
exactly eight active contestants, ordinary Classic, Reality social intensity,
Public mode off, romance off and weekends off. Existing non-LIVE settings retain
their behavior. All eight contestants play Safety, including the LOH and nominees.

Incoming messages, Drama arcs and their existing queues remain paused and empty.
Autonomous strategic checkpoints are explicitly paused for this profile. The
canonical relationship/commitment domain and alliance-request maintenance remain
available; this does not establish a full autonomous scheduler. Active required
decisions, alliance votes/consent, facade agreements and narration block advance.
Store protection, twins, special vetoes, missions, double eviction, Ambush plans, other roster
sizes and arbitrary existing saves need separate adapters and are refused here.

The immutable original nomination record is retained through the ceremony. The
current block, saved/protected actors and existing replacement-history field stay
separate. As in Classic, an ordinary staged AI replacement changes the block but
does not populate that optional history; the official ceremony still records it.
That distinction lets canonical promise and relationship consequences use the
right decision even after a replacement fills the empty seat.

## Actual route

| State                    | Accepted next work                                                      |
| ------------------------ | ----------------------------------------------------------------------- |
| Completed v2 nominations | Explicit transactional `safety/start` promotion; no read-time migration |
| `nomination_results`     | New social window; close it before advancing                            |
| `pos_comp_announcement`  | Advance into the pinned RPS competition                                 |
| `pos_comp`               | Current human hand/wager or an allowed reveal/AI continuation           |
| `pos_results`            | Social window with the actual Safety holder; close before ceremony      |
| `pos_ceremony`           | Announce the ceremony, then resolve mandatory or voluntary use          |
| `pos_ceremony_results`   | Required human decision/save/replacement, or staged AI replacement      |
| `social_2`               | Final pre-vote social window; this increment stops before voting        |

Promotion preserves the seed, original domain, budget reservations, identity,
receipts and revision history. It grants the initial nomination campaign reward
that the older bounded v2 runtime stopped before applying, once in the same
transaction. Existing v1 and v2 routes retain their previous stopping points.

## Competition authority

The first supported competition is the existing Rock, Paper, Scissors tournament.
Its rules, relationship preference, deterministic AI choices and terminal standings
are shared with the browser. The server persists each canonical step; it does not
accept an uploaded winner, score, actor, seed or future AI move.

A human choice supplies the current challenge ID, hand and optional legal integer
wager/life purchase. Showdowns accept only a hand. A continuation can acknowledge
a reveal or resolve a round in which the human is not playing. It cannot skip a
pending human choice. Ties follow the actual tournament rules; no arbitrary turn
limit manufactures a winner. Each request resolves at most one step.

The public view includes current pairs, bankrolls, lives, settled hands and legal
human choices. It excludes the private seed, future schedule, strategic plan,
raw domain and accounting records. Competition inputs do not consume the campaign
seed. Normal phase advances and each of the two AI replacement checkpoints consume
one campaign seed transition, as in Classic.

The completion uses the actual terminal result projector, personal-record scores
and existing competition season update function. Shared pure modules remain free of Redux, DOM and browser
storage imports. Browser wrappers retain their existing exports and behavior.

## Safety and resources

A nominated winner must save themselves. A non-nominated human winner chooses
use/decline and, when using, a current nominee to save. The AI uses the shared
relationship/strategic scoring, independent use-decision RNG and original
save-selection RNG. Direct LOH plans retain their canonical replacement pressure.
Ambush plans and pending reveals are explicitly refused: they require a separate
narration/acknowledgement boundary before a server can safely leave the ceremony.
The shared Ambush helpers remain used and tested by the existing browser game.

The ordinary replacement excludes the LOH, Safety holder, current nominees and
the saved/protected contestant. A human LOH chooses explicitly. An AI LOH first
announces selection, then commits the choice on the next advance. No extra social
energy refresh is inserted between these checkpoints.

| Event                              | Bundled Classic resource policy                                        |
| ---------------------------------- | ---------------------------------------------------------------------- |
| Original or replacement nomination | +3 Energy                                                              |
| Safety winner                      | +5 Energy and +12 Influence                                            |
| Winner also holds LOH              | Additional +5 Influence                                                |
| Second/third flattened placement   | +2/+1 Energy, preserving result order within tied groups               |
| Explicit human save                | Saved actor +1 Energy; nonself holder +5 Influence                     |
| Entry to `social_2`                | +3 Energy for actors who spent at least 4 Energy in opening `social_1` |

Rewards use shared calibration and the pinned bundled bank limits. Earned Energy
does not shrink an already larger carried balance. Opening spend is derived once
from durable v2 receipts; later-window spending cannot retroactively qualify for
Second Wind. Canonical Reality promise/alliance effects are recorded once, without
duplicating the legacy promise-resource handler.

The existing browser automatic/AI-save reward omission is preserved: those saves
occur on ceremony entry and miss the old-phase resource predicate. Fixing that
behavior in both modes is separate from extracting the current rules.
Likewise, actual `applyMinigameWinner` completion grants the power and resources
without the `POWER_WON` Reality ceremony emitted by the older random-advance path.
This adapter follows actual competition completion and does not invent an extra
memory/relationship event. Production-order browser parity checks that distinction.

## Durable commands and windows

Under `/live/seasons/:seasonId`, the disabled request adapter adds:

- `POST /safety/start`: request ID and expected revision only.
- `POST /competition`: request ID, expected revision, challenge ID and the strict
  choice/advance command union.
- `POST /safety/decision`: request ID, expected revision and use/save/replace intent.

Existing action, close and advance endpoints also serve v3. Authentication and
ownership remain server-derived. There is no state-upload, budget-write or
controller-switch HTTP endpoint.

Every gameplay command shares the season-wide idempotency namespace. A historical
receipt is checked before current-window restrictions, but after access checks.
Previous social windows are archived; replaying an old closure cannot close or
reopen the current window. New post-nomination, post-competition and pre-vote
windows open once on their trusted transition. Closure changes neither seed,
relationships nor resources.

The SQLite transaction commits the gameplay snapshot, authority revision, receipt,
window state and storage revision together. Late provider settlement uses the
separate accounting/storage clock and does not invalidate a current gameplay
command. These are synthetic accounting tests, not actual provider costs.

## Evidence and remaining work

Node fixtures cover real RPS play through JSON restart, strict inputs, privacy,
human use/decline/save, forced self-save, staged replacement, rewards, preserved
original nominations and phase blocking. Service fixtures additionally cover
ownership, durable replay, competing revisions, archived windows, delayed
settlement and simulation continuation. Browser parity fixtures compare the
extracted decisions and actual ordinary ceremony path under the declared paused
scheduler profile. The standalone process harness exercises one SQLite file from
two independent Node processes.

The next game slice is `social_2` → voting → elimination with required human votes,
tie breaking, final official result and idempotent restart. The independent provider
gate remains prompt visibility, bounded calls, measured BG/EN quality and cost.
The EUR 1.99 price and EUR 0.60 service ceiling are still product targets. The
EUR 0.40 AI reservation cap is implemented, but no real season cost, latency or
saleable conversation allowance has been measured. Mobile chat, purchased access,
full-season scheduling and one-way local offline continuation remain unfinished.

# LIVE mode product contract

Status: D0 proposal for LIVE-002, 12 December 2026. Code references were checked at
`d1acbc67f5b4877ed40bf7294492839846137da3`. This document defines the first launch
profile and the decisions its implementation must prove. It does not enable LIVE,
change an existing season, create a store product, or establish measured AI costs.

## Product and access

LIVE is a new-season choice for **The Big Eye original**, built on the Classic
ruleset. The player talks to AI contestants whose private observations, commitments
and legal decisions persist through the season. Routine behaviour uses the existing
simulation; selected conversations and decisions use a bounded AI allowance.
BG and EN share canonical character, action and memory identifiers.

The world advances on accepted game actions. Absence does not advance eliminations.
LIVE does not imply multiplayer, real human contestants, or continuous background
generation. Voice, Vox Populi, Cupid's Arrow, Surveyeval, cross-season AI memory and
Betrayals are outside this first profile.

A signed-in account owns one paid season and its allowance. Proposed representation:
Classic ruleset plus a pinned LIVE runtime/configuration, occupying the existing
finite-season slot. `getActiveFiniteSeason` and `getPlayableLastRun` already resolve
that slot; adding a separate save slot would violate their contract. Existing saves
continue with their recorded rules. See [seasonRulesets.ts](../../src/modes/seasonRulesets.ts),
[launchSeason.ts](../../src/modes/launchSeason.ts) and
[modeTypes.ts](../../src/modes/modeTypes.ts).

The LIVE season uses Reality's relationship and commitment model. Its paid AI
allowance is a separate entitlement; existing VIP, Drama/Reality purchases, the
welcome season and preview do not automatically grant it. The proposed LIVE social
rules are pinned for that season: the global Drama toggle must not replace its
controller or erase its memory. This needs explicit integration because the current
[socialMode.ts](../../src/social/socialMode.ts) consults entitlement and the live
toggle. The existing [entitlement helpers](../../src/vip/effectiveEntitlements.ts)
are not a server-side purchase proof for LIVE.

## Proposed launch profile and support matrix

The first allowlisted profile is **16 contestants, individual identities, Classic,
weekends off**. The weekend choice follows the user's simplification of the first
LIVE version and is pinned when a new LIVE season starts. Other restrictions below
remain the proposed launch profile. This does not change the global Classic weekend
preference or existing seasons. Prototype fixtures may use fewer named actors while
remaining explicitly partial scenarios. They are not shortened paid seasons.

| System                                                                | First LIVE profile                           | Required behaviour                                                                                                   |
| --------------------------------------------------------------------- | -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Ordinary LOH, nomination, Safety, replacements and house vote         | Included                                     | Engine determines eligible actors, legal targets and final outcomes; text cannot grant powers.                       |
| Classic public-mode nomination/save variant                           | Included with configuration pinned at launch | Public pre-Safety save and house eviction retain their distinct authority.                                           |
| Final Four, three-part Final Three, final choice, Tribunal and winner | Included                                     | All phases must finish through simulation without a final paid AI call.                                              |
| Bonds, personal pacts, alliances, beliefs and commitments             | Included                                     | Shared Reality state and legal action contracts; no independent chat-only relationship score.                        |
| Weekend social windows and finale reunion                             | Excluded from the initial LIVE selection     | Pin weekends off for the new LIVE run; use the existing direct Final Four-to-Final Three route.                      |
| Double Elimination; morning removal                                   | Excluded from the initial LIVE selection     | Reintroduce only after eligibility and shortened-season quota scenarios pass.                                        |
| VIP, Diamond, Coup and Spotlight Safety variants; Democracia/co-LOH   | Excluded from the initial LIVE selection     | Their changed authorities and replacement/tie paths need separate acceptance fixtures.                               |
| Twin Shock, combined Lia/Ali identity and late Ali entry              | Excluded from the initial LIVE selection     | Lia can be an individual character. Disabling the plot must not consume a profile's lifetime Twin Shock entitlement. |
| Battle Back and reserve/wildcard arrivals                             | Excluded from the initial LIVE selection     | Returning/new actors need membership, knowledge, history and quota rules before admission.                           |
| Bella's Will and depression/strategy-inversion shock                  | Excluded from the initial LIVE selection     | Do not let an unvalidated controller combination enter a paid season.                                                |
| Cupid and Vox, including organically scheduled format changes         | Deferred beyond this profile                 | Clear their schedules only for a newly created LIVE run; preserve existing runs and ordinary Classic behaviour.      |
| Standalone Surveyeval, voice and cross-season AI memory               | Deferred                                     | Separate products or later backlog scope.                                                                            |

This matrix is **not yet enforced by launch code**. LIVE cannot be offered publicly
until the launch validator enforces it and the full-season tests pass. Ordinary
single-character identities and existing content/romance preferences still apply;
unsupported actions receive a contextual refusal and do not invent a new mechanic.

The existing exhaustive rule-impact inventory is
[criticalGameRules.ts](../../src/store/criticalGameRules.ts). Seasonal selections are
in [seasonDirector.ts](../../src/features/twists/seasonDirector.ts); additional
roster, Twin Shock and finale paths remain in
[gameSlice.ts](../../src/store/gameSlice.ts). They must all respect the pinned LIVE
profile rather than relying on one Director switch.

## Duration and game-day identity

There is **no verified engine-wide maximum day** in the reviewed code. The roster
setting currently defaults to 16 and is clamped to 4–16 in
[settingsHelpers.ts](../../src/store/settingsHelpers.ts). Ordinary `week_end` to
`week_start` increments `game.week`; entering Final Three also increments it.
With a fixed 16-person roster, one exit per ordinary numbered day and no returns,
the expected path has 13 elimination days and enters Final Three on numbered day 14. This is a derivation for the restricted profile, not a proven global invariant.

In ordinary Classic, weekends after numbered days 5 and 10, plus the finale weekend,
each have two local days without incrementing `game.week`. **These extra windows
are excluded from the initial LIVE profile and must not be counted in its quota
capacity.** Early player exit, different casts and roster-changing twists also
alter available conversation time. `advance`, `finalizePendingEviction` and
`advanceWeekendDay` in [gameSlice.ts](../../src/store/gameSlice.ts) are the relevant
transitions.
The 40-week default in [season-simulation.md](../season-simulation.md) is a runner
termination budget, not a season rule. The normal 16-player Tribunal has nine seats
under [tribunalPolicy.ts](../../src/rules/tribunalPolicy.ts).

Quota identity must follow committed server transitions, not client time:

- Numbered day: `(runId, day, game.week)`; `social_1` and `social_2` share that day's allowance.
- Initial LIVE has no eligible weekend day key. If a later profile reintroduces
  weekends, `(runId, weekend, afterDay, weekendDay, finaleWeekend)` must be a distinct
  committed window; it cannot refill the ordinary numbered day.
- A scene closes when its day or legal decision window closes. Reloading, switching
  profiles/devices and returning to a screen do not create a new window.

LIVE-003 and the full-season acceptance suite must prove the restricted duration
and valid finale transitions before it becomes a product guarantee. A per-season
financial cap remains necessary regardless of the number of game days.

### Pinning weekends off without changing Classic

At a fresh LIVE `season_start`, record both `weekendsEnabledForSeason: false` and
`weekendsEnabledAtSeasonStart: false`. Retain the honest initial values
`firstRealWeekendStarted: false`, `weekendInterlude: null`,
`completedWeekendDays: []` and `finaleWeekendCompleted: false`. The existing
`setWeekendsEnabledForSeason(false)` reducer writes both enabled fields while the
phase is `season_start`.

**Setting those fields once is insufficient.**
[weekendSettingsMiddleware.ts](../../src/store/weekendSettingsMiddleware.ts)
reconciles from the global `settings.gameUX.weekendsEnabled` before and after every
action until the first real weekend or numbered day 6. With the global preference
on, it would re-enable a newly started LIVE season. LIVE-006 must make this middleware
resolve the pinned LIVE policy, protect the same invariant in season mutations and
hydration, and present the pinned state in the
[Settings control](../../src/screens/Settings/Settings.tsx). Do not change the global
preference, invent a completed weekend, or set `firstRealWeekendStarted` merely to
bypass reconciliation.

The source already has a direct finale route: `finalizePendingEviction` opens the
finale weekend only when `weekendsEnabledForSeason === true`; otherwise a Final Four
exit sets `phase = 'final3'`. Ordinary day-5/day-10 interludes are gated by the same
flag. This supports skipping the interludes while retaining the existing Final
Three controller and Tribunal outcome. It is a code-path finding; a complete
no-weekend LIVE finale still requires regression proof. No app-level weekend
enforcement is claimed by this isolated first slice.

Both enabled fields matter elsewhere too: the existing
[mission-power pool](../../src/bb/missionPowers.ts) allows `resourceCache` only when
weekends were off at launch and remain off. Preserve that existing distinction when
validating which mission rewards the LIVE profile supports.

## Conversations, quota and social resources

The initial daily test limits remain **two scenes per game day and three delivered
NPC replies per scene**, shared across characters. **The sold seasonal allowance is
TBD.** A bank of 100 may remain an internal technical ceiling and benchmark stress
case; it is not the proposed marketed volume for this no-weekend profile. At six
replies per eligible day, delivering 100 requires at least 17 eligible days. The
restricted route is expected to reach Final Three on numbered day 14, and even
those numbered days have not all been proven to contain legal conversation windows.

One reply means one successfully delivered NPC response. A multi-speaker result
counts each delivered response; requesting it must reserve all required slots. A
scene has a stable ID, participant and window. Failed delivery does not consume a
visible reply credit; a billable failed request still belongs in the cost ledger.

Incoming invitations use templates and consume no chat allowance. Opening one and
requesting a generated response uses the same scene/reply bank as an outgoing
conversation. Essential gameplay choices remain available after chat limits.

**Pacing must be measured for the no-weekend route.** Choose the sold allowance from
both bounded financial capacity and verified eligible reply slots. Pin a monotonic
release curve and a late-game reserve to the new season. Early release is capped
below the full allowance; release the reserve only at validated later decision
windows that can actually consume it under the daily/scene limits. No fixed reserve
or total such as 76/88/100 is selected for this profile yet. Unused unlocked slots
carry forward, but the game clock, reloads and repeated milestones cannot refill
the bank.

```text
soldAllowance <= min(technicalCeiling, boundedCostCapacity, verifiedEligibleReplyCapacity)
releasedTotal = min(soldAllowance, max(previouslyReleased, releaseCurve(committedProgress)))

dailyAvailable = max(0, min(
  6 - deliveredToday - reservedToday,
  releasedTotal - deliveredSeason - reservedSeason
))
```

Validate/reserve this bank atomically together with the two-scene and three-reply
limits. Verify the number of eligible slots on realistic routes, including early
player exit, before setting the allowance and its purchase wording. Do not equate
every numbered day with six usable replies or advertise 100 conversations.
Published purchased allowances cannot be silently reduced for an existing paid
season. This change is made before any LIVE season is sold.

AI reply credits and gameplay resources are separate. Proposed initial treatment:
narrative conversation costs no Energy/Influence/Info and awards no raw-stat bonus.
A formal action carries its existing canonical resource cost, shown before the
player commits it, and is charged once. Later clarifying messages do not repeat its
effect or cost. A new formal action is a new validated gameplay transaction even
inside the same conversation. Repeated arguments retain existing repetition limits.

For example, current normal `compliment` costs one Energy; `whisper` costs one
normally and two in Reality; `proposeAlliance` costs two. Resolve from the pinned
catalog/config rather than copying these examples into a second pricing table.
See [socialActions.ts](../../src/social/socialActions.ts),
[actionContract.ts](../../src/social/reality/actionContract.ts),
[humanFlow.ts](../../src/social/reality/humanFlow.ts) and
[socialResourceCalibration.ts](../../src/social/socialResourceCalibration.ts).
The initial LIVE profile uses ordinary social resources and has no weekend-wallet
transactions. Balance remains a test gate.

## Economics and fallback

Confirmed planning currency is EUR. The retail target is **€1.99 per season**; the
service-cost target is **at most €0.60**, excluding VAT and store commission.

| Proposed allocation                  | EUR per season |
| ------------------------------------ | -------------: |
| Player AI chat                       |           0.30 |
| Selected NPC AI decisions            |           0.07 |
| Retry/currency uncertainty within AI |           0.03 |
| Total AI admission cap               |       **0.40** |
| Variable infrastructure/storage      |           0.10 |
| Additional operational contingency   |           0.10 |
| Total service-cost target            |       **0.60** |

These are configured limits/targets to validate, not measured provider charges or
profit. The model benchmark must prove that the final sold allowance fits the
€0.30 chat pool using a bounded complete-turn cost. The former 100-reply case implies
at most €0.003 per delivered complete turn and remains a stress comparison only;
passing it would not prove 100 eligible conversation opportunities. Cost includes
all billable work, bounded context/output, applicable extras and conservative
USD/EUR conversion. No free tier, average cost or dashboard alert establishes a
hard cap.

Before each paid call, the authoritative ledger reserves its maximum charge against
both the category and total cap. Timeouts keep uncertain financial reservations
until reconciled. Retry charges remain counted. NPC-pool exhaustion only simulates
NPC work; it cannot consume or cancel the player's remaining chat pool. Temporary
reservation pressure preserves unused paid rights and allows waiting or temporary
simulation. The €0.10 operational contingency does not automatically unlock more AI.

| Condition                                                       | Player experience                                                                                  |
| --------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Daily quota exhausted                                           | Contextual simulated choices until the next eligible game day.                                     |
| Seasonal chat allowance or confirmed permanent budget exhausted | Same season continues with simulation, existing memory and valid choices; no mandatory top-up.     |
| Provider failure or uncertain active charge                     | Clear temporary state; preserve undelivered rights and recover only after budget/state validation. |
| Prepared local handoff                                          | Finish the same season without internet, through the separate LIVE-061 path.                       |

Simulation replaces the free-text composer with contextual choices and identifies
the change. Server simulation may still need a connection. Local continuation needs
a completed authority handoff while connected; an unexpected network outage is not
proof that the device owns the season. None of these paths reset paid allowance.

## Decisions that still block a paid release

- LIVE-003: prove shared-engine authority, one controller, restricted-profile finale
  completion and the local handoff contract. A successful social spike alone does
  not prove a complete season.
- LIVE-004: benchmark available configurations in BG/EN with approved credentials
  and a bounded test budget. Choose a model and actual deliverable allowance.
- LIVE-006/019: enforce the launch matrix and weekend pins across middleware,
  mutations, hydration and UI; measure eligible conversation windows on the
  no-weekend route, then implement the sold allowance, release curve and early-exit
  handling. Keep the global Classic preference unchanged.
- LIVE-045: verify purchases, real store fees/taxes and account eligibility; define
  handling for technically undelivered paid volume. Existing VIP/trial access is
  not an implicit LIVE entitlement.
- Before purchase, show the final included reply volume, daily/scene limits,
  game-day meaning, and simulated completion. Do not mark the service delivered
  solely because a technical budget failure allowed a simulated finale.

The first code slice is an isolated authority/budget experiment and scenario set.
Production LIVE availability remains disabled until its dependent gates pass.

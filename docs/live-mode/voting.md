# LIVE first-vote and first-exit increment

Status: disabled D0 backend prototype on `feature/live-mode`, following the
[ordinary Safety slice](safety.md). This fifth implementation increment carries a
trusted Day 1 season from its closed final social window through the first
confirmed elimination. It does not create purchased access, a mobile voting/chat
screen, provider traffic or a deployed service.

## Supported profile and stopping point

`live-classic-voting/1` pins
`classic-day1-voting-paused-schedulers/1`. Promotion requires an existing v3
ordinary Classic Reality season after Safety, with exactly eight active actors,
two legal nominees and a closed `social_2` window. Public mode, romance, weekends,
Ambush plans, special vetoes, extra ballots, vote deductions and roster twists
remain outside the profile. Incoming, Drama and autonomous strategic generators
retain the declared paused policy; canonical relationships, commitments and
alliance-request maintenance still apply.

The LOH and both nominees cannot cast ordinary eviction ballots. The five other
active contestants each cast one ballot. Five complete ballots between two
nominees cannot tie. Shared Classic tie math remains available to the browser and
has a separate legal seven-player regression fixture; v4 exposes no tie endpoint,
missing-ballot shortcut or alternate-roster import.

| State                            | Accepted next work                                             |
| -------------------------------- | -------------------------------------------------------------- |
| v3 `social_2`, window closed     | Explicit transactional `voting/start` promotion                |
| v4 `social_2`                    | Advance once into `live_vote` and generate eligible AI ballots |
| `live_vote`                      | Wait for the eligible human ballot, then advance to the result |
| `eviction_results`, pending exit | Confirm exactly the server-computed evictee                    |
| `eviction_results`, confirmed    | Read the result and replay historical receipts                 |

Confirmation remains in the same phase and day. There are seven active survivors,
and the first evictee receives placement 8. `week_end`, the next game day, returning
contestants, jury decisions and the finale require later adapters. Existing v1,
v2 and v3 snapshots retain their earlier stopping points; reads never promote a
season implicitly.

## Shared decisions and deterministic state

The browser and server use the same canonical decision functions:

- `src/ai/evictionVoting.ts` owns AI ballot scoring, ordinary voter eligibility,
  tie authority, ballot filtering/tallying and leading-count selection.
- `src/ai/strategicElimination.ts` owns decisive strategic choices and their
  existing public plan-departure wording. Browser tie/Final Four callers retain
  their existing APIs and rules.
- `src/store/classicEvictionFinalization.ts` supplies the ordinary exit status,
  placement and private season-exit record.

Ballot adapters build current actor-visible relationship, alliance, observed
social-threat and competition reads from the canonical state. Current private
campaign promises affect that actor's decision. A separate seeded stream is
derived for each nominee, preserving the original loyalty/chaos conditional draws
and score ordering. Ballot scoring never advances the campaign seed itself.
Each ordinary phase advance advances that seed once; promotion, the human ballot
and exit confirmation do not consume another phase draw.

AI ballots are generated once on entry to `live_vote`. An eligible human must
choose a current nominee before result reveal. A human LOH or nominee follows the
result without submitting an ordinary ballot. The result uses all five legal
ballots and a separate pending-exit acknowledgement; uploading a winner, tally,
seed, arbitrary snapshot or AI ballot map is not supported.

## Official effects and private information

The result stage retains the legal private ballot map, aggregate public result
and a pending exit. The actual vote-intent and ceremony adapters resolve the
canonical Reality consequences; the shared scoring output is not treated as an
official social event. The production-order browser oracle compares these effects
against the real Classic middleware rather than assuming that a matching winner
implies a matching domain.

Confirmation archives the private exit context, applies canonical status and
placement, clears the live nomination/Safety roles and records the official exit.
The surviving nominee receives the bundled Classic reward: +2 Energy and +8
Influence, with the shared Energy cap behavior and existing Influence limit. A
human evictee's social banks are cleared. The production-order runtime oracle
matches these banks and Reality effects for the tested scenarios.

The player projection exposes the human's own vote, legal pending choices, official
aggregate counts when revealed, the pending/confirmed evictee and public summaries.
It excludes AI ballot identities, private plans and decision factors, raw Reality
state, the retained Safety checkpoint and internal exit receipts. The canonical
tally remains a main-log summary; confirmation supplies the corresponding public
exit broadcast.

An eliminated human can still read their result and replay previously accepted
commands after ownership checks. Inactive actor status does not erase the season
or its receipts. Fresh gameplay cannot advance beyond the confirmed first exit.

## Durable command contract

Under `/live/seasons/:seasonId`, the disabled request adapter adds:

| Endpoint                 | Strict body fields                           |
| ------------------------ | -------------------------------------------- |
| `POST /voting/start`     | `requestId`, `expectedRevision`              |
| `POST /vote`             | `requestId`, `expectedRevision`, `targetId`  |
| `POST /eviction/confirm` | `requestId`, `expectedRevision`, `evicteeId` |

The existing advance endpoint handles both ordinary phase transitions. Access is
still derived from verified account ownership and the closed-by-default feature
allowlist. Client-supplied actors, resources, state, accounting and controller
changes remain outside the command schema.

Stored schema `live-stored-season/4` retains the closed `social_2` window, prior
archived windows, budget ledger and season-wide operation namespace. Its SQLite
transaction commits the gameplay state, authority revision, command receipt and
storage revision together. Matching retries replay the historical receipt with
the current permitted view; conflicting request IDs and competing stale revisions
cannot commit another ballot or exit.

Late settlement of an older synthetic reservation updates accounting without
changing gameplay. It neither reopens voting nor reactivates an evicted actor.
These are ledger tests, not measured provider charges. The supported transaction
boundary remains processes sharing one SQLite database, not distributed hosts.

## Acceptance evidence and remaining work

The fixed pre-extraction ballot deck covers seven relationship/identity scenarios
and three seeds. Independent reads compare complete factors, ordering and RNG
behavior. Eligibility tests enumerate all 32 five-ballot splits and separately
exercise a complete seven-player tie. The extraction selection passed 11 suites /
129 tests, including 36 new cases, alongside application and Node-only TypeScript
checks and targeted ESLint.

Node authority/service tests cover promotion, required human votes, privacy,
strict schemas, computed-exit confirmation, owner isolation, restart and historical
receipt replay. The actual Classic middleware oracle checks ballots, seed, status,
placement, exit context, canonical Reality effects, resources and public output.
The combined targeted run passed 343 Node LIVE tests across 19 files and 131
Classic parity/regression tests across 11 files. Both standalone scripts passed;
the two process-tested v4 seasons each ended with seven active contestants and
replayed all 36/33 historical successful commands after restart. The
[acceptance record](acceptance.md) records the final repository gate separately
from these targeted checks.

Day-end settlement and Day 2 are the next gameplay boundary. Full scheduling,
bounded provider integration, measured BG/EN conversation quality, mobile UI and
one-way local continuation remain separate work. The EUR 1.99 retail target,
EUR 0.60 service-cost ceiling and EUR 0.40 AI admission cap are unchanged. This
increment does not measure a complete season's cost, latency or saleable reply
allowance.

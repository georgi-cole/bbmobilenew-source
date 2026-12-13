# Full-season LIVE playtest

This entry runs the ordinary game with LIVE conversations. It uses the real
HomeHub, complete season roster, Social panel, competition pool, ceremonies,
eliminations, jury and finale. The existing Classic engine controls the season;
the local AI gateway supplies concise character dialogue and typed proposals.
The shared social actions validate those proposals, charge their normal resources
and record their actual consequences in the same conversation.

## Start on Windows

1. Stop the older Day 1 server with **Ctrl+C** in its PowerShell window.
2. In the existing repository folder, update `feature/live-mode` with
   `git pull --ff-only`. Run commands from that folder, not `C:\Users\georg`.
3. Double-click **Start-LIVE-Season.cmd** in the repository. It selects its own
   working directory and opens the browser. Keep its terminal open while playing.
4. In the normal Play menu choose **LIVE**. Use the usual contestant setup and
   begin the season.
5. In Settings, or Social → **Настройки за AI и лимити**, select **Google Gemini**,
   enter the existing API key and choose **Свържи AI**.

The equivalent command, from the repository root, is:

```powershell
node scripts/run-live-mode-season.mjs --port 8768 --open
```

The URL is **http://127.0.0.1:8768/#/?menu=play**. Use this URL consistently so the
browser keeps the same save storage and local session cookie. The older
`run-live-mode-preview.mjs` command still starts the isolated Day 1 fixture.

The launcher requires the project's installed dependencies and a Node version
with `node:sqlite`; the user's Node 26 installation supports this. If dependencies
are missing, run `npm ci` once in the repository folder before launching.

LIVE is offered only in this local runtime. An active finite season keeps its
normal slot; the launcher does not silently replace it. Use a free profile/Guest
for a fresh test if an existing profile already has an active season.

## What to play

- Start on Day 1 and follow the normal Play/Incoming controls, real competitions,
  nominations, Safety decisions, votes and elimination broadcasts.
- Open Social, select any active housemate and write freely. Dialogue follows the
  normal Social availability through competitions, nomination and Safety results,
  voting, aftermath and Final Three. Individual actions still require their
  proper phase, role, target and resources. Completed seasons and eliminated
  participants remain read-only.
- Ask about current nominees, protected players and earlier exchanges. Character
  context uses the current roster, known twin facts, personality and that NPC's
  permitted observations and memories.
- An existing incoming offer opens the same housemate conversation, with its exact
  available replies. The AI does not add a separate opener while a current offer
  needs an answer. At most one additional AI initiative is allowed per game day.
- Continue through the normal endgame and finale. Elimination/return rules,
  public events and jury behavior come from the normal game engine. An eliminated
  human cannot send new house chat while spectating.

LIVE uses Classic rules and pins weekends off for this season. Scheduled Cupid
and Vox expansions are disabled for this test; other ordinary Classic systems
remain in the existing engine. The full competition pool is used, with the usual
rotation and eligibility rules. This does not mean every minigame appears in a
single season.

## Conversation consequences

Replies normally target 1–2 sentences and 20–45 words, with a 60-word validation
limit. Context includes this NPC's directional relationships, relevant memories,
known promises, boundaries, current events, incoming offers and their own plan.
Private knowledge remains scoped to its owner.

A plain conversation can contain a small reaction toward the human: warmth,
trust, respect or suspicion. Positive gains diminish within the same NPC/day;
repetition cannot build unlimited trust. A meaningful player conversation counts
toward Social participation. Passive NPC greetings do not count as player action.

Explicit requests can propose a supported social action, pact, named group,
incoming-offer response, conditional vote promise or delegated information task.
They use the existing action validators, consent and resource rules. The game
records the result before displaying it, replacing speculative model prose with
the actual accepted, declined, pending or unavailable outcome. Chat does not
cast a ballot or advance a ceremony. A promise can be kept or broken later.

Asking the LOH about their plan uses the same saved plan and disclosure policy as
the normal ceremony. Rephrasing the same inquiry reuses its answer without a
second social charge until the decision changes. A successful target pitch may
persuade the LOH to revise their plan; acceptance records a new revision and
ceremonies consume it. Trust and the LOH's interests can also produce a refusal.

“Ask Dex about his plan” directed to another housemate can schedule a real
information task. A willing NPC attempts the normal inquiry at the next game
step, or when asked for their report. Reports identify what the contact said;
they do not guarantee that the contact was truthful. Delegation costs 1 energy,
with at most two requests per game day. An expired or failed attempt is reported
honestly and does not invent an offscreen success.

Free text, guided choices and supported Advanced actions share the same command
records. The ordinary Social grid is hidden by default in LIVE; Advanced game
actions remain available for less common native management operations. Other
game modes retain their existing interface. This is a shared simulation with AI
dialogue and proposals, not a claim that every NPC decision is made by an LLM.

## Alliance management and group conversations

LIVE includes the existing alliance-management rules: found and name a group,
invite or suggest members, respond to invitations, choose a group to leave when
at the membership limit, rename, assign or clear a co-leader, transfer leadership,
remove or suggest removing a member, withdraw a request, renew an eligible pact,
leave, and dissolve an eligible group. The available controls depend on the
player's role and the current request; an ordinary member cannot acquire a
leader's permissions through chat. The normal costs and required consent apply.

Choose a current shared alliance in the conversation selector to open its group
thread. The header shows the audience. One selected NPC responds to each player
message; automatic speaker selection rotates through active members. It makes
one provider request and uses the same shared daily and seasonal allowance.
It does not generate a separate paid reply for every member.

All original participants can remember the group exchange. This records what
was said, not automatic agreement with its claims. Only the responding NPC gets
their own immediate relationship reaction. Private chats remain separate, and
new members do not inherit earlier group messages or the participants' private
conversation history. Membership changes invalidate an in-flight reply to the
old audience.

Group controls support the selected alliance's management and a strategy
consultation under the existing alliance rules. Bilateral pacts, private offers,
personal vote promises and delegated errands remain in private conversations.
The system does not treat one NPC's answer as unanimous consent or a binding
vote from every member. Guided group controls remain available without AI.

## Save, reload and restart

Profiles retain their normal season save. Guest receives a separate local LIVE
checkpoint, including the game, Social, finale and challenge state. Return to
the Play menu and choose **Continue LIVE** after reloading.

The checkpoint also retains canonical conversation results, command IDs,
conditional promises and pending/reporting tasks. Refreshing a page does not
execute a successful action again. If the game changes while a reply is in flight,
the transcript shows a stale-result explanation instead of the model's unconfirmed
promise or obsolete plan.

The gateway keeps per-NPC transcripts, request receipts and estimated spending in
`~/.big-eye/live-season/chat.sqlite`, outside the repository. Restarting the
server preserves these records. The browser cookie identifies their local owner;
clearing browser data or changing hostname does not transfer ownership.

API keys are held only in the server process. Enter the same key again after a
restart. It is not saved into the game, SQLite, browser storage or the repository.
No new key is required just because the server was restarted.

An interrupted request stays identifiable. **Провери същата заявка** retries the
same request ID and exact payload; it cannot silently charge for a new model
generation. Unknown costs remain reserved. Late replies cannot alter an already
changed phase or completed season.

## Temporary test limits and fallback

| Limit                                      | Local playtest policy                                          |
| ------------------------------------------ | -------------------------------------------------------------- |
| Replies per in-game day                    | 30, shared across housemates and social windows                |
| Admitted provider requests per season      | 200, including initiatives and failed attempts                 |
| Autonomous conversation initiatives        | At most one per in-game day                                    |
| Player message length                      | 800 characters                                                 |
| Provider attempts per minute               | 15 across this local gateway                                   |
| AI admission cap per season                | EUR 0.40                                                       |
| Protected category pools                   | EUR 0.30 chat; EUR 0.07 initiatives; EUR 0.03 recovery reserve |
| Pre-request reservation                    | EUR 0.02, checked against the remaining pool and caps          |
| Persistent gateway cap across test seasons | EUR 0.60 estimated held plus settled cost                      |

These are test ceilings, not a guaranteed number of replies. A provider quota,
category budget or unresolved reservation can stop AI earlier. Estimates use
conservative paid rates even when a Gemini project has a free quota; the displayed
amount is not a bill. The service does not enable billing, top up a project,
automatically change provider or retry a failed provider generation.

When AI is unavailable, guided choices appear in the same conversation, with
the same costs, offers, memories and commitments. They run local game rules and
do not spend provider tokens or create simulated token usage. The free-text
provider control is unavailable until AI access returns; guided actions do not
pretend to understand arbitrary text offline. A daily reply limit can recover on the next game day; a
provider cooldown can recover after waiting. Permanent season budget exhaustion
does not reset on a browser refresh or server restart.

## Focused retest

1. Ask the current LOH for their target and opening nominees. Rephrase the
   question; the answer and resource balance should remain stable. Compare with
   the actual nomination ceremony, allowing a recorded revision or intentional
   recorded deception.
2. Pitch a different eligible target. Check the accepted/refused result. When
   accepted, ask again and compare the revised plan with the ceremony.
3. Answer an incoming deal in LIVE. The original offer should update; it should
   not demand a second response in Incoming.
4. Propose a pact or a named group and verify its recorded consent state. Make a
   vote promise, then cast the ballot normally. Secret ballot knowledge should
   remain private until revealed.
5. Ask a housemate to speak to the current leader, then advance or ask for the
   report. Verify a concrete report or explicit failure, rather than a forgotten
   “I will get back to you”.
6. Open conversations in nomination results, Safety results and voting. Dialogue
   should match the current events; unavailable actions should explain their rule.
7. Test with AI disconnected or its limit reached. Use the guided conversation
   and continue the same season, then reload to verify the records survive.
8. Found a group, open its group conversation, and talk to two different members.
   Check one shared transcript, one reply per turn, separate private histories,
   and the same allowance counters. Test a leader operation and a refused
   operation as an ordinary member; changing the roster should update the audience.

## Validation and release boundary

Automated coverage exercises a complete LIVE simulation through jury and a
resolved winner, the normal launch/save paths, conversation rendering, per-NPC
privacy, relationship receipts, request replay and budget persistence. The local
HTTP smoke verifies that the actual application and full public media are served
alongside a later-day session route.

The complete visual playthrough and new real Gemini dialogue quality still need
the user's playtest. The remote browser could not connect to this local server;
no new provider calls were made during implementation. Passing mocked provider
tests does not measure real season price, latency or model behavior.

The existing server-authority prototype remains in parallel. A purchased mobile
LIVE release still needs production authority, account entitlement, measured
provider costs and release validation. This change prepares the complete local
gameplay test and does not deploy a store build or sell an entitlement.

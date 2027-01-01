# Full-season LIVE playtest

This entry runs the ordinary game with LIVE conversations and autonomous Hub
stories. It uses the real HomeHub, complete season roster, Social panel,
competition pool, ceremonies, eliminations, jury and finale. The Classic engine
controls the season. The social engine keeps its own history for the Hub stories
and resolves them without any model requests. Free-text AI chat is optional.

## Start on Windows

1. Stop the older Day 1 server with **Ctrl+C** in its PowerShell window.
2. In the existing repository folder, update `feature/live-mode` with
   `git pull --ff-only`. Run commands from that folder, not `C:\Users\georg`.
3. Double-click **Start-LIVE-Season.cmd** in the repository. It selects its own
   working directory and opens the browser. Keep its terminal open while playing.
4. In the normal Play menu choose **LIVE** to start a new local season with the Hub
   stories. If your active profile already has a season, use a separate test profile
   to try a fresh run.
5. To try the stories with zero model calls, leave AI chat unconnected. If you also
   want free-text chat, configure it separately in Settings.

The equivalent command, from the repository root, is:

```powershell
node scripts/run-live-mode-season.mjs --port 8768 --open
```

The URL is **http://127.0.0.1:8768/#/?menu=play**. Use this URL consistently so the
browser keeps the same save storage and local session cookie. The older
`run-live-mode-preview.mjs` command still starts the isolated Day 1 fixture.

For free-text chat with a running local llama.cpp model, add `--local-ai` to the
full-season command. This uses Qwen3-4B-Instruct-2507 on loopback port 18182 by
default. `BIG_EYE_LOCAL_MODEL` and `BIG_EYE_LOCAL_MODEL_PORT` select another running
local model. The same browser origin and data directory resume the same save and
chat session. The local option takes no API key and makes no paid provider calls.

The launcher requires the project's installed dependencies and a Node version
with `node:sqlite`; the user's Node 26 installation supports this. If dependencies
are missing, run `npm ci` once in the repository folder before launching.

### What to look for in the story pilot

The cast starts a confidence and an informal cooperation plan during the first
Social round. A private disclosure ties the two together. If the participants
remain in the game, look for a public argument on Day 2 and a change to the
cooperation plan on Day 3. Early exits can close a storyline. The main log shows
the public moments. Tap the **Hub story** row in the game log to see its
timeline, or choose **Stories** in the full log. **Social → My Pulse** also keeps
the individual threads. Reloading a social phase preserves its recorded scenes
and consequences.

The headless test uses the real season reducers and resolves a winner with the new
story policy enabled, scripted competition outcomes and zero network requests:

```powershell
npm test -- tests/season-simulation-headless.test.ts -t "resolves two connected house stories"
```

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

Use your own words in a LIVE conversation to request an action. The game checks
the request and shows the outcome from The Big Eye when the rules decide it.
Direct links to a specific action open its original Social card.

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
message and automatic speaker selection rotates through active members. A turn
that needs generated dialogue uses one provider request. Follow-ups the game can
answer from recorded evidence and group sponsorship requests use zero model
tokens. Both use the shared conversation allowance.

All original participants can remember the group exchange. This records what
was said, not automatic agreement with its claims. Only the responding NPC gets
their own immediate relationship reaction. Private chats remain separate, and
new members do not inherit earlier group messages or the participants' private
conversation history. Membership changes invalidate an in-flight reply to the
old audience.

Use the alliance conversation to discuss strategy or manage the selected group.
For example, ask who the group plans to vote out, or name the player you want to
invite. The Big Eye reports the strategy consultation and counts only eligible
voters toward its consensus. Bilateral pacts, private offers, personal vote
promises and delegated errands use private conversations.

A breach starts a dispute in the group's history. Members hear the action at
issue and can back one side, reserve judgment, or try to keep the group together.
Later nominations, Safety decisions and departures link back to that dispute
when they follow from it. When members support removal, the group can open the
normal removal proposal at a social window. The distinction between an account
of what happened and a decision about what to do next follows research on
[trust repair](https://www.annualreviews.org/content/journals/10.1146/annurev-orgpsych-032516-113147)
and [group conflict resolution](https://www.nobelprize.org/uploads/2018/06/ostrom_lecture.pdf#page=15).

In a private chat, ask a pact member to check with their partner about a group
of three. The two contestants decide independently. If both agree, the player
gets an alliance invitation in Incoming and still has to accept it. If someone
declines, the sponsoring contestant reports the result in that conversation.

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

On Windows, **Remember this key** saves an encrypted copy under the current Windows
user for the same browser session. The connection survives a preview restart and
new seasons. **Disconnect AI** removes the saved key. Without remembering, the
key stays in server memory until shutdown.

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

When AI access is unavailable, The Big Eye explains why and Social shows the
original action cards. The cards use the existing game costs and leave the
conversation history, relationships and commitments available. A daily limit
resets on the next game day. For a provider cooldown, use Refresh connection
after waiting. The season budget is saved across reloads and restarts.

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
7. Test with AI disconnected or its limit reached. Use the original Social
   cards, then reload and check that your game and conversation history return.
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

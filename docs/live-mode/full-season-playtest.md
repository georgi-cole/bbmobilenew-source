# Full-season LIVE playtest

This entry runs the ordinary game with LIVE conversations. It uses the real
HomeHub, complete season roster, Social panel, competition pool, ceremonies,
eliminations, jury and finale. The existing Classic engine controls the season;
the local AI gateway supplies character dialogue, limited initiatives and
validated relationship reactions.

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
- Open Social, select any active housemate and write freely. Chat is available in
  `social_1`, `social_2`, `final3` and `final3_decision`. Earlier conversation remains
  readable outside those windows.
- Ask about current nominees, protected players and earlier exchanges. Character
  context uses the current roster, known twin facts, personality and that NPC's
  permitted observations and memories.
- A housemate can start one conversation per game day. Its nonmodal invitation
  opens that housemate in the normal Social panel.
- Continue through the normal endgame and finale. Elimination/return rules,
  public events and jury behavior come from the normal game engine. An eliminated
  human cannot send new house chat while spectating.

LIVE uses Classic rules and pins weekends off for this season. Scheduled Cupid
and Vox expansions are disabled for this test; other ordinary Classic systems
remain in the existing engine. The full competition pool is used, with the usual
rotation and eligibility rules. This does not mean every minigame appears in a
single season.

## Conversation consequences

A reply can contain a small reaction toward the human: warmth, trust, respect or
suspicion. The client accepts it only for the matching season, day, phase,
participants and public decision context, and applies it at most once. The normal
strategy system can then use the changed relationships in later decisions.

A sentence in chat does not execute an alliance, promise, nomination, save or
vote. Use the existing game actions for those commitments. AI conversation is
connected to the social simulation, while formal game decisions remain under the
normal engine's rules. This local test is not a claim that every NPC decision is
made by an LLM.

## Save, reload and restart

Profiles retain their normal season save. Guest receives a separate local LIVE
checkpoint, including the game, Social, finale and challenge state. Return to
the Play menu and choose **Continue LIVE** after reloading.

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

When AI is unavailable, the conversation shows the reason and the ordinary game
simulation remains playable. Continue with the normal Social/game controls to
finish the season. A daily reply limit can recover on the next game day; a
provider cooldown can recover after waiting. Permanent season budget exhaustion
does not reset on a browser refresh or server restart.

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

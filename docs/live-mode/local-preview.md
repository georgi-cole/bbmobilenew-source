# Local LIVE Day 1 chat and gameplay playtest

This development harness exposes the completed LIVE prototype through a small
interactive browser screen. It executes the existing `LiveSeasonService` and
SQLite state transitions. It is not the production mobile UI or a deployed LIVE
season. Its primary screen is a free-text conversation with a selected contestant.
Real AI replies require an explicitly configured OpenAI API key; without one the
screen explains the missing connection and does not invent a substitute reply.

## Start

From the repository root, with the project's Node version and dependencies:

```bash
node scripts/run-live-mode-preview.mjs --port 8768
```

Open **http://127.0.0.1:8768/** in a browser that can reach the same local runtime.
The runner binds to loopback only. Its temporary SQLite database is separate from
real game saves and production accounts. Keep the runner alive while testing.

## Connect the first real conversation

Open **Свържи AI**, follow the official API key dashboard link, and paste a key
into the password field in the local preview. The field clears immediately. The
key is sent only to this loopback server and remains in its process memory for
the owning local browser session. It is not written to SQLite, a file, browser
storage, logs or a response. An explicitly set `OPENAI_API_KEY` is also supported
for a developer-controlled local run. Merely configuring the key does not make an
API call or verify billing; the first successful model response verifies access.

API billing is separate from ChatGPT billing. Create and fund an API account if
needed; this tool does not register accounts, purchase credit or enable automatic
recharges. Official guidance:

- [API quickstart](https://developers.openai.com/api/docs/quickstart)
- [Separate ChatGPT and API billing](https://help.openai.com/en/articles/9039756-managing-billing-for-chatgpt-and-the-api-platform)
- [Prepaid API billing](https://help.openai.com/en/articles/8264644-setting-up-and-managing-prepaid-api-billing)

Select Lia, Rae, Finn or another active NPC and write freely in Bulgarian or
English. Try asking about their background, challenging their stated strategy,
and following up on something they just told you. The server supplies the
selected NPC's authored biography, existing personality, own view of the human,
public game state and permitted memories/beliefs. Other NPCs' private plans,
ballots and conversations are not part of that prompt. Only that pair's recent
conversation is retained, with a bounded prompt that drops older dialogue first.

This first conversation test is **read-only for game rules**. It tests character,
continuity and response quality. A conversational promise does not create a
canonical protection commitment, nomination or vote. Use the explicit gameplay
buttons to apply those existing actions. Autonomous AI actions and durable
long-season conversation memory remain later backlog work.

## Cost and retry boundary

The provider is pinned to `gpt-5.4-mini-2026-03-17` through the OpenAI Responses
API, with no tools, `store: false`, no reasoning effort and at most 320 output
tokens. The published rates used here are USD 0.75 per million input tokens and
USD 4.50 per million output tokens. See the
[official model page](https://developers.openai.com/api/docs/models/gpt-5.4-mini).
The local estimate uses EUR 1.25 per USD as a conservative accounting assumption,
not an exchange-rate quotation. It does not measure a purchased season's cost.

Before each dispatch, the existing chat ledger reserves EUR 0.02. Reported usage
settles that reservation; a timeout or unknown usage retains the full hold. A
separate local ceiling of EUR 0.05 covers held and settled cost across all browser
owners, API keys and newly created preview seasons in the current server process.
New-season buttons and browser-cookie resets do not reset it. Up to six delivered
Day 1 replies per season are allowed across all
NPCs. The next request is refused if its reservation cannot fit; this can happen
before the six-reply allowance is used. There is no automatic top-up or retry.

These are local test controls, not an OpenAI account spending limit. Restarting
the temporary server creates a new local test budget; use the API account's own
settings for account-wide controls. Incomplete,
failed or stale responses never appear as fabricated successful NPC replies.
Charges are still recorded when gameplay advances before a response arrives.

No live provider call, response-quality evaluation, latency measurement or real
usage-cost measurement has been performed in this environment without API access.
Provider tests use a mocked HTTP transport and verify request/accounting behavior.

## Existing gameplay below the chat

Start with **Лиа е LOH**. Day 1 begins at the first social window, after the LOH
role has already been selected. Choose another contestant and try a compliment or
protection action, then close the window and continue to nominations. Play the
actual Rock–Paper–Scissors Safety competition using your own hand choices; advance
the other rounds with the displayed controls. Continue through the Safety
decision/replacement, second social window, eligible human vote, result reveal
and confirmation of the computed eviction.

The end-of-day controls archive Pulse and, if the human survives, reach Day 2
`week_start`. This is the current implemented stopping point. The next LOH
competition and next social window are not enabled. If the human is eliminated,
the prototype stops after the Day 1 wrap and archive.

The other starting scenarios let you try the human LOH choices or a human who
starts on the planned nomination path. These are fixed synthetic fixtures; the
game engine still resolves the actual competition, ballots and exit.

Refreshing the page resumes the same browser session while the runner remains
active. A new-run action creates a separate test season. Commands carry request
IDs and the last known revision; retries use the original command, so they cannot
repeat a reward, ballot or transition. If another tab advances the same season,
refresh to its current state before choosing another action.

## Local boundary

The screen labels the run as a local test. There is no store purchase or new Day 2
chat allowance. Public player views drive the controls; private ballots, plans,
canonical domain and reconstruction checkpoints are not sent to the browser.
The fixture identity is local test identity, not a verified production account.
Conversation history and the configured key are process-local and are lost when
the temporary runner stops.

The preview routes use a separate session cookie, request token, bounded JSON
bodies and loopback Host/Origin checks. They do not change the disabled production
request adapter or its verified-account policy. The static server serves only the
preview files and permitted public assets, never database or source paths.

## Verification recorded on 2026-12-12

- Dedicated Node LIVE suite: **421 tests in 26 files passed**, including 34 new
  preview/session/provider/context cases.
- Required `npm run check:pr` passed after the final code edit, including
  formatting, test hygiene, marketplace checks, zero-warning ESLint, TypeScript
  and **563 core regressions in 48 files**.
- Actual runner HTTP smoke passed in its own local process: HTML, script, style
  and permitted portraits/background return 200; source paths are not served;
  CSRF is required; malformed keys are rejected; an unconfigured chat returns the
  explicit unavailable state. This smoke made **zero provider calls**.
- Cloud Browser could not reach the workspace's isolated loopback listener
  (`ERR_CONNECTION_REFUSED`). No browser visual verification is claimed. This
  environment has no exposed development port, so the URL above must be opened
  from a machine where the runner has actually been started.
- Real AI access, Bulgarian/English reply quality, latency and measured provider
  spend remain unverified. No store build or production deployment was made.

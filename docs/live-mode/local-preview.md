# Local LIVE Day 1 chat and gameplay playtest

For the complete local season in the normal game, use
[Full-season LIVE playtest](full-season-playtest.md) and
`Start-LIVE-Season.cmd`. The runner documented below is the older isolated Day 1
fixture; it is retained for authority and dialogue regression checks.

This local playtest now composes the actual game presentation: the shared TV
cabinet, phase chips, HouseguestGrid, GameControlDock and Social panel shell. The
standalone technical dashboard has been removed. Open Social or tap a contestant
to reach the free-text conversation, then use Play to continue the implemented
Day 1 sequence. The screen opens normally without an API key; configuration is
inside the local Settings overlay. Real AI replies require an explicitly
configured Gemini or OpenAI API key, and an unavailable connection never produces a fake
reply.

This remains a separate development entry connected to `LiveSeasonService` and
SQLite. It does not mount the ordinary `App`, singleton game store or local
gameplay controllers. Reusing the real presentation is not a production mobile
LIVE release, a complete purchased season or a claim that every cinematic and
minigame presentation is already integrated.

## Start

From the repository root, with the project's Node version and dependencies:

```bash
node scripts/run-live-mode-preview.mjs --port 8768
```

Open **http://127.0.0.1:8768/** in a browser that can reach the same local runtime.
The runner binds to loopback only. Its temporary SQLite database is separate from
real game saves and production accounts. Keep the runner alive while testing.

## Connect the first real conversation

Open **More → Settings**, or **Настройки за AI** inside Social. Choose **Gemini**
for the free-tier playtest, or **OpenAI** for the existing provider. Follow the
selected provider's official API-key link and paste its key into the password field. There
is no key field on the main game screen or inside the conversation. The field
clears immediately on submission and when changing the provider. The
key is sent only to this loopback server and remains in its process memory for
the owning local browser session. It is not written to SQLite, a file, browser
storage, logs or a response. An explicitly set `OPENAI_API_KEY` is also supported
for a developer-controlled local run. Merely configuring the key does not make an
API call or verify billing; the first successful model response verifies access.

### Gemini free-tier setup

1. Open [Google AI Studio API keys](https://aistudio.google.com/api-keys). Review
   Google's onboarding terms and declarations yourself if this is your first use.
2. Create or select a project showing **Free Tier**. Keep it separate from any
   paid project. Leave **Set up billing**, prepaid credit and automatic recharge
   unused for this test.
3. If Google shows **Verification needed**, follow **Verify project → Verify
   device** on your phone. Project verification has a free path; buying credit
   is not required for it.
4. Create/copy that project's Gemini key, select Gemini in local Settings, and
   choose **Свържи AI**. Keep the key out of chat, Git, screenshots and logs.
5. Open Social, select an NPC and send a message to verify the connection.

The requested model is `gemini-3.1-flash-lite`. Google currently offers its text
input/output on eligible free-tier projects, subject to project quota and
availability. **The API key's project determines billing.** A key from a paid
project can incur charges; choosing Gemini in the preview does not make that
project free. The local adapter cannot verify the project's billing tier from
the key or force a free-only request. It never enables billing, changes models,
automatically retries, or switches to OpenAI when a quota is exhausted.

Official Gemini setup references:

- [API keys](https://aistudio.google.com/docs/api-key)
- [Free and paid tiers](https://aistudio.google.com/docs/billing)
- [Gemini 3.1 Flash-Lite pricing](https://aistudio.google.com/docs/pricing#gemini-3.1-flash-lite)
- [Project verification](https://aistudio.google.com/docs/verification)
- [Project rate limits](https://aistudio.google.com/docs/rate-limits)

### Optional OpenAI setup

The OpenAI option remains available. Its API billing is separate from ChatGPT
billing, and eligible subscriptions may have an API-credit benefit that must be
claimed. This preview does not register accounts, purchase credit or enable
automatic recharges. Official guidance:

- [API quickstart](https://developers.openai.com/api/docs/quickstart)
- [Separate ChatGPT and API billing](https://help.openai.com/en/articles/9039756-managing-billing-for-chatgpt-and-the-api-platform)
- [Prepaid API billing](https://help.openai.com/en/articles/8264644-setting-up-and-managing-prepaid-api-billing)

### What to try

Select Lia, Rae, Finn or another active NPC and write freely in Bulgarian or
English. Try asking about their background, challenging their stated strategy,
and following up on something they just told you. The server supplies the
selected NPC's authored biography and sex/pronouns, existing personality, own view
of the human, public game state and permitted memories/beliefs. The separately
rostered Lia and Ali are explicitly identified as twin sisters in this fixture;
this does not enable the hidden Twin Shock gameplay twist or grant nomination
immunity. Phase-specific rules distinguish a Safety win from an applied save,
replacement nominations from eviction targets, and a risky pawn from a guaranteed
safe contestant. Other NPCs' private plans, ballots and conversations are not
part of that prompt.

Only that pair's recent conversation is retained. Each new turn has server-owned
day/phase/revision metadata so earlier expectations do not override the current
state. The bounded prompt removes ancillary beliefs and event metadata before
older dialogue, preserves the newest complete exchange and reports any omitted
messages without inventing a summary. Visible memories include the event's actor
and targets. No extra summarization or repair model call is made.

The first user playtest confirmed a real Gemini conversation, but its third
reply misread an eviction-target/pawn proposal, missed Lia's family relationship
and misgendered Ali. The preceding four messages were all present; this failure
was not caused by history truncation. These context fixes require a new live
quality test. Passing prompt/transport tests alone does not establish that the
model now reacts convincingly. See [the review scenarios](chat-quality.md).

This first conversation test is **read-only for game rules**. It tests character,
continuity and response quality. A conversational promise does not create a
canonical protection commitment, nomination or vote. Use the explicit gameplay
buttons to apply those existing actions. Autonomous AI actions and durable
long-season conversation memory remain later backlog work.

## Cost and retry boundary

Both providers use fixed endpoints, no tools, a bounded prompt and at most 320
output tokens. OpenAI uses `gpt-5.4-mini-2026-03-17` through the Responses API
with `store: false` and no reasoning effort. Gemini uses
`gemini-3.1-flash-lite:generateContent` with minimal thinking and no returned
thought summaries. Gemini's token limit includes any thinking tokens, so a
truncated or empty result is incomplete and is not automatically continued.

The local estimate uses the selected provider's standard paid text rates even
when Gemini runs on a free project. This is a conservative test-budget estimate,
not an invoice or a claim that free-tier calls were charged.

| Provider              | Input USD / million tokens | Output USD / million tokens |
| --------------------- | -------------------------: | --------------------------: |
| OpenAI GPT-5.4 mini   |                       0.75 |                        4.50 |
| Gemini 3.1 Flash-Lite |                       0.25 |                        1.50 |

Gemini output accounting includes candidate and thinking tokens. Cached input is
counted at the full input rate conservatively. See the
[OpenAI model page](https://developers.openai.com/api/docs/models/gpt-5.4-mini) and
[Gemini pricing](https://aistudio.google.com/docs/pricing#gemini-3.1-flash-lite).
The local estimate uses EUR 1.25 per USD as a conservative accounting assumption,
not an exchange-rate quotation. It does not measure a purchased season's cost.

Before each dispatch, the existing chat ledger reserves EUR 0.02. Reported usage
settles that reservation; a timeout or unknown usage retains the full hold. A
separate local ceiling of EUR 0.05 covers held and settled cost across all browser
owners, providers, API keys and newly created preview seasons in the current server process.
Changing providers, new-season buttons and browser-cookie resets do not reset it. Up to six delivered
Day 1 replies per season are allowed across all
NPCs. The next request is refused if its reservation cannot fit; this can happen
before the six-reply allowance is used. There is no automatic top-up or retry.

Google documents received HTTP 4xx/5xx errors and blocked prompts without
candidates as unbilled. Successfully parsed Gemini errors and recognized prompt
blocks settle their reservation at zero while retaining the request receipt.
An unknown transport outcome, malformed response or missing required usage retains its hold. A quota error is shown
without an automatic retry or a paid fallback. A verification error directs the
user to Google AI Studio's free project verification.

These are local test controls, not a provider-account spending limit. Restarting
the temporary server creates a new local test budget; use the API account's own
settings for account-wide controls. Incomplete,
failed or stale responses never appear as fabricated successful NPC replies.
Charges are still recorded when gameplay advances before a response arrives.

No live provider call, response-quality evaluation, latency measurement or real
usage-cost measurement has been performed in this environment without API access.
Provider tests use a mocked HTTP transport and verify request/accounting behavior.

## Existing gameplay through the game controls

The default fixture starts with another contestant as LOH. Day 1 begins at the
first social window, after the LOH role has already been selected. Open Social,
choose another contestant and expand **Игрови действия** to try a compliment or
protection action. These actions work independently of the AI connection. Close
Social, press Play and confirm the end of the social window to continue to
nominations. The actual game decision modals handle human nominations, Safety
targets and ballots. Play the
actual Rock–Paper–Scissors Safety competition using your own hand choices; advance
the other rounds with the displayed controls. Continue through the Safety
decision/replacement, second social window, eligible human vote, result reveal
and confirmation of the computed eviction.

The end-of-day controls archive Pulse and, if the human survives, reach Day 2
`week_start`. This is the current implemented stopping point. The next LOH
competition and next social window are not enabled. If the human is eliminated,
the prototype stops after the Day 1 wrap and archive.

**More → Settings** also contains the new-run controls. The other starting
scenarios let you try the human LOH choices or a human who starts on the planned
nomination path; that fixture does not guarantee a human eviction. These are fixed
synthetic fixtures; the
game engine still resolves the actual competition, ballots and exit.

Refreshing the page resumes the same browser session while the runner remains
active. A new-run action creates a separate test season. Commands carry request
IDs and the last known revision; retries use the original command, so they cannot
repeat a reward, ballot or transition. If another tab advances the same season,
refresh to its current state before choosing another action.

## Local boundary

Settings and the Home information sheet identify the local test. There is no store purchase or new Day 2
chat allowance. Public player views drive the controls; private ballots, plans,
canonical domain and reconstruction checkpoints are not sent to the browser.
The fixture identity is local test identity, not a verified production account.
Conversation history and the configured key are process-local and are lost when
the temporary runner stops.

An isolated presentation store projects only the public server envelope. Normal
gameplay actions and thunks dispatched by shared components are inert; only an
acknowledged envelope replacement changes the projection. No ordinary game
reducers, persistence subscriber, authentication flow or automatic game advance
are installed. LIVE hides inferred relationship/mood readings because the public
DTO does not yet expose those values. The shared normal Social behavior remains
unchanged.

The preview routes use a separate session cookie, request token, bounded JSON
bodies and loopback Host/Origin checks. They do not change the disabled production
request adapter or its verified-account policy. The static server serves only
emitted client files and permitted public media, never database or source paths.
The isolated Vite build disables environment-file loading and environment-prefix
injection, source maps and the normal Vite config. An import guard rejects runtime
server/scripts/Node imports and the ordinary App/main/store. The normal production
build entry is unchanged.

## Shared-game UI verification recorded on 2026-12-12

- Dedicated Node LIVE suite: **422 tests in 27 files passed**, including the
  bidirectional browser/server public DTO contract.
- Preview browser component/client suite: **37 tests in four files passed**.
  Real game components mount without the ordinary singleton store or ambient
  network requests. Checks cover portrait-selected chat, Settings-only key entry,
  explicit Play confirmation, acknowledged resource updates, closed windows,
  exact-body retries and stale same/old-season response guards.
- Existing normal Social/PlayerCard regressions: **114 passed**. Existing TV
  regressions after the shared cabinet extraction: **116 passed**.
- Required `npm run check:pr` passed after the final code edit, including
  formatting, test hygiene, marketplace checks, zero-warning ESLint, TypeScript
  and **563 core regressions in 48 files**. No dependencies changed.
- Launcher tests: **12 passed**. The actual isolated React client build and
  **30 same-process HTTP checks** passed for emitted HTML/JS/CSS, background
  assets, actual dock/badge/portrait media, the public session, explicit
  unconfigured chat, invalid-key rejection and Host/Origin/CSRF checks. Ordinary
  source files, databases, metadata and the removed harness assets return 404.
  This smoke made **zero provider calls**.
- Cloud Browser cannot reach the workspace's isolated loopback listener
  (`ERR_CONNECTION_REFUSED` in the earlier attempt). No browser visual verification
  is claimed. The URL above must be opened from the machine where the runner has
  actually been started.
- Real AI access, Bulgarian/English reply quality, latency and measured provider
  spend remain unverified. No store build or production deployment was made.

## Gemini increment verification recorded on 2026-12-13

- Provider bridge: **41 tests passed**, covering both providers, credential
  containment, thinking-token accounting, known and unknown failures, quota
  recovery, shared budget/reply limits and replay behavior. Transport is mocked.
- Preview client and App: **23 tests passed**, including provider selection,
  Gemini submission, cleared key drafts and quota handling without automatic
  retry or paid-provider fallback.
- Public session and browser/server DTO integration: **13 tests passed**.
- The actual isolated client and backend builds plus **17 same-process HTTP
  checks passed**. The built UI contains the Gemini selector; real configuration
  routes preserve session state, support legacy OpenAI configuration, enforce
  Origin/CSRF checks and keep credentials out of responses. No chat request was
  dispatched: **zero real provider calls**.
- Google account onboarding, any required free-project verification and the first
  real NPC reply still need to be completed. These checks do not establish free
  quota eligibility, reply quality, latency or actual provider cost.

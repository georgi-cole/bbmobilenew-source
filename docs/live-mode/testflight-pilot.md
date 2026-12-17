# Private LIVE playtest on iPhone

Start or resume Classic from Play. In the internal iOS build, sign in with an
approved player account and select your profile to use live conversations alongside
the scripted Social actions. The server verifies the account and supplies its Gemini
credential across seasons. The desktop preview's Settings offer local AI setup when
the server runs without a managed key.

## Hosted service

The original game's Supabase project hosts the `live-season` Edge Function. Apply
the Live chat migration before deploying. It creates private storage for the
season, replies, and shared spending ledger. Its database functions are
available to the Edge Function's service role.

Set `BIG_EYE_LIVE_GEMINI_KEY` to the original game's dedicated Gemini key in the
project's Edge Function secrets. Add approved Supabase account IDs to
`big_eye_live.testers`. The function verifies the actual app account on each
request. The iPhone app uses its normal sign-in.

Bundle with `node scripts/build-live-season-edge.mjs <output-directory>` and deploy
the resulting `index.mjs` as `live-season`. Disable gateway JWT verification for
this function so its own account verification can accept the project's current
token signing configuration. An unauthenticated request to
`/functions/v1/live-season/access` should return HTTP 401 with
`tester_access_required`. Verify access with an approved account as well.

## Standalone Node service

Use Node 22.13+ and run `npm ci` followed by
`node scripts/run-live-mode-pilot.mjs` from the same commit as the iOS build. Run one
instance behind an HTTPS reverse proxy. Mount the data directory on persistent storage
to retain chat history, idempotency receipts and budget counters across restarts.

| Server environment variable             | Value                                                                              |
| --------------------------------------- | ---------------------------------------------------------------------------------- |
| `BIG_EYE_LIVE_PUBLIC_ORIGIN`            | HTTPS origin through which the iPhone can reach the service                        |
| `BIG_EYE_LIVE_DATA_DIR`                 | Absolute private path on the persistent volume                                     |
| `BIG_EYE_LIVE_GEMINI_KEY`               | Gemini API key from the host's secret store. Use a key dedicated to this playtest. |
| `BIG_EYE_LIVE_SUPABASE_URL`             | Same Supabase project as the iOS build                                             |
| `BIG_EYE_LIVE_SUPABASE_PUBLISHABLE_KEY` | Supabase publishable key                                                           |
| `BIG_EYE_LIVE_TESTER_IDS`               | Comma-separated Supabase Auth user IDs for approved testers                        |
| `BIG_EYE_LIVE_BIND`                     | Listen address, defaults to `127.0.0.1`                                            |
| `PORT`                                  | Internal listen port, defaults to `8769`                                           |

`GET /live-season/access` returns HTTP 401 without a player session and HTTP 200
for an approved signed-in tester. The service keeps budget and request limits, and
disables the managed connection after a rejected credential until the service is
restarted. Set provider-level restrictions and spending controls for the pilot key.
Treat the persistent directory as private player data.

## TestFlight

The workflow uses the app's Supabase project URL by default. For the standalone
Node service, set the Actions variable `LIVE_SEASON_PILOT_ORIGIN` to its public
HTTPS origin. Run **Build TestFlight and Google Play apps** on a
`release/testflight-*` branch with platform `ios` and **live_pilot** enabled.
The workflow checks the backend access response before signing, and only the
public origin goes into the app. Xcode uploads it as TestFlight Internal Only
for the internal test group.

This playtest runs the game on the phone. The backend stores chat and AI accounting
and sends dialogue and the game context needed for each reply to Gemini.
Production LIVE purchase entitlements and server authority are
separate release work.

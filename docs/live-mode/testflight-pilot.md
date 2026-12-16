# Private LIVE playtest on iPhone

The internal iOS build uses the regular player account for LIVE access. Start a LIVE
season from Play after signing in and selecting a profile to save the season. The
server verifies the account against the tester list and uses its Gemini credential
automatically across seasons. AI connection setup
is available in the desktop preview's Settings when running it without a managed key.

## Service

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

Set the repository Actions variable `LIVE_SEASON_PILOT_ORIGIN` to the public
HTTPS origin. Run **Build TestFlight and Google Play apps** on a
`release/testflight-*` branch with platform `ios` and **live_pilot** enabled.
The workflow checks the backend access response before signing, and only the
public origin goes into the app. Xcode uploads it as TestFlight Internal Only
for the internal test group.

This playtest runs the game on the phone. The backend stores chat and AI accounting
and sends dialogue and the game context needed for each reply to Gemini.
Production LIVE purchase entitlements and server authority are
separate release work.

# Publish game content

Edit the content in `bbmobilenew-source`, open a review PR, and merge it once
**Validate content revisions** passes. **Publish game content** publishes the
reviewed JSON and media to the GitHub Pages site. It uses the existing
`PAGES_DEPLOY_TOKEN`. For recovery, run **Publish game content** on `main` from
GitHub Actions.

| Content                                                                 | Source                                                                                    | When an installed app sees an update                             |
| ----------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| Broadcasts, supported game and social settings, and Confessional tuning | `public/config/live-config.json`                                                          | Launch, foreground, and periodic refresh                         |
| Simulated weather and bulletins                                         | `public/config/weather-config.json` and `public/config/weather-bank.json`                 | The next weather refresh                                         |
| Credits cards and video                                                 | `public/config/credits.json` and `public/assets/credits/big-eye-cinematic-background.mp4` | The next visit to Credits on a build with the manifest loader    |
| After the Eye                                                           | `public/config/afterTheEyeOutcomes.json`                                                  | The next new issue generated on a build with the manifest loader |
| Don't Go Over questions                                                 | `content/cwgo.json`                                                                       | The next competition on a build with the manifest loader         |
| Online minigame rotation                                                | `content/online-minigames.json` and `content/online-minigames/*/index.html`               | A new eligible competition after the catalog refreshes           |

Remote Manager and the individual manager screens publish into the source repo.
The workflow maintains the existing `config/` URLs for distributed builds. The
new loader reads `content/manifest.json` and downloads only the revisions it
needs. Each path includes the SHA-256 of its bytes. The workflow keeps previous
revisions online. To roll back, revert the affected content in the source repo
and merge the revert. The workflow publishes the earlier revision again.

The game can use a validated cached JSON revision offline, then falls back to its
bundled data. A Don't Go Over competition keeps the bank it started with. Credits
play the hosted video on first use and have an offline scene with the card copy.
The video is delivered as media and uses the existing playback timeout.

## Online minigames

The catalog has `onlineChance: 0.5`. When there are eligible
entries, the chance applies to the online pool as a whole. Scheduled games,
practice and Final 3 use their existing selection. An unavailable online game
restarts the same competition with the bundled game it would otherwise have used.
Set `onlineChance` to `0` to disable new online picks.

A catalog entry specifies `id` (lowercase, hyphen-separated), `title`,
`description`, `instructions`, `category` (`arcade`, `endurance`, `logic`,
or `trivia`) and `timeLimitMs` (5,000 to 300,000). Put its self-contained
HTML file at `content/online-minigames/<id>/index.html`. The publisher assigns
its immutable revision and publishes it as plain text to GitHub Pages. Use
inline scripts and styles and embedded assets, up to 2 MiB per game. The
sandbox blocks external asset loads and fetch requests. The game receives
no account data or native API access.

Version 2 of the catalog adds `minPlayers`, `maxPlayers` (4–16), `mode`
(`score` or `standings`) and, for standings, `roundCount` (1–32 or `opponents`
for roster length minus one). The selection uses the actual eligible contestants,
not the house population. Older builds that only support schema 1 reject schema 2
and continue using bundled games. Release the compatible app host once before
relying on future content-only updates.

The HTML listens for `big-eye:minigame:start` from `window.parent` before
sending `big-eye:minigame:ready` via `postMessage`. The start message provides
the numeric `seed` and `timeLimitMs`. The HTML then sends
`{ type: 'big-eye:minigame:complete', score }` with a finite score from 0 to 100
in score mode. The host owns AI scores, results and the winner for those games.

In standings mode, the handshake also contains `participants` (each `{id, name,
isHuman}`), `humanId`, `targetPriorities` (actor ID to target ID to shared
strategic preference), and a seeded `tieOrder` of the participant IDs. No raw
relationship records, avatar paths, profile or account data are provided. The
frame locks independent AI decisions before the human decision and resolves the
same public rules for all contestants. It reports exactly one row per participant:

```js
{ type: 'big-eye:minigame:complete', results: [
  { id: 'contestant-id', score: 12, tiebreaker: 3, roundScores: [5, 4, 3] }
] }
```

The host rejects malformed, missing, duplicate or unknown rows, mismatched round
counts, non-integer/negative values and totals that differ from the sum of round
scores. It determines the full authoritative standings by score, then game-specific
tiebreaker (higher is better), then round scores from latest to earliest, then
the independent precommitted tie draw. The same receipt drives the results,
retry eligibility, and campaign ranking. Never use timing, identity, animation,
or hidden current-round decisions as a strategy or score input.

For development builds, set `VITE_ONLINE_MINIGAMES=true` to exercise the published
catalog during the season. The dev-only Minigame Lab also lists the published games
after choosing **Load GitHub games** (or opening `#/minigame-lab?online=1`)
and clamps preview player count to each game's supported bracket.
This avoids having to wait for a random competition when testing an update.

| Online game        | Contestants | Scored rounds       | First tiebreaker               |
| ------------------ | ----------- | ------------------- | ------------------------------ |
| Splashback         | 10–16       | 8                   | Blocks                         |
| Nothing to Declare | 7–9         | Contestants minus 1 | Own successfully shipped value |
| Glass Bloom        | 4–6         | 9                   | Captured Eye emblems           |

The mobile build stages the runtime assets approved in
`scripts/lib/mobile-cinematic-assets.mjs` and reports the uncompressed web size
by directory. The budget applies before Capacitor builds the native packages.
Use the store consoles to compare device download and install sizes.

For a local publication check, run these commands:

```sh
node scripts/prepare-game-content.mjs --check
node --test "content/online-minigames/*/rules.test.mjs"
npx vitest run tests/unit/gameContent
node --test scripts/content-publish-workflow.test.mjs scripts/mobile-cinematic-assets.test.mjs
npm run build:mobile
```

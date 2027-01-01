# Credits screen

The production screen plays silent, pre-rendered H.264 cuts of the same Three.js
city. Narrow frames use `big-eye-cinematic-background.mp4` (720 × 1280). Wide
game frames use `big-eye-cinematic-background-landscape.mp4` (1280 × 720).
Both assets live in `public/assets/credits/` and are published alongside the
other versioned game content.

Editable credit cards and timing live in `public/config/credits.json`. The React
text overlay follows the video's playback clock, and the separately replaceable
music source is configured in `src/cinematic/config/cinematicConfig.ts`.

Render the backgrounds again after changing the cinematic imagery. Credit copy
and music changes use the existing videos.

```sh
npm run cinematic:render-background
npx remotion render src/remotion/index.ts BigEyeCinematicBackgroundLandscape public/assets/credits/big-eye-cinematic-background-landscape.mp4 --codec=h264 --pixel-format=yuv420p --color-space=bt709
```

Update the matching poster and media-manifest metadata after a new render.
When playback is unavailable, wide frames display a still from the landscape cut
behind the live credits.

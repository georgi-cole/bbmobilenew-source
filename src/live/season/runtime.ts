/** A build-time opt-in AND loopback origin are required. Store builds never enable this. */
export const isLiveSeasonRuntime =
  import.meta.env.VITE_LIVE_SEASON_LOCAL === 'true' &&
  typeof window !== 'undefined' &&
  ['127.0.0.1', 'localhost', '[::1]'].includes(window.location.hostname)

export const isLocalLiveSeasonRuntime = isLiveSeasonRuntime

import { liveSeasonPilotOrigin } from './pilotTransport'

/** The desktop preview retains its loopback restriction. */
export const isLocalLiveSeasonRuntime =
  import.meta.env.VITE_LIVE_SEASON_LOCAL === 'true' &&
  typeof window !== 'undefined' &&
  ['127.0.0.1', 'localhost', '[::1]'].includes(window.location.hostname)

export const isLiveSeasonRuntime = isLocalLiveSeasonRuntime || Boolean(liveSeasonPilotOrigin)

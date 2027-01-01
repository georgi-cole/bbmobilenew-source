import { liveSeasonPilotOrigin } from './pilotTransport'
import { isLocalLiveSeasonRuntime } from './runtime'

export const isLiveConsentPreview =
  import.meta.env.DEV &&
  import.meta.env.VITE_LIVE_CONSENT_PREVIEW === true &&
  isLocalLiveSeasonRuntime

export const usesLiveChatConsent = () => Boolean(liveSeasonPilotOrigin) || isLiveConsentPreview

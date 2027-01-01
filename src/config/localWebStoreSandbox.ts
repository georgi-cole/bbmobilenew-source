import { Capacitor } from '@capacitor/core'

export const LOCAL_WEB_STORE_SANDBOX =
  import.meta.env.DEV &&
  import.meta.env.VITE_LOCAL_WEB_STORE_SANDBOX === 'true' &&
  !Capacitor.isNativePlatform() &&
  typeof window !== 'undefined' &&
  ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname)

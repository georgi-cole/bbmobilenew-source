import { Capacitor, registerPlugin } from '@capacitor/core'

interface InteractionFeedbackPlugin {
  lightImpact(): Promise<void>
}

const InteractionFeedback = registerPlugin<InteractionFeedbackPlugin>('InteractionFeedback')

/** Acknowledgement of meaningful player decisions, never every navigation tap.
 * Older native builds and browsers may lack this bridge; failure is a no-op.
 */
export function playDecisionHaptic(enabled: boolean): void {
  if (!enabled) return
  try {
    if (Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('InteractionFeedback')) {
      void InteractionFeedback.lightImpact().catch(() => undefined)
    } else if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(12)
    }
  } catch {
    // Haptics are optional, not part of the decision transaction.
  }
}

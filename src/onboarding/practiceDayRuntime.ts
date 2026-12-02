export const PRACTICE_DAY_PATH = '/how-to-play/tutorial'
export const PRACTICE_DAY_QUERY = 'practice-day'
export const PRACTICE_DAY_EXIT = 'the-big-eye:practice-day-exit'

export function exitPracticeDay(): void {
  window.parent.postMessage(PRACTICE_DAY_EXIT, '*')
}

// Only the embedded game's document uses the practice runtime. Its parent
// keeps its own router and store, including any unsaved Guest season.
export const isPracticeDayRuntime =
  typeof window !== 'undefined' &&
  window.parent !== window &&
  new URLSearchParams(window.location.search).get(PRACTICE_DAY_QUERY) === '1'

const DISPLAY_INSETS = [
  '--safe-area-inset-top',
  '--safe-area-inset-right',
  '--safe-area-inset-bottom',
  '--safe-area-inset-left',
  '--app-safe-area-top-fallback',
]
const DISPLAY_CLASSES = [
  'is-standalone',
  'is-capacitor',
  'is-capacitor-ios',
  'is-capacitor-android',
  'is-native-status-bar-hidden',
]

export function inheritPracticeDayDisplay(): (() => void) | undefined {
  const host = window.parent
  let hostRoot: HTMLElement
  try {
    hostRoot = host.document.documentElement
  } catch {
    // An external embed cannot read the host's display metrics.
    return undefined
  }
  const root = document.documentElement
  function syncDisplay() {
    const style = host.getComputedStyle(hostRoot)
    for (const inset of DISPLAY_INSETS) root.style.setProperty(inset, style.getPropertyValue(inset))
    for (const className of DISPLAY_CLASSES) {
      root.classList.toggle(className, hostRoot.classList.contains(className))
    }
    window.dispatchEvent(new Event('resize'))
  }

  // The host updates these metrics when its native safe area or viewport changes.
  syncDisplay()
  host.addEventListener('resize', syncDisplay)
  return () => host.removeEventListener('resize', syncDisplay)
}

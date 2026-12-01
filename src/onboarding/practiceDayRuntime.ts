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

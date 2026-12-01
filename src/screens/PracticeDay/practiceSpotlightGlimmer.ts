const IDLE_MS = 3000
const GLIMMER_MS = 540
const INPUT_EVENTS = ['pointerdown', 'keydown', 'click', 'scroll'] as const

export function startPracticeSpotlightGlimmer(
  target: HTMLElement,
  choices: boolean,
  tipTarget: HTMLElement | null
): () => void {
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
  let timer: number
  let animations: Animation[] = []

  function stopAnimations() {
    animations.forEach((animation) => animation.cancel())
    animations = []
  }

  function startIdleTimer() {
    window.clearTimeout(timer)
    if (!document.hidden && !reducedMotion.matches) {
      timer = window.setTimeout(glimmer, IDLE_MS)
    }
  }

  function glimmer() {
    if (document.hidden || reducedMotion.matches || !target.isConnected) return
    stopAnimations()
    const buttons = choices
      ? Array.from(
          target.querySelectorAll<HTMLElement>('button:enabled:not([aria-disabled="true"])')
        )
      : [target]
    if (tipTarget) buttons.push(tipTarget)

    for (const button of buttons) {
      const highlight = button.matches('.dock-hit-area--play')
        ? (button.parentElement?.querySelector<HTMLElement>('.game-control-dock__play-face') ??
          button)
        : button
      const bounds = highlight.getBoundingClientRect()
      if (
        bounds.width === 0 ||
        bounds.height === 0 ||
        bounds.bottom <= 0 ||
        bounds.top >= window.innerHeight
      )
        continue
      animations.push(
        highlight.animate(
          [
            { offset: 0 },
            {
              offset: 0.4,
              outlineColor: '#fff2ca',
              boxShadow: '0 0 15px 3px #ffd98c99, inset 0 0 8px #fff2ca30',
            },
            { offset: 1 },
          ],
          { duration: GLIMMER_MS, easing: 'ease-out' }
        )
      )
    }
    startIdleTimer()
  }

  function handleVisibilityOrMotionChange() {
    if (document.hidden || reducedMotion.matches) stopAnimations()
    startIdleTimer()
  }

  glimmer()
  INPUT_EVENTS.forEach((event) =>
    document.addEventListener(event, startIdleTimer, { capture: true, passive: true })
  )
  document.addEventListener('visibilitychange', handleVisibilityOrMotionChange)
  reducedMotion.addEventListener('change', handleVisibilityOrMotionChange)

  return () => {
    window.clearTimeout(timer)
    stopAnimations()
    INPUT_EVENTS.forEach((event) => document.removeEventListener(event, startIdleTimer, true))
    document.removeEventListener('visibilitychange', handleVisibilityOrMotionChange)
    reducedMotion.removeEventListener('change', handleVisibilityOrMotionChange)
  }
}

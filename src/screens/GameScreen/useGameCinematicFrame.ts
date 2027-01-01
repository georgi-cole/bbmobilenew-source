import { useLayoutEffect, type RefObject } from 'react'

const frameProperties = {
  width: '--game-cinematic-width',
  height: '--game-cinematic-height',
  top: '--game-cinematic-top',
  left: '--game-cinematic-left',
} as const

export function useGameCinematicFrame(ref: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const frame = ref.current
    if (!frame) return
    const root = document.documentElement
    let hasPublishedFrame = false

    function clear() {
      if (!hasPublishedFrame) return
      delete root.dataset.gameCinematicFrame
      Object.values(frameProperties).forEach((property) => root.style.removeProperty(property))
      hasPublishedFrame = false
    }

    function measure() {
      if (!frame?.closest('.app-shell--wide-game')) return clear()
      const bounds = frame.getBoundingClientRect()
      if (bounds.height === 0 || bounds.width < bounds.height * 1.25) return clear()
      for (const key of Object.keys(frameProperties) as (keyof typeof frameProperties)[]) {
        root.style.setProperty(frameProperties[key], bounds[key] + 'px')
      }
      root.dataset.gameCinematicFrame = 'landscape'
      hasPublishedFrame = true
    }

    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
    observer?.observe(frame)
    window.addEventListener('resize', measure)
    measure()

    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', measure)
      clear()
    }
  }, [ref])
}

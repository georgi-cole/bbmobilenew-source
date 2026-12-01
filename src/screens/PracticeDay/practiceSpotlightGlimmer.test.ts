import { afterEach, describe, expect, it, vi } from 'vitest'
import { startPracticeSpotlightGlimmer } from './practiceSpotlightGlimmer'

function animationTarget(element: HTMLElement) {
  const cancel = vi.fn()
  vi.spyOn(element, 'getBoundingClientRect').mockReturnValue(new DOMRect(5, 5, 25, 30))
  const animate = vi.fn(() => ({ cancel }))
  Object.defineProperty(element, 'animate', { value: animate })
  return { animate, cancel }
}

function mockMotionPreference(matches: boolean) {
  const preference = Object.assign(new EventTarget(), { matches })
  vi.stubGlobal('matchMedia', () => preference)
  return preference
}

afterEach(() => {
  document.body.replaceChildren()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('practice spotlight glimmer', () => {
  it('glimmers immediately, repeats after three idle seconds, and restarts the wait after input', () => {
    vi.useFakeTimers()
    mockMotionPreference(false)
    const toolbar = document.createElement('div')
    const face = document.createElement('span')
    face.className = 'game-control-dock__play-face'
    const play = document.createElement('button')
    play.className = 'dock-hit-area--play'
    toolbar.append(face, play)
    document.body.append(toolbar)
    const { animate, cancel } = animationTarget(face)
    const stop = startPracticeSpotlightGlimmer(play, false, null)

    expect(animate).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(2999)
    expect(animate).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(1)
    expect(animate).toHaveBeenCalledTimes(2)

    vi.advanceTimersByTime(2000)
    document.dispatchEvent(new Event('pointerdown'))
    vi.advanceTimersByTime(2999)
    expect(animate).toHaveBeenCalledTimes(2)
    vi.advanceTimersByTime(1)
    expect(animate).toHaveBeenCalledTimes(3)

    stop()
    expect(cancel).toHaveBeenCalledTimes(3)
    vi.advanceTimersByTime(6000)
    expect(animate).toHaveBeenCalledTimes(3)
  })

  it('leaves the outline steady while reduced motion is enabled', () => {
    vi.useFakeTimers()
    const preference = mockMotionPreference(false)
    const button = document.createElement('button')
    document.body.append(button)
    const { animate, cancel } = animationTarget(button)
    const stop = startPracticeSpotlightGlimmer(button, false, null)

    preference.matches = true
    preference.dispatchEvent(new Event('change'))
    vi.advanceTimersByTime(6000)
    expect(animate).toHaveBeenCalledTimes(1)
    expect(cancel).toHaveBeenCalledTimes(1)

    stop()
  })
})

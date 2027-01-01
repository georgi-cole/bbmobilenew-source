import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent } from '@testing-library/dom'
import { installButtonFeedback } from './buttonFeedback'

function mockAnimation(element: HTMLElement) {
  const animate = vi.fn((_frames: Keyframe[], _options: KeyframeAnimationOptions) => ({
    cancel: vi.fn(),
    onfinish: null as (() => void) | null,
  }))
  Object.defineProperty(element, 'animate', { value: animate, configurable: true })
  return animate
}

describe('shared button feedback', () => {
  let dispose: () => void
  let settings = { animations: true, reduceMotion: false }
  const button = () => document.querySelector<HTMLButtonElement>('#button')!

  beforeEach(() => {
    settings = { animations: true, reduceMotion: false }
    document.body.innerHTML = '<button id="button"><span>Continue</span></button>'
    dispose = installButtonFeedback(document, () => settings)
  })
  afterEach(() => {
    dispose()
    document.documentElement.removeAttribute('data-visual-freeze')
    document.body.innerHTML = ''
  })

  it('brightens immediately and acknowledges activation without delaying or duplicating the handler', () => {
    const animate = mockAnimation(button())
    const handler = vi.fn()
    button().addEventListener('click', handler)
    fireEvent.pointerDown(button().firstElementChild!, { button: 0, pointerId: 1, isPrimary: true })
    expect(animate).toHaveBeenCalledTimes(1)
    expect(animate.mock.calls[0][0]).toEqual([
      { filter: 'brightness(1)' },
      { filter: 'brightness(1.12)' },
    ])
    fireEvent.pointerUp(button(), { button: 0, pointerId: 1 })
    expect(animate.mock.results[0].value.cancel).toHaveBeenCalledOnce()
    fireEvent.click(button())
    expect(handler).toHaveBeenCalledOnce()
    expect(animate).toHaveBeenCalledTimes(2)
    expect(animate.mock.calls[1][0]).toContainEqual({
      scale: '0.97',
      filter: 'brightness(1.12)',
      offset: 0.32,
    })
    expect(animate.mock.calls[1][1]).toMatchObject({ duration: 180, composite: 'add' })
  })

  it('renders the accent on a dock icon without transforming the hit area', () => {
    document.body.innerHTML =
      '<div><span class="icon"></span><button id="button" data-press-feedback="accent" data-press-feedback-target=".icon">Play</button></div>'
    const icon = document.querySelector<HTMLElement>('.icon')!
    const animate = mockAnimation(icon)
    const hit = mockAnimation(button())
    fireEvent.click(button())
    expect(hit).not.toHaveBeenCalled()
    expect(animate.mock.calls[0][0]).toContainEqual({
      scale: '0.97',
      filter: 'brightness(1.22)',
      offset: 0.32,
    })
  })

  it('skips disabled, busy, opt-out and active minigame controls', () => {
    const animate = mockAnimation(button())
    button().disabled = true
    fireEvent.click(button())
    button().disabled = false
    button().setAttribute('aria-disabled', 'true')
    fireEvent.click(button())
    button().removeAttribute('aria-disabled')
    button().setAttribute('aria-busy', 'true')
    fireEvent.click(button())
    button().removeAttribute('aria-busy')
    button().dataset.pressFeedback = 'off'
    fireEvent.click(button())
    delete button().dataset.pressFeedback
    const game = document.createElement('div')
    game.className = 'minigame-host-playing'
    document.body.append(game)
    game.append(button())
    fireEvent.click(button())
    document.body.append(button())
    fireEvent.click(button())
    expect(animate).not.toHaveBeenCalled()
  })

  it('uses a steady brightness acknowledgement instead of movement with reduced motion or disabled animations', () => {
    const animate = mockAnimation(button())
    settings.reduceMotion = true
    fireEvent.click(button())
    settings.reduceMotion = false
    settings.animations = false
    fireEvent.click(button())
    for (const [frames, options] of animate.mock.calls) {
      expect(frames).toEqual([{ filter: 'brightness(1.12)' }, { filter: 'brightness(1.12)' }])
      expect(options).toMatchObject({ duration: 100 })
    }
  })

  it('clears held feedback on cancelled gestures and handles keyboard activation', () => {
    const animate = mockAnimation(button())
    fireEvent.pointerDown(button(), { button: 0, pointerId: 4, isPrimary: true })
    fireEvent.pointerCancel(button(), { pointerId: 4 })
    expect(animate.mock.results[0].value.cancel).toHaveBeenCalledOnce()
    fireEvent.keyDown(button(), { key: 'Enter' })
    fireEvent.click(button(), { detail: 0 })
    fireEvent.keyUp(button(), { key: 'Enter' })
    expect(animate).toHaveBeenCalledTimes(3)
    // The click acknowledgement is allowed to finish after keyup.
    expect(animate.mock.results[2].value.cancel).not.toHaveBeenCalled()
    animate.mock.results[2].value.onfinish?.()
    expect(animate.mock.results[2].value.cancel).toHaveBeenCalledOnce()
  })

  it('respects visual QA freeze and releases all listeners on teardown', () => {
    const animate = mockAnimation(button())
    document.documentElement.setAttribute('data-visual-freeze', 'true')
    fireEvent.click(button())
    document.documentElement.removeAttribute('data-visual-freeze')
    dispose()
    fireEvent.click(button())
    expect(animate).not.toHaveBeenCalled()
  })
})

/** Shared, non-blocking press feedback for the existing game UI.
 * Nothing here dispatches, prevents, or delays a player action. The button's
 * artwork, layout transforms, focus and selected/disabled states remain owned
 * by its component. Competition input surfaces retain their own feedback.
 */
const CONTROL =
  'button, [role="button"], [role="tab"], [role="menuitem"], a[href], input[type="button"], input[type="submit"], input[type="reset"]'
const EXCLUDED =
  '[data-press-feedback="off"], .minigame-host-playing, [inert], [aria-disabled="true"], [aria-busy="true"]'
const ACCENT = '.game-btn--primary_large, .game-button--primary, [data-press-feedback="accent"]'

interface FeedbackPreferences {
  animations: boolean
  reduceMotion: boolean
}

export function installButtonFeedback(doc: Document, preferences: () => FeedbackPreferences) {
  const win = doc.defaultView
  if (!win) return () => undefined
  const motion = win.matchMedia?.('(prefers-reduced-motion: reduce)')
  const running = new Map<HTMLElement, Animation>()
  let pointer: { id: number; control: HTMLElement; visual: HTMLElement } | undefined
  let keyboard: { control: HTMLElement; visual: HTMLElement } | undefined

  function feedbackControl(target: EventTarget | null): HTMLElement | null {
    if (!(target instanceof Element)) return null
    const control = target.closest<HTMLElement>(CONTROL)
    if (!control || control.matches(':disabled') || control.closest(EXCLUDED)) return null
    // Legacy games can portal their boards directly to body. Never apply the
    // generic press effect to those timing/drag targets during a competition.
    if (
      !control.closest('.minigame-host, .minigame-rules-overlay') &&
      doc.querySelector('.minigame-host-playing')
    )
      return null
    return control
  }

  function visualTarget(control: HTMLElement) {
    // The control dock uses transparent buttons over separate painted icons.
    // Animate the icon, not the invisible hit area or its positioning transform.
    const selector = control.dataset.pressFeedbackTarget
    return (selector && control.parentElement?.querySelector<HTMLElement>(selector)) || control
  }

  function stop(visual: HTMLElement) {
    const previous = running.get(visual)
    running.delete(visual)
    previous?.cancel()
  }

  function animate(control: HTMLElement, held: boolean) {
    const visual = visualTarget(control)
    stop(visual)
    if (
      doc.documentElement.hasAttribute('data-visual-freeze') ||
      typeof visual.animate !== 'function'
    )
      return visual
    const settings = preferences()
    const reduced = !settings.animations || settings.reduceMotion || motion?.matches
    const brightness = control.matches(ACCENT) ? 'brightness(1.22)' : 'brightness(1.12)'
    // While held, brighten only; changing a hit area's geometry before release
    // can swallow edge taps and break controls that validate pointerup bounds.
    // The short compression/release plays after an actual click, including a
    // keyboard or assistive activation. Additive effects preserve positioning,
    // filters, visual selections and any existing cinematic animation.
    const frames: Keyframe[] = held
      ? [{ filter: reduced ? brightness : 'brightness(1)' }, { filter: brightness }]
      : reduced
        ? [{ filter: brightness }, { filter: brightness }]
        : [
            { scale: '1', filter: 'brightness(1.05)' },
            { scale: '0.97', filter: brightness, offset: 0.32 },
            { scale: '1', filter: 'brightness(1)' },
          ]
    try {
      const animation = visual.animate(frames, {
        duration: held ? (reduced ? 0 : 65) : reduced ? 100 : 180,
        easing: 'ease-out',
        composite: 'add',
        fill: 'both',
      })
      running.set(visual, animation)
      if (!held)
        animation.onfinish = () => {
          if (running.get(visual) === animation) stop(visual)
        }
    } catch {
      // A WebView without additive Web Animations keeps its existing CSS
      // active states. Feedback must never interfere with a gameplay action.
    }
    return visual
  }

  function clearPointer() {
    if (!pointer) return
    stop(pointer.visual)
    pointer = undefined
  }
  function clearKeyboard() {
    if (!keyboard) return
    stop(keyboard.visual)
    keyboard = undefined
  }
  function clearAll() {
    clearPointer()
    clearKeyboard()
    for (const visual of running.keys()) stop(visual)
  }
  function onPointerDown(event: PointerEvent) {
    if (event.button !== 0 || event.isPrimary === false) return
    clearPointer()
    const control = feedbackControl(event.target)
    if (control) pointer = { id: event.pointerId, control, visual: animate(control, true) }
  }
  function onPointerEnd(event: PointerEvent) {
    if (pointer?.id === event.pointerId) clearPointer()
  }
  function onPointerOut(event: PointerEvent) {
    if (pointer?.id !== event.pointerId) return
    if (!(event.relatedTarget instanceof Node) || !pointer.control.contains(event.relatedTarget))
      clearPointer()
  }
  function onKeyDown(event: KeyboardEvent) {
    if (event.repeat || (event.key !== 'Enter' && event.key !== ' ')) return
    const control = feedbackControl(event.target)
    if (!control) return
    clearKeyboard()
    keyboard = { control, visual: animate(control, true) }
  }
  function onKeyUp(event: KeyboardEvent) {
    if (event.key === 'Enter' || event.key === ' ') clearKeyboard()
  }
  function onFocusOut(event: FocusEvent) {
    if (keyboard?.control === event.target) clearKeyboard()
  }
  function onClick(event: MouseEvent) {
    if (event.button !== 0) return
    const control = feedbackControl(event.target)
    if (!control) return
    // Native Enter activation may occur before keyup. Clear its held state
    // now so keyup cannot prematurely cancel the click acknowledgement.
    clearPointer()
    clearKeyboard()
    animate(control, false)
  }

  const controller = new AbortController()
  const options = { capture: true, passive: true, signal: controller.signal }
  doc.addEventListener('pointerdown', onPointerDown, options)
  doc.addEventListener('pointerup', onPointerEnd, options)
  doc.addEventListener('pointercancel', onPointerEnd, options)
  doc.addEventListener('pointerout', onPointerOut, options)
  doc.addEventListener('keydown', onKeyDown, options)
  doc.addEventListener('keyup', onKeyUp, options)
  doc.addEventListener('focusout', onFocusOut, options)
  doc.addEventListener('click', onClick, options)
  doc.addEventListener('visibilitychange', clearAll, options)
  win.addEventListener('blur', clearAll, options)
  return () => {
    controller.abort()
    clearAll()
  }
}

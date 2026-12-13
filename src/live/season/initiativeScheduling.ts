export const LIVE_INITIATIVE_IDLE_MS = 750
export const LIVE_INITIATIVE_POLL_MS = 375

/**
 * Wait for the ordinary social driver to drain, then for a quiet snapshot.
 * Driver stop need not dispatch Redux, so the active wait polls its status.
 * No provider request, game pause or receipt rebase occurs in this scheduler.
 */
export function scheduleSettledLiveInitiative<T>(options: {
  read: () => { key: string; value: T } | null
  subscribe: (listener: () => void) => () => void
  driverRunning: () => boolean
  start: (value: T) => void
}): () => void {
  let active = true
  let timer: ReturnType<typeof setTimeout> | null = null
  let unsubscribe: () => void = () => undefined
  let previousKey: string | null = null
  let idleSince: number | null = null

  const cancel = () => {
    if (!active) return
    active = false
    if (timer !== null) clearTimeout(timer)
    timer = null
    unsubscribe()
  }
  const check = () => {
    if (!active) return
    if (timer !== null) clearTimeout(timer)
    timer = null
    const snapshot = options.read()
    if (!snapshot) return cancel()
    if (snapshot.key !== previousKey) {
      previousKey = snapshot.key
      idleSince = null
    }
    if (options.driverRunning()) {
      idleSince = null
      timer = setTimeout(check, LIVE_INITIATIVE_POLL_MS)
      return
    }
    idleSince ??= Date.now()
    const remaining = LIVE_INITIATIVE_IDLE_MS - (Date.now() - idleSince)
    if (remaining > 0) {
      timer = setTimeout(check, remaining)
      return
    }
    cancel()
    options.start(snapshot.value)
  }
  unsubscribe = options.subscribe(check)
  check()
  return cancel
}

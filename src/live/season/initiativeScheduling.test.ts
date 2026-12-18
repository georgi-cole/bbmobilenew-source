import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  LIVE_INITIATIVE_IDLE_MS,
  LIVE_INITIATIVE_POLL_MS,
  scheduleSettledLiveInitiative,
} from './initiativeScheduling'

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('automatic LIVE initiative scheduling', () => {
  it('waits for the driver to stop without needing a final store dispatch', () => {
    let running = true
    const start = vi.fn()
    const unsubscribe = vi.fn()
    scheduleSettledLiveInitiative({
      read: () => ({ key: 'current', value: 'fresh context' }),
      subscribe: () => unsubscribe,
      driverRunning: () => running,
      start,
    })
    vi.advanceTimersByTime(4 * LIVE_INITIATIVE_POLL_MS)
    expect(start).not.toHaveBeenCalled()
    running = false
    vi.advanceTimersByTime(LIVE_INITIATIVE_POLL_MS + LIVE_INITIATIVE_IDLE_MS - 1)
    expect(start).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(start).toHaveBeenCalledExactlyOnceWith('fresh context')
    expect(unsubscribe).toHaveBeenCalledOnce()
    vi.advanceTimersByTime(10_000)
    expect(start).toHaveBeenCalledOnce()
  })

  it('debounces relevant snapshot changes and sends the newest context', () => {
    let key = 'old'
    let notify: () => void = () => undefined
    const start = vi.fn()
    scheduleSettledLiveInitiative({
      read: () => ({ key, value: key }),
      subscribe: (listener) => {
        notify = listener
        return () => undefined
      },
      driverRunning: () => false,
      start,
    })
    vi.advanceTimersByTime(500)
    key = 'new'
    notify()
    vi.advanceTimersByTime(LIVE_INITIATIVE_IDLE_MS - 1)
    expect(start).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(start).toHaveBeenCalledExactlyOnceWith('new')
  })

  it('cancels work on invalid scope and on explicit cleanup without any provider call', () => {
    let eligible = true
    const start = vi.fn()
    const read = () => (eligible ? { key: 'scope', value: 'context' } : null)
    const unsubscribe = vi.fn()
    const options = { read, subscribe: () => unsubscribe, driverRunning: () => false, start }
    scheduleSettledLiveInitiative(options)
    eligible = false
    vi.advanceTimersByTime(LIVE_INITIATIVE_IDLE_MS)
    expect(start).not.toHaveBeenCalled()
    expect(unsubscribe).toHaveBeenCalledOnce()
    eligible = true
    const cancel = scheduleSettledLiveInitiative(options)
    cancel()
    vi.advanceTimersByTime(LIVE_INITIATIVE_IDLE_MS * 2)
    expect(start).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })
})

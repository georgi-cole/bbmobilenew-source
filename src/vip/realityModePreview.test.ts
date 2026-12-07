import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  hasCompletedPreviewEviction,
  readRealityPreviewClaim,
  remainingPreviewTime,
} from './realityModePreview'
import { getEffectiveSocialMode } from '../social/socialMode'

afterEach(() => vi.useRealTimers())

describe('Reality Mode preview', () => {
  it('qualifies a completed vote exit, without qualifying a self-exit or skipped season start', () => {
    const exit = { type: 'seasonExit', week: 1, data: { exitMethod: 'vote' }, timestamp: 0 }
    expect(hasCompletedPreviewEviction([exit])).toBe(true)
    expect(hasCompletedPreviewEviction([{ ...exit, data: { exitMethod: 'selfEvict' } }])).toBe(
      false
    )
    expect(hasCompletedPreviewEviction([{ ...exit, type: 'seasonStart' }])).toBe(false)
    expect(hasCompletedPreviewEviction(undefined)).toBe(false)
  })

  it('restores the original remaining duration and expires against both clocks', async () => {
    vi.useFakeTimers()
    const serverNow = Date.parse('2026-12-07T10:00:00Z')
    vi.setSystemTime(serverNow - 25_000)
    const claim = readRealityPreviewClaim({
      expiresAt: '2026-12-07T10:00:05Z',
      serverNow,
    })
    expect(claim).not.toBeNull()
    expect(remainingPreviewTime(claim!)).toBe(5_000)
    vi.setSystemTime(serverNow - 120_000)
    await vi.advanceTimersByTimeAsync(5_001)
    expect(remainingPreviewTime(claim!)).toBe(0)
  })

  it('returns new interactions to Standard when the preview expires and keeps paid access live', () => {
    const state = {
      game: { dramaSocialMode: true },
      settings: { gameUX: { dramaMode: true } },
      vip: { realityModePreviewActive: true },
    }
    expect(getEffectiveSocialMode(state)).toBe('drama')
    state.vip.realityModePreviewActive = false
    expect(getEffectiveSocialMode(state)).toBe('normal')
    expect(getEffectiveSocialMode({ ...state, vip: { entitlements: { dramaMode: true } } })).toBe(
      'drama'
    )
  })
})

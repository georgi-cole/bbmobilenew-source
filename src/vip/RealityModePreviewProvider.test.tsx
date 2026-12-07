import { configureStore } from '@reduxjs/toolkit'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { useContext } from 'react'
import { Provider } from 'react-redux'
import { afterEach, describe, expect, it, vi } from 'vitest'
import settingsReducer from '../store/settingsSlice'
import vipReducer, { loadVipState } from '../store/vipSlice'
import RealityModePreviewProvider from './RealityModePreviewProvider'
import { RealityModePreviewContext } from './realityModePreviewContext'
import { claimRealityPreview, readRealityPreviewClaim } from './realityModePreview'

vi.mock('../safety/playerSafety', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../safety/playerSafety')>()),
  canUseAdultServices: () => true,
  subscribePlayerSafety: () => () => undefined,
}))

vi.mock('../services/backend/playerSignIn', () => ({
  observePlayerAccount: async (listener: (value: { id: string; email: string }) => void) => {
    listener({ id: 'preview-claimant', email: 'player@example.test' })
    return () => undefined
  },
}))

vi.mock('./realityModePreview', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./realityModePreview')>()),
  getRealityPreviewPlatform: () => 'android',
  fetchRealityPreviewAvailability: async () => true,
  restoreRealityPreview: async () => null,
  claimRealityPreview: vi.fn(),
}))

afterEach(() => {
  vi.useRealTimers()
  localStorage.clear()
})

function PreviewLink() {
  const preview = useContext(RealityModePreviewContext)
  return preview?.canClaim ? (
    <button type="button" onClick={preview.open}>
      Open preview
    </button>
  ) : null
}

describe('Reality Mode preview offer', () => {
  it('offers the pass after eviction, activates only Reality Mode and returns to Standard on expiry', async () => {
    const game = {
      phase: 'social_1',
      week: 2,
      mode: 'classic',
      history: [{ type: 'seasonExit', week: 1, data: { exitMethod: 'vote' }, timestamp: 0 }],
    }
    const store = configureStore({
      reducer: { game: () => game, settings: settingsReducer, vip: vipReducer },
      preloadedState: { vip: { ...loadVipState(), status: 'ready' as const } },
    })
    const onSignIn = vi.fn()
    render(
      <Provider store={store}>
        <RealityModePreviewProvider hash="#/game" onSignIn={onSignIn}>
          <PreviewLink />
        </RealityModePreviewProvider>
      </Provider>
    )
    expect(await screen.findByRole('dialog')).toHaveTextContent('Try Reality Mode')
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Open preview' }))

    vi.useFakeTimers()
    vi.mocked(claimRealityPreview).mockImplementationOnce(async () => {
      const now = Date.now()
      return readRealityPreviewClaim({
        expiresAt: new Date(now + 4_000).toISOString(),
        serverNow: now,
      })
    })
    await act(async () =>
      fireEvent.click(screen.getByRole('button', { name: 'Start free preview' }))
    )
    expect(claimRealityPreview).toHaveBeenCalledWith('preview-claimant')
    expect(screen.getByRole('dialog')).toHaveTextContent('Your preview ends')
    expect(store.getState().settings.gameUX.dramaMode).toBe(true)
    expect(store.getState().vip.realityModePreviewActive).toBe(true)
    expect(store.getState().vip.isActive).toBe(false)
    expect(store.getState().vip.entitlements.dramaMode).toBe(false)

    await act(async () => vi.advanceTimersByTimeAsync(4_001))
    expect(store.getState().settings.gameUX.dramaMode).toBe(false)
    expect(store.getState().vip.realityModePreviewActive).toBe(false)
    expect(store.getState().game).toBe(game)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })
})

import { configureStore } from '@reduxjs/toolkit'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { useContext, useEffect } from 'react'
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

function PreviewLink({ ready = false }: { ready?: boolean }) {
  const preview = useContext(RealityModePreviewContext)
  useEffect(() => {
    if (ready && preview?.shouldOfferAfterEviction) preview.open()
  }, [preview, ready])
  return preview?.canClaim ? (
    <button type="button" onClick={preview.open}>
      Open preview
    </button>
  ) : null
}

function setupOffer(evictee: string, pending = false) {
  const game = {
    phase: pending ? 'eviction_results' : 'week_end',
    week: 1,
    mode: 'classic',
    pendingEviction: pending ? { evicteeId: evictee } : null,
    players: [
      { id: 'you', isUser: true, status: evictee === 'you' && !pending ? 'evicted' : 'active' },
    ],
    history: pending
      ? []
      : [
          {
            type: 'seasonExit',
            week: 1,
            data: { playerId: evictee, exitMethod: 'vote' },
            timestamp: 0,
          },
        ],
  }
  const store = configureStore({
    reducer: { game: () => game, settings: settingsReducer, vip: vipReducer },
    preloadedState: { vip: { ...loadVipState(), status: 'ready' as const } },
  })
  const onSignIn = vi.fn()
  const element = (ready: boolean) => (
    <Provider store={store}>
      <RealityModePreviewProvider onSignIn={onSignIn}>
        <PreviewLink ready={ready} />
      </RealityModePreviewProvider>
    </Provider>
  )
  return { element, game, store }
}

describe('Reality Mode preview offer', () => {
  it.each([
    ['another housemate’s eviction', 'aria', false],
    ['the player’s pending eviction', 'you', true],
  ])('keeps the offer locked after %s', async (_label, evictee, pending) => {
    // Eligibility from the previous trigger must not unlock an unearned offer.
    localStorage.setItem('bbmobilenew:reality-preview-eligibility:v1', 'earned')
    const { element } = setupOffer(evictee, pending)
    await act(async () => {
      render(element(true))
    })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Open preview' })).not.toBeInTheDocument()
  })

  it('offers the pass after eviction, activates only Reality Mode and returns to Standard on expiry', async () => {
    const { game, store, element } = setupOffer('you')
    const { rerender } = render(element(false))
    await screen.findByRole('button', { name: 'Open preview' })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    rerender(element(true))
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

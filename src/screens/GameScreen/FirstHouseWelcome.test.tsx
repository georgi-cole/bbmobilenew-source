import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { HouseWelcomeBeat } from '../../features/houseWelcome'
import FirstHouseWelcome from './FirstHouseWelcome'

const harness = vi.hoisted(() => ({
  dispatch: vi.fn(),
  persist: vi.fn(),
  checkpoint: vi.fn<() => Promise<boolean>>(),
  playSound: vi.fn(),
  state: {
    game: {
      gameId: 'original-opening',
      phase: 'season_start',
      houseWelcome: {
        version: 2,
        beat: 'arrival',
        guestIds: ['lia', 'finn', 'rae'],
      },
      players: [
        { id: 'human', name: 'Georgi', isUser: true },
        { id: 'lia', name: 'Lia' },
        { id: 'finn', name: 'Finn' },
        { id: 'rae', name: 'Rae' },
      ],
    },
    settings: { display: { reduceMotion: false }, gameUX: { animations: true } },
  },
}))

vi.mock('../../store/hooks', () => ({
  useAppDispatch: () => harness.dispatch,
  useAppSelector: (selector: (state: typeof harness.state) => unknown) => selector(harness.state),
}))
vi.mock('../../store/gameSlice', () => ({
  advanceHouseWelcome: (payload: unknown) => ({ type: 'game/advanceHouseWelcome', payload }),
}))
vi.mock('../../store/store', () => ({
  persistCurrentRunSnapshot: () => harness.persist(),
  persistCompetitionCheckpoint: () => harness.checkpoint(),
}))
vi.mock('../../store/saveStatePersistence', () => ({ retrySavePersistenceWrites: vi.fn() }))
vi.mock('../../i18n/I18nContext', () => ({
  useI18n: () => ({ language: 'en-US', formatNumber: String }),
}))
vi.mock('../../services/sound/SoundManager', () => ({
  SoundManager: { play: harness.playSound, unlockFromGesture: vi.fn() },
}))

function showBeat(beat: HouseWelcomeBeat) {
  harness.state.game.houseWelcome.beat = beat
  return render(<FirstHouseWelcome />)
}

function expectAdvance(expected: HouseWelcomeBeat, next?: HouseWelcomeBeat) {
  expect(harness.dispatch).toHaveBeenLastCalledWith({
    type: 'game/advanceHouseWelcome',
    payload: { gameId: 'original-opening', expected, ...(next ? { next } : {}) },
  })
}

describe('the original first-season cinematic', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.clearAllMocks()
    harness.checkpoint.mockResolvedValue(true)
    harness.state.game.phase = 'season_start'
    harness.state.game.houseWelcome.beat = 'arrival'
    harness.state.settings.display.reduceMotion = false
    vi.spyOn(HTMLDialogElement.prototype, 'showModal').mockImplementation(function (
      this: HTMLDialogElement
    ) {
      this.open = true
    })
    vi.spyOn(HTMLDialogElement.prototype, 'close').mockImplementation(function (
      this: HTMLDialogElement
    ) {
      this.open = false
    })
  })

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('keeps the active artwork stable across dialogue and blackout without duplicate React keys', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const view = showBeat('finn')
    const scene = view.container.querySelector('.house-welcome__scene')
    const finn = scene?.querySelector('[data-art="finn"]')
    expect(finn).toHaveAttribute('data-active', 'true')

    harness.state.game.houseWelcome.beat = 'rae'
    view.rerender(<FirstHouseWelcome />)
    expect(view.container.querySelector('.house-welcome__scene')).toBe(scene)
    expect(scene?.querySelector('[data-art="finn"]')).toBe(finn)
    expect(finn).not.toHaveAttribute('data-active')

    harness.state.game.houseWelcome.beat = 'blackout'
    view.rerender(<FirstHouseWelcome />)
    expect(scene?.querySelectorAll('[data-active="true"]')).toHaveLength(1)
    expect(scene?.querySelector('[data-active="true"]')).toHaveAttribute('data-art', 'rae')
    expect(error.mock.calls.flat().some((message) => String(message).includes('same key'))).toBe(
      false
    )
  })

  it('holds darkness, visibly wakes the TV, and only then introduces the Eye', () => {
    const view = showBeat('blackout')
    expect(view.container.querySelector('.house-welcome__tv-awakening')).toBeNull()
    act(() => vi.advanceTimersByTime(1950))
    expectAdvance('blackout', 'tv-awakening')

    harness.state.game.houseWelcome.beat = 'tv-awakening'
    view.rerender(<FirstHouseWelcome />)
    expect(view.container.querySelector('.house-welcome__tv-awakening')).not.toBeNull()
    expect(
      screen.getByText('A screen comes to life in the darkness. The Eye is watching.')
    ).toBeVisible()
    expect(screen.queryByText(/The others can wait/)).not.toBeInTheDocument()
    act(() => vi.advanceTimersByTime(2600))
    expectAdvance('tv-awakening', 'host')

    harness.state.game.houseWelcome.beat = 'host'
    view.rerender(<FirstHouseWelcome />)
    expect(screen.getByText(/The others can wait/)).toBeVisible()
    expect(view.container.querySelector('.house-welcome__tv-awakening')).toBeNull()
  })

  it('finishes after the safety reaction and leaves the pact for Incoming', () => {
    showBeat('safe-reaction')
    expect(screen.queryByRole('button', { name: 'Accept the pact' })).not.toBeInTheDocument()
    act(() => vi.advanceTimersByTime(3000))
    expectAdvance('safe-reaction', 'done')
    expect(harness.persist).toHaveBeenCalledOnce()
  })

  it('hands a saved legacy pact to the state migration without reopening an inline offer', () => {
    showBeat('pact')
    expectAdvance('pact')
    expect(harness.persist).toHaveBeenCalledOnce()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('takes the visible skip button straight to the player wheel and saves that position', () => {
    showBeat('arrival')
    fireEvent.click(screen.getByRole('button', { name: 'Skip to wheel' }))
    expectAdvance('arrival', 'wheel-ready')
    expect(harness.persist).toHaveBeenCalledOnce()
  })

  it('takes Escape to the same player wheel instead of bypassing the spin', () => {
    const view = showBeat('blackout')
    const dialog = view.container.querySelector('dialog')!
    fireEvent(dialog, new Event('cancel', { cancelable: true }))
    expectAdvance('blackout', 'wheel-ready')
    expect(harness.persist).toHaveBeenCalledOnce()
  })

  it.each(['wheel-ready', 'wheel-spinning', 'wheel-reveal', 'safe-reaction'] as const)(
    'does not skip or rewind the player wheel at %s',
    (beat) => {
      const view = showBeat(beat)
      expect(screen.queryByRole('button', { name: 'Skip to wheel' })).not.toBeInTheDocument()
      fireEvent(view.container.querySelector('dialog')!, new Event('cancel', { cancelable: true }))
      expect(harness.dispatch).not.toHaveBeenCalled()
    }
  )

  it('waits for the durable spin checkpoint before animating or revealing its outcome', async () => {
    let finishSave: (saved: boolean) => void = () => undefined
    harness.checkpoint.mockImplementation(
      () => new Promise<boolean>((resolve) => (finishSave = resolve))
    )
    const view = showBeat('wheel-ready')
    fireEvent.click(screen.getByRole('button', { name: 'Spin the wheel' }))
    expectAdvance('wheel-ready', 'wheel-spinning')
    harness.state.game.houseWelcome.beat = 'wheel-spinning'
    view.rerender(<FirstHouseWelcome />)
    expect(screen.getByRole('button', { name: 'Saving your spin…' })).toBeDisabled()
    expect(view.container.querySelector('dialog')).toHaveAttribute('data-beat', 'wheel-ready')
    act(() => vi.advanceTimersByTime(6000))
    expect(harness.dispatch).toHaveBeenCalledOnce()

    await act(async () => finishSave(true))
    expect(view.container.querySelector('dialog')).toHaveAttribute('data-beat', 'wheel-spinning')
    act(() => vi.advanceTimersByTime(4700))
    expectAdvance('wheel-spinning', 'wheel-reveal')
  })

  it('preserves the awakening beat when reduced motion is enabled', () => {
    harness.state.settings.display.reduceMotion = true
    const view = showBeat('tv-awakening')
    expect(view.container.querySelector('dialog')).toHaveAttribute('data-motion', 'off')
    expect(screen.getByText(/A screen comes to life/)).toBeVisible()
    act(() => vi.advanceTimersByTime(2600))
    expectAdvance('tv-awakening', 'host')
  })
})

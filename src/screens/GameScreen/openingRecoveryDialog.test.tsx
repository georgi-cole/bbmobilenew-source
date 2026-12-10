import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import MissingOpeningRecovery from './MissingOpeningRecovery'

const harness = vi.hoisted(() => ({
  eligible: true,
  recover: vi.fn(),
  retry: vi.fn(),
  restore: vi.fn(),
  keep: vi.fn(),
  state: { profiles: { activeProfileId: 'owner' }, game: { gameId: 'same-season' } },
}))

vi.mock('../../store/hooks', () => ({
  useAppSelector: (selector: (state: typeof harness.state) => unknown) => selector(harness.state),
}))
vi.mock('../../store/store', () => ({
  store: { getState: () => harness.state },
  persistCompetitionCheckpoint: vi.fn(),
}))
vi.mock('../../i18n/I18nContext', () => ({ useI18n: () => ({ language: 'en-US' }) }))
vi.mock('./openingRecovery', () => ({
  canRecoverMissingOpening: () => harness.eligible,
  openingRecoveryIdentity: () => ({ profileId: 'owner', gameId: 'same-season' }),
  hasKeptOpeningSeason: () => false,
  keepOpeningSeason: harness.keep,
  recoverMissingOpening: harness.recover,
  restoreOpeningRecoveryBackup: harness.restore,
  saveRecoveredOpening: harness.retry,
}))

describe('opening recovery dialog', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    harness.eligible = true
    harness.keep.mockResolvedValue(undefined)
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
    vi.restoreAllMocks()
  })

  it('does not mount or run the film when reset installs arrival before its checkpoint finishes', async () => {
    let finish!: (value: string) => void
    harness.recover.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve
        })
    )
    const child = <div data-testid="cinematic">Film</div>
    const view = render(<MissingOpeningRecovery>{child}</MissingOpeningRecovery>)
    fireEvent.click(screen.getByRole('button', { name: 'Start the opening' }))
    harness.eligible = false
    view.rerender(<MissingOpeningRecovery>{child}</MissingOpeningRecovery>)
    expect(screen.getByRole('dialog')).toBeVisible()
    expect(screen.queryByTestId('cinematic')).not.toBeInTheDocument()
    await act(async () => finish('saved'))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByTestId('cinematic')).toBeVisible()
  })

  it('holds a failed checkpoint behind Retry and Restore until saving succeeds', async () => {
    harness.recover.mockResolvedValue('save-failed')
    harness.retry.mockResolvedValue('saved')
    render(
      <MissingOpeningRecovery>
        <div data-testid="cinematic">Film</div>
      </MissingOpeningRecovery>
    )
    await act(async () =>
      fireEvent.click(screen.getByRole('button', { name: 'Start the opening' }))
    )
    expect(screen.getByRole('button', { name: 'Restore previous state' })).toBeVisible()
    expect(screen.getByRole('alert')).toBeVisible()
    expect(screen.queryByTestId('cinematic')).not.toBeInTheDocument()
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Retry save' })))
    expect(harness.recover).toHaveBeenCalledOnce()
    expect(harness.retry).toHaveBeenCalledOnce()
    expect(screen.getByTestId('cinematic')).toBeVisible()
  })

  it('keeps the existing season without calling recovery', async () => {
    render(
      <MissingOpeningRecovery>
        <div>Existing season</div>
      </MissingOpeningRecovery>
    )
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Keep this season' })))
    expect(harness.keep).toHaveBeenCalledWith({ profileId: 'owner', gameId: 'same-season' })
    expect(harness.recover).not.toHaveBeenCalled()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('surfaces a rejected restoration and keeps retry controls usable', async () => {
    harness.recover.mockResolvedValue('save-failed')
    harness.restore.mockRejectedValue(new Error('Storage unavailable'))
    render(
      <MissingOpeningRecovery>
        <div data-testid="cinematic">Film</div>
      </MissingOpeningRecovery>
    )
    await act(async () =>
      fireEvent.click(screen.getByRole('button', { name: 'Start the opening' }))
    )
    await act(async () =>
      fireEvent.click(screen.getByRole('button', { name: 'Restore previous state' }))
    )
    expect(screen.getByRole('button', { name: 'Retry save' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Restore previous state' })).toBeEnabled()
    expect(screen.getByRole('alert')).toBeVisible()
    expect(screen.queryByTestId('cinematic')).not.toBeInTheDocument()
  })
})

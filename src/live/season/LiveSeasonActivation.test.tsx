import { cleanup, fireEvent, render, screen, act } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter, Routes, Route, useLocation } from 'react-router'
import { canUseAdultServices, getPlayerSafety } from '../../safety/playerSafety'
import { installSafetyFixture } from '../../safety/__tests__/safetyFixture'
import { liveAccessScope, setLiveAccessStatus, useLiveAccess } from './accessState'
import LiveSeasonActivation from './LiveSeasonActivation'

vi.mock('../../i18n', () => ({ useI18n: () => ({ language: 'en-US' }) }))

function AccountDestination() {
  const state = useLocation().state
  return <p>{state?.liveChat ? `Live sign-in from ${state.entryFrom}` : 'Account'}</p>
}
const scope = liveAccessScope('season', 'profile')
function renderActivation() {
  return render(
    <MemoryRouter>
      <LiveSeasonActivation seasonId="season" profileId="profile" targetName="Lia" />
    </MemoryRouter>
  )
}

describe('live chat age activation', () => {
  beforeEach(() => {
    installSafetyFixture()
    setLiveAccessStatus(scope, 'checking')
  })
  afterEach(cleanup)

  it('saves the adult age group in place and shows connection status without asking for age again', () => {
    renderActivation()
    expect(screen.getByRole('heading', { name: 'Talk to Lia' })).toBeVisible()
    expect(screen.queryByLabelText(/confirm your real age/i)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Your message' }))
    const confirm = screen.getByRole('button', { name: 'Confirm' })
    expect(confirm).toBeDisabled()
    fireEvent.change(screen.getByLabelText(/confirm your real age/i), { target: { value: '38' } })
    fireEvent.click(confirm)
    expect(getPlayerSafety()?.ageBand).toBe('adult')
    expect(screen.queryByLabelText(/confirm your real age/i)).toBeNull()
    expect(screen.getByText('Connecting…')).toBeInTheDocument()
    act(() => setLiveAccessStatus(scope, 'unavailable'))
    expect(screen.getByText('Connection unavailable.')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(screen.getByText('Connecting…')).toBeInTheDocument()
  })

  it('explains the age restriction rather than starting Live chat for a minor', () => {
    function RetryCount() {
      return <output>{useLiveAccess().retry}</output>
    }
    render(
      <MemoryRouter>
        <LiveSeasonActivation seasonId="season" profileId="profile" targetName="Lia" />
        <RetryCount />
      </MemoryRouter>
    )
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))
    fireEvent.change(screen.getByLabelText(/confirm your real age/i), { target: { value: '16' } })
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }))
    expect(canUseAdultServices()).toBe(false)
    expect(screen.getByText('Live chat is for players 18+.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull()
  })

  it('shows a guest the same composer and opens a sign-in prompt only on interaction', () => {
    installSafetyFixture(28)
    render(
      <MemoryRouter>
        <Routes>
          <Route
            path="/"
            element={<LiveSeasonActivation seasonId="season" profileId={null} targetName="Lia" />}
          />
          <Route path="/profile/account" element={<AccountDestination />} />
        </Routes>
      </MemoryRouter>
    )
    expect(screen.queryByRole('button', { name: 'Sign in' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(screen.getByText('Live sign-in from /game')).toBeVisible()
  })

  it('does not show a different profile’s sign-in status', () => {
    installSafetyFixture(28)
    setLiveAccessStatus(liveAccessScope('old-season', 'old-profile'), 'sign-in-required')
    renderActivation()
    fireEvent.click(screen.getByRole('button', { name: 'Your message' }))
    expect(screen.queryByRole('button', { name: 'Sign in' })).toBeNull()
    expect(screen.getByText('Connecting…')).toBeInTheDocument()
  })
})

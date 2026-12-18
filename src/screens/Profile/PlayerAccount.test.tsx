import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import PlayerAccount from './PlayerAccount'
import type { AccountProfileSyncStatus } from '../../services/backend/playerAccountProfiles'
import type { GameState } from '../../types'

const mocks = vi.hoisted(() => ({ navigate: vi.fn(), retry: vi.fn() }))
let syncStatus: AccountProfileSyncStatus = 'synced'
let signedIn = true
let routeState: Record<string, unknown> | null = null
let accountObserver: ((account: unknown) => void) | undefined
const initialProfiles = ['Deni', 'Sara', 'Kiki'].map((name) => ({
  id: name,
  name,
  playerAccountId: 'account',
}))
let profiles = initialProfiles
let activeProfileId: string | null = null
let isGuest = false
let game: Pick<GameState, 'status' | 'week' | 'phase'> & Partial<GameState> = {
  status: undefined,
  week: 1,
  phase: 'season_start',
}

vi.mock('react-router', () => ({
  useNavigate: () => mocks.navigate,
  useLocation: () => ({ state: routeState }),
}))
vi.mock('../../store/hooks', () => ({
  useAppDispatch: () => vi.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) =>
    selector({
      profiles: { profiles, activeProfileId, isGuest },
      game,
    }),
}))
vi.mock('../../safety/usePlayerSafety', () => ({ usePlayerSafety: () => null }))
vi.mock('../../services/backend/config', () => ({
  isPlayerSignInConfigured: () => true,
  isPlayerSignInPreview: () => false,
}))
vi.mock('../../services/backend/playerSignIn', () => ({
  observePlayerAccount: async (listener: (account: unknown) => void) => {
    accountObserver = listener
    listener(signedIn ? { id: 'account', email: 'player@example.test' } : null)
    return () => undefined
  },
  playerSignInError: () => '',
  deletePlayerAccount: vi.fn(),
  requestPlayerEmailCode: vi.fn(),
  signOutPlayer: vi.fn(),
  startPlayerOAuth: vi.fn(),
  verifyPlayerEmailCode: vi.fn(),
}))
vi.mock('../../services/backend/playerAccountProfiles', () => ({
  getAccountProfileSyncStatus: () => syncStatus,
  subscribeAccountProfileSync: () => () => undefined,
  retryAccountProfileSync: mocks.retry,
}))

beforeEach(() => {
  syncStatus = 'synced'
  signedIn = true
  routeState = null
  accountObserver = undefined
  profiles = initialProfiles
  activeProfileId = null
  isGuest = false
  game = { status: undefined, week: 1, phase: 'season_start' }
  vi.clearAllMocks()
})

it('keeps names on the manager and offers one clear route back to account management', async () => {
  activeProfileId = initialProfiles[0].id
  render(<PlayerAccount />)
  expect(await screen.findByRole('heading', { name: 'Your account' })).toBeDefined()
  expect(screen.queryByText('Deni')).toBeNull()
  expect(screen.queryByText('Sara')).toBeNull()
  expect(screen.queryByRole('button', { name: /create.*profile/i })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Manage profiles' }))
  expect(mocks.navigate).toHaveBeenCalledWith('/profile-picker', {
    state: { from: '/profile/account', manageOnly: true },
  })
})

it.each([
  [false, 1],
  [true, 1],
  [false, 3],
  [true, 3],
])(
  'offers restored profiles when there is no active profile (guest: %s, profiles: %i)',
  async (guest, count) => {
    profiles = initialProfiles.slice(0, count)
    activeProfileId = null
    isGuest = guest
    render(<PlayerAccount />)
    const choose = await screen.findByRole('button', { name: 'Choose Profile' })
    expect(choose).toHaveClass('game-button--primary')
    const createAnother = screen.queryByRole('button', { name: 'Create another profile' })
    if (count < initialProfiles.length) {
      expect(createAnother).toHaveClass('game-button--secondary')
    } else {
      expect(createAnother).toBeNull()
    }
    fireEvent.click(choose)
    expect(mocks.navigate).toHaveBeenCalledWith('/profile-picker', {
      state: { from: '/profile/account', manageOnly: true },
    })
  }
)

it('explains capacity without pretending there is a connection error', async () => {
  syncStatus = 'limit'
  render(<PlayerAccount />)
  expect(await screen.findByText(/Delete a profile from the list to make room/)).toBeDefined()
  expect(screen.queryByRole('alert')).toBeNull()
  expect(screen.queryByText(/Checking this account/)).toBeNull()
})

it('offers an immediate retry for a real sync failure', async () => {
  syncStatus = 'error'
  render(<PlayerAccount />)
  fireEvent.click(await screen.findByRole('button', { name: 'Retry sync' }))
  expect(mocks.retry).toHaveBeenCalledOnce()
})

it('opens local profiles directly when choosing to play without signing in', async () => {
  signedIn = false
  render(<PlayerAccount />)
  fireEvent.click(await screen.findByRole('button', { name: 'Play without signing in' }))
  expect(mocks.navigate).toHaveBeenCalledWith('/profile-picker', { state: { from: '/' } })
  fireEvent.click(screen.getByRole('button', { name: 'Back to home' }))
  expect(mocks.navigate).toHaveBeenCalledWith('/', { replace: true })
})

it('starts in the Changing Room when playing without an account or an existing profile', async () => {
  signedIn = false
  profiles = []
  render(<PlayerAccount />)
  fireEvent.click(await screen.findByRole('button', { name: 'Play without signing in' }))
  expect(mocks.navigate).toHaveBeenCalledWith('/profile/dressing-room', {
    state: { from: '/', createProfile: true, adoptGuestRun: false },
  })
})

it('automatically uses the only local profile instead of asking the player to choose', async () => {
  signedIn = false
  profiles = initialProfiles.slice(0, 1)
  render(<PlayerAccount />)
  fireEvent.click(await screen.findByRole('button', { name: 'Play without signing in' }))
  expect(mocks.navigate).toHaveBeenCalledWith('/profile-picker', {
    state: { from: '/', autoSelectSingle: true },
  })
})

it.each([
  [true, false],
  [false, false],
  [true, true],
  [false, true],
])(
  'adopts actual guest opening progress, not an active placeholder (signed in: %s, opening: %s)',
  async (accountPresent, openingPresent) => {
    signedIn = accountPresent
    profiles = []
    isGuest = true
    game = {
      status: 'active',
      week: 1,
      phase: 'season_start',
    }
    if (openingPresent)
      game.houseWelcome = { version: 2, beat: 'lia', guestIds: ['lia', 'finn', 'rae'] }
    render(<PlayerAccount />)

    fireEvent.click(
      await screen.findByRole('button', {
        name: accountPresent ? 'Create Profile' : 'Play without signing in',
      })
    )

    expect(mocks.navigate).toHaveBeenCalledWith('/profile/dressing-room', {
      state: expect.objectContaining({ createProfile: true, adoptGuestRun: openingPresent }),
    })
  }
)

it('returns from a Live chat sign-in to the same active profile and game only after successful login', async () => {
  routeState = { entryFrom: '/game', liveChat: true }
  activeProfileId = initialProfiles[0].id
  signedIn = false
  render(<PlayerAccount />)
  expect(await screen.findByText('Sign in to unlock Live chat.')).toBeVisible()
  expect(mocks.navigate).not.toHaveBeenCalled()
  await act(async () => accountObserver?.({ id: 'account', email: 'player@example.test' }))
  expect(mocks.navigate).toHaveBeenCalledWith('/game', { replace: true })
})

it('does not auto-return a player who already has a session but needs to reauthenticate', async () => {
  routeState = { entryFrom: '/game', liveChat: true }
  activeProfileId = initialProfiles[0].id
  render(<PlayerAccount />)
  expect(await screen.findByRole('heading', { name: 'Your account' })).toBeVisible()
  expect(mocks.navigate).not.toHaveBeenCalled()
  expect(screen.getByRole('button', { name: 'Back to game' })).toBeVisible()
})

it('returns directly after the native Live chat OAuth callback completes', async () => {
  routeState = { entryFrom: '/game', liveChat: true, liveChatSignInSucceeded: true }
  activeProfileId = initialProfiles[0].id
  render(<PlayerAccount />)
  await screen.findByRole('heading', { name: 'Your account' })
  expect(mocks.navigate).toHaveBeenCalledWith('/game', { replace: true })
})

it('offers a guest a way to save the current season before activating Live chat', async () => {
  routeState = { entryFrom: '/game', liveChat: true }
  profiles = []
  isGuest = true
  game = { status: 'active', week: 2, phase: 'social_1' }
  render(<PlayerAccount />)
  const save = await screen.findByRole('button', { name: 'Save this season & enable Live' })
  fireEvent.click(save)
  expect(mocks.navigate).toHaveBeenCalledWith('/profile/dressing-room', {
    state: expect.objectContaining({
      createProfile: true,
      adoptGuestRun: true,
      returnToLiveGame: true,
    }),
  })
})

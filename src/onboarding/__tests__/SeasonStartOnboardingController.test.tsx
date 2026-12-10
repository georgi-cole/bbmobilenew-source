import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { configureStore } from '@reduxjs/toolkit'
import { Provider } from 'react-redux'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import gameReducer, { createInitialGameState, hydrateGame } from '../../store/gameSlice'
import settingsReducer from '../../store/settingsSlice'
import profilesReducer from '../../store/profilesSlice'
import socialReducer from '../../social/socialSlice'
import { I18nProvider } from '../../i18n/I18nProvider'
import SeasonStartOnboardingController from '../SeasonStartOnboardingController'
import { setTutorialReplayEnabled } from '../tutorialGuidePreference'

function renderLaterSeason() {
  const store = configureStore({
    reducer: {
      game: gameReducer,
      settings: settingsReducer,
      profiles: profilesReducer,
      social: socialReducer,
    },
  })
  const base = store.getState()
  store.dispatch(
    hydrateGame({
      ...base.game,
      season: 2,
      week: 1,
      phase: 'week_start',
      houseWelcome: undefined,
      players: base.game.players.filter((player) => player.id !== 'lia'),
      tvFeed: [],
      broadcastQueue: [],
    })
  )
  setTutorialReplayEnabled(base.profiles.activeProfileId, base.profiles.isGuest, false)
  render(
    <MemoryRouter>
      <Provider store={store}>
        <I18nProvider>
          <div className="tv-zone__viewport" />
          <button
            data-onboarding-target="play"
            onClick={() => window.dispatchEvent(new Event('ui:playPressed', { cancelable: true }))}
          >
            Play
          </button>
          <button data-onboarding-target="game-log">Log</button>
          <button aria-label="Incoming requests">Incoming</button>
          <SeasonStartOnboardingController />
        </I18nProvider>
      </Provider>
    </MemoryRouter>
  )
  return store
}

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
    DOMRect.fromRect({ x: 120, y: 200, width: 52, height: 52 })
  )
  vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: true } as MediaQueryList)
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

it('replays from Settings in a later season without Lia and does not advance the game when skipped', () => {
  const store = renderLaterSeason()
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  const profiles = store.getState().profiles
  act(() => setTutorialReplayEnabled(profiles.activeProfileId, profiles.isGuest, true))
  expect(screen.getByRole('dialog', { name: 'Play' })).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Skip tour' }))
  expect(store.getState().game.phase).toBe('week_start')
  expect(store.getState().game.houseWelcome).toBeUndefined()
})

it('uses a current-season Inbox explanation and waits for a tap without inventing a Lia offer', () => {
  const store = renderLaterSeason()
  const profiles = store.getState().profiles
  act(() => setTutorialReplayEnabled(profiles.activeProfileId, profiles.isGuest, true))
  fireEvent.click(screen.getByRole('button', { name: /^Play$/ }))
  fireEvent.click(screen.getByRole('button', { name: /^Next$/ }))
  expect(screen.getByRole('dialog', { name: 'Game Log' })).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: /^Next$/ }))
  expect(screen.getByRole('dialog', { name: 'Incoming' })).toBeInTheDocument()
  expect(screen.getByText(/Other hubmates approach you here/)).toBeInTheDocument()
  expect(store.getState().social.incomingInboxOpen).toBe(false)
  expect(store.getState().game.phase).toBe('week_start')
  expect(Object.values(store.getState().social.reality.allianceManagement.requests)).toHaveLength(0)
})

it('treats a recovered opening under the same game ID as the first Day 1 handoff', () => {
  const store = renderLaterSeason()
  const { profiles, game } = store.getState()
  const fresh = createInitialGameState({ houseWelcomeCast: true, seasonArchives: [] })
  act(() => {
    setTutorialReplayEnabled(profiles.activeProfileId, profiles.isGuest, true)
    store.dispatch(
      hydrateGame({
        ...fresh,
        gameId: game.gameId,
        houseWelcome: {
          version: 2,
          beat: 'done',
          guestIds: ['lia', 'finn', 'rae'],
          guideStep: 'play',
        },
      })
    )
  })

  fireEvent.click(screen.getByRole('button', { name: /^Play$/ }))
  fireEvent.click(screen.getByRole('button', { name: /^Next$/ }))
  expect(screen.getByRole('dialog', { name: 'Game Log' })).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: /^Next$/ }))

  expect(store.getState().game.gameId).toBe(game.gameId)
  expect(store.getState().game.phase).toBe('week_start')
  expect(store.getState().game.houseWelcome?.guideStep).toBe('day1')
})

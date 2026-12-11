import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { configureStore } from '@reduxjs/toolkit'
import { Provider } from 'react-redux'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import gameReducer, {
  advance,
  advanceHouseWelcome,
  consumeBroadcastEvent,
  createInitialGameState,
  hydrateGame,
  resetGame,
  setOpeningGuideStep,
} from '../../store/gameSlice'
import settingsReducer from '../../store/settingsSlice'
import profilesReducer, { initProfiles, saveProfilesState } from '../../store/profilesSlice'
import socialReducer from '../../social/socialSlice'
import { I18nProvider } from '../../i18n/I18nProvider'
import { withSeasonLaunchIntent } from '../../modes/seasonLaunchIntent'
import SeasonStartOnboardingController from '../SeasonStartOnboardingController'
import { setTutorialReplayEnabled } from '../tutorialGuidePreference'
import { markSeasonTutorialHandled } from '../seasonTutorialPreference'

function makeStore() {
  return configureStore({
    reducer: {
      game: gameReducer,
      settings: settingsReducer,
      profiles: profilesReducer,
      social: socialReducer,
    },
  })
}

function renderController(store: ReturnType<typeof makeStore>) {
  return render(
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
}

function renderLaterSeason() {
  const store = makeStore()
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
  renderController(store)
  return store
}

function openingStore(enabled: boolean, staleReceipt: boolean) {
  const profiles = {
    profiles: [
      {
        id: 'apple-linked-profile',
        playerAccountId: 'apple-account',
        name: 'Player',
        avatar: '👤',
        createdAt: '2026-12-11',
      },
    ],
    activeProfileId: 'apple-linked-profile',
    isGuest: false,
  }
  saveProfilesState(profiles)
  const store = makeStore()
  store.dispatch(initProfiles(profiles))
  withSeasonLaunchIntent('classic', () => store.dispatch(resetGame([])))
  setTutorialReplayEnabled(profiles.activeProfileId, false, enabled)
  if (staleReceipt)
    markSeasonTutorialHandled(profiles.activeProfileId, false, store.getState().game.gameId)
  return store
}

function skipAndSpin(store: ReturnType<typeof makeStore>) {
  const gameId = store.getState().game.gameId
  for (const [expected, next] of [
    ['arrival', 'wheel-ready'],
    ['wheel-ready', 'wheel-spinning'],
    ['wheel-spinning', 'wheel-reveal'],
    ['wheel-reveal', 'safe-reaction'],
    ['safe-reaction', 'done'],
  ] as const)
    store.dispatch(advanceHouseWelcome({ gameId, expected, next }))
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

it.each([
  [false, false],
  [true, true],
])(
  'automatically guides Skip and Spin despite retained tutorial flags (enabled=%s, receipt=%s)',
  (enabled, staleReceipt) => {
    const store = openingStore(enabled, staleReceipt)
    const before = store.getState().game
    renderController(store)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    act(() => skipAndSpin(store))

    expect(screen.getByRole('dialog', { name: 'Play' })).toBeInTheDocument()
    expect(store.getState().game).toMatchObject({
      gameId: before.gameId,
      phase: 'season_start',
      houseWelcome: { beat: 'done', guideStep: 'play', wheelSafeIds: ['rae', 'user'] },
    })
    act(() => setTutorialReplayEnabled(store.getState().profiles.activeProfileId, false, false))
    expect(screen.getByRole('dialog', { name: 'Play' })).toBeInTheDocument()
  }
)

it('continues a saved Day 1 handoff into the real Incoming pact with old flags still consumed', () => {
  const store = openingStore(false, true)
  skipAndSpin(store)
  const gameId = store.getState().game.gameId
  store.dispatch(setOpeningGuideStep({ gameId, step: 'day1' }))
  store.dispatch(advance())
  const feed = store.getState().game.tvFeed
  expect(feed.some((event) => event.meta?.broadcastTemplateId === 'week.day-start')).toBe(true)
  for (const event of feed) store.dispatch(consumeBroadcastEvent(event.id))
  const saved = JSON.parse(JSON.stringify(store.getState().game))
  store.dispatch(hydrateGame(saved))

  renderController(store)

  expect(screen.getByRole('dialog', { name: 'Incoming' })).toBeInTheDocument()
  expect(store.getState().game.gameId).toBe(gameId)
  expect(store.getState().game.houseWelcome?.guideStep).toBe('incoming')
  const requestId = store.getState().game.houseWelcome?.pactRequestId
  expect(requestId).toBeTruthy()
  expect(store.getState().social.reality.allianceManagement.requests[requestId!]).toMatchObject({
    proposerId: 'lia',
    kind: 'PACT',
  })
})

it('keeps the first-season guide consumed after actually skipping it and remounting', () => {
  const store = openingStore(false, true)
  skipAndSpin(store)
  const gameId = store.getState().game.gameId
  const view = renderController(store)

  fireEvent.click(screen.getByRole('button', { name: 'Skip tour' }))

  expect(store.getState().game.houseWelcome?.guideStep).toBe('complete')
  const phaseAfterSkip = store.getState().game.phase
  view.unmount()
  renderController(store)
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(store.getState().game.gameId).toBe(gameId)
  expect(store.getState().game.houseWelcome?.guideStep).toBe('complete')
  expect(store.getState().game.phase).toBe(phaseAfterSkip)
})

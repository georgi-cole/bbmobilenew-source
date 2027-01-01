import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { configureStore } from '@reduxjs/toolkit'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router'
import { Provider } from 'react-redux'
import gameReducer, { hydrateGame } from '../../../store/gameSlice'
import settingsReducer from '../../../store/settingsSlice'
import profilesReducer from '../../../store/profilesSlice'
import vipReducer from '../../../store/vipSlice'
import socialReducer, { openSocialPanel } from '../../../social/socialSlice'
import { I18nProvider } from '../../../i18n/I18nProvider'
import SocialPanelV2 from '../SocialPanelV2'
import {
  getSocialGuideLevel,
  isTutorialGuidePending,
  setTutorialReplayEnabled,
} from '../../../onboarding/tutorialGuidePreference'

const live = vi.hoisted(() => ({ origin: null as string | null }))
vi.mock('../../../live/season/pilotTransport', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../live/season/pilotTransport')>()),
  get liveSeasonPilotOrigin() {
    return live.origin
  },
}))

function makeStore({ vipOwned }: { vipOwned: boolean }) {
  const base = configureStore({
    reducer: {
      game: gameReducer,
      settings: settingsReducer,
      profiles: profilesReducer,
      vip: vipReducer,
      social: socialReducer,
    },
  })
  const initial = base.getState()
  const profile = {
    id: 'profile-a',
    name: 'Player',
    avatar: '👤',
    createdAt: '2026-01-01T00:00:00.000Z',
  }

  const preloadedState: typeof initial = {
    ...initial,
    game: {
      ...initial.game,
      phase: 'social_1',
    },
    settings: {
      ...initial.settings,
      gameUX: {
        ...initial.settings.gameUX,
        dramaMode: vipOwned,
      },
    },
    profiles: {
      profiles: [profile],
      activeProfileId: profile.id,
      isGuest: false,
    },
    vip: {
      ...initial.vip,
      status: 'ready',
      isActive: vipOwned,
      entitlements: {
        ...initial.vip.entitlements,
        dramaMode: vipOwned,
      },
    },
  }

  return configureStore({
    reducer: {
      game: gameReducer,
      settings: settingsReducer,
      profiles: profilesReducer,
      vip: vipReducer,
      social: socialReducer,
    },
    preloadedState,
  })
}

function renderPanel(store: ReturnType<typeof makeStore>) {
  act(() => {
    store.dispatch(openSocialPanel())
  })
  return render(
    <MemoryRouter>
      <Provider store={store}>
        <I18nProvider>
          <SocialPanelV2 />
        </I18nProvider>
      </Provider>
    </MemoryRouter>
  )
}

describe('adaptive Social first-use tutorial', () => {
  beforeEach(() => {
    live.origin = null
    window.localStorage.clear()
    window.sessionStorage.clear()
  })

  afterEach(() => {
    cleanup()
  })

  it('teaches Normal Social first, then offers only the Reality upgrade chapter', () => {
    const normalStore = makeStore({ vipOwned: false })
    renderPanel(normalStore)

    const normalPrompt = screen.getByTestId('reality-social-tutorial-prompt')
    expect(normalPrompt).toHaveAttribute('data-variant', 'normal')
    expect(screen.getByText('Welcome to Social')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Skip' }))

    expect(getSocialGuideLevel('profile-a', false)).toBe(1)
    expect(isTutorialGuidePending('profile-a', false, 'social')).toBe(false)

    cleanup()

    const vipStore = makeStore({ vipOwned: true })
    renderPanel(vipStore)

    const upgradePrompt = screen.getByTestId('reality-social-tutorial-prompt')
    expect(upgradePrompt).toHaveAttribute('data-variant', 'reality-upgrade')
    expect(screen.getByText('Social just got deeper')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Show me' }))

    const upgradeTour = screen.getByTestId('reality-social-tutorial')
    expect(upgradeTour).toHaveAttribute('data-variant', 'reality-upgrade')
  })

  it('shows the full Reality guide when Reality is active on the first Social open', () => {
    const store = makeStore({ vipOwned: true })
    renderPanel(store)

    const prompt = screen.getByTestId('reality-social-tutorial-prompt')
    expect(prompt).toHaveAttribute('data-variant', 'reality')
    expect(screen.getByText('Welcome to Reality Social')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Skip' }))

    expect(getSocialGuideLevel('profile-a', false)).toBe(2)

    cleanup()
    renderPanel(makeStore({ vipOwned: true }))

    expect(screen.queryByTestId('reality-social-tutorial-prompt')).toBeNull()
  })

  it('includes alliance invitations in the Reality tutorial', () => {
    const store = makeStore({ vipOwned: true })
    renderPanel(store)
    fireEvent.click(screen.getByRole('button', { name: 'Quick tour' }))

    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))

    expect(
      screen.getByRole('heading', { name: 'Pacts, groups and invitations' })
    ).toBeInTheDocument()
    expect(screen.getByText(/member vote and the invited person’s acceptance/i)).toBeInTheDocument()
  })

  it('highlights the header counters on the Reality spending step', () => {
    const measure = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockImplementation(function (this: HTMLElement) {
        return this.dataset.realityTutorial === 'resources'
          ? new DOMRect(100, 54, 140, 32)
          : new DOMRect(16, 300, 240, 40)
      })
    try {
      renderPanel(makeStore({ vipOwned: true }))
      fireEvent.click(screen.getByRole('button', { name: 'Quick tour' }))
      for (let step = 0; step < 4; step++) {
        fireEvent.click(screen.getByRole('button', { name: 'Next' }))
      }

      const tour = screen.getByTestId('reality-social-tutorial')
      expect(tour).toHaveAttribute('data-step', 'reality-costs')
      expect(screen.getByLabelText(/^Energy:/)).toBeVisible()
      expect(screen.getByRole('button', { name: /^Influence:/ })).toBeVisible()
      expect(screen.getByRole('button', { name: /^Info:/ })).toBeVisible()
      expect(tour.querySelector('.season-tutorial__spotlight')).toHaveStyle({
        left: '95px',
        top: '49px',
        width: '150px',
        height: '42px',
      })
    } finally {
      measure.mockRestore()
    }
  })

  it('explains Live Chat and its activation requirements in the Social tour', () => {
    live.origin = 'https://live.example.com/functions/v1'
    renderPanel(makeStore({ vipOwned: false }))
    fireEvent.click(screen.getByRole('button', { name: 'Quick tour' }))
    for (let step = 0; step < 3; step++) {
      fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    }
    expect(screen.getByRole('heading', { name: 'Live Chat' })).toBeVisible()
    expect(screen.getByText(/18 or older and sign in/i)).toBeVisible()
  })

  it('re-arms Social once when the centralized replay toggle is enabled', () => {
    const firstStore = makeStore({ vipOwned: true })
    renderPanel(firstStore)
    fireEvent.click(screen.getByRole('button', { name: 'Skip' }))
    cleanup()

    setTutorialReplayEnabled('profile-a', false, true)
    const replayStore = makeStore({ vipOwned: true })
    renderPanel(replayStore)

    expect(screen.getByTestId('reality-social-tutorial-prompt')).toHaveAttribute(
      'data-variant',
      'reality'
    )
  })
})

it.each(['accepted', 'declined'] as const)(
  'merges the %s opening decision into the Social tour with the actual partner',
  (answer) => {
    localStorage.clear()
    sessionStorage.clear()
    const store = makeStore({ vipOwned: false })
    const game = store.getState().game
    const partner = game.players.find((player) => !player.isUser)!
    store.dispatch(
      hydrateGame({
        ...game,
        houseWelcome: {
          version: 2,
          beat: 'done',
          guestIds: [partner.id, 'finn', 'rae'],
          guideStep: 'social',
          pactAnswer: answer,
        },
      })
    )
    renderPanel(store)
    expect(screen.queryByTestId('reality-social-tutorial-prompt')).not.toBeInTheDocument()
    expect(screen.getByTestId('reality-social-tutorial')).toHaveAttribute(
      'data-step',
      'opening-pact'
    )
    expect(
      screen.getByRole('heading', { name: `Your decision with ${partner.name}` })
    ).toBeInTheDocument()
    if (answer === 'declined') expect(screen.getByText(/no pact was created/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    expect(screen.getByRole('heading', { name: 'Your social game' })).toBeInTheDocument()
    cleanup()
  }
)

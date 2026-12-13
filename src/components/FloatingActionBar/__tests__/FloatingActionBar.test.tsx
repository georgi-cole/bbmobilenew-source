/**
 * Tests for the FloatingActionBar component.
 *
 * Covers:
 *  1. Social button badge shows human player's energy value from energyBank.
 *  2. Badge is absent when there is no human player.
 *  3. Flash CSS class is added to the social button when energy changes.
 *  4. Flash CSS class is removed after the animation interval.
 *  5. ARIA label on social button includes energy value.
 *  6. FAB button order reflects the redesigned layout.
 *  7. Social actions badge remains visible on the inbox-style button.
 *  8. Public Meter and Diary Room buttons navigate to their routes.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, act, fireEvent, within, waitFor } from '@testing-library/react'
import { Provider } from 'react-redux'
import { configureStore } from '@reduxjs/toolkit'
import type { ComponentProps } from 'react'
import { MemoryRouter, useLocation } from 'react-router'
import gameReducer, {
  advance,
  dismissDemocraciaResultDisplay,
  continueWeekendFeature,
  returnFromWeekendTribunalStream,
  createInitialGameState,
  debugActivateWeekendInterlude,
  debugPrepareFinaleReunionPreview,
  debugSkipToWeekendDayTwo,
  hydrateGame,
  triggerSecretMission,
} from '../../../store/gameSlice'
import socialReducer, {
  setEnergyBankEntry,
  applyEnergyDelta,
  pushIncomingInteraction,
  recordSocialAction,
  markIncomingInteractionRead,
  resolveIncomingInteraction,
  closeIncomingInbox,
} from '../../../social/socialSlice'
import { createIncomingInteraction } from '../../../social/incomingInteractionFactory'
import profilesReducer, { createProfile } from '../../../store/profilesSlice'
import challengeReducer from '../../../store/challengeSlice'
import publicOpinionReducer, { addDirection } from '../../../publicOpinion/publicOpinionSlice'
import FloatingActionBar from '../FloatingActionBar'
import WeekendInterludeOverlay from '../../WeekendInterludeOverlay/WeekendInterludeOverlay'
import { resolveBalancedDockBottom } from '../floatingActionBarLayout'
import type { RootState } from '../../../store/store'
import type { PublicDirection } from '../../../publicOpinion/types'
import { createSecretMissionState } from '../../../bb/secretMission'
import { createInitialVoxPopuliState } from '../../../features/twists/voxPopuli'
import { clearMissionSafety, stageMissionSafety } from '../../../store/missionPowerActions'
import { createSurvivorRun, terminalizeSurvivorRun } from '../../../modes/survivorRun'
import {
  liveIncomingEntryId,
  recordLiveConversationEntry,
} from '../../../live/season/conversationState'

const liveRuntime = vi.hoisted(() => ({ enabled: false }))
vi.mock('../../../live/season/runtime', () => ({
  get isLiveSeasonRuntime() {
    return liveRuntime.enabled
  },
}))
afterEach(() => {
  liveRuntime.enabled = false
})

vi.mock('../../../vip/useSurvivalRuns', () => ({
  useSurvivalRuns: () => ({
    balance: 0,
    product: null,
    billingAvailable: false,
    loading: false,
    purchasing: false,
    error: null,
    clearError: () => undefined,
    purchase: async () => false,
  }),
}))

// ── Helpers ────────────────────────────────────────────────────────────────

function makeStore(hasHuman = true, gameOverrides: Partial<RootState['game']> = {}) {
  const base = configureStore({
    reducer: {
      game: gameReducer,
      social: socialReducer,
      profiles: profilesReducer,
      challenge: challengeReducer,
      publicOpinion: publicOpinionReducer,
    },
  })
  const defaultState = base.getState() as RootState
  const players = hasHuman
    ? defaultState.game.players
    : defaultState.game.players.map((p) => ({ ...p, isUser: false }))

  return configureStore({
    reducer: {
      game: gameReducer,
      social: socialReducer,
      profiles: profilesReducer,
      challenge: challengeReducer,
      publicOpinion: publicOpinionReducer,
    },
    preloadedState: {
      game: { ...defaultState.game, players, ...gameOverrides },
      social: defaultState.social,
      profiles: defaultState.profiles,
      challenge: defaultState.challenge,
      publicOpinion: defaultState.publicOpinion,
    },
  })
}

function makeDirection(
  playerId: string,
  overrides: Partial<PublicDirection> = {}
): PublicDirection {
  return {
    id: `dir-${playerId}`,
    type: 'win_competition',
    playerId,
    description: 'Win the next competition!',
    status: 'active',
    createdWeek: 1,
    expiresAtWeek: 2,
    approvalDelta: 5,
    ...overrides,
  }
}

function makeAiSafetyCeremonyStore(seed = 1244317494) {
  const initial = makeStore().getState().game
  const [, loh, safetyHolder, otherNominee] = initial.players
  const players = initial.players.map((player) => {
    if (player.id === loh.id) return { ...player, isUser: false, status: 'loh' as const }
    if (player.id === safetyHolder.id) {
      return { ...player, isUser: false, status: 'nominated+pos' as const }
    }
    if (player.id === otherNominee.id) {
      return { ...player, isUser: false, status: 'nominated' as const }
    }
    return { ...player, status: 'active' as const }
  })

  return makeStore(true, {
    phase: 'pos_ceremony',
    seed,
    lohId: loh.id,
    posWinnerId: safetyHolder.id,
    nomineeIds: [safetyHolder.id, otherNominee.id],
    players,
    povSavedId: null,
    povProtectedIds: [],
    aiReplacementStep: 0,
    aiReplacementWaiting: false,
    pendingMinigame: null,
    tvFeed: [],
  })
}

function LocationDisplay() {
  const location = useLocation()
  return <div data-testid="location">{`${location.pathname}${location.search}`}</div>
}

function renderFAB(
  store: ReturnType<typeof makeStore>,
  initialEntry = '/game',
  props: Partial<ComponentProps<typeof FloatingActionBar>> = {}
) {
  const tvCueHost = document.createElement('div')
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <Provider store={store}>
        <div
          role="region"
          aria-label="Live game events display"
          ref={(element) => {
            element?.append(tvCueHost)
          }}
        />
        <FloatingActionBar socialCueHost={tvCueHost} {...props} />
        <LocationDisplay />
      </Provider>
    </MemoryRouter>
  )
}

// ── Tests ──────────────────────────────────────────────────────────────────

describe('FloatingActionBar – ended Survival run exit', () => {
  function endedRun() {
    const run = createSurvivorRun()
    return terminalizeSurvivorRun({
      ...run,
      week: 4,
      players: run.players.map((player) =>
        player.isUser ? { ...player, status: 'evicted' } : player
      ),
    })
  }

  it('returns home directly with no save confirmation or second recovery popup', async () => {
    const store = makeStore(true, endedRun())
    store.dispatch(createProfile({ id: 'ended-survival-owner', name: 'Alex', avatar: '👤' }))
    const legacyNavigation = document.createElement('div')
    legacyNavigation.className = 'nav-bar'
    const legacyHome = document.createElement('button')
    legacyHome.setAttribute('aria-label', 'Home')
    const openLegacySave = vi.fn()
    legacyHome.addEventListener('click', openLegacySave)
    legacyNavigation.append(legacyHome)
    document.body.append(legacyNavigation)
    try {
      renderFAB(store)
      expect(screen.getAllByRole('dialog')).toHaveLength(1)
      expect(screen.getByRole('dialog', { name: 'Surveyeval run ended' })).toBeVisible()
      expect(screen.queryByText('System recovery available')).toBeNull()

      fireEvent.click(screen.getByRole('button', { name: 'Return Home' }))

      await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent(/^\/$/))
      expect(openLegacySave).not.toHaveBeenCalled()
      expect(screen.queryByRole('dialog')).toBeNull()
      expect(screen.queryByText('Save and return home?')).toBeNull()
      expect(store.getState().game.mode).not.toBe('survival')
    } finally {
      legacyNavigation.remove()
    }
  })

  it('preserves the save confirmation for a living Survival player', () => {
    const store = makeStore(true, createSurvivorRun())
    store.dispatch(createProfile({ id: 'active-survival-owner', name: 'Alex', avatar: '👤' }))
    renderFAB(store)

    fireEvent.click(screen.getByRole('button', { name: 'Home' }))

    expect(screen.getByRole('dialog', { name: 'Save and return home?' })).toBeVisible()
    expect(screen.getByRole('button', { name: 'Save & Home' })).toBeEnabled()
    expect(screen.queryByRole('dialog', { name: 'Surveyeval run ended' })).toBeNull()
  })
})

describe('FloatingActionBar – responsive placement', () => {
  it('centers the dock between the content above it and navbar', () => {
    expect(
      resolveBalancedDockBottom({
        gameBottom: 800,
        lowerBoundary: 800,
        contentBottom: 600,
        dockHeight: 80,
        minimumGap: 8,
      })
    ).toBe(60)
  })

  it('accounts for mode-specific content appended below the roster', () => {
    expect(
      resolveBalancedDockBottom({
        gameBottom: 800,
        lowerBoundary: 800,
        contentBottom: 660,
        dockHeight: 80,
        minimumGap: 8,
      })
    ).toBe(30)
  })
})

describe('FloatingActionBar – weekend progression', () => {
  it('enables Play when a Hub Says avatar is selected in the Faux TV', () => {
    let preview = gameReducer(
      createInitialGameState({ seed: 81601 }),
      debugActivateWeekendInterlude(5)
    )
    preview = gameReducer(preview, continueWeekendFeature())
    preview = gameReducer(preview, continueWeekendFeature())
    const store = makeStore(true, { weekendInterlude: preview.weekendInterlude })
    renderFAB(store)
    render(
      <Provider store={store}>
        <WeekendInterludeOverlay />
      </Provider>
    )

    const carousel = screen.getByRole('group', { name: /Choose a Hubmate/ })
    const selectablePlayer = store.getState().game.players.find((player) => !player.isUser)!
    const playerButton = within(carousel).getByRole('button', { name: selectablePlayer.name })
    const playButton = screen.getByRole('button', { name: 'Choose a Hubmate' })
    expect(playButton).toBeDisabled()

    act(() => fireEvent.click(playerButton))

    expect(playerButton).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Reveal the answers' })).toBeEnabled()
  })

  it('keeps Play active through weekend beats despite paused season decisions and old vote overlays', () => {
    let preview = gameReducer(
      createInitialGameState({ seed: 81602 }),
      debugActivateWeekendInterlude(10)
    )
    preview = gameReducer(preview, continueWeekendFeature())
    preview = gameReducer(preview, continueWeekendFeature())
    preview = gameReducer(preview, continueWeekendFeature())
    const store = makeStore(true, {
      weekendInterlude: preview.weekendInterlude,
      awaitingHumanVote: true,
      evictionOverlayPlayerId: 'stale-vote-overlay',
    })
    renderFAB(store)

    const play = screen.getByRole('button', { name: 'Finish the day' })
    expect(play).toBeEnabled()
    act(() => play.click())
    expect(store.getState().game.weekendInterlude?.stage).toBe('day_transition')

    act(() => screen.getByRole('button', { name: 'Start Day 2' }).click())
    expect(store.getState().game.weekendInterlude?.stage).toBe('party')
    expect(screen.getByRole('button', { name: 'Continue' })).toBeEnabled()

    act(() => screen.getByRole('button', { name: 'Continue' }).click())
    expect(store.getState().game.weekendInterlude?.stage).toBe('social')
  })

  it('ends the reunion visit before offering the Tribunal invitation', () => {
    const initial = createInitialGameState({ seed: 81602 })
    let preview = gameReducer(initial, debugActivateWeekendInterlude('finale'))
    preview = gameReducer(preview, debugPrepareFinaleReunionPreview())
    const store = makeStore(true, {
      players: preview.players,
      weekendInterlude: preview.weekendInterlude,
    })
    renderFAB(store)

    vi.useFakeTimers()
    try {
      expect(screen.getByRole('button', { name: 'End visit' })).toBeEnabled()
      act(() => screen.getByRole('button', { name: 'End visit' }).click())

      expect(store.getState().game.weekendInterlude?.reunionDepartureActive).toBe(true)
      expect(
        screen.getByRole('button', { name: 'The eliminated players are leaving…' })
      ).toBeDisabled()

      act(() => vi.advanceTimersByTime(1700))
      expect(store.getState().game.weekendInterlude?.stage).toBe('tribunal_invitation')
      expect(store.getState().game.weekendInterlude?.reunionPreview).toBeUndefined()
      expect(screen.getByRole('button', { name: 'Finish preview' })).toBeEnabled()
    } finally {
      vi.useRealTimers()
    }
  })

  it('paces Sunday through guest messages, the Tribunal, the farewell, and the Final 3 opening', () => {
    const initial = createInitialGameState({ seed: 81603 })
    const human = initial.players.find((player) => player.isUser)!
    const finalists = [human, ...initial.players.filter((player) => !player.isUser).slice(0, 2)]
    const finalistIds = new Set(finalists.map((player) => player.id))
    const jurors = initial.players.filter((player) => !finalistIds.has(player.id)).slice(0, 3)
    const jurorIds = new Set(jurors.map((player) => player.id))
    let preview = gameReducer(
      {
        ...initial,
        players: initial.players.map((player) => ({
          ...player,
          status: finalistIds.has(player.id)
            ? ('active' as const)
            : jurorIds.has(player.id)
              ? ('jury' as const)
              : ('evicted' as const),
        })),
      },
      debugActivateWeekendInterlude('finale')
    )
    preview = gameReducer(preview, debugSkipToWeekendDayTwo())
    const store = makeStore(true, {
      players: preview.players,
      weekendInterlude: preview.weekendInterlude
        ? { ...preview.weekendInterlude, debug: undefined }
        : null,
    })
    renderFAB(store)

    expect(store.getState().game.weekendInterlude?.stage).toBe('tribunal_invitation')
    expect(screen.getByRole('button', { name: /^Social/ })).toHaveAttribute('aria-disabled', 'true')
    expect(screen.getByRole('button', { name: 'Let them in' })).toBeEnabled()

    vi.useFakeTimers()
    try {
      act(() => screen.getByRole('button', { name: 'Let them in' }).click())
      expect(store.getState().game.weekendInterlude?.stage).toBe('finale_reunion_social')
      expect(store.getState().game.weekendInterlude?.reunionDepartureActive).toBeUndefined()
      expect(screen.getByRole('button', { name: /^Social/ })).toHaveAttribute(
        'aria-disabled',
        'false'
      )
      expect(screen.getByRole('button', { name: 'Announce the Sequester Footage' })).toBeEnabled()

      act(() => screen.getByRole('button', { name: 'Announce the Sequester Footage' }).click())
      expect(store.getState().game.weekendInterlude?.stage).toBe('finale_sequester_announcement')
      expect(store.getState().game.weekendInterlude?.tribunalGlimpse?.opened).toBe(false)
      expect(screen.getByTestId('location')).toHaveTextContent('/game')
      expect(screen.getByRole('button', { name: 'Continue' })).toBeEnabled()

      act(() => screen.getByRole('button', { name: 'Continue' }).click())
      expect(store.getState().game.weekendInterlude?.stage).toBe('finale_battle_ready')
      expect(store.getState().game.weekendInterlude?.tribunalGlimpse?.opened).toBe(false)
      expect(screen.getByTestId('location')).toHaveTextContent('/game')
      expect(screen.getByRole('button', { name: 'Send the guests home' })).toBeEnabled()

      act(() => screen.getByRole('button', { name: /^Confessional/ }).click())
      expect(store.getState().game.weekendInterlude?.stage).toBe('tribunal_invitation')
      expect(store.getState().game.weekendInterlude?.tribunalGlimpse?.opened).toBe(true)
      expect(screen.getByTestId('location')).toHaveTextContent('/diary-room?stream=finale-tribunal')

      act(() => {
        store.dispatch(returnFromWeekendTribunalStream())
      })
      expect(store.getState().game.weekendInterlude?.stage).toBe('finale_battle_ready')
      expect(screen.getByRole('button', { name: 'Send the guests home' })).toBeEnabled()

      act(() => screen.getByRole('button', { name: 'Send the guests home' }).click())
      expect(store.getState().game.weekendInterlude?.reunionDepartureActive).toBe(true)
      expect(
        screen.getByRole('button', { name: 'The eliminated players are leaving…' })
      ).toBeDisabled()

      act(() => vi.advanceTimersByTime(1700))
      expect(store.getState().game.weekendInterlude?.reunionDeparted).toBe(true)
      expect(screen.getByRole('button', { name: 'Begin the Final Power Battle' })).toBeEnabled()

      act(() => screen.getByRole('button', { name: 'Begin the Final Power Battle' }).click())
      expect(store.getState().game.weekendInterlude).toBeNull()
      expect(store.getState().game.finaleWeekendCompleted).toBe(true)
      expect(store.getState().game.phase).toBe('final3')
    } finally {
      vi.useRealTimers()
    }
  })

  it('locks Confessional while the full-screen reunion announcement is waiting for Play', () => {
    const initial = createInitialGameState({ seed: 81604 })
    let preview = gameReducer(
      {
        ...initial,
        phase: 'social_2',
        players: initial.players.map((player, index) => ({
          ...player,
          status: index < 3 ? ('active' as const) : ('jury' as const),
        })),
      },
      debugActivateWeekendInterlude('finale')
    )
    preview = gameReducer(preview, debugSkipToWeekendDayTwo())
    const store = makeStore(true, {
      players: preview.players,
      weekendInterlude: preview.weekendInterlude
        ? {
            ...preview.weekendInterlude,
            debug: undefined,
            tribunalGlimpse: undefined,
          }
        : null,
    })
    renderFAB(store)

    const confessional = screen.getByRole('button', { name: /^Confessional/ })
    expect(confessional).toBeDisabled()
    expect(screen.getByTestId('location')).toHaveTextContent('/game')
    expect(store.getState().game.weekendInterlude?.reunionDepartureActive).toBeUndefined()
  })
})

describe('FloatingActionBar – social energy badge', () => {
  it('shows a badge with the human player energy value', () => {
    const store = makeStore()
    const humanId = store.getState().game.players.find((p) => p.isUser)!.id
    act(() => {
      store.dispatch(setEnergyBankEntry({ playerId: humanId, value: 8 }))
    })
    renderFAB(store)
    // Badge text should reflect energy value
    expect(screen.getByText('8')).toBeDefined()
  })

  it('keeps the social button unlabeled by count when human energy is 0', () => {
    const store = makeStore()
    renderFAB(store)
    const socialButton = screen.getByRole('button', { name: 'Social' })
    expect(socialButton).toBeDefined()
    expect(socialButton).toHaveAttribute('aria-label', 'Social')
    expect(socialButton.querySelector('.dock-hit-area__badge')).toBeNull()
  })

  it('clamps the social energy badge to the supported cap', () => {
    const store = makeStore()
    const humanId = store.getState().game.players.find((p) => p.isUser)!.id
    act(() => {
      store.dispatch(setEnergyBankEntry({ playerId: humanId, value: 150 }))
    })
    renderFAB(store)
    expect(screen.getByText('30')).toBeDefined()
    expect(screen.getByRole('button', { name: 'Social (30)' })).toBeDefined()
  })

  it('ARIA label on social button includes energy value', () => {
    const store = makeStore()
    const humanId = store.getState().game.players.find((p) => p.isUser)!.id
    act(() => {
      store.dispatch(setEnergyBankEntry({ playerId: humanId, value: 5 }))
    })
    renderFAB(store)
    expect(screen.getByRole('button', { name: 'Social (5)' })).toBeDefined()
  })
})

describe('FloatingActionBar – social module availability', () => {
  it('opens outgoing and incoming social modules for nominated humans outside blocked phases', () => {
    const store = makeStore(true, {
      phase: 'social_1',
      players: makeStore()
        .getState()
        .game.players.map((player) =>
          player.isUser ? { ...player, status: 'nominated' } : player
        ),
    })
    renderFAB(store)

    act(() => {
      screen.getByRole('button', { name: 'Social' }).click()
      screen.getByRole('button', { name: 'Incoming requests' }).click()
    })

    expect(store.getState().social.panelOpen).toBe(true)
    expect(store.getState().social.incomingInboxOpen).toBe(true)
  })

  it('opens outgoing Social and incoming vote pitches during live vote', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const store = makeStore(true, { phase: 'live_vote' })
    renderFAB(store)

    act(() => {
      screen.getByRole('button', { name: 'Social' }).click()
      screen.getByRole('button', { name: 'Incoming requests' }).click()
    })

    expect(store.getState().social.panelOpen).toBe(true)
    expect(store.getState().social.incomingInboxOpen).toBe(true)
    expect(warnSpy).not.toHaveBeenCalled()

    warnSpy.mockRestore()
  })
})

describe('FloatingActionBar – social button flash animation', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('adds flash class to social button when energy changes', () => {
    const store = makeStore()
    const humanId = store.getState().game.players.find((p) => p.isUser)!.id
    renderFAB(store)

    // Change energy — should trigger flash (deferred via setTimeout(0))
    act(() => {
      store.dispatch(setEnergyBankEntry({ playerId: humanId, value: 10 }))
    })
    act(() => {
      vi.advanceTimersByTime(0)
    })

    const btn = screen.getByRole('button', { name: 'Social (10)' })
    expect(btn.className).toContain('dock-node--flash')
  })

  it('removes flash class after 600ms', () => {
    const store = makeStore()
    const humanId = store.getState().game.players.find((p) => p.isUser)!.id
    renderFAB(store)

    act(() => {
      store.dispatch(setEnergyBankEntry({ playerId: humanId, value: 10 }))
    })

    act(() => {
      vi.advanceTimersByTime(600)
    })

    const btn = screen.getByRole('button', { name: 'Social (10)' })
    expect(btn.className).not.toContain('dock-node--flash')
  })

  it('adds flash class when energy changes via applyEnergyDelta', () => {
    const store = makeStore()
    const humanId = store.getState().game.players.find((p) => p.isUser)!.id
    act(() => {
      store.dispatch(setEnergyBankEntry({ playerId: humanId, value: 5 }))
    })
    act(() => {
      vi.advanceTimersByTime(0)
    }) // flush deferred flash-on from initial change
    renderFAB(store)

    act(() => {
      store.dispatch(applyEnergyDelta({ playerId: humanId, delta: -2 }))
    })
    act(() => {
      vi.advanceTimersByTime(0)
    })

    const btn = screen.getByRole('button', { name: 'Social (3)' })
    expect(btn.className).toContain('dock-node--flash')
  })
})

describe('FloatingActionBar – inbox badge', () => {
  it('shows pending incoming interaction count on the inbox button', () => {
    const store = makeStore()
    act(() => {
      store.dispatch(
        pushIncomingInteraction({
          id: 'incoming-1',
          fromId: 'p2',
          type: 'compliment',
          text: 'Great move.',
          createdAt: 10,
          createdWeek: 1,
          expiresAtWeek: 1,
          read: false,
          requiresResponse: true,
          resolved: false,
        })
      )
    })
    renderFAB(store)
    expect(screen.getByText('1')).toBeDefined()
    expect(screen.getByRole('button', { name: /incoming requests \(1\)/i })).toBeDefined()
  })
})

describe('FloatingActionBar – layout', () => {
  it('renders the redesigned button order', () => {
    const store = makeStore()
    renderFAB(store)

    const toolbar = screen.getByRole('toolbar', { name: /game actions/i })
    const labels = Array.from(toolbar.querySelectorAll('button')).map((button) =>
      button.getAttribute('aria-label')
    )
    expect(labels).toEqual([
      'Home',
      'Social',
      'Incoming requests',
      'Advance to next phase',
      'Public meter',
      'Confessional',
      'More',
    ])
  })

  it('no save button is present in the FAB', () => {
    const store = makeStore()
    renderFAB(store)
    expect(screen.queryByRole('button', { name: /save/i })).toBeNull()
  })

  it('accepts the primary advance action only once for the current phase', () => {
    const store = makeStore(true, { phase: 'week_end', week: 1 })
    renderFAB(store)

    const playButton = screen.getByRole('button', { name: 'Advance to next phase' })
    act(() => {
      playButton.click()
      playButton.click()
    })

    expect(store.getState().game.week).toBe(2)
    expect(store.getState().game.phase).toBe('week_start')
  })

  it('forwards repeated Battle Back announcement presses without advancing the season', () => {
    const store = makeStore(true, {
      phase: 'week_end',
      week: 1,
      battleBack: {
        used: false,
        active: true,
        competitionActive: false,
        weekDecided: 1,
        candidates: [],
        winnerId: null,
      },
    })
    const onPlay = vi.fn()
    window.addEventListener('ui:playPressed', onPlay)
    try {
      renderFAB(store)
      const playButton = screen.getByRole('button', { name: 'Advance to next phase' })
      act(() => {
        playButton.click()
        playButton.click()
      })
      expect(onPlay).toHaveBeenCalledTimes(2)
      expect(store.getState().game.phase).toBe('week_end')
      expect(store.getState().game.week).toBe(1)
    } finally {
      window.removeEventListener('ui:playPressed', onPlay)
    }
  })

  it('uses Play to reveal Democracia results without a TV card consuming the press', () => {
    const initial = makeStore().getState().game
    const players = initial.players.slice(0, 6).map((player, index) => ({
      ...player,
      isUser: index === 0,
      status: 'active' as const,
    }))
    const playerIds = players.map((player) => player.id)
    const votesByVoterId = Object.fromEntries([
      [playerIds[0], playerIds[4]],
      [playerIds[1], playerIds[4]],
      [playerIds[2], playerIds[4]],
      [playerIds[3], playerIds[5]],
      [playerIds[4], playerIds[5]],
      [playerIds[5], playerIds[4]],
    ])
    const store = makeStore(true, {
      phase: 'democracia_vote',
      players,
      democracia: {
        ...initial.democracia!,
        active: true,
        round: 1,
        candidateIds: playerIds,
        eligibleVoterIds: playerIds,
        votesByVoterId,
        awaitingHumanVote: false,
        awaitingPublicBreaker: false,
        resultDisplay: null,
      },
    })
    const consumePlay = vi.fn((event: Event) => event.preventDefault())
    window.addEventListener('ui:playPressed', consumePlay, { capture: true })
    renderFAB(store, '/game', { democraciaVoteRecorded: true })

    const playButton = screen.getByRole('button', { name: 'Reveal results' })
    expect(playButton).toBeEnabled()
    act(() => playButton.click())

    expect(consumePlay).not.toHaveBeenCalled()
    expect(store.getState().game.phase).toBe('democracia_results')
    expect(store.getState().game.democracia?.resultDisplay).not.toBeNull()

    window.removeEventListener('ui:playPressed', consumePlay, { capture: true })
  })

  it('lets a blocking Faux TV card consume Play before advancing the reducer', () => {
    const store = makeStore(true, { phase: 'week_end', week: 1 })
    const consumePlay = (event: Event) => event.preventDefault()
    window.addEventListener('ui:playPressed', consumePlay, { capture: true })
    renderFAB(store)

    const playButton = screen.getByRole('button', { name: 'Advance to next phase' })
    act(() => playButton.click())

    expect(store.getState().game.phase).toBe('week_end')
    expect(store.getState().game.week).toBe(1)

    window.removeEventListener('ui:playPressed', consumePlay, { capture: true })
    act(() => playButton.click())

    expect(store.getState().game.phase).toBe('week_start')
    expect(store.getState().game.week).toBe(2)
  })

  it('routes Finale setup Play directly even when weekend and Confessional handlers compete', () => {
    const initial = makeStore().getState().game
    const weekend = gameReducer(initial, debugActivateWeekendInterlude('finale')).weekendInterlude
    if (!weekend) throw new Error('Expected a test weekend')
    const store = makeStore(true, {
      phase: 'final3',
      weekendInterlude: { ...weekend, stage: 'hub_says' },
    })
    const onFinalePlay = vi.fn()
    const unrelatedPlay = vi.fn((event: Event) => {
      event.preventDefault()
      event.stopImmediatePropagation()
    })
    window.addEventListener('ui:playPressed', unrelatedPlay, { capture: true })
    try {
      renderFAB(store, '/game', {
        finaleOverlayActive: true,
        finaleInlinePlayActive: true,
        finalePlayAvailable: true,
        onFinalePlay,
      })
      const button = screen.getByRole('button', { name: 'Play finale scene' })
      // A stale hub_says weekend would previously disable Play, or consume it.
      expect(button).toBeEnabled()
      act(() => button.click())
      expect(onFinalePlay).toHaveBeenCalledTimes(1)
      expect(unrelatedPlay).not.toHaveBeenCalled()
      expect(store.getState().game.phase).toBe('final3')
      expect(store.getState().game.weekendInterlude?.stage).toBe('hub_says')
    } finally {
      window.removeEventListener('ui:playPressed', unrelatedPlay, { capture: true })
    }
  })

  it('routes the Part 3 setup directly without an unrelated global Play event', () => {
    const store = makeStore(true, { phase: 'final3_comp3' })
    const onFinalePlay = vi.fn()
    const globalPlay = vi.fn()
    window.addEventListener('ui:playPressed', globalPlay, { capture: true })
    try {
      renderFAB(store, '/game', {
        finaleOverlayActive: true,
        finaleInlinePlayActive: true,
        finalePlayAvailable: true,
        onFinalePlay,
      })
      act(() => screen.getByRole('button', { name: 'Play finale scene' }).click())
      expect(onFinalePlay).toHaveBeenCalledTimes(1)
      expect(globalPlay).not.toHaveBeenCalled()
    } finally {
      window.removeEventListener('ui:playPressed', globalPlay, { capture: true })
    }
  })

  it('keeps the shared dock navigation enabled while inline finale beats own Play', () => {
    const store = makeStore(true, {
      phase: 'final3_decision',
      awaitingFinal3Eviction: true,
    })
    const consumePlay = vi.fn((event: Event) => event.preventDefault())
    window.addEventListener('ui:playPressed', consumePlay, { capture: true })
    renderFAB(store, '/game', {
      finaleInlinePlayActive: true,
      finalePlayAvailable: true,
    })

    const playButton = screen.getByRole('button', { name: 'Advance to next phase' })
    expect(playButton).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Home' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Public meter' })).toBeEnabled()

    act(() => playButton.click())

    expect(consumePlay).toHaveBeenCalledOnce()
    expect(store.getState().game.phase).toBe('final3_decision')

    window.removeEventListener('ui:playPressed', consumePlay, { capture: true })
  })

  it('starts Vox Final 3 Part 1 without dispatching the challenge twice', () => {
    const initial = makeStore().getState().game
    const finalists = initial.players.slice(0, 3)
    const store = makeStore(true, {
      phase: 'final3_comp1',
      players: initial.players.map((player) => ({
        ...player,
        status: finalists.some((finalist) => finalist.id === player.id)
          ? ('active' as const)
          : ('evicted' as const),
      })),
      voxPopuli: {
        ...createInitialVoxPopuliState(initial.season),
        status: 'active',
        finalThreePacingSeen: [],
      },
      tvFeed: [],
    })
    renderFAB(store)

    const playButton = screen.getByRole('button', { name: 'Advance to next phase' })
    act(() => playButton.click())

    expect(store.getState().game.phase).toBe('final3_comp1_minigame')

    act(() => playButton.click())

    expect(store.getState().game.phase).toBe('final3_comp1_minigame')
    expect(store.getState().game.minigameContext?.phaseKey).toBe('final3_comp1')
  })

  it('re-arms Play when a staged AI Safety announcement has not advanced the phase', () => {
    const store = makeAiSafetyCeremonyStore()
    const safetyHolderId = store.getState().game.posWinnerId!
    renderFAB(store)

    // The mission middleware can stage an AI save on the first Play press.
    // That action deliberately leaves us on pos_ceremony until the next press.
    act(() => {
      store.dispatch(
        stageMissionSafety({
          id: 'staged-ai-safety-regression',
          targetId: safetyHolderId,
          resolvedSeed: store.getState().game.seed,
          action: { type: 'game/advance' },
        })
      )
    })
    const play = screen.getByRole('button', { name: 'Advance to next phase' })
    act(() => play.click())
    expect(store.getState().game.phase).toBe('pos_ceremony')

    // A completed/cancelled staging step must unlock the same phase's Play
    // button, instead of leaving a visible button that ignores further clicks.
    act(() => store.dispatch(clearMissionSafety()))
    act(() => play.click())
    expect(store.getState().game.phase).toBe('pos_ceremony_results')
    expect(store.getState().game.povSavedId).toBe(safetyHolderId)
  })

  it('continues every deterministic AI Safety result step once without locking the phase', () => {
    const store = makeAiSafetyCeremonyStore()
    const safetyHolderId = store.getState().game.posWinnerId!
    renderFAB(store)

    const activateTwice = () => {
      const playButton = screen.getByRole('button', { name: 'Advance to next phase' })
      act(() => {
        playButton.click()
        playButton.click()
      })
    }

    activateTwice()
    let game = store.getState().game
    expect(game.phase).toBe('pos_ceremony_results')
    expect(game.aiReplacementStep).toBe(1)
    expect(game.povSavedId).toBe(safetyHolderId)
    expect(game.pendingMinigame).toBeNull()
    expect(game.tvFeed.filter((event) => event.text.includes('Power of Safety on'))).toHaveLength(1)

    activateTwice()
    game = store.getState().game
    expect(game.phase).toBe('pos_ceremony_results')
    expect(game.aiReplacementStep).toBe(2)
    expect(
      game.tvFeed.filter((event) => event.text.includes('is selecting a backup nominee'))
    ).toHaveLength(1)

    activateTwice()
    game = store.getState().game
    expect(game.phase).toBe('pos_ceremony_results')
    expect(game.aiReplacementStep).toBe(0)
    expect(game.nomineeIds).toHaveLength(2)
    expect(
      game.tvFeed.filter(
        (event) => event.text.includes('named') && event.text.includes('backup nominee')
      )
    ).toHaveLength(1)

    activateTwice()
    game = store.getState().game
    expect(game.phase).toBe('social_2')
    expect(game.pendingMinigame).toBeNull()
    expect(game.tvFeed.filter((event) => event.text.includes('Power of Safety on'))).toHaveLength(1)

    const replay = makeAiSafetyCeremonyStore()
    replay.dispatch(advance())
    replay.dispatch(advance())
    replay.dispatch(advance())
    replay.dispatch(advance())
    const replayedGame = replay.getState().game

    expect({
      phase: replayedGame.phase,
      seed: replayedGame.seed,
      nomineeIds: replayedGame.nomineeIds,
      povSavedId: replayedGame.povSavedId,
    }).toEqual({
      phase: game.phase,
      seed: game.seed,
      nomineeIds: game.nomineeIds,
      povSavedId: game.povSavedId,
    })
  })
})

describe('FloatingActionBar – navigation buttons', () => {
  it('navigates to public meter when the Public meter button is clicked', async () => {
    const store = makeStore(true, { publicModeEnabled: true })
    renderFAB(store, '/game')
    act(() => {
      screen.getByRole('button', { name: 'Public meter' }).click()
    })
    expect(screen.getByTestId('location').textContent).toBe('/public-meter')
  })

  it('shows an active public request badge and opens requests tab when the user has active requests', async () => {
    const store = makeStore(true, { publicModeEnabled: true })
    const humanId = store.getState().game.players.find((p) => p.isUser)!.id
    act(() => {
      store.dispatch(addDirection(makeDirection(humanId)))
      store.dispatch(addDirection(makeDirection(humanId, { id: 'dir-2' })))
    })
    renderFAB(store, '/game')

    expect(screen.queryByText('2')).not.toBeNull()
    act(() => {
      screen.getByRole('button', { name: /public meter \(2\)/i }).click()
    })
    expect(screen.getByTestId('location').textContent).toBe('/public-meter?tab=requests')
  })

  it('does not navigate to public meter when public mode is disabled', async () => {
    const onPublicMeterBlocked = vi.fn()
    const store = makeStore(true, { publicModeEnabled: false })
    renderFAB(store, '/game', { onPublicMeterBlocked })

    act(() => {
      screen.getByRole('button', { name: 'Public meter' }).click()
    })

    expect(screen.getByTestId('location').textContent).toBe('/game')
    expect(onPublicMeterBlocked).toHaveBeenCalledTimes(1)
  })

  it('navigates to diary room when the Confessional button is clicked', async () => {
    const store = makeStore()
    renderFAB(store, '/game')
    act(() => {
      screen.getByRole('button', { name: 'Confessional' }).click()
    })
    expect(screen.getByTestId('location').textContent).toBe('/diary-room')
  })

  it('shows a numbered confessional badge when alerts are waiting', () => {
    const store = makeStore(true, {
      secretMission: createSecretMissionState(1),
      awaitingDoubleVoteOffer: true,
    })
    renderFAB(store, '/game')

    expect(screen.getByText('2')).toBeDefined()
    expect(screen.getByRole('button', { name: 'Confessional (2)' })).toBeDefined()
  })

  it('hides confessional alerts once the human player is evicted', () => {
    const store = makeStore(true, {
      secretMission: createSecretMissionState(1),
      awaitingDoubleVoteOffer: true,
    })
    const game = store.getState().game
    store.dispatch(
      hydrateGame({
        ...game,
        players: game.players.map((player) =>
          player.isUser ? { ...player, status: 'evicted' } : player
        ),
      })
    )

    renderFAB(store, '/game')

    expect(screen.queryByText('2')).toBeNull()
    expect(screen.getByRole('button', { name: 'Confessional' })).toBeDefined()
  })

  it('lets the player press Play once before locking it for a pending confessional decision', () => {
    const store = makeStore(true, {
      phase: 'live_vote',
      awaitingHumanVote: true,
    })
    renderFAB(store, '/game')

    const playButton = screen.getByRole('button', { name: 'Advance to next phase' })
    expect(playButton).not.toBeDisabled()

    act(() => {
      playButton.click()
    })

    expect(store.getState().game.phase).toBe('live_vote')
    expect(playButton).toBeDisabled()
  })
})

describe('FloatingActionBar – confessional alert animation', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      x: 250,
      y: 780,
      width: 44,
      height: 44,
      top: 780,
      left: 250,
      bottom: 824,
      right: 294,
      toJSON: () => ({}),
    } as DOMRect)
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('animates the confessional button when a new alert arrives', () => {
    const store = makeStore()
    renderFAB(store)

    act(() => {
      store.dispatch(triggerSecretMission(1))
    })
    act(() => {
      vi.advanceTimersByTime(0)
    })

    const button = screen.getByRole('button', { name: 'Confessional (1)' })
    expect(button.className).toContain('dock-hit-area--confessional-flash')

    act(() => {
      vi.advanceTimersByTime(1800)
    })
    expect(button.className).not.toContain('dock-hit-area--confessional-flash')
  })

  it('restarts the confessional animation when the alert count increases again mid-flash', () => {
    const store = makeStore()
    renderFAB(store)

    act(() => {
      store.dispatch(triggerSecretMission(1))
    })
    act(() => {
      vi.advanceTimersByTime(0)
    })

    const button = screen.getByRole('button', { name: 'Confessional (1)' })
    expect(button.className).toContain('dock-hit-area--confessional-flash')
    const firstFlashClassName = button.className

    act(() => {
      vi.advanceTimersByTime(900)
    })
    act(() => {
      store.dispatch(
        hydrateGame({
          ...store.getState().game,
          awaitingDoubleVoteOffer: true,
        })
      )
    })
    act(() => {
      vi.advanceTimersByTime(0)
    })

    const retriggeredButton = screen.getByRole('button', { name: 'Confessional (2)' })
    expect(retriggeredButton.className).toContain('dock-hit-area--confessional-flash')
    expect(retriggeredButton.className).not.toBe(firstFlashClassName)

    act(() => {
      vi.advanceTimersByTime(1000)
    })
    expect(screen.getByRole('button', { name: 'Confessional (2)' }).className).toContain(
      'dock-hit-area--confessional-flash'
    )

    act(() => {
      vi.advanceTimersByTime(800)
    })
    expect(screen.getByRole('button', { name: 'Confessional (2)' }).className).not.toContain(
      'dock-hit-area--confessional-flash'
    )
  })

  it('keeps the confessional icon pulsing after play is pressed until the confessional is opened', () => {
    const store = makeStore(true, {
      phase: 'live_vote',
      awaitingHumanVote: true,
    })
    renderFAB(store, '/game')

    act(() => {
      screen.getByRole('button', { name: 'Advance to next phase' }).click()
    })

    const confessionalButton = screen.getByRole('button', { name: 'Confessional (1)' })
    expect(confessionalButton.className).toContain('dock-hit-area--confessional-persistent')
    expect(confessionalButton.className).not.toContain('dock-hit-area--confessional-flash')
    expect(screen.getByTestId('confessional-spotlight')).toBeDefined()

    act(() => {
      vi.advanceTimersByTime(5000)
    })
    expect(screen.getByRole('button', { name: 'Confessional (1)' }).className).toContain(
      'dock-hit-area--confessional-persistent'
    )
    expect(screen.queryByTestId('confessional-spotlight')).toBeNull()
    expect(store.getState().game.hasSeenConfessionalSpotlight).toBe(true)

    act(() => {
      confessionalButton.click()
    })

    expect(screen.getByTestId('location').textContent).toBe('/diary-room')
    expect(screen.getByRole('button', { name: 'Confessional (1)' }).className).not.toContain(
      'dock-hit-area--confessional-persistent'
    )
  })

  it('marks the spotlight as seen immediately when the player clicks Confessional during the tutorial', () => {
    const store = makeStore(true, {
      phase: 'live_vote',
      awaitingHumanVote: true,
    })
    renderFAB(store, '/game')

    act(() => {
      screen.getByRole('button', { name: 'Advance to next phase' }).click()
    })

    expect(screen.getByTestId('confessional-spotlight')).toBeDefined()

    act(() => {
      screen.getByRole('button', { name: 'Confessional (1)' }).click()
    })

    expect(screen.queryByTestId('confessional-spotlight')).toBeNull()
    expect(store.getState().game.hasSeenConfessionalSpotlight).toBe(true)
    expect(screen.getByTestId('location').textContent).toBe('/diary-room')
  })

  it('does not replay the spotlight after it has already been seen in the same season', () => {
    const store = makeStore(true, {
      phase: 'live_vote',
      awaitingHumanVote: true,
      hasSeenConfessionalSpotlight: true,
    })
    renderFAB(store, '/game')

    act(() => {
      screen.getByRole('button', { name: 'Advance to next phase' }).click()
    })

    expect(screen.queryByTestId('confessional-spotlight')).toBeNull()
  })
})

describe('durable weekend presentation', () => {
  it('does not refill or spotlight a spent wallet on remount', () => {
    let initial = gameReducer(
      createInitialGameState({ seed: 81603 }),
      debugActivateWeekendInterlude(5)
    )
    initial = {
      ...initial,
      weekendInterlude: {
        ...initial.weekendInterlude!,
        stage: 'social',
        wallet: { ...initial.weekendInterlude!.wallet, energy: 1 },
      },
    }
    const store = makeStore(true, initial)
    const first = renderFAB(store)
    expect(screen.getByRole('button', { name: 'Social (1)' })).toBeDefined()
    first.unmount()
    renderFAB(store)
    expect(screen.getByRole('button', { name: 'Social (1)' })).toBeDefined()
    expect(store.getState().game.weekendInterlude?.wallet.energy).toBe(1)
    expect(screen.queryByTestId('confessional-spotlight')).toBeNull()
  })

  it('migrates an already visited legacy weekend without replaying its grant', () => {
    const initial = gameReducer(
      createInitialGameState({ seed: 81604 }),
      debugActivateWeekendInterlude(5)
    )
    const legacy = {
      ...initial,
      presentationEventClaims: undefined,
      weekendInterlude: { ...initial.weekendInterlude!, stage: 'social' as const },
    }
    const hydrated = gameReducer(initial, hydrateGame(legacy))
    expect(
      hydrated.presentationEventClaims?.some((claim) => claim.eventId.startsWith('weekend-energy:'))
    ).toBe(true)
    expect(hydrated.weekendInterlude?.wallet).toEqual(legacy.weekendInterlude.wallet)
  })
})

describe('pre-release spectator progression', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())
  it.each(['jury', 'evicted'] as const)(
    'advances an AI-only Democracia revote while the human is %s',
    (status) => {
      const initial = createInitialGameState({ seed: 81621 })
      const players = initial.players.slice(0, 5).map((player, index) => ({
        ...player,
        isUser: index === 0,
        status: index === 0 ? status : ('active' as const),
      }))
      const [human, a, b, c, d] = players
      const store = makeStore(true, {
        ...initial,
        players,
        phase: 'democracia_vote',
        democracia: {
          usedThisSeason: true,
          active: true,
          activatedDay: initial.week,
          round: 1,
          candidateIds: [a.id, b.id],
          eligibleVoterIds: [a.id, b.id, c.id, d.id],
          votesByVoterId: { [a.id]: b.id, [b.id]: a.id, [c.id]: a.id, [d.id]: b.id },
          awaitingHumanVote: false,
          awaitingPublicBreaker: false,
          resultDisplay: null,
        },
      })
      renderFAB(store, '/game', {
        onDemocraciaResultsDone: () => store.dispatch(dismissDemocraciaResultDisplay()),
      })
      fireEvent.click(screen.getByRole('button', { name: 'Advance to next phase' }))
      expect(store.getState().game.democracia?.round).toBe(2)
      expect(store.getState().game.democracia?.eligibleVoterIds).not.toContain(human.id)
      fireEvent.click(screen.getByRole('button', { name: /continue/i }))
      fireEvent.click(screen.getByRole('button', { name: 'Advance to next phase' }))
      expect(store.getState().game.phase).toBe('democracia_results')
    }
  )

  it.each(['jury', 'evicted'] as const)(
    'does not grant a weekend spotlight to a %s human',
    (status) => {
      let game = gameReducer(
        createInitialGameState({ seed: 81622 }),
        debugActivateWeekendInterlude(5)
      )
      game = {
        ...game,
        players: game.players.map((player) => (player.isUser ? { ...player, status } : player)),
        presentationEventClaims: [],
        weekendInterlude: {
          ...game.weekendInterlude!,
          stage: 'social',
          wallet: { ...game.weekendInterlude!.wallet, energy: 30 },
        },
      }
      const store = makeStore(true, game)
      renderFAB(store)
      act(() => vi.advanceTimersByTime(2000))
      expect(screen.queryByTestId('confessional-spotlight')).toBeNull()
      expect(
        store
          .getState()
          .game.presentationEventClaims?.some((claim) =>
            claim.eventId.startsWith('weekend-energy:')
          )
      ).toBe(false)
    }
  )
})

describe('FloatingActionBar with important Incoming', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('spotlights Incoming and keeps Play blocked until a response', () => {
    const store = makeStore(true, { phase: 'social_1', week: 4 })
    const sender = store.getState().game.players.find((player) => !player.isUser)!
    const interaction = createIncomingInteraction({
      id: 'campaign-deal',
      fromId: sender.id,
      type: 'deal_offer',
      text: 'Can I count on you?',
      week: 4,
      phase: 'social_1',
      mode: 'normal',
    })
    store.dispatch(pushIncomingInteraction(interaction))
    renderFAB(store)

    expect(screen.queryByRole('button', { name: `${sender.name} needs an answer.` })).toBeNull()
    const play = screen.getByRole('button', { name: 'Advance to next phase' })
    fireEvent.click(play)
    expect(store.getState().game.phase).toBe('social_1')
    expect(screen.getByTestId('confessional-spotlight')).toBeVisible()
    const tv = screen.getByRole('region', { name: 'Live game events display' })
    expect(
      within(tv).getByRole('button', {
        name: `Answer ${sender.name} in Incoming before continuing.`,
      })
    ).toBeVisible()

    act(() => vi.advanceTimersByTime(1100))
    expect(screen.queryByTestId('confessional-spotlight')).toBeNull()
    expect(within(tv).getByRole('button', { name: /in Incoming before continuing/ })).toBeVisible()
    fireEvent.click(play)
    expect(screen.getByTestId('confessional-spotlight')).toBeVisible()

    fireEvent.click(screen.getByRole('button', { name: 'Incoming requests (1)' }))
    expect(store.getState().social.incomingInboxOpen).toBe(true)
    expect(store.getState().social.incomingInboxFocusId).toBe(interaction.id)
    expect(screen.queryByTestId('confessional-spotlight')).toBeNull()
    act(() => store.dispatch(closeIncomingInbox()))
    fireEvent.click(play)
    expect(store.getState().game.phase).toBe('social_1')

    act(() => {
      store.dispatch(
        resolveIncomingInteraction({
          interactionId: interaction.id,
          resolvedWith: 'decline',
          resolvedAt: 10,
          resolvedWeek: 4,
        })
      )
    })
    fireEvent.click(play)
    expect(store.getState().game.phase).toBe('nominations')
  })

  it('opens Standard Social with a timely contact and move selected', () => {
    const current = makeStore().getState().game
    const holder = current.players.find((player) => !player.isUser)!
    const human = current.players.find((player) => player.isUser)!
    const store = makeStore(true, { phase: 'social_1', lohId: holder.id })
    store.dispatch(setEnergyBankEntry({ playerId: human.id, value: 3 }))
    renderFAB(store)

    const tv = screen.getByRole('region', { name: 'Live game events display' })
    const prompt = { name: `Talk to ${holder.name} before nominations.` }
    const social = screen.getByRole('button', { name: 'Social (3)' })
    expect(within(tv).queryByRole('button', prompt)).toBeNull()
    expect(social).not.toHaveClass('dock-hit-area--social-spotlight')
    act(() => vi.advanceTimersByTime(2500))
    expect(within(tv).queryByRole('button', prompt)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Advance to next phase' }))
    expect(within(tv).getByRole('button', prompt)).toBeVisible()
    expect(social).toHaveClass('dock-hit-area--social-spotlight')
    fireEvent.click(social)
    expect(store.getState().social.panelFocus).toEqual({
      targetId: holder.id,
      actionId: 'whisper',
    })
    expect(store.getState().social.panelOpen).toBe(true)
    expect(store.getState().game.phase).toBe('social_1')
  })

  it('clears each LIVE unread gate as its conversation opens and skips the old move tip', () => {
    liveRuntime.enabled = true
    const { players } = makeStore().getState().game
    const [holder, other] = players.filter((player) => !player.isUser)
    const human = players.find((player) => player.isUser)!
    const store = makeStore(true, {
      phase: 'social_1',
      week: 4,
      lohId: holder.id,
      liveSeason: { enabled: true, version: 1, weekendsEnabled: false, appliedReplyIds: [] },
    })
    const game = store.getState().game
    store.dispatch(setEnergyBankEntry({ playerId: human.id, value: 3 }))
    const offers = [holder, other].map(({ id: fromId }, index) =>
      createIncomingInteraction({
        id: `live-offer-${index}`,
        fromId,
        type: 'deal_offer',
        text: 'Can I count on you?',
        week: 4,
        phase: 'social_1',
        mode: 'normal',
      })
    )
    for (const offer of offers) store.dispatch(pushIncomingInteraction(offer))
    renderFAB(store)
    const play = screen.getByRole('button', { name: 'Advance to next phase' })
    expect(screen.getByRole('button', { name: 'Incoming requests (1)' })).toBeVisible()
    fireEvent.click(play)
    expect(store.getState().game.phase).toBe('social_1')
    expect(store.getState().social.incomingInteractions.filter((entry) => entry.read)).toHaveLength(
      1
    )
    for (const offer of store
      .getState()
      .social.incomingInteractions.filter((entry) => !entry.read)) {
      const requestId = liveIncomingEntryId(offer.id)
      act(() => {
        store.dispatch(
          recordLiveConversationEntry({
            seasonId: game.gameId,
            entry: {
              id: requestId,
              requestId,
              targetId: offer.fromId,
              createdAt: offer.createdAt,
              day: game.week,
              phase: game.phase,
              source: 'incoming',
              status: 'completed',
              reply: offer.text,
            },
          })
        )
        store.dispatch(markIncomingInteractionRead(offer.id))
      })
      expect(
        screen.queryByRole('button', { name: 'Incoming requests (1)' })
      ).not.toBeInTheDocument()
    }
    fireEvent.click(play)
    expect(
      screen.queryByRole('button', { name: `Talk to ${holder.name} before nominations.` })
    ).not.toBeInTheDocument()
    expect(store.getState().game.phase).toBe('nominations')
  })

  it('shows the nomination tip once per season, including after loading the game', () => {
    const current = makeStore().getState().game
    const holder = current.players.find((player) => !player.isUser)!
    const human = current.players.find((player) => player.isUser)!
    const store = makeStore(true, { phase: 'social_1', lohId: holder.id })
    store.dispatch(setEnergyBankEntry({ playerId: human.id, value: 3 }))
    const view = renderFAB(store)
    const play = () =>
      fireEvent.click(screen.getByRole('button', { name: 'Advance to next phase' }))
    play()
    expect(store.getState().game.phase).toBe('social_1')
    const afterTip = store.getState().game
    play()
    expect(store.getState().game.phase).toBe('nominations')
    view.unmount()

    store.dispatch(hydrateGame({ ...afterTip, week: 2 }))
    renderFAB(store)
    play()
    expect(store.getState().game.phase).toBe('nominations')
    act(() => store.dispatch(hydrateGame({ ...afterTip, gameId: 'new-season' })))
    play()
    expect(store.getState().game.phase).toBe('social_1')
    expect(
      screen.getByRole('button', { name: `Talk to ${holder.name} before nominations.` })
    ).toBeVisible()
  })

  it('retires the Safety prompt after asking the holder, even if the answer was vague', () => {
    const { players } = makeStore().getState().game
    const holder = players.find((player) => !player.isUser)!
    const human = players.find((player) => player.isUser)!
    const store = makeStore(true, {
      phase: 'pos_results',
      week: 1,
      posWinnerId: holder.id,
      players: players.map((player) =>
        player.id === holder.id ? { ...player, status: 'pos' } : player
      ),
      dramaSocialMode: true,
    })
    store.dispatch(setEnergyBankEntry({ playerId: human.id, value: 7 }))
    renderFAB(store)
    fireEvent.click(screen.getByRole('button', { name: 'Advance to next phase' }))

    const tv = screen.getByRole('region', { name: 'Live game events display' })
    expect(
      within(tv).getByRole('button', { name: `Ask ${holder.name} about using Safety.` })
    ).toBeVisible()
    act(() =>
      store.dispatch(
        recordSocialAction({
          entry: {
            actorId: human.id,
            targetId: holder.id,
            actionId: 'ask_safety_plan',
            week: 1,
            phase: 'pos_results',
            cost: 1,
            delta: 0,
            outcome: 'failure',
            newEnergy: 6,
            timestamp: 1,
          },
        })
      )
    )
    expect(within(tv).queryByRole('button')).toBeNull()
    expect(screen.getByRole('button', { name: /^Social/ })).not.toHaveClass(
      'dock-hit-area--social-spotlight'
    )
  })
})

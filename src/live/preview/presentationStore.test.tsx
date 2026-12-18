import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { Provider, useSelector } from 'react-redux'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import GameControlDock from '../../components/GameControlDock/GameControlDock'
import GameTopChip from '../../components/GameTopChip/GameTopChip'
import HouseguestGrid from '../../components/HouseguestGrid/HouseguestGrid'
import TvZoneViewport from '../../components/ui/TvZoneViewport'
import {
  createLivePreviewPresentationStore,
  projectLivePreviewPlayers,
  replaceLivePreviewSession,
  type LivePreviewPresentationState,
} from './presentationStore'
import type { PreviewSession } from './types'

// A component or helper that starts importing the singleton must fail this
// real-component smoke test, even when its visible render still looks right.
vi.mock('../../store/store', () => {
  throw new Error('The ordinary singleton store must not be loaded by LIVE presentation')
})

function session(): PreviewSession {
  const cast = ['human', 'lia', 'rae', 'finn', 'mimi', 'aria', 'ali', 'nova'].map((id) => ({
    id,
    name: id === 'human' ? 'You' : id[0].toUpperCase() + id.slice(1),
    ...(id === 'human' ? {} : { portraitUrl: `/assets/skins/${id}_avatar.webp` }),
  }))
  return {
    cast,
    csrfToken: 'CSRF_SENTINEL_NOT_PRESENTATION_STATE',
    scenario: 'ai-loh',
    chat: {
      available: false,
      reason: 'provider_unconfigured',
      messages: [
        {
          id: 'private-chat',
          role: 'user',
          targetId: 'lia',
          text: 'CHAT_SENTINEL_NOT_PRESENTATION_STATE',
        },
      ],
    },
    view: {
      seasonId: 'preview-presentation-1',
      revision: 0,
      controllerMode: 'SIMULATED_ONLINE',
      day: 1,
      phase: 'social_1',
      socialWindow: { id: 'window-1', status: 'OPEN', weekendsEnabled: false },
      player: { id: 'human', resources: { energy: 20, influence: 100, info: 100 } },
      activeActorIds: cast.map((entry) => entry.id),
      nominations: {
        lohId: 'lia',
        nomineeIds: [],
        awaitingYourNominations: false,
        eligibleNomineeIds: [],
        requiredNomineeCount: 2,
        broadcasts: [],
      },
    },
  }
}

function safetySession(phase = 'pos_results'): PreviewSession {
  const initial = session()
  initial.view.phase = phase
  initial.view.revision = 8
  initial.view.socialWindow.status = phase === 'social_2' ? 'OPEN' : 'CLOSED'
  delete initial.view.nominations
  initial.view.safety = {
    lohId: 'lia',
    nomineeIds: ['human', 'rae'],
    posWinnerId: 'human',
    savedIds: [],
    awaitingYourSafetyDecision: false,
    awaitingYourSafetySave: false,
    awaitingYourReplacement: false,
    eligibleSaveTargetIds: [],
    eligibleReplacementIds: [],
    broadcasts: [],
    competition: null,
  }
  return initial
}

function SharedPresentation({ onPlay, onSocial }: { onPlay: () => void; onSocial: () => void }) {
  const game = useSelector((state: LivePreviewPresentationState) => state.game)
  return (
    <>
      <section className="tv-zone">
        <GameTopChip label={`Day ${game.week}`} />
        <TvZoneViewport
          occupancyChip={{ label: `${game.players.length}/8`, ariaLabel: '8 hubmates' }}
        >
          <p>{game.phase}</p>
        </TvZoneViewport>
      </section>
      <HouseguestGrid
        houseguests={game.players.map((player) => ({
          id: player.id,
          name: player.name,
          avatarUrl: player.avatar,
          isYou: player.isUser,
          isEvicted: player.status === 'evicted',
          statuses: player.status,
        }))}
      />
      <GameControlDock
        onPrimaryActionClick={onPlay}
        onChatClick={onSocial}
        incomingRequestsDisabled
        publicMeterDisabled
        confessionalDisabled
      />
    </>
  )
}

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  localStorage.clear()
  sessionStorage.clear()
})

describe('isolated LIVE presentation store', () => {
  it('projects only public cast, phase, roles and the human resource balances', () => {
    const source = session()
    Object.assign(source.view, { domain: { secret: 'DOMAIN_SENTINEL' }, seed: 548_236 })
    Object.assign(source.cast[1], { aiGameIdentity: { secret: 'PRIVATE_IDENTITY_SENTINEL' } })
    const store = createLivePreviewPresentationStore(source)
    const state = store.getState()

    expect(state.game).toMatchObject({
      gameId: source.view.seasonId,
      phase: 'social_1',
      week: 1,
      mode: 'classic',
      lohId: 'lia',
      nomineeIds: [],
      posWinnerId: null,
      weekendsEnabledForSeason: false,
    })
    expect(state.game.players.find((player) => player.id === 'lia')).toEqual({
      id: 'lia',
      name: 'Lia',
      avatar: '/assets/skins/lia_avatar.webp',
      isUser: false,
      status: 'loh',
    })
    expect(state.game.players.filter((player) => player.isUser).map((player) => player.id)).toEqual(
      ['human']
    )
    expect(state.social).toEqual({
      energyBank: { human: 20 },
      influenceBank: { human: 100 },
      infoBank: { human: 100 },
    })
    expect(state.social).not.toHaveProperty('relationships')
    expect(state.social).not.toHaveProperty('reality')
    expect(JSON.stringify(state)).not.toContain('SENTINEL')
    expect(JSON.stringify(state)).not.toContain('548236')
    expect(Object.isFrozen(state.game)).toBe(true)
  })

  it('uses the public Safety result and expires its temporary badge at social_2', () => {
    const source = safetySession()
    const human = () => projectLivePreviewPlayers(source).find((player) => player.id === 'human')!
    expect(human().status).toBe('nominated+pos')
    source.view.safety!.posWinnerId = 'lia'
    expect(projectLivePreviewPlayers(source).find((player) => player.id === 'lia')!.status).toBe(
      'loh+pos'
    )
    source.view.phase = 'social_2'
    expect(projectLivePreviewPlayers(source).find((player) => player.id === 'lia')!.status).toBe(
      'loh'
    )
    expect(human().status).toBe('nominated')
  })

  it('recognizes the actual human ID and clears completed-day roles at the public Day 2 boundary', () => {
    const source = session()
    source.view.player.id = 'rae'
    source.view.phase = 'week_start'
    source.view.day = 2
    source.view.revision = 25
    source.view.activeActorIds = source.view.activeActorIds.filter((id) => id !== 'finn')
    delete source.view.nominations
    source.view.dayCycle = {
      day: 2,
      completedDay: 1,
      previousLohId: 'lia',
      lohId: null,
      activeActorIds: [...source.view.activeActorIds],
      evictedId: 'finn',
      playerEliminated: false,
      canAdvance: false,
      complete: true,
      pulseChronicles: [],
      broadcasts: [],
    }
    const state = createLivePreviewPresentationStore(source).getState()

    expect(state.game).toMatchObject({
      week: 2,
      phase: 'week_start',
      lohId: null,
      prevHohId: 'lia',
      nomineeIds: [],
      posWinnerId: null,
    })
    expect(state.game.players.find((player) => player.id === 'finn')!.status).toBe('evicted')
    expect(state.game.players.find((player) => player.id === 'lia')!.status).toBe('active')
    expect(state.game.players.filter((player) => player.isUser).map((player) => player.id)).toEqual(
      ['rae']
    )
    expect(state.social.energyBank).toEqual({ rae: 20 })
  })

  it('copies public broadcasts without importing private event fields or inventing a timestamp', () => {
    const source = session()
    source.view.nominations!.broadcasts = [
      {
        id: 'public-nominations',
        text: 'Lia is preparing nominations.',
        type: 'game',
        phase: 'nominations',
        templateId: 'nominations.preparing',
      },
    ]
    Object.assign(source.view.nominations!.broadcasts[0], {
      reason: 'PRIVATE_EVENT_REASON_SENTINEL',
      payload: { target: 'PRIVATE_TARGET_SENTINEL' },
    })
    const state = createLivePreviewPresentationStore(source).getState()

    expect(state.game.tvFeed).toEqual([
      {
        id: 'public-nominations',
        text: 'Lia is preparing nominations.',
        type: 'game',
        timestamp: 0,
        source: 'system',
        channels: ['mainLog', 'tv'],
        meta: { phase: 'nominations', week: 1, broadcastTemplateId: 'nominations.preparing' },
      },
    ])
    expect(JSON.stringify(state)).not.toContain('SENTINEL')
    expect(state.game.broadcastQueue).toEqual([])
  })

  it('blocks ordinary gameplay, profile, persistence and thunk actions before they execute', () => {
    const store = createLivePreviewPresentationStore(session())
    const initial = store.getState()
    const listener = vi.fn()
    const thunk = vi.fn()
    store.subscribe(listener)
    for (const type of [
      'game/advance',
      'game/resetGame',
      'game/importState',
      'game/consumeBroadcastEvent',
      'game/claimActiveBroadcastEvent',
      'social/applyEnergyDelta',
      'social/replaceRealityState',
      'profiles/enterGuestMode',
      'settings/setAudio',
      'vip/initialize/pending',
    ])
      store.dispatch({ type, payload: { game: { phase: 'jury' }, playerId: 'human', delta: 999 } })
    const dispatchUnknown = store.dispatch as (action: unknown) => unknown
    dispatchUnknown(thunk)
    dispatchUnknown(null)
    dispatchUnknown(Promise.resolve({ type: 'game/advance' }))

    expect(thunk).not.toHaveBeenCalled()
    expect(listener).not.toHaveBeenCalled()
    expect(store.getState()).toBe(initial)
  })

  it('updates from server envelopes without aliasing them and ignores an older same-season revision', () => {
    const original = session()
    const store = createLivePreviewPresentationStore(original)
    const next = session()
    next.view.revision = 4
    next.view.phase = 'nomination_results'
    next.view.nominations!.nomineeIds = ['human', 'rae']
    next.view.player.resources.energy = 17
    store.dispatch(replaceLivePreviewSession(next))
    const updated = store.getState()

    expect(updated.game.phase).toBe('nomination_results')
    expect(updated.game.players.find((player) => player.id === 'human')!.status).toBe('nominated')
    expect(updated.social.energyBank.human).toBe(17)
    next.view.nominations!.nomineeIds.push('finn')
    next.view.player.resources.energy = 900
    next.cast[0].name = 'MUTATED_INPUT_SENTINEL'
    expect(updated.game.nomineeIds).toEqual(['human', 'rae'])
    expect(updated.social.energyBank.human).toBe(17)
    expect(JSON.stringify(updated)).not.toContain('MUTATED_INPUT_SENTINEL')

    store.dispatch(replaceLivePreviewSession(original))
    expect(store.getState()).toBe(updated)
    const fresh = session()
    fresh.view.seasonId = 'preview-presentation-2'
    store.dispatch(replaceLivePreviewSession(fresh))
    expect(store.getState().preview).toEqual({ seasonId: 'preview-presentation-2', revision: 0 })
    expect(store.getState().game.nomineeIds).toEqual([])
  })

  it('refuses unsupported presentation phases without silently substituting another stage', () => {
    const source = session()
    source.view.phase = 'unexpected_future_phase'
    expect(() => createLivePreviewPresentationStore(source)).toThrow(
      'Unsupported LIVE preview presentation phase'
    )
  })

  it('mounts the real TV frame, roster and dock without a singleton, autosave, network or local advancement', () => {
    vi.useFakeTimers()
    localStorage.setItem('bbmobilenew_profiles_v1', 'UNTOUCHED_PROFILE_SENTINEL')
    localStorage.setItem('bbmobilenew_settings_v1', 'UNTOUCHED_SETTINGS_SENTINEL')
    const write = vi.spyOn(localStorage, 'setItem')
    const remove = vi.spyOn(localStorage, 'removeItem')
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    const source = session()
    const store = createLivePreviewPresentationStore(source)
    const initial = store.getState()
    const play = vi.fn()
    const social = vi.fn()

    const { container } = render(
      <Provider store={store}>
        <MemoryRouter>
          <SharedPresentation onPlay={play} onSocial={social} />
        </MemoryRouter>
      </Provider>
    )

    expect(screen.getByRole('region', { name: 'Live game events display' })).toHaveTextContent(
      'social_1'
    )
    expect(container.querySelector('.tv-zone__bezel-frame')).not.toBeNull()
    expect(container.querySelector('.game-control-dock__shell')).not.toBeNull()
    expect(container.querySelectorAll('li[data-player-id]')).toHaveLength(8)
    fireEvent.click(screen.getByRole('button', { name: 'Social' }))
    fireEvent.click(screen.getByRole('button', { name: 'Advance to next phase' }))
    act(() => vi.advanceTimersByTime(6_000))

    expect(play).toHaveBeenCalledTimes(1)
    expect(social).toHaveBeenCalledTimes(1)
    expect(store.getState()).toBe(initial)
    expect(fetch).not.toHaveBeenCalled()
    expect(write).not.toHaveBeenCalled()
    expect(remove).not.toHaveBeenCalled()
    expect(localStorage.getItem('bbmobilenew_profiles_v1')).toBe('UNTOUCHED_PROFILE_SENTINEL')
    expect(localStorage.getItem('bbmobilenew_settings_v1')).toBe('UNTOUCHED_SETTINGS_SENTINEL')

    const next = session()
    next.view.phase = 'nominations'
    next.view.revision = 2
    act(() => store.dispatch(replaceLivePreviewSession(next)))
    expect(screen.getByRole('region', { name: 'Live game events display' })).toHaveTextContent(
      'nominations'
    )
    expect(fetch).not.toHaveBeenCalled()
    expect(write).not.toHaveBeenCalled()
  })
})

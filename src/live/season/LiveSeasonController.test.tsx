import { act, cleanup, render, screen, fireEvent } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RootState } from '../../store/store'
import type { LiveSeasonClientState } from './client'
import type { LiveSeasonContext, LiveSeasonReplyReceipt } from './protocol'
import LiveSeasonController from './LiveSeasonController'
import LiveSeasonActivation from './LiveSeasonActivation'
import { MemoryRouter } from 'react-router'
import { liveAccessScope, retryLiveAccess, setLiveAccessStatus, useLiveAccess } from './accessState'
import { createIncomingInteraction } from '../../social/incomingInteractionFactory'
import { selectLiveInitiative } from './incoming'
import { LIVE_INITIATIVE_IDLE_MS, LIVE_INITIATIVE_POLL_MS } from './initiativeScheduling'

const mocked = vi.hoisted(() => ({
  state: {} as RootState,
  client: {} as LiveSeasonClientState,
  receiptHandler: null as ((receipt: LiveSeasonReplyReceipt) => void) | null,
  dispatch: vi.fn(),
  setScope: vi.fn(),
  refresh: vi.fn(),
  send: vi.fn(),
  applyEffect: vi.fn(),
  driverRunning: false,
  runtimeEnabled: true,
  pilotOrigin: null as string | null,
  adultAgeConfirmed: true,
  checkAccess: vi.fn<(path: string, init?: RequestInit) => Promise<Response>>(),
  getVipProof: vi.fn(),
  syncVip: vi.fn(),
  storeListeners: new Set<() => void>(),
}))

vi.mock('../../store/hooks', () => ({
  useAppSelector: (selector: (state: RootState) => unknown) => selector(mocked.state),
}))
vi.mock('react-redux', () => {
  const store = {
    getState: () => mocked.state,
    dispatch: mocked.dispatch,
    subscribe: (listener: () => void) => {
      mocked.storeListeners.add(listener)
      return () => {
        mocked.storeListeners.delete(listener)
      }
    },
  }
  return { useStore: () => store }
})
vi.mock('../../social/socialAIDriver', () => ({
  getStatus: () => ({ running: mocked.driverRunning }),
}))
vi.mock('../../i18n', () => ({ useI18n: () => ({ language: 'en-US' }) }))
vi.mock('../../social/socialSlice', () => ({
  openIncomingInbox: (payload: unknown) => ({ type: 'social/openIncomingInbox', payload }),
  openSocialPanel: (payload: unknown) => ({ type: 'social/openSocialPanel', payload }),
}))
vi.mock('./runtime', () => ({
  get isLiveSeasonRuntime() {
    return mocked.runtimeEnabled
  },
}))
vi.mock('./pilotTransport', () => ({
  get liveSeasonPilotOrigin() {
    return mocked.pilotOrigin
  },
  fetchLiveSeasonPilot: mocked.checkAccess,
  syncLiveSeasonVip: mocked.syncVip,
}))
vi.mock('../../vip/vipPurchaseService', () => ({ getLiveVipPurchaseProof: mocked.getVipProof }))
vi.mock('../../safety/playerSafety', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../safety/playerSafety')>()),
  canUseAdultServices: () => mocked.adultAgeConfirmed,
}))
vi.mock('../../safety/usePlayerSafety', () => ({
  usePlayerSafety: () => (mocked.adultAgeConfirmed ? { ageBand: 'adult' } : null),
}))
vi.mock('./coordinator', () => ({
  applyLiveConversationReceipt: (...args: unknown[]) => mocked.applyEffect(...args),
}))
vi.mock('./context', () => ({
  buildLiveSeasonContext: (state: RootState, targetId: string) => {
    const human = state.game.players.find((player) => player.isUser)
    return {
      seasonId: state.game.gameId,
      day: state.game.week,
      phase: state.game.phase,
      humanActive: human?.status !== 'evicted' && human?.status !== 'jury',
      gameOver: state.finale?.isComplete === true,
      nomineeIds: state.game.nomineeIds,
      actor: { id: targetId },
    } as LiveSeasonContext
  },
  getLiveSeasonContextKey: (context: LiveSeasonContext) =>
    `${context.seasonId}:${context.day}:${context.phase}:${context.actor.id}:${JSON.stringify(context.nomineeIds)}`,
}))
vi.mock('./client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./client')>()),
  useLiveSeasonClient: () => mocked.client,
  liveSeasonClient: {
    setScope: mocked.setScope,
    refresh: mocked.refresh,
    send: mocked.send,
    onReceipt: (handler: (receipt: LiveSeasonReplyReceipt) => void) => {
      mocked.receiptHandler = handler
      return () => {
        mocked.receiptHandler = null
      }
    },
    getSnapshot: () => mocked.client,
  },
}))

beforeEach(() => {
  vi.useFakeTimers()
  vi.clearAllMocks()
  mocked.driverRunning = false
  mocked.runtimeEnabled = true
  mocked.pilotOrigin = null
  mocked.adultAgeConfirmed = true
  mocked.checkAccess.mockReset()
  setLiveAccessStatus(liveAccessScope('live-run', 'player'), 'checking')
  mocked.storeListeners.clear()
  mocked.receiptHandler = null
  mocked.send.mockResolvedValue(undefined)
  mocked.refresh.mockResolvedValue(undefined)
  mocked.state = {
    game: {
      gameId: 'live-run',
      week: 2,
      phase: 'social_1',
      nomineeIds: [],
      liveSeason: { enabled: true, version: 1, weekendsEnabled: false, appliedReplyIds: [] },
      players: [
        { id: 'human', name: 'You', status: 'active', isUser: true },
        { id: 'lia', name: 'Lia', status: 'loh' },
      ],
    },
    social: { panelOpen: false },
    finale: { isComplete: false },
  } as unknown as RootState
  mocked.client = {
    seasonId: 'live-run',
    day: 2,
    loading: false,
    busy: false,
    pending: null,
    session: {
      seasonId: 'live-run',
      configured: true,
      available: true,
      messages: [],
    },
  } as unknown as LiveSeasonClientState
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

it('refreshes shared availability at the stated reset while the same season stays open', async () => {
  mocked.client.session!.available = false
  mocked.client.session!.reason = 'global_budget_limit'
  mocked.client.session!.budgetResetsAt = Date.now() + 4000
  render(<LiveSeasonController />)
  expect(mocked.refresh).toHaveBeenCalledOnce()
  await act(async () => vi.advanceTimersByTimeAsync(3999))
  expect(mocked.refresh).toHaveBeenCalledOnce()
  await act(async () => vi.advanceTimersByTimeAsync(1))
  expect(mocked.refresh).toHaveBeenCalledTimes(2)
  expect(mocked.send).not.toHaveBeenCalled()
  expect(mocked.setScope).toHaveBeenCalledExactlyOnceWith('live-run', 2)
})

it('refreshes the gateway entitlement from the Confessional route', async () => {
  mocked.pilotOrigin = 'https://test.supabase.co/functions/v1'
  mocked.state.profiles = { isGuest: false, activeProfileId: 'player' } as RootState['profiles']
  mocked.state.vip = { isActive: true } as RootState['vip']
  mocked.client.session!.managedConnection = true
  mocked.client.session!.limit = {} as NonNullable<LiveSeasonClientState['session']>['limit']
  mocked.getVipProof.mockResolvedValueOnce({ platform: 'ios', productId: 'vip', proof: 'fixture' })
  mocked.syncVip.mockResolvedValueOnce(new Response(null, { status: 200 }))
  render(<LiveSeasonController active={false} confessionalActive />)
  await act(async () => Promise.resolve())
  expect(mocked.syncVip).toHaveBeenCalledWith(
    { platform: 'ios', productId: 'vip', proof: 'fixture' },
    expect.any(AbortSignal)
  )
  expect(mocked.refresh).toHaveBeenCalledTimes(2)
  expect(mocked.send).not.toHaveBeenCalled()
})

describe('normal-season LIVE controller', () => {
  it('schedules hosted housemate initiatives only after profile consent', async () => {
    mocked.pilotOrigin = 'https://live.example.test'
    mocked.state.profiles = {
      activeProfileId: 'player',
      isGuest: false,
      profiles: [{ id: 'player', name: 'You', avatar: '', createdAt: '2026-12-01' }],
    }
    const { rerender } = render(<LiveSeasonController />)
    await act(async () => vi.advanceTimersByTimeAsync(5000))
    expect(mocked.refresh).toHaveBeenCalledOnce()
    expect(mocked.send).not.toHaveBeenCalled()
    mocked.state.profiles.profiles[0].liveChatConsent = 'allowed'
    rerender(<LiveSeasonController />)
    await act(async () => vi.advanceTimersByTimeAsync(5000))
    expect(mocked.send).toHaveBeenCalledOnce()
    mocked.state.profiles.profiles[0].liveChatConsent = 'off'
    mocked.state.game.week = 3
    rerender(<LiveSeasonController />)
    await act(async () => vi.advanceTimersByTimeAsync(5000))
    expect(mocked.setScope).toHaveBeenLastCalledWith(
      null,
      3,
      2,
      expect.objectContaining({ profileId: 'player' })
    )
    expect(mocked.send).toHaveBeenCalledOnce()
  })

  it('can attach the desktop chat to an in-progress Classic run without resetting it', () => {
    mocked.state.game.liveSeason = undefined
    render(<LiveSeasonController />)
    expect(mocked.dispatch.mock.calls.map(([action]) => action.type)).toEqual([
      'game/configureClassicLiveChat',
    ])
    expect(mocked.state.game.gameId).toBe('live-run')
  })

  it('checks private iOS access in the background and enables chat only when approved', async () => {
    mocked.pilotOrigin = 'https://live.example.test'
    mocked.state.game.liveSeason = undefined
    mocked.state.profiles = { isGuest: false, activeProfileId: 'player' } as RootState['profiles']
    mocked.checkAccess
      .mockResolvedValueOnce(Response.json({ available: false }, { status: 401 }))
      .mockResolvedValueOnce(Response.json({ available: true }))

    const { rerender } = render(<LiveSeasonController />)
    expect(mocked.checkAccess).toHaveBeenCalledWith(
      '/live-season/access',
      expect.objectContaining({ signal: expect.any(AbortSignal) })
    )
    expect(mocked.dispatch).not.toHaveBeenCalled()
    await act(async () => undefined)
    expect(mocked.dispatch).not.toHaveBeenCalled()

    await act(async () => {
      mocked.state.game.week = 3
      rerender(<LiveSeasonController />)
    })
    expect(mocked.dispatch.mock.calls.map(([action]) => action.type)).toEqual([
      'game/configureClassicLiveChat',
    ])
  })

  it('checks hosted access after age confirmation during the same Classic season', async () => {
    mocked.pilotOrigin = 'https://live.example.test'
    mocked.adultAgeConfirmed = false
    mocked.state.game.liveSeason = undefined
    mocked.state.profiles = { isGuest: false, activeProfileId: 'player' } as RootState['profiles']
    mocked.checkAccess.mockResolvedValue(Response.json({ available: true }))

    const { rerender } = render(<LiveSeasonController />)
    expect(mocked.checkAccess).not.toHaveBeenCalled()

    await act(async () => {
      mocked.adultAgeConfirmed = true
      rerender(<LiveSeasonController />)
    })
    expect(mocked.checkAccess).toHaveBeenCalledTimes(1)
    expect(mocked.dispatch).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'game/configureClassicLiveChat' })
    )
  })

  it('shows a sign-in path instead of hiding chat after a rejected access check; retry attaches to the same season', async () => {
    mocked.pilotOrigin = 'https://live.example.test'
    mocked.state.game.liveSeason = undefined
    mocked.state.profiles = { isGuest: false, activeProfileId: 'player' } as RootState['profiles']
    mocked.checkAccess
      .mockResolvedValueOnce(Response.json({}, { status: 401 }))
      .mockResolvedValueOnce(Response.json({ available: true }))
    render(
      <MemoryRouter>
        <LiveSeasonController />
        <LiveSeasonActivation seasonId="live-run" profileId="player" targetName="Lia" />
      </MemoryRouter>
    )
    await act(async () => undefined)
    fireEvent.click(screen.getByRole('button', { name: 'Your message' }))
    expect(screen.getByText('Sign in to chat.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeVisible()
    expect(mocked.dispatch).not.toHaveBeenCalled()
    await act(async () => retryLiveAccess())
    expect(mocked.checkAccess).toHaveBeenCalledTimes(2)
    expect(mocked.dispatch).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'game/configureClassicLiveChat' })
    )
    expect(mocked.state.game.gameId).toBe('live-run')
  })

  it('reports a timeout and permits retry without waiting for another day', async () => {
    mocked.pilotOrigin = 'https://live.example.test'
    mocked.state.game.liveSeason = undefined
    mocked.state.profiles = { isGuest: false, activeProfileId: 'player' } as RootState['profiles']
    mocked.checkAccess
      .mockImplementationOnce(() => new Promise(() => undefined))
      .mockResolvedValueOnce(Response.json({ available: true }))
    function Status() {
      return <span>{useLiveAccess().status}</span>
    }
    render(
      <>
        <LiveSeasonController />
        <Status />
      </>
    )
    expect(screen.getByText('checking')).toBeInTheDocument()
    act(() => vi.advanceTimersByTime(15_000))
    expect(screen.getByText('unavailable')).toBeInTheDocument()
    await act(async () => retryLiveAccess())
    expect(mocked.dispatch).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'game/configureClassicLiveChat' })
    )
  })

  it('starts at most one initiative per game day and waits for that day status', () => {
    const { rerender } = render(<LiveSeasonController />)
    expect(mocked.send).not.toHaveBeenCalled()
    act(() => vi.advanceTimersByTime(LIVE_INITIATIVE_IDLE_MS))
    expect(mocked.send).toHaveBeenCalledTimes(1)
    expect(mocked.send).toHaveBeenCalledWith(
      expect.objectContaining({ day: 2, actor: { id: 'lia' } }),
      '',
      'initiative',
      'initiative:live-run:2'
    )
    rerender(<LiveSeasonController />)
    expect(mocked.send).toHaveBeenCalledTimes(1)

    mocked.state.game.week = 3
    rerender(<LiveSeasonController />)
    expect(mocked.send).toHaveBeenCalledTimes(1)
    mocked.client = { ...mocked.client, day: 3 }
    rerender(<LiveSeasonController />)
    act(() => vi.advanceTimersByTime(LIVE_INITIATIVE_IDLE_MS))
    expect(mocked.send).toHaveBeenCalledTimes(2)
    expect(mocked.send.mock.calls[1][3]).toBe('initiative:live-run:3')
  })

  it('uses the existing daily opener for a housemate whose shared agreement comes due', () => {
    mocked.state.game.players.push({
      ...mocked.state.game.players[1],
      id: 'rae',
      name: 'Rae',
      status: 'active',
    })
    mocked.state.social.commitments = [
      {
        id: 'lia-vote-commitment',
        interactionId: 'lia-deal',
        promisorId: 'human',
        beneficiaryId: 'lia',
        kind: 'vote_to_keep',
        createdWeek: 1,
        dueWeek: 2,
        status: 'pending',
      },
    ]
    render(<LiveSeasonController />)
    act(() => vi.advanceTimersByTime(LIVE_INITIATIVE_IDLE_MS))
    expect(mocked.send).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ day: 2, actor: { id: 'lia' } }),
      '',
      'initiative',
      'initiative:live-run:2'
    )
  })

  it('keeps the saved initiative available for Incoming without requesting another', () => {
    mocked.client.session!.messages = [
      {
        id: 'initiative-2',
        requestId: 'initiative:live-run:2',
        day: 2,
        phase: 'social_1',
        kind: 'initiative',
        targetId: 'lia',
        role: 'assistant',
        text: 'Имам предложение.',
      },
    ]
    const { container } = render(<LiveSeasonController />)
    act(() => vi.advanceTimersByTime(LIVE_INITIATIVE_IDLE_MS))
    expect(container).toBeEmptyDOMElement()
    expect(mocked.send).not.toHaveBeenCalled()
    expect(selectLiveInitiative(mocked.state.game, mocked.client)).toMatchObject({
      id: 'initiative-2',
      text: 'Имам предложение.',
    })
  })

  it('runs the house-story pilot without generating an automatic greeting even with chat configured', () => {
    mocked.state.game.liveSeason = {
      version: 1,
      enabled: true,
      weekendsEnabled: false,
      houseStoryVersion: 1,
      appliedReplyIds: [],
    }
    render(<LiveSeasonController />)
    act(() => vi.advanceTimersByTime(2 * LIVE_INITIATIVE_IDLE_MS))
    expect(mocked.send).not.toHaveBeenCalled()
    expect(mocked.storeListeners.size).toBe(0)
  })

  it('does not start provider work in ordinary seasons, off the game screen, or after elimination', () => {
    mocked.runtimeEnabled = false
    mocked.state.game.liveSeason = undefined
    const { rerender } = render(<LiveSeasonController />)
    expect(mocked.send).not.toHaveBeenCalled()
    expect(mocked.refresh).not.toHaveBeenCalled()
    expect(mocked.dispatch).not.toHaveBeenCalled()
    mocked.runtimeEnabled = true
    mocked.state.game.liveSeason = {
      enabled: true,
      version: 1,
      weekendsEnabled: false,
      appliedReplyIds: [],
    }
    rerender(<LiveSeasonController active={false} />)
    expect(mocked.send).not.toHaveBeenCalled()
    mocked.state.game.players[0].status = 'jury'
    rerender(<LiveSeasonController />)
    expect(mocked.send).not.toHaveBeenCalled()
    mocked.state.game.players[0].status = 'active'
    mocked.state.finale.isComplete = true
    rerender(<LiveSeasonController />)
    expect(mocked.send).not.toHaveBeenCalled()
  })

  it('forwards delivered and late replies to the canonical coordinator for a visible result', () => {
    render(<LiveSeasonController />)
    const receipt: LiveSeasonReplyReceipt = {
      requestId: 'reply-1',
      seasonId: 'live-run',
      day: 2,
      phase: 'social_1',
      targetId: 'lia',
      contextKey: 'live-run:2:social_1:lia:[]',
      kind: 'chat',
      text: 'Ще обмисля предложението.',
      effect: { warmth: 0, trust: 1, respect: 0, suspicion: 0 },
    }
    act(() => mocked.receiptHandler?.(receipt))
    expect(mocked.applyEffect).toHaveBeenCalledTimes(1)
    mocked.state.game.nomineeIds = ['nova', 'ali']
    act(() => mocked.receiptHandler?.(receipt))
    mocked.state.game.nomineeIds = []
    mocked.state.game.phase = 'social_2'
    act(() => mocked.receiptHandler?.(receipt))
    mocked.state.game.phase = 'social_1'
    mocked.state.game.week = 3
    act(() => mocked.receiptHandler?.(receipt))
    mocked.state.game.week = 2
    mocked.state.game.gameId = 'different-run'
    act(() => mocked.receiptHandler?.(receipt))
    expect(mocked.applyEffect).toHaveBeenCalledTimes(5)
  })

  it('uses the existing incoming offer instead of paying for a duplicate opener', () => {
    mocked.state.game.players.push({ id: 'finn', name: 'Finn', status: 'active', avatar: '' })
    mocked.state.social.incomingInteractions = [
      createIncomingInteraction({
        id: 'existing-offer',
        fromId: 'lia',
        type: 'deal_offer',
        text: 'Can we make a deal?',
        week: 2,
        phase: 'social_1',
        mode: 'normal',
        responsePolicy: 'required',
      }),
    ]
    render(<LiveSeasonController />)
    act(() => vi.advanceTimersByTime(LIVE_INITIATIVE_IDLE_MS * 2))
    expect(mocked.send).not.toHaveBeenCalled()
  })

  it('leaves a scripted offer unread and unresolved until the player acts in Incoming', () => {
    mocked.state.game.players.push({ id: 'finn', name: 'Finn', status: 'active', avatar: '' })
    const offer = createIncomingInteraction({
      id: 'existing-offer',
      fromId: 'lia',
      type: 'deal_offer',
      text: 'Can we make a deal?',
      week: 2,
      phase: 'social_1',
      mode: 'normal',
      responsePolicy: 'required',
    })
    mocked.state.social.incomingInteractions = [offer]
    const { container } = render(<LiveSeasonController />)
    act(() => vi.advanceTimersByTime(LIVE_INITIATIVE_IDLE_MS))
    expect(container).toBeEmptyDOMElement()
    expect(mocked.dispatch).not.toHaveBeenCalled()
    expect(offer.read).toBe(false)
    expect(offer.resolved).toBe(false)
  })

  it('waits for ordinary AI work, then rechecks the fresh scope before one initiative', () => {
    mocked.driverRunning = true
    render(<LiveSeasonController />)
    act(() => vi.advanceTimersByTime(1500))
    expect(mocked.send).not.toHaveBeenCalled()
    mocked.driverRunning = false
    act(() => vi.advanceTimersByTime(LIVE_INITIATIVE_POLL_MS + LIVE_INITIATIVE_IDLE_MS))
    expect(mocked.send).toHaveBeenCalledTimes(1)
    expect(mocked.storeListeners.size).toBe(0)
  })

  it('cancels a deferred initiative when the user advances or starts a free chat', () => {
    const { rerender } = render(<LiveSeasonController />)
    act(() => vi.advanceTimersByTime(400))
    mocked.state.game.phase = 'social_2'
    rerender(<LiveSeasonController />)
    act(() => vi.advanceTimersByTime(2000))
    expect(mocked.send).not.toHaveBeenCalled()
    mocked.state.game.phase = 'social_1'
    rerender(<LiveSeasonController />)
    mocked.client.busy = true
    act(() => vi.advanceTimersByTime(LIVE_INITIATIVE_IDLE_MS))
    expect(mocked.send).not.toHaveBeenCalled()
  })

  it('honors legacy offer dates and does not let expired offers block a new initiative', () => {
    mocked.state.game.players.push({ id: 'finn', name: 'Finn', status: 'active', avatar: '' })
    const offer = createIncomingInteraction({
      id: 'legacy-offer',
      fromId: 'lia',
      type: 'deal_offer',
      text: 'Can we make a deal?',
      week: 2,
      phase: 'social_1',
      mode: 'normal',
      responsePolicy: 'required',
    })
    delete offer.createdDay
    mocked.state.social.incomingInteractions = [offer]
    const { unmount } = render(<LiveSeasonController />)
    act(() => vi.advanceTimersByTime(LIVE_INITIATIVE_IDLE_MS))
    expect(mocked.send).not.toHaveBeenCalled()
    unmount()
    offer.deadline = { day: 1, phase: 'week_end', policy: 'AUTO_DECLINE' }
    render(<LiveSeasonController />)
    act(() => vi.advanceTimersByTime(LIVE_INITIATIVE_IDLE_MS))
    expect(mocked.send).toHaveBeenCalledTimes(1)
  })
})

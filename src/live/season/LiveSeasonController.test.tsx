import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RootState } from '../../store/store'
import type { LiveSeasonClientState } from './client'
import type { LiveSeasonContext, LiveSeasonReplyReceipt } from './protocol'
import LiveSeasonController from './LiveSeasonController'

const mocked = vi.hoisted(() => ({
  state: {} as RootState,
  client: {} as LiveSeasonClientState,
  receiptHandler: null as ((receipt: LiveSeasonReplyReceipt) => void) | null,
  dispatch: vi.fn(),
  setScope: vi.fn(),
  refresh: vi.fn(),
  send: vi.fn(),
  applyEffect: vi.fn(),
}))

vi.mock('../../store/hooks', () => ({
  useAppSelector: (selector: (state: RootState) => unknown) => selector(mocked.state),
}))
vi.mock('react-redux', () => ({
  useStore: () => ({ getState: () => mocked.state, dispatch: mocked.dispatch }),
}))
vi.mock('../../i18n', () => ({ useI18n: () => ({ language: 'bg-BG' }) }))
vi.mock('../../social/socialSlice', () => ({
  openSocialPanel: (payload: unknown) => ({ type: 'social/openSocialPanel', payload }),
}))
vi.mock('./runtime', () => ({ isLiveSeasonRuntime: true }))
vi.mock('./effects', () => ({
  applyLiveSeasonReplyEffect: (...args: unknown[]) => mocked.applyEffect(...args),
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
vi.mock('./client', () => ({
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
  },
}))

beforeEach(() => {
  vi.clearAllMocks()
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

afterEach(cleanup)

describe('normal-season LIVE controller', () => {
  it('starts at most one initiative per game day and waits for that day status', () => {
    const { rerender } = render(<LiveSeasonController />)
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
    mocked.client.day = 3
    rerender(<LiveSeasonController />)
    expect(mocked.send).toHaveBeenCalledTimes(2)
    expect(mocked.send.mock.calls[1][3]).toBe('initiative:live-run:3')
  })

  it('does not request another initiative when the saved day already has one', () => {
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
    render(<LiveSeasonController />)
    expect(mocked.send).not.toHaveBeenCalled()
    expect(screen.getByText('Lia иска да говорите.')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Отвори разговора' }))
    expect(mocked.dispatch).toHaveBeenCalledWith({
      type: 'social/openSocialPanel',
      payload: { targetId: 'lia', actionId: 'live_chat' },
    })
    expect(screen.queryByText('Lia иска да говорите.')).not.toBeInTheDocument()
  })

  it('does not start provider work in ordinary seasons, off the game screen, or after elimination', () => {
    mocked.state.game.liveSeason = undefined
    const { rerender } = render(<LiveSeasonController />)
    expect(mocked.send).not.toHaveBeenCalled()
    expect(mocked.refresh).not.toHaveBeenCalled()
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

  it('rejects a late response after phase, day, season or public nominations change', () => {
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
    expect(mocked.applyEffect).toHaveBeenCalledTimes(1)
  })
})

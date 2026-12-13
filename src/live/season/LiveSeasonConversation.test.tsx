import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RootState } from '../../store/store'
import type { Player } from '../../types'
import type { LiveSeasonClientState } from './client'
import type { LiveSeasonContext } from './protocol'
import LiveSeasonConversation from './LiveSeasonConversation'
import LiveSeasonSettings from './LiveSeasonSettings'

const mocked = vi.hoisted(() => ({
  state: {} as RootState,
  client: {} as LiveSeasonClientState,
  language: 'bg-BG',
  local: true,
  send: vi.fn(),
  configure: vi.fn(),
  retry: vi.fn(),
  refresh: vi.fn(),
}))

vi.mock('../../store/hooks', () => ({
  useAppSelector: (selector: (state: RootState) => unknown) => selector(mocked.state),
}))
vi.mock('react-redux', () => ({
  useStore: () => ({ getState: () => mocked.state }),
}))
vi.mock('../../i18n', () => ({ useI18n: () => ({ language: mocked.language }) }))
vi.mock('./runtime', () => ({
  get isLiveSeasonRuntime() {
    return mocked.local
  },
}))
vi.mock('./context', () => ({
  buildLiveSeasonContext: (state: RootState, targetId: string) =>
    ({
      seasonId: state.game.gameId,
      day: state.game.week,
      phase: state.game.phase,
      actor: { id: targetId },
    }) as LiveSeasonContext,
}))
vi.mock('./client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./client')>()
  return {
    ...actual,
    useLiveSeasonClient: () => mocked.client,
    liveSeasonClient: {
      send: mocked.send,
      configure: mocked.configure,
      retry: mocked.retry,
      refresh: mocked.refresh,
    },
  }
})

const human: Player = { id: 'human', name: 'You', avatar: '', isUser: true, status: 'active' }
const lia: Player = { id: 'lia', name: 'Lia', avatar: '', status: 'loh' }
const finn: Player = { id: 'finn', name: 'Finn', avatar: '', status: 'active' }

beforeEach(() => {
  vi.clearAllMocks()
  mocked.language = 'bg-BG'
  mocked.local = true
  mocked.send.mockResolvedValue(undefined)
  mocked.configure.mockResolvedValue(undefined)
  mocked.retry.mockResolvedValue(undefined)
  mocked.refresh.mockResolvedValue(undefined)
  mocked.state = {
    game: {
      gameId: 'live-run',
      week: 7,
      phase: 'social_1',
      liveSeason: { enabled: true, version: 1, weekendsEnabled: false, appliedReplyIds: [] },
      players: [human, lia, finn],
    },
  } as unknown as RootState
  mocked.client = {
    seasonId: 'live-run',
    day: 7,
    loading: false,
    busy: false,
    pending: null,
    error: null,
    notice: null,
    session: {
      seasonId: 'live-run',
      csrfToken: 'csrf',
      available: true,
      configured: true,
      verified: true,
      provider: 'gemini',
      model: 'gemini-3.1-flash-lite',
      messages: [
        {
          id: 'lia-1',
          requestId: 'request-1',
          targetId: 'lia',
          role: 'assistant',
          text: 'Помня предложението ти за Нова.',
          day: 1,
          phase: 'social_1',
          kind: 'chat',
        },
        {
          id: 'finn-1',
          requestId: 'request-2',
          targetId: 'finn',
          role: 'assistant',
          text: 'Това е личният разговор с Finn.',
          day: 3,
          phase: 'social_2',
          kind: 'chat',
        },
      ],
      limit: {
        dailyReplies: 30,
        deliveredReplies: 2,
        remainingReplies: 28,
        seasonRequests: 20,
        seasonRequestLimit: 200,
        committedMicroEur: 20_000,
        seasonLimitMicroEur: 400_000,
        globalCommittedMicroEur: 20_000,
        globalLimitMicroEur: 600_000,
      },
    },
  }
})

afterEach(cleanup)

describe('LIVE conversation within the normal Social panel', () => {
  it('supports later game days and shows only the selected housemate history across days', () => {
    const { rerender } = render(<LiveSeasonConversation target={lia} />)
    expect(screen.getByRole('textbox', { name: 'Твоето съобщение' })).toBeEnabled()
    expect(screen.getByText('28/30 за Ден 7')).toBeInTheDocument()
    expect(screen.getByText('Помня предложението ти за Нова.')).toBeInTheDocument()
    expect(screen.queryByText('Това е личният разговор с Finn.')).not.toBeInTheDocument()
    expect(within(screen.getByRole('log')).getByText('Ден 1')).toBeInTheDocument()

    rerender(<LiveSeasonConversation target={finn} />)
    expect(screen.getByText('Това е личният разговор с Finn.')).toBeInTheDocument()
    expect(screen.queryByText('Помня предложението ти за Нова.')).not.toBeInTheDocument()
  })

  it('keeps history readable in a closed phase and blocks sending', () => {
    mocked.state.game.phase = 'loh_comp'
    render(<LiveSeasonConversation target={lia} />)
    expect(screen.getByText('Помня предложението ти за Нова.')).toBeInTheDocument()
    expect(screen.getByText(/Разговорите са затворени/)).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Твоето съобщение' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Изпрати' })).toBeDisabled()
  })

  it('takes fresh run and phase context when sending and clears only a confirmed draft', async () => {
    render(<LiveSeasonConversation target={lia} />)
    const input = screen.getByRole('textbox', { name: 'Твоето съобщение' })
    fireEvent.change(input, { target: { value: 'Нека обсъдим следващия вот.' } })
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Изпрати' })))
    expect(mocked.send).toHaveBeenCalledWith(
      expect.objectContaining({
        seasonId: 'live-run',
        day: 7,
        phase: 'social_1',
        actor: { id: 'lia' },
      }),
      'Нека обсъдим следващия вот.'
    )
    expect(input).toHaveValue('')
  })

  it('preserves a draft on failure and keeps separate drafts for each housemate', async () => {
    mocked.send.mockRejectedValue(new Error('network_unknown'))
    const { rerender } = render(<LiveSeasonConversation target={lia} />)
    const input = screen.getByRole('textbox', { name: 'Твоето съобщение' })
    fireEvent.change(input, { target: { value: 'Въпрос за Lia' } })
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Изпрати' })))
    expect(input).toHaveValue('Въпрос за Lia')
    rerender(<LiveSeasonConversation target={finn} />)
    expect(screen.getByRole('textbox', { name: 'Твоето съобщение' })).toHaveValue('')
    rerender(<LiveSeasonConversation target={lia} />)
    expect(screen.getByRole('textbox', { name: 'Твоето съобщение' })).toHaveValue('Въпрос за Lia')
  })

  it('clearly identifies simulation fallback without inventing an AI reply', () => {
    mocked.client.session!.available = false
    mocked.client.session!.reason = 'daily_limit'
    render(<LiveSeasonConversation target={lia} />)
    expect(screen.getByText('Сезонът продължава със симулацията.')).toBeInTheDocument()
    expect(screen.getByText(/AI отговорите за този игрови ден са използвани/)).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Твоето съобщение' })).toBeDisabled()
    expect(within(screen.getByRole('log')).getAllByRole('article')).toHaveLength(1)
  })

  it('offers only the exact pending request for recovery', async () => {
    mocked.client.pending = {
      requestId: 'pending-id',
      kind: 'chat',
      text: 'Saved request',
      context: {} as LiveSeasonContext,
    }
    render(<LiveSeasonConversation target={lia} />)
    expect(screen.getByRole('button', { name: 'Изпрати' })).toBeDisabled()
    await act(async () =>
      fireEvent.click(screen.getByRole('button', { name: 'Провери същата заявка' }))
    )
    expect(mocked.retry).toHaveBeenCalledTimes(1)
    expect(mocked.send).not.toHaveBeenCalled()
  })

  it('hides itself for ordinary seasons and outside the local runtime', () => {
    mocked.state.game.liveSeason = undefined
    const { container, rerender } = render(<LiveSeasonConversation target={lia} />)
    expect(container).toBeEmptyDOMElement()
    mocked.state.game.liveSeason = {
      enabled: true,
      version: 1,
      weekendsEnabled: false,
      appliedReplyIds: [],
    }
    mocked.local = false
    rerender(<LiveSeasonConversation target={lia} />)
    expect(container).toBeEmptyDOMElement()
    expect(mocked.send).not.toHaveBeenCalled()
  })
})

describe('local LIVE provider settings', () => {
  it('submits the selected provider and removes the key from the field immediately', async () => {
    render(<LiveSeasonSettings />)
    const input = screen.getByLabelText('API ключ за локалния тест')
    expect(input).toHaveAttribute('type', 'password')
    fireEvent.change(screen.getByLabelText('AI доставчик'), { target: { value: 'openai' } })
    fireEvent.change(input, { target: { value: 'only-a-test-key-never-store-it' } })
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Свържи AI' })))
    expect(mocked.configure).toHaveBeenCalledWith('openai', 'only-a-test-key-never-store-it')
    expect(input).toHaveValue('')
  })

  it('uses the game language for English UI and explains persistent saves', () => {
    mocked.language = 'en-US'
    render(<LiveSeasonSettings />)
    expect(screen.getByRole('button', { name: 'Connect AI' })).toBeInTheDocument()
    expect(screen.getByText(/your saved season and conversations remain/)).toBeInTheDocument()
    expect(screen.getByText(/it is not an invoice/)).toBeInTheDocument()
    expect(screen.queryByText(/Day 1/)).not.toBeInTheDocument()
  })
})

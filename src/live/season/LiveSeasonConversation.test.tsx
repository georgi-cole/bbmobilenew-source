import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RootState } from '../../store/store'
import type { Player } from '../../types'
import type { LiveSeasonClientState } from './client'
import type { LiveSeasonContext } from './protocol'
import type {
  LiveConversationChoice,
  LiveConversationCommand,
  LiveConversationEntry,
} from './conversationTypes'
import { conversationTimeline } from './conversationTimeline'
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
  choices: [] as LiveConversationChoice[],
  execute: vi.fn(),
  dispatch: vi.fn(),
}))

vi.mock('../../store/hooks', () => ({
  useAppSelector: (selector: (state: RootState) => unknown) => selector(mocked.state),
  useAppDispatch: () => mocked.dispatch,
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
vi.mock('./commands', () => ({
  getLiveConversationChoices: () => mocked.choices,
  executeLiveConversationCommand: mocked.execute,
}))
vi.mock('./context', () => ({
  buildLiveSeasonContext: (
    state: RootState,
    targetId: string,
    _message?: string,
    allianceId?: string
  ) =>
    ({
      seasonId: state.game.gameId,
      day: state.game.week,
      phase: state.game.phase,
      actor: { id: targetId },
      ...(allianceId
        ? {
            alliance: {
              id: allianceId,
              name: state.social.reality.alliances[allianceId]?.name,
              memberIds: [...state.social.reality.alliances[allianceId].memberIds].sort(),
            },
          }
        : {}),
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

function addSharedAlliance(id = 'watch', name = 'The Watch') {
  mocked.state.social.reality.alliances[id] = {
    id,
    name,
    kind: 'GROUP',
    status: 'ACTIVE',
    provenance: 'NATIVE',
    memberIds: ['human', 'lia', 'finn'],
    founderIds: ['human', 'lia', 'finn'],
    leaderId: 'human',
    leaderIds: ['human'],
    secrecy: 0.5,
    cohesion: 0.7,
  } as RootState['social']['reality']['alliances'][string]
}

beforeEach(() => {
  vi.clearAllMocks()
  mocked.language = 'bg-BG'
  mocked.local = true
  mocked.send.mockResolvedValue(undefined)
  mocked.configure.mockResolvedValue(undefined)
  mocked.retry.mockResolvedValue(undefined)
  mocked.refresh.mockResolvedValue(undefined)
  mocked.choices = []
  mocked.execute.mockImplementation((command: LiveConversationCommand) => ({
    type: 'live/test-command',
    payload: command,
  }))
  mocked.dispatch.mockReturnValue({ status: 'completed' })
  mocked.state = {
    game: {
      gameId: 'live-run',
      week: 7,
      phase: 'social_1',
      liveSeason: { enabled: true, version: 1, weekendsEnabled: false, appliedReplyIds: [] },
      players: [human, lia, finn],
    },
    social: {
      incomingInteractions: [],
      energyBank: { human: 20 },
      influenceBank: { human: 100 },
      infoBank: { human: 100 },
      reality: { alliances: {}, promises: {}, allianceManagement: { requests: {} } },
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

  it('keeps history readable after the season ends and blocks sending', () => {
    mocked.state.finale = { isComplete: true } as RootState['finale']
    render(<LiveSeasonConversation target={lia} />)
    expect(screen.getByText('Помня предложението ти за Нова.')).toBeInTheDocument()
    expect(screen.getByText(/Разговорите са затворени/)).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Твоето съобщение' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Изпрати' })).toBeDisabled()
  })

  it.each(['loh_comp', 'pos_results', 'live_vote'] as const)(
    'keeps dialogue available during %s while shared actions retain their gates',
    (phase) => {
      mocked.state.game.phase = phase
      render(<LiveSeasonConversation target={lia} />)
      expect(screen.getByRole('textbox', { name: 'Твоето съобщение' })).toBeEnabled()
    }
  )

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
    expect(screen.getByText('Продължи разговора с изборите по-долу.')).toBeInTheDocument()
    expect(screen.getByText(/AI отговорите за този игрови ден са използвани/)).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Твоето съобщение' })).toBeDisabled()
    expect(within(screen.getByRole('log')).getAllByRole('article')).toHaveLength(1)
  })

  it('uses the same priced action without a provider and guards a double click', async () => {
    mocked.language = 'en-US'
    mocked.client.session!.available = false
    mocked.client.session!.reason = 'daily_limit'
    mocked.choices = [
      {
        id: 'protect',
        label: 'Offer protection',
        intent: { kind: 'social', actionId: 'protect' },
        costs: { energy: 2, influence: 0, info: 0 },
      },
    ]
    render(<LiveSeasonConversation target={lia} />)
    expect(screen.getByText('180 AI requests left this season')).toBeInTheDocument()
    const action = screen.getByRole('button', { name: /Offer protection.*2 energy/ })
    expect(action).toBeEnabled()
    await act(async () => {
      fireEvent.click(action)
      fireEvent.click(action)
    })
    expect(mocked.execute).toHaveBeenCalledTimes(1)
    expect(mocked.execute).toHaveBeenCalledWith(
      expect.objectContaining({
        seasonId: 'live-run',
        targetId: 'lia',
        day: 7,
        phase: 'social_1',
        source: 'guided',
        intent: { kind: 'social', actionId: 'protect' },
      })
    )
    expect(mocked.send).not.toHaveBeenCalled()
  })

  it('keeps canonical action results and task reports visible when AI is unavailable', () => {
    mocked.state.game.liveSeason!.conversationEntries = [
      {
        id: 'receipt-1',
        requestId: 'request-1',
        targetId: 'lia',
        day: 1,
        phase: 'social_1',
        createdAt: 1,
        source: 'ai',
        reply: 'The protection promise is recorded.',
        status: 'completed',
        intent: { kind: 'social', actionId: 'protect' },
      },
      {
        id: 'task-1',
        requestId: 'task-1',
        targetId: 'lia',
        day: 7,
        phase: 'social_1',
        createdAt: 2,
        source: 'task',
        reply: 'Dex told me he intends to nominate Finn.',
        status: 'completed',
      },
    ]
    mocked.client.session!.available = false
    render(<LiveSeasonConversation target={lia} />)
    expect(screen.queryByText('Помня предложението ти за Нова.')).not.toBeInTheDocument()
    expect(screen.getByText('The protection promise is recorded.')).toBeInTheDocument()
    expect(screen.getByText('Dex told me he intends to nominate Finn.')).toBeInTheDocument()
    expect(within(screen.getByRole('log')).getAllByRole('article')).toHaveLength(2)
  })

  it('blocks guided mutations while an AI request is unresolved or the season has ended', () => {
    mocked.language = 'en-US'
    mocked.choices = [
      { id: 'protect', label: 'Offer protection', intent: { kind: 'social', actionId: 'protect' } },
    ]
    mocked.client.pending = {
      requestId: 'pending',
      kind: 'chat',
      text: 'Wait',
      context: {} as LiveSeasonContext,
    }
    const { rerender } = render(<LiveSeasonConversation target={lia} />)
    fireEvent.click(screen.getByText('Choose a conversation action'))
    expect(screen.getByRole('button', { name: 'Offer protection' })).toBeDisabled()
    mocked.client.pending = null
    mocked.state.finale = { isComplete: true } as RootState['finale']
    rerender(<LiveSeasonConversation target={lia} />)
    expect(screen.getByRole('button', { name: 'Offer protection' })).toBeDisabled()
    expect(mocked.execute).not.toHaveBeenCalled()
  })

  it('passes the exact current incoming offer and choice IDs through the shared action', async () => {
    mocked.language = 'en-US'
    mocked.state.social.incomingInteractions = [
      { id: 'offer-7', fromId: 'lia', text: 'Shall we protect each other?', resolved: false },
    ] as RootState['social']['incomingInteractions']
    mocked.choices = [
      {
        id: 'offer-7:accept',
        label: 'Accept offer',
        intent: { kind: 'incoming', interactionId: 'offer-7', choiceId: 'accept' },
        costs: { energy: 0, influence: 0, info: 0 },
      },
    ]
    render(<LiveSeasonConversation target={lia} />)
    expect(screen.getByText('Shall we protect each other?')).toBeInTheDocument()
    await act(async () => fireEvent.click(screen.getByRole('button', { name: /Accept offer/ })))
    expect(mocked.execute).toHaveBeenCalledWith(
      expect.objectContaining({
        intent: { kind: 'incoming', interactionId: 'offer-7', choiceId: 'accept' },
      })
    )
  })

  it('collects a named group roster and sends one proposal with its actual resource price', async () => {
    mocked.language = 'en-US'
    mocked.choices = [
      { id: 'found', label: 'Propose group', intent: { kind: 'alliance', actionId: 'found' } },
    ]
    render(<LiveSeasonConversation target={lia} />)
    fireEvent.click(screen.getByText('Propose a group alliance'))
    fireEvent.change(screen.getByRole('textbox', { name: 'Alliance name' }), {
      target: { value: 'Night owls' },
    })
    expect(screen.getByRole('button', { name: /Send proposal/ })).toBeDisabled()
    fireEvent.click(screen.getByRole('checkbox', { name: 'Finn' }))
    const proposal = screen.getByRole('button', { name: /Send proposal.*3 energy.*5 influence/ })
    expect(proposal).toBeEnabled()
    await act(async () => fireEvent.click(proposal))
    expect(mocked.execute).toHaveBeenCalledWith(
      expect.objectContaining({
        intent: {
          kind: 'alliance',
          actionId: 'found',
          name: 'Night owls',
          participantIds: ['lia', 'finn'],
        },
      })
    )
  })

  it('manages alliance names and officers inside LIVE without the advanced grid', async () => {
    mocked.language = 'en-US'
    addSharedAlliance()
    mocked.choices = [
      {
        id: 'rename',
        label: 'Rename The Watch',
        intent: { kind: 'alliance', actionId: 'rename', allianceId: 'watch' },
      },
      {
        id: 'appoint',
        label: 'Offer co-leader to Finn in The Watch',
        intent: { kind: 'alliance', actionId: 'appoint', allianceId: 'watch', subjectId: 'finn' },
      },
    ]
    render(<LiveSeasonConversation target={lia} />)
    fireEvent.click(screen.getByText('Manage alliances'))
    const name = screen.getByRole('textbox', { name: 'Rename The Watch' })
    expect(name).toHaveAttribute('maxlength', '28')
    fireEvent.change(name, { target: { value: 'X' } })
    expect(screen.getByRole('button', { name: 'Submit name' })).toBeDisabled()
    fireEvent.change(name, { target: { value: 'Night owls' } })
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Submit name' })))
    expect(mocked.execute).toHaveBeenLastCalledWith(
      expect.objectContaining({
        intent: { kind: 'alliance', actionId: 'rename', allianceId: 'watch', name: 'Night owls' },
      })
    )
    await act(async () =>
      fireEvent.click(screen.getByRole('button', { name: 'Offer co-leader to Finn in The Watch' }))
    )
    expect(mocked.execute).toHaveBeenLastCalledWith(
      expect.objectContaining({
        intent: { kind: 'alliance', actionId: 'appoint', allianceId: 'watch', subjectId: 'finn' },
      })
    )
    expect(screen.queryByRole('button', { name: 'Advanced game actions' })).not.toBeInTheDocument()
  })

  it('shows the named group being left and forwards an exact alliance-swap decision', async () => {
    addSharedAlliance()
    mocked.choices = [
      {
        id: 'accept-swap',
        label: 'Accept and leave The Watch',
        intent: {
          kind: 'alliance',
          actionId: 'accept',
          interactionId: 'new-offer',
          leaveAllianceId: 'watch',
        },
      },
    ]
    render(<LiveSeasonConversation target={lia} />)
    await act(async () =>
      fireEvent.click(screen.getByRole('button', { name: 'Приеми и напусни The Watch' }))
    )
    expect(mocked.execute).toHaveBeenCalledWith(
      expect.objectContaining({
        intent: {
          kind: 'alliance',
          actionId: 'accept',
          interactionId: 'new-offer',
          leaveAllianceId: 'watch',
        },
      })
    )
  })

  it('keeps alliance and private histories separate and makes one rotating group reply request', async () => {
    mocked.language = 'en-US'
    addSharedAlliance()
    mocked.client.session!.messages.push(
      {
        id: 'group-lia',
        requestId: 'group-lia',
        targetId: 'lia',
        allianceId: 'watch',
        audienceIds: ['finn', 'human', 'lia'],
        role: 'assistant',
        text: 'Our group should discuss the next decision.',
        day: 7,
        phase: 'social_1',
        kind: 'chat',
      },
      {
        id: 'not-for-human',
        requestId: 'not-for-human',
        targetId: 'finn',
        allianceId: 'watch',
        audienceIds: ['finn', 'lia'],
        role: 'assistant',
        text: 'Not part of your conversation.',
        day: 7,
        phase: 'social_1',
        kind: 'chat',
      }
    )
    mocked.choices = [
      {
        id: 'private-protect',
        label: 'Private protection promise',
        intent: { kind: 'social', actionId: 'protect' },
      },
      {
        id: 'group-consult',
        label: 'Discuss The Watch strategy',
        intent: { kind: 'social', actionId: 'consult_alliance', allianceId: 'watch' },
      },
    ]
    mocked.send.mockImplementationOnce(async (context: LiveSeasonContext) => {
      mocked.client.session!.messages.push({
        id: 'group-finn',
        requestId: 'group-finn',
        targetId: context.actor.id,
        allianceId: 'watch',
        audienceIds: ['finn', 'human', 'lia'],
        role: 'assistant',
        text: 'I agree we should compare the options.',
        day: 7,
        phase: 'social_1',
        kind: 'chat',
      })
    })
    render(<LiveSeasonConversation target={lia} onToggleAdvancedActions={vi.fn()} />)
    expect(
      screen.queryByText('Our group should discuss the next decision.')
    ).not.toBeInTheDocument()
    fireEvent.change(screen.getByRole('combobox', { name: 'Conversation' }), {
      target: { value: 'watch' },
    })
    expect(screen.getByRole('heading', { name: 'The Watch' })).toBeInTheDocument()
    expect(screen.getByText('Our group should discuss the next decision.')).toBeInTheDocument()
    expect(screen.queryByText('Помня предложението ти за Нова.')).not.toBeInTheDocument()
    expect(screen.queryByText('Not part of your conversation.')).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Private protection promise' })
    ).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Advanced game actions' })).not.toBeInTheDocument()
    expect(screen.getByRole('option', { name: 'Take turns · next Finn' })).toBeInTheDocument()
    fireEvent.change(screen.getByRole('textbox', { name: 'Your message' }), {
      target: { value: 'What should our next step be?' },
    })
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Send' })))
    expect(mocked.send).toHaveBeenCalledTimes(1)
    expect(mocked.send).toHaveBeenCalledWith(
      expect.objectContaining({
        actor: { id: 'finn' },
        alliance: { id: 'watch', name: 'The Watch', memberIds: ['finn', 'human', 'lia'] },
      }),
      'What should our next step be?'
    )
    expect(screen.getByRole('option', { name: 'Take turns · next Lia' })).toBeInTheDocument()
    fireEvent.change(screen.getByRole('combobox', { name: 'Conversation' }), {
      target: { value: '' },
    })
    expect(screen.getByText('Помня предложението ти за Нова.')).toBeInTheDocument()
    expect(screen.queryByText('I agree we should compare the options.')).not.toBeInTheDocument()
  })

  it('keeps group fallback actions in the selected audience and blocks them after membership changes', async () => {
    mocked.language = 'en-US'
    addSharedAlliance()
    mocked.client.session!.available = false
    mocked.choices = [
      {
        id: 'group-rename',
        label: 'Rename The Watch',
        intent: { kind: 'alliance', actionId: 'rename', allianceId: 'watch' },
      },
      {
        id: 'group-leave',
        label: 'Leave The Watch',
        intent: { kind: 'alliance', actionId: 'leave', allianceId: 'watch' },
      },
    ]
    const { rerender } = render(<LiveSeasonConversation target={lia} />)
    fireEvent.change(screen.getByRole('combobox', { name: 'Conversation' }), {
      target: { value: 'watch' },
    })
    fireEvent.change(screen.getByRole('textbox', { name: 'Rename The Watch' }), {
      target: { value: 'Night owls' },
    })
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Submit name' })))
    expect(mocked.execute).toHaveBeenCalledTimes(1)
    expect(mocked.execute).toHaveBeenCalledWith(
      expect.objectContaining({
        allianceId: 'watch',
        audienceIds: ['finn', 'human', 'lia'],
        intent: { kind: 'alliance', actionId: 'rename', allianceId: 'watch', name: 'Night owls' },
      })
    )
    mocked.state.social.reality.alliances.watch.memberIds = ['lia', 'finn']
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Leave The Watch' })))
    expect(mocked.execute).toHaveBeenCalledTimes(1)
    mocked.choices = []
    rerender(<LiveSeasonConversation target={lia} />)
    expect(screen.queryByRole('combobox', { name: 'Conversation' })).not.toBeInTheDocument()
    expect(mocked.send).not.toHaveBeenCalled()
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

describe('canonical LIVE transcript', () => {
  it('requires original group audience and never revives settled provider prose after its receipt ages out', () => {
    const groupMessage = {
      id: 'group-1',
      requestId: 'group-1',
      targetId: 'finn',
      allianceId: 'watch',
      audienceIds: ['finn', 'human', 'lia'],
      role: 'assistant' as const,
      text: 'Only our original audience heard this.',
      day: 1,
      phase: 'social_1',
      kind: 'chat' as const,
    }
    expect(conversationTimeline([groupMessage], [], 'finn')).toEqual([])
    expect(conversationTimeline([groupMessage], [], undefined, 'watch')).toEqual([])
    expect(conversationTimeline([groupMessage], [], undefined, 'watch', 'new-member')).toEqual([])
    expect(conversationTimeline([groupMessage], [], undefined, 'watch', 'human')).toHaveLength(1)
    expect(
      conversationTimeline([groupMessage], [], undefined, 'watch', 'human', ['group-1'])
    ).toEqual([])
  })

  it('replaces a stale provider promise with its canonical rejection while keeping the player message', () => {
    const timeline = conversationTimeline(
      [
        {
          id: 'q',
          requestId: 'late',
          targetId: 'lia',
          day: 1,
          phase: 'social_1',
          role: 'user',
          kind: 'chat',
          text: 'Promise to protect me.',
        },
        {
          id: 'a',
          requestId: 'late',
          targetId: 'lia',
          day: 1,
          phase: 'social_1',
          role: 'assistant',
          kind: 'chat',
          text: 'You have my protection.',
        },
      ],
      [
        {
          id: 'receipt',
          requestId: 'late',
          targetId: 'lia',
          day: 1,
          phase: 'social_1',
          createdAt: 12,
          source: 'ai',
          status: 'stale',
          reply: 'The situation changed. Choose a current action.',
        },
      ],
      'lia'
    )
    expect(timeline.map((line) => line.text)).toEqual([
      'Promise to protect me.',
      'The situation changed. Choose a current action.',
    ])
    expect(timeline[1].status).toBe('stale')
  })

  it('interleaves guided actions with later AI turns, replacing speculative text once', () => {
    const entry = (
      requestId: string,
      createdAt: number,
      reply: string,
      source: LiveConversationEntry['source']
    ): LiveConversationEntry => ({
      id: requestId,
      requestId,
      targetId: 'lia',
      day: 1,
      phase: 'social_1',
      createdAt,
      source,
      reply,
      status: 'completed',
    })
    const timeline = conversationTimeline(
      [
        {
          id: 'a',
          requestId: 'a',
          targetId: 'lia',
          day: 1,
          phase: 'social_1',
          role: 'assistant',
          kind: 'chat',
          text: 'Speculative action',
        },
        {
          id: 'c',
          requestId: 'c',
          targetId: 'lia',
          day: 1,
          phase: 'social_1',
          role: 'assistant',
          kind: 'chat',
          text: 'Later conversation',
        },
      ],
      [
        entry('a', 1, 'Validated action', 'ai'),
        entry('b', 2, 'Guided promise', 'guided'),
        entry('c', 3, 'Later conversation', 'ai'),
      ],
      'lia'
    )
    expect(timeline.map((line) => line.text)).toEqual([
      'Validated action',
      'Guided promise',
      'Later conversation',
    ])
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

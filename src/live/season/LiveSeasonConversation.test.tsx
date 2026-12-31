import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RootState } from '../../store/store'
import type { Player } from '../../types'
import type { LiveSeasonClientState } from './client'
import type { LiveSeasonContext } from './protocol'
import type { LiveConversationEntry } from './conversationTypes'
import { setLiveReplyLike } from './conversationState'
import { conversationTimeline } from './conversationTimeline'
import LiveSeasonConversation from './LiveSeasonConversation'
import LiveSeasonSettings from './LiveSeasonSettings'
import { translate } from '../../i18n/messages'
import type { AppLanguage } from '../../i18n/languages'
import profilesReducer from '../../store/profilesSlice'

const mocked = vi.hoisted(() => ({
  state: {} as RootState,
  client: {} as LiveSeasonClientState,
  language: 'bg-BG',
  local: true,
  pilotOrigin: null as string | null,
  send: vi.fn(),
  configure: vi.fn(),
  retry: vi.fn(),
  refresh: vi.fn(),
  getVipProof: vi.fn(),
  syncVip: vi.fn(),
  moves: vi.fn(),
  dispatch: vi.fn(),
  reportFrom: vi.fn(),
  reportInsert: vi.fn(),
}))

vi.mock('../../store/hooks', () => ({
  useAppSelector: (selector: (state: RootState) => unknown) => selector(mocked.state),
  useAppDispatch: () => mocked.dispatch,
}))
vi.mock('react-redux', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-redux')>()),
  useStore: () => ({ getState: () => mocked.state, dispatch: mocked.dispatch }),
}))
vi.mock('../../i18n', () => ({
  useI18n: () => ({
    language: mocked.language,
    t: (key: Parameters<typeof translate>[1]) => translate(mocked.language as AppLanguage, key),
  }),
}))
vi.mock('../../safety/usePlayerSafety', () => ({
  usePlayerSafety: () => ({ ageBand: 'adult' }),
}))
vi.mock('../../services/backend/supabaseTransport', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../services/backend/supabaseTransport')>()
  return {
    ...actual,
    withBackendAuthLock: vi.fn(async (_purpose, operation) =>
      operation({
        auth: { getSession: async () => ({ data: { session: { user: {} } }, error: null }) },
        from: mocked.reportFrom,
      })
    ),
  }
})
vi.mock('./runtime', () => ({
  get isLocalLiveSeasonRuntime() {
    return mocked.local
  },
  get isLiveSeasonRuntime() {
    return mocked.local
  },
}))
vi.mock('../../vip/vipPurchaseService', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../vip/vipPurchaseService')>()),
  getLiveVipPurchaseProof: mocked.getVipProof,
}))
vi.mock('./pilotTransport', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./pilotTransport')>()),
  get liveSeasonPilotOrigin() {
    return mocked.pilotOrigin
  },
  syncLiveSeasonVip: mocked.syncVip,
}))
vi.mock('./commands', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./commands')>()),
  getLiveConversationMoves: mocked.moves,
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
      checkReply: mocked.retry,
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
  mocked.pilotOrigin = null
  mocked.dispatch.mockReset()
  mocked.reportFrom.mockReturnValue({ insert: mocked.reportInsert })
  mocked.reportInsert.mockResolvedValue({ error: null })
  mocked.send.mockResolvedValue(undefined)
  mocked.configure.mockResolvedValue(undefined)
  mocked.retry.mockResolvedValue(undefined)
  mocked.refresh.mockResolvedValue(undefined)
  mocked.getVipProof.mockReset().mockResolvedValue(null)
  mocked.syncVip.mockReset()
  mocked.moves.mockReturnValue({
    social: {},
    alliances: {},
    pact: true,
    found: true,
    voteTargets: [],
    investigationContacts: [],
    reportContacts: [],
  })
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

describe('hosted LIVE consent', () => {
  beforeEach(() => {
    mocked.language = 'en-US'
    mocked.pilotOrigin = 'https://live.example.test'
    mocked.state.profiles = {
      activeProfileId: 'player',
      isGuest: false,
      profiles: [{ id: 'player', name: 'You', avatar: '', createdAt: '2026-12-01' }],
    }
    mocked.dispatch.mockImplementation((action) => {
      mocked.state.profiles = profilesReducer(mocked.state.profiles, action)
    })
  })

  it.each([false, true])(
    'asks on the first send and preserves a dismissed draft (privateOnly %s)',
    async (privateOnly) => {
      const { rerender } = render(<LiveSeasonConversation target={lia} privateOnly={privateOnly} />)
      const input = screen.getByRole('textbox', { name: 'Your message' })
      expect(screen.queryByText(/Google Gemini or OpenAI/)).not.toBeInTheDocument()
      fireEvent.change(input, { target: { value: 'Will you work with me?' } })
      fireEvent.click(screen.getByRole('button', { name: 'Send' }))
      expect(screen.getByText(/Google Gemini or OpenAI/)).toBeVisible()
      expect(mocked.send).not.toHaveBeenCalled()
      fireEvent.click(screen.getByRole('button', { name: 'Not now' }))
      expect(input).toHaveValue('Will you work with me?')
      expect(mocked.dispatch).not.toHaveBeenCalled()

      fireEvent.click(screen.getByRole('button', { name: 'Send' }))
      fireEvent.click(screen.getByRole('button', { name: 'Allow and send' }))
      expect(mocked.state.profiles.profiles[0].liveChatConsent).toBe('allowed')
      expect(mocked.send).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ seasonId: 'live-run' }),
        'Will you work with me?',
        'chat',
        expect.any(String)
      )
      await waitFor(() => expect(input).toHaveValue(''))
      rerender(<LiveSeasonConversation target={lia} privateOnly={privateOnly} />)
      await waitFor(() => expect(input).toBeEnabled())
      fireEvent.change(input, { target: { value: 'Who can we ask?' } })
      fireEvent.click(screen.getByRole('button', { name: 'Send' }))
      expect(mocked.send).toHaveBeenCalledTimes(2)
      expect(screen.queryByText(/Google Gemini or OpenAI/)).not.toBeInTheDocument()
    }
  )

  it('keeps chat visible while off and asks before sharing after re-enabling', () => {
    mocked.state.profiles.profiles[0].liveChatConsent = 'off'
    mocked.client.session = null
    const { rerender } = render(<LiveSeasonConversation target={lia} />)
    expect(screen.getByText('Live Chat is off.')).toBeVisible()
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Enable Live Chat' }))
    rerender(<LiveSeasonConversation target={lia} />)
    expect(mocked.state.profiles.profiles[0].liveChatConsent).toBeUndefined()
    expect(screen.queryByText(/Google Gemini or OpenAI/)).not.toBeInTheDocument()
    expect(mocked.send).not.toHaveBeenCalled()
  })
})

describe('LIVE conversation within the normal Social panel', () => {
  it('unfolds a private thread opened from Incoming even while viewing an alliance', () => {
    mocked.language = 'en-US'
    addSharedAlliance()
    const { rerender } = render(<LiveSeasonConversation target={lia} />)
    fireEvent.change(screen.getByRole('combobox', { name: 'Conversation' }), {
      target: { value: 'watch' },
    })
    expect(screen.getByRole('heading', { name: 'The Watch' })).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'Fold Live Chat' }))
    const requestId = 'live-incoming:safety-thanks'
    const reply = 'You took my name off the block. I will not forget that.'
    mocked.state.game.liveSeason!.conversationEntries = [
      {
        id: requestId,
        requestId,
        targetId: lia.id,
        day: mocked.state.game.week,
        phase: mocked.state.game.phase,
        createdAt: Date.now(),
        source: 'incoming',
        reply,
        replySpeaker: 'housemate',
        status: 'completed',
      },
    ]
    rerender(
      <LiveSeasonConversation
        target={lia}
        privateConversationRequest={{
          targetId: lia.id,
          actionId: 'live_chat',
          incomingRequestId: requestId,
        }}
      />
    )
    expect(screen.getByRole('heading', { name: 'Talk to Lia' })).toBeVisible()
    const transcript = screen.getByRole('log')
    const opener = within(transcript).getByText(reply)
    expect(opener).toBeVisible()
    expect(within(opener.closest('article')!).getByText('Lia')).toBeVisible()
  })

  it.each([false, true])(
    'labels saved Incoming choices separately from typed chat (legacy %s)',
    (legacy) => {
      mocked.language = 'en-US'
      const requestId = 'live-incoming:friendship:response'
      mocked.state.game.liveSeason!.conversationEntries = [
        {
          id: requestId,
          requestId,
          targetId: lia.id,
          day: mocked.state.game.week,
          phase: mocked.state.game.phase,
          createdAt: 1,
          ...(legacy
            ? { source: 'ai', userText: 'Let them in' }
            : { source: 'incoming', incomingChoice: 'Let them in' }),
          reply: 'Want to sit with me for a bit?',
          replySpeaker: 'housemate',
          status: 'completed',
        },
        {
          id: 'real-chat',
          requestId: 'real-chat',
          targetId: lia.id,
          day: mocked.state.game.week,
          phase: mocked.state.game.phase,
          createdAt: 2,
          source: 'ai',
          userText: 'I’d like that.',
          reply: 'Come over when you’re ready.',
          status: 'completed',
        },
      ]
      render(<LiveSeasonConversation target={lia} />)

      const chat = within(screen.getByRole('log'))
      const chosen = chat.getByText('Let them in').closest('article')!
      expect(chosen).toHaveClass('live-season-chat__message--action')
      expect(within(chosen).getByText('Incoming choice')).toBeVisible()
      expect(chat.getByText('Want to sit with me for a bit?').closest('article')).toHaveTextContent(
        'Lia'
      )
      expect(chat.getByText('I’d like that.').closest('article')).toHaveClass(
        'live-season-chat__message--user'
      )
    }
  )

  it('lets players double-tap or use the heart button on housemate replies', () => {
    mocked.language = 'en-US'
    const { rerender } = render(<LiveSeasonConversation target={lia} />)
    const reply = screen.getByRole('article')
    const heart = within(reply).getByRole('button', { name: 'Like message' })
    expect(heart).toHaveAttribute('aria-pressed', 'false')
    const touch = () => {
      const event = new Event('pointerup', { bubbles: true })
      Object.assign(event, { pointerType: 'touch', isPrimary: true, clientX: 30, clientY: 40 })
      fireEvent(reply, event)
    }
    touch()
    expect(mocked.dispatch).not.toHaveBeenCalled()
    touch()
    expect(mocked.dispatch).toHaveBeenLastCalledWith(
      setLiveReplyLike({ seasonId: 'live-run', requestId: 'request-1', liked: true })
    )
    mocked.state.game.liveSeason!.likedLiveReplies = ['request-1']
    rerender(<LiveSeasonConversation target={lia} />)
    expect(heart).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(heart)
    expect(mocked.dispatch).toHaveBeenLastCalledWith(
      setLiveReplyLike({ seasonId: 'live-run', requestId: 'request-1', liked: false })
    )
    expect(mocked.send).not.toHaveBeenCalled()
  })

  it('reports the selected AI reply in the app and retries a failed submission', async () => {
    mocked.language = 'en-US'
    mocked.reportInsert.mockResolvedValueOnce({ error: { code: 'network' } })
    render(<LiveSeasonConversation target={lia} />)

    const article = screen.getByRole('button', { name: 'Report reply' }).closest('article')!
    const reply = article.querySelector('p')!.textContent
    fireEvent.click(within(article).getByRole('button', { name: 'Report reply' }))
    const dialog = screen.getByRole('dialog', { name: 'Report reply' })
    expect(mocked.reportInsert).not.toHaveBeenCalled()

    fireEvent.click(within(dialog).getByRole('button', { name: 'Send report' }))
    expect(
      await within(dialog).findByText('Your report could not be sent. Try again.')
    ).toBeVisible()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Send report' }))

    expect(await within(article).findByRole('button', { name: 'Reported' })).toBeVisible()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(mocked.reportFrom).toHaveBeenCalledWith('live_chat_reports')
    expect(mocked.reportInsert).toHaveBeenNthCalledWith(2, {
      surface: 'social',
      message_id: 'lia-1',
      reply_text: reply,
    })
  })
  it('shows a housemate like on the player line and excludes service replies from reactions', () => {
    mocked.language = 'en-US'
    mocked.state.game.liveSeason!.conversationEntries = [
      {
        id: 'helpful-word',
        requestId: 'request-like',
        targetId: 'lia',
        day: 7,
        phase: 'social_1',
        createdAt: 12,
        source: 'ai',
        userText: 'You handled that situation pretty well.',
        reply: 'Thanks for saying that.',
        likedByHousemate: true,
        status: 'completed',
      },
      {
        id: 'service-note',
        requestId: 'request-service',
        targetId: 'lia',
        day: 7,
        phase: 'social_1',
        createdAt: 13,
        source: 'ai',
        userText: 'Can you make that deal?',
        reply: 'The current vote is closed.',
        replySpeaker: 'system',
        status: 'stale',
      },
    ]
    render(<LiveSeasonConversation target={lia} />)
    const likedMessage = screen.getByText('Lia liked your message').closest('article')!
    const notice = screen.getByText('The current vote is closed.').closest('article')!
    expect(within(likedMessage).getByText('You handled that situation pretty well.')).toBeVisible()
    expect(within(notice).queryByRole('button')).not.toBeInTheDocument()
    fireEvent.doubleClick(notice)
    fireEvent.doubleClick(likedMessage)
    expect(mocked.dispatch).not.toHaveBeenCalled()
  })

  it('keeps the composer and draft available after one unconfirmed provider reply', async () => {
    mocked.language = 'en-US'
    mocked.send.mockImplementationOnce(async () => {
      mocked.client.error = 'provider_result_unknown'
      throw new Error('provider_result_unknown')
    })
    render(<LiveSeasonConversation target={finn} />)
    const message = screen.getByRole('textbox', { name: 'Your message' })
    fireEvent.change(message, { target: { value: 'What keeps you going?' } })
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Send' })))
    await waitFor(() => expect(message).toBeEnabled())
    expect(within(screen.getByRole('log')).getByText(/What were you saying/)).toBeVisible()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(message).toHaveValue('What keeps you going?')
    expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled()
    expect(mocked.send).toHaveBeenCalledTimes(1)
    fireEvent.change(message, { target: { value: 'Are you doing okay?' } })
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Send' })))
    await waitFor(() => expect(message).toHaveValue(''))
    expect(screen.queryByText(/What were you saying/)).not.toBeInTheDocument()
  })

  it('keeps an unavailable move notice in its own thread without adding a housemate reply', async () => {
    mocked.language = 'en-US'
    mocked.send.mockImplementation(async () => {
      mocked.client.error = 'conversation_move_unavailable'
      throw new Error('conversation_move_unavailable')
    })
    const { rerender } = render(<LiveSeasonConversation target={lia} />)
    const message = screen.getByRole('textbox', { name: 'Your message' })
    const oldReplies = within(screen.getByRole('log')).getAllByRole('article').length
    fireEvent.change(message, { target: { value: 'Could you check who he will nominate?' } })
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Send' })))
    await waitFor(() => expect(message).toBeEnabled())
    expect(message).toHaveValue('Could you check who he will nominate?')
    expect(within(screen.getByRole('log')).getAllByRole('article')).toHaveLength(oldReplies)
    expect(screen.getByText('The Big Eye')).toBeVisible()
    expect(screen.getByText(/Try rephrasing or choose a Social action/)).toBeVisible()
    rerender(<LiveSeasonConversation target={finn} />)
    expect(screen.queryByText(/Try rephrasing or choose a Social action/)).toBeNull()
    expect(screen.getByRole('textbox', { name: 'Your message' })).toBeEnabled()
  })

  it('keeps an unaffordable action in the composer and re-enables it after recharge', async () => {
    mocked.language = 'en-US'
    mocked.state.social.energyBank.human = 2
    const text = 'Please vote Bea out.'
    mocked.send.mockImplementationOnce(async (_context, userText, _kind, requestId) => {
      mocked.state.game.liveSeason!.conversationEntries = [
        {
          id: requestId,
          requestId,
          targetId: lia.id,
          day: mocked.state.game.week,
          phase: mocked.state.game.phase,
          createdAt: Date.now(),
          source: 'ai',
          userText,
          reply: 'This action needs 3 Social Energy (you have 2).',
          status: 'unavailable',
          requiredResources: { energy: 3, influence: 0, info: 0 },
        },
      ]
    })
    const { rerender } = render(<LiveSeasonConversation target={lia} />)
    const message = screen.getByRole('textbox', { name: 'Your message' })
    const send = screen.getByRole('button', { name: 'Send' })
    fireEvent.change(message, { target: { value: text } })
    await act(async () => fireEvent.click(send))
    await waitFor(() => expect(message).toBeEnabled())

    expect(send).toBeDisabled()
    expect(message).toHaveValue(text)
    expect(
      screen.getByText(
        'This action needs 3 Social Energy (you have 2). No Social resources were spent.'
      )
    ).toBeVisible()
    expect(within(screen.getByRole('log')).queryByText(text)).not.toBeInTheDocument()

    mocked.state.social.energyBank.human = 5
    rerender(<LiveSeasonConversation target={lia} />)
    expect(send).toBeEnabled()
    expect(screen.queryByText(/No Social resources were spent/)).not.toBeInTheDocument()
    await act(async () => fireEvent.click(send))
    await waitFor(() => expect(message).toHaveValue(''))
    expect(mocked.send).toHaveBeenCalledTimes(2)
  })

  it('explains a hosted connection failure and offers a status check', () => {
    mocked.language = 'en-US'
    mocked.client.error = 'provider_auth_error'
    render(<LiveSeasonConversation target={lia} />)
    expect(screen.getByText(/provider connection needs attention/i)).toBeVisible()
    expect(screen.getByRole('button', { name: 'Check Live Chat' })).toBeVisible()
    expect(screen.queryByText('AI settings and limits')).not.toBeInTheDocument()
    expect(screen.queryByText(/provider rejected/)).not.toBeInTheDocument()
  })

  it.each([
    ['provider_quota_exhausted', /provider reached its usage limit/i],
    ['promo_credit_limit', /out of shared AI credits/i],
    ['accounting_frozen', /needs a credit usage review/i],
  ])('explains %s and lets the player check service status', (reason, expected) => {
    mocked.language = 'en-US'
    mocked.client.session!.available = false
    mocked.client.session!.reason = reason
    render(<LiveSeasonConversation target={lia} />)
    expect(screen.getByText(expected)).toBeVisible()
    expect(screen.getByRole('button', { name: 'Check Live Chat' })).toBeVisible()
  })

  it('checks shared capacity without resending the draft and keeps the existing thread visible', async () => {
    mocked.language = 'en-US'
    mocked.send.mockImplementationOnce(async () => {
      mocked.client.error = 'global_budget_limit'
      throw new Error('global_budget_limit')
    })
    const { rerender } = render(<LiveSeasonConversation target={finn} />)
    const input = screen.getByRole('textbox', { name: 'Your message' })
    fireEvent.change(input, { target: { value: 'u r not on my radar' } })
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Send' })))
    expect(screen.getByText(/reached its shared capacity/i)).toBeVisible()
    expect(screen.getByText('Това е личният разговор с Finn.')).toBeVisible()
    expect(input).toHaveValue('u r not on my radar')
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled()
    const recheck = screen.getByRole('button', { name: 'Check Live Chat' })
    await waitFor(() => expect(recheck).toBeEnabled())
    mocked.refresh.mockImplementationOnce(() => {
      mocked.client.error = null
    })
    fireEvent.click(recheck)
    rerender(<LiveSeasonConversation target={finn} />)
    expect(mocked.refresh).toHaveBeenCalledOnce()
    expect(mocked.send).toHaveBeenCalledOnce()
    expect(input).toHaveValue('u r not on my radar')
    expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled()
  })
  it('supports later game days and shows only the selected housemate history across days', () => {
    const { rerender } = render(<LiveSeasonConversation target={lia} />)
    expect(screen.getByRole('textbox', { name: 'Твоето съобщение' })).toBeEnabled()
    expect(screen.getByRole('meter', { name: 'Сила' })).toBeVisible()
    expect(screen.getByText('Помня предложението ти за Нова.')).toBeInTheDocument()
    expect(screen.queryByText('Това е личният разговор с Finn.')).not.toBeInTheDocument()
    expect(within(screen.getByRole('log')).getByText('Ден 1')).toBeInTheDocument()

    rerender(<LiveSeasonConversation target={finn} />)
    expect(screen.getByText('Това е личният разговор с Finn.')).toBeInTheDocument()
    expect(screen.queryByText('Помня предложението ти за Нова.')).not.toBeInTheDocument()
  })

  it('updates Power and shows Total Power only below ten percent, including at exhaustion', () => {
    mocked.language = 'en-US'
    const limit = mocked.client.session!.limit
    limit.seasonRequests = 180
    const { rerender } = render(<LiveSeasonConversation target={finn} />)
    const power = screen.getByRole('meter', { name: 'Power' })
    const before = Number(power.getAttribute('aria-valuenow'))
    expect(screen.queryByRole('meter', { name: 'Total Power' })).not.toBeInTheDocument()
    expect(screen.queryByText(/AI replies left|requests left|28\/30/)).not.toBeInTheDocument()

    limit.remainingReplies--
    limit.seasonRequests++
    rerender(<LiveSeasonConversation target={finn} />)
    expect(Number(power.getAttribute('aria-valuenow'))).toBeLessThan(before)
    expect(screen.getByRole('meter', { name: 'Total Power' })).toBeVisible()

    limit.seasonRequests = limit.seasonRequestLimit
    mocked.client.session!.available = false
    mocked.client.session!.reason = 'season_limit'
    rerender(<LiveSeasonConversation target={finn} />)
    expect(screen.getByRole('meter', { name: 'Total Power' })).toHaveAttribute(
      'aria-valuetext',
      'Depleted'
    )
    expect(screen.getByText('Total Power is depleted for this season.')).toBeVisible()
  })

  it('tracks VIP chat power against actual Social Energy and allows the last free turn at zero', () => {
    mocked.language = 'en-US'
    const limit = mocked.client.session!.limit
    limit.socialEnergy = { freeRepliesRemaining: 1 }
    limit.seasonRequests = limit.seasonRequestLimit - 1
    mocked.state.social.energyBank.human = 0
    const { rerender } = render(<LiveSeasonConversation target={finn} />)
    const power = screen.getByRole('meter', { name: 'Power' })
    const draft = screen.getByRole('textbox', { name: 'Your message' })
    const send = screen.getByRole('button', { name: 'Send' })
    fireEvent.change(draft, { target: { value: 'What do you think?' } })
    expect(send).toBeEnabled()
    expect(Number(power.getAttribute('aria-valuenow'))).toBeGreaterThan(0)
    expect(screen.queryByRole('meter', { name: 'Total Power' })).not.toBeInTheDocument()

    limit.socialEnergy.freeRepliesRemaining = 0
    rerender(<LiveSeasonConversation target={finn} />)
    expect(send).toBeDisabled()
    expect(power).toHaveAttribute('aria-valuenow', '0')
    expect(screen.getByText('Live Chat is out of Social Energy.')).toBeVisible()

    mocked.state.social.energyBank.human = 2
    rerender(<LiveSeasonConversation target={finn} />)
    const restoredPower = Number(power.getAttribute('aria-valuenow'))
    expect(send).toBeEnabled()
    expect(draft).toHaveValue('What do you think?')
    expect(restoredPower).toBeGreaterThan(0)

    mocked.state.social.energyBank.human--
    rerender(<LiveSeasonConversation target={finn} />)
    expect(Number(power.getAttribute('aria-valuenow'))).toBeLessThan(restoredPower)
  })

  it('keeps an empty conversation compact and shows a character warning near the limit', () => {
    mocked.language = 'en-US'
    mocked.client.session!.messages = []
    render(<LiveSeasonConversation target={finn} />)
    expect(screen.queryByRole('log')).not.toBeInTheDocument()
    expect(screen.queryByText(/characters left/)).not.toBeInTheDocument()
    const draft = screen.getByRole('textbox', { name: 'Your message' })
    fireEvent.change(draft, {
      target: { value: 'a'.repeat(Number(draft.getAttribute('maxlength')) - 5) },
    })
    expect(draft).toHaveAccessibleDescription('5 characters left')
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
    mocked.moves.mockReturnValueOnce({ social: { ask_loh_target: null } })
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
        moves: { social: { ask_loh_target: null } },
      }),
      'Нека обсъдим следващия вот.',
      'chat',
      expect.any(String)
    )
    expect(mocked.moves).toHaveBeenCalledWith(
      mocked.state,
      expect.objectContaining({ actor: { id: 'lia' } })
    )
    expect(input).toHaveValue('')
  })

  it('shows the submitted message and thinking dots even for an instant reply', async () => {
    vi.useFakeTimers()
    try {
      mocked.language = 'en'
      render(<LiveSeasonConversation target={lia} />)
      fireEvent.change(screen.getByRole('textbox', { name: 'Your message' }), {
        target: { value: 'How are you, Lia?' },
      })
      await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Send' })))
      expect(within(screen.getByRole('log')).getByText('How are you, Lia?')).toBeInTheDocument()
      expect(screen.getByRole('status', { name: 'Thinking' })).toBeVisible()
      await act(async () => vi.advanceTimersByTimeAsync(420))
      expect(screen.queryByRole('status', { name: 'Thinking' })).not.toBeInTheDocument()
    } finally {
      vi.useRealTimers()
    }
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

  it('folds the active chat without losing the draft', () => {
    mocked.language = 'en'
    render(<LiveSeasonConversation target={lia} />)
    const composer = screen.getByRole('textbox', { name: 'Your message' })
    fireEvent.change(composer, { target: { value: 'Could we talk about the vote?' } })
    fireEvent.click(screen.getByRole('button', { name: 'Fold Live Chat' }))
    expect(composer).not.toBeVisible()
    expect(screen.getByRole('button', { name: 'Expand Live Chat' })).toHaveAttribute(
      'aria-expanded',
      'false'
    )
    fireEvent.click(screen.getByRole('button', { name: 'Expand Live Chat' }))
    expect(composer).toBeVisible()
    expect(composer).toHaveValue('Could we talk about the vote?')
  })

  it('shows a host notice and keeps history instead of the composer at the daily limit', () => {
    mocked.language = 'en-US'
    mocked.client.session!.available = false
    mocked.client.session!.reason = 'daily_limit'
    render(<LiveSeasonConversation target={lia} />)
    const notice = screen.getByText('The Big Eye').closest('[role="status"]')!
    expect(
      within(notice as HTMLElement).getByText('Power returns on the next game day.')
    ).toBeInTheDocument()
    expect(screen.queryByRole('textbox', { name: 'Your message' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Send' })).not.toBeInTheDocument()
    expect(screen.getByText('Conversation history', { selector: 'summary' })).toBeInTheDocument()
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
    expect(
      within(screen.getByRole('log', { hidden: true })).getAllByRole('article', { hidden: true })
    ).toHaveLength(2)
  })

  it('only shows a vote receipt and its commitment in the housemate’s private thread', () => {
    mocked.language = 'en-US'
    mocked.state.social.reality.promises['pair-promise'] = {
      id: 'pair-promise',
      kind: 'campaign_vote',
      promisorId: 'human',
      beneficiaryIds: ['lia'],
      witnessIds: [],
      createdAt: { day: 7, phase: 'social_1' },
      deadline: { day: 7, phase: 'live_vote' },
      stakes: 0.65,
      scope: { actionId: 'live_vote_commitment', targetId: 'finn' },
      visibility: 'PAIR_ONLY',
      status: 'ACTIVE',
    }
    mocked.state.game.liveSeason!.conversationEntries = [
      {
        id: 'vote-1',
        requestId: 'vote-1',
        targetId: 'lia',
        day: 7,
        phase: 'social_1',
        createdAt: 1,
        source: 'ai',
        userText: 'I’ll vote to evict Finn.',
        reply: 'Promise recorded: you will vote against Finn today.',
        status: 'completed',
        intent: { kind: 'vote_commitment', subjectId: 'finn' },
      },
    ]
    const { rerender } = render(<LiveSeasonConversation target={lia} />)
    const promise = 'Promise recorded: you will vote against Finn today.'
    expect(screen.getByText(promise)).toBeVisible()
    expect(screen.getByText('Your commitments · 1')).toBeVisible()
    rerender(<LiveSeasonConversation target={finn} />)
    expect(screen.getByRole('heading', { name: 'Talk to Finn' })).toBeVisible()
    expect(screen.queryByText(promise)).not.toBeInTheDocument()
    expect(screen.queryByText(/Your commitments/)).not.toBeInTheDocument()
    rerender(<LiveSeasonConversation target={lia} />)
    expect(screen.getByText(promise)).toBeVisible()
  })

  it('opens the conversation for the alliance selected in Social and keeps its draft', () => {
    mocked.language = 'en-US'
    addSharedAlliance()
    const { rerender } = render(<LiveSeasonConversation preferredAllianceId="watch" />)
    expect(screen.getByRole('heading', { name: 'The Watch' })).toBeVisible()
    const message = screen.getByRole('textbox', { name: 'Your message' })
    fireEvent.change(message, { target: { value: 'Our next move' } })
    rerender(<LiveSeasonConversation target={lia} />)
    expect(screen.getByRole('heading', { name: 'Talk to Lia' })).toBeVisible()
    expect(screen.getByRole('textbox', { name: 'Your message' })).toHaveValue('')
    rerender(<LiveSeasonConversation preferredAllianceId="watch" />)
    expect(screen.getByRole('textbox', { name: 'Your message' })).toHaveValue('Our next move')
  })

  it('offers confirmation in the original group thread after a player announces they are leaving', () => {
    mocked.language = 'en-US'
    addSharedAlliance()
    mocked.state.game.liveSeason!.conversationEntries = [
      {
        id: 'exit-message',
        requestId: 'exit-message',
        targetId: 'finn',
        allianceId: 'watch',
        audienceIds: ['human', 'finn', 'lia'],
        day: 7,
        phase: 'social_1',
        createdAt: 8_000_001,
        source: 'ai',
        userText: 'I am leaving the alliance',
        reply: 'Confirm when you’re ready to make it official.',
        status: 'pending',
        replySpeaker: 'housemate',
        intent: { kind: 'alliance', actionId: 'leave', allianceId: 'watch' },
        confirmAllianceLeave: true,
      },
    ]
    const { rerender } = render(<LiveSeasonConversation preferredAllianceId="watch" />)
    expect(screen.getByRole('button', { name: 'Leave The Watch' })).toBeVisible()
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeVisible()
    expect(mocked.state.social.reality.alliances.watch.memberIds).toContain('human')
    rerender(<LiveSeasonConversation target={lia} />)
    expect(screen.queryByRole('button', { name: 'Leave The Watch' })).toBeNull()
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
    render(<LiveSeasonConversation target={lia} />)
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
    expect(screen.queryByRole('button', { name: 'Advanced game actions' })).not.toBeInTheDocument()
    const responders = screen.getByRole('group', { name: 'Who should reply?' })
    const auto = within(responders).getByRole('button', { name: 'Take turns · next Finn' })
    const manual = within(responders).getByRole('button', { name: 'Lia' })
    expect(auto).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(manual)
    expect(manual).toHaveAttribute('aria-pressed', 'true')
    expect(auto).toHaveAttribute('aria-pressed', 'false')
    fireEvent.click(auto)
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
      'What should our next step be?',
      'chat',
      expect.any(String)
    )
    expect(
      within(responders).getByRole('button', { name: 'Take turns · next Lia' })
    ).toHaveAttribute('aria-pressed', 'true')
    const finnReply = within(responders).getByRole('button', { name: 'Finn' })
    await waitFor(() => expect(finnReply).toBeEnabled())
    fireEvent.click(finnReply)
    fireEvent.change(screen.getByRole('textbox', { name: 'Your message' }), {
      target: { value: 'Finn, what do you think?' },
    })
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Send' })))
    expect(mocked.send).toHaveBeenLastCalledWith(
      expect.objectContaining({ actor: { id: 'finn' } }),
      'Finn, what do you think?',
      'chat',
      expect.any(String)
    )
    fireEvent.change(screen.getByRole('combobox', { name: 'Conversation' }), {
      target: { value: '' },
    })
    expect(screen.getByText('Помня предложението ти за Нова.')).toBeInTheDocument()
    expect(screen.queryByText('I agree we should compare the options.')).not.toBeInTheDocument()
  })

  it('keeps the last reply visible and offers one primary VIP link when free chat closes', () => {
    mocked.language = 'en-US'
    mocked.client.session!.available = false
    mocked.client.session!.reason = 'vip_required'
    render(<LiveSeasonConversation target={lia} />)

    const history = screen.getByRole('log', { name: 'Conversation history' })
    expect(within(history).getByRole('article')).toBeVisible()
    const gate = screen.getByRole('region', { name: 'Live Chat pauses here' })
    const offer = within(gate).getByRole('link', { name: 'Explore VIP' })
    expect(offer).toHaveAttribute('href', '#/store?product=vip')
    expect(history.compareDocumentPosition(gate) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(within(gate).getByRole('button', { name: 'Already VIP?' })).toBeVisible()
    expect(screen.queryByRole('textbox', { name: 'Your message' })).not.toBeInTheDocument()
  })

  it('keeps the owned VIP purchase visible and retries Live verification after a failed sync', async () => {
    mocked.language = 'en-US'
    mocked.state.vip = { ...mocked.state.vip, isActive: true }
    mocked.client.session!.available = false
    mocked.client.session!.reason = 'vip_required'
    const proof = { platform: 'ios', productId: 'vip', proof: 'store-proof' }
    mocked.getVipProof.mockResolvedValue(proof)
    mocked.syncVip
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(Response.json({ active: true }))
    render(<LiveSeasonConversation target={lia} />)

    const gate = within(screen.getByRole('region', { name: 'Live Chat pauses here' }))
    expect(gate.getByText('VIP is active in the Marketplace.')).toBeVisible()
    expect(await gate.findByText(/could not verify your VIP access/)).toBeVisible()
    expect(gate.queryByRole('link', { name: 'Explore VIP' })).not.toBeInTheDocument()
    expect(gate.queryByText(/restore purchases/i)).not.toBeInTheDocument()
    expect(screen.queryByRole('textbox', { name: 'Your message' })).not.toBeInTheDocument()
    expect(mocked.refresh).not.toHaveBeenCalled()

    fireEvent.click(gate.getByRole('button', { name: 'Check again' }))
    await waitFor(() =>
      expect(mocked.refresh).toHaveBeenCalledExactlyOnceWith({ afterVipVerification: true })
    )
    expect(mocked.syncVip).toHaveBeenNthCalledWith(2, proof, expect.any(AbortSignal))
    expect(gate.queryByText(/could not verify your VIP access/)).not.toBeInTheDocument()
  })

  it('offers purchase recovery when the Marketplace has no active VIP and no proof is found', async () => {
    mocked.language = 'en-US'
    mocked.client.session!.available = false
    mocked.client.session!.reason = 'vip_required'
    render(<LiveSeasonConversation target={lia} />)

    const gate = within(screen.getByRole('region', { name: 'Live Chat pauses here' }))
    fireEvent.click(gate.getByRole('button', { name: 'Already VIP?' }))
    expect(await gate.findByText(/restore purchases in the Marketplace/i)).toBeVisible()
    expect(gate.getByRole('link', { name: 'Explore VIP' })).toBeVisible()
    expect(mocked.syncVip).not.toHaveBeenCalled()
  })

  it('offers only the exact pending request for recovery', async () => {
    mocked.client.pending = {
      requestId: 'pending-id',
      kind: 'chat',
      text: 'Saved request',
      context: { seasonId: 'live-run', day: 7, actor: { id: 'lia' } } as LiveSeasonContext,
    }
    render(<LiveSeasonConversation target={lia} />)
    expect(screen.queryByRole('button', { name: 'Изпрати' })).not.toBeInTheDocument()
    expect(screen.getByText('Можеш да продължиш с действията в Social.')).toBeInTheDocument()
    const check = screen.getByRole('button', { name: 'Провери за отговор' })
    expect(check.closest('.live-season-chat__fallback')).toContainElement(
      screen.getByText('Още няма потвърден отговор.')
    )
    await act(async () => fireEvent.click(check))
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
  it('hides credential settings when the connection is managed', () => {
    mocked.client.session!.managedConnection = true
    const { container } = render(<LiveSeasonSettings />)
    expect(container).toBeEmptyDOMElement()
  })
  it('submits the selected provider and clears the key after connecting', async () => {
    render(<LiveSeasonSettings />)
    const input = screen.getByLabelText('API ключ за локалния тест')
    expect(input).toHaveAttribute('type', 'password')
    fireEvent.change(screen.getByLabelText('AI доставчик'), { target: { value: 'openai' } })
    fireEvent.change(input, { target: { value: 'only-a-test-key-never-store-it' } })
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Свържи AI' })))
    expect(mocked.configure).toHaveBeenCalledWith('openai', 'only-a-test-key-never-store-it', true)
    expect(input).toHaveValue('')
  })

  it('keeps Connect available and retains the pasted key when the server is unreachable', async () => {
    mocked.language = 'en-US'
    mocked.client.session = null
    mocked.client.error = 'server_unavailable'
    mocked.configure.mockRejectedValueOnce(new Error('server_unavailable'))
    render(<LiveSeasonSettings />)
    const input = screen.getByLabelText('API key for the local playtest')
    fireEvent.change(input, { target: { value: 'local-reconnect-test-key' } })
    const connect = screen.getByRole('button', { name: 'Connect AI' })
    expect(connect).toBeEnabled()
    await act(async () => fireEvent.click(connect))
    expect(mocked.configure).toHaveBeenCalledWith('gemini', 'local-reconnect-test-key', true)
    expect(input).toHaveValue('local-reconnect-test-key')
  })

  it('shows how Windows remembers the AI connection in English', () => {
    mocked.language = 'en-US'
    mocked.client.session!.credentialStorageAvailable = true
    render(<LiveSeasonSettings />)
    expect(screen.getByRole('button', { name: 'Connect AI' })).toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: 'Remember this key' })).toBeChecked()
    expect(screen.getByText(/Windows can protect and reload this key/)).toBeInTheDocument()
    expect(screen.getByText(/it is not an invoice/)).toBeInTheDocument()
    expect(screen.queryByText(/Day 1/)).not.toBeInTheDocument()
  })
})

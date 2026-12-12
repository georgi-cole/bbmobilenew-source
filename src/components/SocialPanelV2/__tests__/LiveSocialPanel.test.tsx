import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { PreviewChatStatus } from '../../../live/preview/types'
import type { Player } from '../../../types'
import LiveSocialPanel, { type LiveSocialPanelProps } from '../LiveSocialPanel'

const PLAYERS: Player[] = [
  { id: 'human', name: 'You', avatar: '🙂', status: 'active', isUser: true },
  { id: 'lia', name: 'Lia', avatar: '👩', status: 'loh' },
  { id: 'finn', name: 'Finn', avatar: '🧑', status: 'active' },
]

function makeChat(overrides: Partial<PreviewChatStatus> = {}): PreviewChatStatus {
  return {
    available: true,
    verified: true,
    readOnlyDialogue: true,
    messages: [
      { id: '1', role: 'user', targetId: 'lia', text: 'Как виждаш Ден 1?' },
      { id: '2', role: 'assistant', targetId: 'lia', text: 'Запазен отговор за Lia.' },
      { id: '3', role: 'assistant', targetId: 'finn', text: 'Отделен отговор за Finn.' },
    ],
    limit: {
      dailyReplies: 6,
      deliveredReplies: 2,
      remainingReplies: 4,
      previewLimitMicroEur: 50000,
      committedMicroEur: 2000,
      reservationMicroEur: 20000,
    },
    ...overrides,
  }
}

function makeProps(overrides: Partial<LiveSocialPanelProps> = {}): LiveSocialPanelProps {
  return {
    open: true,
    onClose: vi.fn(),
    players: PLAYERS,
    humanPlayerId: 'human',
    resources: { energy: 7, influence: 3, info: 2 },
    day: 1,
    selectedTargetId: 'lia',
    onTargetChange: vi.fn(),
    chat: makeChat(),
    busy: false,
    pendingRetry: false,
    onSend: vi.fn().mockResolvedValue(undefined),
    onRetry: vi.fn().mockResolvedValue(undefined),
    onOpenSettings: vi.fn(),
    onAction: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  }
}

afterEach(cleanup)

describe('LiveSocialPanel', () => {
  it('uses the Social sheet and public roster without invented relationship reads', () => {
    render(<LiveSocialPanel {...makeProps()} />)

    const dialog = screen.getByRole('dialog', { name: 'LIVE Social' })
    expect(dialog).toHaveClass('sp2-backdrop')
    expect(screen.getByText('Social Phase')).toHaveClass('sp2-header__title')
    expect(screen.getByLabelText('Energy: 7')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Lia/ })).toHaveClass('pc')
    expect(screen.queryByLabelText('Lia relationship details')).not.toBeInTheDocument()
    expect(screen.queryByText('Neutral')).not.toBeInTheDocument()
    expect(screen.getByText(/Разговорът още не променя играта/)).toBeInTheDocument()
  })

  it('only displays authoritative messages for the controlled target', () => {
    const props = makeProps()
    const { rerender } = render(<LiveSocialPanel {...props} />)
    const liaLog = screen.getByRole('log', { name: 'Разговор с Lia' })
    expect(within(liaLog).getByText('Запазен отговор за Lia.')).toBeInTheDocument()
    expect(screen.queryByText('Отделен отговор за Finn.')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /Finn/ }))
    expect(props.onTargetChange).toHaveBeenCalledWith('finn')
    expect(screen.getByRole('log', { name: 'Разговор с Lia' })).toBeInTheDocument()

    rerender(<LiveSocialPanel {...props} selectedTargetId="finn" />)
    expect(screen.getByText('Отделен отговор за Finn.')).toBeInTheDocument()
    expect(screen.queryByText('Запазен отговор за Lia.')).not.toBeInTheDocument()
  })

  it('uses the current human ID and excludes eliminated targets', () => {
    const players: Player[] = [
      { ...PLAYERS[0], name: 'Guest', isUser: false },
      { ...PLAYERS[1], status: 'evicted' },
      { ...PLAYERS[2], isUser: true },
    ]
    render(
      <LiveSocialPanel
        {...makeProps({ players, humanPlayerId: 'finn', selectedTargetId: 'human' })}
      />
    )
    expect(screen.getByRole('button', { name: /Guest/ })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Finn/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Lia/ })).not.toBeInTheDocument()
  })

  it('delegates one send and waits for server history instead of inventing a reply', async () => {
    let resolveSend!: () => void
    const onSend = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveSend = resolve
        })
    )
    render(<LiveSocialPanel {...makeProps({ onSend })} />)
    const input = screen.getByRole('textbox', { name: 'Съобщение до Lia' })
    fireEvent.change(input, { target: { value: '  Имаш ли план?  ' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    fireEvent.keyDown(input, { key: 'Enter' })

    expect(onSend).toHaveBeenCalledTimes(1)
    expect(onSend).toHaveBeenCalledWith('Имаш ли план?')
    expect(input).toBeDisabled()
    expect(screen.getByRole('log')).not.toHaveTextContent('Имаш ли план?')
    await act(async () => resolveSend())
    expect(input).toHaveValue('')
    expect(screen.getByRole('log')).not.toHaveTextContent('Имаш ли план?')
  })

  it('retains the unsent draft when the request fails', async () => {
    const onSend = vi.fn().mockRejectedValue(new Error('unavailable'))
    render(<LiveSocialPanel {...makeProps({ onSend })} />)
    const input = screen.getByRole('textbox', { name: 'Съобщение до Lia' })
    fireEvent.change(input, { target: { value: 'Какво мислиш?' } })
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Изпрати' })))
    expect(input).toHaveValue('Какво мислиш?')
    expect(screen.getByRole('alert')).toHaveTextContent('Заявката не е потвърдена')
    expect(screen.getByRole('log')).not.toHaveTextContent('Какво мислиш?')
  })

  it('only exposes explicit exact-request retry while a request is unresolved', async () => {
    const props = makeProps({ pendingRetry: true })
    render(<LiveSocialPanel {...props} />)
    expect(screen.getByRole('textbox')).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Изпрати' })).toBeDisabled()
    expect(props.onRetry).not.toHaveBeenCalled()
    await act(async () =>
      fireEvent.click(screen.getByRole('button', { name: 'Провери същата заявка' }))
    )
    expect(props.onRetry).toHaveBeenCalledTimes(1)
    expect(props.onSend).not.toHaveBeenCalled()
  })

  it('routes configuration to settings without a key field or automatic provider call', () => {
    const props = makeProps({
      chat: makeChat({ available: false, reason: 'provider_unconfigured', limit: undefined }),
    })
    render(<LiveSocialPanel {...props} />)
    expect(screen.getByRole('textbox')).toBeDisabled()
    expect(screen.getByRole('status')).toHaveTextContent('Свържи AI от настройките')
    expect(document.querySelector('input[type="password"]')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Настройки за AI' }))
    expect(props.onOpenSettings).toHaveBeenCalledTimes(1)
    expect(props.onSend).not.toHaveBeenCalled()
  })

  it('delegates explicit game actions without changing displayed resources locally', async () => {
    const props = makeProps()
    render(<LiveSocialPanel {...props} />)
    fireEvent.click(screen.getByText('Игрови действия'))
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Комплимент' })))
    expect(props.onAction).toHaveBeenCalledWith('compliment')
    expect(props.onSend).not.toHaveBeenCalled()
    expect(screen.getByLabelText('Energy: 7')).toBeInTheDocument()
  })

  it('does not send after Day 1 and closes with Escape', () => {
    const props = makeProps({ day: 2 })
    const { rerender } = render(<LiveSocialPanel {...props} />)
    expect(screen.getByRole('textbox')).toBeDisabled()
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    expect(props.onClose).toHaveBeenCalledTimes(1)
    rerender(<LiveSocialPanel {...props} open={false} />)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(props.onSend).not.toHaveBeenCalled()
  })

  it('keeps history readable while explicit closed-window state disables game actions', () => {
    const props = makeProps({
      actionsAvailable: false,
      chat: makeChat({ available: false, reason: 'closed_window' }),
    })
    render(<LiveSocialPanel {...props} />)
    expect(screen.getByRole('log')).toHaveTextContent('Запазен отговор за Lia.')
    fireEvent.click(screen.getByText('Игрови действия'))
    expect(screen.getByText('Игровите действия за този прозорец са затворени.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Комплимент' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Обещай защита' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Комплимент' }))
    expect(props.onAction).not.toHaveBeenCalled()
  })
})

import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import LivePreviewApp from './LivePreviewApp'
import { LivePreviewClient } from './client'
import type { PreviewSession } from './types'

// Every game component is real. Importing the ordinary persistent store must
// fail, even if the resulting screen otherwise appears to work.
vi.mock('../../store/store', () => {
  throw new Error('LIVE must not initialize the ordinary game store')
})

function session(): PreviewSession {
  const cast = ['human', 'lia', 'rae', 'finn', 'mimi', 'aria', 'ali', 'nova'].map((id) => ({
    id,
    name: id === 'human' ? 'You' : id[0].toUpperCase() + id.slice(1),
    portraitUrl: `/assets/skins/${id === 'mimi' ? 'mimi' : id[0].toUpperCase() + id.slice(1)}_avatar.webp`,
  }))
  return {
    cast,
    csrfToken: 'local-integration-csrf',
    scenario: 'ai-loh',
    chat: {
      available: false,
      reason: 'provider_unconfigured',
      verified: false,
      readOnlyDialogue: true,
      messages: [],
      limit: {
        dailyReplies: 6,
        deliveredReplies: 0,
        remainingReplies: 6,
        previewLimitMicroEur: 50000,
        committedMicroEur: 0,
        reservationMicroEur: 20000,
      },
    },
    view: {
      seasonId: 'live-ui-integration-1',
      revision: 3,
      controllerMode: 'SIMULATED_ONLINE',
      day: 1,
      phase: 'social_1',
      socialWindow: { id: 'day-1-social-1', status: 'OPEN', weekendsEnabled: false },
      player: { id: 'human', resources: { energy: 7, influence: 3, info: 2 } },
      activeActorIds: cast.map((player) => player.id),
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

function response(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    headers: { 'Content-Type': 'application/json' },
  })
}

function deferredResponse() {
  let resolve!: (value: Response) => void
  const promise = new Promise<Response>((settle) => {
    resolve = settle
  })
  return { promise, resolve }
}

async function openApp(initial = session()) {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(response(initial))
  const client = new LivePreviewClient({ fetchImpl: fetcher, storage: sessionStorage })
  render(<LivePreviewApp client={client} />)
  await screen.findByRole('region', { name: 'Game action zone' })
  return { client, fetcher, initial }
}

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>().mockRejectedValue(new Error('Unexpected ambient request'))
  )
  localStorage.setItem('existing-profile', 'profile-must-stay-unchanged')
})

afterEach(() => {
  cleanup()
  expect(fetch).not.toHaveBeenCalled()
  expect(localStorage.getItem('existing-profile')).toBe('profile-must-stay-unchanged')
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  localStorage.clear()
  sessionStorage.clear()
})

describe('LIVE preview in the actual game UI', () => {
  it('mounts the real viewport, roster and dock and opens Social without an API key', async () => {
    const { fetcher } = await openApp()
    const actionZone = screen.getByRole('region', { name: 'Game action zone' })
    expect(actionZone).toHaveClass('tv-zone')
    expect(actionZone.querySelector('.tv-zone__viewport')).toBeInTheDocument()
    expect(document.querySelector('[data-houseguest-roster="true"]')).toBeInTheDocument()
    expect(screen.getByRole('navigation', { name: 'Main navigation' })).toBeInTheDocument()
    expect(screen.getByRole('toolbar', { name: 'Game actions' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Social' })).toBeEnabled()
    expect(screen.queryByLabelText(/API ключ за локалния тест/)).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Social' }))
    const social = screen.getByRole('dialog', { name: 'LIVE Social' })
    expect(within(social).getByRole('log', { name: 'Разговор с Lia' })).toBeInTheDocument()
    expect(within(social).getByRole('textbox')).toBeDisabled()
    expect(within(social).getByText(/Свържи AI от настройките/)).toBeInTheDocument()
    expect(social.querySelector('input[type="password"]')).toBeNull()
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(fetcher.mock.calls[0][0]).toBe('/preview/session')
    expect(fetcher.mock.calls[0][1]?.method).toBe('GET')
  })

  it('opens the clicked portrait conversation and displays only a delivered server reply', async () => {
    const initial = session()
    initial.chat = { ...initial.chat, available: true, reason: undefined }
    const { fetcher, client } = await openApp(initial)
    fireEvent.click(screen.getByRole('button', { name: /^Finn/ }))
    const social = screen.getByRole('dialog', { name: 'LIVE Social' })
    expect(within(social).getByRole('log', { name: 'Разговор с Finn' })).toBeInTheDocument()
    const input = within(social).getByRole('textbox', { name: 'Съобщение до Finn' })
    const pending = deferredResponse()
    fetcher.mockReturnValueOnce(pending.promise)
    fireEvent.change(input, { target: { value: 'Имаш ли план за днес?' } })
    fireEvent.click(within(social).getByRole('button', { name: 'Изпрати' }))

    expect(fetcher).toHaveBeenCalledTimes(2)
    expect(fetcher.mock.calls[1][0]).toBe('/preview/chat')
    expect(JSON.parse(String(fetcher.mock.calls[1][1]?.body))).toMatchObject({
      seasonId: initial.view.seasonId,
      expectedRevision: initial.view.revision,
      targetId: 'finn',
      text: 'Имаш ли план за днес?',
    })
    expect(within(social).getByRole('log')).not.toHaveTextContent('Имаш ли план за днес?')
    expect(input).toBeDisabled()

    const chat = {
      ...initial.chat,
      verified: true,
      messages: [
        {
          id: 'delivered-1',
          role: 'user' as const,
          targetId: 'finn',
          text: 'Имаш ли план за днес?',
        },
        {
          id: 'delivered-2',
          role: 'assistant' as const,
          targetId: 'finn',
          text: 'Отговор, потвърден от тестовия сървър.',
        },
      ],
    }
    await act(async () =>
      pending.resolve(response({ status: 'applied', view: initial.view, chat }))
    )
    expect(within(social).getByRole('log')).toHaveTextContent(
      'Отговор, потвърден от тестовия сървър.'
    )
    expect(input).toHaveValue('')
    expect(client.getSnapshot().session?.view).toEqual(initial.view)
    fireEvent.click(within(social).getByRole('button', { name: /^Lia/ }))
    expect(within(social).getByRole('log', { name: 'Разговор с Lia' })).not.toHaveTextContent(
      'Отговор, потвърден от тестовия сървър.'
    )
    expect(fetcher).toHaveBeenCalledTimes(2)
  })

  it('defaults unconfigured Settings to Gemini and keeps the key private until explicit submission', async () => {
    const { fetcher, initial, client } = await openApp()
    fireEvent.click(screen.getByRole('button', { name: 'Social' }))
    fireEvent.click(screen.getByRole('button', { name: 'Настройки за AI' }))
    expect(screen.queryByRole('dialog', { name: 'LIVE Social' })).not.toBeInTheDocument()
    const settings = screen.getByRole('dialog', { name: 'Settings · LIVE' })
    const keyInput = within(settings).getByLabelText('Gemini API ключ за локалния тест')
    expect(within(settings).getByRole('combobox', { name: 'AI доставчик' })).toHaveValue('gemini')
    expect(within(settings).getByRole('link', { name: /Google AI Studio/ })).toHaveAttribute(
      'href',
      'https://aistudio.google.com/api-keys'
    )
    expect(
      within(settings).getByText(/За безплатен тест избери проект с Free tier/)
    ).toBeInTheDocument()
    expect(
      within(settings).getByText(/Ключ от платен проект може да се таксува/)
    ).toBeInTheDocument()
    expect(keyInput).toHaveAttribute('type', 'password')
    expect(keyInput).toHaveAttribute('autocomplete', 'off')
    expect(keyInput).toHaveAttribute('maxlength', '2048')
    const key = 'AQ.local-integration-placeholder'
    fireEvent.change(keyInput, { target: { value: key } })
    expect(fetcher).toHaveBeenCalledTimes(1)

    const configured = {
      ...initial,
      chat: {
        ...initial.chat,
        provider: 'gemini' as const,
        available: true,
        reason: undefined,
        verified: false,
      },
    }
    const pending = deferredResponse()
    fetcher.mockReturnValueOnce(pending.promise).mockResolvedValueOnce(response(configured))
    fireEvent.click(within(settings).getByRole('button', { name: 'Свържи AI' }))
    expect(keyInput).toHaveValue('')
    expect(fetcher.mock.calls[1][0]).toBe('/preview/chat/configure')
    expect(JSON.parse(String(fetcher.mock.calls[1][1]?.body))).toEqual({
      provider: 'gemini',
      apiKey: key,
    })
    expect(within(settings).getByRole('combobox', { name: 'AI доставчик' })).toBeDisabled()
    await act(async () =>
      pending.resolve(response({ status: 'configured', chat: configured.chat }))
    )
    await waitFor(() => expect(client.getSnapshot().busy).toBe(false))
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual([
      '/preview/session',
      '/preview/chat/configure',
      '/preview/session',
    ])
    expect(
      within(settings).queryByText('Връзката е потвърдена с реален AI отговор.')
    ).not.toBeInTheDocument()
    expect(JSON.stringify(client.getSnapshot())).not.toContain(key)
    expect(JSON.stringify(localStorage)).not.toContain(key)
    expect(sessionStorage.getItem('big-eye-live-preview-pending-v1')).toBeNull()

    fireEvent.click(within(settings).getByRole('button', { name: 'Назад към играта' }))
    expect(screen.queryByLabelText(/API ключ за локалния тест/)).not.toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'Game action zone' })).toBeInTheDocument()
  })

  it('clears a drafted key when switching provider and preserves configured OpenAI on reopening Settings', async () => {
    const { fetcher, initial, client } = await openApp()
    fireEvent.click(screen.getByRole('button', { name: 'Social' }))
    fireEvent.click(screen.getByRole('button', { name: 'Настройки за AI' }))
    const settings = screen.getByRole('dialog', { name: 'Settings · LIVE' })
    const selector = within(settings).getByRole('combobox', { name: 'AI доставчик' })
    fireEvent.change(within(settings).getByLabelText('Gemini API ключ за локалния тест'), {
      target: { value: 'AQ.never-send-to-another-provider' },
    })
    fireEvent.change(selector, { target: { value: 'openai' } })
    const keyInput = within(settings).getByLabelText('OpenAI API ключ за локалния тест')
    expect(keyInput).toHaveValue('')
    expect(keyInput).toHaveAttribute('maxlength', '512')
    expect(within(settings).getByRole('button', { name: 'Свържи AI' })).toBeDisabled()
    expect(within(settings).getByRole('link', { name: /API ключове в OpenAI/ })).toHaveAttribute(
      'href',
      'https://platform.openai.com/api-keys'
    )
    expect(fetcher).toHaveBeenCalledTimes(1)

    const configured = {
      ...initial,
      chat: { ...initial.chat, provider: 'openai' as const, available: true, reason: undefined },
    }
    fetcher
      .mockResolvedValueOnce(response({ status: 'configured', chat: configured.chat }))
      .mockResolvedValueOnce(response(configured))
    fireEvent.change(keyInput, { target: { value: 'sk-local-openai-placeholder' } })
    fireEvent.click(within(settings).getByRole('button', { name: 'Свържи AI' }))
    await waitFor(() => expect(client.getSnapshot().busy).toBe(false))
    expect(JSON.parse(String(fetcher.mock.calls[1][1]?.body))).toEqual({
      provider: 'openai',
      apiKey: 'sk-local-openai-placeholder',
    })
    expect(JSON.stringify(fetcher.mock.calls)).not.toContain('AQ.never-send-to-another-provider')
    fireEvent.click(within(settings).getByRole('button', { name: 'Назад към играта' }))
    fireEvent.click(screen.getByRole('button', { name: 'Social' }))
    fireEvent.click(screen.getByRole('button', { name: 'Настройки за AI' }))
    expect(screen.getByRole('combobox', { name: 'AI доставчик' })).toHaveValue('openai')
    expect(screen.getByLabelText('OpenAI API ключ за локалния тест')).toHaveValue('')
    expect(screen.getByText('Текуща връзка: OpenAI.')).toBeInTheDocument()
    expect(fetcher).toHaveBeenCalledTimes(3)
  })

  it('shows Gemini quota exhaustion in the conversation without retrying or changing providers', async () => {
    const initial = session()
    initial.chat = {
      ...initial.chat,
      provider: 'gemini',
      available: true,
      reason: undefined,
    }
    const { fetcher, client } = await openApp(initial)
    fireEvent.click(screen.getByRole('button', { name: 'Social' }))
    const social = screen.getByRole('dialog', { name: 'LIVE Social' })
    const input = within(social).getByRole('textbox', { name: 'Съобщение до Lia' })
    fetcher.mockResolvedValueOnce(
      response({
        status: 'rejected',
        reason: 'provider_quota_exhausted',
        view: initial.view,
        chat: { ...initial.chat, available: false, reason: 'provider_quota_exhausted' },
      })
    )
    fireEvent.change(input, { target: { value: 'Как ще играем днес?' } })
    fireEvent.click(within(social).getByRole('button', { name: 'Изпрати' }))
    await waitFor(() => expect(client.getSnapshot().busy).toBe(false))
    expect(within(social).getByRole('alert')).toHaveTextContent(
      'Достигнат е лимитът за заявки на Gemini'
    )
    expect(within(social).getByRole('alert')).toHaveTextContent(
      'Няма автоматично преминаване към платен доставчик'
    )
    expect(input).toBeDisabled()
    expect(client.getSnapshot().session?.chat.provider).toBe('gemini')
    expect(client.getSnapshot().pending).toBeNull()
    await client.retry()
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual(['/preview/session', '/preview/chat'])
    expect(within(social).getByRole('log')).toHaveTextContent(
      'Все още няма съобщения в този разговор.'
    )
    expect(client.getSnapshot().session?.chat.messages).toEqual([])
  })

  it('updates resources from the acknowledged backend action without local game execution', async () => {
    const { fetcher, initial, client } = await openApp()
    fireEvent.click(screen.getByRole('button', { name: 'Social' }))
    const social = screen.getByRole('dialog', { name: 'LIVE Social' })
    fireEvent.click(within(social).getByText('Игрови действия'))
    const updated = structuredClone(initial)
    updated.view.revision += 1
    updated.view.player.resources = { energy: 4, influence: 5, info: 1 }
    const pending = deferredResponse()
    fetcher.mockReturnValueOnce(pending.promise).mockResolvedValueOnce(response(updated))
    fireEvent.click(within(social).getByRole('button', { name: 'Комплимент' }))

    expect(within(social).getByLabelText('Energy: 7')).toBeInTheDocument()
    expect(within(social).queryByLabelText('Energy: 4')).not.toBeInTheDocument()
    expect(fetcher.mock.calls[1][0]).toBe('/preview/command')
    const body = JSON.parse(String(fetcher.mock.calls[1][1]?.body))
    expect(body).toMatchObject({
      seasonId: initial.view.seasonId,
      operation: 'act',
      command: { actionId: 'compliment', targetId: 'lia', expectedRevision: initial.view.revision },
    })
    expect(body.command.requestId).toEqual(expect.any(String))
    await act(async () => pending.resolve(response({ status: 'applied', view: updated.view })))
    await waitFor(() => expect(client.getSnapshot().busy).toBe(false))
    expect(within(social).getByLabelText('Energy: 4')).toBeInTheDocument()
    expect(within(social).getByLabelText('Influence: 5')).toBeInTheDocument()
    expect(within(social).getByLabelText('Info: 1')).toBeInTheDocument()
    expect(client.getSnapshot().session?.view).toEqual(updated.view)
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual([
      '/preview/session',
      '/preview/command',
      '/preview/session',
    ])
  })

  it('opens a Play confirmation and only closes the social window on explicit confirmation', async () => {
    const { fetcher, initial, client } = await openApp()
    fireEvent.click(screen.getByRole('button', { name: 'Приключи разговорите' }))
    let confirmation = screen.getByRole('dialog', { name: 'Social Phase' })
    expect(
      within(confirmation).getByText('След потвърждение този прозорец за разговори приключва.')
    ).toBeInTheDocument()
    expect(fetcher).toHaveBeenCalledTimes(1)
    fireEvent.click(within(confirmation).getByRole('button', { name: 'Назад към играта' }))
    expect(client.getSnapshot().session?.view.socialWindow.status).toBe('OPEN')
    expect(fetcher).toHaveBeenCalledTimes(1)

    const closed = structuredClone(initial)
    closed.view.revision += 1
    closed.view.socialWindow.status = 'CLOSED'
    closed.chat = { ...closed.chat, available: false, reason: 'closed_window' }
    fetcher
      .mockResolvedValueOnce(response({ status: 'applied', view: closed.view }))
      .mockResolvedValueOnce(response(closed))
    fireEvent.click(screen.getByRole('button', { name: 'Приключи разговорите' }))
    confirmation = screen.getByRole('dialog', { name: 'Social Phase' })
    await act(async () =>
      fireEvent.click(within(confirmation).getByRole('button', { name: 'Приключи разговорите' }))
    )
    await waitFor(() => expect(client.getSnapshot().busy).toBe(false))
    expect(JSON.parse(String(fetcher.mock.calls[1][1]?.body))).toMatchObject({
      seasonId: initial.view.seasonId,
      operation: 'closeWindow',
      command: { expectedRevision: initial.view.revision },
    })
    expect(client.getSnapshot().session?.view.socialWindow.status).toBe('CLOSED')
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual([
      '/preview/session',
      '/preview/command',
      '/preview/session',
    ])
  })
})

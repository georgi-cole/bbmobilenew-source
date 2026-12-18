import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { describe, expect, it } from 'vitest'
import { PRACTICE_DAY_EXIT } from '../../onboarding/practiceDayRuntime'
import PracticeDay from './PracticeDay'
import PracticeLiveChat from './PracticeLiveChat'

describe('Day 1 tutorial', () => {
  it('lets the player try a Live Chat message and see the selected hubmate reply', () => {
    render(<PracticeLiveChat name="Nova" />)
    expect(screen.getByRole('heading', { name: 'Talk to Nova' })).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))
    const conversation = within(screen.getByRole('log', { name: 'Practice conversation' }))
    expect(conversation.getByText('How are you feeling about the first day?')).toBeVisible()
    expect(conversation.getByText('Nova')).toBeVisible()
    expect(conversation.getByText(/good to have someone check in/)).toBeVisible()
    const chat = screen.getByRole('region', { name: 'Practice Live Chat' })
    expect(chat).toHaveAttribute('data-practice-live-reading')
    fireEvent.click(screen.getByRole('button', { name: 'Continue to Social moves' }))
    expect(chat).not.toHaveAttribute('data-practice-live-reading')
    expect(conversation.getByText('Nova')).toBeVisible()
  })

  it('uses a separate game document and accepts exit only from that game', () => {
    render(
      <MemoryRouter initialEntries={['/how-to-play/tutorial']}>
        <Routes>
          <Route path="/how-to-play/tutorial" element={<PracticeDay />} />
          <Route path="/" element={<h1>How to play</h1>} />
        </Routes>
      </MemoryRouter>
    )

    const frame = screen.getByTitle<HTMLIFrameElement>('Day 1 tutorial')
    expect(new URL(frame.src).searchParams.get('practice-day')).toBe('1')
    expect(new URL(frame.src).hash).toBe('#/game')
    act(() => {
      window.dispatchEvent(new MessageEvent('message', { source: window, data: PRACTICE_DAY_EXIT }))
    })
    expect(frame).toBeInTheDocument()

    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', { source: frame.contentWindow, data: PRACTICE_DAY_EXIT })
      )
    })
    expect(screen.getByRole('heading', { name: 'How to play' })).toBeVisible()
  })
})

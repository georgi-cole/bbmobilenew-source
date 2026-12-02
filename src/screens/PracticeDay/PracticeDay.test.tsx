import { act, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { describe, expect, it } from 'vitest'
import { PRACTICE_DAY_EXIT } from '../../onboarding/practiceDayRuntime'
import PracticeDay from './PracticeDay'

describe('Day 1 tutorial', () => {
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

import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { describe, expect, it, vi } from 'vitest'
import PracticeDay from './PracticeDay'

function renderTutorial() {
  return render(
    <MemoryRouter initialEntries={['/?menu=how-to-play', '/how-to-play/tutorial']}>
      <Routes>
        <Route path="/" element={<h1>Home Hub</h1>} />
        <Route path="/how-to-play/tutorial" element={<PracticeDay />} />
      </Routes>
    </MemoryRouter>
  )
}

function click(name: string | RegExp) {
  fireEvent.click(screen.getByRole('button', { name }))
}

function playThroughSafety() {
  click('Play')
  click('Paper')
  expect(screen.getByRole('status')).toHaveTextContent('Try again')
  click('Rock')
  expect(screen.getByText('You won Leader of the Hub.')).toBeInTheDocument()
  click('Social')
  expect(screen.getByRole('button', { name: /Compliment/ })).toBeDisabled()
  click('Aria')
  click(/Compliment/)
  click('Confessional')

  const nominations = screen.getByRole('button', { name: 'Confirm nominees' })
  expect(nominations).toBeDisabled()
  click('Jax')
  click('Kai')
  expect(screen.getByRole('button', { name: 'Finn' })).toBeDisabled()
  fireEvent.click(nominations)
  expect(screen.getByText('Jax and Kai are on the block.')).toBeInTheDocument()

  click('Play')
  click('Pad 2, lit')
  click('Pad 1, lit')
  click('Pad 3, lit')
  expect(screen.getByText('You won the Power of Safety.')).toBeInTheDocument()
  click('Confessional')
}

function openTieBreakBallot(reply: 'Hear them out' | 'Decline') {
  click('Incoming')
  expect(screen.getByText(/Can we talk about who might be in trouble tonight/)).toBeInTheDocument()
  click(reply)
  click('Play')
  expect(screen.getByText('Live vote • Tied 2–2')).toBeInTheDocument()
  click('Confessional')
}

describe('Day 1 tutorial', () => {
  it('carries choices through Safety, elimination and Day 2 without persisting game data', () => {
    const writeStorage = vi.spyOn(Storage.prototype, 'setItem')
    try {
      renderTutorial()
      playThroughSafety()
      click('Save Jax')
      expect(screen.queryByRole('button', { name: 'Nominate Jax' })).not.toBeInTheDocument()
      click('Nominate Finn')
      expect(screen.getByText('Kai and Finn face the vote.')).toBeInTheDocument()
      openTieBreakBallot('Hear them out')
      expect(
        screen.queryByRole('button', { name: 'Vote to eliminate Jax' })
      ).not.toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Confirm vote' })).toBeDisabled()
      click('Vote to eliminate Finn')
      click('Confirm vote')
      expect(screen.getByText('Finn has been eliminated.')).toBeInTheDocument()
      fireEvent.click(screen.getByText('Game Log'))
      expect(screen.getByText('You saved Jax. Finn took the open spot.')).toBeVisible()

      click('Play')
      expect(screen.getByRole('heading', { name: 'Day 2 begins' })).toBeInTheDocument()
      const roster = within(screen.getByRole('list', { name: 'Hubmates still in the game' }))
      expect(roster.getAllByRole('listitem')).toHaveLength(6)
      expect(roster.queryByText('Finn')).not.toBeInTheDocument()
      expect(roster.getByText('Jax')).toBeInTheDocument()
      click('Back to How to play')
      expect(screen.getByRole('heading', { name: 'Home Hub' })).toBeInTheDocument()
      expect(writeStorage).not.toHaveBeenCalled()
    } finally {
      writeStorage.mockRestore()
    }
  })

  it('takes both original nominees to the vote when Safety is left unused', () => {
    renderTutorial()
    playThroughSafety()
    click('Keep both nominees')
    expect(screen.getByText('Jax and Kai face the vote.')).toBeInTheDocument()
    openTieBreakBallot('Decline')
    expect(screen.getByRole('button', { name: 'Vote to eliminate Jax' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Vote to eliminate Kai' })).toBeEnabled()
    click('Exit tutorial')
    expect(screen.getByRole('heading', { name: 'Home Hub' })).toBeInTheDocument()
  })
})

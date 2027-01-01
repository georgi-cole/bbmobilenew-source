import { describe, expect, it } from 'vitest'
import type { Player } from '../../../types'
import {
  getSpotlightLeader,
  shouldRenderGameControlDock,
  shouldShowGameControlDock,
} from '../gameScreenUiGuards'

describe('shouldShowGameControlDock', () => {
  it('shows the dock on the main game screen when no blockers are active', () => {
    expect(shouldShowGameControlDock(true, [false, false, false])).toBe(true)
  })

  it('keeps the dock mounted on the main game screen even while flows are blocking', () => {
    expect(shouldShowGameControlDock(true, [false, true, false])).toBe(true)
  })

  it('hides the dock before gameplay starts', () => {
    expect(shouldShowGameControlDock(false, [false, false])).toBe(false)
  })

  it('keeps the dock visible for terminal survivor runs so the end modal can mount', () => {
    expect(shouldShowGameControlDock(false, [false, false], true)).toBe(true)
  })
})

describe('shouldRenderGameControlDock', () => {
  it('hides the game dock while the season finale chat owns the screen controls', () => {
    expect(shouldRenderGameControlDock(true, true)).toBe(false)
  })

  it('keeps the dock visible outside the season finale when it is available', () => {
    expect(shouldRenderGameControlDock(true, false)).toBe(true)
  })
})

describe('getSpotlightLeader', () => {
  const leader: Player = { id: 'lia', name: 'Lia', avatar: '', status: 'loh' }

  it('uses the announced LOH even if they also hold POS', () => {
    expect(getSpotlightLeader({ lohId: leader.id }, [leader], false)).toBe(leader)
    const doubleWinner: Player = { ...leader, status: 'loh+pos' }
    expect(getSpotlightLeader({ lohId: leader.id }, [doubleWinner], false)).toBe(doubleWinner)
  })

  it('returns no leader before the reveal or when the saved holder is invalid', () => {
    expect(getSpotlightLeader({ lohId: null }, [leader], false)).toBeUndefined()
    expect(getSpotlightLeader({ lohId: leader.id }, [leader], true)).toBeUndefined()
    expect(getSpotlightLeader({ lohId: leader.id }, [], false)).toBeUndefined()
    expect(
      getSpotlightLeader({ lohId: leader.id }, [{ ...leader, status: 'pos' }], false)
    ).toBeUndefined()
    expect(
      getSpotlightLeader({ lohId: leader.id }, [{ ...leader, name: ' ' }], false)
    ).toBeUndefined()
  })
})

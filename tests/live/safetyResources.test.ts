import { describe, expect, it } from 'vitest'
import { applyLiveSocialCommand } from '../../src/live/authority'
import { createLiveNominationFixture } from '../../server/live/nominationAuthority'
import {
  deriveLiveOpeningEnergySpend,
  grantLiveExplicitSafetySaveResources,
  grantLiveInitialNominationResources,
  grantLiveReplacementResources,
  grantLiveSafetyCompetitionResources,
  grantLiveSecondWindResources,
} from '../../server/live/safetyResources'

function fixture() {
  return createLiveNominationFixture().authority
}

describe('canonical LIVE Safety resources', () => {
  it('grants the original and replacement campaign allowances without changing game state or revision', () => {
    const authority = fixture()
    const domain = structuredClone(authority.domain)
    const context = structuredClone(authority.context)
    const simulation = structuredClone(authority.simulation)
    grantLiveInitialNominationResources(authority, ['rae', 'finn'])
    grantLiveReplacementResources(authority, 'mimi')
    expect(authority.actors.rae.resources).toEqual({ energy: 23, influence: 100, info: 100 })
    expect(authority.actors.finn.resources.energy).toBe(23)
    expect(authority.actors.mimi.resources.energy).toBe(23)
    expect(authority.actors.human.resources.energy).toBe(20)
    expect(authority.revision).toBe(0)
    expect(authority.domain).toEqual(domain)
    expect(authority.context).toEqual(context)
    expect(authority.simulation).toEqual(simulation)
    expect(authority.receipts).toEqual({})
  })

  it('caps new Energy at 30 without shrinking a larger carried bank', () => {
    const authority = fixture()
    authority.actors.rae.resources.energy = 29
    authority.actors.finn.resources.energy = 42
    grantLiveInitialNominationResources(authority, ['rae', 'finn'])
    expect(authority.actors.rae.resources.energy).toBe(30)
    expect(authority.actors.finn.resources.energy).toBe(42)
    grantLiveSecondWindResources(authority, { rae: 4, finn: 4 })
    expect(authority.actors.rae.resources.energy).toBe(30)
    expect(authority.actors.finn.resources.energy).toBe(42)
  })

  it('awards the POS winner and flattened second/third slots rather than whole tied groups', () => {
    const authority = fixture()
    grantLiveSafetyCompetitionResources(authority, {
      winnerId: 'human',
      lohId: 'lia',
      rankedGroups: [['human'], ['rae', 'finn', 'mimi'], ['lia', 'aria', 'ali', 'nova']],
    })
    expect(authority.actors.human.resources).toEqual({ energy: 25, influence: 112, info: 100 })
    expect(authority.actors.rae.resources.energy).toBe(22)
    expect(authority.actors.finn.resources.energy).toBe(21)
    expect(authority.actors.mimi.resources.energy).toBe(20)
    expect(authority.actors.lia.resources.energy).toBe(20)
  })

  it('preserves tied-group order and the extra influence when one actor holds both powers', () => {
    const authority = fixture()
    grantLiveSafetyCompetitionResources(authority, {
      winnerId: 'lia',
      lohId: 'lia',
      rankedGroups: [['lia'], ['finn', 'rae'], ['human', 'mimi', 'aria', 'ali', 'nova']],
    })
    expect(authority.actors.lia.resources).toEqual({ energy: 25, influence: 117, info: 100 })
    expect(authority.actors.finn.resources.energy).toBe(22)
    expect(authority.actors.rae.resources.energy).toBe(21)
  })

  it('grants only the explicit save allowance and the nonself holder favor', () => {
    const authority = fixture()
    grantLiveExplicitSafetySaveResources(authority, 'human', 'rae')
    expect(authority.actors.rae.resources).toEqual({ energy: 21, influence: 100, info: 100 })
    expect(authority.actors.human.resources).toEqual({ energy: 20, influence: 105, info: 100 })
    const self = fixture()
    grantLiveExplicitSafetySaveResources(self, 'human', 'human')
    expect(self.actors.human.resources).toEqual({ energy: 21, influence: 100, info: 100 })
  })

  it('caps awarded influence at the pinned bundled bank limit', () => {
    const authority = fixture()
    authority.actors.human.resources.influence = 9_998
    grantLiveExplicitSafetySaveResources(authority, 'human', 'rae')
    expect(authority.actors.human.resources.influence).toBe(10_000)
  })

  it('requires at least four opening-window Energy spent for Second Wind', () => {
    const authority = fixture()
    grantLiveSecondWindResources(authority, { human: 4, lia: 3, rae: 3.99, finn: 7 })
    expect(authority.actors.human.resources.energy).toBe(23)
    expect(authority.actors.finn.resources.energy).toBe(23)
    expect(authority.actors.lia.resources.energy).toBe(20)
    expect(authority.actors.rae.resources.energy).toBe(20)
    expect(authority.actors.mimi.resources.energy).toBe(20)
  })

  it('derives opening spend from real durable action receipts without recounting a replay', () => {
    const initial = fixture()
    const access = { authenticatedAccountId: initial.ownerAccountId, enabledForAccount: true }
    const command = {
      requestId: 'opening-protect',
      expectedRevision: 0,
      actionId: 'protect',
      targetId: 'lia',
    }
    const first = applyLiveSocialCommand(initial, access, command)
    expect(first.status).toBe('applied')
    const replay = applyLiveSocialCommand(first.state, access, command)
    expect(replay.status).toBe('replayed')
    const second = applyLiveSocialCommand(replay.state, access, {
      requestId: 'opening-compliment',
      expectedRevision: 1,
      actionId: 'compliment',
      targetId: 'rae',
    })
    expect(second.status).toBe('applied')
    const before = structuredClone(second.state)
    expect(deriveLiveOpeningEnergySpend(second.state)).toEqual({
      human: 3,
      lia: 0,
      rae: 0,
      finn: 0,
      mimi: 0,
      aria: 0,
      ali: 0,
      nova: 0,
    })
    expect(second.state).toEqual(before)
    expect(deriveLiveOpeningEnergySpend(initial).human).toBe(0)
  })

  it('rejects invalid competition placements before any resource write', () => {
    const authority = fixture()
    const before = structuredClone(authority)
    expect(() =>
      grantLiveSafetyCompetitionResources(authority, {
        winnerId: 'human',
        lohId: 'lia',
        rankedGroups: [['human'], ['rae', 'missing']],
      })
    ).toThrow('Invalid')
    expect(authority).toEqual(before)
    expect(() =>
      grantLiveSafetyCompetitionResources(authority, {
        winnerId: 'human',
        lohId: 'lia',
        rankedGroups: [['human'], ['rae', 'rae']],
      })
    ).toThrow('Invalid')
    expect(authority).toEqual(before)
  })
})

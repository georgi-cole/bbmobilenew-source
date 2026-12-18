import { describe, expect, it, vi } from 'vitest'
import { advance, hydrateGame } from '../../store/gameSlice'
import { replaceRealityDomain } from '../../social/socialSlice'
import { reconsiderLiveNominationTarget } from './strategy'
import { adoptLiveConversationNominationTarget } from './conversationState'
import { createConversationFixture } from './conversationTestFixtures'
import { buildLiveSeasonContext } from './context'

vi.mock('./runtime', () => ({ isLiveSeasonRuntime: true, isLocalLiveSeasonRuntime: true }))

describe('LIVE plan revision and ceremony continuity', () => {
  it('carries an accepted pitch into the actual nomination ceremony and listener memory', () => {
    const fixture = createConversationFixture(
      { phase: 'nominations', publicModeEnabled: false },
      20,
      { planning: true }
    )
    const domain = structuredClone(fixture.state().social.reality)
    domain.relationships.dex.human.trust = 100
    domain.relationships.dex.human.loyalty = 100
    domain.relationships.dex.kai.trust = -70
    domain.relationships.dex.kai.loyalty = -70
    fixture.dispatch(replaceRealityDomain(domain))
    const before = fixture.state().game.lohNominationPlan!
    const result = fixture.dispatch(
      reconsiderLiveNominationTarget({ lohId: 'dex', requesterId: 'human', subjectId: 'kai' })
    )
    expect(result.changed, result.reply).toBe(true)
    const plan = fixture.state().game.lohNominationPlan!
    expect(plan.targetId).toBe('kai')
    expect(plan.revision).toBe((before.revision ?? 1) + 1)
    expect(plan.initialNomineeIds).toContain('kai')
    expect(buildLiveSeasonContext(fixture.state(), 'dex')?.actor.listenerDisclosure).toMatchObject({
      outcome: 'truthful',
      targetId: 'kai',
    })
    const agreed = [...plan.initialNomineeIds]
    fixture.dispatch(advance())
    expect(fixture.state().game.phase).toBe('nomination_results')
    expect(fixture.state().game.nomineeIds).toEqual(agreed)
    expect(fixture.state().game.lohNominationPlan?.status).toBe('initial_block_set')
  })

  it('preserves the current decision after refusal and cannot reroll an identical argument', () => {
    const fixture = createConversationFixture({}, 20, { planning: true })
    const domain = structuredClone(fixture.state().social.reality)
    domain.relationships.dex.human.trust = -100
    domain.relationships.dex.human.loyalty = -100
    fixture.dispatch(replaceRealityDomain(domain))
    const plan = fixture.state().game.lohNominationPlan
    const input = { lohId: 'dex', requesterId: 'human', subjectId: 'kai' }
    const first = fixture.dispatch(reconsiderLiveNominationTarget(input))
    expect(first.changed, first.reply).toBe(false)
    expect(fixture.dispatch(reconsiderLiveNominationTarget(input))).toEqual(first)
    expect(fixture.state().game.lohNominationPlan).toEqual(plan)
  })

  it('rejects a stale revision, a protected nominee and a locked nomination decision', () => {
    const fixture = createConversationFixture({}, 20, { planning: true })
    const base = fixture.state().game
    const request = {
      seasonId: base.gameId,
      day: base.week,
      lohId: 'dex',
      requesterId: 'human',
      subjectId: 'kai',
      expectedRevision: (base.lohNominationPlan?.revision ?? 1) + 20,
    }
    fixture.dispatch(adoptLiveConversationNominationTarget(request))
    expect(fixture.state().game.lohNominationPlan?.targetId).toBe('nico')
    fixture.dispatch(
      hydrateGame({
        ...fixture.state().game,
        storeNominationProtections: [{ week: 2, targetId: 'kai' }],
      } as typeof base)
    )
    expect(
      fixture.dispatch(
        reconsiderLiveNominationTarget({ lohId: 'dex', requesterId: 'human', subjectId: 'kai' })
      ).changed
    ).toBe(false)
    fixture.dispatch(hydrateGame({ ...fixture.state().game, phase: 'social_2' }))
    expect(
      fixture.dispatch(
        reconsiderLiveNominationTarget({ lohId: 'dex', requesterId: 'human', subjectId: 'blue' })
      ).changed
    ).toBe(false)
  })

  it('does not claim to revise a stored block in a format that does not consume that plan', () => {
    const fixture = createConversationFixture({ publicModeEnabled: true }, 20, { planning: true })
    const plan = fixture.state().game.lohNominationPlan
    expect(
      fixture.dispatch(
        reconsiderLiveNominationTarget({ lohId: 'dex', requesterId: 'human', subjectId: 'kai' })
      ).changed
    ).toBe(false)
    expect(fixture.state().game.lohNominationPlan).toEqual(plan)
  })
})

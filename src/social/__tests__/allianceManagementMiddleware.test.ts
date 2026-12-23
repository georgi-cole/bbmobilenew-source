import { describe, expect, it, vi } from 'vitest'
import type { RootState } from '../../store/store'
import { createInitialRealityDomainState } from '../reality/state'
import { createRealityAlliance } from '../reality/relationshipForms'
import { allianceManagementMiddleware } from '../allianceManagementMiddleware'
import socialReducer, {
  commitRealityDomainUpdate,
  recordRealityCeremony,
  replaceRealityDomain,
} from '../socialSlice'

describe('alliance management middleware', () => {
  it.each([
    ['quinn', true],
    ['kai', false],
  ])(
    'reports the betrayal and breakup to %s only if they belong to the alliance',
    (viewer, receivesNews) => {
      const reality = createInitialRealityDomainState()
      const members = ['finn', 'ash', 'quinn']
      const players = [...members, 'kai', 'jax'].map((id) => ({
        id,
        name: id,
        isUser: id === viewer,
        status: 'active',
      }))
      createRealityAlliance(reality, {
        id: 'group',
        name: 'The Watch',
        purpose: 'Mutual protection',
        kind: 'GROUP',
        founderIds: members,
        memberIds: [],
        at: { day: 2, phase: 'social_1' },
      }).status = 'ACTIVE'
      let social = socialReducer(undefined, replaceRealityDomain(reality))
      const getState = () =>
        ({ game: { players, week: 2, phase: 'social_2' }, social }) as unknown as RootState
      const dispatch = vi.fn()
      const handle = allianceManagementMiddleware({ getState, dispatch } as never)((action) => {
        social = socialReducer(social, action as never)
        return action
      })
      const nomination = {
        kind: 'NOMINATIONS_LOCKED' as const,
        actorId: 'finn',
        day: 2,
        witnessIds: players.map((player) => player.id),
        eligibleAlternativeIds: ['kai', 'jax'],
        publicEligible: false,
      }
      handle(
        recordRealityCeremony({
          ...nomination,
          targetIds: ['ash'],
          phase: 'nomination_results',
        })
      )
      handle(
        recordRealityCeremony({
          ...nomination,
          targetIds: ['quinn'],
          phase: 'pos_ceremony_results',
          nominationStage: 'REPLACEMENT',
        })
      )
      const news = dispatch.mock.calls
        .map(([action]) => action)
        .filter(({ type }) => type === 'game/addTvEvent')
      expect(social.reality.alliances.group.status).toBe('DISSOLVED')
      if (receivesNews) {
        expect(news.map(({ payload }) => payload.text)).toEqual([
          'finn put ash on the block, breaking an alliance commitment in The Watch.',
          'finn put you on the block, breaking an alliance commitment in The Watch.',
          'The Watch broke up after a second member was put on the block by an ally.',
        ])
      } else {
        expect(news).toEqual([])
      }
    }
  )

  it('commits phase autonomy with copy-on-write and skips the completed phase', () => {
    const reality = createInitialRealityDomainState()
    reality.memoriesByOwner.ava = []
    let social = socialReducer(undefined, { type: 'test/init' })
    social = socialReducer(social, {
      type: 'social/replaceRealityDomain',
      payload: reality,
    })
    const memoriesByOwner = social.reality.memoriesByOwner
    const game = {
      week: 1,
      phase: 'social_1',
      seed: 13,
      mode: 'classic',
      players: [
        { id: 'ava', name: 'Ava', isUser: false, status: 'active' },
        { id: 'lia', name: 'Lia', isUser: true, status: 'active' },
      ],
      nomineeIds: [],
      competitionSeasonStateByPlayerId: {},
    }
    const getState = () => ({ game, social }) as unknown as RootState
    const dispatch = vi.fn((action: unknown) => {
      social = socialReducer(social, action as never)
      return action
    })
    const next = (action: unknown) => action
    const invoke = allianceManagementMiddleware({ getState, dispatch } as never)(next as never)

    invoke({ type: 'game/advance' })

    expect(dispatch).toHaveBeenCalledTimes(1)
    const committed = dispatch.mock.calls[0]?.[0] as ReturnType<typeof commitRealityDomainUpdate>
    expect(committed.type).toBe(commitRealityDomainUpdate.type)
    expect(committed.payload.projectAllRelationships).toBe(true)
    expect(committed.payload.domain.memoriesByOwner).toBe(memoriesByOwner)
    expect(
      committed.payload.domain.allianceManagement.processedCommands['ai-alliance:1:social_1']
    ).toBeDefined()

    invoke({ type: 'game/advance' })
    expect(dispatch).toHaveBeenCalledTimes(1)
  })
})

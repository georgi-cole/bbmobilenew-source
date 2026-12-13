import { describe, expect, it, vi } from 'vitest'
import { bindLiveConversationMove } from '../../../server/live/seasonChatMoves'
import { createRealityAlliance } from '../../social/reality/relationshipForms'
import { applyEnergyDelta, replaceRealityDomain } from '../../social/socialSlice'
import { hydrateGame } from '../../store/gameSlice'
import { getLiveConversationChoices, getLiveConversationMoves } from './commands'
import { buildLiveSeasonContext } from './context'
import { createConversationFixture } from './conversationTestFixtures'

vi.mock('./runtime', () => ({ isLiveSeasonRuntime: true }))

describe('moves available to LIVE dialogue', () => {
  it.each([
    'loh_results',
    'social_1',
    'nomination_results',
    'pos_results',
    'social_2',
    'live_vote',
    'final3_decision',
  ] as const)(
    'binds each eligible social choice in %s without importing a model-invented roster',
    (phase) => {
      const fixture = createConversationFixture({ phase })
      const { state, dispatch } = fixture
      dispatch(
        hydrateGame({
          ...state().game,
          nomineeIds: ['nico', 'blue'],
          posWinnerId: 'finn',
          players: state().game.players.map((player) => ({
            ...player,
            status:
              player.id === 'finn'
                ? 'pos'
                : ['nico', 'blue'].includes(player.id)
                  ? 'nominated'
                  : player.status,
          })),
        })
      )
      for (const actor of state().game.players.filter((player) => !player.isUser)) {
        const base = buildLiveSeasonContext(state(), actor.id)!
        const moves = getLiveConversationMoves(state(), base)
        const context = { ...base, moves }
        const options = getLiveConversationChoices(state(), actor.id).filter(
          (choice) =>
            choice.intent.kind === 'social' && choice.intent.actionId !== 'proposeAlliance'
        )
        for (const { intent, disabled, resourceShortfall } of options) {
          const draft = { ...intent, participantIds: ['human', 'finn'], name: 'Invented Group' }
          expect(
            bindLiveConversationMove(context, draft),
            `${phase}: ${actor.id} / ${intent.actionId}`
          ).toEqual(!disabled || resourceShortfall ? intent : null)
        }
        if (actor.id !== 'dex') expect(moves.social).not.toHaveProperty('ask_loh_target')
        if (actor.id !== 'finn') expect(moves.social).not.toHaveProperty('ask_use_safety')
        if (phase === 'final3_decision')
          expect(moves).toMatchObject({ pact: false, found: false, voteTargets: [] })
      }
    }
  )

  it('distinguishes a genuine resource shortfall from talking to the wrong role', () => {
    const { state, dispatch } = createConversationFixture()
    dispatch(applyEnergyDelta({ playerId: 'human', delta: -20 }))
    expect(
      getLiveConversationMoves(state(), buildLiveSeasonContext(state(), 'dex')!).social
    ).toHaveProperty('ask_loh_target', null)
    expect(
      getLiveConversationMoves(state(), buildLiveSeasonContext(state(), 'lia')!).social
    ).not.toHaveProperty('ask_loh_target')
  })

  it('projects alliance action targets only from members known to this conversation', () => {
    const { state, dispatch } = createConversationFixture()
    const reality = structuredClone(state().social.reality)
    createRealityAlliance(reality, {
      id: 'watch',
      name: 'The Watch',
      kind: 'GROUP',
      founderIds: ['human', 'dex', 'lia'],
      memberIds: ['finn'],
      purpose: 'Mutual protection',
      at: { day: 2, phase: 'social_1' },
    })
    dispatch(replaceRealityDomain(reality))
    const context = buildLiveSeasonContext(state(), 'dex')!
    const sharedAlliance = context.actor.sharedAlliances!.find((group) => group.id === 'watch')!
    expect(sharedAlliance.memberIds).toContain('finn')
    context.actor.sharedAlliances = [
      { ...sharedAlliance, memberIds: sharedAlliance.memberIds.filter((id) => id !== 'finn') },
    ]
    const moves = getLiveConversationMoves(state(), context)
    expect(moves.alliances.watch.appoint).toEqual(['dex', 'lia'])
    expect(
      bindLiveConversationMove(
        { ...context, moves },
        {
          kind: 'alliance',
          actionId: 'appoint',
          allianceId: 'watch',
          subjectId: 'finn',
        }
      )
    ).toBeNull()
  })
})

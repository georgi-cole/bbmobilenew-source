import { describe, expect, it, vi } from 'vitest'
import { hydrateGame } from '../../store/gameSlice'
import { applyLiveConversationReceipt } from './coordinator'
import { buildLiveSeasonContext, getLiveSeasonContextKey } from './context'
import { setLiveReplyLike } from './conversationState'
import { createConversationFixture } from './conversationTestFixtures'
import { conversationTimeline } from './conversationTimeline'
import type { LiveSeasonReplyReceipt } from './protocol'

vi.mock('./runtime', () => ({ isLiveSeasonRuntime: true, isLocalLiveSeasonRuntime: true }))

describe('season message likes', () => {
  it('saves player likes once per reply and keeps other seasons separate', () => {
    const { state, dispatch } = createConversationFixture()
    const { gameId: seasonId } = state().game
    const action = setLiveReplyLike({ seasonId, requestId: 'lia-message-1', liked: true })
    dispatch(action)
    dispatch(action)
    dispatch(setLiveReplyLike({ seasonId: 'some-other-season', requestId: 'other', liked: true }))
    const saved = structuredClone(state().game)
    expect(saved.liveSeason?.likedLiveReplies).toEqual(['lia-message-1'])

    dispatch(
      hydrateGame({
        ...saved,
        gameId: 'new-season',
        liveSeason: { enabled: true, version: 1, appliedReplyIds: [], weekendsEnabled: false },
      })
    )
    expect(state().game.liveSeason?.likedLiveReplies).toBeUndefined()
    dispatch(hydrateGame(saved))
    expect(state().game.liveSeason?.likedLiveReplies).toEqual(['lia-message-1'])
    dispatch(setLiveReplyLike({ seasonId, requestId: 'lia-message-1', liked: false }))
    expect(state().game.liveSeason?.likedLiveReplies).toEqual([])
  })

  it('records an occasional contextual like on the player line without leaking to another thread', () => {
    const { state, dispatch } = createConversationFixture()
    const receive = (
      requestId: string,
      userText: string,
      update: Partial<LiveSeasonReplyReceipt> = {}
    ) => {
      const context = buildLiveSeasonContext(state(), update.targetId ?? 'lia')!
      return applyLiveConversationReceipt(
        dispatch,
        state,
        {
          requestId,
          seasonId: context.seasonId,
          targetId: context.actor.id,
          day: context.day,
          phase: context.phase,
          contextKey: getLiveSeasonContextKey(context),
          kind: 'chat',
          text: 'I appreciate you saying that.',
          effect: { warmth: 2, trust: 1, respect: 0, suspicion: 0 },
          ...update,
        },
        userText
      )
    }

    expect(receive('greeting', 'Hey Lia!')?.likedByHousemate).toBeUndefined()
    expect(
      receive('hostile', 'You are making everyone uncomfortable.', {
        effect: { warmth: -1, trust: 0, respect: 0, suspicion: 1 },
      })?.likedByHousemate
    ).toBeUndefined()
    expect(receive('support', 'I have got your back today.')?.likedByHousemate).toBe(true)
    expect(receive('support-2', 'I still have your back today.')?.likedByHousemate).toBeUndefined()
    expect(
      receive('other-support', 'You handled that challenge really well.', {
        targetId: 'finn',
      })?.likedByHousemate
    ).toBe(true)

    const entries = state().game.liveSeason?.conversationEntries ?? []
    const likes = conversationTimeline([], entries, 'lia').filter((line) => line.likedByHousemate)
    expect(likes).toEqual([
      expect.objectContaining({ requestId: 'support', targetId: 'lia', role: 'user' }),
    ])
    expect(conversationTimeline([], entries, 'dex').some((line) => line.likedByHousemate)).toBe(
      false
    )
  })
})

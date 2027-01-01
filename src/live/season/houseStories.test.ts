import { describe, expect, it } from 'vitest'
import {
  createInitialRealityDomainState,
  normalizeRealityDomainState,
} from '../../social/reality/state'
import type { GameState } from '../../types'
import { conversationTestPlayer } from './conversationTestFixtures'
import { advanceLiveHouseStories } from './houseStories'
import { houseStoryThreadIds, visibleHouseStories } from './houseStoryCopy'

function fixture() {
  return {
    gameId: 'live-house-stories',
    week: 1,
    phase: 'social_1',
    seed: 33,
    players: [
      conversationTestPlayer('human', 'You'),
      conversationTestPlayer('finn', 'Finn'),
      conversationTestPlayer('mimi', 'Mimi'),
      conversationTestPlayer('rae', 'Rae'),
    ],
    liveSeason: {
      enabled: true,
      version: 1,
      weekendsEnabled: false,
      houseStoryVersion: 1,
      appliedReplyIds: [],
    },
  } satisfies Pick<GameState, 'gameId' | 'week' | 'phase' | 'seed' | 'players' | 'liveSeason'>
}

describe('LIVE house stories', () => {
  it('resumes once per window and keeps the crossed timelines after the live log rolls over', () => {
    const game = fixture()
    const ids = houseStoryThreadIds(game.gameId)
    const opening = advanceLiveHouseStories(game, createInitialRealityDomainState())!.domain
    expect(visibleHouseStories(opening, game.gameId, 'human').map(({ kind }) => kind)).toEqual([
      'cooperation',
    ])
    const social2 = { ...game, phase: 'social_2' as const }
    const leaked = advanceLiveHouseStories(social2, opening)!.domain
    const keeper = leaked.threads[ids.confidence].participantIds[0]
    const promiseId = leaked.threads[ids.confidence].relatedPromiseIds[0]
    const leak = leaked.events.find(({ type }) => type === 'LIVE_STORY_LEAK')!
    expect(leaked.promises[promiseId]).toMatchObject({
      status: 'BROKEN',
      resolutionEventId: leak.id,
    })
    expect(leaked.events.find(({ type }) => type === 'LIVE_STORY_REPORT')?.visibility).toBe(
      'PAIR_ONLY'
    )
    expect(
      visibleHouseStories(leaked, game.gameId, keeper)[0].beats.map(({ kind }) => kind)
    ).toContain('leak')

    const restored = normalizeRealityDomainState(JSON.parse(JSON.stringify(leaked)))
    expect(advanceLiveHouseStories(social2, restored)).toBeNull()
    expect(visibleHouseStories(restored, game.gameId, 'human')[0].beats).toHaveLength(1)
    const confronted = advanceLiveHouseStories({ ...game, week: 2 }, restored)!.domain
    expect(advanceLiveHouseStories({ ...social2, week: 2 }, confronted)).toBeNull()
    const finished = advanceLiveHouseStories({ ...game, week: 3 }, confronted)!
    const [partner] = finished.domain.threads[ids.cooperation].participantIds
    expect(finished.domain.relationships[partner][keeper].trust).toBeLessThan(
      confronted.relationships[partner][keeper].trust
    )
    expect(finished.changedRelationshipPairs).toContainEqual({
      sourceId: partner,
      targetId: keeper,
    })
    expect(advanceLiveHouseStories({ ...game, week: 4 }, finished.domain)).toBeNull()

    const archive = normalizeRealityDomainState({ ...finished.domain, events: [] })
    const publicStories = visibleHouseStories(archive, game.gameId, 'human')
    const scene = publicStories[0].beats.find(({ kind }) => kind === 'confrontation')
    expect(scene?.day).toBe(2)
    expect(publicStories[1].beats.some(({ eventId }) => eventId === scene?.eventId)).toBe(true)
    expect(visibleHouseStories(archive, 'another-season', 'human')).toEqual([])
  })

  it('voids an unfulfilled opportunity when someone leaves without staging dialogue for them', () => {
    const game = fixture()
    const opening = advanceLiveHouseStories(game, createInitialRealityDomainState())!.domain
    const { confidence, cooperation } = houseStoryThreadIds(game.gameId)
    const keeper = opening.threads[confidence].participantIds[0]
    const players = game.players.map((player) =>
      player.id === keeper ? { ...player, status: 'evicted' as const } : player
    )
    const ended = advanceLiveHouseStories({ ...game, players, week: 2 }, opening)!.domain
    expect(ended.threads[confidence].status).toBe('EXPIRED')
    expect(ended.threads[cooperation].status).toBe('EXPIRED')
    expect(ended.promises[opening.threads[confidence].relatedPromiseIds[0]].status).toBe('VOID')
    expect(ended.events.at(-1)).toMatchObject({ type: 'LIVE_STORY_DEPARTURE', outcome: 'SYSTEM' })
    expect(ended.events.at(-1)?.actorId).toBeUndefined()
    expect(visibleHouseStories(ended, game.gameId, 'human').map(({ kind }) => kind)).toEqual([
      'cooperation',
    ])
    expect(advanceLiveHouseStories({ ...game, liveSeason: undefined }, opening)).toBeNull()
  })
})

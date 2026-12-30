import React from 'react'
import { act, renderHook } from '@testing-library/react'
import { configureStore } from '@reduxjs/toolkit'
import { Provider } from 'react-redux'
import { describe, expect, it, vi } from 'vitest'
import { store as baseline } from '../../../store/store'
import gameReducer, { createInitialGameState, hydrateGame } from '../../../store/gameSlice'
import profilesReducer, { createProfile } from '../../../store/profilesSlice'
import challengeReducer, { setPendingChallenge } from '../../../store/challengeSlice'
import { getGame } from '../../../minigames/registry'
import type { RootState } from '../../../store/store'
import { readPublishedResults } from '../../../store/publishedResults'
import { useCompetitionFlow } from './useCompetitionFlow'

describe('competition result ceremony handoff', () => {
  it('reveals Vox immunity and the last-place nominee together before committing results', () => {
    const fixture = structuredClone(baseline.getState())
    const game = createInitialGameState({ seed: 42, seasonArchives: [] })
    const players = game.players
      .slice(0, 3)
      .map((p, i) => ({ ...p, isUser: i === 0, status: 'active' as const }))
    Object.assign(game, {
      players,
      phase: 'loh_comp',
      lohId: null,
      voxPopuli: { ...game.voxPopuli!, status: 'active' },
    })
    const pending = {
      id: 'vox-immunity-receipt',
      game: getGame('quickTap')!,
      seed: 42,
      participants: players.map((p) => p.id),
      phase: 'results' as const,
      aiScores: { [players[1].id]: 100, [players[2].id]: 50 },
      prizeType: 'LOH' as const,
    }
    const initial: RootState = { ...fixture, game, challenge: { ...fixture.challenge, pending } }
    const store = configureStore({
      reducer: (state = initial, action) => ({
        ...state,
        game: gameReducer(state.game, action),
        challenge: challengeReducer(state.challenge, action),
        profiles: profilesReducer(state.profiles, action),
      }),
      middleware: (get) => get({ serializableCheck: false, immutableCheck: false }),
    })
    const { result } = renderHook(
      () =>
        useCompetitionFlow({
          game: store.getState().game,
          humanPlayer: players[0],
          aliveIds: players.map((p) => p.id),
          hohCompParticipants: players.map((p) => p.id),
          humanIsOutgoingHoh: false,
          spectatorReactEnabled: false,
          spectatorMode: false,
          dispatch: store.dispatch,
        }),
      {
        wrapper: ({ children }: { children: React.ReactNode }) => (
          <Provider store={store}>{children}</Provider>
        ),
      }
    )

    expect(readPublishedResults(store.getState().game)).toEqual([])
    act(() => result.current.handleChallengeDone(0, false))

    expect(result.current.pendingWinnerCeremony?.winnerId).toBe(players[1].id)
    expect(result.current.pendingWinnerCeremony?.voxLastPlaceId).toBe(players[0].id)
    expect(result.current.pendingWinnerCeremony?.targetIds).toEqual([players[1].id, players[0].id])
    expect(result.current.pendingWinnerCeremony?.tiles.map((tile) => tile.badgeCode)).toEqual([
      'immune',
      'nominated',
    ])
    expect(store.getState().game.voxPopuli?.autoNomineeId).toBeNull()
    const announced = readPublishedResults(store.getState().game)
    expect(announced).toEqual([
      expect.objectContaining({
        kind: 'immunity',
        actorIds: [players[1].id],
        lastPlaceId: players[0].id,
      }),
    ])

    act(() => result.current.handleWinnerCeremonyDone())

    expect(store.getState().game.voxPopuli?.autoNomineeId).toBe(players[0].id)
    expect(readPublishedResults(store.getState().game)).toEqual(announced)
  })

  it.each([
    ...(['LOH', 'POS'] as const).flatMap((prizeType) =>
      [true, false].flatMap((partial) =>
        [true, false].map((leave) => ({ prizeType, partial, leave, invalidate: '' }))
      )
    ),
    { prizeType: 'LOH' as const, partial: true, leave: false, invalidate: 'run' },
    { prizeType: 'POS' as const, partial: false, leave: false, invalidate: 'day' },
    { prizeType: 'LOH' as const, partial: false, leave: false, invalidate: 'profile' },
    { prizeType: 'LOH' as const, partial: false, leave: false, invalidate: 'late-callback' },
  ])(
    'shows $prizeType winner after Continue (partial=$partial, leave=$leave) and commits exactly once',
    ({ prizeType, partial, leave, invalidate }) => {
      const fixture = structuredClone(baseline.getState())
      const game = createInitialGameState({ seed: 42, seasonArchives: [] })
      const players = game.players
        .slice(0, 3)
        .map((p, i) => ({ ...p, isUser: i === 0, status: 'active' as const }))
      Object.assign(game, {
        players,
        phase: prizeType === 'LOH' ? 'loh_comp' : 'pos_comp',
        lohId: null,
        posWinnerId: null,
      })
      const pending = {
        id: 'exit-regression',
        game: getGame('quickTap')!,
        seed: 42,
        participants: players.map((p) => p.id),
        phase: 'results' as const,
        aiScores: { [players[1].id]: 100, [players[2].id]: 50 },
        prizeType,
      }
      const initial: RootState = { ...fixture, game, challenge: { ...fixture.challenge, pending } }
      const store = configureStore({
        reducer: (state = initial, action) => ({
          ...state,
          game: gameReducer(state.game, action),
          challenge: challengeReducer(state.challenge, action),
          profiles: profilesReducer(state.profiles, action),
        }),
        middleware: (get) => get({ serializableCheck: false, immutableCheck: false }),
      })
      const commitSpy = vi.spyOn(store, 'dispatch')
      const { result, unmount } = renderHook(
        () =>
          useCompetitionFlow({
            game: store.getState().game,
            humanPlayer: players[0],
            aliveIds: players.map((p) => p.id),
            hohCompParticipants: players.map((p) => p.id),
            humanIsOutgoingHoh: false,
            spectatorReactEnabled: false,
            spectatorMode: false,
            dispatch: store.dispatch,
          }),
        {
          wrapper: ({ children }: { children: React.ReactNode }) => (
            <Provider store={store}>{children}</Provider>
          ),
        }
      )
      expect(readPublishedResults(store.getState().game)).toEqual([])
      act(() => result.current.handleChallengeDone(0, partial))
      expect(result.current.pendingWinnerCeremony?.winnerId).toBe(players[1].id)
      const announced = readPublishedResults(store.getState().game)
      expect(announced).toEqual([
        expect.objectContaining({
          kind: prizeType === 'LOH' ? 'loh' : 'safety',
          actorIds: [players[1].id],
        }),
      ])
      expect(announced[0]).not.toHaveProperty('lastPlaceId')
      expect(
        prizeType === 'LOH' ? store.getState().game.lohId : store.getState().game.posWinnerId
      ).toBeNull()
      if (invalidate === 'late-callback') {
        const oldDone = result.current.handleWinnerCeremonyDone
        act(() => oldDone())
        act(() => {
          store.dispatch(
            hydrateGame({ ...store.getState().game, phase: 'pos_comp', posWinnerId: null })
          )
          store.dispatch(
            setPendingChallenge({ ...pending, id: 'second-receipt', prizeType: 'POS' })
          )
        })
        act(() => result.current.handleChallengeDone(0, false))
        expect(result.current.pendingWinnerCeremony).not.toBeNull()
        act(() => oldDone())
        expect(result.current.pendingWinnerCeremony).not.toBeNull()
        expect(store.getState().game.posWinnerId).toBeNull()
        act(() => result.current.handleWinnerCeremonyDone())
        expect(store.getState().game.posWinnerId).toBe(players[1].id)
        unmount()
        return
      }
      if (invalidate) {
        const next = {
          ...game,
          gameId: invalidate === 'run' ? 'different-run' : game.gameId,
          week: invalidate === 'day' ? game.week + 1 : game.week,
          phase: 'week_start' as const,
          lohId: null,
          posWinnerId: null,
        }
        act(() => {
          if (invalidate === 'profile')
            store.dispatch(createProfile({ name: 'Other profile', avatar: 'test-avatar' }))
          else store.dispatch(hydrateGame(next))
        })
        expect(result.current.pendingWinnerCeremony).toBeNull()
        act(() => result.current.handleWinnerCeremonyDone())
        unmount()
        expect(
          prizeType === 'LOH' ? store.getState().game.lohId : store.getState().game.posWinnerId
        ).toBeNull()
        expect(
          commitSpy.mock.calls.filter(
            ([action]) => typeof action !== 'function' && action.type === 'game/applyMinigameWinner'
          )
        ).toHaveLength(0)
        return
      }
      if (leave) unmount()
      else act(() => result.current.handleWinnerCeremonyDone())
      expect(
        prizeType === 'LOH' ? store.getState().game.lohId : store.getState().game.posWinnerId
      ).toBe(players[1].id)
      expect(readPublishedResults(store.getState().game)).toEqual(announced)
      if (!leave) expect(result.current.pendingWinnerCeremony).toBeNull()
      act(() => result.current.handleWinnerCeremonyDone())
      expect(
        commitSpy.mock.calls.filter(
          ([action]) => typeof action !== 'function' && action.type === 'game/applyMinigameWinner'
        )
      ).toHaveLength(1)
    }
  )
})

it.each([1, 2, 3] as const)(
  'commits Final Three Part %s only after its ident and only once',
  (part) => {
    const fixture = structuredClone(baseline.getState())
    const game = createInitialGameState({ seed: 44391 })
    game.players = game.players
      .slice(0, 3)
      .map((player, index) => ({ ...player, isUser: index === 0, status: 'active' as const }))
    game.phase = `final3_comp${part}_minigame`
    const ids = game.players.map((player) => player.id)
    game.minigameContext = { participants: ids, seed: 44391, phaseKey: `final3_comp${part}` }
    const pending = {
      id: `finale-ident-${part}`,
      game: getGame('quickTap')!,
      seed: 44391,
      participants: ids,
      phase: 'results' as const,
      aiScores: { [ids[1]]: 100, [ids[2]]: 50 },
      prizeType: 'LOH' as const,
      origin: { gameId: game.gameId, week: game.week, phase: game.phase },
    }
    const initial: RootState = { ...fixture, game, challenge: { ...fixture.challenge, pending } }
    const store = configureStore({
      reducer: (state = initial, action) => ({
        ...state,
        game: gameReducer(state.game, action),
        challenge: challengeReducer(state.challenge, action),
      }),
      middleware: (get) => get({ serializableCheck: false, immutableCheck: false }),
    })
    const { result } = renderHook(
      () =>
        useCompetitionFlow({
          game: store.getState().game,
          humanPlayer: game.players[0],
          aliveIds: ids,
          hohCompParticipants: ids,
          humanIsOutgoingHoh: false,
          spectatorReactEnabled: false,
          spectatorMode: false,
          dispatch: store.dispatch,
        }),
      {
        wrapper: ({ children }: { children: React.ReactNode }) => (
          <Provider store={store}>{children}</Provider>
        ),
      }
    )
    act(() => result.current.handleChallengeDone(0, false))
    expect(result.current.pendingFinalThreeTransition?.runId).toBe(pending.id)
    expect(store.getState().game.phase).toBe(`final3_comp${part}_minigame`)
    const done = result.current.handleFinalThreeTransitionDone
    act(() => done())
    expect(store.getState().challenge.pending).toBeNull()
    expect(store.getState().game.phase).not.toBe(`final3_comp${part}_minigame`)
    const committedGame = store.getState().game
    expect(readPublishedResults(committedGame)).toEqual(
      expect.arrayContaining([expect.objectContaining({ contestPart: part, actorIds: [ids[1]] })])
    )
    act(() => done())
    expect(store.getState().challenge.pending).toBeNull()
    expect(store.getState().game).toBe(committedGame)
  }
)

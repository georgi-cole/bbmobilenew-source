import { describe, expect, it } from 'vitest'
import gameReducer, {
  applyMinigameWinner,
  commitPublicSave,
  createInitialGameState,
  hydrateGame,
  publishCompetitionResult,
  publishPublicSaveResult,
  submitPovSaveTarget,
} from './gameSlice'
import { readPublishedResults } from './publishedResults'

describe('published game outcomes', () => {
  it('keeps the accepted reveal through hydration and makes the power available once', () => {
    const start = createInitialGameState({ seed: 3461 })
    start.phase = 'pos_comp'
    const winner = start.players[1]
    const publish = publishCompetitionResult({
      gameId: start.gameId,
      day: start.week,
      phase: 'pos_comp',
      winnerIds: [winner.id],
    })

    expect(readPublishedResults(start)).toEqual([])
    const early = gameReducer(start, publish)
    expect(early.phase).toBe('pos_comp')
    expect(early.posWinnerId).toBeNull()
    expect(readPublishedResults(early)).toEqual([
      expect.objectContaining({ kind: 'safety', actorIds: [winner.id] }),
    ])
    const restored = gameReducer(start, hydrateGame(JSON.parse(JSON.stringify(early))))
    const awarded = gameReducer(restored, applyMinigameWinner({ winnerId: winner.id }))
    const duplicate = gameReducer(awarded, publish)
    expect(awarded.posWinnerId).toBe(winner.id)
    expect(duplicate).toBe(awarded)
    expect(readPublishedResults(awarded)).toEqual(readPublishedResults(early))
    expect(awarded.players.find(({ id }) => id === winner.id)?.stats?.posWins).toBe(1)
  })

  it('keeps the announced Public Save and the subsequent Safety use separate', () => {
    const start = createInitialGameState({ seed: 59862 })
    const [lohId, audienceSaved, safetyWinner, other] = start.players.map(({ id }) => id)
    start.phase = 'pre_veto_public_save'
    start.week = 7
    start.publicModeEnabled = true
    start.awaitingPublicSave = true
    start.lohId = lohId
    start.nomineeIds = [audienceSaved, safetyWinner, other]
    const announced = gameReducer(
      start,
      publishPublicSaveResult({ gameId: start.gameId, day: 7, savedId: audienceSaved })
    )
    expect(announced.nomineeIds).toEqual(start.nomineeIds)
    expect(readPublishedResults(announced)).toEqual([
      expect.objectContaining({ kind: 'loh' }),
      expect.objectContaining({ kind: 'public_save', targetIds: [audienceSaved] }),
    ])

    const invalidCommit = gameReducer(announced, commitPublicSave(other))
    expect(invalidCommit).toBe(announced)
    const committed = gameReducer(announced, commitPublicSave(audienceSaved))
    expect(committed.nomineeIds).toEqual([safetyWinner, other])
    const competition = { ...committed, phase: 'pos_comp' as const }
    const awarded = gameReducer(competition, applyMinigameWinner({ winnerId: safetyWinner }))
    const ceremony = gameReducer(
      awarded,
      hydrateGame({
        ...awarded,
        phase: 'pos_ceremony_results',
        awaitingPovSaveTarget: true,
      })
    )
    const used = gameReducer(ceremony, submitPovSaveTarget(safetyWinner))
    expect(readPublishedResults(used)).toEqual([
      expect.objectContaining({ kind: 'loh' }),
      expect.objectContaining({ kind: 'public_save', targetIds: [audienceSaved] }),
      expect.objectContaining({ kind: 'safety', actorIds: [safetyWinner] }),
      expect.objectContaining({
        kind: 'safety_used',
        actorIds: [safetyWinner],
        targetIds: [safetyWinner],
      }),
    ])
    const rolledOver = {
      ...used,
      phase: 'week_start' as const,
      week: 8,
      lohId: null,
      posWinnerId: null,
      povSavedId: null,
      publicSavedNomineeId: null,
    }
    expect(readPublishedResults(rolledOver).map(({ kind, day }) => [kind, day])).toEqual([
      ['public_save', 7],
      ['safety', 7],
      ['safety_used', 7],
    ])
  })

  it('does not make pending results or public standings observable in an older save', () => {
    const start = createInitialGameState({ seed: 32099 })
    start.phase = 'loh_comp'
    start.lohId = start.players[3].id
    start.posWinnerId = start.players[2].id
    start.lastHohCompFinisherId = start.players[1].id
    start.publicModeEnabled = true
    expect(readPublishedResults(start)).toEqual([])

    const result = readPublishedResults({ ...start, phase: 'loh_results' })
    expect(result).toEqual([expect.objectContaining({ kind: 'loh', actorIds: [start.lohId] })])
    expect(result[0]).not.toHaveProperty('lastPlaceId')
  })
})

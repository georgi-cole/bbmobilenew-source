import {
  getMinigameTargetPriority,
  type MinigameStrategicContext,
} from '../ai/competition/allianceMinigameStrategy'
import { mulberry32 } from '../store/rng'
import type { ReactMinigameCompletion } from './competitionResult'
import type { OnlineMinigameLaunch } from './onlineRotation'

export interface OnlineParticipant {
  id: string
  name: string
  isHuman: boolean
}

export interface OnlineStandingsContext {
  participants: OnlineParticipant[]
  humanId: string
  targetPriorities: Record<string, Record<string, number>>
  tieOrder: string[]
}

/** Freeze a minimal competition snapshot at handshake. Never send profiles, account,
 * raw relationship records, avatars, season state or native capabilities to the frame. */
export function createOnlineStandingsContext(
  game: OnlineMinigameLaunch,
  players: readonly OnlineParticipant[],
  seed: number,
  strategy: MinigameStrategicContext
): OnlineStandingsContext | null {
  const participants = players.map(({ id, name, isHuman }) => ({ id, name, isHuman }))
  const humans = participants.filter((p) => p.isHuman)
  if (
    game.mode !== 'standings' ||
    participants.length < (game.minPlayers ?? 4) ||
    participants.length > (game.maxPlayers ?? 16) ||
    participants.length < 4 ||
    participants.length > 16 ||
    humans.length !== 1 ||
    participants.some((p) => typeof p.id !== 'string' || !p.id || typeof p.name !== 'string') ||
    new Set(participants.map((p) => p.id)).size !== participants.length
  )
    return null

  // Independent, precommitted tie draw; no participant-order or human preference.
  const tieOrder = participants.map((p) => p.id).sort()
  const random = mulberry32(seed ^ 0x7d4a9fe1)
  for (let i = tieOrder.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    const previous = tieOrder[i]
    tieOrder[i] = tieOrder[j]
    tieOrder[j] = previous
  }
  const targetPriorities = Object.fromEntries(
    participants.map((actor) => [
      actor.id,
      Object.fromEntries(
        participants
          .filter((target) => target.id !== actor.id)
          .map((target) => [target.id, getMinigameTargetPriority(strategy, actor.id, target.id)])
      ),
    ])
  )
  return { participants, humanId: humans[0].id, tieOrder, targetPriorities }
}

interface RoundResult {
  id: string
  score: number
  tiebreaker: number
  roundScores: number[]
}

function validPoints(value: unknown): value is number {
  return (
    typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= 1_000_000
  )
}

/** The host, not the remote document, determines every placement and validates the
 * complete receipt against the exact roster and configured number of rounds. */
export function parseOnlineStandings(
  value: unknown,
  game: OnlineMinigameLaunch,
  context: OnlineStandingsContext
): ReactMinigameCompletion | null {
  const count = context.participants.length
  const rounds = game.roundCount === 'opponents' ? count - 1 : game.roundCount
  if (
    game.mode !== 'standings' ||
    typeof rounds !== 'number' ||
    !Number.isSafeInteger(rounds) ||
    rounds < 1 ||
    rounds > 32 ||
    !Array.isArray(value) ||
    value.length !== count
  )
    return null
  const ids = new Set(context.participants.map((p) => p.id))
  const results: RoundResult[] = []
  for (const input of value) {
    if (!input || typeof input !== 'object') return null
    const row = input as Partial<RoundResult>
    if (
      typeof row.id !== 'string' ||
      !ids.delete(row.id) ||
      !validPoints(row.score) ||
      !validPoints(row.tiebreaker) ||
      !Array.isArray(row.roundScores) ||
      row.roundScores.length !== rounds ||
      !Array.from(row.roundScores).every(validPoints) ||
      row.roundScores.reduce((a, b) => a + b, 0) !== row.score
    )
      return null
    results.push({
      id: row.id,
      score: row.score,
      tiebreaker: row.tiebreaker,
      roundScores: [...row.roundScores],
    })
  }
  if (ids.size) return null
  results.sort((a, b) => {
    const scoreDifference = b.score - a.score || b.tiebreaker - a.tiebreaker
    if (scoreDifference) return scoreDifference
    for (let i = rounds - 1; i >= 0; i--) {
      if (a.roundScores[i] !== b.roundScores[i]) return b.roundScores[i] - a.roundScores[i]
    }
    return context.tieOrder.indexOf(a.id) - context.tieOrder.indexOf(b.id)
  })
  const rawResults = Object.fromEntries(results.map(({ id, score }) => [id, score]))
  return {
    rawValue: rawResults[context.humanId],
    rawResults,
    authoritativeWinnerId: results[0].id,
    authoritativeLastPlaceId: results[results.length - 1].id,
    authoritativeRankedIds: results.map(({ id }) => id),
    authoritativeTiedGroups: [],
  }
}

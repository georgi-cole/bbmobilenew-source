import {
  getTribunalMembers,
  preTribunalExitCount,
  resolveTribunalSize,
  type TribunalConfigLike,
} from '../rules/tribunalPolicy'
import type { PlayerStatus } from '../types/playerStatus'

export interface ClassicExitPlayerRead {
  id: string
  status: PlayerStatus
  tribunalEligible?: boolean
  seasonPlacement?: number
}

export interface ClassicExitStatusRead {
  players: readonly ClassicExitPlayerRead[]
  startingCastSize: number
  tribunalConfig?: TribunalConfigLike | null
  admittedContestantCount?: number
  voxPopuliActive?: boolean
}

/** Same locked Tribunal boundary used when Classic commits a real exit. */
export function getClassicEvictedStatus(
  input: ClassicExitStatusRead,
  evictee: { tribunalEligible?: boolean }
): 'evicted' | 'jury' {
  if (input.voxPopuliActive || evictee.tribunalEligible === false) return 'evicted'
  const tribunalSize = resolveTribunalSize(input.startingCastSize, input.tribunalConfig)
  if (tribunalSize <= 0 || getTribunalMembers(input.players).length >= tribunalSize)
    return 'evicted'
  const committedExits = input.players.filter(
    (player) => player.status === 'evicted' || player.status === 'jury'
  ).length
  const preTribunalExits = preTribunalExitCount(
    input.startingCastSize + (input.admittedContestantCount ?? 0),
    tribunalSize
  )
  return committedExits < preTribunalExits ? 'evicted' : 'jury'
}

/** Read before changing status; a returning contestant keeps the original placement. */
export function getSeasonExitPlacement(input: {
  players: readonly ClassicExitPlayerRead[]
  playerId: string
  week: number
}): { evictedAtWeek: number; seasonPlacement: number } | null {
  const player = input.players.find((candidate) => candidate.id === input.playerId)
  if (!player) return null
  return {
    evictedAtWeek: input.week,
    seasonPlacement:
      typeof player.seasonPlacement === 'number'
        ? player.seasonPlacement
        : input.players.filter(
            (candidate) => candidate.status !== 'evicted' && candidate.status !== 'jury'
          ).length,
  }
}

export interface ClassicExitRoundRead {
  week: number
  leaderIds: readonly string[]
  nomineeIds: readonly string[]
  votesByVoterId: Readonly<Record<string, string>>
  voteCounts: Readonly<Record<string, number>>
}

export interface OrdinaryClassicSeasonExitRead {
  playerId: string
  week: number
  players: readonly { id: string; name: string }[]
  lohId: string | null
  nomineeIds: readonly string[]
  votes?: Readonly<Record<string, string>> | null
  voteResults?: Readonly<Record<string, number>> | null
  pendingExitContext?: ClassicExitRoundRead | null
}

/**
 * Immutable data for the ordinary house-vote receipt. The caller owns its
 * timestamp and append-once history semantics. Individual ballots stay private.
 * Twists, linked exits, administrative removals and final decisions use their
 * existing specialized browser archive paths.
 */
export function buildOrdinaryClassicSeasonExitData(input: OrdinaryClassicSeasonExitRead) {
  const round = input.pendingExitContext?.week === input.week ? input.pendingExitContext : null
  return {
    playerId: input.playerId,
    mode: 'classic' as const,
    playerNamesById: Object.fromEntries(input.players.map((player) => [player.id, player.name])),
    leaderIds: round ? [...round.leaderIds] : input.lohId ? [input.lohId] : [],
    nomineeIds: round ? [...round.nomineeIds] : [...input.nomineeIds],
    votesByVoterId: { ...(round?.votesByVoterId ?? input.votes ?? {}) },
    voteCounts: { ...(round?.voteCounts ?? input.voteResults ?? {}) },
    decisionMakerId: null,
    exitMethod: 'vote' as const,
    doubleElimination: false,
    voxPopuli: false,
    nominationVoteCounts: undefined,
    publicVotePercentages: undefined,
    automaticNomineeId: undefined,
  }
}

export type OrdinaryClassicSeasonExitData = ReturnType<typeof buildOrdinaryClassicSeasonExitData>

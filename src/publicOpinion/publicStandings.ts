import { getEffectivePublicApproval } from './publicApproval'
import type { PlayerPublicProfile, PublishedAudienceStandings, PublicStanding } from './types'

interface StandingsGame {
  gameId: string
  week: number
  publicModeEnabled?: boolean
  history?: readonly { type: string; week: number }[]
}

export function rankAudienceStandings(
  profiles: Readonly<Record<string, PlayerPublicProfile>>,
  day: number
): PublicStanding[] {
  return Object.values(profiles)
    .map((profile) => ({
      playerId: profile.playerId,
      approval: getEffectivePublicApproval(profile, day),
      previousApproval: profile.approvalAtDayStart ?? profile.previousApproval,
    }))
    .sort((left, right) => right.approval - left.approval)
}

export function hasPublicStandingsReveal(
  game: StandingsGame,
  publication?: PublishedAudienceStandings
): boolean {
  return (
    !game.publicModeEnabled ||
    (publication?.gameId === game.gameId && publication.day === game.week) ||
    Boolean(
      game.history?.some(
        (event) => event.type === 'seasonReceipt:publicSave' && event.week === game.week
      )
    )
  )
}

export function readPublicStandings(
  game: StandingsGame,
  profiles: Readonly<Record<string, PlayerPublicProfile>>,
  ownId: string | undefined,
  publication?: PublishedAudienceStandings
) {
  const revealed = hasPublicStandingsReveal(game, publication)
  const ranked =
    game.publicModeEnabled && publication?.gameId === game.gameId && publication.day === game.week
      ? publication.standings
      : rankAudienceStandings(profiles, game.week)
  return {
    revealed,
    rows: ranked.map((standing, index) => ({
      rank: index + 1,
      standing: revealed || standing.playerId === ownId ? standing : null,
    })),
  }
}

import { buildChallengeCompletion, type SocialChallengeCompletion } from '../sharedCore'
import { finalStandings, type Tournament } from './rules'

export interface RpsCompetitionResult {
  rawValue: number
  partial: false
  completion: SocialChallengeCompletion
}

/** The same terminal standings and rank scores consumed by the campaign UI. */
export function buildRpsCompetitionResult(
  game: Tournament,
  humanId?: string
): RpsCompetitionResult | null {
  const groups = finalStandings(game)
  if (groups.length === 0) return null
  let ahead = 0
  const scores: Record<string, number> = {}
  for (const group of groups) {
    for (const id of group) scores[id] = game.ids.length - ahead
    ahead += group.length
  }
  const completion = buildChallengeCompletion(groups, scores, humanId)
  return { rawValue: completion.rawValue, partial: false, completion }
}

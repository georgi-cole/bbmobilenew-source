import { resolveStrategicModeContext } from '../../social/strategicModeContext'
import type { GameState } from '../../types'
import type { PublishedResult } from '../../types/publishedResult'
import type { LiveExpansionRules } from './protocol'

/** Project only announced roles and public relationships. Ballots and audience standings stay in the engine. */
export function projectLiveExpansionRules(
  game: GameState,
  results: readonly PublishedResult[],
  activeIds: readonly string[]
): LiveExpansionRules | undefined {
  const strategic = resolveStrategicModeContext(game)
  if (strategic.format === 'vox') {
    const todayCompetition = results.find(
      (result) =>
        result.day === game.week &&
        (result.kind === 'competition' || result.kind === 'immunity') &&
        result.contestPart === undefined
    )
    const finalImmunity = results.find(
      (result) => result.day === game.week && result.kind === 'immunity' && result.contestPart === 3
    )
    const finaleStage = game.voxPopuli?.finaleStage
    const endgame = Boolean(
      finaleStage || strategic.stage === 'final_three' || strategic.stage === 'finale'
    )
    // Eliminations can change the roster before the day rolls over. The
    // published opening result still describes the competition they played.
    const finalFour =
      !endgame &&
      (todayCompetition
        ? todayCompetition.kind === 'competition'
        : strategic.stage === 'final_four')
    const immunityId = finalFour
      ? undefined
      : (endgame ? finalImmunity : todayCompetition)?.actorIds[0]
    const automaticNomineeId = todayCompetition?.lastPlaceId ?? strategic.automaticNomineeId
    return {
      format: 'vox',
      finalFour,
      ...(immunityId && activeIds.includes(immunityId) ? { immunityId } : {}),
      ...(automaticNomineeId && activeIds.includes(automaticNomineeId) && !endgame
        ? { automaticNomineeId }
        : {}),
      ...(finaleStage ? { finaleStage } : {}),
    }
  }
  if (strategic.format === 'cupid') {
    const pairs = game.cupidArrow?.visualsRevealed
      ? (game.cupidArrow.pairs ?? []).flatMap(({ memberIds }): [string, string][] => {
          const [a, b] = memberIds
          return activeIds.includes(a) && activeIds.includes(b) ? [[a, b]] : []
        })
      : []
    return { format: 'cupid', pairs }
  }
  if (game.cupidArrow?.status === 'broken') return { format: 'cupid_broken' }
}

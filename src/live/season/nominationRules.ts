import { getEligibleNominationTargets } from '../../store/gameSlice'
import { isBeforeInitialNominations } from '../../social/lohConsultationCopy'
import { resolveStrategicModeContext } from '../../social/strategicModeContext'
import type { RealitySocialEvent } from '../../social/reality/types'
import type { GameState } from '../../types'
import { hasLivePublicNominationResult, type LiveNominationRules } from './protocol'

export function projectLiveNominationRules(
  game: GameState,
  speakerId: string,
  publicResults: readonly RealitySocialEvent[],
  activeIds: readonly string[]
): LiveNominationRules | undefined {
  const format = resolveStrategicModeContext(game).format
  if (format === 'vox') return undefined
  const classic = format === 'classic'
  const lohId = game.lohId
  const ordinaryOpening =
    classic &&
    lohId &&
    !game.coLohIds?.length &&
    (isBeforeInitialNominations(game.phase) || game.awaitingNominations) &&
    game.currentWeekNominationRecord?.week !== game.week
  const rules: LiveNominationRules = {}
  if (ordinaryOpening && lohId) {
    const slots = game.doubleEviction?.weekActive ? 3 : 2
    const legal = getEligibleNominationTargets(game, lohId)
    rules.opening = { slots, allChoicesRequired: legal.length === slots }
    const automatic = game.lastHohCompFinisherId
    if (
      game.publicModeEnabled &&
      !game.doubleEviction?.weekActive &&
      automatic &&
      getEligibleNominationTargets(game, lohId, { includeAutomatic: true }).some(
        ({ id }) => id === automatic
      )
    ) {
      rules.automaticNomineeId = automatic
    }
  } else if (hasLivePublicNominationResult(game.phase)) {
    const automatic = game.nominationContext?.autoNomineeId
    if (automatic && activeIds.includes(automatic)) rules.automaticNomineeId = automatic
    const forcedIds = new Set<string>()
    for (const event of publicResults) {
      if (
        event.type !== 'CEREMONY_NOMINATIONS_LOCKED' ||
        event.actorId !== speakerId ||
        event.day !== game.week
      )
        continue
      const stage =
        event.tags.includes('replacement_nominee') ||
        event.tags.includes('nomination_stage:REPLACEMENT')
          ? 'REPLACEMENT'
          : 'INITIAL'
      for (const id of event.targetIds) {
        if (
          event.tags.includes(`forced_nominee:${id}`) ||
          game.nominationDecisionReasons?.[`${game.week}:${speakerId}:${stage}:${id}`]
            ?.primaryReason === 'FORCED_BY_RULES'
        )
          forcedIds.add(id)
      }
    }
    const recorded = game.currentWeekNominationRecord
    if (recorded?.week === game.week && recorded.lohId === speakerId) {
      for (const id of recorded.nomineeIds) {
        if (
          game.nominationDecisionReasons?.[`${game.week}:${speakerId}:INITIAL:${id}`]
            ?.primaryReason === 'FORCED_BY_RULES'
        )
          forcedIds.add(id)
      }
    }
    if (forcedIds.size) rules.forcedOwnNomineeIds = [...forcedIds]
  }
  if (game.publicModeEnabled && game.publicSavedNomineeId)
    rules.publicSavedId = game.publicSavedNomineeId
  if (classic && activeIds.length === 4) rules.finalFourSafetyDecides = true
  return Object.keys(rules).length ? rules : undefined
}

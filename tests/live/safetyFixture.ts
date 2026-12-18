import {
  advanceLiveNominations,
  commitLiveNominees,
  createLiveNominationFixture,
  type LiveNominationResult,
} from '../../server/live/nominationAuthority'
import {
  advanceLiveSafety,
  applyLiveSafetyCompetition,
  applyLiveSafetyDecision,
  beginLiveSafety,
  getLiveSafetyView,
  type LiveSafetyResult,
} from '../../server/live/safetyAuthority'
import type { Hand } from '../../src/minigames/socialChallenges/rps/rules'

export function appliedSafety(result: LiveSafetyResult) {
  if (result.status !== 'applied') throw new Error(result.reason)
  return result
}

function appliedNomination(result: LiveNominationResult) {
  if (result.status !== 'applied') throw new Error(result.reason)
  return result
}

export function createSafetyFixture(
  options: Parameters<typeof createLiveNominationFixture>[0] = {}
) {
  const initial = createLiveNominationFixture(options)
  let nomination = appliedNomination(advanceLiveNominations(initial.gameplay, initial.authority))
  nomination = appliedNomination(advanceLiveNominations(nomination.gameplay, nomination.authority))
  if (nomination.gameplay.awaitingNominations)
    nomination = appliedNomination(
      commitLiveNominees(nomination.gameplay, nomination.authority, ['rae', 'finn'])
    )
  return appliedSafety(beginLiveSafety(nomination.gameplay, nomination.authority))
}

/** Real competition commands selected exclusively from the public projection. */
export function playSafetyCompetition(
  start: ReturnType<typeof createSafetyFixture>,
  hand: Hand = 'rock'
) {
  let current = start
  while (
    current.gameplay.phase === 'nomination_results' ||
    current.gameplay.phase === 'pos_comp_announcement'
  )
    current = appliedSafety(advanceLiveSafety(current.gameplay, current.authority))
  let commands = 0
  while (current.gameplay.phase === 'pos_comp') {
    if (++commands > 500)
      throw new Error('Test fixture did not finish its finite scripted tournament')
    const view = getLiveSafetyView(current.gameplay, current.authority).competition!
    current = appliedSafety(
      applyLiveSafetyCompetition(
        current.gameplay,
        current.authority,
        view.awaitingYourChoice
          ? { challengeId: view.id, kind: 'choose', hand }
          : { challengeId: view.id, kind: 'advance' }
      )
    )
    current = JSON.parse(JSON.stringify(current)) as typeof current
  }
  return current
}

export function finishSafetyCeremony(start: ReturnType<typeof createSafetyFixture>, use = true) {
  let current = start
  for (let step = 0; step < 12 && current.gameplay.phase !== 'social_2'; step += 1) {
    const view = getLiveSafetyView(current.gameplay, current.authority)
    if (view.awaitingYourSafetyDecision)
      current = appliedSafety(
        applyLiveSafetyDecision(current.gameplay, current.authority, { kind: 'use', use })
      )
    else if (view.awaitingYourSafetySave)
      current = appliedSafety(
        applyLiveSafetyDecision(current.gameplay, current.authority, {
          kind: 'save',
          targetId: view.eligibleSaveTargetIds[0],
        })
      )
    else if (view.awaitingYourReplacement)
      current = appliedSafety(
        applyLiveSafetyDecision(current.gameplay, current.authority, {
          kind: 'replace',
          targetId: view.eligibleReplacementIds[0],
        })
      )
    else current = appliedSafety(advanceLiveSafety(current.gameplay, current.authority))
  }
  if (current.gameplay.phase !== 'social_2') throw new Error('Safety ceremony did not finish')
  return current
}

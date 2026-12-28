import { createDraft, finishDraft } from 'immer'
import type { AppDispatch, RootState } from '../../store/store'
import { getEligibleReplacementNominees } from '../../store/gameSlice'
import { commitRealityDomainUpdate } from '../../social/socialSlice'
import { appendRealityEvent } from '../../social/reality/events'
import type { RealitySafetyPosition } from '../../social/reality/types'
import { isSafetyDecisionOpen } from './powerDecision'
import { getLiveAllianceScope } from './groupScope'

export function getLiveSafetyHuddle(state: RootState, allianceId: string, speakerId: string) {
  const { game } = state
  if (!isSafetyDecisionOpen(game.phase) || game.povSavedId || game.replacementNeeded) return
  const audience = getLiveAllianceScope(state, allianceId, speakerId)
  const human = game.players.find(({ isUser }) => isUser)
  if (!audience || !human) return
  const event = [...state.social.reality.events]
    .reverse()
    .find(
      (event) =>
        event.allianceId === allianceId &&
        event.day === game.week &&
        event.allianceStrategy?.safety?.holderId === game.posWinnerId &&
        audience.memberIds.every((id) => event.participantIds.includes(id))
    )
  const advice = event?.allianceStrategy?.safety
  if (!event || !advice) return

  const vox = game.voxPopuli?.status === 'active'
  const nominatedHolder = vox && game.nomineeIds.includes(advice.holderId)
  const save = game.players.filter(
    ({ id }) => game.nomineeIds.includes(id) && (!nominatedHolder || id === advice.holderId)
  )
  const currentReplacementOwner = ['diamond', 'coup'].includes(game.specialVeto?.activeType ?? '')
    ? game.posWinnerId
    : (game.coLohReplacementOwnerId ?? game.lohId)
  const replacement =
    !vox && advice.replacementOwnerId && advice.replacementOwnerId === currentReplacementOwner
      ? getEligibleReplacementNominees(game, advice.replacementOwnerId).filter(
          ({ id }) => !audience.memberIds.includes(id)
        )
      : []
  return { event, advice, human, audience, save, replacement }
}

export function recordLiveSafetyPosition(
  allianceId: string,
  speakerId: string,
  meetingId: string,
  change: RealitySafetyPosition
) {
  return (dispatch: AppDispatch, getState: () => RootState): void => {
    const state = getState()
    const meeting = getLiveSafetyHuddle(state, allianceId, speakerId)
    if (!meeting || meeting.event.id !== meetingId) return
    const { human, advice, audience, save, replacement } = meeting
    const { saveTargetId, replacementTargetId } = change
    if (
      (saveTargetId === undefined && replacementTargetId === undefined) ||
      (saveTargetId != null && !save.some(({ id }) => id === saveTargetId)) ||
      (replacementTargetId !== undefined &&
        !replacement.some(({ id }) => id === replacementTargetId))
    )
      return
    const prior = advice.positions?.[human.id]
    const position = { ...prior, ...change }
    if (
      prior?.saveTargetId === position.saveTargetId &&
      prior?.replacementTargetId === position.replacementTargetId
    )
      return
    const domain = createDraft(state.social.reality)
    const event = domain.events.find(({ id }) => id === meetingId)
    if (!event?.allianceStrategy?.safety) return
    const positions = (event.allianceStrategy.safety.positions ??= {})
    positions[human.id] = position
    const saved = save.find(({ id }) => id === position.saveTargetId)?.name
    const backup = replacement.find(({ id }) => id === position.replacementTargetId)?.name
    const summary = [
      position.saveTargetId === null
        ? human.name + ' favors holding Safety.'
        : saved
          ? human.name + ' would use Safety on ' + saved + '.'
          : '',
      backup ? human.name + ' suggests ' + backup + ' if a replacement seat opens.' : '',
    ]
      .filter(Boolean)
      .join(' ')
    appendRealityEvent(domain, {
      day: state.game.week,
      phase: state.game.phase,
      type: 'LIVE_ALLIANCE_SAFETY_POSITION',
      actorId: human.id,
      allianceId,
      targetIds: [],
      participantIds: audience.memberIds,
      witnessIds: [],
      visibility: 'GROUP_VISIBLE',
      outcome: 'SUCCESS',
      reason: meetingId,
      allianceConsultationSummary: summary,
      tags: ['ALLIANCE', 'STRATEGY', 'ADVICE'],
      relatedFactIds: [],
      relatedPromiseIds: [],
      relatedThreadIds: [],
      publicEligible: false,
      juryEligible: false,
    })
    dispatch(commitRealityDomainUpdate({ domain: finishDraft(domain) }))
  }
}

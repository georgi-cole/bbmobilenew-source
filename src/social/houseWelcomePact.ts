import { advanceHouseWelcome } from '../store/gameSlice'
import { withRunAutosaveSuspended } from '../store/runAutosaveGate'
import { persistCurrentRunSnapshot, type AppDispatch, type RootState } from '../store/store'
import { allianceManagementContext } from './allianceManagementActions'
import { replaceRealityDomain } from './socialSlice'
import { manageAlliance } from './reality/allianceManagement'
import { normalizeRealityDomainState } from './reality/state'

/** Resolve the scripted private offer with the same consent and pact state as Incoming. */
export function answerHouseWelcomePact(gameId: string, accept: boolean) {
  return (dispatch: AppDispatch, getState: () => RootState) => {
    const state = getState()
    const { game } = state
    if (game.gameId !== gameId || game.houseWelcome?.beat !== 'pact') return
    const human = game.players.find(({ isUser }) => isUser)
    if (!human) return

    const domain = normalizeRealityDomainState(state.social.reality)
    const context = allianceManagementContext(state)
    const offer = manageAlliance(
      domain,
      {
        type: 'PROPOSE',
        kind: 'PACT',
        actorId: game.houseWelcome.guestIds[0],
        candidateId: human.id,
        commandId: `${gameId}:house-welcome:offer`,
      },
      context
    )
    if (!offer.requestId) return false
    const answer = manageAlliance(
      domain,
      {
        type: 'RESPOND',
        requestId: offer.requestId,
        actorId: human.id,
        accept,
        commandId: `${gameId}:house-welcome:answer`,
      },
      context
    )
    if (answer.status !== 'APPLIED') return false

    withRunAutosaveSuspended(() => {
      dispatch(replaceRealityDomain(domain))
      dispatch(advanceHouseWelcome({ gameId, expected: 'pact' }))
    })
    persistCurrentRunSnapshot()
    return true
  }
}

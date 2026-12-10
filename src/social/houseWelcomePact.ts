import { recordHouseWelcomePact } from '../store/gameSlice'
import { withRunAutosaveSuspended } from '../store/runAutosaveGate'
import { persistCurrentRunSnapshot, type AppDispatch, type RootState } from '../store/store'
import { allianceManagementContext } from './allianceManagementActions'
import { closeIncomingInbox, replaceRealityDomain } from './socialSlice'
import { manageAlliance } from './reality/allianceManagement'
import { normalizeRealityDomainState } from './reality/state'

/** Put the real, durable offer in Incoming only after the cinematic and Day 1 start. */
export function queueHouseWelcomePact(gameId: string) {
  return (dispatch: AppDispatch, getState: () => RootState) => {
    const state = getState()
    const { game } = state
    const welcome = game.houseWelcome
    if (
      game.gameId !== gameId ||
      game.week !== 1 ||
      game.phase === 'season_start' ||
      welcome?.beat !== 'done' ||
      !welcome.guideStep ||
      welcome.pactAnswer
    )
      return
    const human = game.players.find(({ isUser }) => isUser)
    const partner = game.players.find(
      ({ id, status }) => id === welcome.guestIds[0] && status !== 'evicted' && status !== 'jury'
    )
    if (!human || !partner) return false
    const domain = normalizeRealityDomainState(state.social.reality)
    if (welcome.pactRequestId && domain.allianceManagement.requests[welcome.pactRequestId]) return
    const commandId = `${gameId}:house-welcome:offer`
    const receipt = domain.allianceManagement.processedCommands[commandId]
    if (receipt?.requestId && !domain.allianceManagement.requests[receipt.requestId]) {
      // A partial legacy save may retain the receipt without its request. Recreate
      // the missing offer through the same command; propose deduplicates live offers.
      delete domain.allianceManagement.processedCommands[commandId]
    }
    const offer = manageAlliance(
      domain,
      {
        type: 'PROPOSE',
        kind: 'PACT',
        actorId: partner.id,
        candidateId: human.id,
        commandId,
      },
      allianceManagementContext(state)
    )
    if (!offer.requestId) return false
    withRunAutosaveSuspended(() => {
      dispatch(replaceRealityDomain(domain))
      dispatch(recordHouseWelcomePact({ gameId, requestId: offer.requestId! }))
    })
    persistCurrentRunSnapshot()
    return true
  }
}

/** Resolve the actual Incoming request once; both choices lead to the Social explanation. */
export function answerHouseWelcomePact(gameId: string, accept: boolean) {
  return (dispatch: AppDispatch, getState: () => RootState) => {
    const state = getState()
    const { game } = state
    const welcome = game.houseWelcome
    if (game.gameId !== gameId || !welcome?.pactRequestId || welcome.pactAnswer) return
    const human = game.players.find(({ isUser }) => isUser)
    if (!human) return
    const domain = normalizeRealityDomainState(state.social.reality)
    const answer = manageAlliance(
      domain,
      {
        type: 'RESPOND',
        requestId: welcome.pactRequestId,
        actorId: human.id,
        accept,
        commandId: `${gameId}:house-welcome:answer`,
      },
      allianceManagementContext(state)
    )
    if (answer.status !== 'APPLIED') return false
    withRunAutosaveSuspended(() => {
      dispatch(replaceRealityDomain(domain))
      dispatch(
        recordHouseWelcomePact({
          gameId,
          requestId: welcome.pactRequestId!,
          answer: accept ? 'accepted' : 'declined',
        })
      )
      dispatch(closeIncomingInbox())
    })
    persistCurrentRunSnapshot()
    return true
  }
}

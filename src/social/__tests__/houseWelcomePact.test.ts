import { expect, it } from 'vitest'
import { withSeasonLaunchIntent } from '../../modes/seasonLaunchIntent'
import {
  getHouseWheelRotation,
  hasHouseWelcomeSafety,
  HOUSE_WELCOME_SEQUENCE,
  HOUSE_WHEEL_SECTORS,
} from '../../features/houseWelcome'
import {
  advance,
  advanceHouseWelcome,
  getEligibleNominationTargets,
  getEligibleReplacementNominees,
  hydrateGame,
  resetGame,
  setOpeningGuideStep,
} from '../../store/gameSlice'
import { store } from '../../store/store'
import { answerHouseWelcomePact, queueHouseWelcomePact } from '../houseWelcomePact'
import { hydrateSocial, openIncomingInbox } from '../socialSlice'
import { getCurrentPact } from '../reality/allianceIdentity'
import { getEffectiveSocialMode } from '../socialMode'
import { selectHasDramaModeAccess } from '../../store/vipSlice'

function startClassic() {
  withSeasonLaunchIntent('classic', () => store.dispatch(resetGame([])))
  return store.getState().game
}

it('gives a fresh Classic roster a welcome and holds the first competition until it finishes', () => {
  const game = startClassic()
  expect(game.houseWelcome?.beat).toBe('arrival')
  expect(game.houseWelcome?.guestIds).toEqual(['lia', 'finn', 'rae'])
  expect(new Set(game.houseWelcome?.guestIds).size).toBe(3)
  expect(game.houseWelcome?.guestIds.every((id) => game.players.some((p) => p.id === id))).toBe(
    true
  )
  store.dispatch(advance())
  expect(store.getState().game.phase).toBe('season_start')
  store.dispatch(advanceHouseWelcome({ gameId: game.gameId, expected: 'arrival' }))
  expect(store.getState().game.houseWelcome?.beat).toBe('done')
  expect(store.getState().game.houseWelcome?.wheelSafeIds).toEqual([
    'rae',
    game.players.find((player) => player.isUser)!.id,
  ])
  withSeasonLaunchIntent('voxPopuli', () => store.dispatch(resetGame([])))
  expect(store.getState().game.houseWelcome).toBeUndefined()
})

it('lands on the named sector, persists the wheel result, and protects the actual winners for Day 1', () => {
  const game = startClassic()
  const human = game.players.find(({ isUser }) => isUser)!
  const step = (
    expected: (typeof HOUSE_WELCOME_SEQUENCE)[number],
    next: (typeof HOUSE_WELCOME_SEQUENCE)[number]
  ) => store.dispatch(advanceHouseWelcome({ gameId: game.gameId, expected, next }))
  const rotation = ((getHouseWheelRotation('immunized', 6) % 360) + 360) % 360
  expect(HOUSE_WHEEL_SECTORS[((360 - rotation) % 360) / 45]).toBe('immunized')
  step('arrival', 'wheel-reveal')
  expect(store.getState().game.houseWelcome?.beat).toBe('arrival')
  const readyIndex = HOUSE_WELCOME_SEQUENCE.indexOf('wheel-ready')
  HOUSE_WELCOME_SEQUENCE.slice(0, readyIndex).forEach((expected, index) => {
    step(expected, HOUSE_WELCOME_SEQUENCE[index + 1])
  })
  expect(store.getState().game.houseWelcome?.wheelSafeIds).toEqual(['rae'])
  step('wheel-ready', 'wheel-spinning')
  const spinning = JSON.parse(JSON.stringify(store.getState().game))
  store.dispatch(hydrateGame(spinning))
  expect(hasHouseWelcomeSafety(store.getState().game, human.id)).toBe(false)
  step('wheel-spinning', 'wheel-reveal')
  step('wheel-spinning', 'wheel-reveal')
  const settled = store.getState().game
  expect(settled.houseWelcome?.wheelSafeIds).toEqual(['rae', human.id])
  const nomination = { ...settled, phase: 'nomination_results' as const, lohId: 'lia' }
  for (const id of ['rae', human.id]) {
    expect(getEligibleNominationTargets(nomination, 'lia').map((p) => p.id)).not.toContain(id)
    expect(getEligibleReplacementNominees(nomination, 'lia').map((p) => p.id)).not.toContain(id)
    expect(
      getEligibleNominationTargets({ ...nomination, week: 2 }, 'lia').map((p) => p.id)
    ).toContain(id)
  }
})

it('skips the film to a resumable player spin without awarding the result early or replaying it', () => {
  const game = startClassic()
  const human = game.players.find(({ isUser }) => isUser)!
  store.dispatch(
    advanceHouseWelcome({ gameId: game.gameId, expected: 'arrival', next: 'wheel-ready' })
  )
  const saved = JSON.parse(JSON.stringify(store.getState().game))
  store.dispatch(hydrateGame(saved))
  expect(store.getState().game.houseWelcome).toMatchObject({
    beat: 'wheel-ready',
    guideStep: 'play',
    wheelSafeIds: ['rae'],
  })
  expect(hasHouseWelcomeSafety(store.getState().game, human.id)).toBe(false)
  store.dispatch(advance())
  expect(store.getState().game.phase).toBe('season_start')
  store.dispatch(
    advanceHouseWelcome({ gameId: game.gameId, expected: 'wheel-ready', next: 'wheel-spinning' })
  )
  store.dispatch(
    advanceHouseWelcome({ gameId: game.gameId, expected: 'wheel-spinning', next: 'wheel-ready' })
  )
  expect(store.getState().game.houseWelcome?.beat).toBe('wheel-spinning')
  store.dispatch(
    advanceHouseWelcome({ gameId: game.gameId, expected: 'wheel-spinning', next: 'wheel-reveal' })
  )
  expect(store.getState().game.houseWelcome?.wheelSafeIds).toEqual(['rae', human.id])
})

it.each([true, false])(
  'records Lia’s pact decision (%s) once after restoring the offer',
  (accept) => {
    const game = startClassic()
    const welcome = game.houseWelcome!
    const human = game.players.find((player) => player.isUser)!
    store.dispatch(
      hydrateGame(
        JSON.parse(
          JSON.stringify({
            ...game,
            phase: 'week_start',
            houseWelcome: { ...welcome, beat: 'done', guideStep: 'incoming' },
          })
        )
      )
    )
    expect(store.dispatch(queueHouseWelcomePact(game.gameId))).toBe(true)
    const requestId = store.getState().game.houseWelcome?.pactRequestId
    expect(requestId).toBeTruthy()
    const saved = JSON.parse(JSON.stringify(store.getState()))
    store.dispatch(hydrateSocial(saved.social))
    store.dispatch(hydrateGame(saved.game))
    expect(store.dispatch(queueHouseWelcomePact(game.gameId))).toBeUndefined()
    store.dispatch(openIncomingInbox())
    const energy = store.getState().social.energyBank[human.id]
    expect(store.dispatch(answerHouseWelcomePact(game.gameId, accept))).toBe(true)
    expect(store.dispatch(answerHouseWelcomePact(game.gameId, true))).toBeUndefined()
    const { social, game: finished } = store.getState()
    expect(finished.houseWelcome).toMatchObject({
      beat: 'done',
      guideStep: 'social',
      pactRequestId: requestId,
      pactAnswer: accept ? 'accepted' : 'declined',
    })
    expect(social.incomingInboxOpen).toBe(false)
    expect(social.energyBank[human.id]).toBe(energy)
    expect(Boolean(getCurrentPact(social.reality, 'lia', human.id))).toBe(accept)
    const requests = Object.values(social.reality.allianceManagement.requests).filter(
      (request) => request.kind === 'PACT' && request.proposerId === 'lia'
    )
    expect(requests.map((request) => request.status)).toEqual([accept ? 'ACCEPTED' : 'DECLINED'])
  }
)

it('keeps Reality Mode on the claimed Classic run across reloads without unlocking another season', () => {
  const claimId = 'c364dc1f-ffc6-4c71-8a33-af2d89994407'
  withSeasonLaunchIntent('classic', () => store.dispatch(resetGame([])), claimId)
  const game = store.getState().game
  expect(game).toMatchObject({ gameId: claimId, firstSeasonReality: true, dramaSocialMode: true })
  expect(selectHasDramaModeAccess(store.getState())).toBe(true)
  store.dispatch(advanceHouseWelcome({ gameId: claimId, expected: 'arrival' }))
  store.dispatch(hydrateGame(JSON.parse(JSON.stringify({ ...store.getState().game, week: 12 }))))
  expect(store.getState().game.houseWelcome?.beat).toBe('done')
  expect(getEffectiveSocialMode(store.getState())).toBe('drama')
  expect(selectHasDramaModeAccess(store.getState())).toBe(true)

  const standard = startClassic()
  expect(standard.gameId).not.toBe(claimId)
  expect(standard.firstSeasonReality).toBeUndefined()
  expect(selectHasDramaModeAccess(store.getState())).toBe(false)
})

it('defers the pact until Day 1 and preserves every handoff across a save reload', () => {
  const game = startClassic()
  expect(store.dispatch(queueHouseWelcomePact(game.gameId))).toBeUndefined()
  store.dispatch(advanceHouseWelcome({ gameId: game.gameId, expected: 'arrival' }))
  expect(store.dispatch(queueHouseWelcomePact(game.gameId))).toBeUndefined()
  for (const step of ['play', 'tv', 'log', 'day1', 'incoming', 'social', 'complete'] as const) {
    store.dispatch(setOpeningGuideStep({ gameId: game.gameId, step }))
    const saved = JSON.parse(JSON.stringify(store.getState().game))
    store.dispatch(hydrateGame(saved))
    expect(store.getState().game.houseWelcome?.guideStep).toBe(step)
  }
  store.dispatch(setOpeningGuideStep({ gameId: 'stale-run', step: 'play' }))
  expect(store.getState().game.houseWelcome?.guideStep).toBe('complete')
})

it('moves a legacy saved cinematic pact to the new handoff without creating a pact', () => {
  const game = startClassic()
  store.dispatch(
    hydrateGame({
      ...game,
      houseWelcome: { ...game.houseWelcome!, beat: 'pact', guideStep: undefined },
    })
  )
  store.dispatch(advanceHouseWelcome({ gameId: game.gameId, expected: 'pact' }))
  expect(store.getState().game.houseWelcome).toMatchObject({ beat: 'done', guideStep: 'play' })
  expect(store.getState().game.houseWelcome?.pactRequestId).toBeUndefined()
})

it('repairs a partial save missing the Inbox request without creating duplicate offers', () => {
  const game = startClassic()
  store.dispatch(advanceHouseWelcome({ gameId: game.gameId, expected: 'arrival' }))
  store.dispatch(hydrateGame({ ...store.getState().game, phase: 'week_start' }))
  expect(store.dispatch(queueHouseWelcomePact(game.gameId))).toBe(true)
  const requestId = store.getState().game.houseWelcome!.pactRequestId!
  const social = JSON.parse(JSON.stringify(store.getState().social))
  delete social.reality.allianceManagement.requests[requestId]
  store.dispatch(hydrateSocial(social))
  expect(store.dispatch(queueHouseWelcomePact(game.gameId))).toBe(true)
  expect(store.dispatch(queueHouseWelcomePact(game.gameId))).toBeUndefined()
  expect(
    Object.values(store.getState().social.reality.allianceManagement.requests).filter(
      (request) => request.proposerId === 'lia' && request.kind === 'PACT'
    )
  ).toHaveLength(1)
})

it.each(['arrival', 'rae-result', 'wheel-ready', 'safe-reaction'] as const)(
  'restores the guided pact handoff when an older save resumes at %s',
  (beat) => {
    const game = startClassic()
    store.dispatch(
      hydrateGame({ ...game, houseWelcome: { ...game.houseWelcome!, beat, guideStep: undefined } })
    )
    store.dispatch(advanceHouseWelcome({ gameId: game.gameId, expected: beat }))
    expect(store.getState().game.houseWelcome).toMatchObject({ beat: 'done', guideStep: 'play' })
    store.dispatch(hydrateGame({ ...store.getState().game, phase: 'week_start' }))
    expect(store.dispatch(queueHouseWelcomePact(game.gameId))).toBe(true)
  }
)

it('does not rearm a completed legacy opening', () => {
  const game = startClassic()
  store.dispatch(
    hydrateGame({
      ...game,
      houseWelcome: { ...game.houseWelcome!, beat: 'done', guideStep: undefined },
    })
  )
  store.dispatch(advanceHouseWelcome({ gameId: game.gameId, expected: 'done' }))
  expect(store.getState().game.houseWelcome?.guideStep).toBeUndefined()
})

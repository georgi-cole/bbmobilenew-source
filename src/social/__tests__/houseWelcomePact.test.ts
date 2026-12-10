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
} from '../../store/gameSlice'
import { store } from '../../store/store'
import { answerHouseWelcomePact } from '../houseWelcomePact'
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

it.each([true, false])(
  'records Lia’s pact decision (%s) once after restoring the offer',
  (accept) => {
    const game = startClassic()
    const welcome = game.houseWelcome!
    const human = game.players.find((player) => player.isUser)!
    store.dispatch(
      hydrateGame(
        JSON.parse(JSON.stringify({ ...game, houseWelcome: { ...welcome, beat: 'pact' } }))
      )
    )
    const energy = store.getState().social.energyBank[human.id]
    expect(store.dispatch(answerHouseWelcomePact(game.gameId, accept))).toBe(true)
    expect(store.dispatch(answerHouseWelcomePact(game.gameId, true))).toBeUndefined()
    const { social, game: finished } = store.getState()
    expect(finished.houseWelcome?.beat).toBe('done')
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

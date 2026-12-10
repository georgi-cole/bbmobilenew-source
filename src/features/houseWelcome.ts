import type { GameState } from '../types'

export const HOUSE_WELCOME_GUEST_IDS = ['lia', 'finn', 'rae'] as const

export const HOUSE_WELCOME_SEQUENCE = [
  'arrival',
  'lia',
  'finn',
  'rae',
  'blackout',
  'tv-awakening',
  'host',
  'lia-spin',
  'lia-result',
  'finn-spin',
  'finn-result',
  'rae-spin',
  'rae-result',
  'wheel-ready',
  'wheel-spinning',
  'wheel-reveal',
  'safe-reaction',
  'done',
] as const

export type HouseWelcomeBeat = (typeof HOUSE_WELCOME_SEQUENCE)[number] | 'pact'

export type OpeningGuideStep = 'play' | 'tv' | 'log' | 'day1' | 'incoming' | 'social' | 'complete'

export interface HouseWelcome {
  /** Older saves from the original welcome can finish without a new wheel result. */
  version?: 2
  beat: HouseWelcomeBeat | 'guest-one' | 'guest-two'
  guestIds: [string, string, string]
  wheelSafeIds?: string[]
  /** Persisted handoff between the cinematic, real Incoming decision and Social guide. */
  guideStep?: OpeningGuideStep
  pactRequestId?: string
  pactAnswer?: 'accepted' | 'declined'
}

export const HOUSE_WHEEL_SECTORS = [
  'nominated',
  'no-food',
  'eliminated',
  'no-makeup',
  'immunized',
  'no-clothes',
  'no-hot-water',
  'double-rations',
] as const

export type HouseWheelSector = (typeof HOUSE_WHEEL_SECTORS)[number]
export const LIA_WHEEL_RESULT: HouseWheelSector = 'no-hot-water'
export const FINN_WHEEL_RESULT: HouseWheelSector = 'no-makeup'
export const RAE_WHEEL_RESULT: HouseWheelSector = 'immunized'
export const PLAYER_WHEEL_RESULT: HouseWheelSector = 'immunized'

export function getHouseWheelRotation(result: HouseWheelSector, revolutions: number) {
  return (
    revolutions * 360 - (360 / HOUSE_WHEEL_SECTORS.length) * HOUSE_WHEEL_SECTORS.indexOf(result)
  )
}

export function hasHouseWelcomeSafety(
  game: Pick<GameState, 'week' | 'houseWelcome'>,
  playerId: string
): boolean {
  return game.week === 1 && (game.houseWelcome?.wheelSafeIds?.includes(playerId) ?? false)
}

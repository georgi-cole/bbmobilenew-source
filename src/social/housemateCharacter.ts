import type { RealityDomainState } from './reality/types'
import { getSocialPersonality, type SocialPersonality } from './socialPersonalityBank'
import { authoredHousemateCharacters, defaultHousemateCharacter } from './housemateCharacterData'

export interface HousemateVoice {
  rhythm: string
  acquaintance: string
  friend: string
  rival: string
}

export interface HousemateCharacterDescription {
  values: [string, string]
  pride: string
  trigger: string
  blindSpot: string
  kindness: string
  trustCost: string
  repair: string
  privateConflict: string
  publicConflict: string
  voice: Record<'en' | 'bg', HousemateVoice>
}

export interface HousemateCharacter extends HousemateCharacterDescription {
  traits: SocialPersonality
}

/** Stable characterization. Biography details and season-specific secrets stay outside this profile. */
export function getHousemateCharacter(actorId: string): HousemateCharacter {
  const traits = getSocialPersonality(actorId, true)
  const description = Object.hasOwn(authoredHousemateCharacters, actorId)
    ? authoredHousemateCharacters[actorId]
    : defaultHousemateCharacter(traits)
  return { ...description, traits }
}

export type HousemateMood =
  | 'guarded'
  | 'excited'
  | 'under_pressure'
  | 'hurt'
  | 'grateful'
  | 'restless'
  | 'composed'

/** A broad speaking cue with no names or reason attached. */
export function readHousemateMood(
  reality: Pick<RealityDomainState, 'contestants'>,
  actorId: string
): HousemateMood {
  const state = reality.contestants[actorId]
  if (!state) return 'composed'
  const { emotions, mood, stress, loneliness } = state
  const candidates: [HousemateMood, number][] = [
    ['under_pressure', Math.max(stress, emotions.fear) - 48],
    ['guarded', Math.max(emotions.anger, emotions.jealousy) - 46],
    ['hurt', Math.max(emotions.sadness, emotions.humiliation) - 45],
    ['excited', emotions.joy - 23],
    ['grateful', emotions.gratitude - 26],
    ['restless', Math.max(loneliness, mood.arousal) - 52],
  ]
  candidates.sort(([, left], [, right]) => right - left)
  const [label, prominence] = candidates[0]
  return prominence > 0 ? label : 'composed'
}

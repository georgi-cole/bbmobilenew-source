import type { CompetitionSkillProfile } from '../ai/competition/types'
import type { Player } from './index'

export type { Houseguest } from './houseguestProfile'

// Static profile fields that enrich a live Player object
interface HouseguestProfileFields {
  fullName?: string
  sexuality?: string
  education?: string
  age?: number
  sex?: string
  location?: string
  profession?: string
  familyStatus?: string
  kids?: string
  pets?: string
  zodiacSign?: string
  religion?: string
  motto?: string
  funFact?: string
  story?: string
  allies?: string[]
  enemies?: string[]
  competitionProfile?: CompetitionSkillProfile
}

// Houseguest enriched with live Player state — extends Player directly so
// all Player fields retain their precise types (e.g. status: PlayerStatus)
export type EnrichedPlayer = Player & HouseguestProfileFields

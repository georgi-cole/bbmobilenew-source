import type { CompetitionSkillProfile } from '../ai/competition/types'

// Houseguest static profile type (canonical dataset from houseguests.ts)
export interface Houseguest {
  id: string
  name: string
  fullName: string
  /** Optional canonical portrait used by reserve entrants outside the default cast. */
  avatar?: string
  age: number
  sex: string
  location: string
  sexuality?: string
  education?: string
  profession: string
  familyStatus?: string
  kids?: string
  pets?: string
  zodiacSign?: string
  religion?: string
  motto: string
  funFact: string
  allies: string[]
  enemies: string[]
  story: string
  /** Optional competition skill profile for AI simulations. */
  competitionProfile?: CompetitionSkillProfile
}

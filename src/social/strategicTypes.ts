/** Narrow shared outputs; the browser GameState adapter stays in strategicModeContext. */
import type { CupidArrowStatus, Phase, VoxPopuliStatus } from '../types/gameLifecycle'

export type StrategicAuthority =
  | 'loh'
  | 'house_secret_ballots'
  | 'house_vote'
  | 'audience'
  | 'safety_holder'
  | 'final_loh'
  | 'tribunal'
  | 'none'

/** Format capabilities, not permission to execute an action. The shared execution
 * guard still owns actor/target legality, phase gates, costs and cooldowns. */
export interface StrategicModeContext {
  format: 'classic' | 'vox' | 'cupid' | 'survival'
  expansionStatus: {
    vox: VoxPopuliStatus
    cupid: CupidArrowStatus
  }
  phase: Phase
  week: number
  stage: 'weekly' | 'final_four' | 'final_three' | 'finale' | 'terminal'
  doubleEviction: boolean
  authority: {
    nominations: StrategicAuthority
    replacement: StrategicAuthority
    eviction: StrategicAuthority
    winner: StrategicAuthority
  }
  powers: {
    lohIds: string[]
    immunityWinnerId: string | null
    safetyHolderId: string | null
    safetyCoholderIds: string[]
  }
  nomineeIds: string[]
  automaticNomineeId: string | null
  publicMeterVisible: boolean
  capabilities: {
    nominationLobbying: boolean
    lohProtection: boolean
    replacementLobbying: boolean
    safetyRequests: boolean
    houseVoteCoordination: boolean
    audienceSensitiveChoices: boolean
  }
}

export interface StrategicActorRead {
  actorId: string
  inHouse: boolean
  nominated: boolean
  automaticNominee: boolean
  holdsLoh: boolean
  holdsImmunity: boolean
  holdsSafety: boolean
  publiclySaved: boolean
  safetyProtected: boolean
  allianceProtection: 'unknown'
  audiencePerception: 'unknown'
  decisionTiming: { phase: Phase; remainingSteps: 'unknown' }
}

export interface StrategicPlanningRead {
  rules: StrategicModeContext
  actor: StrategicActorRead
}

/** Persisted participation data shared without the gameplay/store adapter. */
export interface ParticipationDay {
  day: number
  credits: number
  contacts: string[]
  visible: boolean
  competitionWin: boolean
}

export interface ParticipationEffect {
  quietStreak: number
  backingByObserver: Record<string, { trust: number; respect: number }>
  publicAdjustment: number
}

export interface SocialParticipationState {
  version: 1
  processedDays: number[]
  recordsByActor: Record<string, ParticipationDay[]>
  effectsByActor: Record<string, ParticipationEffect>
  lastInvitationDay?: number
}

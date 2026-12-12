export interface StrategicAllianceSnapshot {
  id: string
  memberIds: string[]
  leaderIds: string[]
  status: import('../social/reality/types').RealityAllianceStatus
  cohesion: number
  fractureRisk: number
  currentTargetIds: string[]
  fallbackTargetIds: string[]
  memberCommitment: Record<string, number>
  memberPerceivedStatus: Record<string, 'CORE' | 'REGULAR' | 'PERIPHERAL'>
  memberPlanBeliefs: Record<string, string[]>
  infiltratorIds: string[]
}

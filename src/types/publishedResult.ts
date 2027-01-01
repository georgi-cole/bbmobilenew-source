export type PublishedResultKind =
  | 'loh'
  | 'safety'
  | 'immunity'
  | 'competition'
  | 'public_save'
  | 'nominations'
  | 'safety_used'
  | 'safety_declined'
  | 'replacement'
  | 'eviction'

export interface PublishedResult {
  id: string
  day: number
  phase: string
  kind: PublishedResultKind
  actorIds: string[]
  targetIds: string[]
  /** Power holders and beneficiaries can differ from competition winners. */
  holderIds?: string[]
  lastPlaceId?: string
  contestPart?: 1 | 2 | 3
}

import type { PlayerStatus } from '../types/playerStatus'

export interface ClassicDayNominationRecord {
  week: number
  lohId: string
  nomineeIds: readonly string[]
}

/** Ordinary field resets only; expansion-specific resets remain in their browser adapter. */
export function projectClassicDayStartReset<R extends ClassicDayNominationRecord>(input: {
  week: number
  enteringDayOne: boolean
  lohId: string | null
  currentWeekNominationRecord?: R | null
}) {
  return {
    /** Apply before the existing secret-mission day-arrival settlement. */
    rollover: input.enteringDayOne
      ? null
      : {
          prevHohId: input.lohId ?? null,
          lastWeekNominationRecord: input.currentWeekNominationRecord ?? null,
          week: input.week + 1,
        },
    weekly: {
      currentWeekNominationRecord: null,
      nominationDecisionReasons: {},
      lohId: null,
      lohSocialPlan: null,
      nomineeIds: [] as string[],
      lohSafetyAdvice: null,
      posWinnerId: null,
      replacementNeeded: false,
      povSavedId: null,
      replacementNomineeIds: [] as string[],
      povProtectedIds: [] as string[],
      awaitingNominations: false,
      pendingNominee1Id: null,
      awaitingPovDecision: false,
      awaitingPovSaveTarget: false,
      lastHohCompFinisherId: null,
      lastHohCompFinisherType: null,
      publicSavedNomineeId: null,
      nominationContext: null,
      awaitingPublicSave: false,
      votes: {} as Record<string, string>,
      // The completed vote tally deliberately survives this reset, as in Classic.
      voteResultsMode: 'house' as const,
      awaitingHumanVote: false,
      awaitingTieBreak: false,
      tiedNomineeIds: null,
      awaitingMissionImmunityOffer: false,
      aiReplacementStep: 0 as const,
      aiReplacementWaiting: false as const,
    },
    /** Apply at the original co-leadership reset boundary, after expansion resets. */
    leadership: {
      coLohIds: null,
      awaitingCoLohNomination: false,
      coLohNomineeByCoLohId: null,
      coLohReplacementOwnerId: null,
      awaitingPosTieBreak: false,
    },
  }
}

/** Retain evicted/jury and all other statuses; clear only the original five weekly roles. */
export function getClassicDayStartPlayerStatus(status: PlayerStatus): PlayerStatus {
  return ['loh', 'nominated', 'pos', 'loh+pos', 'nominated+pos'].includes(status)
    ? 'active'
    : status
}

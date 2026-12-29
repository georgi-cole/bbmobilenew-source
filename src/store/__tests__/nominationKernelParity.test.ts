import { describe, expect, it } from 'vitest'
import gameReducer, { getNominationTargetScore } from '../gameSlice'
import { buildLohNominationPlan } from '../lohNominationPlanning'
import { getCompetitionPerceptionRead } from '../../ai/competition/competitionPerception'
import { getStrategicAllianceDecisionRead } from '../../ai/competition/allianceMinigameStrategy'
import { getHoldTheWallDealDisposition } from '../../features/holdTheWall/deal'
import {
  buildLohNominationPlanFromRead,
  type LohPlanningState,
  type LohPlanningAdapters,
} from '../../ai/lohNominationPlan'
import {
  getAiThreatScoreFromRead,
  getNominationTargetBreakdownFromRead,
} from '../../ai/nominationScoring'
import type { GameState, Player } from '../../types'

function fixture(variant: 'day_one' | 'strategy' | 'double' | 'wall'): GameState {
  const base = gameReducer(undefined, { type: 'test/init' })
  const player = (
    id: string,
    overall: number,
    stats = { lohWins: 0, posWins: 0, timesNominated: 0 }
  ): Player =>
    ({
      id,
      name: id,
      avatar: 'x',
      status: id === 'loh' ? 'loh' : 'active',
      isUser: id === 'human',
      stats,
      competitionProfile: {
        overall,
        physical: overall,
        mental: overall,
        precision: overall,
        nerve: overall,
        consistency: 50,
        clutch: 50,
        chokeRisk: 50,
        luck: overall,
      },
      aiGameIdentity: {
        archetype: id === 'loh' ? 'strategic_operator' : 'loyal_anchor',
        temperament: 'calm',
        competitionDrive: 0.6,
        emotionalVolatility: 0.4,
        audienceFocus: 0.3,
        survivalFocus: 0.7,
      },
    }) as Player
  const players = [
    player('loh', 55),
    player('human', 50),
    player('ally', 65),
    player('target', 80, { lohWins: 2, posWins: 1, timesNominated: 1 }),
    player('pawn', 35),
    player('other', 45),
  ]
  const state = {
    ...base,
    gameId: 'live-nomination-kernel',
    seed: 17,
    week: variant === 'day_one' ? 1 : 3,
    phase: 'social_1',
    mode: 'classic',
    players,
    lohId: 'loh',
    publicModeEnabled: false,
    dramaSocialMode: true,
    strategicRelationships:
      variant === 'day_one'
        ? {}
        : {
            loh: {
              human: { affinity: 0, tags: [] },
              ally: { affinity: 70, tags: ['alliance', 'protection'] },
              target: { affinity: -45, tags: ['target', 'rivalry'] },
              pawn: { affinity: 5, tags: [] },
              other: { affinity: -4, tags: [] },
            },
          },
    strategicAlliances: [],
    lastWeekNominationRecord: null,
  } as GameState
  if (variant === 'double') state.doubleEviction = { ...state.doubleEviction!, weekActive: true }
  if (variant === 'wall')
    state.holdTheWallSafetyDeal = {
      week: state.week,
      promisorId: 'loh',
      beneficiaryId: 'ally',
      source: 'hold_the_wall',
      affinityAtDeal: 70,
      tagsAtDeal: ['alliance'],
    }
  return state
}

/** Restricted no-expansion read, constructed independently from the browser wrapper. */
function sharedScore(state: GameState, lohId: string, candidate: Player): number {
  const loh = state.players.find((player) => player.id === lohId)
  const competition = getCompetitionPerceptionRead(
    candidate.competitionProfile,
    state.competitionSeasonStateByPlayerId?.[candidate.id]
  )
  const relationship = state.strategicRelationships?.[lohId]?.[candidate.id]
  const socialRead = state.strategicThreatReadsByActorId?.[lohId]?.[candidate.id]
  const wallDeal = state.holdTheWallSafetyDeal
  return getNominationTargetBreakdownFromRead({
    threat: getAiThreatScoreFromRead({
      competitionThreatBonus: competition.threatBonus,
      observedSocialThreat: socialRead?.score,
      isCurrentLoh: candidate.id === state.lohId,
      hasLohStatus: candidate.status === 'loh' || candidate.status === 'loh+pos',
      lohWins: candidate.stats?.lohWins ?? 0,
      posWins: candidate.stats?.posWins ?? 0,
      timesNominated: candidate.stats?.timesNominated ?? 0,
    }),
    socialRead,
    relationship,
    allianceRead: getStrategicAllianceDecisionRead(
      state.strategicAlliances,
      lohId,
      candidate.id,
      relationship
    ),
    hasStrategicAlliances: state.strategicAlliances !== undefined,
    knownJealousy: {
      contribution: 0,
      partnerId: null,
      evidenceDay: null,
      confidence: 0,
      source: null,
    },
    pregnancyBondContribution: 0,
    dramaSocialMode: true,
    voxMomentum: 0,
    identityMode: 'classic',
    actorIdentity: loh?.aiGameIdentity,
    candidateIdentity: candidate.aiGameIdentity,
    wasRecentlyTargeted: false,
    wallDealDisposition:
      wallDeal?.week === state.week &&
      wallDeal.promisorId === lohId &&
      wallDeal.beneficiaryId === candidate.id
        ? getHoldTheWallDealDisposition(state, wallDeal)
        : undefined,
  }).total
}

function sharedRead(state: GameState): LohPlanningState<Player> {
  return {
    gameId: state.gameId,
    week: state.week,
    seed: state.seed,
    lohId: state.lohId,
    players: state.players,
    strategicRelationships: state.strategicRelationships,
    lastWeekNominationRecord: state.lastWeekNominationRecord,
    mode: 'classic',
    publicModeEnabled: false,
    doubleEviction: { weekActive: state.doubleEviction?.weekActive === true },
    holdTheWallSafetyDeal: state.holdTheWallSafetyDeal,
  }
}

function sharedAdapters(state: GameState): LohPlanningAdapters<Player> {
  return {
    score: (lohId, candidate) => sharedScore(state, lohId, candidate),
    competitionRead: (candidate) =>
      getCompetitionPerceptionRead(
        candidate.competitionProfile,
        state.competitionSeasonStateByPlayerId?.[candidate.id]
      ),
    // These fixtures have no opening, mission, twin, heir or purchased protection.
    canPlanAgainst: (lohId, candidate) => candidate.id !== lohId,
    wallDealDisposition: state.holdTheWallSafetyDeal
      ? () => getHoldTheWallDealDisposition(state, state.holdTheWallSafetyDeal!)
      : undefined,
  }
}

// Captured from the pre-extraction browser implementation at the fixed fixture seed.
// This checks actual outcomes as well as adapter parity, so both new paths cannot
// silently agree on a changed equation.
const beforeExtraction = {
  strategy: {
    scores: [
      ['human', 7],
      ['ally', -166.5],
      ['target', 205],
      ['pawn', 2],
      ['other', 11],
    ],
    plan: {
      week: 3,
      lohId: 'loh',
      revision: 1,
      isDoubleElimination: false,
      targetId: 'target',
      backupTargetId: 'other',
      pawnIds: ['pawn'],
      initialNomineeIds: ['target', 'pawn'],
      eliminationPriorityIds: ['target'],
      preferredSurvivorId: null,
      replacementTargetId: 'other',
      strategy: 'direct',
      status: 'planned',
      selectionBasis: 'strategy',
      targetScore: 205,
      backdoorChance: 0.64,
    },
  },
  double: {
    scores: [
      ['human', 7],
      ['ally', -166.5],
      ['target', 205],
      ['pawn', 2],
      ['other', 11],
    ],
    plan: {
      week: 3,
      lohId: 'loh',
      revision: 1,
      isDoubleElimination: true,
      targetId: 'target',
      backupTargetId: 'other',
      pawnIds: ['pawn', 'human'],
      initialNomineeIds: ['target', 'pawn', 'human'],
      eliminationPriorityIds: ['target', 'human'],
      preferredSurvivorId: 'pawn',
      replacementTargetId: 'other',
      strategy: 'direct',
      status: 'planned',
      selectionBasis: 'strategy',
      targetScore: 205,
      backdoorChance: 0.64,
    },
  },
  wall: {
    scores: [
      ['human', 7],
      ['ally', -274.5],
      ['target', 205],
      ['pawn', 2],
      ['other', 11],
    ],
    plan: {
      week: 3,
      lohId: 'loh',
      revision: 1,
      isDoubleElimination: false,
      targetId: 'target',
      backupTargetId: 'other',
      pawnIds: ['pawn'],
      initialNomineeIds: ['target', 'pawn'],
      eliminationPriorityIds: ['target'],
      preferredSurvivorId: null,
      replacementTargetId: 'other',
      strategy: 'direct',
      status: 'planned',
      selectionBasis: 'strategy',
      targetScore: 205,
      backdoorChance: 0.64,
    },
  },
  day_one: {
    scores: [
      ['human', 7],
      ['ally', 13.5],
      ['target', 61],
      ['pawn', 7],
      ['other', 7],
    ],
    plan: {
      week: 1,
      lohId: 'loh',
      revision: 1,
      isDoubleElimination: false,
      targetId: 'target',
      backupTargetId: 'ally',
      pawnIds: ['pawn'],
      initialNomineeIds: ['target', 'pawn'],
      eliminationPriorityIds: ['target'],
      preferredSurvivorId: null,
      replacementTargetId: 'ally',
      strategy: 'direct',
      status: 'planned',
      selectionBasis: 'strategy',
      targetScore: 61,
      backdoorChance: 0,
    },
  },
} as const

describe('shared nomination kernel parity', () => {
  it.each(['day_one', 'strategy', 'double', 'wall'] as const)(
    'preserves pre-extraction scores and full LOH intent for %s',
    (variant) => {
      const state = fixture(variant)
      const before = structuredClone(state)
      const candidates = state.players.filter((player) => player.id !== 'loh')
      const browserScores = candidates.map((player) => [
        player.id,
        getNominationTargetScore(state, 'loh', player),
      ])
      const sharedScores = candidates.map((player) => [
        player.id,
        sharedScore(state, 'loh', player),
      ])
      expect(browserScores).toEqual(beforeExtraction[variant].scores)
      expect(sharedScores).toEqual(beforeExtraction[variant].scores)
      const sharedPlan = buildLohNominationPlanFromRead(sharedRead(state), sharedAdapters(state))
      const browserPlan = buildLohNominationPlan(state, getNominationTargetScore)
      const expected = beforeExtraction[variant].plan
      expect(browserPlan).toEqual({
        ...expected,
        openingIntent: {
          targetId: expected.targetId,
          nomineeIds: expected.initialNomineeIds,
          strategy: expected.strategy,
        },
      })
      expect(sharedPlan).toEqual(browserPlan)
      expect(state).toEqual(before)
    }
  )

  it('refuses to infer a current wall-deal outcome when the trusted read is absent', () => {
    const state = fixture('wall')
    state.holdTheWallSafetyDeal!.beneficiaryId = 'target'
    const adapters = sharedAdapters(state)
    delete adapters.wallDealDisposition
    expect(() => buildLohNominationPlanFromRead(sharedRead(state), adapters)).toThrow(
      'Current wall deal requires its canonical disposition'
    )
  })
})

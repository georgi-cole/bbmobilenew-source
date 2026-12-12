import {
  chooseAiEvictionVoteFromRead,
  canCastClassicEvictionVoteFromRead,
  getClassicEvictionTieBreakerIdFromRead,
  tallyClassicEvictionVotesFromRead,
  getLeadingEvictionNomineeIdsFromRead,
  type AiEvictionVoteRead,
} from '../../ai/evictionVoting'
import {
  chooseStrategicEliminationCandidatesFromRead,
  type StrategicEliminationAdapters,
} from '../../ai/strategicElimination'
import { canCastClassicEvictionVote, getClassicEvictionTieBreakerId } from '../criticalGameRules'
import { getCompetitionPerceptionRead } from '../../ai/competition/competitionPerception'
import { getStrategicAllianceDecisionRead } from '../../ai/competition/allianceMinigameStrategy'
import {
  getAiThreatScoreFromRead,
  getNominationTargetBreakdownFromRead,
} from '../../ai/nominationScoring'
import { advanceClassicGameSeed } from '../classicNominationEntry'
import { describe, expect, it, vi } from 'vitest'
import gameReducer, {
  advance,
  chooseAiEvictionVote,
  chooseStrategicEliminationCandidates,
} from '../gameSlice'
import { traceAiDecision } from '../../utils/aiDecisionDebug'
import type { GameState, Player } from '../../types'

vi.mock('../../utils/aiDecisionDebug', () => ({ traceAiDecision: vi.fn() }))

type Scenario = 'neutral' | 'hostile' | 'formal' | 'strained' | 'romance' | 'legacy' | 'backdoor'
const scenarios: readonly Scenario[] = [
  'neutral',
  'hostile',
  'formal',
  'strained',
  'romance',
  'legacy',
  'backdoor',
]

/** Fixed ordinary roster; expansion reads below only protect existing browser behavior. */
function fixture(scenario: Scenario = 'neutral'): GameState {
  const initial = gameReducer(undefined, { type: 'test/init' })
  const ids = ['leader', 'human', 'target', 'voter', 'holder', 'ally', 'other', 'extra']
  const players = ids.map((id) => ({
    id,
    name: id,
    avatar: 'x',
    isUser: id === 'human',
    status:
      id === 'leader'
        ? 'loh'
        : id === 'holder'
          ? 'pos'
          : ['human', 'target'].includes(id)
            ? 'nominated'
            : 'active',
    stats: {
      lohWins: id === 'leader' ? 1 : 0,
      posWins: id === 'holder' ? 1 : 0,
      timesNominated: ['human', 'target'].includes(id) ? 1 : 0,
    },
    competitionProfile: {
      overall: 50,
      physical: 50,
      mental: 50,
      precision: 50,
      nerve: 50,
      consistency: 50,
      clutch: 50,
      chokeRisk: 20,
      luck: 50,
    },
    aiGameIdentity: {
      archetype: 'loyal_anchor',
      temperament: 'calm',
      competitionDrive: 0.6,
      emotionalVolatility: 0.4,
      audienceFocus: 0.3,
      survivalFocus: 0.7,
    },
  })) as Player[]
  const state: GameState = {
    ...initial,
    gameId: 'live-eviction-kernel',
    seed: 17,
    week: 1,
    phase: 'live_vote',
    mode: 'classic',
    players,
    lohId: 'leader',
    posWinnerId: 'holder',
    nomineeIds: ['human', 'target'],
    votes: {},
    publicModeEnabled: false,
    weekendsEnabledForSeason: false,
    dramaSocialMode: true,
    strategicRelationships: {
      voter: {
        human: { affinity: 0, tags: [] },
        target: { affinity: 0, tags: [] },
      },
      leader: {
        human: { affinity: 0, tags: [] },
        target: { affinity: 0, tags: [] },
      },
    },
    strategicAlliances: [],
    strategicThreatReadsByActorId: {},
    competitionSeasonStateByPlayerId: {},
    lastWeekNominationRecord: null,
    lohNominationPlan: null,
    lohSocialPlan: null,
    doubleEviction: { ...initial.doubleEviction!, weekActive: false },
    coLohIds: undefined,
    povSavedId: null,
  }
  const voter = players.find((player) => player.id === 'voter')!
  const relationships = state.strategicRelationships!.voter
  if (scenario === 'hostile') {
    relationships.human = { affinity: -30, tags: ['target', 'rivalry'] }
    relationships.target = { affinity: 10, tags: ['protection'] }
  }
  if (scenario === 'formal' || scenario === 'strained') {
    relationships.human = {
      affinity: scenario === 'formal' ? 55 : -20,
      tags: scenario === 'formal' ? ['alliance'] : ['alliance', 'betrayal'],
      reality: {
        trust: scenario === 'formal' ? 80 : 15,
        loyalty: 65,
        resentment: scenario === 'formal' ? 0 : 80,
        suspicion: scenario === 'formal' ? 0 : 70,
        fear: 0,
      },
    }
    state.strategicAlliances = [
      {
        id: 'pact',
        memberIds: ['voter', 'human'],
        leaderIds: ['voter'],
        status: 'ACTIVE',
        cohesion: 0.8,
        fractureRisk: scenario === 'formal' ? 0.05 : 0.9,
        currentTargetIds: scenario === 'formal' ? ['target'] : ['human'],
        fallbackTargetIds: [],
        memberCommitment: { voter: scenario === 'formal' ? 0.9 : 0.2, human: 0.8 },
        memberPerceivedStatus: { voter: 'CORE', human: 'REGULAR' },
        memberPlanBeliefs: {},
        infiltratorIds: scenario === 'formal' ? [] : ['voter'],
      },
    ]
  }
  if (scenario === 'romance') {
    state.week = 8
    players.slice(-3).forEach((player) => {
      player.status = 'evicted'
    })
    voter.aiGameIdentity!.archetype = 'chaos_agent'
    relationships.human = {
      affinity: 15,
      tags: ['romance', 'betrayal'],
      reality: {
        trust: 12,
        loyalty: 20,
        resentment: 60,
        suspicion: 40,
        fear: 0,
        romanticStrategy: 0.85,
        romanticSincerity: 0.1,
      },
      knownRomanticRival: {
        partnerId: 'ally',
        evidenceDay: 7,
        confidence: 0.72,
        source: 'witnessed',
      },
    }
  }
  if (scenario === 'legacy') {
    state.week = 5
    state.dramaSocialMode = false
    state.strategicAlliances = undefined
    voter.aiGameIdentity!.archetype = 'active_floater'
    relationships.human = { affinity: -15, tags: ['alliance', 'betrayal'] }
  }
  if (scenario === 'backdoor') {
    state.week = 3
    state.lohNominationPlan = {
      week: 3,
      lohId: 'leader',
      targetId: 'human',
      backupTargetId: 'target',
      pawnIds: ['target'],
      initialNomineeIds: ['target', 'ally'],
      strategy: 'backdoor',
      status: 'executed',
      selectionBasis: 'strategy',
      targetScore: 0,
      backdoorChance: 0.5,
    }
  }
  return state
}

function captureBallot(state: GameState, seed: number, campaignTargets: readonly string[] = []) {
  vi.mocked(traceAiDecision).mockClear()
  const chosenId = chooseAiEvictionVote(
    state,
    'voter',
    [...state.nomineeIds],
    seed,
    campaignTargets
  )
  const candidates = vi.mocked(traceAiDecision).mock.calls.at(-1)![0].candidates
  return { chosenId, candidates }
}

/** Fixed outputs captured from the pre-extraction browser implementation. */
const ballotGoldens = [
  {
    scenario: 'neutral',
    seed: 17,
    chosenId: 'target',
    scores: [
      ['target', 3.9721663808450103],
      ['human', -19.457989604584874],
    ],
  },
  {
    scenario: 'neutral',
    seed: 42,
    chosenId: 'target',
    scores: [
      ['target', 0.4998097773641348],
      ['human', -19.1997122367844],
    ],
  },
  {
    scenario: 'neutral',
    seed: 1337,
    chosenId: 'target',
    scores: [
      ['target', 1.945060751400888],
      ['human', -17.82670938819647],
    ],
  },
  {
    scenario: 'hostile',
    seed: 17,
    chosenId: 'human',
    scores: [
      ['human', 57.14201039541513],
      ['target', -26.02783361915499],
    ],
  },
  {
    scenario: 'hostile',
    seed: 42,
    chosenId: 'human',
    scores: [
      ['human', 57.4002877632156],
      ['target', -29.500190222635865],
    ],
  },
  {
    scenario: 'hostile',
    seed: 1337,
    chosenId: 'human',
    scores: [
      ['human', 58.77329061180353],
      ['target', -28.054939248599112],
    ],
  },
  {
    scenario: 'formal',
    seed: 17,
    chosenId: 'target',
    scores: [
      ['target', 43.56847638084501],
      ['human', -168.94951365458488],
    ],
  },
  {
    scenario: 'formal',
    seed: 42,
    chosenId: 'target',
    scores: [
      ['target', 40.09611977736414],
      ['human', -168.6912362867844],
    ],
  },
  {
    scenario: 'formal',
    seed: 1337,
    chosenId: 'target',
    scores: [
      ['target', 41.54137075140089],
      ['human', -167.31823343819647],
    ],
  },
  {
    scenario: 'strained',
    seed: 17,
    chosenId: 'human',
    scores: [
      ['human', 34.74373565141512],
      ['target', 3.9721663808450103],
    ],
  },
  {
    scenario: 'strained',
    seed: 42,
    chosenId: 'human',
    scores: [
      ['human', 161.8774962828156],
      ['target', 0.4998097773641348],
    ],
  },
  {
    scenario: 'strained',
    seed: 1337,
    chosenId: 'human',
    scores: [
      ['human', 163.25049913140353],
      ['target', 1.945060751400888],
    ],
  },
  {
    scenario: 'romance',
    seed: 17,
    chosenId: 'target',
    scores: [
      ['target', 1.4096999820321798],
      ['human', -60.92883581575006],
    ],
  },
  {
    scenario: 'romance',
    seed: 42,
    chosenId: 'target',
    scores: [
      ['target', 2.535405034199357],
      ['human', -61.1635333141312],
    ],
  },
  {
    scenario: 'romance',
    seed: 1337,
    chosenId: 'human',
    scores: [
      ['human', 132.98154816869646],
      ['target', 2.0713148089125752],
    ],
  },
  {
    scenario: 'legacy',
    seed: 17,
    chosenId: 'target',
    scores: [
      ['target', -10.09557265136391],
      ['human', -35.348894046619534],
    ],
  },
  {
    scenario: 'legacy',
    seed: 42,
    chosenId: 'target',
    scores: [
      ['target', -10.510660590603948],
      ['human', -34.99869709275663],
    ],
  },
  {
    scenario: 'legacy',
    seed: 1337,
    chosenId: 'target',
    scores: [
      ['target', -11.856370588764548],
      ['human', -34.928336188197136],
    ],
  },
  {
    scenario: 'backdoor',
    seed: 17,
    chosenId: 'human',
    scores: [
      ['human', 54.94116946365684],
      ['target', 3.109685121104121],
    ],
  },
  {
    scenario: 'backdoor',
    seed: 42,
    chosenId: 'human',
    scores: [
      ['human', 56.17257596794516],
      ['target', 2.861109448596835],
    ],
  },
  {
    scenario: 'backdoor',
    seed: 1337,
    chosenId: 'human',
    scores: [
      ['human', 54.130785598047076],
      ['target', 3.655366691760719],
    ],
  },
] as const

/** Construct canonical inputs independently of the browser wrappers. */
function sharedCandidate(state: GameState, actorId: string, candidate: Player) {
  const relationship = state.strategicRelationships?.[actorId]?.[candidate.id]
  const socialRead = state.strategicThreatReadsByActorId?.[actorId]?.[candidate.id]
  const competition = getCompetitionPerceptionRead(
    candidate.competitionProfile,
    state.competitionSeasonStateByPlayerId?.[candidate.id]
  )
  const evidence = state.dramaSocialMode ? relationship?.knownRomanticRival : undefined
  const confidence = Math.max(0, Math.min(1, evidence?.confidence ?? 0))
  return {
    nomineeId: candidate.id,
    isHuman: candidate.isUser,
    relationship,
    socialRead,
    knownJealousy: {
      contribution: Math.round(44 * confidence),
      partnerId: evidence?.partnerId ?? null,
      evidenceDay: evidence?.evidenceDay ?? null,
      confidence,
      source: evidence?.source ?? null,
    },
    allianceRead: getStrategicAllianceDecisionRead(
      state.strategicAlliances,
      actorId,
      candidate.id,
      relationship
    ),
    threat: getAiThreatScoreFromRead({
      competitionThreatBonus: competition.threatBonus,
      observedSocialThreat: socialRead?.score,
      isCurrentLoh: candidate.id === state.lohId,
      hasLohStatus: candidate.status === 'loh' || candidate.status === 'loh+pos',
      lohWins: candidate.stats?.lohWins ?? 0,
      posWins: candidate.stats?.posWins ?? 0,
      timesNominated: candidate.stats?.timesNominated ?? 0,
    }),
  }
}

function sharedVoteRead(
  state: GameState,
  seed: number,
  campaignTargets: readonly string[] = []
): AiEvictionVoteRead {
  const plan = state.lohNominationPlan
  return {
    week: state.week,
    voterId: 'voter',
    voterIdentity: state.players.find((player) => player.id === 'voter')?.aiGameIdentity,
    gameSeed: seed,
    activePlayerCount: state.players.filter(
      (player) => player.status !== 'evicted' && player.status !== 'jury'
    ).length,
    dramaSocialMode: state.dramaSocialMode === true,
    hasStrategicAlliances: state.strategicAlliances !== undefined,
    executedBackdoorTargetId:
      plan?.week === state.week &&
      plan.lohId === state.lohId &&
      plan.strategy === 'backdoor' &&
      plan.status === 'executed'
        ? plan.targetId
        : null,
    campaignTargets,
    candidates: state.nomineeIds.map((id) =>
      sharedCandidate(state, 'voter', state.players.find((player) => player.id === id)!)
    ),
  }
}

function sharedTieAdapters(state: GameState): StrategicEliminationAdapters<Player> {
  return {
    nomination: (actorId, candidate) =>
      getNominationTargetBreakdownFromRead({
        ...sharedCandidate(state, actorId, candidate),
        hasStrategicAlliances: state.strategicAlliances !== undefined,
        dramaSocialMode: state.dramaSocialMode === true,
        pregnancyBondContribution: 0,
        voxMomentum: 0,
        identityMode: 'classic',
        actorIdentity: state.players.find((player) => player.id === actorId)?.aiGameIdentity,
        candidateIdentity: candidate.aiGameIdentity,
        wasRecentlyTargeted: false,
      }),
    relationshipTags: (actorId, targetId) =>
      state.strategicRelationships?.[actorId]?.[targetId]?.tags ?? [],
    allianceRead: (actorId, targetId) =>
      getStrategicAllianceDecisionRead(
        state.strategicAlliances,
        actorId,
        targetId,
        state.strategicRelationships?.[actorId]?.[targetId]
      ),
  }
}

function sharedTie(
  state: GameState,
  seed: number,
  candidateIds = [...state.nomineeIds],
  selectionCount = 1
) {
  return chooseStrategicEliminationCandidatesFromRead(
    { ...state, dramaSocialMode: state.dramaSocialMode === true },
    'leader',
    candidateIds,
    selectionCount,
    'ordinary_tie',
    seed,
    sharedTieAdapters(state)
  )
}

function eligibleIds(state: GameState): string[] {
  return state.players
    .filter((player) =>
      canCastClassicEvictionVoteFromRead(
        {
          players: state.players,
          nomineeIds: state.nomineeIds,
          leaderRoleIds: state.lohId ? [state.lohId] : [],
        },
        player.id
      )
    )
    .map((player) => player.id)
}

describe('shared eviction decision kernels', () => {
  it.each(ballotGoldens)('preserves $scenario ballot arithmetic at seed $seed', (golden) => {
    const state = fixture(golden.scenario)
    const before = JSON.stringify(state)
    const campaign = golden.scenario === 'backdoor' ? ['human'] : []
    const browser = captureBallot(state, golden.seed, campaign)
    const shared = chooseAiEvictionVoteFromRead(sharedVoteRead(state, golden.seed, campaign))
    expect(browser.chosenId).toBe(golden.chosenId)
    expect(browser.candidates.map((candidate) => [candidate.id, candidate.total])).toEqual(
      golden.scores
    )
    expect(shared.selectedId).toBe(browser.chosenId)
    expect(
      shared.rankedCandidates.map((candidate) => ({
        id: candidate.nomineeId,
        label: candidate.nomineeId,
        total: candidate.score,
        factors: candidate.factors,
      }))
    ).toEqual(browser.candidates)
    expect(JSON.stringify(state)).toBe(before)
  })

  it.each(scenarios)(
    'keeps per-nominee streams independent of candidate ordering for $scenario',
    (scenario) => {
      const read = sharedVoteRead(fixture(scenario), 1337)
      const before = JSON.stringify(read)
      const normal = chooseAiEvictionVoteFromRead(read)
      const reversed = chooseAiEvictionVoteFromRead({
        ...read,
        candidates: [...read.candidates].reverse(),
      })
      expect(reversed).toEqual(normal)
      expect(JSON.stringify(read)).toBe(before)
    }
  )

  it('preserves conditional loyalty/chaos draws and single-candidate fast paths', () => {
    const read = sharedVoteRead(fixture('romance'), 1337)
    const result = chooseAiEvictionVoteFromRead(read)
    const human = result.rankedCandidates.find((candidate) => candidate.nomineeId === 'human')!
    const target = result.rankedCandidates.find((candidate) => candidate.nomineeId === 'target')!
    expect(human).toMatchObject({ backstabRoll: 0.0713315992616117, backstabChance: 0.196 })
    expect(human.factors.chaosDraw).toBe(0.9081136188469827)
    expect(target.factors.chaosDraw).toBe(0.09098106040619314)
    expect(chooseAiEvictionVoteFromRead({ ...read, candidates: [read.candidates[0]] })).toEqual({
      selectedId: 'human',
      rankedCandidates: [],
    })
    expect(chooseAiEvictionVoteFromRead({ ...read, candidates: [] })).toEqual({
      selectedId: undefined,
      rankedCandidates: [],
    })
  })

  it('reads current competition and observed social threat without changing ballot pressure', () => {
    const state = fixture('strained')
    const target = state.players.find((player) => player.id === 'target')!
    target.stats = { lohWins: 2, posWins: 1, timesNominated: 1 }
    target.competitionProfile!.overall = 90
    state.strategicThreatReadsByActorId = {
      voter: {
        target: {
          score: 2.4,
          persuasion: 0.7,
          networkReach: 0.4,
          publicRespect: 0.8,
          juryAppeal: 0.2,
        },
      },
    }
    const browser = captureBallot(state, 17)
    const shared = chooseAiEvictionVoteFromRead(sharedVoteRead(state, 17))
    expect(
      shared.rankedCandidates.map((candidate) => ({
        id: candidate.nomineeId,
        label: candidate.nomineeId,
        total: candidate.score,
        factors: candidate.factors,
      }))
    ).toEqual(browser.candidates)
    const factors = shared.rankedCandidates.find(
      (candidate) => candidate.nomineeId === 'target'
    )!.factors
    expect(factors.socialInfluenceThreat).toBe(19.2)
    expect(factors.observedPersuasion).toBe(0.7)
    expect(Number(factors.threatContribution)).toBeGreaterThan(80)
  })

  it('keeps current plan priority inside the close-score margin and honors stronger protection', () => {
    const state = fixture()
    state.lohSocialPlan = {
      week: 1,
      lohId: 'leader',
      currentTargetId: 'human',
      backupTargetId: null,
      askCountsByPlayerId: {},
    }
    state.players.find((player) => player.id === 'leader')!.aiGameIdentity = undefined
    state.strategicRelationships!.leader.target.affinity = -51
    for (const seed of [1, 2, 17, 1001]) {
      const browser = chooseStrategicEliminationCandidates(
        state,
        'leader',
        [...state.nomineeIds],
        1,
        'ordinary_tie',
        seed
      )
      expect(sharedTie(state, seed)).toEqual(browser)
      expect(browser.selectedIds).toEqual(['human'])
      expect(browser.rankedCandidates.map((candidate) => [candidate.id, candidate.total])).toEqual([
        ['human', 48],
        ['target', 51],
      ])
    }
    state.strategicRelationships!.leader.human.tags = ['safety_promise']
    const protectedChoice = sharedTie(state, 17)
    expect(protectedChoice.selectedIds).toEqual(['target'])
    expect(
      protectedChoice.rankedCandidates.find((candidate) => candidate.id === 'human')!.factors
        .promiseProtection
    ).toBe(-92)
    expect(protectedChoice).toEqual(
      chooseStrategicEliminationCandidates(
        state,
        'leader',
        [...state.nomineeIds],
        1,
        'ordinary_tie',
        17
      )
    )
  })

  it('preserves seeded ties, missing-candidate filtering and public plan-departure wording', () => {
    const state = fixture()
    for (const seed of [1, 17, 1001]) {
      const choice = sharedTie(state, seed)
      expect(choice).toEqual(
        chooseStrategicEliminationCandidates(
          state,
          'leader',
          [...state.nomineeIds],
          1,
          'ordinary_tie',
          seed
        )
      )
      expect(choice.selectedIds).toEqual(['target'])
      expect(choice.rankedCandidates.map((candidate) => candidate.total)).toEqual([2, 2])
    }
    expect(sharedTie(state, 17, ['missing', 'target'], 5).selectedIds).toEqual(['target'])
    expect(sharedTie(state, 17, [], 1)).toEqual({
      selectedIds: [],
      rankedCandidates: [],
      publicRationale: null,
    })
    state.lohSocialPlan = {
      week: 1,
      lohId: 'leader',
      currentTargetId: 'human',
      backupTargetId: null,
      askCountsByPlayerId: {},
      disclosedTargetByPlayerId: { human: 'human' },
      disclosureOutcomeByPlayerId: { human: 'truthful' },
    }
    state.strategicRelationships!.leader.target = { affinity: -30, tags: ['betrayal'] }
    const choice = sharedTie(state, 17)
    expect(choice).toEqual(
      chooseStrategicEliminationCandidates(
        state,
        'leader',
        [...state.nomineeIds],
        1,
        'ordinary_tie',
        17
      )
    )
    expect(choice.selectedIds).toEqual(['target'])
    expect(choice.publicRationale).toBe(
      'leader changed the earlier call from human to target after reassessing the live nominees.'
    )
  })

  it('keeps eight ordinary active actors at five legal ballots, so that profile cannot tie', () => {
    const state = fixture()
    expect(eligibleIds(state)).toEqual(['voter', 'holder', 'ally', 'other', 'extra'])
    expect(eligibleIds(state)).toEqual(
      state.players
        .filter((player) => canCastClassicEvictionVote(state, player.id))
        .map((player) => player.id)
    )
    expect(getClassicEvictionTieBreakerIdFromRead(state)).toBe('leader')
    expect(getClassicEvictionTieBreakerId(state)).toBe('leader')
    for (let mask = 0; mask < 32; mask++) {
      const votes = Object.fromEntries(
        eligibleIds(state).map((id, index) => [
          id,
          (mask & (1 << index)) === 0 ? 'human' : 'target',
        ])
      )
      const tally = tallyClassicEvictionVotesFromRead({
        nomineeIds: state.nomineeIds,
        votes,
        eligibleVoterIds: eligibleIds(state),
      })
      expect(getLeadingEvictionNomineeIdsFromRead(state.nomineeIds, tally.voteCounts)).toHaveLength(
        1
      )
    }
  })

  it('uses a legal complete four-ballot tie only in a separate seven-active-player fixture', () => {
    const state = fixture()
    state.players.find((player) => player.id === 'extra')!.status = 'evicted'
    state.votes = { voter: 'human', holder: 'target', ally: 'human', other: 'target' }
    expect(Object.keys(state.votes)).toEqual(eligibleIds(state))
    const result = gameReducer(state, advance())
    expect(result.phase).toBe('eviction_results')
    expect(result.voteResults).toEqual({ human: 2, target: 2 })
    expect(result.pendingEviction?.evictionMessage).toContain('breaks the tie')
    const decisionSeed = (advanceClassicGameSeed(state.seed) ^ 0xdeadbeef) >>> 0
    expect(result.pendingEviction?.evicteeId).toBe(sharedTie(state, decisionSeed).selectedIds[0])
    const humanState = {
      ...state,
      players: state.players.map((player) => ({ ...player, isUser: player.id === 'leader' })),
    }
    const humanTie = gameReducer(humanState, advance())
    expect(humanTie.awaitingTieBreak).toBe(true)
    expect(humanTie.tiedNomineeIds).toEqual(['human', 'target'])
    expect(humanTie.pendingEviction).toBeNull()
  })

  it('filters ineligible and stale ballots while preserving legal synthetic keys and nominee order', () => {
    const state = fixture()
    state.players.find((player) => player.id === 'extra')!.status = 'jury'
    const votes = {
      voter: 'human',
      holder: 'target',
      voter__dv2: 'human',
      holder__bellaWill: 'target',
      voter__storeExtraVote: 'human',
      leader: 'human',
      human: 'target',
      extra: 'human',
      missing: 'target',
      ally: 'not-nominated',
    }
    const tally = tallyClassicEvictionVotesFromRead({
      nomineeIds: ['target', 'human'],
      votes,
      eligibleVoterIds: eligibleIds(state),
    })
    expect(tally).toEqual({
      voteCounts: { target: 2, human: 3 },
      validVotesByVoterId: {
        voter: 'human',
        holder: 'target',
        voter__dv2: 'human',
        holder__bellaWill: 'target',
        voter__storeExtraVote: 'human',
      },
    })
    expect(Object.keys(tally.voteCounts)).toEqual(['target', 'human'])
    expect(
      getLeadingEvictionNomineeIdsFromRead(['target', 'human'], { target: 2, human: 2 })
    ).toEqual(['target', 'human'])
    const browser = gameReducer({ ...state, votes }, advance())
    expect(browser.votes).toEqual(tally.validVotesByVoterId)
    expect(browser.voteResults).toEqual(tally.voteCounts)
  })

  it('retains existing tie-authority exceptions without granting an ordinary nominee a ballot', () => {
    const state = fixture()
    state.nomineeIds = ['leader', 'target']
    expect(
      canCastClassicEvictionVoteFromRead(
        { players: state.players, nomineeIds: state.nomineeIds, leaderRoleIds: ['leader'] },
        'leader'
      )
    ).toBe(false)
    expect(getClassicEvictionTieBreakerIdFromRead(state)).toBe('holder')
    expect(getClassicEvictionTieBreakerIdFromRead(state)).toBe(
      getClassicEvictionTieBreakerId(state)
    )
    state.coLohIds = ['leader', 'ally']
    expect(getClassicEvictionTieBreakerIdFromRead(state)).toBe('holder')
    state.players.find((player) => player.id === 'holder')!.status = 'evicted'
    expect(getClassicEvictionTieBreakerIdFromRead(state)).toBeNull()
    state.doubleEviction = { ...state.doubleEviction!, weekActive: true }
    state.publicModeEnabled = true
    expect(getClassicEvictionTieBreakerIdFromRead(state)).toBeNull()
  })
})

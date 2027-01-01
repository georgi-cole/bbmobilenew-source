import { describe, expect, it } from 'vitest'
import gameReducer, {
  advance,
  getNominationTargetScore,
  getEligibleReplacementNominees,
  getSafetyRelationshipScore,
  getStrategicReplacementNomineeBreakdown,
  pickStrategicReplacementNominee,
} from '../gameSlice'
import { mulberry32 } from '../rng'
import { advanceClassicGameSeed } from '../classicNominationEntry'
import { getCompetitionPerceptionRead } from '../../ai/competition/competitionPerception'
import { getStrategicAllianceDecisionRead } from '../../ai/competition/allianceMinigameStrategy'
import {
  getAiThreatScoreFromRead,
  getNominationTargetBreakdownFromRead,
} from '../../ai/nominationScoring'
import {
  decideAiSafetyUseFromRead,
  getCurrentLohSafetyAdviceFromRead,
  getRecordedSafetySaveChoices,
  getSafetyRelationshipBreakdownFromRead,
  pickSafetySaveTargetFromRead,
} from '../../ai/safetyDecision'
import {
  getStrategicReplacementNomineeBreakdownFromRead,
  pickStrategicReplacementNomineeFromRead,
  selectOrdinarySafetyReplacementCandidates,
} from '../../ai/safetyReplacement'
import {
  canonicalSocialPlanFromRead,
  getLohSafetyPitchFromRead,
  resolveLohSafetyReplacementFromRead,
} from '../../ai/lohSafetyIntent'
import { withLohNominationPlanning } from '../lohNominationPlanning'
import { recordSocialCeremony } from '../../social/ceremonyRecorder'
import socialReducer from '../../social/socialSlice'
import type { GameState, Player } from '../../types'

function fixture(seed = 17): GameState {
  const initial = gameReducer(undefined, { type: 'test/init' })
  const ids = ['loh', 'holder', 'ally', 'rival', 'backup', 'pawn', 'human', 'bella']
  const players = ids.map((id, index) => ({
    id,
    name: id,
    avatar: 'x',
    isUser: id === 'human',
    status:
      id === 'loh'
        ? 'loh'
        : id === 'holder'
          ? 'pos'
          : ['ally', 'rival'].includes(id)
            ? 'nominated'
            : 'active',
    stats: {
      lohWins: id === 'loh' ? 1 : 0,
      posWins: id === 'holder' ? 1 : 0,
      timesNominated: ['ally', 'rival'].includes(id) ? 1 : 0,
    },
    competitionProfile: {
      overall: 35 + index * 6,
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
  return {
    ...initial,
    gameId: 'live-safety-kernel',
    seed,
    week: 1,
    phase: 'pos_ceremony',
    mode: 'classic',
    players,
    lohId: 'loh',
    posWinnerId: 'holder',
    nomineeIds: ['rival', 'ally'],
    povSavedId: null,
    povProtectedIds: [],
    replacementNomineeIds: [],
    awaitingPovDecision: false,
    awaitingPovSaveTarget: false,
    replacementNeeded: false,
    aiReplacementStep: 0,
    aiReplacementWaiting: false,
    awaitingNominations: false,
    publicModeEnabled: false,
    weekendsEnabledForSeason: false,
    dramaSocialMode: true,
    lohSafetyAdvice: null,
    specialVeto: undefined,
    depressionShock: undefined,
    strategicRelationships: {
      holder: {
        ally: { affinity: 70, tags: ['alliance', 'safety_promise'] },
        rival: { affinity: -45, tags: ['target', 'rivalry'] },
        loh: { affinity: 50, tags: ['alliance'] },
        backup: { affinity: -30, tags: ['betrayal'] },
      },
      loh: {
        ally: { affinity: 65, tags: ['alliance'] },
        rival: { affinity: -45, tags: ['target'] },
        backup: { affinity: -10, tags: [] },
      },
    },
    nominationDecisionReasons: {},
    strategicAlliances: [],
    strategicThreatReadsByActorId: {},
    lastWeekNominationRecord: null,
    lohNominationPlan: {
      week: 1,
      lohId: 'loh',
      targetId: 'rival',
      backupTargetId: 'backup',
      replacementTargetId: 'backup',
      pawnIds: ['ally'],
      initialNomineeIds: ['rival', 'ally'],
      strategy: 'direct',
      status: 'initial_block_set',
      selectionBasis: 'strategy',
      targetScore: 100,
      backdoorChance: 0,
    },
    lohSocialPlan: {
      week: 1,
      lohId: 'loh',
      currentTargetId: 'rival',
      backupTargetId: 'backup',
      askCountsByPlayerId: {},
    },
    tvFeed: [],
    broadcastQueue: [],
    activeBroadcastEventId: null,
    pendingMinigame: null,
    missionPowers: {},
    pendingForcedShock: null,
    storeNominationProtections: [],
    ...(initial.bellaWill
      ? { bellaWill: { ...initial.bellaWill, active: false, inherited: false } }
      : {}),
  } as GameState
}

/** Independently construct the restricted adapter reads, retaining actor-visible evidence. */
function sharedReads(state: GameState, actorId: string, candidate: Player) {
  const relationship = state.strategicRelationships?.[actorId]?.[candidate.id]
  const socialRead = state.strategicThreatReadsByActorId?.[actorId]?.[candidate.id]
  const competitionRead = getCompetitionPerceptionRead(
    candidate.competitionProfile,
    state.competitionSeasonStateByPlayerId?.[candidate.id]
  )
  const evidence = state.dramaSocialMode ? relationship?.knownRomanticRival : undefined
  const confidence = evidence ? Math.max(0, Math.min(1, evidence.confidence)) : 0
  const knownJealousy = {
    contribution: Math.round(44 * confidence),
    partnerId: evidence?.partnerId ?? null,
    evidenceDay: evidence?.evidenceDay ?? null,
    confidence,
    source: evidence?.source ?? null,
  }
  return {
    relationship,
    socialRead,
    competitionRead,
    knownJealousy,
    allianceRead: getStrategicAllianceDecisionRead(
      state.strategicAlliances,
      actorId,
      candidate.id,
      relationship
    ),
    hasStrategicAlliances: state.strategicAlliances !== undefined,
    dramaSocialMode: state.dramaSocialMode === true,
    threat: getAiThreatScoreFromRead({
      competitionThreatBonus: competitionRead.threatBonus,
      observedSocialThreat: socialRead?.score,
      isCurrentLoh: candidate.id === state.lohId,
      hasLohStatus: candidate.status === 'loh' || candidate.status === 'loh+pos',
      lohWins: candidate.stats?.lohWins ?? 0,
      posWins: candidate.stats?.posWins ?? 0,
      timesNominated: candidate.stats?.timesNominated ?? 0,
    }),
  }
}

function sharedSafety(state: GameState, holderId: string, candidate: Player) {
  return getSafetyRelationshipBreakdownFromRead({
    ...sharedReads(state, holderId, candidate),
    holderIdentity: state.players.find((player) => player.id === holderId)?.aiGameIdentity,
    isBella: candidate.id === 'bella',
  })
}

function sharedReplacement(state: GameState, lohId: string, candidate: Player, randomDraw: number) {
  const reads = sharedReads(state, lohId, candidate)
  const nomination = getNominationTargetBreakdownFromRead({
    ...reads,
    pregnancyBondContribution: 0,
    voxMomentum: 0,
    identityMode: 'classic',
    actorIdentity: state.players.find((player) => player.id === lohId)?.aiGameIdentity,
    candidateIdentity: candidate.aiGameIdentity,
    wasRecentlyTargeted: false,
  })
  const socialPlan =
    state.lohSocialPlan?.week === state.week && state.lohSocialPlan.lohId === lohId
      ? state.lohSocialPlan
      : null
  return getStrategicReplacementNomineeBreakdownFromRead({
    nomination,
    relationshipTags: reads.relationship?.tags ?? [],
    allianceRead: reads.allianceRead,
    isLohDecision: lohId === state.lohId,
    nominationPlan: state.lohNominationPlan,
    canonicalSocialBackupId: socialPlan?.backupTargetId,
    candidateId: candidate.id,
    randomDraw,
  })
}

function sharedEligible(state: GameState, nomineeIds = state.nomineeIds) {
  return selectOrdinarySafetyReplacementCandidates({
    players: state.players,
    lohId: state.lohId,
    holderId: state.posWinnerId,
    nomineeIds,
    savedId: state.povSavedId,
    protectedIds: state.povProtectedIds,
  })
}

// Fixed outputs captured from the browser helpers before their extraction.
const BEFORE_EXTRACTION = {
  safetyScores: [
    ['loh', 80.5],
    ['holder', -13.8],
    ['ally', 232],
    ['rival', -86.41499999999999],
    ['backup', -171.665],
    ['pawn', -7.875],
    ['human', -10.125],
    ['bella', 5.625],
  ],
  legacyScores: [
    ['loh', 95.5],
    ['holder', -13.8],
    ['ally', 147],
    ['rival', -41.415],
    ['backup', -66.66499999999999],
    ['pawn', -7.875],
    ['human', -10.125],
    ['bella', 5.625],
  ],
  replacementScores: [
    {
      id: 'backup',
      total: 102.5,
      factors: {
        threatContribution: 7.5,
        socialInfluenceThreat: 0,
        observedPersuasion: 0,
        observedNetworkReach: 0,
        publicStrategicRespect: 0,
        estimatedTribunalAppeal: 0,
        affinityPenalty: 10,
        tags: 'none',
        knownRomanticRivalJealousy: 0,
        knownPregnancyBond: 0,
        jealousyPartnerId: null,
        jealousyEvidenceDay: null,
        jealousyEvidenceConfidence: 0,
        jealousyEvidenceSource: null,
        realityAlliancePlanPressure: 0,
        realityAllianceProtection: 0,
        voxMomentum: 0,
        personalityTargetBias: 4,
        total: 102.5,
        canonicalBackupPressure: 78,
        hiddenAmbushPressure: 0,
        explicitProtectionPenalty: 0,
        competingAlliancePressure: 0,
        ambushIntentPressure: 0,
        boundedVariation: 3,
      },
    },
    {
      id: 'pawn',
      total: 15.5,
      factors: {
        threatContribution: 10.5,
        socialInfluenceThreat: 0,
        observedPersuasion: 0,
        observedNetworkReach: 0,
        publicStrategicRespect: 0,
        estimatedTribunalAppeal: 0,
        affinityPenalty: -0,
        tags: 'none',
        knownRomanticRivalJealousy: 0,
        knownPregnancyBond: 0,
        jealousyPartnerId: null,
        jealousyEvidenceDay: null,
        jealousyEvidenceConfidence: 0,
        jealousyEvidenceSource: null,
        realityAlliancePlanPressure: 0,
        realityAllianceProtection: 0,
        voxMomentum: 0,
        personalityTargetBias: 2,
        total: 15.5,
        canonicalBackupPressure: 0,
        hiddenAmbushPressure: 0,
        explicitProtectionPenalty: 0,
        competingAlliancePressure: 0,
        ambushIntentPressure: 0,
        boundedVariation: 3,
      },
    },
    {
      id: 'human',
      total: 18.5,
      factors: {
        threatContribution: 13.5,
        socialInfluenceThreat: 0,
        observedPersuasion: 0,
        observedNetworkReach: 0,
        publicStrategicRespect: 0,
        estimatedTribunalAppeal: 0,
        affinityPenalty: -0,
        tags: 'none',
        knownRomanticRivalJealousy: 0,
        knownPregnancyBond: 0,
        jealousyPartnerId: null,
        jealousyEvidenceDay: null,
        jealousyEvidenceConfidence: 0,
        jealousyEvidenceSource: null,
        realityAlliancePlanPressure: 0,
        realityAllianceProtection: 0,
        voxMomentum: 0,
        personalityTargetBias: 2,
        total: 18.5,
        canonicalBackupPressure: 0,
        hiddenAmbushPressure: 0,
        explicitProtectionPenalty: 0,
        competingAlliancePressure: 0,
        ambushIntentPressure: 0,
        boundedVariation: 3,
      },
    },
    {
      id: 'bella',
      total: 21.5,
      factors: {
        threatContribution: 16.5,
        socialInfluenceThreat: 0,
        observedPersuasion: 0,
        observedNetworkReach: 0,
        publicStrategicRespect: 0,
        estimatedTribunalAppeal: 0,
        affinityPenalty: -0,
        tags: 'none',
        knownRomanticRivalJealousy: 0,
        knownPregnancyBond: 0,
        jealousyPartnerId: null,
        jealousyEvidenceDay: null,
        jealousyEvidenceConfidence: 0,
        jealousyEvidenceSource: null,
        realityAlliancePlanPressure: 0,
        realityAllianceProtection: 0,
        voxMomentum: 0,
        personalityTargetBias: 2,
        total: 21.5,
        canonicalBackupPressure: 0,
        hiddenAmbushPressure: 0,
        explicitProtectionPenalty: 0,
        competingAlliancePressure: 0,
        ambushIntentPressure: 0,
        boundedVariation: 3,
      },
    },
  ],
  selected: 'backup',
  draws: [
    0.6722561160568148, 0.8359460374340415, 0.7496604530606419, 0.04891713825054467,
    0.41673933155834675,
  ],
  decisions: [
    {
      seed: 0,
      nextSeed: 1144304738,
      phase: 'pos_ceremony_results',
      savedId: 'ally',
      block: ['rival'],
      step: 1,
      texts: ['holder used the Power of Safety on ally. ⚡'],
    },
    {
      seed: 1,
      nextSeed: 2693262067,
      phase: 'pos_ceremony_results',
      savedId: 'ally',
      block: ['rival'],
      step: 1,
      texts: ['holder used the Power of Safety on ally. ⚡'],
    },
    {
      seed: 17,
      nextSeed: 2908338376,
      phase: 'pos_ceremony_results',
      savedId: 'ally',
      block: ['rival'],
      step: 1,
      texts: ['holder used the Power of Safety on ally. ⚡'],
    },
    {
      seed: 42,
      nextSeed: 2581720956,
      phase: 'pos_ceremony_results',
      savedId: 'ally',
      block: ['rival'],
      step: 1,
      texts: ['holder used the Power of Safety on ally. ⚡'],
    },
    {
      seed: 99,
      nextSeed: 1118692146,
      phase: 'pos_ceremony_results',
      savedId: 'ally',
      block: ['rival'],
      step: 1,
      texts: ['holder used the Power of Safety on ally. ⚡'],
    },
    {
      seed: 4294967295,
      nextSeed: 3850105811,
      phase: 'pos_ceremony_results',
      savedId: null,
      block: ['rival', 'ally'],
      step: 0,
      texts: ['holder has decided not to use the Power of Safety. ⚡'],
    },
  ],
}

describe('shared Safety decision kernels', () => {
  it('preserves pre-extraction scores, seeded decisions, replacement draws and broadcasts', () => {
    const state = fixture()
    const legacy = fixture()
    legacy.dramaSocialMode = false
    const score = (game: GameState) =>
      game.players.map((candidate) => [
        candidate.id,
        getSafetyRelationshipScore(game, 'holder', candidate),
      ])
    const replacementState = fixture()
    replacementState.nomineeIds = ['rival']
    replacementState.povSavedId = 'ally'
    replacementState.povProtectedIds = ['ally']
    const eligible = getEligibleReplacementNominees(replacementState)
    const draws: number[] = []
    const rng = mulberry32(31)
    const selected = pickStrategicReplacementNominee(replacementState, 'loh', eligible, () => {
      const draw = rng()
      draws.push(draw)
      return draw
    })
    expect({
      safetyScores: score(state),
      legacyScores: score(legacy),
      replacementScores: eligible.map((candidate) => ({
        id: candidate.id,
        ...getStrategicReplacementNomineeBreakdown(replacementState, 'loh', candidate, 0.5),
      })),
      selected: selected?.id,
      draws,
      decisions: [0, 1, 17, 42, 99, 0xffffffff].map((seed) => {
        const next = gameReducer(fixture(seed), advance())
        return {
          seed,
          nextSeed: next.seed,
          phase: next.phase,
          savedId: next.povSavedId,
          block: next.nomineeIds,
          step: next.aiReplacementStep,
          texts: next.tvFeed.map((event) => event.text),
        }
      }),
    }).toEqual(BEFORE_EXTRACTION)
    expect(eligible.map((candidate) => candidate.id)).toEqual(['backup', 'pawn', 'human', 'bella'])
  })

  it('matches browser scores through independent actor reads, formal alliances and jealousy evidence', () => {
    for (const variant of ['reality', 'legacy', 'jealousy', 'formal'] as const) {
      const state = fixture()
      if (variant === 'legacy') state.dramaSocialMode = false
      if (variant === 'jealousy')
        state.strategicRelationships!.holder.ally.knownRomanticRival = {
          partnerId: 'human',
          evidenceDay: 1,
          confidence: 0.75,
          source: 'witnessed',
        }
      if (variant === 'formal')
        state.strategicAlliances = [
          {
            id: 'pact',
            status: 'ACTIVE',
            memberIds: ['holder', 'loh', 'ally'],
            leaderIds: ['holder', 'loh'],
            cohesion: 0.8,
            fractureRisk: 0.1,
            currentTargetIds: ['rival'],
            fallbackTargetIds: ['backup'],
            memberCommitment: { holder: 0.85, loh: 0.7 },
            memberPerceivedStatus: { holder: 'CORE', loh: 'CORE', ally: 'REGULAR' },
            memberPlanBeliefs: {},
            infiltratorIds: [],
          },
        ]
      for (const candidate of state.players) {
        expect(sharedSafety(state, 'holder', candidate).total).toBe(
          getSafetyRelationshipScore(state, 'holder', candidate)
        )
        expect(sharedReplacement(state, 'loh', candidate, 0.7)).toEqual(
          getStrategicReplacementNomineeBreakdown(state, 'loh', candidate, 0.7)
        )
      }
    }
  })

  it('matches ordinary ceremony use and save choices without consuming the save RNG for the use roll', () => {
    for (const seed of [0, 1, 17, 42, 99, 0xffffffff]) {
      const before = fixture(seed)
      const next = gameReducer(before, advance())
      const state = {
        ...before,
        seed: advanceClassicGameSeed(seed),
        phase: 'pos_ceremony_results' as const,
      }
      const nominees = state.players.filter((player) => state.nomineeIds.includes(player.id))
      expect(nominees.map((player) => player.id)).toEqual(['ally', 'rival'])
      const eligible = sharedEligible(state)
      const decision = decideAiSafetyUseFromRead(
        {
          seed: state.seed,
          week: state.week,
          lohId: state.lohId,
          holderId: state.posWinnerId,
          nomineeIds: nominees.map((player) => player.id),
          eligibleReplacementIds: eligible.map((player) => player.id),
          voxPopuliActive: false,
          hasBellaNominee: false,
          lohSafetyAdvice: state.lohSafetyAdvice,
        },
        {
          safetyScore: (id) =>
            sharedSafety(state, 'holder', state.players.find((player) => player.id === id)!).total,
          nominationScore: (id) =>
            getNominationTargetScore(
              state,
              'holder',
              state.players.find((player) => player.id === id)!
            ),
          relationship: (id) => state.strategicRelationships?.holder[id],
        }
      )
      let draws = 0
      const rng = mulberry32(state.seed)
      const choice = decision.usePower
        ? pickSafetySaveTargetFromRead(
            { nominees, advice: null },
            () => {
              draws += 1
              return rng()
            },
            (nominee) => sharedSafety(state, 'holder', nominee)
          )
        : null
      expect(next.povSavedId).toBe(choice?.chosen?.id ?? null)
      const actualSave = getRecordedSafetySaveChoices(
        next,
        'holder',
        next.povProtectedIds ?? [],
        next.week
      )
      expect(actualSave).toEqual(
        choice?.chosen ? [{ targetId: choice.chosen.id, reason: choice.reason }] : []
      )
      if (choice?.chosen) expect(choice.reason).toBeTruthy()
      expect(getRecordedSafetySaveChoices(next, 'rival', ['ally'], next.week)).toEqual([])
      expect(getRecordedSafetySaveChoices(next, 'holder', ['ally'], next.week + 1)).toEqual([])
      expect(draws).toBe(decision.usePower ? 1 : 0)
      expect(next.seed).toBe(state.seed)
    }
  })

  it('distinguishes why an NPC saved the winner of the scoring decision without revealing private numbers', () => {
    const nominees = [{ id: 'ivy' }, { id: 'dex' }]
    const pick = (ivy: Record<string, number>, dex: Record<string, number>) =>
      pickSafetySaveTargetFromRead(
        { nominees, advice: null },
        () => 0,
        ({ id }) => {
          const factors = id === 'ivy' ? ivy : dex
          return { total: Object.values(factors).reduce((sum, value) => sum + value, 0), factors }
        }
      )
    expect(pick({ affinity: 70, alliance: 15 }, { affinity: 20, alliance: 20 })).toMatchObject({
      chosen: { id: 'ivy' },
      reason: 'personal_connection',
    })
    expect(pick({ safetyPromise: 80, affinity: -20 }, { affinity: 25 })).toMatchObject({
      chosen: { id: 'ivy' },
      reason: 'protection_commitment',
    })
    expect(pick({ threatPenalty: -15 }, { threatPenalty: -60 })).toMatchObject({
      chosen: { id: 'ivy' },
      reason: 'lower_threat',
    })
    expect(pick({ affinity: 40 }, { alliance: 40 }).reason).toBe('close_call')
  })

  it('carries the real reducer choice into the matching ceremony and leaves legacy outcomes un-attributed', () => {
    const game = [0, 1, 17, 42, 99]
      .map((seed) => gameReducer(fixture(seed), advance()))
      .find((candidate) => candidate.povSavedId === 'ally')!
    expect(game?.safetySaveChoices).toHaveLength(1)

    function record(snapshot: GameState, actorId: string, targetId: string) {
      let social = socialReducer(undefined, { type: 'test/init' })
      recordSocialCeremony(
        {
          getState: () => ({ game: snapshot, social }),
          dispatch: (action) => (social = socialReducer(social, action)),
        },
        'SAFETY_USED',
        { actorId, targetIds: [targetId] }
      )
      return social.reality.events.find((event) => event.type === 'CEREMONY_SAFETY_USED')!
    }

    const actualChoice = getRecordedSafetySaveChoices(game, 'holder', ['ally'], game.week)
    expect(record(game, 'holder', 'ally')?.safetySaveChoices).toEqual(actualChoice)
    expect(record(game, 'loh', 'ally')?.safetySaveChoices).toBeUndefined()
    expect(record(game, 'holder', 'rival')?.safetySaveChoices).toBeUndefined()
    const legacy = record({ ...game, safetySaveChoices: undefined }, 'holder', 'ally')
    expect(legacy?.targetIds).toEqual(['ally'])
    expect(legacy.safetySaveChoices).toBeUndefined()
  })

  it('preserves ordinary eligibility and complete replacement draw order', () => {
    const state = fixture()
    state.nomineeIds = ['rival']
    state.povSavedId = 'ally'
    state.povProtectedIds = ['ally', 'human']
    const eligible = sharedEligible(state)
    expect(eligible.map((candidate) => candidate.id)).toEqual(['backup', 'pawn', 'bella'])
    expect(eligible).toEqual(getEligibleReplacementNominees(state))
    const browserDraws: number[] = []
    const sharedDraws: number[] = []
    const a = mulberry32(31)
    const b = mulberry32(31)
    const browser = pickStrategicReplacementNominee(state, 'loh', eligible, () => {
      const draw = a()
      browserDraws.push(draw)
      return draw
    })
    const shared = pickStrategicReplacementNomineeFromRead(
      eligible,
      () => {
        const draw = b()
        sharedDraws.push(draw)
        return draw
      },
      (candidate, draw) => sharedReplacement(state, 'loh', candidate, draw)
    )
    expect(shared.chosen?.id).toBe(browser?.id)
    expect(sharedDraws).toEqual(browserDraws)
    expect(sharedDraws).toHaveLength(eligible.length + 1)
    expect(state.currentWeekNominationRecord).toBeNull()
  })

  it('accepts only current advice and retains the named-target score bonus', () => {
    const advice = {
      week: 1,
      lohId: 'loh',
      holderId: 'holder',
      advice: 'use' as const,
      targetId: 'rival',
      source: 'human_loh' as const,
    }
    const context = {
      week: 1,
      lohId: 'loh',
      holderId: 'holder',
      nomineeIds: ['ally', 'rival'],
      lohSafetyAdvice: advice,
    }
    expect(getCurrentLohSafetyAdviceFromRead(context)).toEqual(advice)
    expect(getCurrentLohSafetyAdviceFromRead({ ...context, week: 2 })).toBeNull()
    expect(getCurrentLohSafetyAdviceFromRead({ ...context, nomineeIds: ['ally'] })).toBeNull()
    const saved = pickSafetySaveTargetFromRead(
      { nominees: [{ id: 'ally' }, { id: 'rival' }], advice },
      () => 0,
      () => ({ total: 10, factors: { total: 10 } })
    )
    expect(saved.chosen?.id).toBe('rival')
    expect(saved.scored[1]).toMatchObject({
      score: 22,
      factors: { lohRecommendation: 12, total: 22 },
    })
  })

  it('preserves private Ambush advice and final replacement intent before ceremony effects', () => {
    const before = fixture()
    before.phase = 'pos_comp'
    before.lohNominationPlan = {
      ...before.lohNominationPlan!,
      strategy: 'backdoor',
      targetId: 'backup',
      backupTargetId: 'human',
      replacementTargetId: null,
    }
    const wrappedPitch = withLohNominationPlanning(
      (state) => ({ ...(state ?? before), phase: 'pos_results' }),
      getNominationTargetScore
    )
    const pitched = wrappedPitch(before, { type: 'test/finish-pos' })
    const advice = getLohSafetyPitchFromRead({
      previousPhase: before.phase,
      phase: 'pos_results',
      week: 1,
      lohId: 'loh',
      holderId: 'holder',
      players: before.players,
      nomineeIds: before.nomineeIds,
      plan: before.lohNominationPlan,
      specialVetoActive: false,
      currentAdvice: null,
      targetEligible: true,
    })
    expect(pitched.lohSafetyAdvice).toEqual(advice)
    expect(advice).toEqual({
      week: 1,
      lohId: 'loh',
      holderId: 'holder',
      advice: 'use',
      source: 'ai_ambush_pitch',
    })
    expect(canonicalSocialPlanFromRead(before, before.lohNominationPlan).backupTargetId).toBe(
      'backup'
    )
    for (const protectedTarget of [false, true]) {
      const previous = structuredClone(pitched)
      previous.phase = 'pos_ceremony_results'
      previous.nomineeIds = ['rival']
      previous.povSavedId = 'ally'
      previous.povProtectedIds = protectedTarget ? ['ally', 'backup'] : ['ally']
      const afterBase = structuredClone(previous)
      afterBase.nomineeIds.push('pawn')
      afterBase.replacementNomineeIds = ['pawn']
      afterBase.players.find((player) => player.id === 'pawn')!.status = 'nominated'
      afterBase.players.find((player) => player.id === 'pawn')!.stats!.timesNominated = 1
      const intent = resolveLohSafetyReplacementFromRead(
        {
          week: 1,
          lohId: 'loh',
          phase: 'pos_ceremony_results',
          plan: previous.lohNominationPlan,
          missionBackupOverride: false,
          specialVetoActive: false,
          savedId: 'ally',
          holderId: 'holder',
          nomineeIds: afterBase.nomineeIds,
          previousNomineeIds: previous.nomineeIds,
          replacementIds: ['pawn'],
          previousReplacementIds: [],
          protectedIds: previous.povProtectedIds,
        },
        {
          isEligible: (id, block) =>
            sharedEligible(afterBase, [...block]).some((player) => player.id === id),
          isStoreProtected: () => false,
        }
      )
      const wrapped = withLohNominationPlanning(() => afterBase, getNominationTargetScore)
      const result = wrapped(previous, { type: 'test/replace' })
      const expectedId = protectedTarget ? 'human' : 'backup'
      expect(intent?.replacementId).toBe(expectedId)
      expect(result.nomineeIds).toEqual(['rival', expectedId])
      expect(result.lohNominationPlan).toEqual(intent?.plan)
      expect(result.lohNominationPlan?.status).toBe(protectedTarget ? 'compromised' : 'executed')
      expect(result.players.find((player) => player.id === 'pawn')!.stats!.timesNominated).toBe(0)
      expect(result.players.find((player) => player.id === expectedId)!.stats!.timesNominated).toBe(
        1
      )
      expect(result.lohSocialPlan).toEqual(canonicalSocialPlanFromRead(result, intent!.plan))
    }
  })
})

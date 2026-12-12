import { assignAiGameIdentities, type AiGameIdentity } from '../../src/ai/aiGameIdentity'
import { getStrategicAllianceDecisionRead } from '../../src/ai/competition/allianceMinigameStrategy'
import { getCompetitionPerceptionRead } from '../../src/ai/competition/competitionPerception'
import type {
  CompetitionSeasonState,
  CompetitionSkillProfile,
} from '../../src/ai/competition/types'
import {
  buildLohNominationPlanFromRead,
  type LohNominationPlan,
} from '../../src/ai/lohNominationPlan'
import {
  getAiThreatScoreFromRead,
  getNominationTargetBreakdownFromRead,
} from '../../src/ai/nominationScoring'
import {
  LIVE_AUTHORITY_SCHEMA,
  LIVE_SPIKE_RULES_REVISION,
  type LiveAuthoritySnapshot,
} from '../../src/live/authority'
import { advanceAllianceRequests } from '../../src/social/reality/allianceManagement'
import { recordRealityCeremonyOutcome } from '../../src/social/reality/ceremonies'
import { getRealityModeAdapter } from '../../src/social/reality/modeAdapters'
import { buildKnownRomanticRivalEvidence } from '../../src/social/reality/knownRomanticRivalEvidence'
import { projectRealityRelationshipsIntoLegacy } from '../../src/social/reality/legacyRelationshipProjection'
import { createRealityAlliance } from '../../src/social/reality/relationshipForms'
import { createInitialRealityDomainState } from '../../src/social/reality/state'
import { createInitialRealitySimulationState } from '../../src/social/realitySimulation'
import { getCanonicalRelationshipTags } from '../../src/social/relationshipSemantics'
import { resolveStrategicModeContext } from '../../src/social/strategicModeContext'
import { buildStrategicThreatSnapshot } from '../../src/social/strategicThreat'
import type { RelationshipsMap } from '../../src/social/types'
import type { Phase } from '../../src/types/gameLifecycle'
import type { PlayerStatus } from '../../src/types/playerStatus'
import {
  advanceClassicGameSeed,
  planClassicNominationEntry,
} from '../../src/store/classicNominationEntry'

export const LIVE_NOMINATION_SCHEMA = 'live-classic-nominations/1' as const
export const LIVE_NOMINATION_PROFILE = 'classic-day1-paused-schedulers/1' as const
const safeId = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}$/
type NominationPhase = 'social_1' | 'nominations' | 'nomination_results'

/** A deliberately bounded, freshly provisioned Classic profile; never a save importer. */
export interface LiveNominationPlayer {
  id: string
  name: string
  isUser: boolean
  status: 'active' | 'loh' | 'nominated'
  stats: {
    lohWins: number
    posWins: number
    timesNominated: number
    gamePRs?: Record<string, number>
  }
  aiGameIdentity?: AiGameIdentity
  competitionProfile?: CompetitionSkillProfile
  competitionSeason?: CompetitionSeasonState
}

export interface LiveNominationBroadcast {
  id: string
  text: string
  type: 'game'
  phase: 'nominations' | 'nomination_results'
  templateId: 'nominations.preparing' | 'nominations.choose' | 'nominations.locked'
  resolved?: boolean
}

export interface LiveNominationState {
  schema: typeof LIVE_NOMINATION_SCHEMA
  profile: typeof LIVE_NOMINATION_PROFILE
  gameId: string
  week: 1
  phase: NominationPhase
  seed: number
  lohId: string
  players: LiveNominationPlayer[]
  nomineeIds: string[]
  awaitingNominations: boolean
  pendingNarration: boolean
  weekendsEnabledForSeason: false
  publicModeEnabled: false
  /** D0 does not silently drop browser inbox, legacy commitments or active story arcs. */
  schedulers: {
    incoming: 'PAUSED_EMPTY'
    drama: 'PAUSED_EMPTY'
    incomingQueue: unknown[]
    scheduledIncoming: unknown[]
    legacyCommitments: unknown[]
    dramaArcs: unknown[]
  }
  lohNominationPlan: LohNominationPlan | null
  currentWeekNominationRecord: { week: number; lohId: string; nomineeIds: string[] } | null
  broadcasts: LiveNominationBroadcast[]
  /** Canonical observer-visible reads used at the decision; never sent to a client. */
  decisionReasons: Record<string, ReturnType<typeof getNominationTargetBreakdownFromRead>>
}

export interface LiveNominationView {
  lohId: string
  nomineeIds: string[]
  awaitingYourNominations: boolean
  eligibleNomineeIds: string[]
  requiredNomineeCount: 2
  broadcasts: LiveNominationBroadcast[]
}

export type LiveNominationRejection =
  | 'unsupported_snapshot'
  | 'pending_work'
  | 'closed_window'
  | 'invalid_command'
  | 'invalid_target'
  | 'local_controller'
export type LiveNominationResult =
  | { status: 'applied'; gameplay: LiveNominationState; authority: LiveAuthoritySnapshot }
  | { status: 'rejected'; reason: LiveNominationRejection }

function equalIds(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((id, index) => id === right[index])
}

function rolesFor(gameplay: LiveNominationState, id: string): string[] {
  return [
    'active',
    ...(id === gameplay.lohId ? ['loh'] : []),
    ...(gameplay.nomineeIds.includes(id) ? ['nominated'] : []),
  ]
}

/** Unknown game/save fields are refused rather than ignored by this small runtime. */
export function assertLiveNominationState(
  gameplay: LiveNominationState,
  authority: LiveAuthoritySnapshot
): void {
  const allowed = new Set([
    'schema',
    'profile',
    'gameId',
    'week',
    'phase',
    'seed',
    'lohId',
    'players',
    'nomineeIds',
    'awaitingNominations',
    'pendingNarration',
    'weekendsEnabledForSeason',
    'publicModeEnabled',
    'schedulers',
    'lohNominationPlan',
    'currentWeekNominationRecord',
    'broadcasts',
    'decisionReasons',
  ])
  const fail = () => {
    throw new Error('Unsupported or inconsistent LIVE nomination state')
  }
  if (
    !gameplay ||
    Object.keys(gameplay).some((key) => !allowed.has(key)) ||
    gameplay.schema !== LIVE_NOMINATION_SCHEMA ||
    gameplay.profile !== LIVE_NOMINATION_PROFILE ||
    !safeId.test(gameplay.gameId) ||
    gameplay.gameId !== authority.seasonId ||
    gameplay.week !== 1 ||
    !['social_1', 'nominations', 'nomination_results'].includes(gameplay.phase) ||
    !Number.isInteger(gameplay.seed) ||
    gameplay.seed < 0 ||
    gameplay.seed > 0xffffffff ||
    gameplay.weekendsEnabledForSeason !== false ||
    gameplay.publicModeEnabled !== false ||
    typeof gameplay.awaitingNominations !== 'boolean' ||
    typeof gameplay.pendingNarration !== 'boolean' ||
    !Array.isArray(gameplay.players) ||
    gameplay.players.length < 8 ||
    gameplay.players.length > 32 ||
    !Array.isArray(gameplay.nomineeIds) ||
    !Array.isArray(gameplay.broadcasts) ||
    authority.schema !== LIVE_AUTHORITY_SCHEMA ||
    authority.rulesRevision !== LIVE_SPIKE_RULES_REVISION ||
    authority.context.day !== gameplay.week ||
    authority.context.phase !== gameplay.phase ||
    authority.context.gameMode !== 'CLASSIC' ||
    authority.context.socialIntensity !== 'REALITY' ||
    authority.context.romanceEnabled !== false ||
    authority.context.audienceMode !== 'OFF' ||
    authority.context.feedPerspective !== 'PLAYER_LIMITED' ||
    !Number.isSafeInteger(authority.revision) ||
    authority.revision < 0 ||
    authority.revision >= Number.MAX_SAFE_INTEGER ||
    !['LIVE_AI', 'SIMULATED_ONLINE', 'SIMULATED_LOCAL'].includes(authority.controllerMode) ||
    Object.keys(authority.domain.romances).length > 0 ||
    Object.keys(buildKnownRomanticRivalEvidence(authority.domain)).length > 0
  )
    fail()
  const schedulers = gameplay.schedulers
  if (
    !schedulers ||
    schedulers.incoming !== 'PAUSED_EMPTY' ||
    schedulers.drama !== 'PAUSED_EMPTY' ||
    Object.keys(schedulers).some(
      (key) =>
        ![
          'incoming',
          'drama',
          'incomingQueue',
          'scheduledIncoming',
          'legacyCommitments',
          'dramaArcs',
        ].includes(key)
    ) ||
    [
      schedulers.incomingQueue,
      schedulers.scheduledIncoming,
      schedulers.legacyCommitments,
      schedulers.dramaArcs,
    ].some((queue) => !Array.isArray(queue) || queue.length !== 0)
  )
    fail()
  const ids = gameplay.players.map((player) => player.id)
  if (
    new Set(ids).size !== ids.length ||
    !equalIds(ids, authority.context.activeActorIds) ||
    !equalIds(Object.keys(authority.actors), ids) ||
    !equalIds(Object.keys(authority.context.rolesByActor), ids) ||
    !equalIds(authority.context.powerHolderIds, [gameplay.lohId]) ||
    !equalIds(authority.context.atRiskActorIds, gameplay.nomineeIds) ||
    gameplay.players.filter((player) => player.isUser).length !== 1 ||
    !gameplay.players.some((player) => player.id === authority.humanActorId && player.isUser) ||
    !gameplay.players.some((player) => player.id === gameplay.lohId)
  )
    fail()
  for (const player of gameplay.players) {
    const actor = authority.actors[player.id]
    const expectedStatus =
      player.id === gameplay.lohId
        ? 'loh'
        : gameplay.nomineeIds.includes(player.id)
          ? 'nominated'
          : 'active'
    if (
      Object.keys(player).some(
        (key) =>
          ![
            'id',
            'name',
            'isUser',
            'status',
            'stats',
            'aiGameIdentity',
            'competitionProfile',
            'competitionSeason',
          ].includes(key)
      ) ||
      !safeId.test(player.id) ||
      typeof player.name !== 'string' ||
      !player.name ||
      player.name.length > 100 ||
      typeof player.isUser !== 'boolean' ||
      player.status !== expectedStatus ||
      !player.stats ||
      [player.stats.lohWins, player.stats.posWins, player.stats.timesNominated].some(
        (value) => !Number.isSafeInteger(value) || value < 0 || value >= Number.MAX_SAFE_INTEGER
      ) ||
      !actor ||
      actor.id !== player.id ||
      !actor.active ||
      actor.isHuman !== player.isUser ||
      !equalIds(actor.roles, rolesFor(gameplay, player.id)) ||
      !equalIds(authority.context.rolesByActor[player.id], actor.roles)
    )
      fail()
    if (
      player.competitionProfile &&
      ([
        'physical',
        'mental',
        'precision',
        'nerve',
        'consistency',
        'clutch',
        'chokeRisk',
        'luck',
      ].some(
        (key) => !Number.isFinite(player.competitionProfile![key as keyof CompetitionSkillProfile])
      ) ||
        Object.values(player.competitionProfile).some(
          (value) => !Number.isFinite(value) || value < 0 || value > 100
        ))
    )
      fail()
    if (
      player.competitionSeason &&
      (['form', 'confidence', 'fatigue'].some(
        (key) => !Number.isFinite(player.competitionSeason![key as keyof CompetitionSeasonState])
      ) ||
        Object.values(player.competitionSeason).some((value) => !Number.isFinite(value)))
    )
      fail()
    if (
      player.aiGameIdentity &&
      (['competitionDrive', 'emotionalVolatility', 'audienceFocus', 'survivalFocus'].some((key) => {
        const value = player.aiGameIdentity![key as 'competitionDrive']
        return !Number.isFinite(value) || value < 0 || value > 1
      }) ||
        typeof player.aiGameIdentity.archetype !== 'string' ||
        typeof player.aiGameIdentity.temperament !== 'string')
    )
      fail()
  }
  if (gameplay.phase !== 'nomination_results') {
    if (
      gameplay.nomineeIds.length !== 0 ||
      gameplay.awaitingNominations ||
      gameplay.currentWeekNominationRecord !== null
    )
      fail()
  } else if (gameplay.awaitingNominations) {
    if (
      gameplay.lohId !== authority.humanActorId ||
      gameplay.nomineeIds.length !== 0 ||
      gameplay.currentWeekNominationRecord !== null
    )
      fail()
  } else {
    if (
      !validNominees(gameplay, gameplay.nomineeIds) ||
      !gameplay.currentWeekNominationRecord ||
      gameplay.currentWeekNominationRecord.week !== gameplay.week ||
      gameplay.currentWeekNominationRecord.lohId !== gameplay.lohId ||
      !equalIds(gameplay.currentWeekNominationRecord.nomineeIds, gameplay.nomineeIds)
    )
      fail()
  }
  // Same context rule as Classic humanFlow: the opening social window has
  // a known nominator; nomination_results is already beyond that offer window.
  const expectedLeader = gameplay.phase === 'social_1' ? gameplay.lohId : undefined
  if (authority.context.nominationLeaderId !== expectedLeader) fail()
  if (
    gameplay.broadcasts.length > 3 ||
    new Set(gameplay.broadcasts.map((event) => event.id)).size !== gameplay.broadcasts.length
  )
    fail()
  for (const event of gameplay.broadcasts) {
    if (
      Object.keys(event).some(
        (key) => !['id', 'text', 'type', 'phase', 'templateId', 'resolved'].includes(key)
      ) ||
      event.type !== 'game' ||
      typeof event.text !== 'string' ||
      event.text.length > 600 ||
      !['nominations.preparing', 'nominations.choose', 'nominations.locked'].includes(
        event.templateId
      ) ||
      event.id !== `${gameplay.gameId}:1:${event.templateId}` ||
      event.phase !==
        (event.templateId === 'nominations.preparing' ? 'nominations' : 'nomination_results') ||
      (event.resolved !== undefined && typeof event.resolved !== 'boolean')
    )
      fail()
  }
  const plan = gameplay.lohNominationPlan
  if (gameplay.lohId === authority.humanActorId) {
    if (plan !== null) fail()
  } else if (
    !plan ||
    plan.week !== gameplay.week ||
    plan.lohId !== gameplay.lohId ||
    plan.isDoubleElimination === true ||
    !eligibleIds(gameplay).includes(plan.targetId) ||
    (plan.backupTargetId !== null && !eligibleIds(gameplay).includes(plan.backupTargetId)) ||
    !['direct', 'backdoor'].includes(plan.strategy) ||
    !Number.isFinite(plan.targetScore) ||
    !Number.isFinite(plan.backdoorChance) ||
    !validNominees(gameplay, plan.initialNomineeIds) ||
    plan.status !== (gameplay.nomineeIds.length > 0 ? 'initial_block_set' : 'planned') ||
    (gameplay.nomineeIds.length > 0 && !equalIds(plan.initialNomineeIds, gameplay.nomineeIds))
  )
    fail()
}

function eligibleIds(gameplay: LiveNominationState): string[] {
  // This fresh profile has no store shields, mission protection, welcome immunity,
  // twins, pregnancy or Bella heir effects. Those require a new adapter/profile.
  return gameplay.players
    .filter((player) => player.id !== gameplay.lohId)
    .map((player) => player.id)
}

function validNominees(gameplay: LiveNominationState, ids: readonly string[]): boolean {
  const eligible = eligibleIds(gameplay)
  return (
    Array.isArray(ids) &&
    ids.length === 2 &&
    new Set(ids).size === 2 &&
    ids.every((id) => eligible.includes(id))
  )
}

export function hasLiveClassicPendingWork(
  gameplay: { pendingNarration: boolean },
  authority: LiveAuthoritySnapshot
): boolean {
  return (
    gameplay.pendingNarration ||
    Boolean(authority.context.blockingUiState) ||
    Object.values(authority.domain.interactions).some(
      (entry) => entry.status === 'PENDING' || entry.status === 'AWAITING_HUMAN'
    ) ||
    Object.values(authority.domain.allianceManagement.requests).some(
      (entry) => entry.status === 'VOTING' || entry.status === 'CONSENT'
    ) ||
    Object.values(authority.domain.facadeAgreements).some(
      (entry) => entry.status === 'PROPOSED' || entry.status === 'ACCEPTED'
    )
  )
}

export type LiveClassicPlayerRead = Omit<LiveNominationPlayer, 'status'> & { status: PlayerStatus }

export function getLiveClassicDecisionReads(
  gameplay: { lohId: string; players: LiveClassicPlayerRead[] },
  authority: LiveAuthoritySnapshot
) {
  const relationships: RelationshipsMap = {}
  projectRealityRelationshipsIntoLegacy(authority.domain, relationships)
  const threats = buildStrategicThreatSnapshot({
    reality: authority.domain,
    players: gameplay.players,
  })
  const alliances = Object.values(authority.domain.alliances).map((alliance) => ({
    id: alliance.id,
    memberIds: [...alliance.memberIds],
    leaderIds: [...alliance.leaderIds],
    status: alliance.status,
    cohesion: alliance.cohesion,
    fractureRisk: alliance.fractureRisk,
    currentTargetIds: [...alliance.currentTargetIds],
    fallbackTargetIds: [...alliance.fallbackTargetIds],
    memberCommitment: { ...alliance.memberCommitment },
    memberPerceivedStatus: { ...alliance.memberPerceivedStatus },
    memberPlanBeliefs: Object.fromEntries(
      Object.entries(alliance.memberPlanBeliefs).map(([id, plans]) => [id, [...plans]])
    ),
    infiltratorIds: [...alliance.infiltratorIds],
  }))
  const competitionRead = (candidate: LiveClassicPlayerRead) =>
    getCompetitionPerceptionRead(candidate.competitionProfile, candidate.competitionSeason)
  const breakdown = (actorId: string, candidate: LiveClassicPlayerRead) => {
    const socialRead = threats[actorId]?.[candidate.id]
    const relationship = relationships[actorId]?.[candidate.id]
    return getNominationTargetBreakdownFromRead({
      threat: getAiThreatScoreFromRead({
        competitionThreatBonus: competitionRead(candidate).threatBonus,
        observedSocialThreat: socialRead?.score,
        isCurrentLoh: candidate.id === gameplay.lohId,
        hasLohStatus: candidate.status === 'loh' || candidate.status === 'loh+pos',
        ...candidate.stats,
      }),
      socialRead,
      relationship,
      allianceRead: getStrategicAllianceDecisionRead(
        alliances,
        actorId,
        candidate.id,
        relationship
      ),
      hasStrategicAlliances: true,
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
      actorIdentity: gameplay.players.find((player) => player.id === actorId)?.aiGameIdentity,
      candidateIdentity: candidate.aiGameIdentity,
      wasRecentlyTargeted: false,
    })
  }
  return { relationships, competitionRead, breakdown, threats, alliances }
}

function syncAuthority(gameplay: LiveNominationState, authority: LiveAuthoritySnapshot): void {
  authority.context.day = gameplay.week
  authority.context.phase = gameplay.phase
  authority.context.activeActorIds = gameplay.players.map((player) => player.id)
  authority.context.rolesByActor = Object.fromEntries(
    gameplay.players.map((player) => [player.id, rolesFor(gameplay, player.id)])
  )
  authority.context.atRiskActorIds = [...gameplay.nomineeIds]
  authority.context.powerHolderIds = [gameplay.lohId]
  if (gameplay.phase === 'social_1') authority.context.nominationLeaderId = gameplay.lohId
  else delete authority.context.nominationLeaderId
  for (const player of gameplay.players)
    authority.actors[player.id].roles = rolesFor(gameplay, player.id)
}

export function maintainLiveClassicAlliances(
  gameplay: {
    week: number
    phase: Phase
    seed: number
    lohId: string | null
    players: LiveClassicPlayerRead[]
    nomineeIds: string[]
    posWinnerId?: string | null
  },
  authority: LiveAuthoritySnapshot
): void {
  advanceAllianceRequests(authority.domain, {
    strategicMode: resolveStrategicModeContext({
      ...gameplay,
      mode: 'classic',
      status: 'active',
      posWinnerId: gameplay.posWinnerId ?? null,
    }),
    strategicPreferencesEnabled: true,
    at: { day: gameplay.week, phase: gameplay.phase },
    seed: gameplay.seed,
    activeActorIds: gameplay.players
      .filter((player) => player.status !== 'evicted' && player.status !== 'jury')
      .map((player) => player.id),
    humanActorIds: [authority.humanActorId],
    powerHolderIds: [
      ...new Set([
        ...(gameplay.lohId ? [gameplay.lohId] : []),
        ...(gameplay.posWinnerId ? [gameplay.posWinnerId] : []),
      ]),
    ],
    atRiskActorIds: [...gameplay.nomineeIds],
    juryActorIds: [],
    classicGame: true,
    identityByActorId: Object.fromEntries(
      gameplay.players.flatMap((player) =>
        !player.isUser && player.aiGameIdentity ? [[player.id, player.aiGameIdentity]] : []
      )
    ),
    competitionThreatByActorId: Object.fromEntries(
      gameplay.players.map((player) => {
        const samples = Math.max(0, player.competitionSeason?.performanceSamples ?? 0)
        const observedStrength = player.competitionSeason?.observedStrength ?? 50
        const observedResults =
          samples > 0
            ? Math.min(2.2, Math.max(0, observedStrength - 50) * 0.055 + samples * 0.18)
            : 0
        const publicWins = Math.min(1.8, (player.stats.lohWins + player.stats.posWins) * 0.55)
        return [player.id, observedResults + publicWins]
      })
    ),
    displayNames: Object.fromEntries(gameplay.players.map((player) => [player.id, player.name])),
    viewerActorId: authority.humanActorId,
  })
}

function lockNominees(
  gameplay: LiveNominationState,
  authority: LiveAuthoritySnapshot,
  ids: readonly string[],
  human: boolean
): void {
  const reads = getLiveClassicDecisionReads(gameplay, authority)
  const legalAlternatives = eligibleIds(gameplay).filter((id) => !ids.includes(id))
  gameplay.decisionReasons = human
    ? {}
    : Object.fromEntries(
        ids.map((id) => [
          id,
          reads.breakdown(gameplay.lohId, gameplay.players.find((player) => player.id === id)!),
        ])
      )
  gameplay.nomineeIds = [...ids]
  for (const player of gameplay.players)
    if (ids.includes(player.id)) {
      player.status = 'nominated'
      player.stats.timesNominated += 1
    }
  gameplay.awaitingNominations = false
  gameplay.currentWeekNominationRecord = {
    week: gameplay.week,
    lohId: gameplay.lohId,
    nomineeIds: [...ids],
  }
  if (gameplay.lohNominationPlan) gameplay.lohNominationPlan.status = 'initial_block_set'
  for (const broadcast of gameplay.broadcasts)
    if (broadcast.templateId === 'nominations.choose') broadcast.resolved = true
  const names = ids
    .map((id) => gameplay.players.find((player) => player.id === id)!.name)
    .join(' and ')
  const lohName = gameplay.players.find((player) => player.id === gameplay.lohId)!.name
  gameplay.broadcasts.push({
    id: `${gameplay.gameId}:1:nominations.locked`,
    type: 'game',
    phase: 'nomination_results',
    templateId: 'nominations.locked',
    text: human
      ? `${names} have been nominated for elimination by ${lohName}. 🎯`
      : `${names} have been nominated for elimination. 🎯`,
  })
  syncAuthority(gameplay, authority)
  recordRealityCeremonyOutcome(authority.domain, {
    kind: 'NOMINATIONS_LOCKED',
    day: gameplay.week,
    phase: gameplay.phase,
    actorId: gameplay.lohId,
    targetIds: [...ids],
    witnessIds: [...authority.context.activeActorIds],
    reason: 'The nominations were made official.',
    eligibleAlternativeIds: legalAlternatives,
    automaticTargetIds: [],
    nominationStage: 'INITIAL_NOMINATION',
    relationshipTagsByTarget: Object.fromEntries(
      gameplay.players.map((player) => [
        player.id,
        [
          ...getCanonicalRelationshipTags({
            reality: authority.domain,
            relationships: reads.relationships,
            actorId: gameplay.lohId,
            targetId: player.id,
          }),
        ],
      ])
    ),
    acceptedPromiseTargetIds: [],
    publicEligible: getRealityModeAdapter('classic', false).publicConsequencesEnabled,
  })
}

function guarded(
  gameplay: LiveNominationState,
  authority: LiveAuthoritySnapshot
): LiveNominationRejection | null {
  try {
    assertLiveNominationState(gameplay, authority)
  } catch {
    return 'unsupported_snapshot'
  }
  if (authority.controllerMode === 'SIMULATED_LOCAL') return 'local_controller'
  if (hasLiveClassicPendingWork(gameplay, authority)) return 'pending_work'
  return null
}

/** Caller owns authorization, window closure, command replay and the storage transaction. */
export function advanceLiveNominations(
  gameplay: LiveNominationState,
  authority: LiveAuthoritySnapshot
): LiveNominationResult {
  const blocked = guarded(gameplay, authority)
  if (blocked) return { status: 'rejected', reason: blocked }
  if (gameplay.awaitingNominations) return { status: 'rejected', reason: 'pending_work' }
  if (gameplay.phase === 'nomination_results')
    return { status: 'rejected', reason: 'closed_window' }
  const next = structuredClone(gameplay)
  const nextAuthority = structuredClone(authority)
  if (gameplay.phase === 'social_1') {
    const entry = planClassicNominationEntry({
      ...gameplay,
      mode: 'classic',
      pendingIncomingDecision: false,
    })
    if (entry.status !== 'ready') return { status: 'rejected', reason: 'unsupported_snapshot' }
    next.phase = entry.phase
    next.seed = entry.seed
    next.broadcasts.push({ ...entry.broadcast, id: `${next.gameId}:1:nominations.preparing` })
  } else {
    next.phase = 'nomination_results'
    next.seed = advanceClassicGameSeed(gameplay.seed)
    if (gameplay.lohId === authority.humanActorId) {
      next.awaitingNominations = true
      const lohName = next.players.find((player) => player.id === next.lohId)!.name
      next.broadcasts.push({
        id: `${next.gameId}:1:nominations.choose`,
        type: 'game',
        phase: 'nomination_results',
        templateId: 'nominations.choose',
        resolved: false,
        text: `${lohName}, it's time to make your nominations. Choose two players to nominate. 🎯`,
      })
    } else {
      // The persisted Classic plan is established at the opening social window;
      // ordinary social changes do not silently rebuild that prior strategic intent.
      lockNominees(next, nextAuthority, next.lohNominationPlan!.initialNomineeIds, false)
    }
  }
  syncAuthority(next, nextAuthority)
  maintainLiveClassicAlliances(next, nextAuthority)
  nextAuthority.revision += 1
  assertLiveNominationState(next, nextAuthority)
  return { status: 'applied', gameplay: next, authority: nextAuthority }
}

export function commitLiveNominees(
  gameplay: LiveNominationState,
  authority: LiveAuthoritySnapshot,
  nomineeIds: readonly string[]
): LiveNominationResult {
  const blocked = guarded(gameplay, authority)
  if (blocked) return { status: 'rejected', reason: blocked }
  if (
    gameplay.phase !== 'nomination_results' ||
    !gameplay.awaitingNominations ||
    gameplay.lohId !== authority.humanActorId
  )
    return { status: 'rejected', reason: 'closed_window' }
  if (!validNominees(gameplay, nomineeIds)) return { status: 'rejected', reason: 'invalid_target' }
  const next = structuredClone(gameplay)
  const nextAuthority = structuredClone(authority)
  lockNominees(next, nextAuthority, nomineeIds, true)
  nextAuthority.revision += 1
  assertLiveNominationState(next, nextAuthority)
  return { status: 'applied', gameplay: next, authority: nextAuthority }
}

export function getLiveNominationView(
  gameplay: LiveNominationState,
  authority: LiveAuthoritySnapshot
): LiveNominationView {
  const awaitingYourNominations =
    gameplay.awaitingNominations && gameplay.lohId === authority.humanActorId
  return {
    lohId: gameplay.lohId,
    nomineeIds: [...gameplay.nomineeIds],
    awaitingYourNominations,
    eligibleNomineeIds: awaitingYourNominations ? eligibleIds(gameplay) : [],
    requiredNomineeCount: 2,
    broadcasts: gameplay.broadcasts.map(({ id, text, type, phase, templateId, resolved }) => ({
      id,
      text,
      type,
      phase,
      templateId,
      ...(resolved === undefined ? {} : { resolved }),
    })),
  }
}

/** Fixed test scenario; no purchases, provider work, incoming scheduling or browser state. */
export function createLiveNominationFixture(
  options: { ownerAccountId?: string; seasonId?: string; humanLoh?: boolean; seed?: number } = {}
): { gameplay: LiveNominationState; authority: LiveAuthoritySnapshot } {
  const lohId = options.humanLoh ? 'human' : 'lia'
  const seasonId =
    options.seasonId ?? (options.humanLoh ? 'live-nomination-human' : 'live-nomination-ai')
  const seed = options.seed ?? 17
  const roster: LiveNominationPlayer[] = [
    'human',
    'lia',
    'rae',
    'finn',
    'mimi',
    'aria',
    'ali',
    'nova',
  ].map((id, index) => ({
    id,
    name: id === 'human' ? 'You' : id[0].toUpperCase() + id.slice(1),
    isUser: id === 'human',
    status: id === lohId ? 'loh' : 'active',
    stats: { lohWins: id === lohId ? 1 : 0, posWins: 0, timesNominated: 0 },
    competitionProfile: {
      overall: 40 + index * 6,
      physical: 50,
      mental: 50,
      precision: 50,
      nerve: 50,
      consistency: 50,
      clutch: 50,
      chokeRisk: 20,
      luck: 50,
    },
  }))
  const players = assignAiGameIdentities(roster, seed, 'classic')
  const relationships: RelationshipsMap = Object.fromEntries(
    players.map((player) => [
      player.id,
      Object.fromEntries(
        players
          .filter((target) => target.id !== player.id)
          .map((target) => [target.id, { affinity: 0, tags: [] }])
      ),
    ])
  )
  relationships.human.lia = { affinity: 70, tags: ['alliance'] }
  relationships.lia.human = { affinity: 70, tags: ['alliance'] }
  const domain = createInitialRealityDomainState(relationships)
  createRealityAlliance(domain, {
    id: 'human-lia-pact',
    founderIds: ['human', 'lia'],
    memberIds: [],
    purpose: 'Mutual protection',
    at: { day: 1, phase: 'social_1' },
  })
  const gameplay: LiveNominationState = {
    schema: LIVE_NOMINATION_SCHEMA,
    profile: LIVE_NOMINATION_PROFILE,
    gameId: seasonId,
    week: 1,
    phase: 'social_1',
    seed,
    lohId,
    players,
    nomineeIds: [],
    awaitingNominations: false,
    pendingNarration: false,
    weekendsEnabledForSeason: false,
    publicModeEnabled: false,
    schedulers: {
      incoming: 'PAUSED_EMPTY',
      drama: 'PAUSED_EMPTY',
      incomingQueue: [],
      scheduledIncoming: [],
      legacyCommitments: [],
      dramaArcs: [],
    },
    lohNominationPlan: null,
    currentWeekNominationRecord: null,
    broadcasts: [],
    decisionReasons: {},
  }
  const rolesByActor = Object.fromEntries(
    players.map((player) => [player.id, rolesFor(gameplay, player.id)])
  )
  const authority: LiveAuthoritySnapshot = {
    schema: LIVE_AUTHORITY_SCHEMA,
    rulesRevision: LIVE_SPIKE_RULES_REVISION,
    seasonId,
    ownerAccountId: options.ownerAccountId ?? 'live-nomination-owner',
    humanActorId: 'human',
    revision: 0,
    controllerMode: 'LIVE_AI',
    context: {
      day: 1,
      phase: 'social_1',
      gameMode: 'CLASSIC',
      socialIntensity: 'REALITY',
      audienceMode: 'OFF',
      feedPerspective: 'PLAYER_LIMITED',
      romanceEnabled: false,
      activeActorIds: players.map((player) => player.id),
      rolesByActor,
      atRiskActorIds: [],
      powerHolderIds: [lohId],
      nominationLeaderId: lohId,
    },
    actors: Object.fromEntries(
      players.map((player) => [
        player.id,
        {
          id: player.id,
          isHuman: player.isUser,
          active: true,
          roles: [...rolesByActor[player.id]],
          resources: { energy: 20, influence: 100, info: 100 },
        },
      ])
    ),
    domain,
    simulation: createInitialRealitySimulationState(seed),
    receipts: {},
  }
  const reads = getLiveClassicDecisionReads(gameplay, authority)
  gameplay.lohNominationPlan = buildLohNominationPlanFromRead(
    { ...gameplay, mode: 'classic', strategicRelationships: reads.relationships },
    {
      score: (actorId, candidate) => reads.breakdown(actorId, candidate).total,
      competitionRead: reads.competitionRead,
      canPlanAgainst: (actorId, candidate) => candidate.id !== actorId,
    }
  )
  assertLiveNominationState(gameplay, authority)
  return { gameplay, authority }
}

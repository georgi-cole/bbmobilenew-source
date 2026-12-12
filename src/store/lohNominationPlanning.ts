import {
  buildLohNominationPlanFromRead,
  calculateLohAmbushChanceFromRead,
  getAliveLohPlanningPlayers as alivePlayers,
  isCanonicalPlanningDay,
  isLohAmbushPlan,
  type LohNominationPlan,
  type LohPlanningAdapters,
} from '../ai/lohNominationPlan'
export {
  isLohAmbushPlan,
  type LohNominationPlan,
  type LohNominationPlanStatus,
  type LohNominationStrategy,
} from '../ai/lohNominationPlan'
import { isMissionOpeningProtected, isMissionBackupProtected } from '../bb/missionPowers'
import { createAction, type Reducer, type UnknownAction } from '@reduxjs/toolkit'
import { hasHouseWelcomeSafety } from '../features/houseWelcome'
import type { GameState, Player, TvEvent } from '../types'
import { getCompetitionPerceptionRead } from '../ai/competition/competitionPerception'
import { TWIN_SHOCK_ALI_ID, TWIN_SHOCK_LIA_ID } from '../bb/twinShock'
import { getHoldTheWallDealDisposition } from '../features/holdTheWall/deal'
import { addTvEvent } from './gameSlice'
import { selectPendingSafetyAmbush } from '../broadcasting/fauxTvPresentation'
import { getLohDecisionStage } from '../social/lohReplacementWindow'

export const adoptConsensualFacade = createAction<{
  lohId: string
  facadeId: string
  intendedEvicteeId: string
}>('game/adoptConsensualFacade')

declare module '../types' {
  interface GameState {
    /** Canonical AI LOH intent for the current day. Social intel and ceremonies must agree with it. */
    lohNominationPlan?: LohNominationPlan | null
  }
}

type NominationScoreFn = (state: GameState, lohId: string, candidate: Player) => number

function isTwinPartnerPair(state: GameState, firstId: string, secondId: string): boolean {
  if (state.twinShockResolution !== 'mission_success') return false
  return (
    (firstId === TWIN_SHOCK_LIA_ID && secondId === TWIN_SHOCK_ALI_ID) ||
    (firstId === TWIN_SHOCK_ALI_ID && secondId === TWIN_SHOCK_LIA_ID)
  )
}

function isStoreNominationProtected(state: GameState, playerId: string): boolean {
  return Boolean(
    state.storeNominationProtections?.some(
      (protection) => protection.week === state.week && protection.targetId === playerId
    )
  )
}

function canPlanAgainst(state: GameState, lohId: string, candidate: Player): boolean {
  return (
    candidate.id !== lohId &&
    !hasHouseWelcomeSafety(state, candidate.id) &&
    !isMissionOpeningProtected(state, candidate.id) &&
    !isTwinPartnerPair(state, lohId, candidate.id) &&
    !isStoreNominationProtected(state, candidate.id)
  )
}

function planningAdapters(
  state: GameState,
  scoreFn: NominationScoreFn
): LohPlanningAdapters<Player> {
  return {
    score: (lohId, candidate) => scoreFn(state, lohId, candidate),
    competitionRead: (candidate) =>
      getCompetitionPerceptionRead(
        candidate.competitionProfile,
        state.competitionSeasonStateByPlayerId?.[candidate.id]
      ),
    canPlanAgainst: (lohId, candidate) => canPlanAgainst(state, lohId, candidate),
    wallDealDisposition: state.holdTheWallSafetyDeal
      ? () => getHoldTheWallDealDisposition(state, state.holdTheWallSafetyDeal!)
      : undefined,
  }
}

export function calculateLohAmbushChance(
  state: GameState,
  lohId: string,
  target: Player,
  targetScore: number,
  secondScore: number
): number {
  return calculateLohAmbushChanceFromRead(
    state,
    lohId,
    target,
    targetScore,
    secondScore,
    planningAdapters(state, () => 0)
  )
}

export function buildLohNominationPlan(
  state: GameState,
  scoreFn: NominationScoreFn
): LohNominationPlan | null {
  return buildLohNominationPlanFromRead(state, planningAdapters(state, scoreFn))
}

function planMatchesCurrentLoh(state: GameState): boolean {
  return Boolean(
    state.lohNominationPlan &&
    state.lohNominationPlan.week === state.week &&
    state.lohNominationPlan.lohId === state.lohId
  )
}

function canonicalSocialPlan(state: GameState, plan: LohNominationPlan) {
  const disclosureOutcomeByPlayerId = state.lohSocialPlan?.disclosureOutcomeByPlayerId ?? {}
  const decisionKeyByPlayerId = state.lohSocialPlan?.decisionKeyByPlayerId
  if (plan.strategy !== 'backdoor') {
    return {
      week: state.week,
      lohId: plan.lohId,
      currentTargetId: plan.targetId,
      backupTargetId:
        plan.replacementTargetOverrideId ?? plan.replacementTargetId ?? plan.backupTargetId,
      askCountsByPlayerId: state.lohSocialPlan?.askCountsByPlayerId ?? {},
      disclosedTargetByPlayerId: state.lohSocialPlan?.disclosedTargetByPlayerId ?? {},
      disclosureOutcomeByPlayerId,
      decisionKeyByPlayerId,
    }
  }

  if (plan.status === 'executed') {
    return {
      week: state.week,
      lohId: plan.lohId,
      currentTargetId: plan.targetId,
      backupTargetId: plan.backupTargetId,
      askCountsByPlayerId: state.lohSocialPlan?.askCountsByPlayerId ?? {},
      disclosedTargetByPlayerId: state.lohSocialPlan?.disclosedTargetByPlayerId ?? {},
      disclosureOutcomeByPlayerId,
      decisionKeyByPlayerId,
    }
  }

  if (plan.status === 'compromised' || plan.status === 'failed') {
    const liveReplacementId = [...(state.replacementNomineeIds ?? [])]
      .reverse()
      .find((id) => state.nomineeIds.includes(id))
    const fallbackTargetId =
      liveReplacementId ??
      (plan.backupTargetId && state.nomineeIds.includes(plan.backupTargetId)
        ? plan.backupTargetId
        : null) ??
      state.nomineeIds.find((id) => !plan.pawnIds.includes(id)) ??
      state.nomineeIds[0] ??
      null
    return {
      week: state.week,
      lohId: plan.lohId,
      currentTargetId: fallbackTargetId,
      backupTargetId: null,
      askCountsByPlayerId: state.lohSocialPlan?.askCountsByPlayerId ?? {},
      disclosedTargetByPlayerId: state.lohSocialPlan?.disclosedTargetByPlayerId ?? {},
      disclosureOutcomeByPlayerId,
      decisionKeyByPlayerId,
    }
  }

  return {
    week: state.week,
    lohId: plan.lohId,
    currentTargetId: plan.pawnIds[0] ?? null,
    backupTargetId: plan.targetId,
    askCountsByPlayerId: state.lohSocialPlan?.askCountsByPlayerId ?? {},
    disclosedTargetByPlayerId: state.lohSocialPlan?.disclosedTargetByPlayerId ?? {},
    disclosureOutcomeByPlayerId,
    decisionKeyByPlayerId,
  }
}

function cloneForPlayerMutation(state: GameState): GameState {
  return {
    ...state,
    players: state.players.map((player) => ({
      ...player,
      stats: player.stats ? { ...player.stats } : player.stats,
    })),
    tvFeed: [...state.tvFeed],
    replacementNomineeIds: [...(state.replacementNomineeIds ?? [])],
    povProtectedIds: [...(state.povProtectedIds ?? [])],
    currentWeekNominationRecord: state.currentWeekNominationRecord
      ? {
          ...state.currentWeekNominationRecord,
          nomineeIds: [...state.currentWeekNominationRecord.nomineeIds],
        }
      : state.currentWeekNominationRecord,
    lohSocialPlan: state.lohSocialPlan
      ? {
          ...state.lohSocialPlan,
          askCountsByPlayerId: { ...state.lohSocialPlan.askCountsByPlayerId },
          disclosedTargetByPlayerId: { ...(state.lohSocialPlan.disclosedTargetByPlayerId ?? {}) },
          disclosureOutcomeByPlayerId: {
            ...(state.lohSocialPlan.disclosureOutcomeByPlayerId ?? {}),
          },
        }
      : state.lohSocialPlan,
    lohNominationPlan: state.lohNominationPlan
      ? { ...state.lohNominationPlan }
      : state.lohNominationPlan,
  }
}

function incrementNominationStat(player: Player, delta: number): void {
  if (!player.stats) player.stats = { lohWins: 0, posWins: 0, timesNominated: 0 }
  player.stats.timesNominated = Math.max(0, player.stats.timesNominated + delta)
}

function formatNameList(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? ''
  if (names.length === 2) return `${names[0]} and ${names[1]}`
  return `${names.slice(0, -1).join(', ')}, and ${names[names.length - 1]}`
}

function replaceNominationEventCopy(state: GameState, nomineeIds: readonly string[]): void {
  const names = nomineeIds
    .map((id) => state.players.find((player) => player.id === id)?.name)
    .filter((name): name is string => Boolean(name))
  if (names.length === 0) return
  const text = `${formatNameList(names)} have been nominated for elimination. 🎯`
  const index = state.tvFeed.findIndex((event) =>
    /have been nominated for elimination/i.test(event.text)
  )
  if (index >= 0) state.tvFeed[index] = { ...state.tvFeed[index], text }
}

function reconcileInitialAiNominations(previous: GameState, state: GameState): GameState {
  const plan = state.lohNominationPlan
  if (!plan || plan.week !== state.week || plan.lohId !== state.lohId) return state
  if (previous.phase !== 'nominations' || state.phase !== 'nomination_results') return state
  if (!isCanonicalPlanningDay(state)) return state
  if ((plan.isDoubleElimination === true) !== (state.doubleEviction?.weekActive === true)) {
    return state
  }
  const loh = state.players.find((player) => player.id === state.lohId)
  if (!loh || loh.isUser) return state

  const baseNominees = [...state.nomineeIds]
  const desired = [...plan.initialNomineeIds]
  if (baseNominees.length !== desired.length || baseNominees.length === 0) return state
  // The plan can predate a Store shield. Never let the planner rewrite the
  // canonical nomination result back onto somebody who became protected.
  if (desired.some((playerId) => isStoreNominationProtected(state, playerId))) return state

  const cloned = cloneForPlayerMutation(state)
  const baseSet = new Set(baseNominees)
  const desiredSet = new Set(desired)
  for (const player of cloned.players) {
    if (baseSet.has(player.id) && !desiredSet.has(player.id)) {
      if (player.status === 'nominated') player.status = 'active'
      incrementNominationStat(player, -1)
    }
    if (desiredSet.has(player.id) && !baseSet.has(player.id)) {
      if (player.status !== 'loh') player.status = 'nominated'
      incrementNominationStat(player, 1)
    }
  }
  cloned.nomineeIds = desired
  cloned.currentWeekNominationRecord = {
    week: cloned.week,
    lohId: plan.lohId,
    nomineeIds: [...desired],
  }
  cloned.lohNominationPlan = { ...plan, status: 'initial_block_set' }
  cloned.lohSocialPlan = canonicalSocialPlan(cloned, cloned.lohNominationPlan)
  replaceNominationEventCopy(cloned, desired)
  return cloned
}

function isReplacementEligible(state: GameState, playerId: string): boolean {
  if (isMissionBackupProtected(state, playerId) || hasHouseWelcomeSafety(state, playerId))
    return false
  const player = state.players.find((candidate) => candidate.id === playerId)
  if (!player || player.status === 'evicted' || player.status === 'jury') return false
  if (playerId === state.lohId || playerId === state.posWinnerId) return false
  if (state.nomineeIds.includes(playerId)) return false
  if (state.povSavedId === playerId) return false
  if ((state.povProtectedIds ?? []).includes(playerId)) return false
  if (isStoreNominationProtected(state, playerId)) return false
  return true
}

function replaceReplacementEventCopy(state: GameState, replacementId: string): void {
  const loh = state.players.find((player) => player.id === state.lohId)
  const replacement = state.players.find((player) => player.id === replacementId)
  if (!replacement) return
  const index = state.tvFeed.findIndex((event) =>
    /named .+ as the backup nominee/i.test(event.text)
  )
  if (index >= 0) {
    state.tvFeed[index] = {
      ...state.tvFeed[index],
      text: `${loh?.name ?? 'The LOH'} named ${replacement.name} as the backup nominee. 🎯`,
    }
  }
}

function reconcileBackdoorReplacement(previous: GameState, state: GameState): GameState {
  const plan = state.lohNominationPlan
  if (
    state.missionPowers?.backupChooserId ||
    state.missionPowers?.decision?.kind === 'backupTarget'
  )
    return state
  if (!isLohAmbushPlan(plan) || plan.week !== state.week || plan.lohId !== state.lohId) {
    return state
  }
  if (plan.status === 'executed' || plan.status === 'failed' || plan.status === 'compromised') {
    return state
  }
  if (state.specialVeto?.activeType) return state
  if (state.phase !== 'pos_ceremony_results' || !state.povSavedId) return state

  const trackedAdded = (state.replacementNomineeIds ?? []).filter(
    (id) => !(previous.replacementNomineeIds ?? []).includes(id)
  )
  const blockAdded = state.nomineeIds.filter((id) => !previous.nomineeIds.includes(id))
  const added = trackedAdded.length > 0 ? trackedAdded : blockAdded
  if (added.length !== 1) return state

  const baseReplacementId = added[0]
  const blockWithoutBase = state.nomineeIds.filter((id) => id !== baseReplacementId)
  const targetEligible = isReplacementEligible(
    { ...state, nomineeIds: blockWithoutBase },
    plan.targetId
  )
  const backupEligible =
    plan.backupTargetId != null &&
    isReplacementEligible({ ...state, nomineeIds: blockWithoutBase }, plan.backupTargetId)
  const desiredReplacementId = targetEligible
    ? plan.targetId
    : backupEligible && plan.backupTargetId
      ? plan.backupTargetId
      : baseReplacementId

  const cloned = cloneForPlayerMutation(state)
  if (desiredReplacementId !== baseReplacementId) {
    const basePlayer = cloned.players.find((player) => player.id === baseReplacementId)
    const desiredPlayer = cloned.players.find((player) => player.id === desiredReplacementId)
    if (basePlayer) {
      if (basePlayer.status === 'nominated') basePlayer.status = 'active'
      incrementNominationStat(basePlayer, -1)
    }
    if (desiredPlayer) {
      desiredPlayer.status = 'nominated'
      incrementNominationStat(desiredPlayer, 1)
    }
    cloned.nomineeIds = cloned.nomineeIds.map((id) =>
      id === baseReplacementId ? desiredReplacementId : id
    )
    replaceReplacementEventCopy(cloned, desiredReplacementId)
  }

  const tracked = (state.replacementNomineeIds ?? []).filter((id) => id !== baseReplacementId)
  cloned.replacementNomineeIds = Array.from(new Set([...tracked, desiredReplacementId]))

  if (desiredReplacementId === plan.targetId) {
    cloned.lohNominationPlan = {
      ...plan,
      status: 'executed',
      revealPending: true,
    }
    cloned.lohSocialPlan = canonicalSocialPlan(cloned, cloned.lohNominationPlan)
  } else if (
    state.posWinnerId === plan.targetId ||
    (state.povProtectedIds ?? []).includes(plan.targetId) ||
    isStoreNominationProtected(state, plan.targetId)
  ) {
    // The hidden target earned protection. The LOH must pivot, so the backdoor
    // was genuinely foiled rather than silently rewritten into a success.
    cloned.lohNominationPlan = { ...plan, status: 'compromised', revealPending: false }
    cloned.lohSocialPlan = canonicalSocialPlan(cloned, cloned.lohNominationPlan)
  } else {
    cloned.lohNominationPlan = { ...plan, status: 'failed', revealPending: false }
    cloned.lohSocialPlan = canonicalSocialPlan(cloned, cloned.lohNominationPlan)
  }
  return cloned
}

function buildBackdoorRevealEvent(state: GameState, plan: LohNominationPlan): TvEvent | null {
  if (!isLohAmbushPlan(plan) || plan.status !== 'executed') return null
  const loh = state.players.find((player) => player.id === plan.lohId)
  const target = state.players.find((player) => player.id === plan.targetId)
  if (!target) return null
  const id = `backdoor:${state.gameId}:${state.week}:${plan.targetId}`
  return {
    id,
    text: `${loh?.name ?? 'The LOH'} kept ${target.name} off the opening block. Safety is decided, and the ambush is sprung.`,
    type: 'game',
    timestamp: Date.now(),
    meta: {
      major: 'backdoor',
      week: state.week,
      phase: state.phase,
      broadcastPriority: 'major',
      broadcastDelivery: 'next',
      forceOnTv: true,
      announcementTitle: 'AMBUSH',
      announcementSubtitle: `${target.name} was the real target all along. The opening nominations were camouflage.`,
      backdoorTargetId: target.id,
      lohId: plan.lohId,
    },
  }
}

function publishBackdoorReveal(
  state: GameState,
  baseReducer: Reducer<GameState, UnknownAction>
): GameState {
  const plan = state.lohNominationPlan
  if (
    !plan?.revealPending ||
    plan.revealed ||
    state.awaitingPovDecision ||
    state.awaitingPovSaveTarget ||
    state.awaitingMissionImmunityOffer ||
    state.replacementNeeded ||
    state.aiReplacementStep !== 0
  ) {
    return state
  }
  const event = buildBackdoorRevealEvent(state, plan)
  if (!event) return state
  return {
    ...baseReducer(state, addTvEvent(event)),
    lohNominationPlan: { ...plan, revealPending: false, revealed: true },
  }
}

function establishPlan(
  state: GameState,
  scoreFn: NominationScoreFn,
  previous?: GameState
): GameState {
  const planningPhase =
    state.phase === 'loh_results' || state.phase === 'social_1' || state.phase === 'nominations'
  const activeWallDeal =
    state.holdTheWallSafetyDeal?.week === state.week &&
    state.holdTheWallSafetyDeal.promisorId === state.lohId
  const refreshForWallDeal =
    Boolean(activeWallDeal) && state.phase === 'nominations' && previous?.phase !== 'nominations'
  const currentPlan = planMatchesCurrentLoh(state) ? state.lohNominationPlan : null
  const isDoubleElimination = state.doubleEviction?.weekActive === true
  const rulesChanged = Boolean(
    currentPlan &&
    currentPlan.status === 'planned' &&
    (currentPlan.isDoubleElimination === undefined
      ? isDoubleElimination
      : currentPlan.isDoubleElimination !== isDoubleElimination)
  )
  const refreshForRulesChange = rulesChanged && state.phase !== 'nomination_results'
  if (!planningPhase || (currentPlan && !refreshForWallDeal && !refreshForRulesChange)) {
    return state
  }
  const plan = buildLohNominationPlan(state, scoreFn)
  if (!plan) {
    // Never leave a plan built for a different elimination format available to
    // ceremonies or social systems when the revised rules cannot be planned.
    return refreshForRulesChange
      ? { ...state, lohNominationPlan: null, lohSocialPlan: null }
      : state
  }
  plan.revision = currentPlan ? (currentPlan.revision ?? 1) + 1 : 1
  const stateForCanonicalPlan = currentPlan
    ? {
        ...state,
        lohSocialPlan: state.lohSocialPlan
          ? {
              ...state.lohSocialPlan,
              // Keep previous disclosures on their resolved interactions, while
              // preventing them from being mistaken for statements about this plan.
              disclosedTargetByPlayerId: {},
              disclosureOutcomeByPlayerId: {},
            }
          : state.lohSocialPlan,
      }
    : state
  return {
    ...state,
    lohNominationPlan: plan,
    lohSocialPlan: canonicalSocialPlan(stateForCanonicalPlan, plan),
  }
}

function recordSafetyField(previous: GameState, state: GameState): GameState {
  const plan = state.lohNominationPlan
  if (!plan || plan.week !== state.week || plan.lohId !== state.lohId) return state
  if (previous.phase === state.phase || state.phase !== 'pos_comp') return state
  return {
    ...state,
    lohNominationPlan: {
      ...plan,
      safetyParticipantIds: selectSafetyCompetitionParticipants(state),
    },
  }
}

/**
 * An AI LOH with a live Ambush does not control the Safety holder, but will
 * actively make the case for opening the block. The advice is consumed by the
 * normal Safety decision model, where trust and the holder's own interests can
 * still outweigh it.
 */
function deliverBackdoorSafetyPitch(previous: GameState, state: GameState): GameState {
  const plan = state.lohNominationPlan
  if (
    previous.phase === state.phase ||
    state.phase !== 'pos_results' ||
    !isLohAmbushPlan(plan) ||
    plan.week !== state.week ||
    plan.lohId !== state.lohId ||
    plan.status !== 'initial_block_set' ||
    state.specialVeto?.activeType
  ) {
    return state
  }

  const loh = state.players.find((player) => player.id === plan.lohId)
  const holder = state.players.find((player) => player.id === state.posWinnerId)
  if (!loh || loh.isUser || !holder || holder.status === 'evicted' || holder.status === 'jury') {
    return state
  }
  // A nominated holder must save themselves; there is nothing to lobby for.
  if (state.nomineeIds.includes(holder.id)) return state
  // Do not sell a move that cannot legally put the concealed target on the block.
  if (!isReplacementEligible(state, plan.targetId)) return state

  const alreadyPitched =
    state.lohSafetyAdvice?.week === state.week &&
    state.lohSafetyAdvice.lohId === loh.id &&
    state.lohSafetyAdvice.holderId === holder.id &&
    state.lohSafetyAdvice.source === 'ai_ambush_pitch'
  if (alreadyPitched) return state

  const cloned = cloneForPlayerMutation(state)
  cloned.lohSafetyAdvice = {
    week: state.week,
    lohId: loh.id,
    holderId: holder.id,
    advice: 'use',
    source: 'ai_ambush_pitch',
  }
  cloned.tvFeed = [
    {
      id: `safety-pitch:${state.gameId}:${state.week}:${loh.id}:${holder.id}`,
      text: `${loh.name} pulled ${holder.name} aside before the Safety Ceremony, urging them to use Safety and promising a bigger move.`,
      type: 'game',
      timestamp: Date.now(),
      meta: {
        week: state.week,
        phase: state.phase,
        lohId: loh.id,
        safetyHolderId: holder.id,
        privateSafetyPitch: true,
      },
    },
    ...state.tvFeed,
  ]
  return cloned
}

/** The Big Eye ruleset lets every active player participate in Power of Safety. */
export function selectSafetyCompetitionParticipants(state: GameState): string[] {
  return alivePlayers(state).map((player) => player.id)
}

function reconcileCanonicalSocialDisclosure(previous: GameState, state: GameState): GameState {
  const plan = state.lohNominationPlan
  if (!plan || plan.week !== state.week || plan.lohId !== state.lohId) return state

  const canonical = canonicalSocialPlan(state, plan)
  const previousSocialPlan =
    previous.lohSocialPlan?.week === state.week && previous.lohSocialPlan.lohId === plan.lohId
      ? previous.lohSocialPlan
      : null
  const nextCounts = { ...(state.lohSocialPlan?.askCountsByPlayerId ?? {}) }
  const previousCounts = previousSocialPlan?.askCountsByPlayerId ?? {}
  const disclosed = { ...(previousSocialPlan?.disclosedTargetByPlayerId ?? {}) }
  const outcomes = { ...(previousSocialPlan?.disclosureOutcomeByPlayerId ?? {}) }
  const submittedDisclosures = state.lohSocialPlan?.disclosedTargetByPlayerId ?? {}
  const submittedOutcomes = state.lohSocialPlan?.disclosureOutcomeByPlayerId ?? {}
  const stage = getLohDecisionStage(state)
  const submittedKeys = state.lohSocialPlan?.decisionKeyByPlayerId

  for (const [actorId, nextCount] of Object.entries(nextCounts)) {
    const priorCount = previousCounts[actorId] ?? 0
    if (
      nextCount <= priorCount &&
      submittedKeys?.[actorId] === previousSocialPlan?.decisionKeyByPlayerId?.[actorId]
    )
      continue
    const canonicalDisclosureId =
      stage === 'opening' || stage === 'locked'
        ? canonical.currentTargetId
        : canonical.backupTargetId
    const outcome = submittedOutcomes[actorId] ?? 'truthful'
    outcomes[actorId] = outcome
    if (outcome === 'vague') {
      delete disclosed[actorId]
    } else {
      const statedId = submittedDisclosures[actorId] ?? canonicalDisclosureId
      if (statedId) disclosed[actorId] = statedId
    }
  }

  return {
    ...state,
    lohSocialPlan: {
      ...canonical,
      askCountsByPlayerId: nextCounts,
      disclosedTargetByPlayerId: disclosed,
      disclosureOutcomeByPlayerId: outcomes,
    },
  }
}

export function withLohNominationPlanning(
  baseReducer: Reducer<GameState, UnknownAction>,
  scoreFn: NominationScoreFn
): Reducer<GameState, UnknownAction> {
  return (state, action) => {
    const previous = state
    if (previous?.phase === 'pos_ceremony_results' && action.type === 'game/advance') {
      if (selectPendingSafetyAmbush(previous)) return previous
      const revealed = publishBackdoorReveal(previous, baseReducer)
      if (selectPendingSafetyAmbush(revealed)) return revealed
    }

    let next = baseReducer(state, action)
    if (!previous) return next

    if (
      action.type === 'game/resetGame' ||
      (next.phase === 'week_start' && next.week !== previous.week)
    ) {
      if (next.lohNominationPlan != null) next = { ...next, lohNominationPlan: null }
    }

    next = establishPlan(next, scoreFn, previous)
    if (adoptConsensualFacade.match(action)) {
      const { lohId, facadeId, intendedEvicteeId } = action.payload
      const plan = next.lohNominationPlan
      const candidate = alivePlayers(next).find((player) => player.id === facadeId)
      const loh = next.players.find((player) => player.id === lohId)
      if (
        isCanonicalPlanningDay(next) &&
        ['social_1', 'nominations'].includes(next.phase) &&
        plan?.week === next.week &&
        plan.lohId === lohId &&
        next.lohId === lohId &&
        !loh?.isUser &&
        plan.status === 'planned' &&
        plan.targetId === intendedEvicteeId &&
        facadeId !== intendedEvicteeId &&
        candidate &&
        candidate.id !== next.posWinnerId &&
        canPlanAgainst(next, lohId, candidate)
      ) {
        const opening = [...plan.initialNomineeIds]
        const seat = opening.findIndex((id) => id !== plan.targetId)
        if (seat >= 0) {
          if (!opening.includes(facadeId)) opening[seat] = facadeId
          next = {
            ...next,
            lohNominationPlan: {
              ...plan,
              revision: (plan.revision ?? 1) + 1,
              initialNomineeIds: opening,
              pawnIds: opening.filter((id) => id !== plan.targetId),
              preferredSurvivorId: facadeId,
            },
          }
        }
      }
    }
    next = reconcileInitialAiNominations(previous, next)
    next = recordSafetyField(previous, next)
    next = deliverBackdoorSafetyPitch(previous, next)
    next = reconcileBackdoorReplacement(previous, next)

    if (action.type === 'game/setLohSocialPlan') {
      next = reconcileCanonicalSocialDisclosure(previous, next)
    }

    return next
  }
}

import { planAiCampaignMove } from './aiCampaignPlanning'
import { readNpcPlan, type NpcPlanningSnapshot } from '../ai/npcSeasonPlan'
import { withStrategicPlanningContext } from './strategicPlanningContext'
import type { GameState, PlayerStatus } from '../types' /**
 * socialAIDriver — budget-aware social decision loop for AI housemates.
 *
 * Normal Mode uses the compact utility policy. Drama Mode first asks the
 * persistent story engine for a candidate, then falls back to the same legal,
 * contextual policy. Every candidate is validated through the shared execution
 * contract before resources or relationships can change.
 */
import { createDraft, finishDraft } from 'immer'
import { chooseActionFor, chooseTargetsFor } from './SocialPolicy'
import { canAfford, executeAction, executeGroupAction, getActionById } from './SocialManeuvers'
import { resolveActionTargetMode } from './socialActions'
import { isAISocialActionVisible } from './socialActionCatalog'
import { normalizeActionCosts } from './smExecNormalize'
import { socialConfig } from './socialConfig'
import {
  applyEnergyDelta,
  applyInfoDelta,
  applyInfluenceDelta,
  commitRealityDomainUpdate,
  commitRealityOutcome,
  recordSocialAction,
  replaceRealitySimulation,
  scheduleIncomingInteraction,
  updateRelationship,
} from './socialSlice'
import {
  assignDeliverySlot,
  buildDeliverySlotCounts,
  buildPendingIncomingInteractions,
  deliverScheduledIncomingInteractionsForPhase,
  getInteractionDedupeReason,
  getIncomingInteractionPriority,
} from './incomingInteractionScheduler'
import { isScheduledIncomingInteractionInvalidated } from './incomingInteractionValidity'
import { getIncomingInteractionValidityRule } from './incomingInteractionValidityBank'
import { createIncomingInteraction } from './incomingInteractionFactory'
import { createDeterministicSocialRandom, validateSocialExecution } from './socialExecutionGuard'
import { getPersistentSocialHistory, type SocialStateWithHistory } from './socialHistory'
import { getEffectiveSocialMode } from './socialMode'
import { getSocialResourceEffect } from './socialResourceEconomy'
import { isIncomingInteractionActionable } from './socialRuntimeConfig'
import type {
  DramaSocialNetwork,
  IncomingInteraction,
  IncomingInteractionDeliveryState,
  RelationshipsMap,
  ScheduledIncomingInteraction,
  SocialActionLogEntry,
  SocialMemoryMap,
} from './types'
import type { RealityDomainState } from './reality'
import { getAllianceCampaignMove } from './reality/allianceCampaign'
import {
  getRealityActionContract,
  projectRealityAffinity,
  runRealityOpportunity,
  type RealityActorSnapshot,
  type RealityContext,
} from './reality'
import { getRealityModeAdapter } from './reality'
import {
  findBackgroundSocialOpportunity,
  markBackgroundCampaign,
  type BackgroundExchange,
} from './reality/backgroundExchange'
import { resolveLanguagePreference, type LanguagePreference } from '../i18n/languages'
import {
  advanceRelationshipAutonomy,
  getActiveRealityNemesis,
  hasRelationshipBoundary,
  planRelationshipStoryBeat,
  startAutonomousNemesisIfReady,
  type RealityRelationshipIntentKind,
} from './reality'
import {
  createInitialRealitySimulationState,
  deriveRealitySimulationSeed,
  type RealitySimulationState,
} from './realitySimulation'
import { normalizeDramaSocialNetwork } from './dramaModeEngine'
import { chooseUtilityDramaAIMove } from './dramaAIPolicy'
import { registerProvocateurConflict } from './seasonProvocateurs'
import { SCENARIO_VARIANT_POOLS, getVoiceProfile, pickVariantText } from './interactionVariantBank'
import { getIncomingActionContent, pickIncomingActionOpening } from './incomingActionContentBank'
import { allianceIdentityBias, type AiGameIdentity } from '../ai/aiGameIdentity'
import {
  estimateFinalThreeDay,
  getLatestAttempt,
  getPregnancyEligibility,
  isPregnancyResultAvailable,
  revealPregnancyTest,
  shouldAcceptPregnancyAttempt,
  startPregnancyAttempt,
} from './reality/pregnancy'
import {
  markPregnancyReactions,
  revealPregnancyTest as revealPregnancyTestAction,
  startPregnancyAttempt as startPregnancyAttemptAction,
} from '../store/gameSlice'
import {
  canInitiateProgressiveSocialMove,
  hasSpentTimeTogether,
  liveSocialStage,
  usesLiveSocialProgression,
} from './liveSocialProgression'

interface StoreAPI {
  dispatch: (action: unknown) => unknown
  getState: () => unknown
}

interface DriverPlayer {
  id: string
  name: string
  status: string
  isUser?: boolean
  aiGameIdentity?: AiGameIdentity
  age?: number
  sex?: string
  reproductiveProfile?: {
    canBecomePregnant?: boolean
    canCausePregnancy?: boolean
  }
}

interface DriverState {
  game: {
    gameId?: string
    npcPlanning?: NpcPlanningSnapshot
    liveSeason?: GameState['liveSeason']
    players: DriverPlayer[]
    seed: number
    week: number
    phase: string
    mode?: 'classic' | 'survival'
    publicModeEnabled?: boolean
    dramaSocialMode?: boolean
    voxPopuli?: {
      status?: 'active' | 'complete' | 'inactive' | 'scheduled'
      immunityWinnerId?: string | null
      autoNomineeId?: string | null
    }
    cupidArrow?: GameState['cupidArrow']
    coLohIds?: string[] | null
    status?: GameState['status']
    doubleEviction?: GameState['doubleEviction']
    publicSavedNomineeId?: string | null
    nominationContext?: GameState['nominationContext']
    weekendInterlude?: GameState['weekendInterlude']
    lohId?: string | null
    posWinnerId?: string | null
    nomineeIds?: string[]
    povProtectedIds?: string[]
    pregnancyStory: import('./reality/pregnancy').PregnancyStoryState
  }
  social: {
    energyBank: Record<string, number>
    influenceBank: Record<string, number>
    infoBank: Record<string, number>
    relationships: RelationshipsMap
    socialMemory: SocialMemoryMap
    dramaNetwork: DramaSocialNetwork
    sessionLogs: SocialActionLogEntry[]
    actionHistory?: SocialActionLogEntry[]
    incomingInteractions?: IncomingInteraction[]
    scheduledIncomingInteractions?: ScheduledIncomingInteraction[]
    incomingInteractionDelivery?: IncomingInteractionDeliveryState
    reality: RealityDomainState
    realitySimulation: RealitySimulationState
  }
  settings?: {
    gameUX?: { dramaMode?: boolean; romanceStorylines?: boolean }
    localization?: { language?: LanguagePreference }
  }
  vip?: {
    isActive?: boolean
    entitlements?: { dramaMode?: boolean }
  }
}

function buildRealityActors(state: DriverState): Record<string, RealityActorSnapshot> {
  return Object.fromEntries(
    state.game.players.map((actor) => {
      const roles = [actor.status]
      if (state.game.lohId === actor.id && !roles.includes('loh')) roles.push('loh')
      if (state.game.posWinnerId === actor.id && !roles.includes('pos')) roles.push('pos')
      return [
        actor.id,
        {
          id: actor.id,
          name: actor.name,
          isHuman: actor.isUser === true,
          active: actor.status !== 'evicted' && actor.status !== 'jury',
          roles,
          resources: {
            energy: state.social.energyBank[actor.id] ?? 0,
            influence: state.social.influenceBank[actor.id] ?? 0,
            info: state.social.infoBank[actor.id] ?? 0,
          },
        },
      ]
    })
  )
}

function buildRealityContext(state: DriverState): RealityContext {
  const actors = buildRealityActors(state)
  const mode = getRealityModeAdapter(state.game.mode, state.game.publicModeEnabled === true)
  return {
    day: state.game.week ?? 1,
    phase: state.game.phase ?? 'social_1',
    gameMode: mode.gameMode,
    socialIntensity: getEffectiveSocialMode(state) === 'drama' ? 'REALITY' : 'NORMAL',
    audienceMode: mode.audienceMode,
    feedPerspective: 'PLAYER_LIMITED',
    activeActorIds: Object.values(actors)
      .filter((actor) => actor.active)
      .map((actor) => actor.id),
    rolesByActor: Object.fromEntries(Object.values(actors).map((actor) => [actor.id, actor.roles])),
    atRiskActorIds: [...(state.game.nomineeIds ?? [])],
    powerHolderIds: [state.game.lohId, state.game.posWinnerId].filter((id): id is string =>
      Boolean(id)
    ),
    romanceEnabled: state.settings?.gameUX?.romanceStorylines !== false,
  }
}

function executeRealityCandidate(
  state: DriverState,
  player: DriverPlayer,
  candidate: CandidateMove
): boolean {
  if (!_store) return false
  if (
    (candidate.actionId === 'try_for_baby' || candidate.actionId === 'pregnancy_test') &&
    candidate.targetIds[0]
  ) {
    const target = state.game.players.find((entry) => entry.id === candidate.targetIds[0])
    if (!target || !state.game.pregnancyStory) return false
    const relationshipScore = state.social.relationships[player.id]?.[target.id]?.affinity ?? 0
    if (candidate.actionId === 'try_for_baby') {
      const activeCount = state.game.players.filter(
        (entry) => entry.status !== 'evicted' && entry.status !== 'jury'
      ).length
      const finalThreeDay = estimateFinalThreeDay(state.game.week, activeCount, state.game.phase)
      const started = startPregnancyAttempt(state.game.pregnancyStory, {
        actor: player,
        target,
        currentDay: state.game.week,
        story: state.game.pregnancyStory,
        reality: state.social.reality,
        romanceActive: true,
        relationshipScore,
        seed: state.game.seed,
        accepted: true,
        finalThreeDay,
      })
      if (!started.attempt) return false
      _store.dispatch(
        startPregnancyAttemptAction({
          actor: player,
          target,
          currentDay: state.game.week,
          story: state.game.pregnancyStory,
          reality: state.social.reality,
          romanceActive: true,
          relationshipScore,
          seed: state.game.seed,
          accepted: true,
          finalThreeDay,
          attemptId: started.attempt.attemptId,
        })
      )
      const costs = normalizeActionCosts(getActionById('try_for_baby')!, 1, true)
      _store.dispatch(applyEnergyDelta({ playerId: player.id, delta: -costs.energy }))
      _store.dispatch(
        updateRelationship({
          source: player.id,
          target: target.id,
          delta: 5,
          tags: ['romance'],
          actionSource: 'system',
        })
      )
      _store.dispatch(
        updateRelationship({
          source: target.id,
          target: player.id,
          delta: 5,
          tags: ['romance'],
          actionSource: 'system',
        })
      )
      return true
    }
    const latest = getLatestAttempt(state.game.pregnancyStory, player.id, target.id)
    if (!latest) return false
    const resolved = revealPregnancyTest(state.game.pregnancyStory, {
      attemptId: latest.attemptId,
      currentDay: state.game.week,
    })
    if (resolved.result.tooEarly || !resolved.result.attempt) return false
    _store.dispatch(
      revealPregnancyTestAction({ attemptId: latest.attemptId, currentDay: state.game.week })
    )
    const revealed = resolved.result.attempt
    if (resolved.result.changed) {
      _store.dispatch(
        updateRelationship({
          source: player.id,
          target: target.id,
          delta: revealed.pregnant ? 10 : 3,
          actionSource: 'system',
        })
      )
      _store.dispatch(
        updateRelationship({
          source: target.id,
          target: player.id,
          delta: revealed.pregnant ? 10 : 3,
          actionSource: 'system',
        })
      )
    }
    if (!revealed.reactionsTriggered) {
      _store.dispatch(markPregnancyReactions({ attemptId: revealed.attemptId, kind: 'reactions' }))
    }
    return true
  }
  const contract = getRealityActionContract(candidate.actionId)
  if (!contract || !state.social.realitySimulation.rng) return false
  const action = getActionById(candidate.actionId)
  if (!action) return false
  const dramaMode = getEffectiveSocialMode(state) === 'drama'
  const mode = resolveActionTargetMode(action, dramaMode)
  const direction = mode === 'none' ? 'SELF' : mode === 'multi' ? 'GROUP' : 'AI_TO_AI'
  const beforeAffinities = Object.fromEntries(
    candidate.targetIds.map((targetId) => [
      targetId,
      projectRealityAffinity(state.social.reality.relationships[player.id]?.[targetId]),
    ])
  )
  const result = runRealityOpportunity({
    domain: state.social.reality,
    simulation: state.social.realitySimulation,
    opportunity: {
      actorId: player.id,
      direction,
      context: buildRealityContext(state),
      actors: buildRealityActors(state),
      candidates: [
        {
          action: contract,
          targetIds: candidate.targetIds,
          subjectId: candidate.subjectId,
          ...(candidate.backgroundExchange
            ? { backgroundExchange: candidate.backgroundExchange }
            : {}),
        },
      ],
    },
  })
  if (!result.event) {
    // A blocked opportunity only advances the bounded simulation trace. Do
    // not replace the full Reality domain unless a pending interaction was
    // actually created.
    if (result.interaction) {
      _store.dispatch(commitRealityDomainUpdate({ domain: result.domain }))
    }
    _store.dispatch(replaceRealitySimulation(result.simulation))
    return false
  }
  const provocateurRole = dramaMode
    ? state.social.reality.relationshipAutonomy.provocateurSeason?.roles.find(
        (role) => role.actorId === player.id
      )
    : undefined
  const isProvocateurConflict =
    provocateurRole !== undefined &&
    PROVOCATEUR_CONFLICT_ACTIONS.has(candidate.actionId) &&
    candidate.targetIds.length > 0
  let provocateurRelationshipPairs: Array<{ sourceId: string; targetId: string }> = []
  if ((candidate.relationshipIntent && candidate.targetIds[0]) || isProvocateurConflict) {
    const outcomeDraft = createDraft(result.domain)
    if (candidate.relationshipIntent && candidate.targetIds[0]) {
      advanceRelationshipAutonomy(outcomeDraft, {
        ownerId: player.id,
        targetId: candidate.targetIds[0],
        kind: candidate.relationshipIntent,
        at: { day: result.event.day, phase: result.event.phase },
        eventId: result.event.id,
        accepted: result.response?.accepted === true,
        deferred: result.response?.kind === 'QUESTION' || result.response?.kind === 'COUNTER',
      })
    }
    if (provocateurRole && isProvocateurConflict) {
      provocateurRelationshipPairs =
        registerProvocateurConflict(outcomeDraft, {
          actorId: player.id,
          targetId: candidate.targetIds[0],
          at: { day: result.event.day, phase: result.event.phase },
          cause: provocateurRole.cause,
          sourceEventId: result.event.id,
        })?.changedRelationshipPairs ?? []
    }
    result.domain = finishDraft(outcomeDraft)
  }
  const costs = normalizeActionCosts(action, candidate.targetIds.length, dramaMode)
  const compatibilityOutcome = result.event.outcome === 'SUCCESS' ? 'success' : 'failure'
  const resourceEffect = getSocialResourceEffect(
    action,
    compatibilityOutcome,
    candidate.targetIds.length
  )
  const compatibilityDeltas = Object.fromEntries(
    candidate.targetIds.map((targetId) => [
      targetId,
      projectRealityAffinity(result.domain.relationships[player.id]?.[targetId]) -
        (beforeAffinities[targetId] ?? 0),
    ])
  )
  const deltas = Object.values(compatibilityDeltas)
  const compatibilityDelta =
    deltas.reduce((sum, delta) => sum + delta, 0) / Math.max(1, deltas.length)
  const primaryTargetId = candidate.targetIds[0] ?? player.id
  _store.dispatch(
    commitRealityOutcome({
      domain: result.domain,
      simulation: result.simulation,
      actorId: player.id,
      energyDelta: -costs.energy,
      changedRelationshipPairs: [
        ...new Map(
          [...(result.changedRelationshipPairs ?? []), ...provocateurRelationshipPairs].map(
            (pair) => [`${pair.sourceId}\u0000${pair.targetId}`, pair] as const
          )
        ).values(),
      ],
      influenceDelta: -costs.influence + resourceEffect.influence,
      infoDelta: -costs.info + resourceEffect.info,
    })
  )
  const latestState = _store.getState() as DriverState
  _store.dispatch(
    recordSocialAction({
      entry: {
        actionId: candidate.actionId,
        realityEventId: result.event.id,
        visibility: result.event.visibility,
        actorId: player.id,
        targetId: primaryTargetId,
        targetIds: candidate.targetIds,
        ...(candidate.backgroundExchange && result.targetResponses?.length
          ? {
              targetReactions: Object.fromEntries(
                result.targetResponses.map(({ targetId, response }) => [targetId, response.kind])
              ),
            }
          : {}),
        ...(candidate.subjectId ? { subjectId: candidate.subjectId } : {}),
        cost: costs.energy,
        costs,
        delta: compatibilityDelta,
        outcome: compatibilityOutcome,
        newEnergy: latestState.social.energyBank[player.id] ?? 0,
        balancesAfter: {
          energy: latestState.social.energyBank[player.id] ?? 0,
          influence: latestState.social.influenceBank[player.id] ?? 0,
          info: latestState.social.infoBank[player.id] ?? 0,
        },
        timestamp: (state.game.week ?? 1) * 1_000_000 + result.event.sequence,
        week: state.game.week,
        phase: state.game.phase,
        source: 'system',
        ...(resourceEffect.influence !== 0 || resourceEffect.info !== 0
          ? {
              yieldsApplied: {
                ...(resourceEffect.influence !== 0 ? { influence: resourceEffect.influence } : {}),
                ...(resourceEffect.info !== 0 ? { info: resourceEffect.info } : {}),
              },
            }
          : {}),
        score: result.score?.total,
        label: result.response?.kind ?? 'Resolved',
      },
    })
  )
  return true
}

type HumanRouteResult = 'scheduled' | 'deferred' | 'blocked'

interface CandidateMove {
  actionId: string
  targetIds: string[]
  subjectId?: string
  reason: string
  relationshipIntent?: RealityRelationshipIntentKind
  backgroundExchange?: BackgroundExchange
}

const MAX_TICKS = () => socialConfig.maxTicksPerPhase

let _store: StoreAPI | null = null
let _timer: ReturnType<typeof setInterval> | null = null
let _running = false
let _tickCount = 0
let _actionsExecuted = 0
let _epoch = 0
let _activePhaseKey: string | null = null
let _cycle: AiTickCycle | null = null
let _cancelScheduledWork: (() => void) | null = null
let _pausedForBackground = false
let _synchronous = false

const CANDIDATE_ATTEMPTS_PER_TICK = 4
const AI_SLICE_BUDGET_MS = 4

interface AiTickCycle {
  epoch: number
  phaseKey: string
  players: DriverPlayer[]
  actionCounts: Record<string, number>
  playerIndex: number
  attempt: number
}

function getPhaseKey(state: DriverState): string {
  const roster = state.game.players
    .map((player) => `${player.id}:${player.status}:${player.isUser === true ? 'human' : 'ai'}`)
    .join(',')
  return [
    state.game.seed ?? '',
    state.game.week ?? '',
    state.game.phase ?? '',
    state.game.mode ?? '',
    state.game.publicModeEnabled === true,
    state.game.dramaSocialMode === true,
    state.game.lohId ?? '',
    state.game.posWinnerId ?? '',
    roster,
  ].join(':')
}

function systemActionCountsThisPhase(state: DriverState): Record<string, number> {
  const history = getPersistentSocialHistory(state.social as SocialStateWithHistory)
  const counts: Record<string, number> = {}
  for (const entry of history) {
    if (
      entry.source === 'system' &&
      entry.week === state.game.week &&
      entry.phase === state.game.phase
    ) {
      counts[entry.actorId] = (counts[entry.actorId] ?? 0) + 1
    }
  }
  return counts
}

function hasAvailableAiWork(
  state: DriverState,
  aiPlayers: readonly DriverPlayer[],
  budgets: Record<string, number>,
  actionCounts = systemActionCountsThisPhase(state)
): boolean {
  return aiPlayers.some(
    (player) =>
      (budgets[player.id] ?? 0) > 0 &&
      (actionCounts[player.id] ?? 0) < socialConfig.maxActionsPerPlayer
  )
}

export function setStore(store: StoreAPI): void {
  if (_store && _store !== store) stop()
  _store = store
}

export function start(): void {
  if (!_store || _running) return

  const state = _store.getState() as DriverState
  const aiPlayers = getAIPlayers(state)
  const budgets = state.social?.energyBank ?? {}
  const actionCounts = systemActionCountsThisPhase(state)
  if (!hasAvailableAiWork(state, aiPlayers, budgets, actionCounts)) return

  _running = true
  _tickCount = 0
  _actionsExecuted = 0
  _epoch += 1
  _activePhaseKey = getPhaseKey(state)

  if (socialConfig.verbose) {
    console.debug(
      '[socialAIDriver] started – AI players:',
      aiPlayers.map((player) => player.id)
    )
  }

  if (typeof document !== 'undefined' && document.hidden) {
    _pausedForBackground = true
    return
  }
  _pausedForBackground = false
  _timer = setInterval(tick, socialConfig.tickIntervalMs)
}

export function stop(): void {
  _running = false
  _epoch += 1
  _cycle = null
  _activePhaseKey = null
  _pausedForBackground = false
  cancelScheduledWork()
  clearTimer()

  if (socialConfig.verbose) {
    console.debug(`[socialAIDriver] stopped – ticks: ${_tickCount}, actions: ${_actionsExecuted}`)
  }
}

export function getStatus(): {
  running: boolean
  tickCount: number
  actionsExecuted: number
} {
  return { running: _running, tickCount: _tickCount, actionsExecuted: _actionsExecuted }
}

/** Drain one simulation social window through the production action loop.
 * No browser timers or frame deadlines; budgets, attempts and action caps still apply.
 * Kept opt-in so visible gameplay retains its frame-sliced scheduling. */
export function runCurrentPhaseSynchronously(): number {
  stop()
  if (!_store) return 0
  const state = _store.getState() as DriverState
  if (!['social_1', 'social_2'].includes(state.game.phase ?? '')) return 0
  _running = true
  _tickCount = 0
  _actionsExecuted = 0
  _activePhaseKey = getPhaseKey(state)
  _synchronous = true
  try {
    while (_running) tick()
    return _actionsExecuted
  } finally {
    _synchronous = false
    stop()
  }
}

/** Safety negotiations have a live decision window between the two social rounds. */
export function runStrategicCheckpoint(): number {
  if (!_store) return 0
  const state = _store.getState() as DriverState
  if (
    state.game.mode === 'survival' ||
    state.game.weekendInterlude?.active ||
    state.game.phase !== 'pos_results'
  )
    return 0
  let count = 0
  for (const actor of getAIPlayers(state)) {
    const fresh = _store.getState() as DriverState
    const candidate = candidateForPlayer(fresh, actor, 0)
    if (
      candidate &&
      ['ask_use_safety', 'ask_hold_safety', 'suggest_replacement', 'ask_safety_plan'].includes(
        candidate.actionId
      ) &&
      executeCandidate(fresh, actor, candidate)
    )
      count++
  }
  return count
}

/** Give unfinished campaigns one bounded chance before the decision locks. */
export function runHousemateDecisionCheckpoint(): number {
  if (!_store) return 0
  const state = _store.getState() as DriverState
  const { phase, liveSeason, week, gameId } = state.game
  if (
    !gameId ||
    liveSeason?.houseStoryVersion !== 2 ||
    state.game.weekendInterlude?.active ||
    getEffectiveSocialMode(state) !== 'drama'
  )
    return 0
  const needed =
    phase === 'social_1' ? 'pitch_target' : phase === 'social_2' ? 'rally_votes_against' : null
  if (!needed) return 0

  const counts = systemActionCountsThisPhase(state)
  let resolved = 0
  for (const actor of getAIPlayers(state)) {
    if (resolved >= 3 || (counts[actor.id] ?? 0) >= socialConfig.maxActionsPerPlayer) continue
    const fresh = _store.getState() as DriverState
    const move = planAiCampaignMove(fresh, actor.id)
    if (
      !move ||
      move.actionId !== needed ||
      move.targetIds.length !== 1 ||
      fresh.game.players.some(({ id, isUser }) => id === move.targetIds[0] && isUser)
    )
      continue
    const action = getActionById(move.actionId)
    if (
      !action ||
      !canAfford(actor.id, normalizeActionCosts(action, 1, true)) ||
      !validateSocialExecution(fresh, {
        action,
        actorId: actor.id,
        targetIds: move.targetIds,
        subjectId: move.subjectId,
        requireCompleteSelection: true,
        allowAIOnly: true,
      }).eligible
    )
      continue
    const backgroundExchange = markBackgroundCampaign(
      gameId,
      fresh.social.reality,
      { day: week, phase },
      actor.id,
      move.actionId,
      move.targetIds[0],
      move.subjectId
    )
    if (backgroundExchange && executeCandidate(fresh, actor, { ...move, backgroundExchange }))
      resolved++
  }
  return resolved
}

export const socialAIDriver = {
  setStore,
  start,
  stop,
  getStatus,
  runCurrentPhaseSynchronously,
  runStrategicCheckpoint,
  runHousemateDecisionCheckpoint,
}

function getAIPlayers(state: DriverState): DriverPlayer[] {
  return (state.game?.players ?? []).filter(
    (player) => !player.isUser && player.status !== 'evicted' && player.status !== 'jury'
  )
}

function clearTimer(): void {
  if (_timer !== null) {
    clearInterval(_timer)
    _timer = null
  }
}

function cancelScheduledWork(): void {
  _cancelScheduledWork?.()
  _cancelScheduledWork = null
}

function scheduleWork(cycle: AiTickCycle): void {
  if (!_running || _pausedForBackground || _cancelScheduledWork) return
  const callback = () => {
    _cancelScheduledWork = null
    processTickSlice(cycle)
  }
  if (typeof requestAnimationFrame === 'function') {
    const frame = requestAnimationFrame(callback)
    _cancelScheduledWork = () => cancelAnimationFrame(frame)
  } else {
    const timeout = setTimeout(callback, 0)
    _cancelScheduledWork = () => clearTimeout(timeout)
  }
}

function isCycleCurrent(cycle: AiTickCycle): boolean {
  if (!_store || !_running || cycle.epoch !== _epoch || cycle !== _cycle) return false
  const currentState = _store.getState() as DriverState
  if (getPhaseKey(currentState) !== cycle.phaseKey) {
    stop()
    return false
  }
  return true
}

function finishTickCycle(cycle: AiTickCycle): void {
  if (!isCycleCurrent(cycle)) return
  _cycle = null
  if (!socialConfig.allowOverspend && _store) {
    const updatedState = _store.getState() as DriverState
    const updatedBudgets = updatedState.social?.energyBank ?? {}
    if (!hasAvailableAiWork(updatedState, cycle.players, updatedBudgets, cycle.actionCounts)) stop()
  }
}

function processTickSlice(cycle: AiTickCycle): void {
  if (!isCycleCurrent(cycle) || !_store) return
  const deadline = _synchronous
    ? Infinity
    : (typeof performance !== 'undefined' ? performance.now() : Date.now()) + AI_SLICE_BUDGET_MS

  while (_store && _running && cycle.epoch === _epoch && cycle === _cycle) {
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now()
    if (!_synchronous && now >= deadline) {
      scheduleWork(cycle)
      return
    }
    if (cycle.playerIndex >= cycle.players.length) {
      finishTickCycle(cycle)
      return
    }

    const player = cycle.players[cycle.playerIndex]
    // One fresh snapshot serves the budget check and actor lookup. The previous
    // loop read the Redux store twice per candidate attempt, including attempts
    // that could not act.
    const freshState = _store.getState() as DriverState
    if ((freshState.social?.energyBank[player.id] ?? 0) <= 0) {
      cycle.playerIndex += 1
      cycle.attempt = 0
      continue
    }

    if ((cycle.actionCounts[player.id] ?? 0) >= socialConfig.maxActionsPerPlayer) {
      cycle.playerIndex += 1
      cycle.attempt = 0
      continue
    }

    if (cycle.attempt >= CANDIDATE_ATTEMPTS_PER_TICK) {
      cycle.playerIndex += 1
      cycle.attempt = 0
      continue
    }

    const attempt = cycle.attempt
    cycle.attempt += 1
    const currentPlayer = freshState.game.players.find((entry) => entry.id === player.id)
    if (
      !currentPlayer ||
      currentPlayer.isUser ||
      currentPlayer.status === 'evicted' ||
      currentPlayer.status === 'jury'
    ) {
      cycle.playerIndex += 1
      cycle.attempt = 0
      continue
    }
    const candidate = candidateForPlayer(freshState, currentPlayer, attempt)
    if (candidate && executeCandidate(freshState, currentPlayer, candidate)) {
      _actionsExecuted += 1
      cycle.actionCounts[player.id] = (cycle.actionCounts[player.id] ?? 0) + 1
      // A synchronous action can move the game into another phase. Check that
      // immediately, while avoiding a full roster-derived phase key on every
      // candidate attempt.
      if (!isCycleCurrent(cycle)) return
      cycle.playerIndex += 1
      cycle.attempt = 0
    }
  }
}

function onVisibilityChange(): void {
  if (!_running || typeof document === 'undefined') return
  if (document.hidden) {
    _pausedForBackground = true
    clearTimer()
    cancelScheduledWork()
    return
  }

  if (!_pausedForBackground) return
  _pausedForBackground = false
  if (_store && getPhaseKey(_store.getState() as DriverState) !== _activePhaseKey) {
    stop()
    return
  }
  _timer = setInterval(tick, socialConfig.tickIntervalMs)
  if (_cycle) scheduleWork(_cycle)
}

const PROVOCATEUR_CONFLICT_ACTIONS = new Set(['confront', 'startFight', 'public_callout'])

/**
 * AI background moves still need to arrive as real scenes, not anonymous
 * `background_*` messages. These routes give their copy, player choices, and
 * resolution the same scenario-specific treatment as autonomous interactions.
 */
export function getHumanFacingActionScenario(actionId: string): string {
  return getIncomingActionContent(actionId)?.scenarioKey ?? 'generic_check_in'
}

function pickHumanFacingText(
  actionId: string,
  actorId: string,
  playerName: string,
  week: number,
  phase: string,
  subjectName: string | undefined,
  sequence: number
): { text: string; scenarioKey: string; variantFamilyId: string; variantId: string } {
  const scenarioKey = getHumanFacingActionScenario(actionId)
  const variantFamilies = SCENARIO_VARIANT_POOLS[scenarioKey]
  const variants = ['I wanted to talk to you directly.']
  const random = createDeterministicSocialRandom([actorId, actionId, week, phase, sequence])
  const actionOpening = pickIncomingActionOpening(
    actionId,
    Math.floor(random() * 1_000_000),
    playerName,
    subjectName
  )
  if (actionOpening) {
    return {
      text: actionOpening.text,
      scenarioKey,
      variantFamilyId: actionOpening.familyId,
      variantId: actionOpening.variantId,
    }
  }
  if (variantFamilies?.length) {
    const { text, familyId, variantId } = pickVariantText(
      variantFamilies,
      getVoiceProfile(actorId),
      new Set(),
      0,
      random,
      new Set()
    )
    return {
      text: text.replaceAll('{player}', playerName),
      scenarioKey,
      variantFamilyId: familyId,
      variantId,
    }
  }
  const text = variants[Math.floor(random() * variants.length)] ?? variants[0]
  return {
    text,
    scenarioKey,
    variantFamilyId: `legacy_background_${actionId}`,
    variantId: `legacy_background_${actionId}:${variants.indexOf(text)}`,
  }
}

function routeHumanFacingAction(
  actorId: string,
  actionId: string,
  subjectId: string | undefined,
  costs: { energy: number; influence: number; info: number },
  sceneTargetIds?: string[],
  backgroundExchange?: BackgroundExchange
): HumanRouteResult {
  if (!_store) return 'blocked'
  // Pregnancy results use a dedicated game-state action and are resolved by
  // executeRealityCandidate rather than this generic social conversation.
  if (actionId === 'pregnancy_test') return 'blocked'
  const type = getIncomingActionContent(actionId)?.interactionType ?? 'other'

  const current = _store.getState() as DriverState
  const human = current.game.players.find((player) => player.isUser)
  if (!human) return 'blocked'
  const subjectName = subjectId
    ? (current.game.players.find((player) => player.id === subjectId)?.name ?? subjectId)
    : undefined

  if (actionId === 'nominate') {
    const isProtected =
      current.game.posWinnerId === human.id ||
      current.game.povProtectedIds?.includes(human.id) ||
      human.status.includes('pos')
    const relationship = current.social.relationships[actorId]?.[human.id]
    const isTrustedAlly =
      (relationship?.affinity ?? 0) >= 30 || relationship?.tags.includes('alliance') === true
    if (isProtected || current.game.lohId !== actorId || isTrustedAlly) return 'blocked'
  }

  const week = current.game.week ?? 1
  const phase = current.game.phase
  const deterministicSequence = current.social.reality.nextSequence
  const now = week * 1_000_000 + deterministicSequence
  const scheduled = current.social.scheduledIncomingInteractions ?? []
  const pending = buildPendingIncomingInteractions(
    current.social.incomingInteractions ?? [],
    scheduled
  )
  const storyThreadId =
    backgroundExchange?.kind === 'warning_shared' ? backgroundExchange.threadId : undefined
  const story = storyThreadId ? current.social.reality.threads[storyThreadId] : undefined
  const campaign = story?.backgroundExchange
  if (
    storyThreadId &&
    (!campaign ||
      campaign.sourceTargetId !== actorId ||
      campaign.subjectId !== human.id ||
      campaign.relays.some((relay) => relay.recipientId === human.id) ||
      [...pending, ...(current.social.incomingInteractions ?? [])].some(
        (entry) =>
          entry.payload?.backgroundThreadId === storyThreadId ||
          (entry.createdWeek === week &&
            entry.createdPhase === phase &&
            typeof entry.payload?.backgroundThreadId === 'string')
      ))
  )
    return 'deferred'
  const strategicActions = new Set([
    'pitch_target',
    'suggest_replacement',
    'rally_votes_against',
    'ask_use_safety',
    'ask_hold_safety',
    'ask_safety_plan',
    'proposeAlliance',
    'protect',
  ])
  const strategic = strategicActions.has(actionId)
  const contacts = pending.filter(
    (entry) => entry.createdWeek === week && entry.payload?.source === 'background_social'
  )
  const matchingContacts = contacts.filter(
    (entry) => strategicActions.has(String(entry.payload?.originActionId)) === strategic
  )
  if (
    matchingContacts.length >= (strategic ? 3 : 2) ||
    pending.filter((entry) => entry.createdWeek === week).length >=
      socialConfig.incomingInteractionConfig.maxPerWeek
  ) {
    return 'deferred'
  }

  const mode = getEffectiveSocialMode(current)
  const content = pickHumanFacingText(
    actionId,
    actorId,
    human.name ?? 'you',
    week,
    phase,
    subjectName,
    deterministicSequence
  )
  const directDecision = getIncomingInteractionValidityRule(content.scenarioKey)?.directDecision
  const bg = resolveLanguagePreference(current.settings?.localization?.language) === 'bg-BG'
  const warningText =
    campaign && subjectName
      ? campaign.sourceActionId === 'rally_votes_against'
        ? bg
          ? `${subjectName} ме помоли да гласувам срещу теб. Не знам с кого още е обсъждал вота.`
          : `${subjectName} asked me to vote you out. I don't know who else they talked to.`
        : bg
          ? `${subjectName} предложи да те номинират. Чух предложението, без да знам докъде е стигнало.`
          : `${subjectName} brought your name up as a nominee. I heard the pitch, and I don't know how far it went.`
      : undefined
  const interaction = createIncomingInteraction({
    id: `ai-action-${actionId}-${actorId}-${deterministicSequence}`,
    fromId: actorId,
    type,
    text: warningText ?? content.text,
    week,
    phase,
    mode,
    ...(storyThreadId
      ? {
          expiresAtWeek: week,
          deadlinePhase: phase === 'social_2' ? 'live_vote' : 'nomination_results',
        }
      : {}),
    payload: {
      originActionId: actionId,
      scenarioKey: content.scenarioKey,
      ...(strategic
        ? { dedupeGroup: `decision:${content.scenarioKey}:${week}:${subjectId ?? ''}` }
        : {}),
      variantFamilyId: content.variantFamilyId,
      variantId: content.variantId,
      source: 'background_social',
      ...(storyThreadId ? { backgroundThreadId: storyThreadId } : {}),
      ...(actionId === 'group_chat' ? { groupScene: true } : {}),
      ...(actionId === 'ask_safety_plan' ||
      actionId === 'ask_hold_safety' ||
      directDecision === 'vote'
        ? { nominationBlockIds: [...(current.game.nomineeIds ?? [])] }
        : {}),
      ...(subjectId ? { subjectId } : {}),
    },
  })
  const priority = getIncomingInteractionPriority(type, content.scenarioKey)
  if (
    getInteractionDedupeReason({
      interaction,
      priority,
      pendingInteractions: pending,
      week,
    })
  ) {
    return 'deferred'
  }

  const deliveredThisPhase =
    current.social.incomingInteractionDelivery?.lastDeliveryPhase === phase &&
    current.social.incomingInteractionDelivery?.lastDeliveryWeek === week
      ? current.social.incomingInteractionDelivery.deliveredThisPhase
      : 0
  const slot = assignDeliverySlot({
    phase,
    week,
    priority,
    slotCounts: buildDeliverySlotCounts(scheduled, phase, week, deliveredThisPhase),
    interaction,
    visibleActiveCount: (current.social.incomingInteractions ?? []).filter(
      (entry) => !entry.resolved && isIncomingInteractionActionable(entry)
    ).length,
  })
  if (!slot) return 'deferred'
  const scheduledInteraction = { ...slot, interaction, priority, scheduledAt: now }
  if (
    isScheduledIncomingInteractionInvalidated(
      scheduledInteraction,
      current.game,
      current.social.reality
    )
  )
    return 'blocked'

  let simulation = current.social.realitySimulation
  if (!simulation.rng) {
    simulation = createInitialRealitySimulationState(
      deriveRealitySimulationSeed(current.game.seed ?? 0, `social:${current.game.week}`)
    )
  }
  const contract = getRealityActionContract(actionId)
  if (!contract) return 'blocked'
  const targetIds = sceneTargetIds?.length ? sceneTargetIds : [human.id]
  const realityResult = runRealityOpportunity({
    domain: current.social.reality,
    simulation,
    opportunity: {
      actorId,
      direction: targetIds.length > 1 ? 'GROUP' : 'AI_TO_HUMAN',
      context: buildRealityContext(current),
      actors: buildRealityActors(current),
      candidates: [{ action: contract, targetIds, subjectId }],
    },
  })
  if (!realityResult.interaction || realityResult.event) return 'blocked'
  let realityDomain = realityResult.domain
  let changedRelationshipPairs: Array<{ sourceId: string; targetId: string }> = []
  const provocateurSeason = current.social.reality.relationshipAutonomy.provocateurSeason
  const provocateurRole = provocateurSeason?.roles.find((role) => role.actorId === actorId)
  if (
    mode === 'drama' &&
    provocateurSeason?.targetId === human.id &&
    provocateurRole &&
    PROVOCATEUR_CONFLICT_ACTIONS.has(actionId)
  ) {
    const domainDraft = createDraft(realityDomain)
    changedRelationshipPairs =
      registerProvocateurConflict(domainDraft, {
        actorId,
        targetId: human.id,
        at: { day: week, phase },
        cause: provocateurRole.cause,
      })?.changedRelationshipPairs ?? []
    realityDomain = finishDraft(domainDraft)
  }
  interaction.payload ??= {}
  interaction.payload.realityInteractionId = realityResult.interaction.id
  _store.dispatch(commitRealityDomainUpdate({ domain: realityDomain, changedRelationshipPairs }))
  _store.dispatch(replaceRealitySimulation(realityResult.simulation))

  _store.dispatch(applyEnergyDelta({ playerId: actorId, delta: -costs.energy }))
  if (costs.influence > 0) {
    _store.dispatch(applyInfluenceDelta({ playerId: actorId, delta: -costs.influence }))
  }
  if (costs.info > 0) {
    _store.dispatch(applyInfoDelta({ playerId: actorId, delta: -costs.info }))
  }
  _store.dispatch(scheduleIncomingInteraction(scheduledInteraction))
  if (directDecision && slot.scheduledForWeek === week && slot.scheduledForPhase === phase) {
    deliverScheduledIncomingInteractionsForPhase(phase, {
      dispatch: _store.dispatch,
      getState: () => _store!.getState() as DriverState,
    })
  }
  return 'scheduled'
}

function groupTargets(state: DriverState, actorId: string, maximum = 3): string[] {
  return state.game.players
    .filter(
      (player) => player.id !== actorId && player.status !== 'evicted' && player.status !== 'jury'
    )
    .sort(
      (left, right) =>
        (state.social.relationships[actorId]?.[right.id]?.affinity ?? 0) -
          (state.social.relationships[actorId]?.[left.id]?.affinity ?? 0) ||
        left.id.localeCompare(right.id)
    )
    .slice(0, maximum)
    .map((player) => player.id)
}

function relationshipCandidateForPlayer(
  state: DriverState,
  player: DriverPlayer
): CandidateMove | null {
  const at = { day: state.game.week ?? 1, phase: state.game.phase ?? 'social_1' }
  const core = readNpcPlan(state.game, player.id)?.coreIds ?? []
  const { reality } = state.social
  const progressive = usesLiveSocialProgression(state.game)
  const meeting = progressive && liveSocialStage(at.day) === 'introductions'
  const alreadyApproached = new Set(
    progressive
      ? reality.events
          .slice(-80)
          .filter((event) => event.day === at.day && event.actorId === player.id && event.actionId)
          .flatMap((event) => event.targetIds)
      : []
  )
  const target = state.game.players
    .filter(
      (candidate) =>
        candidate.id !== player.id &&
        !candidate.isUser &&
        candidate.status !== 'evicted' &&
        candidate.status !== 'jury' &&
        !alreadyApproached.has(candidate.id)
    )
    .map((candidate) => ({
      candidate,
      beat: planRelationshipStoryBeat(reality, {
        ownerId: player.id,
        targetId: candidate.id,
        at,
        characterAware: state.game.liveSeason?.houseStoryVersion === 2,
        romanceEnabled: state.settings?.gameUX?.romanceStorylines !== false,
      }),
    }))
    .filter((entry): entry is { candidate: DriverPlayer; beat: NonNullable<typeof entry.beat> } =>
      Boolean(entry.beat)
    )
    .sort(
      (left, right) =>
        (meeting
          ? Number(hasSpentTimeTogether(reality, player.id, left.candidate.id)) -
            Number(hasSpentTimeTogether(reality, player.id, right.candidate.id))
          : 0) ||
        Number(right.beat.intent === 'RECRUIT' && core.includes(right.candidate.id)) -
          Number(left.beat.intent === 'RECRUIT' && core.includes(left.candidate.id)) ||
        (state.social.reality.relationshipAutonomy.intents[
          `relationship-intent:${player.id}:${right.candidate.id}:${right.beat.intent}`
        ]?.continuationPressure ?? 0) -
          (state.social.reality.relationshipAutonomy.intents[
            `relationship-intent:${player.id}:${left.candidate.id}:${left.beat.intent}`
          ]?.continuationPressure ?? 0) ||
        left.candidate.id.localeCompare(right.candidate.id)
    )[0]
  if (!target) return null
  const intent = meeting ? 'CONNECT' : target.beat.intent
  const preferredAction =
    intent === 'RECRUIT' || (!progressive && intent === 'MAINTAIN_COMMITMENT')
      ? 'proposeAlliance'
      : intent === 'EXPLORE_ROMANCE' || intent === 'MAINTAIN_ROMANCE'
        ? 'flirt'
        : intent === 'CONFRONT' || intent === 'SEEK_REASSURANCE'
          ? 'confront'
          : intent === 'REPAIR'
            ? 'repair_bond'
            : meeting
              ? 'compliment'
              : 'share_personal_story'
  const familiar = hasSpentTimeTogether(reality, player.id, target.candidate.id)
  const actionId =
    progressive && !canInitiateProgressiveSocialMove(at.day, preferredAction, familiar)
      ? 'compliment'
      : preferredAction
  return {
    actionId,
    targetIds: [target.candidate.id],
    reason: `persistent ${target.beat.storyFamily} storyline`,
    relationshipIntent: actionId === preferredAction ? intent : 'CONNECT',
  }
}

function pregnancyCandidateForPlayer(
  state: DriverState,
  player: DriverPlayer,
  attempt: number
): CandidateMove | null {
  if (attempt !== 0 || !state.game.pregnancyStory) return null
  const candidates = state.game.players
    .filter(
      (candidate) =>
        candidate.id !== player.id &&
        !candidate.isUser &&
        candidate.status !== 'evicted' &&
        candidate.status !== 'jury'
    )
    .map((candidate) => {
      const arc = state.social.dramaNetwork.arcs.find(
        (entry) =>
          entry.status === 'active' &&
          entry.type === 'romance' &&
          ['established', 'climax'].includes(entry.stage) &&
          entry.participantIds.includes(player.id) &&
          entry.participantIds.includes(candidate.id)
      )
      const relationshipScore = state.social.relationships[player.id]?.[candidate.id]?.affinity ?? 0
      const eligibility = getPregnancyEligibility({
        actor: player,
        target: candidate,
        currentDay: state.game.week,
        story: state.game.pregnancyStory,
        reality: state.social.reality,
        romanceActive: Boolean(arc),
        relationshipScore,
      })
      return { candidate, eligibility, relationshipScore }
    })
    .filter((entry) => entry.eligibility.eligible)
    .filter((entry) => {
      if (entry.relationshipScore >= 75) return true
      const identity = entry.candidate.aiGameIdentity
      const highDrama =
        identity?.archetype === 'chaos_agent' ||
        identity?.archetype === 'opportunist' ||
        identity?.temperament === 'impulsive'
      return highDrama && entry.relationshipScore >= 65
    })
    .sort(
      (left, right) =>
        right.relationshipScore - left.relationshipScore ||
        left.candidate.id.localeCompare(right.candidate.id)
    )
  const selected = candidates[0]
  if (!selected) return null
  if (
    !shouldAcceptPregnancyAttempt({
      target: selected.candidate,
      proposer: player,
      prospectivePartnerId: selected.candidate.id,
      story: state.game.pregnancyStory,
      relationshipScore: selected.relationshipScore,
      seed: state.game.seed,
      day: state.game.week,
    })
  ) {
    return null
  }
  return {
    actionId: 'try_for_baby',
    targetIds: [selected.candidate.id],
    reason: 'an established romantic relationship is ready for a life-changing choice',
  }
}

function pregnancyTestCandidateForPlayer(
  state: DriverState,
  player: DriverPlayer,
  attempt: number
): CandidateMove | null {
  if (attempt !== 0 || !state.game.pregnancyStory) return null
  const pending = state.game.pregnancyStory.attempts
    .filter(
      (entry) =>
        entry.status === 'PENDING' &&
        entry.participantIds.includes(player.id) &&
        isPregnancyResultAvailable(entry, state.game.week)
    )
    .sort((left, right) => right.attemptDay - left.attemptDay)[0]
  if (!pending) return null
  const targetId = pending.participantIds.find((id) => id !== player.id)
  if (!targetId) return null
  return {
    actionId: 'pregnancy_test',
    targetIds: [targetId],
    reason: 'the result window has opened',
  }
}

function candidateForPlayer(
  state: DriverState,
  player: DriverPlayer,
  attempt: number
): CandidateMove | null {
  const dramaMode = getEffectiveSocialMode(state) === 'drama'
  const progressive = usesLiveSocialProgression(state.game)
  const permitsRomance = state.settings?.gameUX?.romanceStorylines !== false
  const planning = withStrategicPlanningContext(
    {
      players: state.game.players,
      relationships: state.social.relationships,
      week: state.game.week,
      seed: state.game.seed,
    },
    {
      mode: state.game.mode,
      status: state.game.status,
      week: state.game.week,
      publicModeEnabled: state.game.publicModeEnabled,
      coLohIds: state.game.coLohIds,
      cupidArrow: state.game.cupidArrow
        ? { status: state.game.cupidArrow.status, pairs: state.game.cupidArrow.pairs }
        : undefined,
      doubleEviction: state.game.doubleEviction
        ? { weekActive: state.game.doubleEviction.weekActive }
        : undefined,
      povProtectedIds: state.game.povProtectedIds,
      publicSavedNomineeId: state.game.publicSavedNomineeId,
      nominationContext: state.game.nominationContext
        ? { autoNomineeId: state.game.nominationContext.autoNomineeId }
        : undefined,
      weekendInterlude: state.game.weekendInterlude,
      phase: state.game.phase as GameState['phase'],
      players: state.game.players.map((actor) => ({
        id: actor.id,
        status: actor.status as PlayerStatus,
      })),
      lohId: state.game.lohId ?? null,
      posWinnerId: state.game.posWinnerId ?? null,
      nomineeIds: state.game.nomineeIds ?? [],
      voxPopuli: state.game.voxPopuli
        ? {
            status: state.game.voxPopuli.status ?? 'inactive',
            immunityWinnerId: state.game.voxPopuli.immunityWinnerId ?? null,
            autoNomineeId: state.game.voxPopuli.autoNomineeId ?? null,
          }
        : undefined,
    },
    player.id
  )
  const strategicWeightsEnabled = ['classic', 'vox'].includes(
    planning.strategicContext.rules.format
  )
  const voxPopuliActive = planning.strategicContext.rules.format === 'vox'
  const human = state.game.players.find((candidate) => candidate.isUser)
  const nemesis = human ? getActiveRealityNemesis(state.social.reality, player.id, human.id) : null
  const contactBoundary =
    Boolean(nemesis && human) &&
    hasRelationshipBoundary(state.social.reality, human!.id, player.id, 'MINIMIZE_CONTACT')
  const strategicNemesisAction =
    !voxPopuliActive &&
    contactBoundary &&
    nemesis &&
    human &&
    state.game.lohId &&
    state.game.lohId !== human.id &&
    state.game.lohId !== player.id
      ? 'pitch_target'
      : null
  if (contactBoundary && nemesis && !strategicNemesisAction) return null
  const allianceCampaign =
    attempt === 0
      ? getAllianceCampaignMove({
          reality: state.social.reality,
          voxPopuliActive,
          actorId: player.id,
          activeActorIds: state.game.players
            .filter((candidate) => candidate.status !== 'evicted' && candidate.status !== 'jury')
            .map((candidate) => candidate.id),
          eligibleVoterIds: state.game.players
            .filter(
              (candidate) =>
                candidate.status === 'active' || candidate.id === state.game.posWinnerId
            )
            .map((candidate) => candidate.id),
          phase: state.game.phase,
          lohId: state.game.lohId,
          posWinnerId: state.game.posWinnerId,
          atRiskActorIds: state.game.nomineeIds ?? [],
        })
      : null
  const personalCampaign = attempt === 0 ? planAiCampaignMove(state, player.id) : null
  const opportunity = readNpcPlan(state.game, player.id)?.opportunityTargetId
  const campaign =
    opportunity && personalCampaign?.subjectId === opportunity
      ? personalCampaign
      : (allianceCampaign ?? personalCampaign)
  const newHouseStories =
    dramaMode && state.game.liveSeason?.houseStoryVersion === 2 && state.game.gameId
  if (newHouseStories && attempt === 0 && !strategicNemesisAction) {
    const background = findBackgroundSocialOpportunity({
      seasonId: newHouseStories,
      actorId: player.id,
      day: state.game.week,
      phase: state.game.phase,
      seed: state.game.seed,
      players: state.game.players,
      nomineeIds: state.game.nomineeIds,
      reality: state.social.reality,
    })
    if (background && (background.backgroundExchange.kind !== 'personal_check_in' || !campaign)) {
      const action = getActionById(background.actionId)
      if (
        action &&
        validateSocialExecution(state, {
          action,
          actorId: player.id,
          targetIds: background.targetIds,
          subjectId: background.subjectId,
          requireCompleteSelection: true,
          allowAIOnly: true,
        }).eligible &&
        canAfford(player.id, normalizeActionCosts(action, background.targetIds.length, dramaMode))
      )
        return background
    }
  }
  const relationshipCandidate =
    dramaMode && attempt === 0 ? relationshipCandidateForPlayer(state, player) : null
  const pregnancyTestCandidate = dramaMode
    ? pregnancyTestCandidateForPlayer(state, player, attempt)
    : null
  const pregnancyCandidate = dramaMode ? pregnancyCandidateForPlayer(state, player, attempt) : null
  const history = getPersistentSocialHistory(state.social as SocialStateWithHistory)
  const dramaMove =
    dramaMode && attempt === 0
      ? chooseUtilityDramaAIMove({
          actorId: player.id,
          strategicContext: planning.strategicContext,
          strategicWeightsEnabled,
          aiGameIdentity: player.aiGameIdentity,
          players: state.game.players,
          relationships: state.social.relationships,
          memory: state.social.socialMemory,
          network: normalizeDramaSocialNetwork(state.social.dramaNetwork),
          recentActions: history,
          week: state.game.week ?? 0,
          phase: state.game.phase ?? '',
          seed: state.game.seed ?? 0,
          tick: _tickCount,
          // Vox stores the immunity winner in lohId, not a nominating leader.
          lohId: voxPopuliActive ? null : state.game.lohId,
          posWinnerId: state.game.posWinnerId,
          nomineeIds: state.game.nomineeIds,
          reality: state.social.reality,
          povProtectedIds: state.game.povProtectedIds,
        })
      : null

  const policyActionId =
    strategicNemesisAction ??
    campaign?.actionId ??
    pregnancyTestCandidate?.actionId ??
    pregnancyCandidate?.actionId ??
    relationshipCandidate?.actionId ??
    dramaMove?.actionId ??
    chooseActionFor(player.id, {
      ...planning,
      strategicWeightsEnabled,
      observedEvents: state.social.reality?.events,
      players: state.game.players,
      relationships: state.social.relationships,
      week: state.game.week,
      seed: state.game.seed,
      phase: state.game.phase,
      decisionIndex: _tickCount * 5 + attempt,
      recentActions: history,
      socialMemory: state.social.socialMemory,
      availableActionIds: Object.keys(socialConfig.actionWeights).filter((candidateId) => {
        const candidateAction = getActionById(candidateId)
        if (progressive && !canInitiateProgressiveSocialMove(state.game.week, candidateId, true))
          return false
        if (
          !isAISocialActionVisible(candidateId, dramaMode ? 'drama' : 'normal', voxPopuliActive)
        ) {
          return false
        }
        if (!candidateAction) return false
        const allowedPhases = dramaMode
          ? (candidateAction.dramaAllowedPhases ?? candidateAction.allowedPhases)
          : candidateAction.allowedPhases
        if (allowedPhases && !allowedPhases.includes(state.game.phase)) return false
        const requiredActorStatus = dramaMode
          ? (candidateAction.dramaRequiredActorStatus ?? candidateAction.requiredActorStatus)
          : candidateAction.requiredActorStatus
        return (
          !requiredActorStatus || requiredActorStatus.some((status) => status === player.status)
        )
      }),
    } as Parameters<typeof chooseActionFor>[1])
  const allianceBias = allianceIdentityBias(player.aiGameIdentity)
  const actionId =
    !relationshipCandidate &&
    !pregnancyCandidate &&
    !pregnancyTestCandidate &&
    !dramaMove &&
    !campaign &&
    (!progressive || liveSocialStage(state.game.week) !== 'introductions') &&
    allianceBias >= 20 &&
    policyActionId !== 'proposeAlliance' &&
    (_tickCount + attempt + player.id.length) % 5 === 0
      ? 'proposeAlliance'
      : policyActionId
  if (actionId === 'idle') return null

  const action = getActionById(actionId)
  if (!action) return null
  const mode = resolveActionTargetMode(action, dramaMode)
  let targetIds: string[] = []
  let subjectId: string | undefined

  if (mode === 'none') {
    targetIds = []
  } else if (mode === 'multi') {
    targetIds = groupTargets(state, player.id, action.maxTargets ?? 3)
  } else if (strategicNemesisAction && human) {
    targetIds = [state.game.lohId!]
    subjectId = human.id
  } else if (campaign) {
    targetIds = campaign.targetIds
    subjectId = campaign.subjectId
  } else if (pregnancyTestCandidate) {
    targetIds = pregnancyTestCandidate.targetIds
  } else if (pregnancyCandidate) {
    targetIds = pregnancyCandidate.targetIds
  } else if (relationshipCandidate) {
    targetIds = relationshipCandidate.targetIds
  } else if (dramaMove) {
    targetIds = [dramaMove.targetId]
    subjectId = dramaMove.subjectId
  } else {
    const selected = chooseTargetsFor(player.id, actionId, {
      ...planning,
      strategicWeightsEnabled,
      observedEvents: state.social.reality?.events,
      players: state.game.players,
      relationships: state.social.relationships,
      week: state.game.week,
      seed: state.game.seed,
      phase: state.game.phase,
      decisionIndex: _tickCount * 5 + attempt,
      recentActions: history,
      socialMemory: state.social.socialMemory,
      dramaMode,
    } as Parameters<typeof chooseTargetsFor>[2])
    targetIds = selected.length > 0 ? [selected[0]] : []
    subjectId = selected[1]
  }

  if (
    (!permitsRomance && actionId === 'flirt') ||
    (progressive &&
      !canInitiateProgressiveSocialMove(
        state.game.week,
        actionId,
        targetIds.length > 0 &&
          targetIds.every((targetId) =>
            hasSpentTimeTogether(state.social.reality, player.id, targetId)
          )
      ))
  )
    return null

  const eligibility = validateSocialExecution(state, {
    action,
    actorId: player.id,
    targetIds,
    subjectId,
    requireCompleteSelection: true,
    allowAIOnly: true,
  })
  if (!eligibility.eligible) return null

  const costs = normalizeActionCosts(action, targetIds.length, dramaMode)
  if (!canAfford(player.id, costs)) return null

  return {
    actionId,
    targetIds,
    subjectId,
    reason:
      pregnancyTestCandidate?.reason ??
      pregnancyCandidate?.reason ??
      relationshipCandidate?.reason ??
      campaign?.reason ??
      dramaMove?.reason ??
      `contextual policy attempt ${attempt + 1}`,
    relationshipIntent: relationshipCandidate?.relationshipIntent,
    ...(campaign &&
    newHouseStories &&
    actionId === campaign.actionId &&
    targetIds.length === 1 &&
    !state.game.players.find(({ id }) => id === targetIds[0])?.isUser
      ? {
          backgroundExchange: markBackgroundCampaign(
            newHouseStories,
            state.social.reality,
            { day: state.game.week, phase: state.game.phase },
            player.id,
            actionId,
            targetIds[0],
            subjectId
          ),
        }
      : {}),
  }
}

function executeCandidate(
  state: DriverState,
  player: DriverPlayer,
  candidate: CandidateMove
): boolean {
  const dramaMode = getEffectiveSocialMode(state) === 'drama'
  const action = getActionById(candidate.actionId)
  if (!action) return false
  const mode = resolveActionTargetMode(action, dramaMode)
  const costs = normalizeActionCosts(action, candidate.targetIds.length, dramaMode)
  const primaryTargetId = candidate.targetIds[0]
  const primaryTarget = state.game.players.find((target) => target.id === primaryTargetId)
  const usesDedicatedPregnancyFlow = candidate.actionId === 'pregnancy_test'

  if (!usesDedicatedPregnancyFlow && primaryTarget?.isUser && mode !== 'multi') {
    const route = routeHumanFacingAction(
      player.id,
      candidate.actionId,
      candidate.subjectId,
      costs,
      [primaryTarget.id],
      candidate.backgroundExchange
    )
    if (route === 'scheduled') return true
    if (route === 'blocked' || route === 'deferred') return false
  }

  if (
    !usesDedicatedPregnancyFlow &&
    mode === 'multi' &&
    candidate.targetIds.some(
      (targetId) => state.game.players.find((target) => target.id === targetId)?.isUser
    )
  ) {
    const route = routeHumanFacingAction(
      player.id,
      candidate.actionId,
      candidate.subjectId,
      costs,
      candidate.targetIds
    )
    if (route === 'scheduled') return true
    if (route === 'blocked' || route === 'deferred') return false
  }

  if (dramaMode) return executeRealityCandidate(state, player, candidate)

  if (mode === 'multi') {
    return executeGroupAction(player.id, candidate.targetIds, candidate.actionId, {
      source: 'system',
    }).success
  }
  return executeAction(
    player.id,
    mode === 'none' ? player.id : primaryTargetId,
    candidate.actionId,
    {
      source: 'system',
      subjectId: candidate.subjectId,
    }
  ).success
}

function tick(): void {
  if (!_store || !_running || _pausedForBackground) {
    clearTimer()
    return
  }
  // A slow cycle is allowed to finish across multiple browser frames; missed
  // interval callbacks are dropped instead of creating overlapping work.
  if (_cycle) return

  const state = _store.getState() as DriverState
  const phaseKey = getPhaseKey(state)
  if (phaseKey !== _activePhaseKey) {
    stop()
    return
  }
  _tickCount += 1
  const human = state.game.players.find((player) => player.isUser)
  if (getEffectiveSocialMode(state) === 'drama' && human) {
    const draft = createDraft(state.social.reality)
    const nemesis = startAutonomousNemesisIfReady(draft, {
      targetId: human.id,
      candidateIds: state.game.players
        .filter(
          (player) => !player.isUser && player.status !== 'evicted' && player.status !== 'jury'
        )
        .map((player) => player.id),
      seed: state.game.seed ?? 0,
      at: { day: state.game.week ?? 1, phase: state.game.phase ?? 'social_1' },
      humanHasPower: state.game.lohId === human.id || state.game.posWinnerId === human.id,
    })
    const nemesisPair = nemesis ? { sourceId: nemesis.ownerId, targetId: nemesis.targetId } : null
    const domain = finishDraft(draft)
    if (nemesisPair) {
      _store.dispatch(
        commitRealityDomainUpdate({
          domain,
          changedRelationshipPairs: [
            nemesisPair,
            { sourceId: nemesisPair.targetId, targetId: nemesisPair.sourceId },
          ],
        })
      )
    }
  }
  const aiPlayers = getAIPlayers(state)
  const budgets = state.social?.energyBank ?? {}
  const actionCounts = systemActionCountsThisPhase(state)

  if (_tickCount >= MAX_TICKS()) {
    stop()
    return
  }
  if (!hasAvailableAiWork(state, aiPlayers, budgets, actionCounts)) {
    stop()
    return
  }

  _cycle = {
    epoch: _epoch,
    phaseKey,
    players: aiPlayers,
    actionCounts,
    playerIndex: 0,
    attempt: 0,
  }
  processTickSlice(_cycle)
}

if (typeof window !== 'undefined') {
  ;(window as unknown as Record<string, unknown>)['__smAutoDriver'] = {
    start,
    stop,
    getStatus,
  }
}

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', onVisibilityChange)
}

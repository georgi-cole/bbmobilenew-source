import {
  applyWeekSeedBatchToSocialState,
  applyWeekSeedLegacyRelationshipUpdate,
  applyWeekSeedAmbientMood,
  applyWeekSeedAmbientRelationship,
  type WeekSeedBatch,
  type WeekSeedRelationshipUpdate,
  type WeekSeedAmbientRelationshipUpdate,
  type WeekSeedMoodUpdate,
} from './weekSocialSeedCore'
export type { WeekSeedBatch, WeekSeedOperation } from './weekSocialSeedCore'
import {
  projectRealityEdgeIntoLegacy,
  projectRealityPairsIntoLegacy,
  projectRealityRelationshipsIntoLegacy,
} from './reality/legacyRelationshipProjection'
export { projectRealityRelationshipsIntoLegacy } from './reality/legacyRelationshipProjection'
import { normalizeSocialParticipation, type SocialParticipationState } from './socialParticipation'
import { createSlice } from '@reduxjs/toolkit'
import { original, produce } from 'immer'
import type { PayloadAction } from '@reduxjs/toolkit'
import type {
  IncomingInteraction,
  IncomingInteractionDecisionLogEntry,
  IncomingInteractionReceipt,
  IncomingInteractionResponseType,
  IntelligenceDelivery,
  ScheduledIncomingInteraction,
  SocialActionLogEntry,
  SocialActionReceipt,
  SocialCommitment,
  SocialMemoryEvent,
  SocialPhaseReport,
  SocialInquiryRecord,
  SocialState,
} from './types'
import type { RealityDeadline } from './reality/types'
import { SOCIAL_INITIAL_STATE } from './constants'
import { grantSocialEnergyAdReward } from '../store/adsSlice'
import { restoreWeekendDebugSnapshot } from '../features/weekend/weekendDebugActions'
import { socialConfig } from './socialConfig'
import { SOCIAL_RESOURCE_CALIBRATION } from './socialResourceCalibration'
import {
  appendSocialMemoryEvent,
  applySocialMemoryDelta,
  createSocialMemoryEntry,
  decaySocialMemoryEntry,
  hasSocialMemoryDelta,
  type SocialMemoryDelta,
} from './socialMemory'
import {
  applyDramaActionEffect as reduceDramaActionEffect,
  applyDramaIncomingResponseEffect as reduceDramaIncomingResponseEffect,
  normalizeDramaSocialNetwork,
  type DramaActionEffectInput,
  type DramaIncomingResponseEffect,
} from './dramaModeEngine'
import type { DramaSocialNetwork } from './types'
import {
  appendPersistentSocialHistory,
  getPersistentSocialHistory,
  type SocialStateWithHistory,
} from './socialHistory'
import { clampSocialResource, migrateSocialState } from './socialStateMigration'
import {
  getIncomingInteractionResponsePolicy,
  getSocialRuntimeConfig,
  isIncomingInteractionActionable,
} from './socialRuntimeConfig'
import { isIncomingInteractionOverdue } from './incomingInteractionDeadline'
import {
  appendRealitySimulationTrace,
  createInitialRealitySimulationState,
  normalizeRealitySimulationState,
  type RealitySimulationState,
  type RealitySimulationTrace,
} from './realitySimulation'
import type {
  RealityDebt,
  RealityDomainState,
  RealityFact,
  RealityMemory,
  RealityPromise,
  RealityRelationshipChange,
  RealitySecret,
  RealityThread,
} from './reality'
import { pruneEvictedAiPrivateState as pruneEvictedAiPrivateRealityState } from './reality/evictedAiRetention'
import { appendRealityEvent } from './reality/events'
import { remember } from './reality/memory'
import { applyProvocateurResponse, recordProvocateurSceneDelivered } from './seasonProvocateurs'
import {
  addRealityFact,
  applyRealityRelationshipChange,
  finalizeRealityVote,
  ensureRealityActors,
  learnRealityFact,
  normalizeRealityDomainState,
  retainResolvedRealityInteractionHistory,
  recordRealityAllianceBetrayal as applyRealityAllianceBetrayal,
  renameRealityAlliance as applyRealityAllianceRename,
  recordRealityCeremonyOutcome,
  reconcileRealityBattleBackReturn as reconcileRealityBattleBackReturnDomain,
  upsertRealityDebt,
  upsertRealityPromise,
  upsertRealitySecret,
  upsertRealityThread,
  type RealityAllianceBetrayalKind,
  type RealityCeremonyInput,
} from './reality'

function clampBank(
  budgets: Record<string, number>,
  kind: 'energy' | 'influence' | 'info'
): Record<string, number> {
  return Object.fromEntries(
    Object.entries(budgets).map(([playerId, value]) => [playerId, clampSocialResource(value, kind)])
  )
}

function consumeRewardedSocialEnergy(state: SocialState, playerId: string, nextEnergy: number) {
  const reward = state.rewardedSocialEnergy
  if (reward?.playerId !== playerId) return
  const spent = (state.energyBank[playerId] ?? 0) - nextEnergy
  if (spent <= 0) return
  if (spent >= reward.remaining) delete state.rewardedSocialEnergy
  else reward.remaining -= spent
}

function updateEnergyBankEntry(state: SocialState, playerId: string, value: number) {
  const energy = clampSocialResource(value, 'energy')
  consumeRewardedSocialEnergy(state, playerId, energy)
  state.energyBank[playerId] = energy
}

type RealityActualVoteInput = {
  actorId: string
  targetId: string
  day: number
  phase: string
  eventId: string
  eligibleTargetIds?: string[]
  jointTargetIds?: readonly string[]
  revealed?: boolean
  relationshipTagsByTarget?: Record<string, string[]>
  acceptedPromiseTargetIds?: string[]
}

function applyRealityActualVote(state: SocialState, vote: RealityActualVoteInput): void {
  finalizeRealityVote(
    state.reality as RealityDomainState,
    vote.actorId,
    vote.targetId,
    { day: vote.day, phase: vote.phase },
    vote.eventId,
    vote.eligibleTargetIds,
    {
      revealed: vote.revealed,
      jointTargetIds: vote.jointTargetIds,
      relationshipTagsByTarget: vote.relationshipTagsByTarget,
      acceptedPromiseTargetIds: vote.acceptedPromiseTargetIds,
    }
  )
}

function closeLinkedIncomingInteraction(
  state: SocialState,
  interaction: IncomingInteraction,
  status: 'EXPIRED' | 'INVALIDATED'
): void {
  const id = interaction.payload?.realityInteractionId
  if (typeof id !== 'string') return
  const linked = state.reality.interactions[id]
  if (linked?.status === 'AWAITING_HUMAN' && linked.actorId === interaction.fromId) {
    linked.status = status
  }
}

const socialSlice = createSlice({
  name: 'social',
  initialState: SOCIAL_INITIAL_STATE,
  reducers: {
    recordSocialParticipation(state, action: PayloadAction<SocialParticipationState>) {
      state.participation = normalizeSocialParticipation(action.payload)
    },
    engineReady(state, action: PayloadAction<{ budgets: Record<string, number> }>) {
      const bank = clampBank(action.payload.budgets, 'energy')
      const playerId = state.rewardedSocialEnergy?.playerId
      if (playerId) consumeRewardedSocialEnergy(state, playerId, bank[playerId] ?? 0)
      state.energyBank = bank
    },
    /** Signals the engine has finished a phase; report is written via setLastReport. */
    engineComplete() {},
    setLastReport(state, action: PayloadAction<SocialPhaseReport>) {
      state.lastReport = action.payload
    },
    /** Stores influence weights keyed by actor and decision type. */
    influenceUpdated(
      state,
      action: PayloadAction<{
        actorId: string
        decisionType: string
        weights: Record<string, number>
      }>
    ) {
      const { actorId, decisionType, weights } = action.payload
      if (!state.influenceWeights[actorId]) {
        state.influenceWeights[actorId] = {}
      }
      state.influenceWeights[actorId][decisionType] = weights
    },
    /** Set a player's energy bank value directly. */
    setEnergyBankEntry(
      state,
      action: PayloadAction<{ playerId: string; value: number; discardRewardedEnergy?: boolean }>
    ) {
      const { playerId, value, discardRewardedEnergy } = action.payload
      if (discardRewardedEnergy && state.rewardedSocialEnergy?.playerId === playerId)
        delete state.rewardedSocialEnergy
      updateEnergyBankEntry(state, playerId, value)
    },
    /** Add a delta to a player's energy bank and preserve resource invariants. */
    applyEnergyDelta(state, action: PayloadAction<{ playerId: string; delta: number }>) {
      const current = state.energyBank[action.payload.playerId] ?? 0
      updateEnergyBankEntry(state, action.payload.playerId, current + action.payload.delta)
    },
    expireRewardedSocialEnergy(state) {
      const reward = state.rewardedSocialEnergy
      if (!reward) return
      state.energyBank[reward.playerId] = Math.max(
        0,
        (state.energyBank[reward.playerId] ?? 0) - reward.remaining
      )
      delete state.rewardedSocialEnergy
    },
    /** Set a player's influence bank value directly. */
    setInfluenceBankEntry(state, action: PayloadAction<{ playerId: string; value: number }>) {
      state.influenceBank[action.payload.playerId] = clampSocialResource(
        action.payload.value,
        'influence'
      )
    },
    /** Add a delta to a player's influence bank and preserve resource invariants. */
    applyInfluenceDelta(state, action: PayloadAction<{ playerId: string; delta: number }>) {
      const current = state.influenceBank[action.payload.playerId] ?? 0
      state.influenceBank[action.payload.playerId] = clampSocialResource(
        current + action.payload.delta,
        'influence'
      )
    },
    /** Set a player's info bank value directly. */
    setInfoBankEntry(state, action: PayloadAction<{ playerId: string; value: number }>) {
      state.infoBank[action.payload.playerId] = clampSocialResource(action.payload.value, 'info')
    },
    /** Add a delta to a player's info bank and preserve resource invariants. */
    applyInfoDelta(state, action: PayloadAction<{ playerId: string; delta: number }>) {
      const current = state.infoBank[action.payload.playerId] ?? 0
      state.infoBank[action.payload.playerId] = clampSocialResource(
        current + action.payload.delta,
        'info'
      )
    },
    /** A Secret Mission box grants its three resources as one reducer update. */
    grantSecretMissionResourceCache(
      state,
      action: PayloadAction<{ playerId: string; receiptId?: string }>
    ) {
      const { playerId, receiptId } = action.payload
      state.missionResourceReceipts ??= []
      if (receiptId && state.missionResourceReceipts.includes(receiptId)) return
      if (receiptId) state.missionResourceReceipts.push(receiptId)
      const before = {
        energy: state.energyBank[playerId] ?? 0,
        influence: state.influenceBank[playerId] ?? 0,
        info: state.infoBank[playerId] ?? 0,
      }
      state.energyBank[playerId] = clampSocialResource(
        (state.energyBank[playerId] ?? 0) + 25,
        'energy'
      )
      state.influenceBank[playerId] = clampSocialResource(
        (state.influenceBank[playerId] ?? 0) + 500,
        'influence'
      )
      state.infoBank[playerId] = clampSocialResource((state.infoBank[playerId] ?? 0) + 1000, 'info')
      if (receiptId) {
        state.missionResourcePayouts ??= {}
        state.missionResourcePayouts[receiptId] = {
          energy: state.energyBank[playerId] - before.energy,
          influence: state.influenceBank[playerId] - before.influence,
          info: state.infoBank[playerId] - before.info,
        }
      }
    },
    /**
     * Append to the current panel session and to a bounded persistent history.
     * Closing the panel may clear sessionLogs without erasing AI memory.
     */
    recordSocialAction(state, action: PayloadAction<{ entry: SocialActionLogEntry }>) {
      state.actionLogSequence = (state.actionLogSequence ?? 0) + 1
      const entry = {
        ...action.payload.entry,
        id: action.payload.entry.id ?? `social-action:${state.actionLogSequence}`,
      }
      state.sessionLogs.push(entry)
      const sessionLimit = getSocialRuntimeConfig().history.maxActionHistory
      if (state.sessionLogs.length > sessionLimit) {
        state.sessionLogs = state.sessionLogs.slice(-sessionLimit)
      }
      appendPersistentSocialHistory(state as unknown as SocialStateWithHistory, entry)
    },
    recordSocialInquiry(state, action: PayloadAction<SocialInquiryRecord>) {
      state.inquiryHistory = [...(state.inquiryHistory ?? []), action.payload].slice(-300)
    },
    /** Enrich the display receipt without replaying gameplay or audience effects. */
    finalizeSocialActionReceipt(
      state,
      action: PayloadAction<{ entryId: string; receipt: SocialActionReceipt }>
    ) {
      for (const history of [state.sessionLogs, state.actionHistory ?? []]) {
        const entry = history.find((candidate) => candidate.id === action.payload.entryId)
        if (entry) entry.receipt = action.payload.receipt
      }
    },
    /**
     * Bind the persisted v3 social RNG to a game seed. Existing saves keep
     * their cursor unless an explicit new-season reset is requested.
     */
    initializeRealitySimulation(state, action: PayloadAction<{ seed: number; force?: boolean }>) {
      if (state.realitySimulation?.rng && !action.payload.force) return
      state.realitySimulation = createInitialRealitySimulationState(action.payload.seed)
    },
    replaceRealitySimulation(state, action: PayloadAction<RealitySimulationState>) {
      state.realitySimulation = normalizeRealitySimulationState(action.payload)
    },
    /** Remove private, operational state that can no longer affect evicted AIs. */
    pruneEvictedAiPrivateState(state, action: PayloadAction<string[]>) {
      state.reality = pruneEvictedAiPrivateRealityState(
        state.reality as RealityDomainState,
        action.payload
      )
      const actorIds = new Set(action.payload)
      for (const actorId of actorIds) {
        consumeRewardedSocialEnergy(state, actorId, 0)
        delete state.energyBank[actorId]
        delete state.influenceBank[actorId]
        delete state.infoBank[actorId]
        delete state.influenceWeights[actorId]
        delete state.socialMemory[actorId]
      }
      for (const targets of Object.values(state.socialMemory)) {
        for (const actorId of actorIds) delete targets[actorId]
      }
    },
    replaceRealityDomain(state, action: PayloadAction<RealityDomainState>) {
      const domain = normalizeRealityDomainState(action.payload, state.relationships)
      state.reality = domain
      projectRealityRelationshipsIntoLegacy(domain, state.relationships)
    },
    recordSeasonProvocateurScene(state, action: PayloadAction<{ actorId: string; day: number }>) {
      recordProvocateurSceneDelivered(
        state.reality.relationshipAutonomy.provocateurSeason,
        action.payload.actorId,
        action.payload.day
      )
    },
    recordSeasonProvocateurResponse(
      state,
      action: PayloadAction<{ targetId: string; actorId: string; responseType: string }>
    ) {
      applyProvocateurResponse(
        state.reality,
        action.payload.targetId,
        action.payload.actorId,
        action.payload.responseType
      )
    },
    /** Commits an orchestrator-produced domain that already shares unchanged branches. */
    commitRealityDomainUpdate(
      state,
      action: PayloadAction<{
        domain: RealityDomainState
        changedRelationshipPairs?: Array<{ sourceId: string; targetId: string }>
        projectAllRelationships?: boolean
      }>
    ) {
      const { domain, changedRelationshipPairs, projectAllRelationships } = action.payload
      const retained = retainResolvedRealityInteractionHistory(domain)
      state.reality = retained
      if (projectAllRelationships) {
        projectRealityRelationshipsIntoLegacy(retained, state.relationships)
      } else {
        projectRealityPairsIntoLegacy(retained, state.relationships, changedRelationshipPairs ?? [])
      }
    },
    /**
     * Commit one autonomous Reality outcome in a single reducer pass. The
     * social event is dispatched separately so existing intelligence, drama,
     * and audience middleware continue to observe `recordSocialAction`.
     *
     * Keeping the Reality domain authoritative here also prevents those
     * middleware side-effects from being overwritten by a later whole-domain
     * replacement.
     */
    commitRealityOutcome(
      state,
      action: PayloadAction<{
        domain: RealityDomainState
        simulation: RealitySimulationState
        actorId: string
        energyDelta: number
        changedRelationshipPairs?: Array<{ sourceId: string; targetId: string }>
        influenceDelta?: number
        infoDelta?: number
      }>
    ) {
      const {
        domain,
        simulation,
        actorId,
        energyDelta,
        changedRelationshipPairs,
        influenceDelta = 0,
        infoDelta = 0,
      } = action.payload
      // This action is reserved for outcomes orchestrated from the already
      // normalized in-memory domain. Keep its structural sharing instead of
      // normalizing/copying every collection again. Hydration and migrations
      // still use replaceRealityDomain's full normalization/projection path.
      const retained = retainResolvedRealityInteractionHistory(domain)
      state.reality = retained
      if (changedRelationshipPairs) {
        projectRealityPairsIntoLegacy(retained, state.relationships, changedRelationshipPairs)
      } else {
        projectRealityRelationshipsIntoLegacy(retained, state.relationships)
      }
      state.realitySimulation = normalizeRealitySimulationState(simulation)
      updateEnergyBankEntry(state, actorId, (state.energyBank[actorId] ?? 0) + energyDelta)
      if (influenceDelta !== 0) {
        state.influenceBank[actorId] = clampSocialResource(
          (state.influenceBank[actorId] ?? 0) + influenceDelta,
          'influence'
        )
      }
      if (infoDelta !== 0) {
        state.infoBank[actorId] = clampSocialResource(
          (state.infoBank[actorId] ?? 0) + infoDelta,
          'info'
        )
      }
    },
    ensureRealityDomainActors(state, action: PayloadAction<{ actorIds: string[] }>) {
      ensureRealityActors(state.reality as RealityDomainState, action.payload.actorIds)
    },
    applyRealityRelationshipDelta(state, action: PayloadAction<RealityRelationshipChange>) {
      applyRealityRelationshipChange(state.reality as RealityDomainState, action.payload)
      projectRealityEdgeIntoLegacy(
        state.reality as RealityDomainState,
        state.relationships,
        action.payload.sourceId,
        action.payload.targetId
      )
    },
    /** Keep delivered LIVE reactions, their relationship anchors and memory atomic. */
    recordLiveConversationReaction(
      state,
      action: PayloadAction<{
        receiptId: string
        sourceId: string
        targetId: string
        day: number
        phase: string
        deltas: { warmth: number; trust: number; respect: number; suspicion: number }
      }>
    ) {
      const { receiptId, sourceId, targetId, day, phase } = action.payload
      const domain = state.reality as RealityDomainState
      const memoryId = `memory:${sourceId}:${receiptId}`
      const dimensions = ['warmth', 'trust', 'respect', 'suspicion'] as const
      if (
        !receiptId ||
        !sourceId ||
        !targetId ||
        sourceId === targetId ||
        dimensions.some((dimension) => !Number.isFinite(action.payload.deltas[dimension])) ||
        domain.events.some(
          (event) => event.type === 'LIVE_CONVERSATION' && event.interactionId === receiptId
        ) ||
        domain.memoriesByOwner[sourceId]?.some((memory) => memory.id === memoryId)
      )
        return
      const deltas = Object.fromEntries(
        dimensions.map((dimension) => {
          const cap = dimension === 'warmth' ? 5 : dimension === 'suspicion' ? 7 : 4
          return [
            dimension,
            Math.max(-cap, Math.min(cap, Math.round(action.payload.deltas[dimension]))),
          ]
        })
      ) as typeof action.payload.deltas
      // Initiatives and neutral replies acknowledge delivery without inventing a
      // meaningful emotional reaction or increasing familiarity.
      if (dimensions.every((dimension) => deltas[dimension] === 0)) return
      const net = deltas.warmth + deltas.trust + deltas.respect - deltas.suspicion
      const anchor: 'positive' | 'negative' | undefined =
        net >= 2 ? 'positive' : net <= -2 ? 'negative' : undefined
      const event = appendRealityEvent(domain, {
        day,
        phase,
        type: 'LIVE_CONVERSATION',
        interactionId: receiptId,
        actorId: sourceId,
        targetIds: [targetId],
        participantIds: [sourceId, targetId],
        witnessIds: [],
        visibility: 'PAIR_ONLY',
        outcome: 'SUCCESS',
        reason: 'A conversation changed the relationship between the contestants.',
        tags: ['LIVE_CONVERSATION', ...(anchor ? ['anchor'] : [])],
        relationshipDeltas: {
          [sourceId]: { [targetId]: deltas },
          [targetId]: { [sourceId]: deltas },
        },
        relatedFactIds: [],
        relatedPromiseIds: [],
        relatedThreadIds: [],
        publicEligible: false,
        juryEligible: false,
      })
      const reaction = { deltas, day, phase, eventId: event.id, anchor, meaningful: true }
      applyRealityRelationshipChange(domain, { ...reaction, sourceId, targetId })
      // The reply itself is an observed interaction, so it also updates the player's read.
      applyRealityRelationshipChange(domain, {
        ...reaction,
        sourceId: targetId,
        targetId: sourceId,
      })
      projectRealityPairsIntoLegacy(domain, state.relationships, [{ sourceId, targetId }])
      const intensity =
        dimensions.reduce((sum, dimension) => sum + Math.abs(deltas[dimension]), 0) / 20
      remember(domain, {
        id: memoryId,
        ownerId: sourceId,
        eventId: event.id,
        day,
        phase,
        participantIds: [sourceId, targetId],
        sourceType: 'DIRECT',
        sourceChain: [targetId],
        confidence: 1,
        importance: 0.25 + intensity * 0.25,
        surprise: 0,
        emotionalValence: net / 8,
        emotionalIntensity: 0.15 + intensity * 0.35,
        secrecy: 1,
        strategicRelevance: 0.3,
        visibility: 'PAIR_ONLY',
        tags: [...event.tags],
        relatedPromiseIds: [],
        relatedSecretIds: [],
        recallStrength: 1,
      })
    },
    applyRealityAmbientMood(state, action: PayloadAction<WeekSeedMoodUpdate>) {
      applyWeekSeedAmbientMood(state, action.payload)
    },
    applyRealityAmbientRelationship(
      state,
      action: PayloadAction<WeekSeedAmbientRelationshipUpdate>
    ) {
      applyWeekSeedAmbientRelationship(state, action.payload)
    },
    /** Apply deterministic week-start relationship and mood changes in one store update. */
    applyWeekSeedBatch(state, action: PayloadAction<WeekSeedBatch>) {
      applyWeekSeedBatchToSocialState(state, action.payload)
    },
    recordRealityFact(state, action: PayloadAction<RealityFact>) {
      addRealityFact(state.reality as RealityDomainState, action.payload)
    },
    recordIntelligenceDelivery(state, action: PayloadAction<IntelligenceDelivery>) {
      if ((state.intelligenceDeliveries ?? []).some((entry) => entry.id === action.payload.id))
        return
      state.intelligenceDeliveries = [
        ...(state.intelligenceDeliveries ?? []),
        action.payload,
      ].slice(-120)
    },
    learnRealityKnowledge(
      state,
      action: PayloadAction<{
        ownerId: string
        factId: string
        memory: RealityMemory
        confidence?: number
      }>
    ) {
      learnRealityFact(state.reality as RealityDomainState, action.payload)
    },
    upsertRealityPromiseRecord(state, action: PayloadAction<RealityPromise>) {
      upsertRealityPromise(state.reality as RealityDomainState, action.payload)
    },
    upsertRealityDebtRecord(state, action: PayloadAction<RealityDebt>) {
      upsertRealityDebt(state.reality as RealityDomainState, action.payload)
    },
    upsertRealitySecretRecord(state, action: PayloadAction<RealitySecret>) {
      upsertRealitySecret(state.reality as RealityDomainState, action.payload)
    },
    upsertRealityThreadRecord(state, action: PayloadAction<RealityThread>) {
      upsertRealityThread(state.reality as RealityDomainState, action.payload)
    },
    recordRealityCeremony(state, action: PayloadAction<RealityCeremonyInput>) {
      // This standalone action owns one Reality transaction. Finish it before
      // the read-heavy legacy projection so scans don't proxy the entire world.
      const domain = produce(original(state.reality) ?? state.reality, (draft) => {
        recordRealityCeremonyOutcome(draft as RealityDomainState, action.payload)
      })
      state.reality = domain
      projectRealityRelationshipsIntoLegacy(domain as RealityDomainState, state.relationships)
    },
    reconcileRealityBattleBackReturn(
      state,
      action: PayloadAction<{
        playerId: string
        day: number
        phase: string
        activeActorIds: string[]
      }>
    ) {
      reconcileRealityBattleBackReturnDomain(state.reality as RealityDomainState, {
        playerId: action.payload.playerId,
        at: { day: action.payload.day, phase: action.payload.phase },
        activeActorIds: action.payload.activeActorIds,
      })
      projectRealityRelationshipsIntoLegacy(
        state.reality as RealityDomainState,
        state.relationships
      )
    },
    recordRealityActualVote(state, action: PayloadAction<RealityActualVoteInput>) {
      applyRealityActualVote(state, action.payload)
      projectRealityRelationshipsIntoLegacy(
        state.reality as RealityDomainState,
        state.relationships
      )
    },
    recordRealityActualVotes(state, action: PayloadAction<RealityActualVoteInput[]>) {
      for (const vote of action.payload) applyRealityActualVote(state, vote)
      if (action.payload.length === 0) return
      projectRealityRelationshipsIntoLegacy(
        state.reality as RealityDomainState,
        state.relationships
      )
    },
    recordRealityAllianceBetrayal(
      state,
      action: PayloadAction<{
        actorId: string
        targetId: string
        kind: RealityAllianceBetrayalKind
        day: number
        phase: string
        sourceEventId: string
      }>
    ) {
      applyRealityAllianceBetrayal(state.reality as RealityDomainState, {
        actorId: action.payload.actorId,
        targetId: action.payload.targetId,
        kind: action.payload.kind,
        at: { day: action.payload.day, phase: action.payload.phase },
        sourceEventId: action.payload.sourceEventId,
      })
      projectRealityRelationshipsIntoLegacy(
        state.reality as RealityDomainState,
        state.relationships
      )
    },
    renameRealityAllianceRecord(
      state,
      action: PayloadAction<{
        allianceId: string
        actorId: string
        name: string
        day: number
        phase: string
      }>
    ) {
      const reality = state.reality as RealityDomainState
      const alliance = reality.alliances[action.payload.allianceId]
      if (
        !alliance ||
        alliance.status === 'DISSOLVED' ||
        !alliance.memberIds.includes(action.payload.actorId)
      ) {
        return
      }
      const name = action.payload.name.trim()
      if (name.length < 2) return
      applyRealityAllianceRename(reality, {
        allianceId: action.payload.allianceId,
        actorId: action.payload.actorId,
        name,
        at: { day: action.payload.day, phase: action.payload.phase },
      })
    },
    recordRealitySimulationTrace(
      state,
      action: PayloadAction<Omit<RealitySimulationTrace, 'id' | 'sequence'>>
    ) {
      state.realitySimulation = appendRealitySimulationTrace(
        state.realitySimulation ?? createInitialRealitySimulationState(),
        action.payload
      )
    },
    replaceDramaNetwork(state, action: PayloadAction<DramaSocialNetwork>) {
      state.dramaNetwork = normalizeDramaSocialNetwork(action.payload)
    },
    applyDramaAction(state, action: PayloadAction<DramaActionEffectInput>) {
      state.dramaNetwork = reduceDramaActionEffect(state.dramaNetwork, action.payload)
    },
    applyDramaIncomingResponse(state, action: PayloadAction<DramaIncomingResponseEffect>) {
      state.dramaNetwork = reduceDramaIncomingResponseEffect(state.dramaNetwork, action.payload)
    },
    /** Add a new incoming interaction (newest-first). */
    pushIncomingInteraction(state, action: PayloadAction<IncomingInteraction>) {
      state.incomingInteractions.unshift(action.payload)
    },
    closeUndeliveredIncomingInteraction(
      state,
      action: PayloadAction<{ interaction: IncomingInteraction; status: 'EXPIRED' | 'INVALIDATED' }>
    ) {
      closeLinkedIncomingInteraction(state, action.payload.interaction, action.payload.status)
    },
    /** Schedule an incoming interaction for a future delivery window. */
    scheduleIncomingInteraction(state, action: PayloadAction<ScheduledIncomingInteraction>) {
      state.scheduledIncomingInteractions.push(action.payload)
    },
    /** Record an incoming interaction decision log entry. */
    recordIncomingInteractionDecision(
      state,
      action: PayloadAction<IncomingInteractionDecisionLogEntry>
    ) {
      const limit = socialConfig.incomingInteractionDebugConfig.maxLogEntries
      if (limit <= 0) {
        return
      }
      state.incomingInteractionLogs.push(action.payload)
      if (limit > 0 && state.incomingInteractionLogs.length > limit) {
        state.incomingInteractionLogs = state.incomingInteractionLogs.slice(-limit)
      }
    },
    /** Clear incoming interaction decision logs. */
    recordIncomingInteractionDecisions(
      state,
      action: PayloadAction<IncomingInteractionDecisionLogEntry[]>
    ) {
      const limit = socialConfig.incomingInteractionDebugConfig.maxLogEntries
      if (limit <= 0 || !action.payload.length) return
      state.incomingInteractionLogs = [...state.incomingInteractionLogs, ...action.payload].slice(
        -limit
      )
    },
    clearIncomingInteractionLogs(state) {
      state.incomingInteractionLogs = []
    },
    /**
     * Deliver scheduled interactions and update delivery counters in one reducer pass.
     * Any scheduled interactions not included in remainingScheduled are removed.
     */
    applyScheduledIncomingInteractionDelivery(
      state,
      action: PayloadAction<{
        deliveries: ScheduledIncomingInteraction[]
        remainingScheduled: ScheduledIncomingInteraction[]
        invalidatedIds?: string[]
        phase: string
        week: number
      }>
    ) {
      const { deliveries, remainingScheduled, invalidatedIds, phase, week } = action.payload
      const retainedIds = new Set(
        [...deliveries, ...remainingScheduled].map(({ interaction }) => interaction.id)
      )
      const invalidated = new Set(invalidatedIds)
      for (const { interaction } of state.scheduledIncomingInteractions) {
        if (!retainedIds.has(interaction.id)) {
          closeLinkedIncomingInteraction(
            state,
            interaction,
            invalidated.has(interaction.id) ? 'INVALIDATED' : 'EXPIRED'
          )
        }
      }
      state.scheduledIncomingInteractions = remainingScheduled
      if (deliveries.length > 0) {
        const deliveredInteractions = deliveries.map((entry) => ({
          ...entry.interaction,
          payload: {
            ...(entry.interaction.payload ?? {}),
            deliveredWeek: week,
            deliveredPhase: phase,
          },
        }))
        state.incomingInteractions = [...deliveredInteractions, ...state.incomingInteractions]
      }

      const deliveryState = state.incomingInteractionDelivery
      const samePhase =
        deliveryState.lastDeliveryPhase === phase && deliveryState.lastDeliveryWeek === week
      state.incomingInteractionDelivery = {
        lastDeliveryPhase: phase,
        lastDeliveryWeek: week,
        deliveredThisPhase: (samePhase ? deliveryState.deliveredThisPhase : 0) + deliveries.length,
      }
    },
    /** Mark a specific incoming interaction as read. */
    markIncomingInteractionRead(state, action: PayloadAction<string>) {
      const entry = state.incomingInteractions.find(
        (interaction) => interaction.id === action.payload
      )
      if (entry) {
        entry.read = true
      }
    },
    /** Mark all incoming interactions as read. Retained for save and test compatibility. */
    markAllIncomingInteractionsRead(state) {
      state.incomingInteractions.forEach((interaction) => {
        interaction.read = true
      })
    },
    /** Resolve an interaction with a response. */
    resolveIncomingInteraction(
      state,
      action: PayloadAction<{
        interactionId: string
        resolvedWith: IncomingInteractionResponseType
        resolvedLabel?: string
        resolvedChoiceId?: string
        receipt?: IncomingInteractionReceipt
        reactionText?: string
        outcomeText?: string
        resolvedAt?: number
        resolvedWeek?: number
      }>
    ) {
      const {
        interactionId,
        resolvedWith,
        resolvedLabel,
        resolvedChoiceId,
        receipt,
        reactionText,
        outcomeText,
        resolvedAt,
        resolvedWeek,
      } = action.payload
      const entry = state.incomingInteractions.find(
        (interaction) => interaction.id === interactionId
      )
      if (!entry || entry.resolved) return
      entry.resolved = true
      entry.resolutionOrigin = 'player'
      entry.read = true
      entry.resolvedAt = resolvedAt ?? Date.now()
      entry.resolvedWeek = resolvedWeek
      entry.resolvedWith = resolvedWith
      entry.resolvedLabel = resolvedLabel
      entry.resolvedChoiceId = resolvedChoiceId
      entry.receipt = receipt
      entry.reactionText = reactionText
      entry.outcomeText = outcomeText
    },
    recordIncomingDialogueTurn(
      state,
      action: PayloadAction<{
        interactionId: string
        turn: NonNullable<IncomingInteraction['dialogue']>
      }>
    ) {
      const { interactionId, turn } = action.payload
      const entry = state.incomingInteractions.find(
        (interaction) => interaction.id === interactionId
      )
      if (!entry || entry.resolved || entry.dialogue) return
      entry.read = true
      entry.dialogue = turn
    },
    /** Save a pact or alliance follow-up while keeping its interaction unresolved. */
    recordIncomingInteractionFollowUp(
      state,
      action: PayloadAction<{
        interactionId: string
        action: 'ask_plan' | 'need_time' | 'ask_reason'
        outcomeText: string
        deadline?: RealityDeadline
      }>
    ) {
      const { interactionId, action: followUpAction, outcomeText, deadline } = action.payload
      const entry = state.incomingInteractions.find(
        (interaction) => interaction.id === interactionId
      )
      if (!entry || entry.resolved) return
      if (followUpAction !== 'ask_reason' && entry.type !== 'alliance_proposal') return
      if (
        (followUpAction === 'ask_plan' && entry.payload?.pactPlanRequested === true) ||
        (followUpAction === 'need_time' && entry.payload?.pactTimeRequested === true) ||
        (followUpAction === 'ask_reason' && entry.payload?.strategyReasonRequested === true)
      ) {
        return
      }
      entry.read = true
      entry.outcomeText = entry.outcomeText ? `${entry.outcomeText} ${outcomeText}` : outcomeText
      entry.payload = {
        ...entry.payload,
        ...(followUpAction === 'ask_plan' ? { pactPlanRequested: true } : {}),
        ...(followUpAction === 'need_time' ? { pactTimeRequested: true } : {}),
        ...(followUpAction === 'ask_reason' ? { strategyReasonRequested: true } : {}),
      }
      if (deadline) {
        entry.deadline = deadline
        entry.expiresAtWeek = deadline.day
      }
    },
    /** Convenience helper for dismissing an interaction. */
    dismissIncomingInteraction(
      state,
      action: PayloadAction<{
        interactionId: string
        resolutionOrigin?: 'player' | 'deadline' | 'invalidation'
        resolvedAt?: number
        resolvedWeek?: number
      }>
    ) {
      const entry = state.incomingInteractions.find(
        (interaction) => interaction.id === action.payload.interactionId
      )
      if (!entry || entry.resolved) return
      entry.resolved = true
      entry.resolutionOrigin = action.payload.resolutionOrigin ?? 'player'
      entry.read = true
      entry.resolvedAt = action.payload.resolvedAt ?? Date.now()
      entry.resolvedWeek = action.payload.resolvedWeek
      entry.resolvedWith = 'dismiss'
      entry.resolvedLabel = 'No longer available'
      if (entry.type === 'alliance_proposal') {
        entry.outcomeText = 'This personal pact offer is no longer available. No pact was formed.'
      }
      closeLinkedIncomingInteraction(state, entry, 'INVALIDATED')
    },
    /** Resolve invalidated interactions and remove matching scheduled entries. */
    invalidateIncomingInteractions(
      state,
      action: PayloadAction<{
        interactionIds: string[]
        resolvedAt?: number
        resolvedWeek?: number
        scheduledStatus?: 'EXPIRED' | 'INVALIDATED'
        retiredIntelHistory?: Record<
          string,
          { text: string; outcomeText: string; resolvedLabel: string }
        >
        answeredInLiveChat?: boolean
      }>
    ) {
      const {
        interactionIds,
        resolvedAt,
        resolvedWeek,
        retiredIntelHistory,
        answeredInLiveChat,
        scheduledStatus = 'INVALIDATED',
      } = action.payload
      if (interactionIds.length === 0) return
      const ids = new Set(interactionIds)
      const resolvedTimestamp = resolvedAt ?? Date.now()

      state.incomingInteractions.forEach((interaction) => {
        if (!interaction.resolved && ids.has(interaction.id)) {
          interaction.resolved = true
          interaction.resolutionOrigin = scheduledStatus === 'EXPIRED' ? 'deadline' : 'invalidation'
          interaction.read = true
          interaction.resolvedAt = resolvedTimestamp
          interaction.resolvedWeek = resolvedWeek
          interaction.resolvedWith = 'dismiss'
          closeLinkedIncomingInteraction(state, interaction, scheduledStatus)
          if (answeredInLiveChat) {
            interaction.resolvedLabel = 'Answered in Live chat'
            interaction.outcomeText = 'You already made this voting commitment in Live chat.'
          }
          const historicalLead = retiredIntelHistory?.[interaction.id]
          if (historicalLead) {
            interaction.text = historicalLead.text
            interaction.outcomeText = historicalLead.outcomeText
            interaction.resolvedLabel = historicalLead.resolvedLabel
          }
        }
      })

      state.scheduledIncomingInteractions = state.scheduledIncomingInteractions.filter(
        ({ interaction }) => {
          if (!ids.has(interaction.id)) return true
          closeLinkedIncomingInteraction(state, interaction, scheduledStatus)
          return false
        }
      )
    },
    /**
     * Drain all social resources for a player who has been evicted.
     *
     * - Zeroes out energy, influence, and info banks.
     * - Dismisses all unresolved incoming interactions.
     * - Clears all scheduled incoming interactions.
     */
    drainEvictedPlayerSocial(
      state,
      action: PayloadAction<{ playerId: string; week?: number; timestamp?: number }>
    ) {
      const { playerId, week, timestamp } = action.payload
      const now = timestamp ?? Date.now()

      updateEnergyBankEntry(state, playerId, 0)
      state.influenceBank[playerId] = 0
      state.infoBank[playerId] = 0

      for (const interaction of state.incomingInteractions) {
        if (!interaction.resolved) {
          interaction.resolved = true
          interaction.resolutionOrigin = 'invalidation'
          interaction.read = true
          interaction.resolvedAt = now
          interaction.resolvedWeek = week
          interaction.resolvedWith = 'dismiss'
          closeLinkedIncomingInteraction(state, interaction, 'INVALIDATED')
        }
      }

      for (const { interaction } of state.scheduledIncomingInteractions) {
        closeLinkedIncomingInteraction(state, interaction, 'INVALIDATED')
      }
      state.scheduledIncomingInteractions = []
      state.panelOpen = false
      state.incomingInboxOpen = false
    },
    /** Resolve expired interactions according to their authored response policy. */
    resolveExpiredIncomingInteractionsForWeek(
      state,
      action: PayloadAction<{ week: number; resolvedAt?: number }>
    ) {
      const { week, resolvedAt } = action.payload
      const resolvedTimestamp = resolvedAt ?? Date.now()
      state.incomingInteractions.forEach((interaction) => {
        if (isIncomingInteractionOverdue(interaction, { day: week, phase: 'week_start' })) {
          closeLinkedIncomingInteraction(state, interaction, 'EXPIRED')
          interaction.resolved = true
          interaction.resolutionOrigin = 'deadline'
          interaction.read = true
          interaction.resolvedAt = resolvedTimestamp
          interaction.resolvedWeek = week
          interaction.resolvedWith =
            getIncomingInteractionResponsePolicy(interaction) === 'required' ? 'ignore' : 'dismiss'
          if (interaction.type === 'alliance_proposal') {
            interaction.resolvedLabel = 'Expired'
            interaction.outcomeText =
              'The personal pact offer expired unanswered. No pact was formed.'
          }
        }
      })
    },
    /** Resolve the exact interactions whose day/phase deadlines have passed. */
    resolveIncomingInteractionsByDeadline(
      state,
      action: PayloadAction<{
        interactionIds: string[]
        day: number
        phase: string
        resolvedAt?: number
      }>
    ) {
      const ids = new Set(action.payload.interactionIds)
      const resolvedTimestamp =
        action.payload.resolvedAt ??
        action.payload.day * 1_000_000 + Math.max(0, action.payload.phase.length * 100)
      state.incomingInteractions.forEach((interaction) => {
        if (ids.has(interaction.id) && !interaction.resolved) {
          closeLinkedIncomingInteraction(state, interaction, 'EXPIRED')
          interaction.resolved = true
          interaction.resolutionOrigin = 'deadline'
          interaction.read = true
          interaction.resolvedAt = resolvedTimestamp
          interaction.resolvedWeek = action.payload.day
          interaction.resolvedWith =
            getIncomingInteractionResponsePolicy(interaction) === 'required' ? 'ignore' : 'dismiss'
          if (interaction.type === 'alliance_proposal') {
            interaction.resolvedLabel = 'Expired'
            interaction.outcomeText =
              'The personal pact offer expired unanswered. No pact was formed.'
          }
        }
      })
    },
    /** Update the affinity (and optionally tags) for a directed relationship. */
    updateRelationship(state, action: PayloadAction<WeekSeedRelationshipUpdate>) {
      applyWeekSeedLegacyRelationshipUpdate(state, action.payload)
    },
    /** Remove temporary relationship labels while preserving the history in affinity. */
    removeRelationshipTags(
      state,
      action: PayloadAction<{ source: string; target: string; tags: string[] }>
    ) {
      const relationship = state.relationships[action.payload.source]?.[action.payload.target]
      if (!relationship) return
      const tagsToRemove = new Set(action.payload.tags)
      relationship.tags = relationship.tags.filter((tag) => !tagsToRemove.has(tag))
    },
    /** Apply delta updates to directed social memory entries. */
    updateSocialMemory(
      state,
      action: PayloadAction<{
        actorId: string
        targetId: string
        deltas?: SocialMemoryDelta
        event?: SocialMemoryEvent
      }>
    ) {
      const { actorId, targetId, deltas, event } = action.payload
      if (!event && !hasSocialMemoryDelta(deltas)) {
        return
      }
      if (!state.socialMemory[actorId]) {
        state.socialMemory[actorId] = {}
      }
      let entry = state.socialMemory[actorId][targetId]
      if (!entry) {
        entry = createSocialMemoryEntry()
        state.socialMemory[actorId][targetId] = entry
      }

      if (deltas) {
        applySocialMemoryDelta(entry, deltas)
      }
      if (event) {
        appendSocialMemoryEvent(entry, event)
      }
    },
    /** Decay all social memory signals toward zero (called at week start). */
    decaySocialMemory(state) {
      Object.values(state.socialMemory).forEach((targets) => {
        Object.values(targets).forEach((entry) => {
          decaySocialMemoryEntry(entry)
        })
      })
    },
    /** Record a promise created by a high-stakes incoming response. */
    addSocialCommitment(state, action: PayloadAction<SocialCommitment>) {
      if (!state.commitments) state.commitments = []
      if (state.commitments.some((entry) => entry.interactionId === action.payload.interactionId))
        return
      state.commitments.unshift(action.payload)
    },
    /** Mark a pending promise as kept, broken, or void. */
    resolveSocialCommitment(
      state,
      action: PayloadAction<{
        commitmentId: string
        status: Exclude<SocialCommitment['status'], 'pending'>
        resolvedAt?: number
        resolvedWeek?: number
        resolutionReason?: string
      }>
    ) {
      const entry = (state.commitments ?? []).find(
        (commitment) => commitment.id === action.payload.commitmentId
      )
      if (!entry || entry.status !== 'pending') return
      entry.status = action.payload.status
      entry.resolvedAt = action.payload.resolvedAt ?? Date.now()
      entry.resolvedWeek = action.payload.resolvedWeek
      entry.resolutionReason = action.payload.resolutionReason
    },
    /** Manually open the social panel (e.g. via the FAB button). */
    openSocialPanel(state, { payload }: PayloadAction<SocialState['panelFocus']>) {
      state.panelOpen = true
      state.panelFocus = payload
    },
    /** Manually close the social panel. */
    closeSocialPanel(state) {
      state.panelOpen = false
      delete state.panelFocus
    },
    /** Open the incoming interactions inbox panel. */
    openIncomingInbox(state, { payload }: PayloadAction<string | undefined>) {
      state.incomingInboxOpen = true
      state.incomingInboxFocusId = payload
    },
    /** Close the incoming interactions inbox panel. */
    closeIncomingInbox(state) {
      state.incomingInboxOpen = false
      delete state.incomingInboxFocusId
    },
    /** Clear only panel-session entries; persistent actionHistory is retained. */
    clearSessionLogs(state) {
      state.sessionLogs = []
    },
    /** Snapshot current relationship affinities into weekStartRelSnapshot. */
    snapshotWeekRelationships(state) {
      const snapshot: Record<string, Record<string, number>> = {}
      for (const [actorId, targets] of Object.entries(state.relationships)) {
        snapshot[actorId] = {}
        for (const [targetId, rel] of Object.entries(targets)) {
          snapshot[actorId][targetId] = rel.affinity
        }
      }
      state.weekStartRelSnapshot = snapshot
    },

    /** Restore and migrate a previously saved social state. */
    hydrateSocial(_state, action: PayloadAction<SocialState>) {
      return migrateSocialState(action.payload)
    },
  },
  extraReducers: (builder) => {
    builder
      .addCase(grantSocialEnergyAdReward, (state, { payload }) => {
        const { playerId, gameId, day } = payload
        const before = state.energyBank[playerId] ?? 0
        const energy = clampSocialResource(
          before + SOCIAL_RESOURCE_CALIBRATION.rewardedRechargeEnergy,
          'energy'
        )
        if (energy <= before) return
        state.energyBank[playerId] = energy
        state.rewardedSocialEnergy = {
          playerId,
          gameId,
          day,
          remaining: (state.rewardedSocialEnergy?.remaining ?? 0) + energy - before,
        }
      })
      .addCase(restoreWeekendDebugSnapshot, (_state, action) => action.payload.social)
      .addMatcher(
        (action) => action.type === 'game/resetGame',
        () => migrateSocialState({} as SocialState)
      )
  },
})

export const {
  recordSocialParticipation,
  engineReady,
  engineComplete,
  setLastReport,
  influenceUpdated,
  setEnergyBankEntry,
  applyEnergyDelta,
  expireRewardedSocialEnergy,
  setInfluenceBankEntry,
  applyInfluenceDelta,
  setInfoBankEntry,
  applyInfoDelta,
  grantSecretMissionResourceCache,
  recordSocialAction,
  recordSocialInquiry,
  finalizeSocialActionReceipt,
  initializeRealitySimulation,
  replaceRealitySimulation,
  replaceRealityDomain,
  recordSeasonProvocateurScene,
  recordSeasonProvocateurResponse,
  pruneEvictedAiPrivateState,
  commitRealityDomainUpdate,
  commitRealityOutcome,
  ensureRealityDomainActors,
  applyRealityRelationshipDelta,
  recordLiveConversationReaction,
  applyRealityAmbientMood,
  applyRealityAmbientRelationship,
  recordRealityFact,
  recordIntelligenceDelivery,
  learnRealityKnowledge,
  upsertRealityPromiseRecord,
  upsertRealityDebtRecord,
  upsertRealitySecretRecord,
  upsertRealityThreadRecord,
  recordRealityCeremony,
  reconcileRealityBattleBackReturn,
  recordRealityActualVote,
  recordRealityActualVotes,
  recordRealityAllianceBetrayal,
  renameRealityAllianceRecord,
  recordRealitySimulationTrace,
  replaceDramaNetwork,
  applyDramaAction,
  applyDramaIncomingResponse,
  pushIncomingInteraction,
  closeUndeliveredIncomingInteraction,
  scheduleIncomingInteraction,
  recordIncomingInteractionDecision,
  recordIncomingInteractionDecisions,
  clearIncomingInteractionLogs,
  applyScheduledIncomingInteractionDelivery,
  markIncomingInteractionRead,
  markAllIncomingInteractionsRead,
  resolveIncomingInteraction,
  recordIncomingInteractionFollowUp,
  recordIncomingDialogueTurn,
  dismissIncomingInteraction,
  invalidateIncomingInteractions,
  drainEvictedPlayerSocial,
  resolveExpiredIncomingInteractionsForWeek,
  resolveIncomingInteractionsByDeadline,
  updateRelationship,
  removeRelationshipTags,
  updateSocialMemory,
  decaySocialMemory,
  addSocialCommitment,
  resolveSocialCommitment,
  openSocialPanel,
  closeSocialPanel,
  openIncomingInbox,
  closeIncomingInbox,
  clearSessionLogs,
  snapshotWeekRelationships,
  applyWeekSeedBatch,
  hydrateSocial,
} = socialSlice.actions
export default socialSlice.reducer

// Selectors – typed against a minimal shape to avoid circular imports with store.ts
export const selectSocialBudgets = (state: { social: SocialState }) => state.social?.energyBank
/** Alias for selectSocialBudgets – prefer this name in SocialManeuvers contexts. */
export const selectEnergyBank = (state: { social: SocialState }) => state.social?.energyBank
export const selectInfluenceBank = (state: { social: SocialState }) => state.social?.influenceBank
export const selectInfoBank = (state: { social: SocialState }) => state.social?.infoBank
export const selectRealityDomain = (state: { social: SocialState }) => state.social.reality
export const selectIntelligenceDeliveries = (state: { social: SocialState }) =>
  state.social?.intelligenceDeliveries ?? []
export const selectRealityRelationship = (
  state: { social: SocialState },
  sourceId: string,
  targetId: string
) => state.social.reality.relationships[sourceId]?.[targetId]
export const selectLastSocialReport = (state: { social: SocialState }) =>
  state.social?.lastReport ?? null
export const selectInfluenceWeights = (state: { social: SocialState }) =>
  state.social?.influenceWeights
export const selectSessionLogs = (state: { social: SocialState }) =>
  state.social?.sessionLogs as SocialState['sessionLogs']
export const selectPersistentSocialHistory = (state: { social: SocialState }) =>
  getPersistentSocialHistory(state.social as SocialStateWithHistory)
export const selectRealitySimulation = (state: { social: SocialState }) =>
  state.social?.realitySimulation ?? SOCIAL_INITIAL_STATE.realitySimulation
export const selectSocialPanelOpen = (state: { social: SocialState }) =>
  state.social?.panelOpen ?? false
export const selectSocialMemory = (state: { social: SocialState }) =>
  state.social?.socialMemory ?? {}
export const selectSocialCommitments = (state: { social: SocialState }) =>
  state.social?.commitments ?? []
export const selectDramaNetwork = (state: { social: SocialState }) =>
  state.social?.dramaNetwork ?? SOCIAL_INITIAL_STATE.dramaNetwork
export const selectPendingSocialCommitments = (state: { social: SocialState }) =>
  selectSocialCommitments(state).filter((commitment) => commitment.status === 'pending')
export const selectWeekStartRelSnapshot = (state: { social: SocialState }) =>
  state.social?.weekStartRelSnapshot ?? {}
export const selectIncomingInboxOpen = (state: { social: SocialState }) =>
  state.social?.incomingInboxOpen ?? false
export const selectIncomingInteractions = (state: { social: SocialState }) =>
  state.social?.incomingInteractions ?? []
export const selectIncomingInteractionLogs = (state: { social: SocialState }) =>
  state.social?.incomingInteractionLogs ?? []
export const selectScheduledIncomingInteractions = (state: { social: SocialState }) =>
  state.social?.scheduledIncomingInteractions ?? []
export const selectIncomingInteractionDeliveryState = (state: { social: SocialState }) =>
  state.social?.incomingInteractionDelivery
export const selectUnreadIncomingInteractionCount = (state: { social: SocialState }) =>
  selectIncomingInteractions(state).filter((interaction) => !interaction.read).length
export const selectPendingIncomingInteractionCount = (state: { social: SocialState }) =>
  selectIncomingInteractions(state).filter(
    (interaction) => !interaction.resolved && isIncomingInteractionActionable(interaction)
  ).length
export const selectUnreadIncomingNoticeCount = (state: { social: SocialState }) =>
  selectIncomingInteractions(state).filter(
    (interaction) =>
      !interaction.resolved && !interaction.read && !isIncomingInteractionActionable(interaction)
  ).length
export const selectActiveIncomingInteractions = (state: { social: SocialState }) =>
  selectIncomingInteractions(state).filter((interaction) => !interaction.resolved)
export const selectScheduledIncomingInteractionCount = (state: { social: SocialState }) =>
  selectScheduledIncomingInteractions(state).length

import { createDraft, finishDraft } from 'immer'
import type { AppDispatch, RootState } from '../../store/store'
import type { ExecuteActionResult } from '../SocialManeuvers'
import { executeAction, executeGroupAction, getActionById } from '../SocialManeuvers'
import {
  applyEnergyDelta,
  applyInfoDelta,
  applyInfluenceDelta,
  commitRealityDomainUpdate,
  recordSocialAction,
  finalizeSocialActionReceipt,
  replaceRealityDomain,
  replaceRealitySimulation,
  updateRelationship,
} from '../socialSlice'
import { ALLIANCE_TAG } from '../socialAlliance'
import { getPendingAutomaticNomineeId } from '../automaticNomination'
import { allianceKind, isCurrentAlliance } from './allianceIdentity'
import { getEffectiveSocialMode } from '../socialMode'
import { resolveActionTargetMode } from '../socialActions'
import { normalizeActionCosts } from '../smExecNormalize'
import {
  getDynamicInquiryCosts,
  getInquiryAttempts,
  getInquiryKind,
  getInquiryTopicKey,
} from '../socialInquiry'
import {
  createInitialRealitySimulationState,
  deriveRealitySimulationSeed,
} from '../realitySimulation'
import { getRealityActionContract, type RealityActorSnapshot } from './actionContract'
import { runRealityOpportunity, type RealityOrchestrationResult } from './orchestrator'
import type { RealityResponseRepetition } from './response'
import {
  SOCIAL_ACTION_REACTION_COPY,
  SOCIAL_CATEGORY_REACTION_COPY,
} from '../socialNarrativeConfig'
import type { SocialActionDefinition } from '../socialActions'
import type { SocialActionLogEntry, SocialActionReceipt } from '../types'
import {
  findRealityAllianceForConsultation,
  holdRealityAllianceStrategyMeeting,
} from './relationshipForms'
import { appendRealityEvent } from './events'
import { askRevealedNemesisWhy, getNemesisReasonAvailability } from './nemesisInquiry'
import { buildPreNominationLohRead } from './allianceConsultationIntel'
import { formatLohNominationPlanCopy, getLohEliminationPriorityIds } from '../lohNominationPlanCopy'
import { formatVagueLohPlan, isBeforeInitialNominations } from '../lohConsultationCopy'
import { formatLohSafetyConsultation } from '../lohSafetyConsultation'
import type { RealityAlliance, RealityAllianceStrategy } from './types'
import { getRealityModeAdapter } from './modeAdapters'
import { applyRealityRelationshipChange, projectRealityAffinity } from './relationships'
import type { RealityContext, RealityResponseKind, RealitySocialEvent } from './types'
import { getCupidPartnerId } from '../../features/twists/cupidArrow'
import {
  chooseAiEvictionVote,
  getAiEvictionVoteTargets,
  getEligibleNominationTargets,
  getEligibleReplacementNominees,
  getLohDialogueCandidateIds,
  getNominationTargetScore,
  getSafetyRelationshipScore,
} from '../../store/gameSlice'
import { shouldDepressionShockRefuseConversation } from '../../features/twists/depressionShock'
import { createDeterministicSocialRandom, validateSocialExecution } from '../socialExecutionGuard'
import { getLohDecisionStage, isLohReplacementPending } from '../lohReplacementWindow'
import { getPendingNominationPawnOffer } from '../nominationPawnOffer'
import { upsertRealityFacadeAgreement } from './facadeAgreements'
import {
  createInitialPregnancyStoryState,
  estimateFinalThreeDay,
  getLatestAttempt,
  getLatestCarrierAttempt,
  getActivePregnancyAttempt,
  getPregnancyEligibility,
  shouldLeakPregnancyNews,
  revealPaternityResult,
  revealPregnancyTest,
  shouldAcceptPregnancyAttempt,
  startPregnancyAttempt,
} from './pregnancy'
import {
  addTvEvent,
  markPregnancyReactions,
  recordPregnancyNewsShare,
  revealPregnancyNewsLeak,
  revealPaternityResult as revealPaternityResultAction,
  revealPregnancyTest as revealPregnancyTestAction,
  startPregnancyAttempt as startPregnancyAttemptAction,
} from '../../store/gameSlice'

export interface HumanRealityActionInput {
  actorId: string
  targetId: string
  targetIds?: string[]
  actionId: string
  consultationScope?: 'selected' | 'alliance'
  consultationAllianceId?: string
  coordinationAllianceId?: string
  subjectId?: string
  /** Legacy caller quote. Execution reprices using the current game state. */
  costOverride?: { energy: number; influence: number; info: number }
}

const PHASE_REPETITION_SUCCESS_CHANCES = [0.8, 0.5, 0.25] as const
const INFORMATION_REPETITION_SUCCESS_CHANCES = [1, 0.75, 0.3] as const

function getEffectiveHumanResources(state: RootState, actorId: string) {
  const actor = state.game.players.find((player) => player.id === actorId)
  const weekend = state.game.weekendInterlude
  if (weekend?.active && actor?.isUser) return weekend.wallet
  return {
    energy: state.social.energyBank[actorId] ?? 0,
    influence: state.social.influenceBank[actorId] ?? 0,
    info: state.social.infoBank[actorId] ?? 0,
  }
}

function getWeekendActivityPhase(state: RootState): string {
  return state.game.weekendInterlude?.active
    ? `weekend_day_${state.game.weekendInterlude.weekendDay}`
    : state.game.phase
}

function getHumanRepetitionSuccessChances(actionId: string): readonly number[] | null {
  const legacyAction = getActionById(actionId)
  if (legacyAction?.kind === 'intel_gain' && legacyAction.targetMode !== 'none') {
    return INFORMATION_REPETITION_SUCCESS_CHANCES
  }
  const contract = getRealityActionContract(actionId)
  if (
    contract?.purposes.includes('BOND') &&
    !contract.purposes.includes('COMMITMENT') &&
    !contract.purposes.includes('ROMANCE')
  ) {
    return PHASE_REPETITION_SUCCESS_CHANCES
  }
  return null
}

function getPhaseRepetition(
  state: RootState,
  input: HumanRealityActionInput,
  targetIds: readonly string[]
): Record<string, RealityResponseRepetition> | undefined {
  const successChances = getHumanRepetitionSuccessChances(input.actionId)
  if (!successChances) return undefined
  const initialChance = successChances[0]
  const phase = getWeekendActivityPhase(state)
  const attemptsByTarget = new Map<string, number>()
  for (const entry of state.social.actionHistory ?? []) {
    if (
      entry.actorId === input.actorId &&
      entry.actionId === input.actionId &&
      entry.week === state.game.week &&
      entry.phase === phase
    ) {
      for (const targetId of entry.targetIds ?? [entry.targetId]) {
        attemptsByTarget.set(targetId, (attemptsByTarget.get(targetId) ?? 0) + 1)
      }
    }
  }
  return Object.fromEntries(
    targetIds.map((targetId) => [
      targetId,
      {
        initialChance,
        factor: (successChances[attemptsByTarget.get(targetId) ?? 0] ?? 0.02) / initialChance,
      },
    ])
  )
}

export function isProtectionPromiseContradicted(
  state: RootState,
  actorId: string,
  targetId: string
): boolean {
  const game = state.game
  const currentPlan = game.lohSocialPlan
  if (
    currentPlan?.week === game.week &&
    currentPlan.lohId === actorId &&
    [currentPlan.currentTargetId, currentPlan.backupTargetId].includes(targetId)
  ) {
    return true
  }

  const recordedNomination = Object.values(game.nominationDecisionReasons ?? {}).some(
    (reason) =>
      reason.week === game.week &&
      reason.lohId === actorId &&
      reason.nomineeId === targetId &&
      !reason.forcedChoice &&
      reason.primaryReason !== 'FORCED_BY_RULES'
  )
  if (recordedNomination) return true

  return (
    game.currentWeekNominationRecord?.week === game.week &&
    game.currentWeekNominationRecord.lohId === actorId &&
    game.currentWeekNominationRecord.nomineeIds.includes(targetId) &&
    game.nominationContext?.autoNomineeId !== targetId
  )
}

function isDangerWarningDiscovered(state: RootState, input: HumanRealityActionInput): boolean {
  const source = [
    state.game.seed,
    state.game.week,
    state.game.lohId,
    input.actorId,
    input.targetId,
    input.actionId,
  ].join('|')
  let hash = 0x811c9dc5
  for (const character of source) {
    hash ^= character.charCodeAt(0)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0) / 0x1_0000_0000 < 0.35
}

function buildActors(state: RootState): Record<string, RealityActorSnapshot> {
  return Object.fromEntries(
    state.game.players.map((player) => {
      const roles = [player.status]
      if (state.game.lohId === player.id && !roles.includes('loh')) roles.push('loh')
      if (
        (state.game.posWinnerId === player.id ||
          getCupidPartnerId(state.game, state.game.posWinnerId) === player.id) &&
        !roles.includes('pos')
      )
        roles.push('pos')
      return [
        player.id,
        {
          id: player.id,
          name: player.name,
          isHuman: player.isUser === true,
          active: player.status !== 'evicted' && player.status !== 'jury',
          roles,
          resources: player.isUser
            ? getEffectiveHumanResources(state, player.id)
            : {
                energy: state.social.energyBank[player.id] ?? 0,
                influence: state.social.influenceBank[player.id] ?? 0,
                info: state.social.infoBank[player.id] ?? 0,
              },
        },
      ]
    })
  )
}

function buildContext(state: RootState): RealityContext {
  const actors = buildActors(state)
  const mode = getRealityModeAdapter(state.game.mode, state.game.publicModeEnabled === true)
  return {
    day: state.game.week ?? 1,
    phase: getWeekendActivityPhase(state),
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
    nominationLeaderId:
      mode.gameMode === 'CLASSIC' &&
      mode.audienceMode !== 'PUBLIC' &&
      state.game.voxPopuli?.status !== 'active' &&
      !state.game.publicModeEnabled &&
      (['loh_results', 'social_1'].includes(state.game.phase) ||
        (state.game.phase === 'nominations' && state.game.awaitingNominations)) &&
      !state.game.nomineeIds?.length
        ? (state.game.lohId ?? undefined)
        : undefined,
    romanceEnabled: state.settings.gameUX.romanceStorylines,
  }
}

function result(
  success: boolean,
  summary: string,
  newEnergy: number,
  delta = 0,
  label = success ? 'Resolved' : 'Unavailable',
  score = 0
): ExecuteActionResult {
  return { success, summary, newEnergy, delta, label, score }
}

function activeRomanceForPregnancy(state: RootState, actorId: string, targetId: string): boolean {
  const dramaArc = state.social.dramaNetwork.arcs.some(
    (arc) =>
      arc.status === 'active' &&
      arc.type === 'romance' &&
      ['established', 'climax'].includes(arc.stage) &&
      arc.participantIds.includes(actorId) &&
      arc.participantIds.includes(targetId)
  )
  const realityRomance = Object.values(state.social.reality.romances ?? {}).some(
    (romance) =>
      (romance.status === 'MUTUAL' ||
        romance.status === 'ACTIVE' ||
        romance.status === 'STRAINED') &&
      romance.participantIds.includes(actorId) &&
      romance.participantIds.includes(targetId)
  )
  return dramaArc || realityRomance
}

function executePregnancyFlow(
  state: RootState,
  input: HumanRealityActionInput,
  dispatch: AppDispatch,
  costs: { energy: number; influence: number; info: number }
): ExecuteActionResult | null {
  const isPregnancyAction = [
    'try_for_baby',
    'pregnancy_test',
    'pregnancy_test_self',
    'paternity_test_self',
    'share_pregnancy_news',
  ].includes(input.actionId)
  if (!isPregnancyAction) return null

  const actor = state.game.players.find((player) => player.id === input.actorId)
  if (!actor) {
    return result(
      false,
      'The player profile is unavailable.',
      state.social.energyBank[input.actorId] ?? 0
    )
  }

  const pregnancyStory = state.game.pregnancyStory ?? createInitialPregnancyStoryState()
  const activeCount = state.game.players.filter(
    (player) => player.status !== 'evicted' && player.status !== 'jury'
  ).length
  const finalThreeDay = estimateFinalThreeDay(state.game.week, activeCount, state.game.phase)

  if (input.actionId === 'share_pregnancy_news') {
    const pregnancy = getActivePregnancyAttempt(pregnancyStory, actor.id)
    const recipientIds = [...new Set(input.targetIds ?? [input.targetId])].filter(
      (id) => id && id !== actor.id
    )
    if (!pregnancy || !pregnancy.resultKnown || pregnancy.status !== 'POSITIVE') {
      return result(false, 'You need a confirmed pregnancy before sharing the news.', 0)
    }
    if (pregnancy.pregnancyPublicRevealed) {
      return result(false, 'The pregnancy news is already public.', 0)
    }
    if (recipientIds.length === 0) {
      return result(false, 'Choose at least one active hubmate to tell.', 0)
    }
    const alreadyTold = new Set(pregnancy.pregnancyNewsSharedWithIds ?? [])
    if (recipientIds.some((id) => alreadyTold.has(id))) {
      return result(false, 'You have already shared this news with that hubmate.', 0)
    }

    const leakerId = recipientIds.find((recipientId) => {
      const loyalty = state.social.reality.relationships[recipientId]?.[actor.id]?.loyalty ?? 50
      return shouldLeakPregnancyNews({
        seed: state.game.seed,
        day: state.game.week,
        attemptId: pregnancy.attemptId,
        recipientId,
        loyalty,
      })
    })
    dispatch(
      recordPregnancyNewsShare({
        attemptId: pregnancy.attemptId,
        recipientIds,
        currentDay: state.game.week,
      })
    )
    dispatch(applyEnergyDelta({ playerId: actor.id, delta: -costs.energy }))

    for (const recipientId of recipientIds) {
      const leaked = recipientId === leakerId
      dispatch(
        updateRelationship({
          source: actor.id,
          target: recipientId,
          delta: leaked ? -8 : 5,
          ...(leaked ? { tags: ['betrayal'] } : {}),
          actionSource: 'manual',
        })
      )
      if (!leaked) {
        dispatch(
          updateRelationship({
            source: recipientId,
            target: actor.id,
            delta: 3,
            actionSource: 'system',
          })
        )
      }
    }

    if (leakerId) {
      const leakerName =
        state.game.players.find((player) => player.id === leakerId)?.name ?? leakerId
      const carrierName =
        state.game.players.find((player) => player.id === pregnancy.carrierId)?.name ?? actor.name
      dispatch(
        revealPregnancyNewsLeak({
          attemptId: pregnancy.attemptId,
          leakerId,
          currentDay: state.game.week,
        })
      )
      dispatch(
        addTvEvent({
          text: `Hub leak: ${leakerName} shared ${carrierName}'s private pregnancy news. The secret is out.`,
          type: 'social',
          major: 'pregnancy_secret_leaked',
          source: 'system',
          channels: ['tv', 'dr'],
          meta: { pregnancyAttemptId: pregnancy.attemptId, forceOnTv: true },
        })
      )
      return {
        ...result(
          true,
          `${leakerName} leaked your pregnancy news. The Hub knows, and your trust with them has been damaged.`,
          (state.social.energyBank[actor.id] ?? 0) - costs.energy,
          -8,
          'Leaked'
        ),
        targetDeltas: Object.fromEntries(recipientIds.map((id) => [id, id === leakerId ? -8 : 5])),
      }
    }

    const recipientNames = recipientIds.map(
      (id) => state.game.players.find((player) => player.id === id)?.name ?? id
    )
    return {
      ...result(
        true,
        `You shared the pregnancy news privately with ${recipientNames.join(', ')}. Their loyalty determines whether they keep it secret.`,
        (state.social.energyBank[actor.id] ?? 0) - costs.energy,
        5,
        'Shared privately'
      ),
      targetDeltas: Object.fromEntries(recipientIds.map((id) => [id, 5])),
    }
  }

  if (input.actionId === 'paternity_test_self') {
    const eligibility = getPregnancyEligibility({
      actor,
      target: actor,
      currentDay: state.game.week,
      story: pregnancyStory,
      reality: state.social.reality,
      action: 'PATERNITY_TEST_SELF',
    })
    if (!eligibility.eligible) {
      return result(false, eligibility.reason, state.social.energyBank[input.actorId] ?? 0)
    }
    const resolved = revealPaternityResult(pregnancyStory, actor.id)
    if (!resolved.attempt || !resolved.fatherId) {
      return result(
        false,
        'There is no paternity result to reveal.',
        state.social.energyBank[input.actorId] ?? 0
      )
    }
    dispatch(revealPaternityResultAction({ carrierId: actor.id }))
    const father =
      state.game.players.find((player) => player.id === resolved.fatherId)?.name ??
      resolved.fatherId
    return result(
      true,
      `Paternity result: ${father} is the biological father. The result remains private until the public reveal.`,
      state.social.energyBank[input.actorId] ?? 0,
      0,
      'Paternity confirmed'
    )
  }

  if (input.actionId === 'pregnancy_test_self') {
    const eligibility = getPregnancyEligibility({
      actor,
      target: actor,
      currentDay: state.game.week,
      story: pregnancyStory,
      reality: state.social.reality,
      action: 'PREGNANCY_TEST_SELF',
    })
    if (!eligibility.eligible) {
      return result(false, eligibility.reason, state.social.energyBank[input.actorId] ?? 0)
    }
    const attempt = getLatestCarrierAttempt(pregnancyStory, actor.id)
    if (!attempt) {
      return result(
        false,
        'There is no saved pregnancy attempt to test.',
        state.social.energyBank[input.actorId] ?? 0
      )
    }
    const resolved = revealPregnancyTest(pregnancyStory, {
      attemptId: attempt.attemptId,
      currentDay: state.game.week,
    })
    if (resolved.result.tooEarly) {
      const copy = resolved.result.conceptualOnly
        ? 'It is too close to Final 3 for a conclusive result this season.'
        : `Too early to tell. A conclusive result is expected on Day ${resolved.result.availableDay}.`
      return result(false, copy, state.social.energyBank[input.actorId] ?? 0, 0, 'Too early')
    }
    dispatch(
      revealPregnancyTestAction({ attemptId: attempt.attemptId, currentDay: state.game.week })
    )
    const revealed = resolved.result.attempt
    if (!revealed) {
      return result(
        false,
        'That pregnancy attempt is no longer available.',
        state.social.energyBank[input.actorId] ?? 0
      )
    }
    if (!revealed.reactionsTriggered) {
      dispatch(markPregnancyReactions({ attemptId: revealed.attemptId, kind: 'reactions' }))
    }
    const ambiguous = (revealed.plausibleFatherIds?.length ?? 0) > 1
    return result(
      true,
      revealed.status === 'POSITIVE'
        ? `Positive. You are pregnant. The result is private for now.${ambiguous ? ' Paternity is not yet certain.' : ''}`
        : 'Negative. The result is attached to this attempt and will not change.',
      state.social.energyBank[input.actorId] ?? 0,
      revealed.status === 'POSITIVE' ? 10 : 3,
      revealed.status === 'POSITIVE' ? 'Positive' : 'Negative'
    )
  }

  const target = state.game.players.find((player) => player.id === input.targetId)
  if (!target) {
    return result(
      false,
      input.actionId === 'pregnancy_test'
        ? 'Choose the pregnancy carrier.'
        : 'Choose a hubmate for this story.',
      state.social.energyBank[input.actorId] ?? 0
    )
  }

  const relationshipScore =
    state.social.relationships[input.actorId]?.[input.targetId]?.affinity ?? 0
  const action = input.actionId === 'pregnancy_test' ? 'PREGNANCY_TEST' : 'TRY_FOR_A_BABY'
  const eligibility = getPregnancyEligibility({
    actor,
    target,
    currentDay: state.game.week,
    story: pregnancyStory,
    reality: state.social.reality,
    romanceActive: activeRomanceForPregnancy(state, input.actorId, input.targetId),
    relationshipScore,
    action,
  })
  if (!eligibility.eligible) {
    return result(false, eligibility.reason, state.social.energyBank[input.actorId] ?? 0)
  }

  if (action === 'TRY_FOR_A_BABY') {
    if (eligibility.needsHumanRoleChoice) {
      return result(
        false,
        'Choose how this pregnancy storyline applies to you first.',
        state.social.energyBank[input.actorId] ?? 0
      )
    }
    const accepted = shouldAcceptPregnancyAttempt({
      target,
      proposer: actor,
      prospectivePartnerId: target.id,
      story: pregnancyStory,
      relationshipScore,
      seed: state.game.seed,
      day: state.game.week,
    })
    if (!accepted) {
      return result(
        false,
        `${target.name} declined. This has to be a mutual decision.`,
        state.social.energyBank[input.actorId] ?? 0,
        0,
        'Declined'
      )
    }
    const started = startPregnancyAttempt(pregnancyStory, {
      actor,
      target,
      currentDay: state.game.week,
      story: pregnancyStory,
      reality: state.social.reality,
      romanceActive: true,
      relationshipScore,
      seed: state.game.seed,
      accepted: true,
      finalThreeDay,
    })
    if (!started.attempt) {
      return result(false, started.reason, state.social.energyBank[input.actorId] ?? 0)
    }
    dispatch(
      startPregnancyAttemptAction({
        actor,
        target,
        currentDay: state.game.week,
        story: pregnancyStory,
        reality: state.social.reality,
        romanceActive: true,
        relationshipScore,
        seed: state.game.seed,
        accepted: true,
        finalThreeDay,
        attemptId: started.attempt.attemptId,
      })
    )
    dispatch(applyEnergyDelta({ playerId: input.actorId, delta: -costs.energy }))
    if (costs.influence) {
      dispatch(applyInfluenceDelta({ playerId: input.actorId, delta: -costs.influence }))
    }
    if (costs.info) dispatch(applyInfoDelta({ playerId: input.actorId, delta: -costs.info }))
    dispatch(
      updateRelationship({
        source: actor.id,
        target: target.id,
        delta: 5,
        tags: ['romance'],
        actionSource: 'manual',
      })
    )
    dispatch(
      updateRelationship({
        source: target.id,
        target: actor.id,
        delta: 5,
        tags: ['romance'],
        actionSource: 'system',
      })
    )
    return result(
      true,
      started.attempt.resultAvailableDay == null
        ? `${target.name} agreed. The attempt happened too close to Final 3 for a conclusive in-season result.`
        : `${target.name} agreed. Testing opens tomorrow; a conclusive result is expected on Day ${started.attempt.resultAvailableDay}.`,
      (state.social.energyBank[input.actorId] ?? 0) - costs.energy,
      5,
      'Accepted'
    )
  }

  const attempt = getLatestAttempt(pregnancyStory, input.actorId, input.targetId)
  if (!attempt) {
    return result(
      false,
      'There is no saved pregnancy attempt to test.',
      state.social.energyBank[input.actorId] ?? 0
    )
  }
  const resolved = revealPregnancyTest(pregnancyStory, {
    attemptId: attempt.attemptId,
    currentDay: state.game.week,
  })
  if (resolved.result.tooEarly) {
    const copy = resolved.result.conceptualOnly
      ? 'It is too close to Final 3 for a conclusive result this season.'
      : `Too early to tell. A conclusive result is expected on Day ${resolved.result.availableDay}.`
    return result(false, copy, state.social.energyBank[input.actorId] ?? 0, 0, 'Too early')
  }

  dispatch(revealPregnancyTestAction({ attemptId: attempt.attemptId, currentDay: state.game.week }))
  const revealed = resolved.result.attempt
  if (!revealed) {
    return result(
      false,
      'That pregnancy attempt is no longer available.',
      state.social.energyBank[input.actorId] ?? 0
    )
  }

  if (resolved.result.changed) {
    dispatch(
      updateRelationship({
        source: actor.id,
        target: target.id,
        delta: revealed.status === 'POSITIVE' ? 10 : 3,
        actionSource: 'manual',
      })
    )
    dispatch(
      updateRelationship({
        source: target.id,
        target: actor.id,
        delta: revealed.status === 'POSITIVE' ? 10 : 3,
        actionSource: 'system',
      })
    )
  }
  if (!revealed.reactionsTriggered) {
    dispatch(markPregnancyReactions({ attemptId: revealed.attemptId, kind: 'reactions' }))
  }

  const carrierName =
    state.game.players.find((player) => player.id === revealed.carrierId)?.name ?? target.name
  const ambiguous = (revealed.plausibleFatherIds?.length ?? 0) > 1
  const publicRevealCopy =
    revealed.pregnancyPublicRevealDay == null
      ? ' The result stays private for the rest of this season because the scheduled reveal would fall at Final 3.'
      : ` The result is private today; the Hub reveal is scheduled for Day ${revealed.pregnancyPublicRevealDay}.`
  const paternityRevealCopy =
    ambiguous && revealed.paternityRevealDay != null
      ? ` Paternity is uncertain and is scheduled to be revealed on Day ${revealed.paternityRevealDay}.`
      : ''
  return result(
    true,
    revealed.status === 'POSITIVE'
      ? `Positive. ${carrierName} is pregnant.${publicRevealCopy}${paternityRevealCopy}`
      : 'Negative. The result is attached to this attempt and will not change.',
    state.social.energyBank[input.actorId] ?? 0,
    revealed.status === 'POSITIVE' ? 10 : 3,
    revealed.status === 'POSITIVE' ? 'Positive' : 'Negative'
  )
}

function playerName(state: RootState, playerId: string | null | undefined): string {
  if (!playerId) return 'that nominee'
  return (
    state.game.players.find(
      (player) => player.id === playerId || (playerId === 'user' && player.isUser)
    )?.name ?? 'that nominee'
  )
}

function formatPlayerNames(names: string[]): string {
  if (names.length === 0) return 'the opening block'
  if (names.length === 1) return names[0]
  if (names.length === 2) return `${names[0]} and ${names[1]}`
  return `${names.slice(0, -1).join(', ')}, and ${names[names.length - 1]}`
}

interface AllianceConsultationPlan {
  allianceId: string
  attendeeIds: string[]
  targetIds: string[]
  fallbackTargetIds: string[]
  planIds: string[]
  agenda: string
  summary: string
  sharedSummary?: string
  recommendations?: RealityAllianceStrategy['recommendations']
  safety?: RealityAllianceStrategy['safety']
  excusedAbsentIds: string[]
  memberPlanBeliefs: Record<string, string[]>
}

function activeAllianceAdvisors(
  state: RootState,
  alliance: RealityAlliance,
  actorId: string
): string[] {
  const activeIds = new Set(
    state.game.players
      .filter((player) => player.status !== 'evicted' && player.status !== 'jury')
      .map((player) => player.id)
  )
  return alliance.memberIds.filter((id) => id !== actorId && activeIds.has(id))
}

function nominationConsultationCandidates(state: RootState, actorId: string) {
  return getEligibleNominationTargets(state.game, actorId)
}

function isAllianceProtectedGameUnit(
  state: RootState,
  alliance: RealityAlliance,
  playerId: string
): boolean {
  if (alliance.memberIds.includes(playerId)) return true
  const cupidPartnerId = getCupidPartnerId(state.game, playerId)
  return cupidPartnerId !== null && alliance.memberIds.includes(cupidPartnerId)
}

function summarizeAlliancePreferences(
  state: RootState,
  preferences: Array<{ advisorId: string; targetId: string; score: number }>,
  label: string,
  excludedPlanTargetIds: ReadonlySet<string> = new Set()
): {
  summary: string
  targetIds: string[]
  fallbackTargetIds: string[]
  hasConsensus: boolean
  preferenceByAdvisor: Record<string, string>
  recommendations: RealityAllianceStrategy['recommendations']
} {
  const counts = new Map<string, { votes: number; score: number }>()
  for (const preference of preferences) {
    if (excludedPlanTargetIds.has(preference.targetId)) continue
    const current = counts.get(preference.targetId) ?? { votes: 0, score: 0 }
    current.votes += 1
    current.score += preference.score
    counts.set(preference.targetId, current)
  }
  const ordered = [...counts.entries()].sort(
    (left, right) =>
      right[1].votes - left[1].votes ||
      right[1].score - left[1].score ||
      left[0].localeCompare(right[0])
  )
  const primary = ordered[0]
  const fallback = ordered[1]
  const primaryId = primary?.[0]
  const topVotes = primary?.[1].votes ?? 0
  const hasConsensus =
    preferences.length >= 2 && topVotes >= 2 && topVotes / Math.max(1, preferences.length) > 0.5
  const fallbackId = hasConsensus && fallback && fallback[1].votes >= 2 ? fallback[0] : undefined
  const preferenceByAdvisor = Object.fromEntries(
    preferences.map((preference) => [preference.advisorId, preference.targetId])
  )
  const lines =
    preferences.length === 1
      ? ''
      : preferences
          .slice(0, 4)
          .map(
            (preference) =>
              `${playerName(state, preference.advisorId)} recommends ${playerName(state, preference.targetId)}`
          )
          .join('; ')
  const consensus =
    hasConsensus && primaryId
      ? `${label}: ${playerName(state, primaryId)}${
          fallbackId ? ` · backup ${playerName(state, fallbackId)}` : ''
        }`
      : preferences.length === 1 && primaryId
        ? label === 'Elimination vote'
          ? `${playerName(state, preferences[0].advisorId)} recommends ${playerName(
              state,
              primaryId
            )} for elimination. You have not chosen a position, so no alliance vote is set yet`
          : `${label}: ${playerName(state, preferences[0].advisorId)} recommends ${playerName(
              state,
              primaryId
            )}. You have not chosen a position, so the alliance has no decision yet`
        : `${label}: split; no alliance decision`
  return {
    summary: lines ? `${lines}. ${consensus}.` : `${consensus}.`,
    targetIds: hasConsensus && primaryId ? [primaryId] : [],
    fallbackTargetIds: fallbackId ? [fallbackId] : [],
    hasConsensus,
    preferenceByAdvisor,
    recommendations: preferences.map(({ advisorId, targetId }) => ({
      advisorId,
      targetIds: [targetId],
    })),
  }
}

function summarizeAllianceSlate(
  state: RootState,
  preferences: Array<{ advisorId: string; targetId: string; score: number }>,
  decisionLabel: string,
  seatCount: number
): {
  summary: string
  targetIds: string[]
  fallbackTargetIds: string[]
  preferenceByAdvisor: Record<string, string>
  recommendations: RealityAllianceStrategy['recommendations']
} {
  const counts = new Map<string, { votes: number; score: number }>()
  for (const preference of preferences) {
    const current = counts.get(preference.targetId) ?? { votes: 0, score: 0 }
    current.votes += 1
    current.score += preference.score
    counts.set(preference.targetId, current)
  }
  const ranked = [...counts.entries()].sort(
    (left, right) =>
      right[1].votes - left[1].votes ||
      right[1].score - left[1].score ||
      left[0].localeCompare(right[0])
  )
  const targetIds = ranked.slice(0, Math.max(1, seatCount)).map(([id]) => id)
  const fallbackTargetIds = ranked.slice(targetIds.length, targetIds.length + 1).map(([id]) => id)
  const preferenceByAdvisor = Object.fromEntries(
    preferences
      .filter(
        (preference, index, entries) =>
          entries.findIndex((candidate) => candidate.advisorId === preference.advisorId) === index
      )
      .map((preference) => [preference.advisorId, preference.targetId])
  )
  const names = targetIds.map((id) => playerName(state, id))
  const recommendationsByAdvisor = new Map<string, string[]>()
  for (const preference of preferences) {
    const recommendations = recommendationsByAdvisor.get(preference.advisorId) ?? []
    if (!recommendations.includes(preference.targetId)) recommendations.push(preference.targetId)
    recommendationsByAdvisor.set(preference.advisorId, recommendations)
  }
  const recommendations = [...recommendationsByAdvisor.entries()].map(([advisorId, targetIds]) => ({
    advisorId,
    targetIds,
  }))
  const recommendationLines = recommendations
    .slice(0, 4)
    .map(
      ({ advisorId, targetIds }) =>
        `${playerName(state, advisorId)} recommends ${formatPlayerNames(targetIds.map((id) => playerName(state, id)))}`
    )
    .join('; ')
  const slotLabel = decisionLabel.toLowerCase().includes('nomination')
    ? 'nomination spots'
    : 'exit spots'
  const slate = names.length > 0 ? names.join(', ') : 'no eligible targets yet'
  const slotProgress = `${targetIds.length} of ${seatCount} ${slotLabel} planned`
  return {
    summary: `${decisionLabel}: ${slate} (${slotProgress})${fallbackTargetIds.length ? ` · next option ${playerName(state, fallbackTargetIds[0])}` : ''}${recommendationLines ? `. ${recommendationLines}.` : ''}`,
    targetIds,
    fallbackTargetIds,
    preferenceByAdvisor,
    recommendations,
  }
}

function buildConsultationSlateBeliefs(
  attendeeIds: readonly string[],
  actorId: string,
  read: {
    targetIds: string[]
    fallbackTargetIds: string[]
    preferenceByAdvisor: Record<string, string>
  }
): Record<string, string[]> {
  const slateIds = new Set(read.targetIds)
  return Object.fromEntries(
    attendeeIds.map((memberId) => {
      const preference = read.preferenceByAdvisor[memberId]
      const beliefs = [
        ...read.targetIds.map((targetId) => `target:${targetId}`),
        ...read.fallbackTargetIds.map((targetId) => `fallback:${targetId}`),
      ]
      if (memberId !== actorId && preference && !slateIds.has(preference)) {
        beliefs.push(`preference:${preference}`)
      }
      return [memberId, beliefs]
    })
  )
}

function buildConsultationMemberPlanBeliefs(
  attendeeIds: readonly string[],
  actorId: string,
  read: {
    targetIds: string[]
    fallbackTargetIds: string[]
    preferenceByAdvisor: Record<string, string>
  }
): Record<string, string[]> {
  const consensusTarget = read.targetIds[0]
  const fallbackTarget = read.fallbackTargetIds[0]
  return Object.fromEntries(
    attendeeIds.map((memberId) => {
      if (memberId === actorId) {
        return [
          memberId,
          [
            ...(consensusTarget ? [`target:${consensusTarget}`] : []),
            ...(fallbackTarget ? [`fallback:${fallbackTarget}`] : []),
          ],
        ]
      }
      const preference = read.preferenceByAdvisor[memberId]
      if (!preference) return [memberId, []]
      if (preference === consensusTarget) return [memberId, [`target:${preference}`]]
      if (preference === fallbackTarget) return [memberId, [`fallback:${preference}`]]
      return [
        memberId,
        [...(consensusTarget ? [`aware:${consensusTarget}`] : []), `preference:${preference}`],
      ]
    })
  )
}

function getAllianceConsultationAgenda(
  state: RootState,
  actorId: string,
  alliance: RealityAlliance,
  attendeeIds: readonly string[]
): AllianceConsultationPlan['agenda'] | null {
  const actor = state.game.players.find((player) => player.id === actorId)
  if (
    !alliance.memberIds.includes(actorId) ||
    !actor ||
    actor.status === 'evicted' ||
    actor.status === 'jury'
  ) {
    return null
  }
  const attendeeSet = new Set(attendeeIds)
  const lohId = state.game.lohId
  const safetyHolderId = state.game.posWinnerId
  const lohIds = state.game.coLohIds?.length ? state.game.coLohIds : lohId ? [lohId] : []
  const attendeeHasLoh = lohIds.some(
    (id) => attendeeSet.has(id) || attendeeSet.has(getCupidPartnerId(state.game, id) ?? '')
  )
  const attendeeHasSafety = Boolean(
    safetyHolderId &&
    (attendeeSet.has(safetyHolderId) ||
      attendeeSet.has(getCupidPartnerId(state.game, safetyHolderId) ?? ''))
  )
  const hasCurrentLohPlan = Boolean(
    state.game.lohSocialPlan?.week === state.game.week && state.game.lohSocialPlan.lohId === lohId
  )
  const hasDisclosedLohPlan = Boolean(
    hasCurrentLohPlan &&
    attendeeIds.some((id) => state.game.lohSocialPlan?.disclosedTargetByPlayerId?.[id])
  )
  const nomineesExist = state.game.nomineeIds.length > 0
  const beforeNominations = isBeforeInitialNominations(state.game.phase)
  const voxDecides = state.game.voxPopuli?.status === 'active'

  // A vacant seat takes precedence over any discussion of how to use Safety.
  if (!voxDecides && isLohReplacementPending(state.game)) {
    const ownerId = state.game.coLohReplacementOwnerId ?? lohId
    if (
      ownerId &&
      (attendeeSet.has(ownerId) || attendeeSet.has(getCupidPartnerId(state.game, ownerId) ?? ''))
    )
      return 'replacement'
    return hasDisclosedLohPlan ? 'replacement_intel' : 'replacement_watch'
  }
  const safetyWindow = ['pos_results', 'pos_ceremony'].includes(state.game.phase)
  if (
    safetyWindow &&
    nomineesExist &&
    !state.game.povSavedId &&
    safetyHolderId &&
    state.game.nomineeIds.includes(safetyHolderId) &&
    !voxDecides
  )
    return 'backup_plan'
  if (
    attendeeHasSafety &&
    ['pos_results', 'pos_ceremony'].includes(state.game.phase) &&
    nomineesExist &&
    !state.game.povSavedId
  ) {
    return 'safety'
  }
  if (safetyWindow && nomineesExist && !state.game.povSavedId && attendeeHasLoh && !voxDecides)
    return 'safety_contingency'
  if (voxDecides && beforeNominations) return 'secret_ballot'
  if (beforeNominations && !nomineesExist && attendeeHasLoh) {
    return 'nominations'
  }
  if (beforeNominations && !nomineesExist && hasDisclosedLohPlan) {
    return 'loh_intel'
  }
  if (
    voxDecides &&
    nomineesExist &&
    ['nomination_results', 'pos_results', 'pos_ceremony'].includes(state.game.phase)
  ) {
    return 'audience_read'
  }
  if (
    ['nomination_results', 'pos_results', 'pos_ceremony'].includes(state.game.phase) &&
    nomineesExist &&
    !voxDecides
  ) {
    const activeStrategist = alliance.memberIds.some((memberId) => {
      const member = state.game.players.find((player) => player.id === memberId)
      return (
        attendeeSet.has(memberId) &&
        member &&
        member.status !== 'evicted' &&
        member.status !== 'jury' &&
        !state.game.nomineeIds.includes(memberId)
      )
    })
    if (activeStrategist) return 'block_strategy'
  }
  const voteWindow = ['pos_ceremony_results', 'social_2', 'live_vote'].includes(state.game.phase)
  if (nomineesExist && voteWindow && voxDecides) return 'audience_read'
  if (nomineesExist && voteWindow && !voxDecides) {
    const activeIds = new Set(
      state.game.players
        .filter((player) => player.status !== 'evicted' && player.status !== 'jury')
        .map((player) => player.id)
    )
    const hasEligibleAllyVoter = alliance.memberIds.some(
      (memberId) =>
        attendeeSet.has(memberId) &&
        activeIds.has(memberId) &&
        !state.game.nomineeIds.includes(memberId) &&
        memberId !== lohId
    )
    if (
      hasEligibleAllyVoter ||
      attendeeHasSafety ||
      attendeeHasLoh ||
      attendeeIds.some((id) => state.game.nomineeIds.includes(id))
    )
      return 'eviction_vote'
  }
  return null
}

export function buildAllianceConsultationPlan(
  state: RootState,
  alliance: RealityAlliance,
  actorId: string,
  requestedAdvisorIds?: readonly string[]
): AllianceConsultationPlan | null {
  const availableAdvisors = activeAllianceAdvisors(state, alliance, actorId)
  const requested = requestedAdvisorIds ? new Set(requestedAdvisorIds) : null
  const advisors = requested
    ? availableAdvisors.filter((advisorId) => requested.has(advisorId))
    : availableAdvisors
  if (advisors.length === 0) return null
  const attendeeIds = [actorId, ...advisors]
  const attendeeSet = new Set(attendeeIds)
  // A scoped consultation is a private subset meeting. Members who were not
  // invited are not treated as having skipped an alliance meeting.
  const excusedAbsentIds = alliance.memberIds.filter((id) => !attendeeSet.has(id))
  const agenda = getAllianceConsultationAgenda(state, actorId, alliance, attendeeIds)
  if (!agenda) return null
  const nominees = state.game.players.filter((player) => state.game.nomineeIds.includes(player.id))

  if (agenda === 'replacement' || agenda === 'backup_plan') {
    const candidates = getEligibleReplacementNominees(
      state.game,
      state.game.coLohReplacementOwnerId ?? state.game.lohId
    ).filter((candidate) => !isAllianceProtectedGameUnit(state, alliance, candidate.id))
    if (candidates.length === 0) return null
    const preferences = advisors
      .map((advisorId) => {
        const ranked = candidates
          .filter((candidate) => candidate.id !== advisorId)
          .map((candidate) => ({
            advisorId,
            targetId: candidate.id,
            score: getNominationTargetScore(state.game, advisorId, candidate),
          }))
          .sort(
            (left, right) => right.score - left.score || left.targetId.localeCompare(right.targetId)
          )
        return ranked[0]
      })
      .filter((entry): entry is { advisorId: string; targetId: string; score: number } =>
        Boolean(entry)
      )
    const read = summarizeAlliancePreferences(state, preferences, 'Backup nominee advice')
    const canonicalPlan = state.game.lohNominationPlan
    const lohAttending = Boolean(state.game.lohId && attendeeIds.includes(state.game.lohId))
    const disclosedReplacementId =
      canonicalPlan?.week === state.game.week &&
      canonicalPlan.lohId === state.game.lohId &&
      canonicalPlan.status === 'planned' &&
      lohAttending
        ? (canonicalPlan.replacementTargetOverrideId ??
          canonicalPlan.backupTargetId ??
          canonicalPlan.replacementTargetId)
        : undefined
    const disclosedCandidate = candidates.find(
      (candidate) => candidate.id === disclosedReplacementId
    )
    const isForecast = agenda === 'backup_plan'
    const timing = isForecast
      ? `${playerName(state, state.game.posWinnerId)} won Safety while nominated and is expected to save themselves. Safety has not been used yet. Plan a backup nominee before settling the eviction vote.`
      : 'Safety has opened a place on the block. The LOH must name a backup nominee before the eviction vote can be settled.'
    const summary = `${timing} ${
      disclosedCandidate
        ? `${playerName(state, state.game.lohId)} shares ${disclosedCandidate.name} as the current backup choice. The alliance's independent advice is: ${read.summary}`
        : read.summary
    } The LOH makes the final selection.`
    const targetId = read.targetIds[0]
    return {
      allianceId: alliance.id,
      attendeeIds,
      targetIds: isForecast ? [] : targetId ? [targetId] : [],
      fallbackTargetIds: isForecast && targetId ? [targetId] : [],
      planIds: targetId ? [`${isForecast ? 'fallback' : 'replacement'}:${targetId}`] : [],
      agenda,
      summary,
      recommendations: read.recommendations,
      excusedAbsentIds,
      memberPlanBeliefs: buildConsultationMemberPlanBeliefs(attendeeIds, actorId, read),
    }
  }

  if (agenda === 'replacement_watch') {
    return {
      allianceId: alliance.id,
      attendeeIds,
      targetIds: [],
      fallbackTargetIds: [],
      planIds: [],
      agenda,
      excusedAbsentIds,
      memberPlanBeliefs: {},
      summary:
        'Safety has opened a backup nomination. The LOH is outside this huddle and has not shared a choice with us. We can approach the LOH to protect our members; the eviction vote must wait for the final block.',
    }
  }

  if (agenda === 'replacement_intel') {
    const plan = state.game.lohSocialPlan
    const knownBy = attendeeIds.flatMap((memberId) => {
      const targetId = plan?.disclosedTargetByPlayerId?.[memberId]
      return targetId ? [{ memberId, targetId }] : []
    })
    const known = knownBy.find(({ targetId }) =>
      state.game.players.some(
        (player) =>
          player.id === targetId && player.status !== 'evicted' && player.status !== 'jury'
      )
    )
    if (!known) return null
    return {
      allianceId: alliance.id,
      attendeeIds,
      targetIds: [],
      fallbackTargetIds: [],
      planIds: [],
      agenda: 'replacement_intel',
      summary: `${known.memberId === actorId ? 'You have heard' : `${playerName(state, known.memberId)} has heard`} ${playerName(state, known.targetId)} named as a possible replacement. The seat is still open; no group vote or final nominee is recorded.`,
      excusedAbsentIds,
      memberPlanBeliefs: {},
    }
  }

  if (agenda === 'audience_read' || agenda === 'secret_ballot') {
    return {
      allianceId: alliance.id,
      attendeeIds,
      targetIds: [],
      fallbackTargetIds: [],
      planIds: [],
      agenda,
      summary:
        agenda === 'secret_ballot'
          ? 'The house sets the block by secret ballot. Compare who is vulnerable and each make your own decision in the Confessional.'
          : 'The audience decides who leaves. Compare how the Hub has come across today and what each nominee can do to make their case.',
      excusedAbsentIds,
      memberPlanBeliefs: {},
    }
  }

  if (agenda === 'loh_intel') {
    const lohPlan =
      state.game.lohSocialPlan?.week === state.game.week &&
      state.game.lohSocialPlan.lohId === state.game.lohId
        ? state.game.lohSocialPlan
        : null
    const canonicalNominationPlan = state.game.lohNominationPlan
    const canonicalPlanMatchesRules = Boolean(
      canonicalNominationPlan &&
      canonicalNominationPlan.status === 'planned' &&
      canonicalNominationPlan.week === state.game.week &&
      canonicalNominationPlan.lohId === state.game.lohId &&
      (canonicalNominationPlan.isDoubleElimination === true) ===
        (state.game.doubleEviction?.weekActive === true)
    )
    const lohIsAttending = Boolean(state.game.lohId && attendeeIds.includes(state.game.lohId))
    const disclosedCanonicalPlan =
      canonicalPlanMatchesRules && canonicalNominationPlan && lohIsAttending
        ? `${playerName(state, canonicalNominationPlan.lohId)} shares their current LOH plan: “${formatLohNominationPlanCopy(
            canonicalNominationPlan,
            (id) => playerName(state, id)
          )}”`
        : null
    return {
      allianceId: alliance.id,
      attendeeIds,
      targetIds: [],
      fallbackTargetIds: [],
      planIds: [],
      agenda: 'loh_intel',
      summary:
        disclosedCanonicalPlan ??
        buildPreNominationLohRead({
          allianceName: alliance.name,
          actorId,
          lohId: state.game.lohId,
          week: state.game.week,
          attendingMemberIds: attendeeIds,
          players: state.game.players,
          disclosuresByMemberId: lohPlan?.disclosedTargetByPlayerId,
          disclosureOutcomeByMemberId: lohPlan?.disclosureOutcomeByPlayerId,
          beliefsByOwner: state.social.reality.beliefsByOwner,
          facts: state.social.reality.facts,
        }),
      excusedAbsentIds,
      memberPlanBeliefs: {},
    }
  }

  if (agenda === 'nominations') {
    const candidates = nominationConsultationCandidates(state, actorId).filter(
      (candidate) => !isAllianceProtectedGameUnit(state, alliance, candidate.id)
    )
    if (candidates.length === 0) return null
    const nominationSeats = state.game.doubleEviction?.weekActive ? 3 : 2
    const preferences = advisors.flatMap((advisorId) => {
      const topicKey = getInquiryTopicKey('ask_nomination_advice', undefined, state.game.week)
      const priorAdvice = getInquiryAttempts(
        state.social.inquiryHistory,
        actorId,
        advisorId,
        topicKey
      ).at(-1)
      if (priorAdvice) {
        const eligibleIds = new Set(candidates.map((candidate) => candidate.id))
        return priorAdvice.answerTargetIds
          .filter((targetId) => targetId !== advisorId && eligibleIds.has(targetId))
          .slice(0, nominationSeats)
          .map((targetId, index) => ({ advisorId, targetId, score: 100 - index }))
      }
      const ranked = candidates
        .filter((candidate) => candidate.id !== advisorId)
        .map((candidate) => ({
          advisorId,
          targetId: candidate.id,
          score: getNominationTargetScore(state.game, advisorId, candidate),
        }))
        .sort(
          (left, right) => right.score - left.score || left.targetId.localeCompare(right.targetId)
        )
      return ranked.slice(0, nominationSeats)
    })
    const read = summarizeAllianceSlate(state, preferences, 'Nomination slate', nominationSeats)
    const canonicalPlan = state.game.lohNominationPlan
    const planMatchesRules = Boolean(
      canonicalPlan &&
      canonicalPlan.status === 'planned' &&
      canonicalPlan.week === state.game.week &&
      attendeeIds.includes(canonicalPlan.lohId) &&
      (canonicalPlan.isDoubleElimination === true) ===
        (state.game.doubleEviction?.weekActive === true)
    )
    const summary =
      planMatchesRules && canonicalPlan
        ? `${canonicalPlan.lohId === actorId ? 'Your saved LOH plan' : `${playerName(state, canonicalPlan.lohId)} shares their current LOH plan`}: "${formatLohNominationPlanCopy(
            canonicalPlan,
            (id) => playerName(state, id)
          )}" The alliance's independent nomination advice is: ${read.summary} The LOH retains the final nomination decision.`
        : read.summary
    const priorAdviceSummary = advisors
      .map((advisorId) => {
        const topicKey = getInquiryTopicKey('ask_nomination_advice', undefined, state.game.week)
        const priorAdvice = getInquiryAttempts(
          state.social.inquiryHistory,
          actorId,
          advisorId,
          topicKey
        ).at(-1)
        return priorAdvice
          ? `${playerName(state, advisorId)} previously told you: “${priorAdvice.answerText}”`
          : null
      })
      .filter((entry): entry is string => Boolean(entry))
      .slice(0, 4)
      .join('; ')
    const consistentSummary = priorAdviceSummary
      ? `${summary} Earlier private answers remain on record; the alliance slate uses each member's stated advice where that target is eligible: ${priorAdviceSummary}.`
      : summary
    return {
      allianceId: alliance.id,
      attendeeIds,
      targetIds: read.targetIds,
      fallbackTargetIds: read.fallbackTargetIds,
      planIds: [
        ...read.targetIds.map((id) => `target:${id}`),
        ...read.fallbackTargetIds.map((id) => `fallback:${id}`),
      ],
      agenda: 'nominations',
      summary: consistentSummary,
      sharedSummary: summary,
      recommendations: read.recommendations,
      excusedAbsentIds,
      memberPlanBeliefs: buildConsultationSlateBeliefs(attendeeIds, actorId, read),
    }
  }

  if (agenda === 'safety' || agenda === 'safety_contingency') {
    const vox = state.game.voxPopuli?.status === 'active'
    const nominatedHolder = vox
      ? nominees.find((player) => player.id === state.game.posWinnerId)
      : undefined
    const saveOptions = nominatedHolder ? [nominatedHolder] : nominees
    const preferences = advisors
      .map((advisorId) => {
        const ranked = saveOptions
          .map((nominee) => ({
            advisorId,
            targetId: nominee.id,
            score: getSafetyRelationshipScore(state.game, advisorId, nominee),
          }))
          .sort(
            (left, right) => right.score - left.score || left.targetId.localeCompare(right.targetId)
          )
        return ranked[0]
      })
      .filter((entry): entry is { advisorId: string; targetId: string; score: number } =>
        Boolean(entry)
      )
    const read = summarizeAlliancePreferences(state, preferences, 'Safety preference')
    const holderId = state.game.posWinnerId
    if (!holderId) return null
    const saveAdvice = preferences
      .map(
        ({ advisorId, targetId }) =>
          playerName(state, advisorId) + ' recommends saving ' + playerName(state, targetId) + '.'
      )
      .join(' ')
    const authority =
      holderId === actorId
        ? 'You decide whether to use Safety.'
        : agenda === 'safety_contingency'
          ? playerName(state, holderId) + ' holds Safety and has not disclosed a decision here.'
          : playerName(state, holderId) + ' decides whether to use Safety.'
    if (vox) {
      const saveId = read.targetIds[0]
      const minimum = state.game.doubleEviction?.weekActive ? 3 : 2
      return {
        allianceId: alliance.id,
        attendeeIds,
        targetIds: [],
        fallbackTargetIds: [],
        planIds: saveId ? [`save:${saveId}`] : [],
        agenda,
        summary: `${saveAdvice} ${authority} ${
          nominees.length - 1 >= minimum
            ? 'If Safety is used, the remaining nominees face the audience.'
            : 'If Safety opens a seat, the next eligible secret-ballot total supplies the backup.'
        }`,
        safety: {
          holderId,
          advice: preferences.map(({ advisorId, targetId }) => ({
            advisorId,
            saveTargetId: targetId,
          })),
        },
        excusedAbsentIds,
        memberPlanBeliefs: Object.fromEntries(
          attendeeIds.map((id) => {
            const preference = id === actorId ? saveId : read.preferenceByAdvisor[id]
            return [id, preference ? [`save:${preference}`] : []]
          })
        ),
      }
    }
    const replacementOwnerId = ['diamond', 'coup'].includes(
      state.game.specialVeto?.activeType ?? ''
    )
      ? holderId
      : (state.game.coLohReplacementOwnerId ?? state.game.lohId)
    const replacements = getEligibleReplacementNominees(state.game, replacementOwnerId).filter(
      (candidate) => !isAllianceProtectedGameUnit(state, alliance, candidate.id)
    )
    const replacementPreferences = advisors
      .map((advisorId) => {
        const ranked = replacements
          .filter((candidate) => candidate.id !== advisorId)
          .map((candidate) => ({
            advisorId,
            targetId: candidate.id,
            score: getNominationTargetScore(state.game, advisorId, candidate),
          }))
          .sort(
            (left, right) => right.score - left.score || left.targetId.localeCompare(right.targetId)
          )
        return ranked[0]
      })
      .filter((entry): entry is { advisorId: string; targetId: string; score: number } =>
        Boolean(entry)
      )
    const canonicalBackupId =
      state.game.lohSocialPlan?.week === state.game.week &&
      state.game.lohSocialPlan.lohId === state.game.lohId
        ? state.game.lohSocialPlan.backupTargetId
        : null
    if (
      state.game.lohId &&
      canonicalBackupId &&
      replacements.some((candidate) => candidate.id === canonicalBackupId)
    ) {
      const lohReplacementPreference = replacementPreferences.find(
        (preference) => preference.advisorId === state.game.lohId
      )
      const canonicalBackup = replacements.find((candidate) => candidate.id === canonicalBackupId)
      if (lohReplacementPreference && canonicalBackup) {
        lohReplacementPreference.targetId = canonicalBackupId
        lohReplacementPreference.score = getNominationTargetScore(
          state.game,
          state.game.lohId,
          canonicalBackup
        )
      }
    }
    const replacementRead = summarizeAlliancePreferences(
      state,
      replacementPreferences,
      'Conditional replacement advice'
    )
    const replacement = replacementRead.targetIds[0] ?? null
    const fallbackTargetIds = replacement ? [replacement] : [...alliance.fallbackTargetIds]
    const planIds = [
      ...alliance.currentTargetIds.map((id) => `target:${id}`),
      ...fallbackTargetIds.map((id) => `fallback:${id}`),
      ...(read.targetIds[0] ? [`save:${read.targetIds[0]}`] : []),
    ]
    const memberPlanBeliefs = Object.fromEntries(
      attendeeIds.map((memberId) => {
        if (memberId === actorId) {
          return [
            memberId,
            [
              ...(read.targetIds[0] ? [`save:${read.targetIds[0]}`] : []),
              ...(replacement ? [`fallback:${replacement}`] : []),
            ],
          ]
        }
        const savePreference = read.preferenceByAdvisor[memberId]
        const replacementPreference = replacementRead.preferenceByAdvisor[memberId]
        return [
          memberId,
          [
            ...(savePreference ? [`save:${savePreference}`] : []),
            ...(replacementPreference
              ? [
                  replacementPreference === replacement
                    ? `fallback:${replacementPreference}`
                    : `replacement_preference:${replacementPreference}`,
                ]
              : []),
          ],
        ]
      })
    )
    return {
      allianceId: alliance.id,
      attendeeIds,
      targetIds: [...alliance.currentTargetIds],
      fallbackTargetIds,
      planIds,
      agenda,
      summary: [
        saveAdvice,
        authority,
        ...replacementPreferences.map(
          ({ advisorId, targetId }) =>
            playerName(state, advisorId) +
            ' suggests ' +
            playerName(state, targetId) +
            ' if a replacement seat opens.'
        ),
        ...(replacementOwnerId && replacementPreferences.length
          ? [
              (replacementOwnerId === actorId
                ? 'You make'
                : playerName(state, replacementOwnerId) + ' makes') +
                ' the replacement choice if Safety opens a seat.',
            ]
          : []),
        'Safety has not been used yet; the final block and eviction vote are still open.',
      ]
        .filter(Boolean)
        .join(' '),
      safety: {
        holderId,
        ...(replacementOwnerId && replacementPreferences.length ? { replacementOwnerId } : {}),
        advice: advisors.map((advisorId) => ({
          advisorId,
          ...(read.preferenceByAdvisor[advisorId]
            ? { saveTargetId: read.preferenceByAdvisor[advisorId] }
            : {}),
          ...(replacementRead.preferenceByAdvisor[advisorId]
            ? { replacementTargetId: replacementRead.preferenceByAdvisor[advisorId] }
            : {}),
        })),
      },
      excusedAbsentIds,
      memberPlanBeliefs,
    }
  }

  if (agenda === 'block_strategy' || agenda === 'eviction_vote') {
    const nomineeIds = nominees.map((nominee) => nominee.id)
    if (nomineeIds.length === 0) return null
    const nominatedAdvisors = new Set(advisors.filter((id) => nomineeIds.includes(id)))
    const noncommittalAdvisors: string[] = []
    const preferences = advisors.flatMap((advisorId) => {
      const legalNomineeIds = getAiEvictionVoteTargets(state.game, advisorId, nomineeIds)
      if (legalNomineeIds.length === 0) {
        if (!nominatedAdvisors.has(advisorId)) noncommittalAdvisors.push(advisorId)
        return []
      }
      const targetId = chooseAiEvictionVote(
        state.game,
        advisorId,
        legalNomineeIds,
        state.game.seed ?? 0
      )
      if (isAllianceProtectedGameUnit(state, alliance, targetId)) {
        if (!nominatedAdvisors.has(advisorId)) noncommittalAdvisors.push(advisorId)
        return []
      }
      const firstChoice = nomineeIds.find((id) => id === targetId)
      const recommendations = firstChoice ? [firstChoice] : []
      if (state.game.doubleEviction?.weekActive) {
        const additionalChoices = legalNomineeIds
          .filter((id) => id !== firstChoice && !isAllianceProtectedGameUnit(state, alliance, id))
          .map((id) => ({
            id,
            score: getNominationTargetScore(
              state.game,
              advisorId,
              state.game.players.find((player) => player.id === id)!
            ),
          }))
          .sort((left, right) => right.score - left.score || left.id.localeCompare(right.id))
          .slice(0, 1)
          .map((choice) => choice.id)
        recommendations.push(...additionalChoices)
      }
      return recommendations.map((recommendationId, index) => ({
        advisorId,
        targetId: recommendationId,
        score:
          index === 0
            ? 1
            : getNominationTargetScore(
                state.game,
                advisorId,
                state.game.players.find((player) => player.id === recommendationId)!
              ),
      }))
    })
    const ballotPreferences = preferences.filter(
      ({ advisorId }) => !nominatedAdvisors.has(advisorId)
    )
    const survivalAppeals = [...nominatedAdvisors]
      .map((id) => {
        const name = playerName(state, id)
        const alternatives = preferences
          .filter(({ advisorId }) => advisorId === id)
          .map(({ targetId }) => playerName(state, targetId))
        const appeal = alternatives.length
          ? ` In a survival appeal, ${name} urges the alliance to target ${formatPlayerNames(alternatives)}.`
          : ''
        return `${name} is nominated and cannot cast an eviction vote.${appeal}`
      })
      .join(' ')
    const isDoubleElimination = state.game.doubleEviction?.weekActive === true
    const read = isDoubleElimination
      ? summarizeAllianceSlate(
          state,
          ballotPreferences,
          agenda === 'eviction_vote'
            ? 'Double elimination vote plan'
            : 'Double elimination strategy',
          2
        )
      : summarizeAlliancePreferences(
          state,
          ballotPreferences,
          agenda === 'eviction_vote'
            ? 'Vote consensus'
            : agenda === 'block_strategy'
              ? 'Block strategy'
              : 'Elimination vote',
          new Set(alliance.memberIds)
        )
    return {
      allianceId: alliance.id,
      attendeeIds,
      targetIds: read.targetIds,
      fallbackTargetIds: read.fallbackTargetIds,
      planIds: [
        ...read.targetIds.map((id) => `target:${id}`),
        ...read.fallbackTargetIds.map((id) => `fallback:${id}`),
      ],
      agenda,
      summary: [
        survivalAppeals,
        ballotPreferences.length
          ? read.summary
          : 'No eligible recommendation for the group vote yet.',
        agenda === 'block_strategy'
          ? 'Safety and any backup nomination can still change the block.'
          : '',
        noncommittalAdvisors.length
          ? `${noncommittalAdvisors.map((id) => playerName(state, id)).join(', ')} would not commit to the proposed group vote.`
          : '',
      ]
        .filter(Boolean)
        .join(' '),
      recommendations: read.recommendations,
      excusedAbsentIds,
      memberPlanBeliefs: isDoubleElimination
        ? buildConsultationSlateBeliefs(attendeeIds, actorId, read)
        : buildConsultationMemberPlanBeliefs(attendeeIds, actorId, read),
    }
  }

  const candidates = nominationConsultationCandidates(state, actorId).filter(
    (candidate) => !isAllianceProtectedGameUnit(state, alliance, candidate.id)
  )
  if (candidates.length === 0) return null
  const preferences = advisors
    .map((advisorId) => {
      const ranked = candidates
        .filter((candidate) => candidate.id !== advisorId)
        .map((candidate) => ({
          advisorId,
          targetId: candidate.id,
          score: getNominationTargetScore(state.game, advisorId, candidate),
        }))
        .sort(
          (left, right) => right.score - left.score || left.targetId.localeCompare(right.targetId)
        )
      return ranked[0]
    })
    .filter((entry): entry is { advisorId: string; targetId: string; score: number } =>
      Boolean(entry)
    )
  const read = summarizeAlliancePreferences(
    state,
    preferences,
    'Strategic read',
    new Set(alliance.memberIds)
  )
  return {
    allianceId: alliance.id,
    attendeeIds,
    targetIds: read.targetIds,
    fallbackTargetIds: read.fallbackTargetIds,
    planIds: [
      ...read.targetIds.map((id) => `target:${id}`),
      ...read.fallbackTargetIds.map((id) => `fallback:${id}`),
    ],
    agenda: 'strategy',
    summary: read.summary,
    recommendations: read.recommendations,
    excusedAbsentIds,
    memberPlanBeliefs: buildConsultationMemberPlanBeliefs(attendeeIds, actorId, read),
  }
}

/**
 * A Cupid pair does not share a single opinion, but they are unusually likely
 * to compare notes.  Let a meaningful one-on-one interaction lightly colour
 * the human's connection with the other half of that pair.
 */
function applyCupidPartnerRipple(
  dispatch: AppDispatch,
  state: RootState,
  actorId: string,
  targetIds: readonly string[],
  targetDeltas: Record<string, number> | undefined,
  fallbackDelta: number
): string | null {
  if (!state.game.cupidArrow || targetIds.length === 0) return null
  const targetSet = new Set(targetIds)
  const echoedPartnerIds = new Set<string>()

  for (const targetId of targetIds) {
    const partnerId = getCupidPartnerId(state.game, targetId)
    if (
      !partnerId ||
      partnerId === actorId ||
      targetSet.has(partnerId) ||
      echoedPartnerIds.has(partnerId)
    ) {
      continue
    }
    const directDelta = targetDeltas?.[targetId] ?? fallbackDelta
    if (!Number.isFinite(directDelta) || Math.abs(directDelta) < 2) continue
    const echoDelta = Math.sign(directDelta) * Math.max(1, Math.round(Math.abs(directDelta) * 0.35))
    dispatch(
      updateRelationship({
        source: actorId,
        target: partnerId,
        delta: echoDelta,
        tags: ['cupid_ripple'],
        actionSource: 'manual',
      })
    )
    dispatch(
      updateRelationship({
        source: partnerId,
        target: actorId,
        delta: Math.sign(echoDelta) * Math.max(1, Math.round(Math.abs(echoDelta) * 0.5)),
        tags: ['cupid_ripple'],
        actionSource: 'manual',
      })
    )
    echoedPartnerIds.add(partnerId)
  }

  if (echoedPartnerIds.size === 0) return null
  const names = [...echoedPartnerIds].map((id) => playerName(state, id))
  return names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`
}

/**
 * Keep LOH-target dialogue tied to the persisted canonical nomination plan.
 * The legacy social action can still decide whether the LOH discloses anything,
 * but it no longer gets to invent a different target from affinity alone.
 */
export function buildLohConsultationSummary(
  state: RootState,
  input: HumanRealityActionInput,
  fallback: string
): string {
  if (input.actionId !== 'ask_loh_target' || state.game.lohId !== input.targetId) return fallback

  const plan =
    state.game.lohSocialPlan?.week === state.game.week &&
    state.game.lohSocialPlan.lohId === state.game.lohId
      ? state.game.lohSocialPlan
      : null
  if (!plan) return fallback
  const nominationPlan =
    state.game.lohNominationPlan?.week === state.game.week &&
    state.game.lohNominationPlan.lohId === state.game.lohId
      ? state.game.lohNominationPlan
      : null
  const nominationPlanMatchesRules = Boolean(
    nominationPlan &&
    (nominationPlan.isDoubleElimination === true) ===
      (state.game.doubleEviction?.weekActive === true)
  )
  const facingName = (playerId: string) =>
    playerId === input.actorId ? 'you' : playerName(state, playerId)

  // Respect genuine refusal/repetition outcomes. Canonical strategy should fix
  // contradictory names, not turn a failed intel action into free information.
  if (
    /shut the conversation down|already answered|kept (?:their|the) plan deliberately vague/i.test(
      fallback
    )
  ) {
    return fallback
  }

  const nominees = state.game.nomineeIds.filter((id) =>
    state.game.players.some(
      (player) => player.id === id && player.status !== 'evicted' && player.status !== 'jury'
    )
  )
  const decisionStage = getLohDecisionStage(state.game)
  const replacementPending = decisionStage === 'replacement'
  const finalBlockLocked = decisionStage === 'locked'

  const disclosedTargetId =
    plan.disclosedTargetByPlayerId?.[input.actorId] ?? plan.backupTargetId ?? plan.currentTargetId
  const disclosureOutcome = plan.disclosureOutcomeByPlayerId?.[input.actorId]
  if (disclosedTargetId === getPendingAutomaticNomineeId(state.game) && disclosedTargetId) {
    return disclosedTargetId === input.actorId
      ? 'You already have the automatic nomination from finishing last. I cannot choose you for my opening nomination.'
      : `${facingName(disclosedTargetId)} already has the automatic nomination from finishing last. I cannot choose them for my opening nomination.`
  }

  if (
    nominationPlan &&
    nominationPlanMatchesRules &&
    nominationPlan.status === 'planned' &&
    disclosureOutcome === 'truthful'
  ) {
    return formatLohNominationPlanCopy(nominationPlan, (id) => playerName(state, id), {
      listenerId: input.actorId,
    })
  }

  // When the LOH gave a guarded or false answer, keep the response scoped to
  // the disclosure recorded for this listener rather than exposing the plan.
  if (
    finalBlockLocked &&
    nominees.length > 0 &&
    disclosedTargetId &&
    disclosureOutcome !== 'false' &&
    disclosureOutcome !== 'vague'
  ) {
    if (
      disclosureOutcome === 'truthful' &&
      nominationPlanMatchesRules &&
      nominationPlan?.isDoubleElimination
    ) {
      const priorities = getLohEliminationPriorityIds(nominationPlan, nominees)
      if (priorities.length === 2) {
        const survivor = nominationPlan.preferredSurvivorId
        const survivorCopy =
          survivor && nominees.includes(survivor)
            ? ` I would prefer ${facingName(survivor)} to stay.`
            : ''
        return `The block is locked. My two elimination priorities are ${formatPlayerNames(priorities.map(facingName))}.${survivorCopy} The vote decides which two nominees leave.`
      }
    }
    if (
      nominationPlanMatchesRules &&
      nominationPlan?.strategy === 'backdoor' &&
      nominationPlan.status === 'initial_block_set' &&
      !nominees.includes(nominationPlan.targetId)
    ) {
      const replacementCopy =
        nominationPlan.targetId === input.actorId
          ? 'You were my replacement target'
          : `${playerName(state, nominationPlan.targetId)} was my replacement target`
      return `The block is locked with ${formatPlayerNames(
        nominees.map((id) => playerName(state, id))
      )}. ${replacementCopy}, but Safety did not open a replacement seat, so I can only vote to eliminate someone on this block.`
    }
    const executedTargetId =
      nominationPlanMatchesRules &&
      nominationPlan?.status === 'executed' &&
      nominees.includes(nominationPlan.targetId)
        ? nominationPlan.targetId
        : disclosedTargetId
    const targetName = facingName(executedTargetId)
    if (nominees.includes(executedTargetId)) {
      return `The block is locked. ${targetName} is the person I most want out, but the vote decides who leaves.`
    }
    return `The block is locked. I can only target someone on it; ${targetName} is the name I had in mind before it was set.`
  }

  const safetyAdvice = formatLohSafetyConsultation(state.game, input.actorId)
  if (safetyAdvice) return safetyAdvice

  if (disclosureOutcome === 'vague')
    return formatVagueLohPlan(playerName(state, state.game.lohId), state.game.phase)
  if (!disclosedTargetId) return fallback

  const disclosedName = facingName(disclosedTargetId)
  if (disclosureOutcome === 'false') {
    if (
      !getLohDialogueCandidateIds(state.game, input.targetId, decisionStage).includes(
        disclosedTargetId
      )
    ) {
      return formatVagueLohPlan(playerName(state, input.targetId), state.game.phase)
    }
    if (disclosedTargetId === input.actorId) {
      return isBeforeInitialNominations(state.game.phase)
        ? 'I am willing to name you for my opening nominations.'
        : replacementPending
          ? 'I am willing to name you for the open replacement seat.'
          : finalBlockLocked
            ? 'I am willing to name you as my target for the locked block.'
            : 'I am willing to name you if Safety opens the block.'
    }
    if (isBeforeInitialNominations(state.game.phase)) {
      return `${disclosedName} is the name I am willing to give you for my opening nominations.`
    }
    return replacementPending
      ? `${disclosedName} is the name I am willing to give you for the open replacement seat.`
      : finalBlockLocked
        ? `${disclosedName} is the name I am willing to give you as my target for the locked block.`
        : `${disclosedName} is the name I am willing to give you if Safety opens the block.`
  }
  const activeBackdoorPlan =
    nominationPlan?.strategy === 'backdoor' &&
    nominationPlanMatchesRules &&
    (nominationPlan.status === 'planned' || nominationPlan.status === 'initial_block_set')
  if (activeBackdoorPlan && nominationPlan && disclosedTargetId === nominationPlan.targetId) {
    const backdoorTarget = facingName(nominationPlan.targetId)
    if (replacementPending && disclosedTargetId === nominationPlan.targetId) {
      return backdoorTarget === 'you'
        ? 'Safety opened the seat. You are my planned replacement nominee.'
        : `Safety opened the seat. ${backdoorTarget} is my planned replacement nominee.`
    }
    return backdoorTarget === 'you'
      ? 'You are my replacement target if Safety opens a replacement seat.'
      : `${backdoorTarget} is my replacement target if Safety opens a replacement seat.`
  }
  if (nominees.includes(disclosedTargetId)) {
    return disclosedTargetId === input.actorId
      ? 'You are my current target. I want the pressure on you.'
      : `${disclosedName} is my current target. That is who I want the pressure on.`
  }
  if (isBeforeInitialNominations(state.game.phase)) {
    return disclosedTargetId === input.actorId
      ? 'Right now, I am considering you for my opening nominations.'
      : `Right now, I am considering ${disclosedName} for my opening nominations.`
  }
  if (plan.backupTargetId === disclosedTargetId && disclosedTargetId !== plan.currentTargetId) {
    return replacementPending
      ? disclosedTargetId === input.actorId
        ? 'Safety opened a seat. I am considering you as the replacement nominee.'
        : `Safety opened a seat. I am considering ${disclosedName} as the replacement nominee.`
      : disclosedTargetId === input.actorId
        ? 'You are my replacement nominee if Safety opens the block.'
        : `${disclosedName} is my replacement nominee if Safety opens the block.`
  }
  return `Right now, ${disclosedName} is the person I am watching most closely.`
}

type HumanActionResolution = {
  outcome: RealitySocialEvent['outcome']
  reactions: Record<string, RealityResponseKind>
}

type HumanActionResult = ExecuteActionResult & { resolution?: HumanActionResolution }

const REACTION_RECEIPTS: Partial<
  Record<RealityResponseKind, Pick<SocialActionReceipt, 'outcomeLabel' | 'tone'>>
> = {
  REJECT: { outcomeLabel: 'Declined', tone: 'negative' },
  COUNTER: { outcomeLabel: 'Asked for different terms', tone: 'neutral' },
  QUESTION: { outcomeLabel: 'Uncertain response', tone: 'neutral' },
  LIE: { outcomeLabel: 'Uncertain response', tone: 'neutral' },
  WALK_AWAY: { outcomeLabel: 'Walked away', tone: 'warning' },
  ESCALATE: { outcomeLabel: 'Escalated', tone: 'warning' },
  DE_ESCALATE: { outcomeLabel: 'Cooled the exchange', tone: 'neutral' },
}

function getResolvedReceipt(
  resolution: HumanActionResolution | undefined
): Pick<SocialActionReceipt, 'outcomeLabel' | 'tone'> | undefined {
  if (!resolution) return undefined
  const reactions = [...new Set(Object.values(resolution.reactions))]
  if (resolution.outcome === 'PARTIAL' && reactions.length > 1) {
    return { outcomeLabel: 'Mixed result', tone: 'neutral' }
  }
  if (reactions.length > 1) return { outcomeLabel: 'Mixed reactions', tone: 'neutral' }
  return REACTION_RECEIPTS[reactions[0]]
}

function formatRealityResponse(
  state: RootState,
  input: HumanRealityActionInput,
  action: SocialActionDefinition,
  orchestration: RealityOrchestrationResult,
  compatibility: ExecuteActionResult
): string {
  const responses = orchestration.targetResponses ?? []
  if (responses.length > 1) {
    const namesByReaction = new Map<RealityResponseKind, string[]>()
    for (const { targetId, response } of responses) {
      const names = namesByReaction.get(response.kind) ?? []
      names.push(playerName(state, targetId))
      namesByReaction.set(response.kind, names)
    }
    return [...namesByReaction]
      .map(([kind, names]) => {
        const namesText = formatPlayerNames(names)
        if (kind === 'ACCEPT') return `${namesText} welcomed the conversation.`
        if (kind === 'WALK_AWAY') return `${namesText} walked away.`
        if (kind === 'ESCALATE') return `${namesText} pushed back and the exchange got heated.`
        if (kind === 'DE_ESCALATE') return `${namesText} tried to defuse the exchange.`
        if (kind === 'COUNTER') return `${namesText} asked for different terms.`
        if (kind === 'QUESTION' || kind === 'LIE') return `${namesText} held back.`
        return `${namesText} did not take to the approach.`
      })
      .join(' ')
  }
  const response = responses[0]?.response
  const targetId = responses[0]?.targetId ?? input.targetId
  const name = playerName(state, targetId)
  if (targetId === input.actorId) {
    return (
      compatibility.contextualSummary ??
      (action.id === 'observe'
        ? 'You watched the room and took note of who was talking.'
        : `You took some time for ${action.title.toLowerCase()}.`)
    )
  }
  if (response?.kind === 'WALK_AWAY')
    return `${name} walked away before the exchange could go further.`
  if (response?.kind === 'ESCALATE') return `${name} pushed back and the exchange got heated.`
  if (response?.kind === 'DE_ESCALATE')
    return `${name} tried to defuse the exchange instead of arguing back.`
  if (response?.kind === 'COUNTER')
    return `${name} asked for different terms before making a commitment.`
  if (response?.kind === 'QUESTION' || response?.kind === 'LIE')
    return `${name} stayed guarded and left you without a clear answer.`
  if (response?.reason === 'loh_pact_protection_acknowledged')
    return `${name} accepts your offer of protection.`
  if (compatibility.contextualSummary) return compatibility.contextualSummary
  const outcome = response?.accepted ? 'success' : 'failure'
  const variants =
    SOCIAL_ACTION_REACTION_COPY[action.id]?.[outcome] ??
    SOCIAL_CATEGORY_REACTION_COPY[action.category][outcome]
  const random = createDeterministicSocialRandom([
    state.game.seed,
    orchestration.event?.id,
    targetId,
  ])
  return variants[Math.floor(random() * variants.length)]
    .replaceAll('{target}', name)
    .replaceAll(
      '{subject}',
      input.subjectId ? playerName(state, input.subjectId) : 'another hubmate'
    )
}

export function executeHumanRealityAction(input: HumanRealityActionInput) {
  return (dispatch: AppDispatch, getState: () => RootState): HumanActionResult => {
    const beforeState = getState()
    const previousIds = new Set((beforeState.social.sessionLogs ?? []).map((entry) => entry.id))
    const relationshipBefore = getDisplayedRelationshipScores(beforeState, input.actorId)
    const outcome = dispatch(performHumanRealityAction(input))
    const afterState = getState()
    const relationshipAfter = getDisplayedRelationshipScores(afterState, input.actorId)
    const relationshipShifts = Object.fromEntries(
      [...new Set([...relationshipBefore.keys(), ...relationshipAfter.keys()])]
        .map(
          (playerId) =>
            [
              playerId,
              (relationshipAfter.get(playerId) ?? 0) - (relationshipBefore.get(playerId) ?? 0),
            ] as const
        )
        .filter(([, delta]) => delta !== 0)
    )
    const entries = (getState().social.sessionLogs ?? []).filter(
      (entry) =>
        entry.id &&
        !previousIds.has(entry.id) &&
        entry.actorId === input.actorId &&
        (entry.actionId === input.actionId ||
          (input.actionId === 'ally' && entry.actionId === 'proposeAlliance'))
    )
    const mixedOutcome = entries.some((entry) => entry.outcome !== entries[0].outcome)
    for (const entry of entries) {
      // Pact receipts already carry their precise consent status and cost-free
      // dialogue. Other actions need the final summary, including LOH advice
      // and any Cupid consequences added after the compatibility log was saved.
      if (!entry.id) continue
      if (entry.receipt) {
        dispatch(
          finalizeSocialActionReceipt({
            entryId: entry.id,
            receipt: { ...entry.receipt, relationshipShifts },
          })
        )
        continue
      }
      const relationshipStrain = Object.values(relationshipShifts).some((delta) => delta < 0)
      const resolvedReceipt = getResolvedReceipt(outcome.resolution)
      const tone = mixedOutcome
        ? 'neutral'
        : entry.outcome === 'failure'
          ? 'negative'
          : relationshipStrain
            ? 'warning'
            : 'positive'
      dispatch(
        finalizeSocialActionReceipt({
          entryId: entry.id,
          receipt: {
            groupId: entries[0].id,
            relationshipShifts,
            summary: outcome.summary,
            outcomeLabel: mixedOutcome
              ? 'Mixed result'
              : entry.outcome === 'failure'
                ? 'Failed'
                : relationshipStrain
                  ? 'Succeeded with relationship strain'
                  : 'Completed',
            tone,
            ...resolvedReceipt,
          },
        })
      )
    }
    return {
      ...outcome,
      relationshipShifts,
      receiptRecorded: entries.length > 0,
      ...(entries[0]?.id ? { receiptId: entries[0].receipt?.groupId ?? entries[0].id } : {}),
    }
  }
}

/** Match the compact relationship value shown in SocialPanelV2. */
function getDisplayedRelationshipScores(state: RootState, actorId: string): Map<string, number> {
  const dramaMode = getEffectiveSocialMode(state) === 'drama'
  const scores = new Map<string, number>()
  for (const player of state.game.players) {
    if (player.isUser || player.status === 'evicted' || player.status === 'jury') continue
    if (dramaMode) {
      const edge = state.social.reality.relationships[actorId]?.[player.id]
      if (
        !edge ||
        (edge.perceivedLabel === 'UNKNOWN' &&
          edge.familiarity <= 0 &&
          edge.lastMeaningfulInteraction === undefined)
      ) {
        continue
      }
      scores.set(player.id, projectRealityAffinity(edge))
      continue
    }
    const outward = state.social.relationships[actorId]?.[player.id]?.affinity
    const inward = state.social.relationships[player.id]?.[actorId]?.affinity
    if (outward !== undefined || inward !== undefined) {
      scores.set(player.id, Math.round(((outward ?? 0) + (inward ?? 0)) / 2))
    }
  }
  return scores
}

function performHumanRealityAction(input: HumanRealityActionInput) {
  return (dispatch: AppDispatch, getState: () => RootState): HumanActionResult => {
    const state = getState()
    const action = getActionById(input.actionId)
    const effectiveResources = getEffectiveHumanResources(state, input.actorId)
    const energy = effectiveResources.energy
    if (!action) return result(false, 'Unknown action', energy)
    const actor = state.game.players.find((player) => player.id === input.actorId)
    if (!actor?.isUser || actor.status === 'evicted' || actor.status === 'jury') {
      return result(false, 'This player cannot use Social right now.', energy, 0, 'Unavailable')
    }
    if (['proposeAlliance', 'ally', 'break_alliance'].includes(input.actionId)) {
      if ((input.targetIds?.length ?? 1) > 1)
        return result(
          false,
          'Choose one partner for a personal pact, or use Your Alliances to agree a group roster.',
          energy,
          0,
          'Invalid selection'
        )
      return executeAction(input.actorId, input.targetId, input.actionId, { source: 'manual' })
    }

    const dramaMode = getEffectiveSocialMode(state) === 'drama'
    const actionTargetMode = resolveActionTargetMode(action, dramaMode)
    const requestedTargetIds = input.targetIds ?? [input.targetId]
    const targetIds =
      actionTargetMode === 'none'
        ? []
        : [...new Set(requestedTargetIds.filter((targetId) => Boolean(targetId)))]
    if (actionTargetMode !== 'none' && !targetIds.includes(input.targetId)) {
      return result(false, 'Choose a valid recipient first.', energy, 0, 'Unavailable')
    }
    const isPrimaryBatch = actionTargetMode === 'primary' && targetIds.length > 1
    const eligibility = validateSocialExecution(state, {
      action,
      actorId: input.actorId,
      targetIds,
      subjectId: input.subjectId,
      requireCompleteSelection: true,
      allowPrimaryBatch: true,
    })
    if (!eligibility.eligible) return result(false, eligibility.reason, energy, 0, 'Unavailable')

    const pawnOffer =
      input.actionId === 'reassure' && targetIds.length === 1
        ? getPendingNominationPawnOffer(state.game, state.social, input.actorId, input.targetId)
        : null
    const pawnSummary = pawnOffer
      ? `${playerName(state, pawnOffer.facadeId)} agreed to go on the block as a pawn after you reassured them about the plan.`
      : undefined

    const baseExecutionCosts = getDynamicInquiryCosts(
      action,
      input.actorId,
      input.targetId,
      input.subjectId,
      state.game.week,
      state.social.inquiryHistory,
      normalizeActionCosts(
        action,
        actionTargetMode === 'multi' ? targetIds.length : actionTargetMode === 'none' ? 0 : 1,
        dramaMode
      )
    )
    // Reprice against current state so a stale preview or direct caller cannot
    // underpay a multi-recipient move.
    const executionCosts = isPrimaryBatch
      ? {
          energy: baseExecutionCosts.energy * targetIds.length,
          influence: baseExecutionCosts.influence * targetIds.length,
          info: baseExecutionCosts.info * targetIds.length,
        }
      : baseExecutionCosts

    // During Depression Shock, a housemate may simply shut the conversation
    // down. Resolve this before affordability/execution so a refusal costs the
    // human no energy, influence or information.
    if (
      shouldDepressionShockRefuseConversation({
        gameId: state.game.gameId,
        week: state.game.week,
        actorId: input.actorId,
        targetIds,
        actionId: input.actionId,
      })
    ) {
      const targetNames = targetIds
        .filter((targetId) => targetId !== input.actorId)
        .map(
          (targetId) =>
            state.game.players.find((player) => player.id === targetId)?.name ?? targetId
        )
      const subject = targetNames.length === 1 ? targetNames[0] : 'The hubmates'
      return result(
        false,
        `${subject} refused to talk right now. The mood in the Hub is too low.`,
        energy,
        0,
        'Refused'
      )
    }

    const { influence, info } = effectiveResources
    if (
      input.actionId !== 'ask_nemesis_reason' &&
      (energy < executionCosts.energy ||
        influence < executionCosts.influence ||
        info < executionCosts.info)
    ) {
      return result(false, 'Insufficient resources. Nothing was spent.', energy, 0, 'Unavailable')
    }

    // Classic is a complete, independent social ruleset. It must never create
    // premium Reality events, causal memories, or simulation traces.
    if (!dramaMode) {
      const mode = actionTargetMode
      if (mode === 'multi') {
        return executeGroupAction(input.actorId, targetIds, input.actionId, {
          source: 'manual',
          costOverride: executionCosts,
        })
      }
      if (targetIds.length > 1) {
        return targetIds
          .map((targetId, index) =>
            executeAction(input.actorId, targetId, input.actionId, {
              source: 'manual',
              subjectId: input.subjectId,
              conversationRefusalAlreadyResolved: true,
              batchSelectionAlreadyValidated: true,
              waiveCosts: index > 0,
              costOverride: index === 0 ? executionCosts : { energy: 0, influence: 0, info: 0 },
            })
          )
          .reduce<ExecuteActionResult>(
            (combined, entry, index) => ({
              success: combined.success || entry.success,
              summary:
                index === targetIds.length - 1
                  ? `Reached ${targetIds.length} hubmates.`
                  : combined.summary,
              newEnergy: entry.newEnergy,
              delta: (combined.delta * index + entry.delta) / Math.max(1, index + 1),
              label: entry.label,
              score: (combined.score * index + entry.score) / Math.max(1, index + 1),
              targetDeltas: {
                ...(combined.targetDeltas ?? {}),
                [targetIds[index]]: entry.delta,
              },
            }),
            result(false, '', energy)
          )
      }
      const classicResult = executeAction(
        input.actorId,
        mode === 'none' ? input.actorId : input.targetId,
        input.actionId,
        {
          source: 'manual',
          subjectId: input.subjectId,
          costOverride: executionCosts,
          ...(pawnOffer
            ? {
                outcome: 'success' as const,
                repetitionAlreadyResolved: true,
                conversationRefusalAlreadyResolved: true,
              }
            : {}),
        }
      )
      if (pawnOffer && classicResult.success) {
        const domain = createDraft(getState().social.reality)
        upsertRealityFacadeAgreement(domain, pawnOffer)
        dispatch(commitRealityDomainUpdate({ domain: finishDraft(domain) }))
      }
      return {
        ...classicResult,
        summary: buildLohConsultationSummary(
          getState(),
          input,
          (classicResult.success && pawnSummary) || classicResult.summary
        ),
      }
    }

    // Context-only private Nemesis inquiry is resolved by its persisted story,
    // not a generic random Social action. It cannot be batched, spoofed with
    // free costOverrides, charged twice, or used before the identity is known.
    if (input.actionId === 'ask_nemesis_reason') {
      const availability = getNemesisReasonAvailability(
        state.social.reality,
        input.actorId,
        input.targetId,
        state.game.week
      )
      const actor = state.game.players.find((player) => player.id === input.actorId)
      const target = state.game.players.find((player) => player.id === input.targetId)
      if (
        !actor?.isUser ||
        !target ||
        target.status === 'evicted' ||
        target.status === 'jury' ||
        targetIds.length !== 1 ||
        !availability.eligible
      ) {
        return result(false, availability.reason || 'This conversation is unavailable.', energy)
      }
      if (state.game.weekendInterlude?.active) {
        return result(false, 'This conversation must happen during regular Social time.', energy)
      }
      if (energy < 1) {
        return result(false, 'You need 1 Social Energy. Nothing was spent.', energy)
      }
      const draft = createDraft(state.social.reality)
      const answer = askRevealedNemesisWhy(draft, {
        humanId: input.actorId,
        targetId: input.targetId,
        name: target.name,
        at: { day: state.game.week, phase: state.game.phase },
        seed: state.game.seed ?? 0,
        identity: target.aiGameIdentity,
        playerNames: Object.fromEntries(
          state.game.players.map((player) => [player.id, player.name])
        ),
      })
      if (!answer) {
        finishDraft(draft)
        return result(false, 'That question is no longer available.', energy)
      }
      dispatch(commitRealityDomainUpdate({ domain: finishDraft(draft) }))
      dispatch(applyEnergyDelta({ playerId: input.actorId, delta: -1 }))
      const after = getState()
      const remaining = after.social.energyBank[input.actorId] ?? 0
      dispatch(
        recordSocialAction({
          entry: {
            actionId: input.actionId,
            actorId: input.actorId,
            targetId: input.targetId,
            cost: 1,
            costs: { energy: 1, influence: 0, info: 0 },
            newEnergy: remaining,
            balancesAfter: {
              energy: remaining,
              influence: after.social.influenceBank[input.actorId] ?? 0,
              info: after.social.infoBank[input.actorId] ?? 0,
            },
            delta: 0,
            outcome: answer.answered ? 'success' : 'failure',
            label: answer.answered ? 'Explained' : 'Refused',
            score: 0,
            timestamp: Date.now(),
            week: state.game.week,
            phase: state.game.phase,
            source: 'manual',
            narrative: answer.text,
            receipt: {
              summary: answer.text,
              outcomeLabel: answer.answered ? 'Explained' : 'Refused',
              tone: answer.answered ? 'neutral' : 'warning',
            },
          },
        })
      )
      return result(true, answer.text, remaining, 0, answer.answered ? 'Explained' : 'Refused')
    }

    const contract = getRealityActionContract(input.actionId)
    if (!contract) return result(false, 'Unknown action', energy)

    if (input.actionId === 'proposeAlliance' && input.targetId) {
      const alreadyProposedThisPhase = state.social.reality.events.some(
        (event) =>
          event.day === state.game.week &&
          event.phase === getWeekendActivityPhase(state) &&
          event.actorId === input.actorId &&
          event.actionId === 'proposeAlliance' &&
          event.targetIds.includes(input.targetId)
      )
      if (alreadyProposedThisPhase) {
        const targetName =
          state.game.players.find((player) => player.id === input.targetId)?.name ?? 'them'
        return result(
          false,
          `You already approached ${targetName} about an alliance this phase. Give the conversation time before trying again.`,
          energy,
          0,
          'Already approached'
        )
      }
    }

    const consultationAlliance =
      input.actionId === 'consult_alliance' && input.targetId
        ? input.consultationAllianceId
          ? (() => {
              const alliance = state.social.reality.alliances[input.consultationAllianceId]
              return alliance &&
                isCurrentAlliance(alliance) &&
                allianceKind(alliance) === 'GROUP' &&
                alliance.memberIds.includes(input.actorId) &&
                alliance.memberIds.includes(input.targetId)
                ? alliance
                : null
            })()
          : findRealityAllianceForConsultation(state.social.reality, input.actorId, input.targetId)
        : null
    if (input.actionId === 'consult_alliance' && !consultationAlliance) {
      return result(false, 'You do not share an active alliance with that hubmate.', energy)
    }
    const selectedConsultationAdvisorIds =
      input.actionId === 'consult_alliance' && input.consultationScope === 'selected'
        ? targetIds
        : undefined
    if (consultationAlliance && selectedConsultationAdvisorIds) {
      const allShareThisAlliance = selectedConsultationAdvisorIds.every((advisorId) =>
        consultationAlliance.memberIds.includes(advisorId)
      )
      if (!allShareThisAlliance) {
        return result(
          false,
          'Selected allies must all belong to the same alliance with you.',
          energy,
          0,
          'Invalid consultation group'
        )
      }
    }
    if (consultationAlliance) {
      const invitedIds = selectedConsultationAdvisorIds
        ? [input.actorId, ...selectedConsultationAdvisorIds]
        : [input.actorId, ...activeAllianceAdvisors(state, consultationAlliance, input.actorId)]
      const agenda = getAllianceConsultationAgenda(
        state,
        input.actorId,
        consultationAlliance,
        invitedIds
      )
      if (!agenda) {
        return result(
          false,
          'No alliance member has a useful read or decision role for the current game moment.',
          energy,
          0,
          'No useful consultation'
        )
      }
      const invited = new Set(invitedIds)
      const alreadyMet = state.social.reality.events.some(
        (event) =>
          event.type === 'ALLIANCE_STRATEGY_MEETING' &&
          event.day === state.game.week &&
          event.phase === getWeekendActivityPhase(state) &&
          event.reason.startsWith(`strategy_meeting:${consultationAlliance.id}:${agenda}:`) &&
          event.participantIds.length === invited.size &&
          event.participantIds.every((participantId) => invited.has(participantId))
      )
      if (alreadyMet) {
        return result(
          false,
          'You already held an alliance huddle on this decision today.',
          energy,
          0,
          'Already consulted'
        )
      }
    }
    const executionTargetIds = consultationAlliance
      ? selectedConsultationAdvisorIds
        ? activeAllianceAdvisors(state, consultationAlliance, input.actorId).filter((id) =>
            selectedConsultationAdvisorIds.includes(id)
          )
        : activeAllianceAdvisors(state, consultationAlliance, input.actorId)
      : targetIds
    if (consultationAlliance && executionTargetIds.length === 0) {
      return result(false, 'No active alliance member is available for a huddle.', energy)
    }
    const consultationPlan = consultationAlliance
      ? buildAllianceConsultationPlan(
          state,
          consultationAlliance,
          input.actorId,
          selectedConsultationAdvisorIds
        )
      : null
    if (consultationAlliance && !consultationPlan) {
      return result(
        false,
        'There is no useful alliance strategy question to resolve right now.',
        energy
      )
    }

    // Inquiry responses use their durable answer history to govern candour,
    // repeat pressure, and walkaways. Keep that same resolution in Reality
    // Mode, while recording a private causal event for the conversation.
    if (getInquiryKind(input.actionId)) {
      const inquiryResult = executeAction(input.actorId, input.targetId, input.actionId, {
        source: 'manual',
        subjectId: input.subjectId,
        costOverride: executionCosts,
      })
      if (!inquiryResult.success) return inquiryResult
      const latestState = getState()
      const answer = latestState.social.inquiryHistory.at(-1)
      if (answer?.askerId === input.actorId && answer.respondentId === input.targetId) {
        const domain = createDraft(latestState.social.reality)
        appendRealityEvent(domain, {
          day: state.game.week,
          phase: state.game.phase,
          type: 'SOCIAL_INQUIRY_RESOLVED',
          actionId: input.actionId,
          actorId: input.actorId,
          targetIds: [input.targetId],
          participantIds: [input.actorId, input.targetId],
          witnessIds: [],
          visibility: 'PRIVATE',
          outcome: answer.hardRefused
            ? 'FAILURE'
            : answer.tone === 'VAGUE' || answer.tone === 'REPEATED'
              ? 'PARTIAL'
              : 'SUCCESS',
          reason: `inquiry:${answer.kind.toLowerCase()}:${answer.tone.toLowerCase()}`,
          tags: ['INQUIRY', answer.kind, answer.tone],
          relatedFactIds: [],
          relatedPromiseIds: [],
          relatedThreadIds: [],
          publicEligible: false,
          juryEligible: false,
        })
        dispatch(replaceRealityDomain(finishDraft(domain)))
      }
      return inquiryResult
    }

    const pregnancyResult = executePregnancyFlow(state, input, dispatch, executionCosts)
    if (pregnancyResult) return pregnancyResult

    const direction =
      executionTargetIds.length === 0
        ? 'SELF'
        : executionTargetIds.length > 1
          ? 'GROUP'
          : 'HUMAN_TO_AI'
    let simulation = state.social.realitySimulation
    if (!simulation.rng) {
      simulation = createInitialRealitySimulationState(
        deriveRealitySimulationSeed(state.game.seed ?? 0, state.game.gameId ?? '')
      )
    }
    if (input.coordinationAllianceId) {
      const group = state.social.reality.alliances[input.coordinationAllianceId]
      if (
        !isCurrentAlliance(group) ||
        !group.memberIds.includes(input.actorId) ||
        executionTargetIds.some((id) => !group.memberIds.includes(id))
      )
        return result(false, 'Choose a current alliance and its members.', energy)
    }
    const context = buildContext(state)
    const orchestration = runRealityOpportunity({
      domain: state.social.reality,
      simulation,
      opportunity: {
        actorId: input.actorId,
        direction,
        context,
        actors: buildActors(state),
        candidates: [
          {
            action: contract,
            targetIds: direction === 'GROUP' ? [...executionTargetIds].sort() : executionTargetIds,
            subjectId: input.subjectId,
            allianceId: input.coordinationAllianceId,
            // An arranged huddle and a voluntary pawn offer already have consent.
            acceptanceChanceOverride: consultationAlliance || pawnOffer ? 1 : undefined,
            repetitionByTarget:
              consultationAlliance || pawnOffer
                ? undefined
                : getPhaseRepetition(state, input, executionTargetIds),
            promiseContradicted:
              input.actionId === 'protect'
                ? isProtectionPromiseContradicted(state, input.actorId, input.targetId)
                : undefined,
          },
        ],
      },
    })
    if (!orchestration.event) {
      dispatch(replaceRealityDomain(orchestration.domain))
      dispatch(replaceRealitySimulation(orchestration.simulation))
      const reason =
        orchestration.response?.kind === 'COUNTER'
          ? 'They made a counteroffer.'
          : orchestration.selectedActionId
            ? 'They were not ready to resolve that conversation.'
            : orchestration.simulation.trace.at(-1)?.reason === 'no_eligible_candidate'
              ? 'That action is not valid in this situation.'
              : 'No action was selected.'
      return result(false, reason, energy, 0, orchestration.response?.kind ?? 'Unavailable')
    }
    // Compatibility "success" is intentionally stricter than "the conversation
    // produced a Reality event". COUNTERED and PARTIAL outcomes still cost the
    // action and remain in Reality memory, but they must not receive full legacy
    // success rewards or trigger success-only downstream adapters.
    const resolvedAsSuccess = orchestration.event.outcome === 'SUCCESS'
    // Orchestration returns an immutable domain snapshot. Follow-up effects
    // such as alliance huddles and discovered warnings still need to update it.
    const resolvedDomain = createDraft(orchestration.domain)
    const targetCompatibilitySucceeded = (targetId: string): boolean => {
      const targetResponse = orchestration.targetResponses?.find(
        (entry) => entry.targetId === targetId
      )?.response
      return targetResponse
        ? targetResponse.accepted || contract.purposes.includes('CONFLICT')
        : resolvedAsSuccess
    }
    let allianceConsultationSummary: string | null = null
    if (resolvedAsSuccess && consultationPlan) {
      if (consultationPlan.agenda === 'loh_intel') {
        // Record the information huddle without replacing a formal alliance
        // target slate or changing members' stored plan beliefs.
        appendRealityEvent(resolvedDomain, {
          day: state.game.week,
          phase: state.game.phase,
          type: 'ALLIANCE_STRATEGY_MEETING',
          allianceId: consultationPlan.allianceId,
          actorId: input.actorId,
          targetIds: [],
          participantIds: consultationPlan.attendeeIds,
          witnessIds: [],
          visibility: 'GROUP_VISIBLE',
          outcome: 'SUCCESS',
          reason: `strategy_meeting:${consultationPlan.allianceId}:loh_intel:${orchestration.event.id}`,
          allianceConsultationSummary: consultationPlan.summary,
          tags: ['ALLIANCE', 'STRATEGY', 'MEETING', 'INTEL'],
          relatedFactIds: [],
          relatedPromiseIds: [],
          relatedThreadIds: [],
          publicEligible: false,
          juryEligible: true,
        })
      } else {
        holdRealityAllianceStrategyMeeting(resolvedDomain, {
          allianceId: consultationPlan.allianceId,
          callerId: input.actorId,
          attendeeIds: consultationPlan.attendeeIds,
          targetIds: consultationPlan.targetIds,
          fallbackTargetIds: consultationPlan.fallbackTargetIds,
          planIds: consultationPlan.planIds,
          agenda: consultationPlan.agenda,
          consultationSummary: consultationPlan.sharedSummary ?? consultationPlan.summary,
          recommendations: consultationPlan.recommendations,
          safety: consultationPlan.safety,
          at: { day: state.game.week, phase: state.game.phase },
          sourceEventId: orchestration.event.id,
          excusedAbsentIds: consultationPlan.excusedAbsentIds,
          memberPlanBeliefs: consultationPlan.memberPlanBeliefs,
        })
      }
      allianceConsultationSummary =
        input.consultationScope === 'alliance'
          ? (consultationPlan.sharedSummary ?? consultationPlan.summary)
          : consultationPlan.summary
    }
    const dangerWarningDiscovered =
      resolvedAsSuccess &&
      input.actionId === 'warn_about_danger' &&
      Boolean(state.game.lohId) &&
      state.game.lohId !== input.actorId &&
      isDangerWarningDiscovered(state, input)
    if (dangerWarningDiscovered && state.game.lohId) {
      applyRealityRelationshipChange(resolvedDomain, {
        sourceId: state.game.lohId,
        targetId: input.actorId,
        deltas: { trust: -7, warmth: -4, suspicion: 9, resentment: 4, familiarity: 2 },
        day: state.game.week,
        phase: state.game.phase,
        eventId: `warning-discovered:${state.game.week}:${input.actorId}:${input.targetId}`,
        anchor: 'negative',
      })
    }
    const deferredLogs: SocialActionLogEntry[] = []
    const compatibilityOptions = {
      source: 'manual' as const,
      repetitionAlreadyResolved: true,
      conversationRefusalAlreadyResolved: true,
      batchSelectionAlreadyValidated: isPrimaryBatch,
      deferLog: (entry: SocialActionLogEntry) => deferredLogs.push(entry),
    }
    const compatibility = consultationAlliance
      ? executeAction(input.actorId, input.targetId, input.actionId, {
          ...compatibilityOptions,
          subjectId: input.subjectId,
          outcome: resolvedAsSuccess ? 'success' : 'failure',
          costOverride: executionCosts,
        })
      : direction === 'GROUP' && actionTargetMode === 'multi'
        ? executeGroupAction(input.actorId, executionTargetIds, input.actionId, {
            ...compatibilityOptions,
            outcome: resolvedAsSuccess ? 'success' : 'failure',
            targetOutcomes: Object.fromEntries(
              executionTargetIds.map((targetId) => [
                targetId,
                targetCompatibilitySucceeded(targetId) ? 'success' : 'failure',
              ])
            ),
            costOverride: executionCosts,
          })
        : direction === 'GROUP'
          ? executionTargetIds
              .map((targetId, index) =>
                executeAction(input.actorId, targetId, input.actionId, {
                  ...compatibilityOptions,
                  subjectId: input.subjectId,
                  outcome: targetCompatibilitySucceeded(targetId) ? 'success' : 'failure',
                  waiveCosts: index > 0,
                  costOverride: index === 0 ? executionCosts : { energy: 0, influence: 0, info: 0 },
                })
              )
              .reduce<ExecuteActionResult>(
                (combined, entry, index) => ({
                  success: combined.success || entry.success,
                  summary:
                    index === executionTargetIds.length - 1
                      ? `Reached ${executionTargetIds.length} hubmates.`
                      : combined.summary,
                  newEnergy: entry.newEnergy,
                  delta: (combined.delta * index + entry.delta) / Math.max(1, index + 1),
                  label: orchestration.response?.kind ?? entry.label,
                  score: (combined.score * index + entry.score) / Math.max(1, index + 1),
                  targetDeltas: {
                    ...(combined.targetDeltas ?? {}),
                    [executionTargetIds[index]]: entry.delta,
                  },
                }),
                result(false, '', energy)
              )
          : executeAction(
              input.actorId,
              direction === 'SELF' ? input.actorId : input.targetId,
              input.actionId,
              {
                ...compatibilityOptions,
                subjectId: input.subjectId,
                outcome: resolvedAsSuccess ? 'success' : 'failure',
                costOverride: executionCosts,
              }
            )
    if (!compatibility.success) {
      finishDraft(resolvedDomain)
      return compatibility
    }
    if (pawnOffer && resolvedAsSuccess) upsertRealityFacadeAgreement(resolvedDomain, pawnOffer)
    // Legacy spends and direct relationship writes run first. Publish action
    // logs only after projecting the causal world so downstream strategies and
    // intel can add their effects without a later replacement erasing them.
    dispatch(replaceRealityDomain(finishDraft(resolvedDomain)))
    dispatch(replaceRealitySimulation(orchestration.simulation))
    const reactions = Object.fromEntries(
      (orchestration.targetResponses ?? []).map(({ targetId, response }) => [
        targetId,
        response.kind,
      ])
    )
    for (const entry of deferredLogs) {
      const recipientIds = entry.targetIds ?? [entry.targetId]
      const targetReactions = Object.fromEntries(
        recipientIds.flatMap((id) => (reactions[id] ? [[id, reactions[id]]] : []))
      )
      dispatch(
        recordSocialAction({
          entry: {
            ...entry,
            realityEventId: orchestration.event.id,
            visibility: orchestration.event.visibility,
            targetReactions,
          },
        })
      )
    }
    // An accepted human alliance is authoritative in both relationship models.
    // Projecting the Reality domain can otherwise leave one legacy direction
    // just below the threshold used by badges and action eligibility.
    if (resolvedAsSuccess && input.actionId === 'proposeAlliance' && targetIds.length === 1) {
      dispatch(
        updateRelationship({
          source: input.actorId,
          target: input.targetId,
          delta: 0,
          tags: [ALLIANCE_TAG],
          // The compatibility action already recorded the player-authored
          // alliance transition and its one canonical resource reward. This
          // second write only repairs the post-projection legacy affinity/tag
          // representation, so it must not pay the transition a second time.
          actionSource: 'system',
        })
      )
      dispatch(
        updateRelationship({
          source: input.targetId,
          target: input.actorId,
          delta: 0,
          tags: [ALLIANCE_TAG],
          actionSource: 'system',
        })
      )
    }
    const cupidRipplePartnerNames = resolvedAsSuccess
      ? applyCupidPartnerRipple(
          dispatch,
          state,
          input.actorId,
          executionTargetIds,
          compatibility.targetDeltas,
          compatibility.delta
        )
      : null
    const allianceProposalCountered =
      input.actionId === 'proposeAlliance' && orchestration.response?.kind === 'COUNTER'
    let baseSummary =
      allianceConsultationSummary ??
      (resolvedAsSuccess ? pawnSummary : undefined) ??
      formatRealityResponse(state, input, action, orchestration, compatibility)
    if (allianceProposalCountered) {
      const targetName =
        state.game.players.find((player) => player.id === input.targetId)?.name ?? 'They'
      baseSummary = `${targetName} made a counteroffer. No alliance was formed yet.`
    } else if (input.actionId === 'warn_about_danger' && resolvedAsSuccess) {
      const targetName =
        state.game.players.find((player) => player.id === input.targetId)?.name ?? 'They'
      baseSummary = dangerWarningDiscovered
        ? `${targetName} appreciated the warning, but the LOH found out you leaked the plan.`
        : `${targetName} appreciated the warning and kept your source private.`
    }
    const latestState = getState()
    return {
      ...compatibility,
      summary: `${buildLohConsultationSummary(latestState, input, baseSummary)}${
        cupidRipplePartnerNames
          ? ` The exchange is likely to travel through the Cupid bond to ${cupidRipplePartnerNames}.`
          : ''
      }`,
      label: orchestration.response?.kind ?? compatibility.label,
      score: orchestration.score?.total ?? compatibility.score,
      resolution: { outcome: orchestration.event.outcome, reactions },
    }
  }
}

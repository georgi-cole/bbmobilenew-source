import { buildStrategicThreatSnapshot } from '../strategicThreat'
import {
  isPendingAllianceRequest,
  manageAlliance,
  type AllianceManagementContext,
} from './allianceManagement'
import { allianceKind, isCurrentAlliance } from './allianceIdentity'
import { appendRealityEvent } from './events'
import { openRealityAllianceBreaches } from './relationshipFacts'
import { holdRealityAllianceStrategyMeeting } from './relationshipForms'
import type { RealityAlliance, RealityDomainState } from './types'

interface AllianceTargetRead {
  actorId: string
  score: number
  observedInfluence: number
  observedCompetitionThreat: number
}

interface AllianceTargetCandidate {
  actorId: string
  score: number
  observedInfluence: number
  observedCompetitionThreat: number
  isAtRisk: boolean
}

function clamp(value: number, min = 0, max = 1): number {
  return Math.max(min, Math.min(max, Number.isFinite(value) ? value : 0))
}

function planId(kind: 'target' | 'fallback', actorId: string): string {
  return `${kind}:${actorId}`
}

function aiMembers(alliance: RealityAlliance, context: AllianceManagementContext): string[] {
  return alliance.memberIds.filter(
    (id) => context.activeActorIds.includes(id) && !context.humanActorIds.includes(id)
  )
}

function targetReadsByActor(
  domain: RealityDomainState,
  alliance: RealityAlliance,
  context: AllianceManagementContext,
  candidateIds: readonly string[],
  threatSnapshot: ReturnType<typeof buildStrategicThreatSnapshot>
): Record<string, AllianceTargetRead> {
  const result: Record<string, AllianceTargetRead> = {}
  for (const candidateId of candidateIds) {
    const readers = alliance.memberIds
      .map((observerId) => ({
        observerId,
        read: threatSnapshot[observerId]?.[candidateId],
      }))
      .filter((entry) => entry.read !== undefined)
    const bestRead = readers
      .map((entry) => ({ actorId: entry.observerId, score: entry.read!.score }))
      .sort(
        (left, right) => right.score - left.score || left.actorId.localeCompare(right.actorId)
      )[0]
    const relationshipRisk = alliance.memberIds.reduce((sum, memberId) => {
      const edge = domain.relationships[memberId]?.[candidateId]
      if (!edge) return sum
      return (
        sum +
        edge.perceivedThreat * 0.035 +
        edge.suspicion * 0.025 +
        edge.resentment * 0.02 +
        edge.fear * 0.015 -
        Math.max(0, edge.warmth) * 0.012 -
        Math.max(0, edge.loyalty) * 0.01
      )
    }, 0)
    const averageRelationshipRisk = relationshipRisk / Math.max(1, alliance.memberIds.length)
    const best = bestRead ?? { actorId: alliance.memberIds[0] ?? '', score: 0 }
    const observedInfluence = clamp(best.score / 12)
    const observedCompetitionThreat = Math.max(
      0,
      context.competitionThreatByActorId?.[candidateId] ?? 0
    )
    result[candidateId] = {
      actorId: best.actorId,
      observedInfluence,
      observedCompetitionThreat,
      score: best.score * 0.42 + averageRelationshipRisk + observedCompetitionThreat,
    }
  }
  return result
}

function rankAllianceTargets(
  domain: RealityDomainState,
  alliance: RealityAlliance,
  context: AllianceManagementContext,
  threatSnapshot: ReturnType<typeof buildStrategicThreatSnapshot>
): AllianceTargetCandidate[] {
  const activeMemberIds = new Set(
    alliance.memberIds.filter((id) => context.activeActorIds.includes(id))
  )
  const outsiders = context.activeActorIds.filter((id) => !activeMemberIds.has(id))
  const outsiderIds = new Set(outsiders)
  const atRiskIds = [...new Set(context.atRiskActorIds ?? [])].filter((id) => outsiderIds.has(id))
  // During a live vote window, factions react to the block that is actually in front of them.
  // In other phases they can build a longer-term target list from witnessed influence.
  const currentBlock = Boolean(context.officialPlanUpdate) || context.at.phase === 'social_2'
  const candidateIds = currentBlock || atRiskIds.length > 0 ? atRiskIds : outsiders
  const reads = targetReadsByActor(domain, alliance, context, candidateIds, threatSnapshot)
  const sharedPreferences = aiMembers(alliance, context).flatMap((actorId) => {
    const plan = context.npcPlans?.[actorId]
    if (
      !plan ||
      (alliance.memberCommitment[actorId] ?? 0) < 0.3 ||
      alliance.infiltratorIds.includes(actorId) ||
      !plan.coreIds.some((id) => activeMemberIds.has(id))
    )
      return []
    const move = plan.moves.find(
      ({ decision }) => decision === (currentBlock ? 'eviction' : 'nominations')
    )
    return move && move.targetId !== plan.opportunityTargetId ? [move] : []
  })
  return candidateIds
    .map((actorId) => {
      const read = reads[actorId]
      const support = sharedPreferences.reduce(
        (sum, move) =>
          sum + (move.targetId === actorId ? 1 : move.fallbackId === actorId ? 0.35 : 0),
        0
      )
      return {
        actorId,
        score: read.score + (atRiskIds.includes(actorId) ? 2.2 : 0) + Math.min(2.4, support),
        observedInfluence: read.observedInfluence,
        observedCompetitionThreat: read.observedCompetitionThreat,
        isAtRisk: atRiskIds.includes(actorId),
      }
    })
    .sort((left, right) => right.score - left.score || left.actorId.localeCompare(right.actorId))
}

function selectAllianceTargets(
  alliance: RealityAlliance,
  ranked: AllianceTargetCandidate[],
  context: AllianceManagementContext
): AllianceTargetCandidate[] {
  if (ranked.length === 0) return []
  const priorTargetId = alliance.currentTargetIds.find((id) =>
    ranked.some((entry) => entry.actorId === id)
  )
  const priorTarget = ranked.find((entry) => entry.actorId === priorTargetId)
  const leading = ranked[0]
  // Keep an existing agenda unless a materially stronger rival or a changed block calls for a move.
  const chosen =
    priorTarget &&
    !leading.isAtRisk &&
    context.at.phase !== 'social_2' &&
    leading.score < priorTarget.score + 1.6
      ? priorTarget
      : leading
  const alternatives = ranked.filter((entry) => entry.actorId !== chosen.actorId)
  const priorFallbackId = alliance.fallbackTargetIds.find((id) =>
    alternatives.some((entry) => entry.actorId === id)
  )
  const priorFallback = alternatives.find((entry) => entry.actorId === priorFallbackId)
  const fallback =
    priorFallback && !chosen.isAtRisk && priorFallback.score >= alternatives[0]?.score - 1.2
      ? priorFallback
      : alternatives[0]
  return [chosen, ...(fallback ? [fallback] : [])]
}

function targetReason(read: AllianceTargetCandidate, context: AllianceManagementContext): string {
  const name = context.displayNames?.[read.actorId] ?? read.actorId
  if (read.isAtRisk && context.officialPlanUpdate === 'public_save')
    return `${name} remains on the block after the public save. The alliance can revisit that preference after Safety.`
  if (read.isAtRisk)
    return `${name} is on the current block, so the alliance can act on that vote now.`
  const evidence = [
    ...(read.observedInfluence >= 0.25
      ? [`has repeatedly shaped social decisions the alliance has witnessed`]
      : []),
    ...(read.observedCompetitionThreat >= 1 ? [`has looked strong in recent competitions`] : []),
  ]
  if (evidence.length > 0) return `${name} ${evidence.join(' and ')}.`
  return `${name} appears strategically dangerous from the members’ relationships and recent events.`
}

function planBeliefs(
  domain: RealityDomainState,
  alliance: RealityAlliance,
  selected: AllianceTargetCandidate[]
): Record<string, string[]> {
  const primary = selected[0]
  const fallback = selected[1]
  const beliefs: Record<string, string[]> = {}
  for (const memberId of alliance.memberIds) {
    if (!primary) {
      beliefs[memberId] = []
      continue
    }
    const edge = domain.relationships[memberId]?.[primary.actorId]
    const personallyProtective = Boolean(
      edge &&
      (edge.warmth >= 58 || edge.loyalty >= 42 || edge.attraction >= 42 || edge.intimacy >= 35)
    )
    beliefs[memberId] = personallyProtective
      ? fallback
        ? [`dissent:${primary.actorId}`, planId('fallback', fallback.actorId)]
        : [`dissent:${primary.actorId}`]
      : [
          planId('target', primary.actorId),
          ...(fallback ? [planId('fallback', fallback.actorId)] : []),
        ]
  }
  return beliefs
}

function strategySummary(
  selected: AllianceTargetCandidate[],
  context: AllianceManagementContext
): string {
  if (selected.length === 0) return 'The members could not agree on a useful target this round.'
  const targetName = context.displayNames?.[selected[0].actorId] ?? selected[0].actorId
  const alternate = selected[1]
    ? ` They kept ${context.displayNames?.[selected[1].actorId] ?? selected[1].actorId} as an alternative.`
    : ''
  return `The members compared the current risks, social influence they have seen, and their personal ties. Their first choice is ${targetName}. ${targetReason(selected[0], context)}${alternate} Individual members may still protect someone they care about.`
}

/** Nonbinding discussion plans never create promises, ballots or protection. */
function discussSupportAgenda(
  domain: RealityDomainState,
  alliance: RealityAlliance,
  context: AllianceManagementContext,
  threatSnapshot: ReturnType<typeof buildStrategicThreatSnapshot>
): boolean {
  const rules = context.strategicMode
  if (!rules || !['classic', 'vox'].includes(rules.format)) return false
  const atRisk = alliance.memberIds.filter((id) => context.atRiskActorIds?.includes(id))
  const needsRepair = alliance.cohesion < 0.42 || alliance.fractureRisk > 0.55
  if (rules.format !== 'vox' && !needsRepair && atRisk.length === 0) return false
  const agenda = needsRepair
    ? 'ALLIANCE_MAINTENANCE'
    : atRisk.length && context.at.phase === 'social_1' && rules.capabilities.safetyRequests
      ? 'SAFETY_SUPPORT'
      : rules.format === 'vox' && context.at.phase === 'social_1'
        ? 'NOMINATION_COVER'
        : 'INFORMATION_SHARING'
  const summaries: Record<string, string> = {
    ALLIANCE_MAINTENANCE:
      'The members discussed strained trust and clearer limits. Membership does not require agreement with every plan.',
    SAFETY_SUPPORT:
      'The members discussed asking the current Safety holder for support. The holder keeps their own decision; no protection was promised.',
    NOMINATION_COVER:
      'The members discussed mutual nomination cover. Each member keeps their secret ballot; the audience still decides eviction.',
    INFORMATION_SHARING:
      rules.format === 'vox'
        ? 'The members reviewed known nomination risk and mutual support. They cannot coordinate or guarantee the audience vote.'
        : 'The members reviewed their nomination risk and possible support, while keeping individual voting decisions.',
  }
  const selected =
    rules.format === 'classic' && atRisk.length > 0
      ? selectAllianceTargets(
          alliance,
          rankAllianceTargets(domain, alliance, context, threatSnapshot),
          context
        )
      : []
  const attendees = aiMembers(alliance, context)
  holdRealityAllianceStrategyMeeting(domain, {
    allianceId: alliance.id,
    callerId: attendees.includes(alliance.leaderId ?? '') ? alliance.leaderId! : attendees[0],
    attendeeIds: attendees,
    targetIds: selected.slice(0, 1).map((entry) => entry.actorId),
    fallbackTargetIds: selected.slice(1, 2).map((entry) => entry.actorId),
    planIds: [`discuss:${agenda}`, ...selected.map((entry) => planId('target', entry.actorId))],
    memberPlanBeliefs: selected.length
      ? planBeliefs(domain, alliance, selected)
      : Object.fromEntries(attendees.map((id) => [id, [`aware:${agenda}`]])),
    agenda,
    consultationSummary:
      summaries[agenda] + (selected.length ? ` ${strategySummary(selected, context)}` : ''),
    at: context.at,
    sourceEventId: `autonomous-support:${alliance.id}:${context.at.day}:${context.at.phase}`,
    excusedAbsentIds: alliance.memberIds.filter((id) => context.humanActorIds.includes(id)),
  })
  return true
}

/** Review the underlying breach before any reciprocal move against its author. */
function reviewAllianceBreach(
  domain: RealityDomainState,
  alliance: RealityAlliance,
  context: AllianceManagementContext
): boolean {
  if (
    allianceKind(alliance) !== 'GROUP' ||
    Object.values(domain.allianceManagement.requests).some(
      (request) =>
        request.allianceId === alliance.id &&
        request.kind === 'REMOVE_SUGGESTION' &&
        isPendingAllianceRequest(request)
    )
  )
    return false

  const history = alliance.history ?? []
  const breach = openRealityAllianceBreaches(domain, alliance.id)
    .reverse()
    .find(
      (entry) =>
        entry.actorId &&
        alliance.memberIds.includes(entry.actorId) &&
        entry.targetIds.some((id) => alliance.memberIds.includes(id)) &&
        (entry.day !== context.at.day || entry.phase !== context.at.phase) &&
        !entry.allianceBetrayal?.priorBreachEventId &&
        history.some(
          (event) =>
            event.type === 'ALLIANCE_BREACH_CONFRONTATION' &&
            event.allianceBreachEventId === entry.id
        ) &&
        !history.some(
          (event) =>
            event.type === 'ALLIANCE_BREACH_REVIEW' && event.allianceBreachEventId === entry.id
        )
    )
  if (!breach?.actorId) return false
  const accused = breach.actorId
  const harmed = breach.targetIds[0]
  const reactions = history.filter(
    (event) =>
      event.type === 'ALLIANCE_BETRAYAL_REACTION' &&
      event.allianceBreachEventId === breach.id &&
      event.actorId &&
      alliance.memberIds.includes(event.actorId)
  )
  const objectors = reactions.filter((event) => event.tags.includes('SUPPORTS_TARGET'))
  const defenders = reactions.filter((event) => event.tags.includes('BACKS_ACTOR'))
  const ai = aiMembers(alliance, context)
  const sponsor =
    objectors.find((event) => ai.includes(event.actorId!))?.actorId ??
    (ai.includes(harmed) ? harmed : undefined)
  const officers = alliance.leaderIds.filter(
    (id) => id !== accused && (accused !== alliance.coLeaderId || id === alliance.leaderId)
  )
  const suggestRemoval =
    sponsor !== undefined &&
    officers.length > 0 &&
    accused !== alliance.leaderId &&
    breach.allianceBetrayal?.kind !== 'SAFETY_ABANDON' &&
    (objectors.length > defenders.length ||
      (defenders.length === 0 && (alliance.memberCommitment[accused] ?? 0.5) <= 0.12))

  appendRealityEvent(domain, {
    ...context.at,
    type: 'ALLIANCE_BREACH_REVIEW',
    allianceId: alliance.id,
    allianceBreachEventId: breach.id,
    actorId: suggestRemoval ? sponsor : undefined,
    targetIds: [accused, harmed],
    participantIds: [...alliance.memberIds],
    witnessIds: [],
    visibility: 'GROUP_VISIBLE',
    outcome: 'SYSTEM',
    reason: breach.id,
    tags: ['ALLIANCE', suggestRemoval ? 'REMOVAL_SUGGESTED' : 'KEPT_ROSTER'],
    relatedFactIds: [],
    relatedPromiseIds: [],
    relatedThreadIds: [],
    publicEligible: false,
    juryEligible: true,
  })
  if (suggestRemoval) {
    manageAlliance(
      domain,
      {
        type: 'PROPOSE',
        kind: 'REMOVE_SUGGESTION',
        actorId: sponsor,
        candidateId: accused,
        allianceId: alliance.id,
        allianceBreachEventId: breach.id,
        commandId: `breach-review:${breach.id}`,
      },
      context
    )
  }
  return true
}

/**
 * Let each AI-led faction review a durable agenda once per social window.
 * Targets come from the members’ observer-specific evidence, while meetings and
 * admission requests continue to use Reality’s existing alliance systems.
 */
export function evaluateAllianceAutonomy(
  domain: RealityDomainState,
  context: AllianceManagementContext
): boolean {
  const stage = context.officialPlanUpdate ?? context.at.phase
  const phaseReceipt = `ai-alliance:${context.at.day}:${stage}`
  if (
    context.disabled ||
    context.terminal ||
    (!context.officialPlanUpdate && !['social_1', 'social_2'].includes(context.at.phase)) ||
    domain.allianceManagement.processedCommands[phaseReceipt]
  )
    return false

  domain.allianceManagement.processedCommands[phaseReceipt] = {
    status: 'APPLIED',
    reason: 'AI factions reviewed threats, vote plans, and recruitment opportunities.',
  }
  const players = [
    ...context.activeActorIds.map((id) => ({ id, status: 'active' })),
    ...(context.juryActorIds ?? []).map((id) => ({ id, status: 'jury' })),
  ]
  const threatSnapshot = buildStrategicThreatSnapshot({ reality: domain, players })
  const reviewedAlliances = new Set(
    Object.values(domain.alliances)
      .filter(
        (entry) =>
          !context.officialPlanUpdate &&
          isCurrentAlliance(entry) &&
          reviewAllianceBreach(domain, entry, context)
      )
      .map((entry) => entry.id)
  )
  const alliances = Object.values(domain.alliances)
    .filter(
      (entry) =>
        isCurrentAlliance(entry) &&
        !reviewedAlliances.has(entry.id) &&
        (entry.status === 'ACTIVE' || entry.status === 'PROBATIONARY') &&
        aiMembers(entry, context).length >= 2
    )
    .sort((left, right) => left.id.localeCompare(right.id))

  for (const alliance of alliances) {
    if (
      !context.officialPlanUpdate &&
      discussSupportAgenda(domain, alliance, context, threatSnapshot)
    )
      continue
    const ranked = rankAllianceTargets(domain, alliance, context, threatSnapshot)
    const selected = selectAllianceTargets(alliance, ranked, context)
    if (
      selected.length > 0 ||
      (context.officialPlanUpdate && alliance.currentTargetIds.length > 0)
    ) {
      const targetIds = selected.slice(0, 1).map((entry) => entry.actorId)
      const fallbackTargetIds = selected.slice(1, 2).map((entry) => entry.actorId)
      const targetChanged =
        targetIds[0] !== alliance.currentTargetIds[0] ||
        fallbackTargetIds[0] !== alliance.fallbackTargetIds[0]
      if (targetChanged || !alliance.lastMeeting) {
        const aiAttendees = aiMembers(alliance, context)
        // Human members retain their vote and aren't penalized as absentees.
        const excusedAbsentIds = alliance.memberIds.filter((id) =>
          context.humanActorIds.includes(id)
        )
        const callerId = aiAttendees.includes(alliance.leaderId ?? '')
          ? alliance.leaderId!
          : [...aiAttendees].sort(
              (left, right) =>
                (alliance.memberCommitment[right] ?? 0) - (alliance.memberCommitment[left] ?? 0) ||
                left.localeCompare(right)
            )[0]
        holdRealityAllianceStrategyMeeting(domain, {
          allianceId: alliance.id,
          callerId,
          attendeeIds: aiAttendees,
          targetIds,
          fallbackTargetIds,
          planIds: [
            ...targetIds.map((id) => planId('target', id)),
            ...fallbackTargetIds.map((id) => planId('fallback', id)),
          ],
          memberPlanBeliefs: planBeliefs(domain, alliance, selected),
          agenda:
            context.officialPlanUpdate === 'public_save'
              ? 'PUBLIC_SAVE_REALIGNMENT'
              : context.officialPlanUpdate === 'safety_result'
                ? 'SAFETY_REALIGNMENT'
                : context.at.phase === 'social_2'
                  ? 'VOTE_REALIGNMENT'
                  : 'THREAT_REVIEW',
          consultationSummary: strategySummary(selected, context),
          at: context.at,
          sourceEventId: `autonomous-agenda:${alliance.id}:${context.at.day}:${stage}`,
          excusedAbsentIds,
        })
      }
    }
  }

  if (context.officialPlanUpdate) return true

  // Keep the prior low-commitment exit behavior, while allowing every faction
  // to make its own choice instead of limiting the whole house to one request.
  for (const actorId of context.activeActorIds
    .filter((id) => !context.humanActorIds.includes(id))
    .sort()) {
    const exhausted = Object.values(domain.alliances).find(
      (entry) =>
        isCurrentAlliance(entry) &&
        !reviewedAlliances.has(entry.id) &&
        entry.memberIds.includes(actorId) &&
        (entry.memberCommitment[actorId] ?? 0.5) <= 0.08
    )
    if (exhausted)
      manageAlliance(domain, { type: 'LEAVE', actorId, allianceId: exhausted.id }, context)
  }
  return true
}

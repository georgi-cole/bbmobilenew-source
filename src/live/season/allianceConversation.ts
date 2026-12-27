import type { RootState } from '../../store/store'
import { allianceProposalPrice } from '../../social/allianceManagementActions'
import { getEffectiveSocialMode } from '../../social/socialMode'
import {
  allianceRequestDecisionActors,
  isPendingAllianceRequest,
  type AllianceManagementCommand,
} from '../../social/reality/allianceManagement'
import {
  ALLIANCE_LIMITS,
  allianceKind,
  currentAllianceCounts,
  isCurrentAlliance,
} from '../../social/reality/allianceIdentity'
import type { RealityAllianceRequest } from '../../social/reality/types'
import { LIVE_CONVERSATION_ALLIANCE_ACTIONS } from './allianceActions'
import type {
  LiveConversationChoice,
  LiveConversationCommand,
  LiveConversationIntent,
} from './conversationTypes'

const allowed = new Set<string>(LIVE_CONVERSATION_ALLIANCE_ACTIONS)
const free = { energy: 0, influence: 0, info: 0 }
const active = (status: string) => !['evicted', 'jury'].includes(status)

export function canManageAllianceInLiveChat(state: Parameters<typeof getEffectiveSocialMode>[0]) {
  return !state.game?.liveSeason?.classicHybrid || getEffectiveSocialMode(state) === 'drama'
}

function isAllianceResponse(actionId: string | undefined) {
  // Pending decisions remain answerable in the native Incoming inbox even after a mode change.
  return actionId === 'accept' || actionId === 'decline'
}

/** A group decision can be discussed with its members; a private offer cannot jump threads. */
export function isLiveAllianceRequestInThread(request: RealityAllianceRequest, targetId: string) {
  return (
    request.proposerId === targetId ||
    request.memberIds.includes(targetId) ||
    request.candidateId === targetId ||
    request.officerIds.includes(targetId)
  )
}

function normalizedName(name: string | undefined) {
  const value = name?.trim().replace(/\s+/g, ' ')
  return value && value.length >= 2 && value.length <= 28 ? value : null
}

/** Translate a bounded user intent, never synthesize an acceptance or change an officer directly. */
export function toLiveAllianceManagementCommand(
  state: RootState,
  command: LiveConversationCommand
): AllianceManagementCommand | string {
  const { intent } = command
  const human = state.game.players.find((player) => player.isUser)
  if (!human || !allowed.has(intent.actionId ?? ''))
    return 'Choose a supported alliance proposal or decision.'
  if (!isAllianceResponse(intent.actionId) && !canManageAllianceInLiveChat(state))
    return 'Reality Mode required'
  const shared = { actorId: human.id, commandId: `live:${command.seasonId}:${command.requestId}` }
  if (intent.untilDay !== undefined)
    return 'Formal alliances last until ended; a timed alliance is not supported.'
  if (intent.leaveAllianceId && intent.actionId !== 'accept')
    return 'Choose an alliance departure only when accepting an invitation that needs a free slot.'
  if (intent.actionId === 'sponsor_group') {
    const sponsor = state.game.players.find((player) => player.id === command.targetId)
    const third = state.game.players.find((player) => player.id === intent.subjectId)
    if (
      command.allianceId ||
      intent.allianceId ||
      intent.interactionId ||
      intent.choiceId ||
      intent.participantIds?.length ||
      intent.name ||
      !sponsor ||
      !third ||
      sponsor.isUser ||
      third.isUser ||
      third.id === sponsor.id ||
      !active(sponsor.status) ||
      !active(third.status)
    )
      return 'Choose a different active Hubmate for a private three-person proposal.'
    return {
      ...shared,
      actorId: sponsor.id,
      type: 'PROPOSE',
      kind: 'FOUND',
      memberIds: [sponsor.id, human.id, third.id],
      sponsoredForId: human.id,
    }
  }
  if (intent.actionId === 'pact') {
    if (
      command.allianceId ||
      intent.allianceId ||
      intent.subjectId ||
      intent.participantIds?.length ||
      intent.interactionId ||
      intent.choiceId
    )
      return 'A personal pact is between the two people in this private conversation.'
    return { ...shared, type: 'PROPOSE', kind: 'PACT', candidateId: command.targetId }
  }
  if (intent.participantIds?.length && intent.actionId !== 'found')
    return 'Use a founding proposal to choose a new group roster.'
  if (intent.actionId === 'found') {
    const members = [...new Set([human.id, command.targetId, ...(intent.participantIds ?? [])])]
    if (members.length < 3)
      return 'Choose at least three members including yourself, or propose a personal pact.'
    if (members.some((id) => !state.game.players.some((p) => p.id === id && active(p.status))))
      return 'Every proposed member must still be in the house.'
    const name = normalizedName(intent.name)
    if (!name) return 'Give the group a name of 2–28 characters.'
    return { ...shared, type: 'PROPOSE', kind: 'FOUND', memberIds: members, name }
  }
  if (['accept', 'decline', 'withdraw'].includes(intent.actionId ?? '')) {
    const request =
      intent.interactionId && state.social.reality.allianceManagement.requests[intent.interactionId]
    if (
      !request ||
      !isPendingAllianceRequest(request) ||
      !isLiveAllianceRequestInThread(request, command.targetId) ||
      (intent.allianceId && intent.allianceId !== request.allianceId)
    )
      return 'Choose the exact current alliance request involving this housemate.'
    if (intent.actionId === 'withdraw')
      return request.proposerId === human.id
        ? { ...shared, type: 'WITHDRAW', requestId: request.id }
        : 'Only the proposer can withdraw an alliance request.'
    if (!allianceRequestDecisionActors(request).includes(human.id))
      return 'You have already answered or are not a decision maker for this request.'
    if (
      intent.leaveAllianceId &&
      !(
        request.kind === 'ADMIT' &&
        request.status === 'CONSENT' &&
        request.candidateId === human.id
      )
    )
      return 'This request is not an invitation that lets you switch group alliances.'
    return {
      ...shared,
      type: 'RESPOND',
      requestId: request.id,
      accept: intent.actionId === 'accept',
      ...(intent.leaveAllianceId ? { leaveAllianceId: intent.leaveAllianceId } : {}),
    }
  }
  const alliance = intent.allianceId && state.social.reality.alliances[intent.allianceId]
  // The candidate can receive an invitation in their own private thread before
  // joining. All other management still requires a shared current alliance.
  const invitingPrivateCandidate =
    !command.allianceId && intent.actionId === 'admit' && intent.subjectId === command.targetId
  if (
    !alliance ||
    !isCurrentAlliance(alliance) ||
    !alliance.memberIds.includes(human.id) ||
    (!alliance.memberIds.includes(command.targetId) && !invitingPrivateCandidate)
  )
    return 'Choose a current alliance that you and this housemate share.'
  if (intent.actionId === 'renew') {
    if (allianceKind(alliance) !== 'PACT' || alliance.provenance !== 'UNRESOLVED')
      return 'Only an unresolved older personal pact needs a renewal proposal.'
    return {
      ...shared,
      type: 'PROPOSE',
      kind: 'PACT',
      candidateId: command.targetId,
      basePactId: alliance.id,
    }
  }
  if (intent.actionId === 'leave') return { ...shared, type: 'LEAVE', allianceId: alliance.id }
  if (allianceKind(alliance) !== 'GROUP') return 'This action requires a group alliance.'
  if (['admit', 'appoint', 'transfer', 'suggest_remove'].includes(intent.actionId ?? '')) {
    if (
      !intent.subjectId ||
      !state.game.players.some((p) => p.id === intent.subjectId && active(p.status))
    )
      return 'Choose the active housemate this proposal concerns.'
    const kinds = {
      admit: 'ADMIT',
      appoint: 'APPOINT',
      transfer: 'TRANSFER',
      suggest_remove: 'REMOVE_SUGGESTION',
    } as const
    return {
      ...shared,
      type: 'PROPOSE',
      kind: kinds[intent.actionId as keyof typeof kinds],
      allianceId: alliance.id,
      candidateId: intent.subjectId,
    }
  }
  if (intent.actionId === 'remove') {
    if (!intent.subjectId) return 'Choose the member you want to remove.'
    return { ...shared, type: 'REMOVE', allianceId: alliance.id, targetId: intent.subjectId }
  }
  if (intent.actionId === 'rename' || intent.actionId === 'suggest_rename') {
    const name = normalizedName(intent.name)
    if (!name) return 'Alliance names must be 2–28 characters.'
    return {
      ...shared,
      type: intent.actionId === 'rename' ? 'RENAME' : 'SUGGEST_RENAME',
      allianceId: alliance.id,
      name,
    }
  }
  if (intent.actionId === 'keep_name')
    return { ...shared, type: 'KEEP_INITIAL_NAME', allianceId: alliance.id }
  if (intent.actionId === 'clear_coleader')
    return { ...shared, type: 'CLEAR_COLEADER', allianceId: alliance.id }
  if (intent.actionId === 'dissolve')
    return { ...shared, type: 'DISSOLVE', allianceId: alliance.id }
  return 'Choose a supported alliance proposal or decision.'
}

/** Complete native management controls, scoped to agreements visible in this conversation. */
export function getLiveAllianceManagementChoices(state: RootState, targetId: string) {
  const human = state.game.players.find((player) => player.isUser)
  if (!human) return []
  const domain = state.social.reality
  const name = (id: string | undefined) =>
    state.game.players.find((p) => p.id === id)?.name ?? 'the member'
  const groupName = (id: string | undefined) => (id && domain.alliances[id]?.name) || 'the group'
  const choices: LiveConversationChoice[] = []
  const canManage = canManageAllianceInLiveChat(state)
  const closed = /final3|finale|season_end|complete|winner/.test(state.game.phase)
  const balances = state.game.weekendInterlude?.active
    ? state.game.weekendInterlude.wallet
    : {
        energy: state.social.energyBank[human.id] ?? 0,
        influence: state.social.influenceBank[human.id] ?? 0,
        info: state.social.infoBank[human.id] ?? 0,
      }
  const add = (
    id: string,
    label: string,
    intent: LiveConversationIntent,
    costs = free,
    reason?: string | null
  ) => {
    if (!canManage && !isAllianceResponse(intent.actionId)) return
    const resourceShortfall =
      !closed &&
      !reason &&
      (balances.energy < costs.energy ||
        balances.influence < costs.influence ||
        balances.info < costs.info)
    const disabledReason = closed
      ? 'Alliance decisions are closed in this phase.'
      : (reason ??
        (resourceShortfall ? 'Not enough social resources for this proposal.' : undefined))
    choices.push({
      id,
      label,
      intent,
      costs,
      disabled: Boolean(disabledReason),
      resourceShortfall,
      ...(disabledReason ? { reason: disabledReason } : {}),
    })
  }
  const humanGroups = Object.values(domain.alliances).filter(
    (alliance) =>
      isCurrentAlliance(alliance) &&
      allianceKind(alliance) === 'GROUP' &&
      alliance.memberIds.includes(human.id)
  )
  add(
    'alliance:found',
    'Propose a named group alliance',
    { kind: 'alliance', actionId: 'found' },
    allianceProposalPrice({ type: 'PROPOSE', kind: 'FOUND', actorId: human.id }) ?? free,
    humanGroups.length >= ALLIANCE_LIMITS.groupsPerMember
      ? 'Leave a current group before founding another.'
      : undefined
  )
  for (const request of Object.values(domain.allianceManagement.requests)) {
    if (!isPendingAllianceRequest(request) || !isLiveAllianceRequestInThread(request, targetId))
      continue
    const allianceId = request.allianceId
    const title = request.name ?? groupName(allianceId)
    const descriptions = {
      PACT: `personal pact with ${name(targetId)}`,
      FOUND: `found ${title}`,
      ADMIT: `invite ${name(request.candidateId)} to ${title}`,
      APPOINT: `co-leader role in ${title}`,
      TRANSFER: `leadership of ${title}`,
      REMOVE_SUGGESTION: `remove ${name(request.candidateId)} from ${title}`,
      RENAME_SUGGESTION: `rename ${title} to ${request.proposedName ?? 'the suggested name'}`,
    }
    const scope = {
      kind: 'alliance' as const,
      interactionId: request.id,
      ...(allianceId ? { allianceId } : {}),
    }
    if (allianceRequestDecisionActors(request).includes(human.id)) {
      const needsDeparture =
        request.kind === 'ADMIT' &&
        request.status === 'CONSENT' &&
        request.candidateId === human.id &&
        currentAllianceCounts(domain, human.id).groups >= ALLIANCE_LIMITS.groupsPerMember
      if (needsDeparture && humanGroups.length === ALLIANCE_LIMITS.groupsPerMember) {
        for (const departure of humanGroups.filter((group) => group.id !== allianceId))
          add(
            `alliance:${request.id}:accept:${departure.id}`,
            `Join ${title} and leave ${departure.name ?? 'your current group'}`,
            { ...scope, actionId: 'accept', leaveAllianceId: departure.id }
          )
      } else
        add(
          `alliance:${request.id}:accept`,
          `${request.status === 'VOTING' ? 'Approve' : 'Accept'}: ${descriptions[request.kind]}`,
          { ...scope, actionId: 'accept' },
          free,
          needsDeparture
            ? 'Reduce your current groups before accepting this invitation.'
            : undefined
        )
      add(
        `alliance:${request.id}:decline`,
        `${request.status === 'VOTING' ? 'Vote no' : 'Decline'}: ${descriptions[request.kind]}`,
        { ...scope, actionId: 'decline' }
      )
    }
    if (request.proposerId === human.id)
      add(`alliance:${request.id}:withdraw`, `Withdraw: ${descriptions[request.kind]}`, {
        ...scope,
        actionId: 'withdraw',
      })
  }
  for (const alliance of Object.values(domain.alliances)) {
    if (
      !isCurrentAlliance(alliance) ||
      !alliance.memberIds.includes(human.id) ||
      !alliance.memberIds.includes(targetId)
    )
      continue
    const title = alliance.name ?? 'your shared group'
    const scope = { kind: 'alliance' as const, allianceId: alliance.id }
    const isGroup = allianceKind(alliance) === 'GROUP'
    add(
      `alliance:${alliance.id}:leave`,
      isGroup ? `Leave ${title}` : `End personal pact with ${name(targetId)}`,
      { ...scope, actionId: 'leave' }
    )
    if (!isGroup) {
      if (alliance.provenance === 'UNRESOLVED')
        add(
          `alliance:${alliance.id}:renew`,
          `Renew personal pact with ${name(targetId)}`,
          { ...scope, actionId: 'renew' },
          allianceProposalPrice({
            type: 'PROPOSE',
            kind: 'PACT',
            actorId: human.id,
            candidateId: targetId,
            basePactId: alliance.id,
          }) ?? free
        )
      continue
    }
    const leader = alliance.leaderId === human.id
    const officer = alliance.leaderIds.includes(human.id)
    add(
      `alliance:${alliance.id}:name`,
      leader ? `Rename ${title}` : `Suggest a new name for ${title}`,
      { ...scope, actionId: leader ? 'rename' : 'suggest_rename' }
    )
    if (leader && alliance.initialNamePending)
      add(`alliance:${alliance.id}:keep_name`, `Keep the name ${title}`, {
        ...scope,
        actionId: 'keep_name',
      })
    if (leader && alliance.coLeaderId)
      add(
        `alliance:${alliance.id}:clear_coleader`,
        `Clear ${name(alliance.coLeaderId)}'s co-leader role in ${title}`,
        { ...scope, actionId: 'clear_coleader' }
      )
    if (leader)
      add(`alliance:${alliance.id}:dissolve`, `Dissolve ${title} for all members`, {
        ...scope,
        actionId: 'dissolve',
      })
    const officerPending = Object.values(domain.allianceManagement.requests).some(
      (request) =>
        request.allianceId === alliance.id &&
        isPendingAllianceRequest(request) &&
        ['APPOINT', 'TRANSFER'].includes(request.kind)
    )
    for (const memberId of alliance.memberIds.filter(
      (id) => id !== human.id && state.game.players.some((p) => p.id === id && active(p.status))
    )) {
      if (leader) {
        if (alliance.coLeaderId !== memberId)
          add(
            `alliance:${alliance.id}:appoint:${memberId}`,
            `Offer ${name(memberId)} co-leader in ${title}`,
            { ...scope, actionId: 'appoint', subjectId: memberId },
            free,
            officerPending ? 'An officer offer is awaiting a response.' : undefined
          )
        add(
          `alliance:${alliance.id}:transfer:${memberId}`,
          `Offer ${name(memberId)} leadership of ${title}`,
          { ...scope, actionId: 'transfer', subjectId: memberId },
          free,
          officerPending ? 'An officer offer is awaiting a response.' : undefined
        )
      }
      if (memberId !== alliance.leaderId) {
        if (officer && (memberId !== alliance.coLeaderId || leader))
          add(
            `alliance:${alliance.id}:remove:${memberId}`,
            `Remove ${name(memberId)} from ${title}`,
            { ...scope, actionId: 'remove', subjectId: memberId }
          )
        else if (!officer)
          add(
            `alliance:${alliance.id}:suggest_remove:${memberId}`,
            `Ask ${title}'s officers to remove ${name(memberId)}`,
            { ...scope, actionId: 'suggest_remove', subjectId: memberId }
          )
      }
    }
    const admissionPending = Object.values(domain.allianceManagement.requests).some(
      (request) =>
        request.allianceId === alliance.id &&
        request.kind === 'ADMIT' &&
        isPendingAllianceRequest(request)
    )
    const reason =
      alliance.memberIds.length >= ALLIANCE_LIMITS.groupMembers
        ? 'This group has reached its member limit.'
        : admissionPending
          ? 'This group already has an admission decision pending.'
          : undefined
    for (const candidate of state.game.players.filter(
      (member) => active(member.status) && !alliance.memberIds.includes(member.id)
    ))
      add(
        `alliance:${alliance.id}:admit:${candidate.id}`,
        `Invite ${candidate.name} to ${title}`,
        { ...scope, actionId: 'admit', subjectId: candidate.id },
        allianceProposalPrice({
          type: 'PROPOSE',
          kind: 'ADMIT',
          actorId: human.id,
          allianceId: alliance.id,
          candidateId: candidate.id,
        }) ?? free,
        reason
      )
  }
  return choices
}

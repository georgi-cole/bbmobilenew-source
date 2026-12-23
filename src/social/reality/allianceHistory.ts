import type { RealityAlliance, RealityDomainState, RealitySocialEvent } from './types'
import { REPEATED_NOMINATION_BETRAYAL } from './relationshipForms'

const LEGACY_ALLIANCE_REASON_PREFIXES = [
  'management',
  'renamed',
  'voluntary',
  'expelled',
  'defection',
  'evicted',
  'strategy_meeting',
  'vote_defiance',
  'nomination',
  'vote',
  'replacement',
  'secondary_to_stronger_pact',
] as const

export type AllianceHistoryEvent = RealitySocialEvent & {
  /** Older source IDs represented by this collapsed commitment row. */
  mergedEventIds?: string[]
}

export function canReadAllianceEvent(event: RealitySocialEvent, actorId: string): boolean {
  return (
    event.participantIds.includes(actorId) ||
    event.witnessIds.includes(actorId) ||
    event.visibility === 'HOUSE_PUBLIC' ||
    event.visibility === 'CEREMONY_PUBLIC'
  )
}

/** Older saves encoded IDs in reasons. Match whole IDs, including IDs containing colons. */
export function allianceForEvent(
  state: RealityDomainState,
  event: RealitySocialEvent
): string | undefined {
  const explicit = event.allianceId ?? event.allianceSnapshot?.id
  if (explicit) return explicit
  const request = event.allianceRequestId
    ? state.allianceManagement.requests[event.allianceRequestId]
    : undefined
  if (request) return request.allianceId ?? request.resultAllianceId
  const mayBeLegacyAllianceEvent =
    event.type === 'ALLIANCE_FORMED' ||
    LEGACY_ALLIANCE_REASON_PREFIXES.some((prefix) => event.reason.startsWith(`${prefix}:`))
  if (!mayBeLegacyAllianceEvent) return undefined

  let match: RealityAlliance | undefined
  for (const alliance of Object.values(state.alliances)) {
    if (
      !LEGACY_ALLIANCE_REASON_PREFIXES.some(
        (prefix) =>
          event.reason === `${prefix}:${alliance.id}` ||
          event.reason.startsWith(`${prefix}:${alliance.id}:`)
      )
    )
      continue
    if (match) return undefined
    match = alliance
  }
  if (match) return match.id
  if (event.type === 'ALLIANCE_FORMED') {
    const formed = Object.values(state.alliances).filter(
      (alliance) =>
        alliance.founderIds.length === event.participantIds.length &&
        alliance.founderIds.every((id) => event.participantIds.includes(id)) &&
        (alliance.createdAt?.day ?? alliance.lastMeeting?.day) === event.day &&
        (alliance.createdAt?.phase ?? alliance.lastMeeting?.phase) === event.phase
    )
    if (formed.length === 1) return formed[0].id
  }
  return undefined
}

export function allianceHistory(
  state: RealityDomainState,
  allianceId: string,
  actorId: string
): AllianceHistoryEvent[] {
  const records = [
    ...state.events,
    ...(state.alliances[allianceId]?.history ?? []),
    ...Object.values(state.allianceManagement.requests)
      .filter(
        (request) => request.allianceId === allianceId || request.resultAllianceId === allianceId
      )
      .flatMap((request) => request.history ?? []),
  ]
  const visible = [
    ...new Map(
      records
        .filter(
          (event) =>
            allianceForEvent(state, event) === allianceId && canReadAllianceEvent(event, actorId)
        )
        .map((event) => [event.id, event])
    ).values(),
  ].sort((left, right) => right.sequence - left.sequence)
  const commitments = new Map<string, number>()
  const result: AllianceHistoryEvent[] = []
  for (const event of visible) {
    if (event.type !== 'ALLIANCE_COMMITMENT_CHANGED') {
      result.push(event)
      continue
    }
    const key = [
      event.day,
      event.phase,
      event.actorId ?? '',
      event.allianceCommitmentSnapshot?.kind ?? '',
      event.allianceCommitmentSnapshot?.status ?? '',
      [...event.targetIds].sort().join(','),
    ].join(':')
    const priorIndex = commitments.get(key)
    if (priorIndex === undefined) {
      commitments.set(key, result.length)
      result.push(event)
      continue
    }
    const combined: AllianceHistoryEvent = {
      ...result[priorIndex],
      mergedEventIds: [...(result[priorIndex].mergedEventIds ?? []), event.id],
      relatedPromiseIds: [
        ...new Set([...result[priorIndex].relatedPromiseIds, ...event.relatedPromiseIds]),
      ],
    }
    result[priorIndex] = combined
  }
  return result.sort((left, right) => right.sequence - left.sequence)
}

export function isFormerAllianceMember(alliance: RealityAlliance, actorId: string): boolean {
  return (
    alliance.memberIds.includes(actorId) ||
    alliance.founderIds.includes(actorId) ||
    Boolean(alliance.rosterKnowledgeByActor?.[actorId]?.memberIds.includes(actorId)) ||
    Boolean(alliance.history?.some((event) => event.allianceSnapshot?.memberIds.includes(actorId)))
  )
}

function names(ids: string[], name: (id: string) => string): string {
  const values = ids.map(name)
  if (values.length < 2) return values[0] ?? 'the group'
  return `${values.slice(0, -1).join(', ')} and ${values.at(-1)}`
}

/** One sentence used by both Today and the permanent alliance read. Names are event snapshots. */
export function allianceEventText(
  state: RealityDomainState,
  event: RealitySocialEvent,
  humanId: string,
  playerName: (id: string) => string
): string {
  const id = allianceForEvent(state, event)
  const group = id ? state.alliances[id] : undefined
  const name =
    event.allianceSnapshot?.name ??
    group?.name ??
    (event.allianceRequestId
      ? state.allianceManagement.requests[event.allianceRequestId]?.name
      : undefined) ??
    'the alliance'
  const person = (actorId: string) => (actorId === humanId ? 'You' : playerName(actorId))
  const listedPerson = (actorId: string) => (actorId === humanId ? 'you' : playerName(actorId))
  const actor = event.actorId ? person(event.actorId) : 'The group'
  const target = event.targetIds[0] ? person(event.targetIds[0]) : 'A member'
  const request = event.allianceRequestSnapshot
  const candidate = request?.candidateId ? person(request.candidateId) : target
  const kind = event.allianceSnapshot?.kind ?? group?.kind
  switch (event.type) {
    case 'ALLIANCE_COMMITMENT_CHANGED': {
      const promises = event.relatedPromiseIds
        .map((promiseId) => state.promises[promiseId])
        .filter((promise) => Boolean(promise))
      const beneficiaryIds = [
        ...new Set([...promises.flatMap((promise) => promise.beneficiaryIds), ...event.targetIds]),
      ]
      const kind =
        promises[0]?.kind ??
        event.allianceCommitmentSnapshot?.kind.toLowerCase().replaceAll('_', ' ') ??
        'alliance'
      const count = Math.max(event.relatedPromiseIds.length, 1)
      const promiseKind = kind.toLowerCase().replaceAll('_', ' ')
      const recipient = beneficiaryIds.length ? ` to ${names(beneficiaryIds, listedPerson)}` : ''
      const status = event.allianceCommitmentSnapshot?.status ?? 'ACTIVE'
      const pronoun = event.actorId === humanId ? 'your' : 'their'
      const verb =
        status === 'PROPOSED'
          ? 'proposed'
          : status === 'ACTIVE'
            ? 'made'
            : status === 'KEPT'
              ? `kept ${pronoun}`
              : status === 'BROKEN'
                ? `broke ${pronoun}`
                : `let go of ${pronoun}`
      const promiseLabel =
        count === 1
          ? `${status === 'ACTIVE' || status === 'PROPOSED' ? 'a ' : `${pronoun} `}${promiseKind} promise`
          : `${status === 'ACTIVE' || status === 'PROPOSED' ? count : `${pronoun} ${count}`} ${promiseKind} promises`
      return `${actor} ${verb} ${promiseLabel}${recipient} in ${name}.`
    }
    case 'ALLIANCE_FORMED':
      return kind === 'PACT'
        ? `${actor} formed a personal pact with ${names(
            event.participantIds.filter((memberId) => memberId !== event.actorId),
            listedPerson
          )}.`
        : `${actor} founded ${name} with ${names(
            event.participantIds.filter((memberId) => memberId !== event.actorId),
            listedPerson
          )}.`
    case 'ALLIANCE_MEMBER_RECRUITED':
      return `${target} joined ${name}.`
    case 'ALLIANCE_MEMBER_LEFT':
      return `${target} left ${name} ${event.allianceDepartureReason ?? (event.tags.includes('JUSTIFIED_EXIT') ? 'after being betrayed within the group' : 'without a recorded explanation in this earlier event')}.`
    case 'ALLIANCE_MEMBER_DEFECTED':
      return `${target} defected from ${name} ${event.allianceDepartureReason ?? 'to pursue a different alliance commitment'}.`
    case 'ALLIANCE_MEMBER_EVICTED':
      return `${target} left ${name} after elimination.`
    case 'ALLIANCE_MEMBER_EXPELLED':
      return `${actor} removed ${target === 'You' ? 'you' : target} from ${name}.`
    case 'ALLIANCE_RENAMED':
      if (event.allianceSnapshot?.nameAction === 'NAMED') return `${actor} named ${name}.`
      return `${actor} renamed ${event.allianceSnapshot?.previousName ?? 'the alliance'} to ${name}.`
    case 'ALLIANCE_OFFICERS_CHANGED':
      if (event.targetIds.length && event.targetIds[0] === event.allianceSnapshot?.leaderId)
        return `${target} became leader of ${name}.`
      if (event.targetIds[0] === event.allianceSnapshot?.coLeaderId && event.targetIds.length)
        return `${target} became co-leader of ${name}.`
      if (!event.targetIds.length && event.allianceSnapshot && !event.allianceSnapshot.coLeaderId)
        return `${actor} cleared ${name}'s co-leader role.`
      return `${actor} changed ${name}'s leadership${event.targetIds.length ? `: ${target}` : ''}.`
    case 'ALLIANCE_ENDED':
    case 'ALLIANCE_DISSOLVED': {
      const reason = event.allianceSnapshot?.endReason ?? group?.endReason
      if (reason === REPEATED_NOMINATION_BETRAYAL)
        return `${name} broke up after a second member was put on the block by an ally.`
      if (reason === 'DISSOLVED_BY_LEADER') return `${actor} dissolved ${name}.`
      if (reason === 'ENDED_BY_PARTNER')
        return `${actor} ended the pact with ${names(
          event.participantIds.filter((memberId) => memberId !== event.actorId),
          listedPerson
        )}.`
      if (reason === 'TOO_FEW_MEMBERS')
        return `${name} dissolved after ${target === 'You' ? 'you' : target} ${event.allianceSnapshot?.exitKind === 'EXPELLED' ? 'was removed' : event.allianceSnapshot?.exitKind === 'ELIMINATED' ? 'left the game' : 'left'}; too few members remained.`
      if (reason === 'DUPLICATE_ROSTER') {
        const survivingName = event.allianceSnapshot?.supersededByName ?? 'the matching alliance'
        return `${name} closed because its roster matched ${survivingName}; ${survivingName} remains active.`
      }
      return `${name} ended${reason === 'SUPERSEDED' ? ' when it was replaced' : reason === 'RECONCILED' ? ' when the pact was renewed' : ''}.`
    }
    case 'ALLIANCE_REQUEST_SUBMITTED':
      if (request?.kind === 'ADMIT')
        return `${actor} asked ${name} to vote on welcoming ${candidate === 'You' ? 'you' : candidate}.`
      if (request?.kind === 'RENAME_SUGGESTION')
        return `${actor} suggested changing ${name}'s name to ${request.proposedName}.`
      if (request?.kind === 'FOUND') return `${actor} proposed starting ${name}.`
      if (request?.kind === 'APPOINT' || request?.kind === 'TRANSFER')
        return `${actor} offered ${candidate === 'You' ? 'you' : candidate} ${request.kind === 'APPOINT' ? 'co-leadership' : 'leadership'} of ${name}.`
      if (request?.kind === 'REMOVE_SUGGESTION')
        return `${actor} suggested that ${candidate === 'You' ? 'you' : candidate} leave ${name}.`
      return `${actor} proposed a personal pact.`
    case 'ALLIANCE_REQUEST_VOTE':
      if (request?.kind === 'ADMIT')
        return `${actor} voted ${request.accepted ? 'to welcome' : 'against welcoming'} ${candidate === 'You' ? 'you' : candidate} into ${name}.`
      return `${actor} voted ${request?.accepted ? 'yes' : 'no'} on admitting ${candidate === 'You' ? 'you' : candidate} to ${name}.`
    case 'ALLIANCE_INVITATION_SENT':
      return `${name} agreed to welcome ${candidate === 'You' ? 'you' : candidate} and sent an invitation.`
    case 'ALLIANCE_REQUEST_CONSENT':
      if (request?.responseReason)
        return `${actor} ${request.accepted ? 'accepted' : 'declined'}: “${request.responseReason}”`
      return `${actor} ${request?.accepted ? 'accepted' : 'declined'} ${request?.kind === 'ADMIT' ? `the invitation to ${name}` : `the proposal for ${name}`}.`
    case 'ALLIANCE_REQUEST_ACCEPTED':
      return request?.kind === 'ADMIT'
        ? `${name} agreed to welcome ${candidate === 'You' ? 'you' : candidate}.`
        : `${name} agreed to the proposal.`
    case 'ALLIANCE_REQUEST_DECLINED':
      return request?.kind === 'ADMIT'
        ? event.reason.includes('candidate declined')
          ? `${candidate} turned down ${name}'s invitation.`
          : `${name} voted against welcoming ${candidate === 'You' ? 'you' : candidate}.`
        : `${name}'s proposal was declined.`
    case 'ALLIANCE_REQUEST_EXPIRED':
      return `${name}'s proposal expired before everyone could decide.`
    case 'ALLIANCE_REQUEST_WITHDRAWN':
      return `${actor} withdrew the proposal for ${name}.`
    case 'ALLIANCE_REQUEST_INVALIDATED':
      return `${name}'s proposal could no longer go ahead.`
    case 'ALLIANCE_STRATEGY_MEETING':
      return `${actor} consulted ${name}. ${event.allianceConsultationSummary ?? (event.targetIds.length ? `The recorded huddle focused on ${names(event.targetIds, listedPerson)}, but its recommendation details were not saved.` : 'The outcome was not recorded for this earlier huddle.')}`
    case 'ALLIANCE_TARGET_COORDINATED':
      return `${actor} agreed a plan in ${name}${event.targetIds.length ? ` involving ${names(event.targetIds, listedPerson)}` : ''}.`
    case 'ALLIANCE_PLAN_DEFIED':
      return `${actor} went against ${name}'s plan.`
    case 'ALLIANCE_BETRAYAL': {
      const recipient = event.targetIds[0] ? listedPerson(event.targetIds[0]) : 'a member'
      const generic = `${actor} betrayed ${recipient} in ${name}.`
      const legacyKind = event.reason.split(':', 1)[0].toUpperCase()
      const betrayalKind = event.allianceBetrayal?.kind ?? legacyKind
      const legacyPrefix = id ? `${legacyKind.toLowerCase()}:${id}:` : undefined
      const sourceId =
        event.allianceBetrayal?.sourceEventId ??
        (legacyPrefix && event.reason.startsWith(legacyPrefix)
          ? event.reason.slice(legacyPrefix.length)
          : undefined)
      const source = sourceId ? state.events.find((entry) => entry.id === sourceId) : undefined
      if (source && !canReadAllianceEvent(source, humanId)) return generic
      if (betrayalKind === 'NOMINATION')
        return `${actor} put ${recipient} on the block, breaking an alliance commitment in ${name}.`
      if (betrayalKind === 'SAFETY_ABANDON') {
        const saved = source?.type === 'CEREMONY_SAFETY_USED' ? source.targetIds : []
        return saved.length
          ? `${actor} used Safety on ${names(saved, listedPerson)} and left ${recipient} on the block, straining ${name}.`
          : `${actor} left ${recipient} on the block when they had a chance to use Safety, straining ${name}.`
      }
      if (betrayalKind === 'VOTE' && source)
        return `${actor} voted against ${recipient}, breaking the alliance commitment in ${name}.`
      if (betrayalKind === 'SOCIAL_BETRAYAL' && source?.actionId === 'break_alliance')
        return `${actor} broke their alliance with ${recipient} in ${name}.`
      return generic
    }
    case 'ALLIANCE_BETRAYAL_REACTION': {
      const harmed = listedPerson(event.targetIds[0])
      const betrayer = listedPerson(event.targetIds[1])
      if (event.tags.includes('SUPPORTS_TARGET'))
        return `${actor} backed ${harmed === 'You' ? 'you' : harmed} and questioned ${betrayer}'s decision.`
      if (event.tags.includes('BACKS_ACTOR'))
        return `${actor} defended ${betrayer === 'you' || betrayer === 'You' ? 'your' : `${betrayer}'s`} decision despite the broken group commitment.`
      return `${actor} was uneasy about the betrayal and avoided taking sides.`
    }
    case 'ALLIANCE_LEAKED':
      return `${actor} shared ${name}'s secrets with ${names(event.targetIds, listedPerson)}.`
    default:
      return `${name}: ${event.type.toLowerCase().replaceAll('_', ' ')}.`
  }
}

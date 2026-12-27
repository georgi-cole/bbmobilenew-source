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
  'social_betrayal',
  'safety_abandon',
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

export const ALLIANCE_FALLOUT_EVENT_TYPES = new Set([
  'ALLIANCE_BETRAYAL',
  'ALLIANCE_BETRAYAL_REACTION',
  'ALLIANCE_BREACH_CONFRONTATION',
  'ALLIANCE_BREACH_REVIEW',
  'ALLIANCE_NOMINATION_FALLOUT',
  'ALLIANCE_SAFETY_FALLOUT',
  'ALLIANCE_MEMBER_LEFT',
  'ALLIANCE_MEMBER_EXPELLED',
  'ALLIANCE_MEMBER_DEFECTED',
])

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
  playerName: (id: string) => string,
  options: {
    audienceIds?: readonly string[]
    addressViewer?: boolean
    includeLinks?: boolean
    speakerId?: string
  } = {}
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
  const person = (actorId: string) =>
    actorId === options.speakerId
      ? 'I'
      : actorId === humanId && options.addressViewer !== false
        ? 'You'
        : playerName(actorId)
  const listedPerson = (actorId: string) =>
    actorId === options.speakerId
      ? 'me'
      : actorId === humanId && options.addressViewer !== false
        ? 'you'
        : playerName(actorId)
  const canRead = (entry: RealitySocialEvent) =>
    (options.audienceIds ?? [humanId]).every((actorId) => canReadAllianceEvent(entry, actorId))
  const knownBreach = (breachId?: string) => {
    if (!breachId) return undefined
    const breach =
      group?.history?.find((entry) => entry.id === breachId) ??
      state.events.find((entry) => entry.id === breachId)
    return breach && canRead(breach) ? breach : undefined
  }
  const linkedBreach = (breachId?: string) => {
    const breach = options.includeLinks === false ? undefined : knownBreach(breachId)
    if (!breach) return ''
    return ` Earlier, on Day ${breach.day}, ${allianceEventText(state, breach, humanId, playerName, { ...options, includeLinks: false })}`
  }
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
      return `${target} left ${name} ${event.allianceDepartureReason ?? (event.tags.includes('JUSTIFIED_EXIT') ? 'after being betrayed within the group' : 'without a recorded explanation in this earlier event')}.${linkedBreach(event.allianceBreachEventId)}`
    case 'ALLIANCE_MEMBER_DEFECTED':
      return `${target} defected from ${name} ${event.allianceDepartureReason ?? 'to pursue a different alliance commitment'}.`
    case 'ALLIANCE_MEMBER_EVICTED':
      return `${target} left ${name} after elimination.`
    case 'ALLIANCE_MEMBER_EXPELLED':
      return `${actor} removed ${target === 'You' ? 'you' : target} from ${name}.${linkedBreach(event.allianceBreachEventId)}`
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
      if (request?.kind === 'REMOVE_SUGGESTION')
        return `${name}'s officers kept ${candidate === 'You' ? 'you' : candidate} in the group.`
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
      return `${name}'s proposal could no longer go ahead.${request && event.reason ? ` ${event.reason}` : ''}`
    case 'ALLIANCE_STRATEGY_MEETING':
      return `${actor} consulted ${name}. ${event.allianceConsultationSummary ?? (event.targetIds.length ? `The recorded huddle focused on ${names(event.targetIds, listedPerson)}, but its recommendation details were not saved.` : 'The outcome was not recorded for this earlier huddle.')}`
    case 'ALLIANCE_TARGET_COORDINATED':
      return `${actor} agreed a plan in ${name}${event.targetIds.length ? ` involving ${names(event.targetIds, listedPerson)}` : ''}.`
    case 'ALLIANCE_PLAN_DEFIED':
      return `${actor} went against ${name}'s plan.`
    case 'ALLIANCE_BETRAYAL': {
      const recipient = event.targetIds[0] ? listedPerson(event.targetIds[0]) : 'a member'
      const joint = actor === 'I' || recipient === 'me' ? 'our' : 'their'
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
      const previous = linkedBreach(event.allianceBetrayal?.priorBreachEventId)
      if (betrayalKind === 'NOMINATION' && (!source || canRead(source)))
        return previous
          ? `${actor} put ${recipient} on the block after ${joint} earlier falling-out. ${joint === 'our' ? 'We both' : 'Both'} still belonged to ${name} when the nomination was made.${previous}`
          : `${actor} put ${recipient} on the block, breaking an alliance commitment in ${name}.`
      if (betrayalKind === 'SAFETY_ABANDON') {
        if (source && !canRead(source)) return generic
        const saved =
          event.allianceBetrayal?.publicSavedIds ??
          (source?.type === 'CEREMONY_SAFETY_USED' ? source.targetIds : [])
        return saved.length
          ? `${actor} used Safety on ${names(saved, listedPerson)} and left ${recipient} on the block, straining ${name}.${previous}`
          : `${actor} left ${recipient} on the block when ${actor === 'I' ? 'I' : actor === 'You' ? 'you' : 'they'} had a chance to use Safety, straining ${name}.${previous}`
      }
      if (betrayalKind === 'VOTE' && source && canRead(source))
        return `${actor} voted against ${recipient}, breaking the alliance commitment in ${name}.`
      if (betrayalKind === 'SOCIAL_BETRAYAL') {
        if (
          event.allianceBetrayal?.socialMove === 'WITHDREW_SUPPORT' ||
          source?.actionId === 'betray'
        ) {
          if (actor === 'I' || recipient === 'me') {
            const stayed = actor === 'I' ? 'I stayed' : `${actor} stayed`
            return `${actor} pulled ${actor === 'I' ? 'my' : 'their'} backing from ${recipient}. ${stayed} in ${name}.${previous}`
          }
          return `${actor} withdrew strategic backing from ${recipient} while keeping ${actor === 'You' ? 'your' : 'their'} place in ${name}.${previous}`
        }
        if (
          event.allianceBetrayal?.socialMove === 'BROKE_PACT' ||
          source?.actionId === 'break_alliance'
        )
          return `${actor} chose to walk away from the alliance commitment to ${recipient} in ${name}.${previous}`
      }
      return generic
    }
    case 'ALLIANCE_BREACH_CONFRONTATION': {
      const breach = knownBreach(event.allianceBreachEventId)
      const move = breach?.allianceBetrayal
      const harmed = playerName(event.targetIds[0])
      const accused = event.actorId ? playerName(event.actorId) : 'The member'
      const questions =
        move?.socialMove === 'WITHDREW_SUPPORT'
          ? [
              'You pulled your backing from me. What are the rest of us supposed to count on now?',
              'I pulled my backing from you. Staying in this group doesn’t mean I’m handing over my game.',
            ]
          : move?.socialMove === 'BROKE_PACT'
            ? [
                'You’re walking away from the deal. Were you going to tell the rest of them?',
                'I’m telling everyone now. I’m done with that deal.',
              ]
            : move?.kind === 'NOMINATION'
              ? [
                  'You stood there and put me up. What happened to our deal?',
                  'I made that nomination. I’ll answer for it here.',
                ]
              : [
                  'You saw me on the block and left me there. Where does that leave us?',
                  'I made my Safety decision. We still have to talk about where we stand.',
                ]
      const lines = [
        ...(event.tags.includes('HARMED_NPC') && move
          ? [`${event.targetIds[0] === options.speakerId ? 'I' : harmed} asked, “${questions[0]}”`]
          : []),
        ...(event.tags.includes('ACCUSED_NPC') && move
          ? [`${event.actorId === options.speakerId ? 'I' : accused} answered, “${questions[1]}”`]
          : []),
      ]
      return lines.length
        ? lines.join(' ')
        : `${name} brought the dispute between ${actor === 'You' ? 'you' : actor} and ${listedPerson(event.targetIds[0])} into the open and asked ${actor === 'You' ? 'you' : actor} for an explanation.`
    }
    case 'ALLIANCE_BREACH_REVIEW':
      return event.tags.includes('REMOVAL_SUGGESTED')
        ? `${actor} asked the officers of ${name} to remove ${listedPerson(event.targetIds[0])} after the group heard the dispute.${linkedBreach(event.allianceBreachEventId)}`
        : `${name} kept its current members after discussing the breach. Members can still protect each other or form their own plans.${linkedBreach(event.allianceBreachEventId)}`
    case 'ALLIANCE_NOMINATION_FALLOUT': {
      const recipient = listedPerson(event.targetIds[0])
      return `${actor} put ${recipient} on the block after ${actor === 'I' || recipient === 'me' ? 'our' : 'their'} earlier falling-out in ${name}.${linkedBreach(event.allianceBreachEventId)}`
    }
    case 'ALLIANCE_SAFETY_FALLOUT':
      return `${actor} took ${listedPerson(event.targetIds[0])} off the block with Safety. ${event.tags.includes('PREVIOUSLY_OBJECTED') ? `${actor} had already challenged ${listedPerson(event.targetIds[0])}'s conduct in ${name}. ` : ''}The save left the membership dispute open.${linkedBreach(event.allianceBreachEventId)}`
    case 'ALLIANCE_BETRAYAL_REACTION': {
      const harmed = listedPerson(event.targetIds[0])
      const betrayer = listedPerson(event.targetIds[1])
      const possessive = betrayer === 'you' ? 'your' : `${betrayer}'s`
      if (event.tags.includes('SUPPORTS_TARGET'))
        return `${actor} backed ${harmed} and questioned ${possessive} decision.`
      if (event.tags.includes('BACKS_ACTOR'))
        return `${actor} defended ${possessive} decision despite the broken group commitment.`
      return `${actor} asked ${harmed} and ${betrayer} to talk it through before taking sides.`
    }
    case 'ALLIANCE_LEAKED':
      return `${actor} shared ${name}'s secrets with ${names(event.targetIds, listedPerson)}.`
    default:
      return `${name}: ${event.type.toLowerCase().replaceAll('_', ' ')}.`
  }
}

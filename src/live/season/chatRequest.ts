import {
  LIVE_SEASON_TEST_POLICY,
  MAX_LIVE_PUBLISHED_RESULTS,
  type LiveSeasonChatRequest,
  type LiveSeasonContext,
} from './protocol'
import { LIVE_CONVERSATION_SOCIAL_ACTIONS } from './conversationTypes'
import { LIVE_CONVERSATION_ALLIANCE_ACTIONS } from './allianceActions'
import { SAFETY_DECISION_REASONS } from '../../ai/safetyDecision'

const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/
export const PHASES = new Set([
  'season_start',
  'week_start',
  'loh_comp_announcement',
  'loh_comp',
  'loh_results',
  'democracia_vote',
  'democracia_results',
  'social_1',
  'nominations',
  'nomination_results',
  'pre_veto_public_save',
  'pos_comp_announcement',
  'pos_comp',
  'pos_results',
  'pos_ceremony',
  'pos_ceremony_results',
  'social_2',
  'live_vote',
  'eviction_results',
  'week_end',
  'final4_eviction',
  'final3',
  'final3_comp1',
  'final3_comp1_minigame',
  'final3_comp2',
  'final3_comp2_minigame',
  'final3_comp3',
  'final3_comp3_minigame',
  'final3_decision',
  'jury_announcement',
  'jury_cinematic',
  'jury',
])
const STATUSES = new Set([
  'active',
  'nominated',
  'loh',
  'pos',
  'loh+pos',
  'nominated+pos',
  'evicted',
  'jury',
])

const COMPETITION_RESULTS = new Set(['loh', 'safety', 'immunity', 'competition'])
const CEREMONY_RESULTS = new Set([
  'public_save',
  'nominations',
  'safety_used',
  'safety_declined',
  'replacement',
  'eviction',
])
const HOUSEMATE_MOODS = new Set([
  'guarded',
  'excited',
  'under_pressure',
  'hurt',
  'grateful',
  'restless',
  'composed',
])

function validPublishedResult(row: Record<string, unknown>) {
  const competition = COMPETITION_RESULTS.has(String(row.kind))
  return (
    fields(
      row,
      ['id', 'day', 'phase', 'kind', 'actorIds', 'targetIds'],
      ['holderIds', 'lastPlaceId', 'contestPart']
    ) &&
    isLiveSeasonId(row.id) &&
    isLiveSeasonDay(row.day) &&
    PHASES.has(String(row.phase)) &&
    (competition || CEREMONY_RESULTS.has(String(row.kind))) &&
    strings(row.actorIds, 8) &&
    (!competition || (row.actorIds as unknown[]).length > 0) &&
    strings(row.targetIds, 16) &&
    (row.holderIds === undefined || (competition && strings(row.holderIds, 8))) &&
    (row.lastPlaceId === undefined || (competition && isLiveSeasonId(row.lastPlaceId))) &&
    (row.contestPart === undefined ||
      (competition &&
        [1, 2, 3].includes(Number(row.contestPart)) &&
        typeof row.contestPart === 'number'))
  )
}

export const isLiveSeasonId = (value: unknown): value is string =>
  typeof value === 'string' && ID.test(value)
export const isLiveSeasonDay = (value: unknown): value is number =>
  Number.isSafeInteger(value) && Number(value) >= 1 && Number(value) <= 3650

export function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

export function fields(value: unknown, required: string[], optional: string[] = []) {
  return (
    object(value) &&
    required.every((key) => Object.hasOwn(value, key)) &&
    Object.keys(value).every((key) => required.includes(key) || optional.includes(key))
  )
}

export function text(value: unknown, max = 160, allowEmpty = false): value is string {
  return (
    typeof value === 'string' &&
    value.length <= max &&
    (allowEmpty || value.trim().length > 0) &&
    !Array.from(value).some((char) => char < ' ' && !['\t', '\n', '\r'].includes(char))
  )
}

export function strings(value: unknown, limit = 64): value is string[] {
  return (
    Array.isArray(value) &&
    value.length <= limit &&
    value.every(isLiveSeasonId) &&
    new Set(value).size === value.length
  )
}

function validExpansionRules(value: unknown) {
  if (!object(value)) return false
  if (value.format === 'vox') {
    return (
      fields(value, ['format', 'finalFour'], ['immunityId', 'automaticNomineeId', 'finaleStage']) &&
      typeof value.finalFour === 'boolean' &&
      (value.immunityId === undefined || (!value.finalFour && isLiveSeasonId(value.immunityId))) &&
      (value.automaticNomineeId === undefined || isLiveSeasonId(value.automaticNomineeId)) &&
      (value.finaleStage === undefined ||
        ['showcase', 'ready', 'recap', 'final_vote'].includes(String(value.finaleStage)))
    )
  }
  if (value.format === 'cupid') {
    return (
      fields(value, ['format', 'pairs']) &&
      Array.isArray(value.pairs) &&
      value.pairs.length <= 16 &&
      value.pairs.every((pair) => strings(pair, 2) && pair.length === 2) &&
      new Set(value.pairs.flat()).size === value.pairs.length * 2
    )
  }
  return value.format === 'cupid_broken' && fields(value, ['format'])
}

const socialMoveIds = new Set<string>(LIVE_CONVERSATION_SOCIAL_ACTIONS)
const allianceMoveIds = new Set<string>(LIVE_CONVERSATION_ALLIANCE_ACTIONS)

function validMoveSubjects(value: unknown, actionIds: ReadonlySet<string>) {
  return (
    object(value) &&
    Object.entries(value).every(
      ([id, subjects]) => actionIds.has(id) && (subjects === null || strings(subjects))
    )
  )
}

function validMoveProjection(value: unknown) {
  return (
    object(value) &&
    fields(
      value,
      [
        'social',
        'alliances',
        'pact',
        'found',
        'voteTargets',
        'investigationContacts',
        'reportContacts',
      ],
      ['incoming', 'sponsorGroup', 'nominationLobbyContacts', 'confirmAllianceLeave']
    ) &&
    validMoveSubjects(value.social, socialMoveIds) &&
    object(value.alliances) &&
    Object.keys(value.alliances).length <= 24 &&
    Object.entries(value.alliances).every(
      ([id, moves]) => isLiveSeasonId(id) && validMoveSubjects(moves, allianceMoveIds)
    ) &&
    (value.incoming === undefined ||
      (object(value.incoming) &&
        Object.keys(value.incoming).length <= 6 &&
        Object.entries(value.incoming).every(
          ([id, choices]) => isLiveSeasonId(id) && strings(choices, 12)
        ))) &&
    typeof value.pact === 'boolean' &&
    typeof value.found === 'boolean' &&
    (value.sponsorGroup === undefined || typeof value.sponsorGroup === 'boolean') &&
    (value.confirmAllianceLeave === undefined || typeof value.confirmAllianceLeave === 'boolean') &&
    strings(value.voteTargets) &&
    strings(value.investigationContacts) &&
    (value.nominationLobbyContacts === undefined || strings(value.nominationLobbyContacts)) &&
    strings(value.reportContacts)
  )
}

function number(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max
}

export function rows(
  value: unknown,
  limit: number,
  valid: (row: Record<string, unknown>) => boolean
) {
  return (
    Array.isArray(value) && value.length <= limit && value.every((row) => object(row) && valid(row))
  )
}

function clock(value: unknown): boolean {
  return (
    fields(value, ['day', 'phase']) &&
    object(value) &&
    isLiveSeasonDay(value.day) &&
    text(value.phase, 64)
  )
}

function validNominationRules(value: unknown): boolean {
  if (
    !object(value) ||
    !fields(
      value,
      [],
      [
        'automaticNomineeId',
        'opening',
        'forcedOwnNomineeIds',
        'publicSavedId',
        'finalFourSafetyDecides',
      ]
    )
  )
    return false
  const {
    automaticNomineeId,
    opening,
    forcedOwnNomineeIds,
    publicSavedId,
    finalFourSafetyDecides,
  } = value
  return (
    (automaticNomineeId === undefined || isLiveSeasonId(automaticNomineeId)) &&
    (publicSavedId === undefined || isLiveSeasonId(publicSavedId)) &&
    (forcedOwnNomineeIds === undefined || strings(forcedOwnNomineeIds, 12)) &&
    (finalFourSafetyDecides === undefined || finalFourSafetyDecides === true) &&
    (opening === undefined ||
      (object(opening) &&
        fields(opening, ['slots', 'allChoicesRequired']) &&
        (opening.slots === 2 || opening.slots === 3) &&
        typeof opening.allChoicesRequired === 'boolean'))
  )
}

function validActorContinuity(actor: Record<string, unknown>): boolean {
  const p = actor.ownNominationPlan
  const d = actor.listenerDisclosure
  return (
    (p === undefined ||
      (fields(p, [
        'revision',
        'status',
        'strategy',
        'nomineeIds',
        'targetId',
        'replacementId',
        'pawnIds',
      ]) &&
        object(p) &&
        Number.isSafeInteger(p.revision) &&
        number(p.revision, 0, 100000) &&
        text(p.status, 32) &&
        ['direct', 'backdoor'].includes(String(p.strategy)) &&
        strings(p.nomineeIds, 4) &&
        isLiveSeasonId(p.targetId) &&
        (p.replacementId === null || isLiveSeasonId(p.replacementId)) &&
        strings(p.pawnIds, 4))) &&
    (d === undefined ||
      (fields(d, ['outcome', 'targetId', 'askCount']) &&
        object(d) &&
        ['undisclosed', 'truthful', 'partial', 'vague', 'false'].includes(String(d.outcome)) &&
        (d.targetId === null || isLiveSeasonId(d.targetId)) &&
        Number.isSafeInteger(d.askCount) &&
        number(d.askCount, 0, 100000))) &&
    (actor.ownPacts === undefined ||
      rows(
        actor.ownPacts,
        64,
        (pact) =>
          fields(pact, ['partnerId', 'knownToListener']) &&
          isLiveSeasonId(pact.partnerId) &&
          typeof pact.knownToListener === 'boolean'
      )) &&
    (actor.incomingTopic === undefined ||
      (fields(
        actor.incomingTopic,
        ['requestId', 'day', 'phase', 'kind', 'text', 'status'],
        [
          'purpose',
          'subjectId',
          'basis',
          'sourceId',
          'detail',
          'openedAfterRequestId',
          'scenarioKey',
        ]
      ) &&
        object(actor.incomingTopic) &&
        isLiveSeasonId(actor.incomingTopic.requestId) &&
        (actor.incomingTopic.openedAfterRequestId === undefined ||
          isLiveSeasonId(actor.incomingTopic.openedAfterRequestId)) &&
        isLiveSeasonDay(actor.incomingTopic.day) &&
        typeof actor.incomingTopic.phase === 'string' &&
        PHASES.has(actor.incomingTopic.phase) &&
        text(actor.incomingTopic.kind, 96) &&
        (actor.incomingTopic.scenarioKey === undefined ||
          text(actor.incomingTopic.scenarioKey, 96)) &&
        text(actor.incomingTopic.text, 360) &&
        ['open', 'resolved', 'recorded'].includes(String(actor.incomingTopic.status)) &&
        (actor.incomingTopic.purpose === undefined ||
          ['protection', 'warning', 'strategy', 'intel', 'relationship'].includes(
            String(actor.incomingTopic.purpose)
          )) &&
        (actor.incomingTopic.subjectId === undefined ||
          isLiveSeasonId(actor.incomingTopic.subjectId)) &&
        (actor.incomingTopic.basis === undefined ||
          [
            'risk_read',
            'public_nomination',
            'witnessed_campaign',
            'confidential_campaign',
          ].includes(String(actor.incomingTopic.basis))) &&
        (actor.incomingTopic.sourceId === undefined ||
          isLiveSeasonId(actor.incomingTopic.sourceId)) &&
        (actor.incomingTopic.detail === undefined || text(actor.incomingTopic.detail, 240)))) &&
    (actor.incomingOffers === undefined ||
      rows(
        actor.incomingOffers,
        6,
        (offer) =>
          fields(offer, ['id', 'kind', 'text', 'choices'], ['deadline']) &&
          isLiveSeasonId(offer.id) &&
          text(offer.kind, 96) &&
          text(offer.text, 600) &&
          rows(
            offer.choices,
            12,
            (choice) =>
              fields(choice, ['id', 'label']) &&
              isLiveSeasonId(choice.id) &&
              text(choice.label, 120)
          ) &&
          (offer.deadline === undefined || clock(offer.deadline))
      )) &&
    (actor.sharedAlliances === undefined ||
      rows(
        actor.sharedAlliances,
        8,
        (alliance) =>
          fields(
            alliance,
            ['id', 'name', 'kind', 'status', 'memberIds'],
            ['leaderId', 'coLeaderId']
          ) &&
          isLiveSeasonId(alliance.id) &&
          text(alliance.name, 80) &&
          text(alliance.kind, 32) &&
          text(alliance.status, 32) &&
          strings(alliance.memberIds, 24) &&
          (alliance.leaderId === undefined || isLiveSeasonId(alliance.leaderId)) &&
          (alliance.coLeaderId === undefined || isLiveSeasonId(alliance.coLeaderId))
      )) &&
    (actor.namedInvitationGroups === undefined ||
      rows(
        actor.namedInvitationGroups,
        8,
        (group) => fields(group, ['id', 'name']) && isLiveSeasonId(group.id) && text(group.name, 80)
      )) &&
    (actor.allianceOffers === undefined ||
      rows(
        actor.allianceOffers,
        6,
        (offer) =>
          fields(
            offer,
            ['id', 'kind', 'memberIds', 'purpose', 'deadline'],
            ['name', 'allianceId', 'candidateId', 'proposerId', 'availableActions']
          ) &&
          isLiveSeasonId(offer.id) &&
          text(offer.kind, 32) &&
          strings(offer.memberIds, 24) &&
          text(offer.purpose, 400, true) &&
          clock(offer.deadline) &&
          (offer.name === undefined || text(offer.name, 80)) &&
          (offer.allianceId === undefined || isLiveSeasonId(offer.allianceId)) &&
          (offer.candidateId === undefined || isLiveSeasonId(offer.candidateId)) &&
          (offer.proposerId === undefined || isLiveSeasonId(offer.proposerId)) &&
          (offer.availableActions === undefined ||
            (Array.isArray(offer.availableActions) &&
              offer.availableActions.length <= 3 &&
              offer.availableActions.every((action) =>
                ['accept', 'decline', 'withdraw'].includes(String(action))
              )))
      )) &&
    (actor.canonicalConversation === undefined ||
      rows(
        actor.canonicalConversation,
        8,
        (entry) =>
          fields(
            entry,
            ['requestId', 'day', 'phase', 'reply', 'status'],
            ['userText', 'speakerId', 'allianceId', 'audienceIds', 'powerDecision']
          ) &&
          isLiveSeasonId(entry.requestId) &&
          isLiveSeasonDay(entry.day) &&
          text(entry.phase, 64) &&
          text(entry.reply, 1200) &&
          text(entry.status, 32) &&
          (entry.userText === undefined || text(entry.userText, 800)) &&
          (entry.speakerId === undefined || isLiveSeasonId(entry.speakerId)) &&
          (entry.powerDecision === undefined ||
            (fields(entry.powerDecision, ['kind', 'current']) &&
              object(entry.powerDecision) &&
              ['nomination', 'safety'].includes(String(entry.powerDecision.kind)) &&
              typeof entry.powerDecision.current === 'boolean')) &&
          (entry.allianceId === undefined || isLiveSeasonId(entry.allianceId)) &&
          (entry.audienceIds === undefined || strings(entry.audienceIds, 24))
      )) &&
    (actor.tasks === undefined ||
      rows(
        actor.tasks,
        6,
        (task) =>
          fields(task, ['id', 'contactId', 'topic', 'status'], ['result']) &&
          isLiveSeasonId(task.id) &&
          isLiveSeasonId(task.contactId) &&
          text(task.topic, 64) &&
          text(task.status, 32) &&
          (task.result === undefined || text(task.result, 900))
      )) &&
    (actor.boundaries === undefined ||
      rows(
        actor.boundaries,
        8,
        (boundary) =>
          fields(boundary, ['kind', 'targetId']) &&
          text(boundary.kind, 96) &&
          isLiveSeasonId(boundary.targetId)
      )) &&
    (actor.objectives === undefined ||
      rows(
        actor.objectives,
        8,
        (objective) =>
          fields(objective, ['kind', 'targetId'], ['detail']) &&
          text(objective.kind, 96) &&
          isLiveSeasonId(objective.targetId) &&
          (objective.detail === undefined || text(objective.detail, 300))
      ))
  )
}

/** Local Redux projections are development inputs, never production authority or paid entitlements. */
export function parseLiveSeasonChatRequest(input: unknown): LiveSeasonChatRequest | null {
  if (
    !fields(input, ['requestId', 'kind', 'text', 'context']) ||
    !object(input) ||
    !isLiveSeasonId(input.requestId) ||
    !['chat', 'initiative'].includes(String(input.kind)) ||
    !text(input.text, LIVE_SEASON_TEST_POLICY.maxTextCharacters, input.kind === 'initiative')
  )
    return null
  const c = input.context
  if (
    !fields(
      c,
      [
        'seasonId',
        'day',
        'phase',
        'language',
        'humanId',
        'humanActive',
        'gameOver',
        'cast',
        'activeIds',
        'lohId',
        'nomineeIds',
        'safetyWinnerId',
        'safetySavedId',
        'immuneIds',
        'juryIds',
        'finalistIds',
        'twinsPublic',
        'publicVote',
        'actor',
      ],
      [
        'coLohIds',
        'nominationStage',
        'nominationRules',
        'expansionRules',
        'publishedResults',
        'housemateMood',
        'specialSafety',
        'doubleEviction',
        'socialAvailable',
        'socialRevision',
        'alliance',
        'moves',
      ]
    ) ||
    !object(c) ||
    !isLiveSeasonId(c.seasonId) ||
    !isLiveSeasonDay(c.day) ||
    !PHASES.has(String(c.phase)) ||
    !['bg', 'en'].includes(String(c.language)) ||
    !isLiveSeasonId(c.humanId) ||
    !['humanActive', 'gameOver', 'twinsPublic', 'publicVote'].every(
      (key) => typeof c[key] === 'boolean'
    ) ||
    (c.socialAvailable !== undefined && typeof c.socialAvailable !== 'boolean') ||
    (c.socialRevision !== undefined && !text(c.socialRevision, 32000)) ||
    (c.moves !== undefined && !validMoveProjection(c.moves)) ||
    (c.alliance !== undefined &&
      !(
        fields(c.alliance, ['id', 'name', 'memberIds']) &&
        object(c.alliance) &&
        isLiveSeasonId(c.alliance.id) &&
        text(c.alliance.name, 80) &&
        strings(c.alliance.memberIds, 24)
      )) ||
    (c.coLohIds !== undefined && !strings(c.coLohIds, 4)) ||
    (c.nominationRules !== undefined && !validNominationRules(c.nominationRules)) ||
    (c.expansionRules !== undefined && !validExpansionRules(c.expansionRules)) ||
    (c.publishedResults !== undefined &&
      !rows(c.publishedResults, MAX_LIVE_PUBLISHED_RESULTS, validPublishedResult)) ||
    (c.housemateMood !== undefined && !HOUSEMATE_MOODS.has(String(c.housemateMood))) ||
    (c.nominationStage !== undefined &&
      !['opening', 'conditional_replacement', 'replacement', 'locked'].includes(
        String(c.nominationStage)
      )) ||
    (c.specialSafety !== undefined &&
      c.specialSafety !== null &&
      !['vip', 'diamond', 'coup', 'spotlight'].includes(String(c.specialSafety))) ||
    (c.doubleEviction !== undefined && typeof c.doubleEviction !== 'boolean') ||
    !rows(
      c.cast,
      64,
      (p) =>
        fields(p, ['id', 'name', 'status', 'isHuman'], ['sex', 'combinedTwins']) &&
        isLiveSeasonId(p.id) &&
        text(p.name) &&
        STATUSES.has(String(p.status)) &&
        typeof p.isHuman === 'boolean' &&
        (p.sex === undefined || text(p.sex, 40)) &&
        (p.combinedTwins === undefined || typeof p.combinedTwins === 'boolean')
    ) ||
    !['activeIds', 'nomineeIds', 'immuneIds', 'juryIds', 'finalistIds'].every((key) =>
      strings(c[key])
    ) ||
    !['lohId', 'safetyWinnerId', 'safetySavedId'].every(
      (key) => c[key] === null || isLiveSeasonId(c[key])
    )
  )
    return null
  const a = c.actor
  if (
    !fields(
      a,
      ['id', 'allies', 'relationships', 'beliefs', 'promises', 'events', 'memories'],
      [
        'ownNominationPlan',
        'listenerDisclosure',
        'incomingTopic',
        'ownPacts',
        'incomingOffers',
        'sharedAlliances',
        'namedInvitationGroups',
        'allianceOffers',
        'canonicalConversation',
        'tasks',
        'boundaries',
        'objectives',
      ]
    ) ||
    !object(a) ||
    !isLiveSeasonId(a.id) ||
    !strings(a.allies) ||
    !rows(
      a.relationships,
      64,
      (r) =>
        fields(r, [
          'targetId',
          'label',
          'warmth',
          'trust',
          'loyalty',
          'respect',
          'suspicion',
          'resentment',
          'familiarity',
        ]) &&
        isLiveSeasonId(r.targetId) &&
        text(r.label, 96, true) &&
        ['warmth', 'trust', 'loyalty', 'respect', 'suspicion', 'resentment', 'familiarity'].every(
          (key) => number(r[key], -100, 100)
        )
    ) ||
    !rows(
      a.beliefs,
      12,
      (b) =>
        fields(b, ['kind', 'about', 'value', 'confidence', 'status']) &&
        text(b.kind) &&
        strings(b.about, 16) &&
        number(b.confidence, 0, 1) &&
        text(b.status, 32) &&
        (b.value === null ||
          typeof b.value === 'boolean' ||
          number(b.value, -1_000_000, 1_000_000) ||
          text(b.value, 400, true))
    ) ||
    !rows(
      a.promises,
      12,
      (p) =>
        fields(
          p,
          ['kind', 'promisorId', 'beneficiaryIds', 'status'],
          ['id', 'terms', 'deadline']
        ) &&
        text(p.kind) &&
        isLiveSeasonId(p.promisorId) &&
        strings(p.beneficiaryIds, 16) &&
        text(p.status, 32) &&
        (p.id === undefined || isLiveSeasonId(p.id)) &&
        (p.terms === undefined ||
          (object(p.terms) &&
            Object.keys(p.terms).length <= 12 &&
            Object.entries(p.terms).every(
              ([key, value]) =>
                text(key, 80) &&
                (typeof value === 'boolean' ||
                  number(value, -1_000_000, 1_000_000) ||
                  text(value, 240, true))
            ))) &&
        (p.deadline === undefined || clock(p.deadline))
    ) ||
    !rows(
      a.events,
      16,
      (e) =>
        fields(
          e,
          ['day', 'phase', 'kind', 'actorId', 'targetIds', 'outcome'],
          ['detail', 'incidentId', 'allianceStrategy', 'safetySaveChoices']
        ) &&
        Number.isSafeInteger(e.day) &&
        Number(e.day) >= 0 &&
        text(e.phase, 64) &&
        text(e.kind) &&
        (e.actorId === '' || isLiveSeasonId(e.actorId)) &&
        strings(e.targetIds, 16) &&
        text(e.outcome, 96) &&
        (e.detail === undefined || text(e.detail, 400)) &&
        (e.incidentId === undefined || isLiveSeasonId(e.incidentId)) &&
        (e.allianceStrategy === undefined ||
          (e.kind === 'ALLIANCE_STRATEGY_MEETING' &&
            fields(e.allianceStrategy, [
              'agenda',
              'targetIds',
              'fallbackTargetIds',
              'recommendations',
            ]) &&
            object(e.allianceStrategy) &&
            text(e.allianceStrategy.agenda, 48) &&
            strings(e.allianceStrategy.targetIds, 8) &&
            strings(e.allianceStrategy.fallbackTargetIds, 8) &&
            rows(
              e.allianceStrategy.recommendations,
              24,
              (recommendation) =>
                fields(recommendation, ['advisorId', 'targetIds']) &&
                isLiveSeasonId(recommendation.advisorId) &&
                strings(recommendation.targetIds, 8)
            ))) &&
        (e.safetySaveChoices === undefined ||
          (e.actorId === a.id &&
            ['CEREMONY_SAFETY_USED', 'ALLIANCE_SAFETY_FALLOUT'].includes(String(e.kind)) &&
            rows(
              e.safetySaveChoices,
              8,
              (choice) =>
                fields(choice, ['targetId', 'reason']) &&
                isLiveSeasonId(choice.targetId) &&
                Array.isArray(e.targetIds) &&
                e.targetIds.includes(choice.targetId) &&
                (SAFETY_DECISION_REASONS as readonly unknown[]).includes(choice.reason)
            )))
    ) ||
    !rows(
      a.memories,
      12,
      (m) =>
        fields(m, ['day', 'kind', 'actorId', 'targetIds', 'source', 'confidence'], ['detail']) &&
        Number.isSafeInteger(m.day) &&
        Number(m.day) >= 0 &&
        text(m.kind) &&
        (m.actorId === '' || isLiveSeasonId(m.actorId)) &&
        strings(m.targetIds, 16) &&
        text(m.source, 64) &&
        number(m.confidence, 0, 1) &&
        (m.detail === undefined || text(m.detail, 400))
    ) ||
    !validActorContinuity(a)
  )
    return null
  const context = c as unknown as LiveSeasonContext
  const ids = new Set(context.cast.map((p) => p.id))
  const rules = context.nominationRules
  const expansion = context.expansionRules
  if (
    ids.size !== context.cast.length ||
    context.cast.filter((p) => p.isHuman).length !== 1 ||
    !context.cast.some((p) => p.id === context.humanId && p.isHuman) ||
    !context.cast.some((p) => p.id === context.actor.id && !p.isHuman) ||
    [
      ...context.activeIds,
      ...context.nomineeIds,
      ...context.immuneIds,
      ...context.juryIds,
      ...context.finalistIds,
      ...(context.coLohIds ?? []),
      context.lohId,
      context.safetyWinnerId,
      context.safetySavedId,
    ].some((id) => id !== null && !ids.has(id)) ||
    (rules &&
      ((rules.automaticNomineeId !== undefined && !ids.has(rules.automaticNomineeId)) ||
        (rules.publicSavedId !== undefined &&
          (!context.publicVote || !ids.has(rules.publicSavedId))) ||
        rules.forcedOwnNomineeIds?.some((id) => !ids.has(id) || id === context.actor.id) ||
        (rules.finalFourSafetyDecides && context.activeIds.length !== 4))) ||
    (expansion?.format === 'vox' &&
      (context.lohId !== null ||
        !!context.coLohIds?.length ||
        !!context.moves?.voteTargets.length ||
        !!context.actor.ownNominationPlan ||
        (expansion.finalFour && context.activeIds.length > 4) ||
        [expansion.immunityId, expansion.automaticNomineeId].some(
          (id) => id !== undefined && !context.activeIds.includes(id)
        ))) ||
    (expansion?.format === 'cupid' &&
      expansion.pairs.some((pair) => pair.some((id) => !context.activeIds.includes(id)))) ||
    context.publishedResults?.some(
      (row, index, list) =>
        row.day > context.day ||
        (index > 0 && list[index - 1].day > row.day) ||
        list.findIndex(({ id }) => id === row.id) !== index ||
        [
          ...row.actorIds,
          ...row.targetIds,
          ...(row.holderIds ?? []),
          ...(row.lastPlaceId ? [row.lastPlaceId] : []),
        ].some((id) => !ids.has(id))
    ) ||
    context.actor.events.some((event) => event.day > context.day) ||
    context.actor.memories.some((memory) => memory.day > context.day) ||
    context.actor.canonicalConversation?.some((entry) => entry.day > context.day) ||
    (context.actor.ownPacts !== undefined &&
      (context.alliance ||
        context.actor.ownPacts.some(
          ({ partnerId }) =>
            partnerId === context.actor.id || !context.activeIds.includes(partnerId)
        ))) ||
    (context.actor.incomingTopic &&
      (context.alliance ||
        context.actor.incomingTopic.day > context.day ||
        [context.actor.incomingTopic.subjectId, context.actor.incomingTopic.sourceId].some(
          (id) => id !== undefined && !ids.has(id)
        ))) ||
    (context.alliance &&
      (input.kind !== 'chat' ||
        context.alliance.memberIds.length < 2 ||
        new Set(context.alliance.memberIds).size !== context.alliance.memberIds.length ||
        !context.alliance.memberIds.includes(context.humanId) ||
        !context.alliance.memberIds.includes(context.actor.id) ||
        context.alliance.memberIds.some((id) => !context.activeIds.includes(id)) ||
        !context.actor.sharedAlliances?.some(
          (group) =>
            group.id === context.alliance!.id &&
            group.kind === 'GROUP' &&
            ['ACTIVE', 'PROBATIONARY', 'FRACTURED'].includes(group.status) &&
            context.alliance!.memberIds.every((id) => group.memberIds.includes(id))
        ))) ||
    (context.actor.ownNominationPlan !== undefined && context.actor.id !== context.lohId)
  )
    return null
  return input as unknown as LiveSeasonChatRequest
}

/** Preserve the exact game revision while selecting evidence that fits the local wire contract. */
export function prepareLiveSeasonChatRequest(
  request: LiveSeasonChatRequest
): LiveSeasonChatRequest | null {
  const encoder = new TextEncoder()
  const fits = (value: LiveSeasonChatRequest) => {
    const json = JSON.stringify(value)
    return (
      encoder.encode(json).length <= LIVE_SEASON_TEST_POLICY.maxRequestBytes &&
      Boolean(parseLiveSeasonChatRequest(JSON.parse(json)))
    )
  }
  if (fits(request)) return request

  const { context } = request
  // Older direct callers may use the complete actor projection as their revision.
  // Keep their exact comparison even when an informational row is omitted below.
  const socialRevision = context.socialRevision ?? JSON.stringify(context.actor)
  const { actor: fullActor, moves } = context
  const currentAlliance =
    context.alliance &&
    fullActor.sharedAlliances?.find((group) => group.id === context.alliance?.id)
  const actor: LiveSeasonContext['actor'] = {
    id: fullActor.id,
    allies: [],
    relationships: [],
    beliefs: [],
    promises: [],
    events: [],
    memories: [],
    ...(currentAlliance ? { sharedAlliances: [currentAlliance] } : {}),
  }
  const safeMoves =
    moves &&
    (validMoveProjection(moves)
      ? moves
      : {
          social: {},
          alliances: {},
          incoming: {},
          pact: false,
          found: false,
          voteTargets: [],
          investigationContacts: [],
          reportContacts: [],
        })
  const repaired = { ...request, context: { ...context, socialRevision, actor, moves: safeMoves } }
  if (!fits(repaired)) return null

  for (const key of [
    'incomingTopic',
    'ownPacts',
    'ownNominationPlan',
    'listenerDisclosure',
  ] as const) {
    Object.assign(actor, { [key]: fullActor[key] })
    if (!fits(repaired)) delete actor[key]
  }
  const evidenceKeys = [
    'incomingOffers',
    'allianceOffers',
    'sharedAlliances',
    'namedInvitationGroups',
    'events',
    'objectives',
    'relationships',
    'allies',
    'canonicalConversation',
    'promises',
    'boundaries',
    'tasks',
    'memories',
    'beliefs',
  ] as const
  for (const key of evidenceKeys) {
    const rows = fullActor[key]
    if (!rows) continue
    const descending = key === 'canonicalConversation' || key === 'events'
    for (const row of descending ? [...rows].reverse() : rows) {
      if (key === 'sharedAlliances' && row === currentAlliance) continue
      const current = actor[key] ?? []
      Object.assign(actor, { [key]: descending ? [row, ...current] : [...current, row] })
      if (!fits(repaired)) Object.assign(actor, { [key]: current })
    }
  }
  return repaired
}

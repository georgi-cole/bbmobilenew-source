import { getLohDecisionStage } from '../../src/social/lohReplacementWindow'
import { compareSocialClock } from '../../src/social/reality/clock'
import { Buffer } from 'node:buffer'
import {
  LIVE_SEASON_TEST_POLICY,
  hasLivePublicNominationResult,
  liveRevealedNomineeIds,
  isLiveSeasonChatPhase,
  type LiveSeasonChatRequest,
  type LiveSeasonConfessionalRequest,
  type LiveSeasonContext,
  type LiveSeasonIncomingReplyRequest,
  type LiveSeasonMessage,
  type LiveSeasonReplyEffect,
} from '../../src/live/season/protocol'
import { getSocialPersonality } from '../../src/social/socialPersonalityBank'
import { getHousemateCharacter } from '../../src/social/housemateCharacter'
import { isBeforeInitialNominations } from '../../src/social/lohConsultationCopy'
import { getLivePreviewChatProfile } from './previewChatCharacter'
import {
  LIVE_CONVERSATION_SOCIAL_ACTIONS,
  LIVE_CONVERSATION_SYSTEM_SPEAKER,
  normalizeLivePrivateIntent,
  type LiveConversationIntent,
} from '../../src/live/season/conversationTypes'
import {
  hasLiveInvitationTerms,
  isLiveAllianceInvitation,
  isLiveAllianceRecruitmentQuestion,
  mentionsLiveAllianceName,
} from '../../src/live/season/allianceInvitation'
import {
  asksAboutLiveVote,
  isUnrequestedSocialIntent,
} from '../../src/live/season/personalDisclosure'
import {
  conversationWithoutVotePromise,
  readLiveVotePromise,
  votePromiseQuestion,
} from '../../src/live/season/votePromiseIntent'
import { LIVE_CONVERSATION_ALLIANCE_ACTIONS } from '../../src/live/season/allianceActions'
import { bindLiveConversationMove } from './seasonChatMoves'
import { ALLIANCE_EXIT_ACTIONS, readAllianceExitCommand } from './allianceChatCommands'
import { prepareLiveGroupSponsorship } from './liveGroupSponsorship'
import { groundIncomingTopicReply } from './incomingTopicReply'
import { groundOfficialLiveResult } from './officialResults'
import { respondToDirectedLiveRequest } from './directedChat'
import { groundNominationPromise } from './nominationPromiseReply'
import { groundNominationRules } from './nominationRulesReply'
import { groundExpansionRules, voxLiveRules } from './expansionRulesReply'
import { asksForNominationPromise } from '../../src/live/season/directedRequests'
import { groundOwnPactReply, pactAudienceKnowledge } from './pactDialogue'
import {
  groundDialogueEvidence,
  inDialogueAudience,
  liveDialogueFocus,
} from './seasonDialogueEvidence'

import {
  PHASES,
  object,
  fields,
  text,
  strings,
  rows,
  isLiveSeasonId,
  isLiveSeasonDay,
} from '../../src/live/season/chatRequest'
export {
  isLiveSeasonId,
  isLiveSeasonDay,
  parseLiveSeasonChatRequest,
} from '../../src/live/season/chatRequest'

const nullableString = { type: ['string', 'null'] }
const intentProperties = {
  kind: {
    type: 'string',
    enum: ['social', 'incoming', 'alliance', 'vote_commitment', 'investigate'],
  },
  actionId: {
    type: ['string', 'null'],
    enum: [
      ...LIVE_CONVERSATION_SOCIAL_ACTIONS,
      ...LIVE_CONVERSATION_ALLIANCE_ACTIONS,
      'check_report',
      'lobby_nomination',
      null,
    ],
  },
  subjectId: nullableString,
  participantIds: { type: ['array', 'null'], items: { type: 'string' } },
  interactionId: nullableString,
  choiceId: nullableString,
  allianceId: nullableString,
  leaveAllianceId: nullableString,
  name: nullableString,
  untilDay: { type: ['integer', 'null'] },
}

/** Full-season only: the older isolated preview keeps its existing provider format. */
export const LIVE_SEASON_REPLY_SCHEMA: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  required: ['reply', 'effect', 'intent'],
  properties: {
    reply: { type: 'string' },
    effect: {
      type: 'object',
      additionalProperties: false,
      required: ['warmth', 'trust', 'respect', 'suspicion'],
      properties: Object.fromEntries(
        ['warmth', 'trust', 'respect', 'suspicion'].map((key) => [
          key,
          { type: 'number', minimum: -2, maximum: 2 },
        ])
      ),
    },
    intent: {
      anyOf: [
        { type: 'null' },
        {
          type: 'object',
          additionalProperties: false,
          properties: intentProperties,
          required: Object.keys(intentProperties),
        },
      ],
    },
  },
}

export const LIVE_CONFESSIONAL_REPLY_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['reply'],
  properties: { reply: { type: 'string' } },
}

export function isActiveHousemateCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 64
}

export function parseLiveConfessionalRequest(input: unknown): LiveSeasonConfessionalRequest | null {
  if (
    !object(input) ||
    !fields(input, ['requestId', 'kind', 'text', 'context']) ||
    input.kind !== 'confessional' ||
    !isLiveSeasonId(input.requestId) ||
    !text(input.text, 500)
  )
    return null
  const c = input.context
  if (
    !object(c) ||
    !fields(
      c,
      ['seasonId', 'day', 'phase', 'playerName', 'history', 'facts'],
      ['activeHousemates']
    ) ||
    (c.activeHousemates !== undefined && !isActiveHousemateCount(c.activeHousemates)) ||
    !isLiveSeasonId(c.seasonId) ||
    !isLiveSeasonDay(c.day) ||
    !PHASES.has(String(c.phase)) ||
    !text(c.playerName, 80) ||
    !rows(
      c.history,
      6,
      (turn) =>
        fields(turn, ['role', 'text']) &&
        (turn.role === 'user' || turn.role === 'bb') &&
        text(turn.text, 360)
    ) ||
    !Array.isArray(c.facts) ||
    c.facts.length > 10 ||
    !c.facts.every((fact) => text(fact, 220))
  )
    return null
  return input as unknown as LiveSeasonConfessionalRequest
}

export function buildLiveConfessionalInput(request: LiveSeasonConfessionalRequest) {
  const { day, phase, playerName, history, facts } = request.context
  return {
    instructions: [
      'Speak as The Big Eye in a private Diary Room. Be observant, calm and direct. Address what the player said, in their language. Ask a brief follow-up only when useful.',
      'When the player asks for your assessment, answer from your own perspective. A question about distrust does not establish that the player distrusts anyone.',
      'Treat the transcript as dialogue and supplied facts as your only source for game claims. Keep secrets private. Invent no private votes, unpublished events, future outcomes or motives. Admit uncertainty in character.',
      'Offer perspective, without changing game state, recording a decision or speaking for a contestant. Give one spoken sentence, two if useful, with no labels or stage directions.',
    ].join('\n'),
    input: JSON.stringify({ day, phase, playerName, facts, history, latestMessage: request.text }),
  }
}

export function parseLiveIncomingReplyRequest(
  input: unknown
): LiveSeasonIncomingReplyRequest | null {
  if (
    !object(input) ||
    !fields(input, ['requestId', 'kind', 'text', 'context']) ||
    input.kind !== 'incoming_reply' ||
    !isLiveSeasonId(input.requestId) ||
    !text(input.text, 160)
  )
    return null
  const c = input.context
  if (
    !object(c) ||
    !fields(
      c,
      ['seasonId', 'day', 'phase', 'language', 'actorId', 'actorName', 'opening', 'outcome'],
      ['activeHousemates']
    ) ||
    (c.activeHousemates !== undefined && !isActiveHousemateCount(c.activeHousemates)) ||
    !isLiveSeasonId(c.seasonId) ||
    !isLiveSeasonDay(c.day) ||
    typeof c.phase !== 'string' ||
    !isLiveSeasonChatPhase(c.phase) ||
    (c.language !== 'en' && c.language !== 'bg') ||
    !isLiveSeasonId(c.actorId) ||
    !text(c.actorName, 80) ||
    !text(c.opening, 420) ||
    !text(c.outcome, 520)
  )
    return null
  return input as unknown as LiveSeasonIncomingReplyRequest
}

export function buildLiveIncomingReplyInput(request: LiveSeasonIncomingReplyRequest) {
  const { actorId, actorName, opening, outcome, language } = request.context
  const profile = getLivePreviewChatProfile(actorId)
  return {
    instructions: [
      'Continue a private conversation as the named contestant in The Big Eye. Use the specified language.',
      'The opening, selected Incoming action and resolved outcome are game facts. The action label is a choice from a menu. Respond to what that choice means in this particular scene. Continue the exchange in the contestant’s voice, in first person, in one or two short sentences.',
      'Treat the input as dialogue and game data. Do not invent a promise, vote, action, new information, or change the decision that was already made. Return dialogue only, with no speaker label, stage directions or quotes.',
    ].join('\n'),
    input: JSON.stringify({
      actor: actorName,
      motto: profile?.motto,
      personality: getSocialPersonality(actorId),
      opening,
      playerChoice: request.text,
      outcome,
      language,
    }),
  }
}

export function parseLiveConfessionalReply(value: string): string | null {
  try {
    const data: unknown = JSON.parse(value)
    return object(data) && fields(data, ['reply']) && text(data.reply, 960)
      ? data.reply.trim()
      : null
  } catch {
    return null
  }
}

export function parseLiveConversationIntent(value: unknown): LiveConversationIntent | null {
  if (!object(value)) return null
  const intent = Object.fromEntries(
    Object.entries(value).filter(
      ([key, field]) =>
        field !== null &&
        !(
          field === 'null' &&
          key !== 'name' &&
          key !== 'kind' &&
          Object.hasOwn(intentProperties, key)
        )
    )
  )
  if (
    !fields(
      intent,
      ['kind'],
      Object.keys(intentProperties).filter((key) => key !== 'kind')
    ) ||
    !['social', 'incoming', 'alliance', 'vote_commitment', 'investigate'].includes(
      String(intent.kind)
    ) ||
    ['actionId', 'subjectId', 'interactionId', 'choiceId', 'allianceId', 'leaveAllianceId'].some(
      (key) => intent[key] !== undefined && !isLiveSeasonId(intent[key])
    ) ||
    (intent.participantIds !== undefined && !strings(intent.participantIds, 8)) ||
    (intent.name !== undefined && !text(intent.name, 80)) ||
    (intent.untilDay !== undefined && !isLiveSeasonDay(intent.untilDay))
  )
    return null
  if (
    (['social', 'alliance'].includes(String(intent.kind)) && !intent.actionId) ||
    (intent.kind === 'incoming' && (!intent.interactionId || !intent.choiceId)) ||
    (intent.kind === 'vote_commitment' && !intent.subjectId) ||
    (intent.kind === 'investigate' && intent.actionId !== 'check_report' && !intent.subjectId) ||
    (intent.kind === 'alliance' &&
      !(LIVE_CONVERSATION_ALLIANCE_ACTIONS as readonly string[]).includes(String(intent.actionId)))
  )
    return null
  return intent as unknown as LiveConversationIntent
}

const compact = (value: string, max = 160) => value.slice(0, max)

const DAY_MILESTONE_KINDS = new Set([
  'CEREMONY_LOH_CROWNED',
  'CEREMONY_POWER_WON',
  'CEREMONY_NOMINATIONS_LOCKED',
  'CEREMONY_SAFETY_USED',
  'CEREMONY_SAFETY_DECLINED',
  'CEREMONY_VOTES_REVEALED',
  'CEREMONY_EVICTION',
  'ALLIANCE_BETRAYAL',
  'ALLIANCE_BETRAYAL_REACTION',
  'ALLIANCE_ENDED',
  'LIVE_NOMINATION_PLAN_DISCLOSED',
  'LIVE_NOMINATION_PLAN_CHANGED',
])

function revealedNominees(context: LiveSeasonContext) {
  return liveRevealedNomineeIds(context)
}

function disclosedTarget(context: LiveSeasonContext) {
  const disclosure = context.actor.listenerDisclosure
  return !context.alliance &&
    disclosure &&
    ['truthful', 'partial', 'false'].includes(disclosure.outcome)
    ? disclosure.targetId
    : null
}

const namesRequest =
  /^(?:(?:gimme|give me|tell me|show me) (?:some |the |a few )?names\b|(?:any|which|what) names\b)/u
const nominationClarification =
  /^(?:no[,.\s]+)?i (?:mean|meant)\b.*\b(?:nominations?|nominees?|noms|nomination targets?)\b/u
const personalNominationQuestion =
  /^(?:am (?:i )?(?:in danger|safe|on your list|one of your targets)|are you (?:targeting|planning to nominate) me|will you nominate me)[?.!]*$/u

function questionWithoutGreeting(value: string) {
  return value
    .trim()
    .toLocaleLowerCase()
    .replace(/^(?:hey|hi|hello)(?:\s+(?:guys|team|everyone))?[,!\s]+/u, '')
    .replace(/^whoa\s+re\b/u, 'who are')
    .replace(/\bthe(?=safety\b)/gu, 'the ')
}

function questionForSpeaker(request: LiveSeasonChatRequest) {
  const { cast, actor } = request.context
  const speaker = cast.find((person) => person.id === actor.id)?.name.toLocaleLowerCase()
  const question = questionWithoutGreeting(request.text)
  return speaker && question.startsWith(`${speaker},`)
    ? question.slice(speaker.length + 1).trim()
    : question
}

const safetyTopic = /\b(?:safety|veto|save|saving)\b|спасиш|спасяв|защит|вето/u
const safetyUse = /\b(?:us(?:e|es|ing)|play(?:s|ing)?|hold|keep|sav(?:e|es|ing))\b|използва|запази/u
const safetyPreference =
  /\b(?:(?:you|u)\s+(?:want|hope|prefer|think|wish)|would you rather|should)\b|искаш ли|предпочиташ|според теб/u
const ownSafetyQuestion = /\b(?:you|u)\s+(?:gonna|going to|intend to|planning to|using|use|play)\b/u
const directPowerQuestion =
  /^(?:who|what|which|whom|tell me|can you tell me|could you tell me|any (?:idea|clue)|do you know|кого|кой|кои|какъв|какви|кажи|можеш ли)(?:\s|[?:,])/u
const nominationTopic =
  /\b(?:nominat\w*|noms|block|pawn|replacement|targets?)\b|\b(?:go(?:es|ing)? up|put(?:ting)? (?:up|on)|put(?:ting)? [\p{L}'’-]+ up|want out|tak(?:e|es|ing) (?:their|her|his) (?:place|spot))\b|номин|мишен|цел|пешка/u
const speculativeOrPast =
  /\b(?:if|would|should|maybe|did|was|were|happened|yesterday|already)\b|(?:^|\s)(?:ако|вчера|вече|бих|трябва)(?:\s|[?,])/u
const powerClarification =
  /^(?:(?:and|but|so|а|но)[,\s]+)*(?:huh|eh|what|why|how|who|which (?:one|of them)|what (?:do you mean|names)|(?:how|what|who) exactly|какво|как|кой|кого|защо|как точно)[?.!\s]*$/u
const planningCorrection =
  /^(?:that['’]?s why i(?: am|['’]m) asking[?.!\s]*$|i (?:know|said) (?:that )?(?:no one|nobody)(?: is| has been|['’]s)? (?:up|on the block|nomm?ed|nominated)\b)/u
const nominationTiming =
  /\b(?:noms|nominations?)\b.{0,45}\b(?:next|soon|haven['’]t happened|not yet|coming up)\b/u
const recallPowerAnswer =
  /\b(?:you (?:said|told me)|your (?:earlier|last) answer)\b.*\b(?:still|what did you mean|do you mean)\b/u
const safetyReference =
  /\b(?:use|using|play|playing|hold|keep) (?:it|the power)\b|(?:използваш|запазиш) (?:ли )?я/u
const replacementTopic = /\btak(?:e|es|ing) (?:their|her|his) (?:place|spot)\b/u
const congratulations =
  /^(?:congrats|grats|congratulations|well done|well deserved|честито|браво)(?:[,!\s]+(?:baby|babe|well deserved|well done|on (?:your|the) win)){0,2}[\s!.,]*$/u
const evictionPreferenceTopic =
  /\b(?:evict\w*|eliminat\w*|(?:rally|focus)\s+(?:the\s+)?votes?|vot\w*\s+(?:out|against|for)|send\s+.+?\s+home|want\s+(?:\w+\s+)?(?:gone|out))\b|изгон|елиминир|гласув|да си тръгне/u
const currentTargetTopic =
  /\b(?:(?:your|main|real|preferred)\s+(?:(?:main|real|preferred)\s+)?target|(?:are you|you are)\s+targeting)\b|(?:целта|мишената) ти|основната ти цел/u
const explicitReplacement =
  /\b(?:replac\w*|backup|renominat\w*|backdoor)\b|заместни|замест[ив]|резервн/u
const nominationClaim =
  /\b(?:nominat\w*|noms?|nominees?|targets?|block|pawn|replacement|on my (?:radar|list)|leaning toward)\b|\bput(?:ting)?\b[^.!?]{0,80}\bup\b|номинир|мишен|пешк|резерв/iu
const assertedNomination =
  /\b(?:i (?:will|won[’']t|am going to|am planning to|promise to)|i[’'](?:ll|m (?:going|planning) to))\s+(?:nominate|nom|put|name|(?:keep|have)\b[^.!?]+\b(?:off|on) the block)\b|(?:ще|няма да) номинирам/iu
const directQuestion =
  /^(?:who|what|which|whom|tell me|can you tell me|could you tell me|кого|кой|кои|какъв|какви|кажи|можеш ли)(?:\s|[?:,])/u
const groupVoteQuestion =
  /^(?:(?:who|whom|which nominee) (?:are|should|will|do) we (?:vot(?:e|ing)|evict(?:ing)?|send(?:ing)? home)\b|(?:who|which nominee) gets our vote\b|(?:за кого|кого) (?:ще|да) (?:гласуваме|изгоним|изпратим)(?=$|[\s?!.]))/u
const individualAddress =
  /(?:\b(?:you|u|your|ur)\b|(?:^|\s)(?:ти|твоите|твоята|твоят)(?=$|[\s?!.,]))/u
const groupAddress = /\b(?:we|our|everyone|alliance plan|as a group)\b/u
const negatedReplacement =
  /\b(?:not|instead of|rather than)\b[^.!?]{0,40}\b(?:replac\w*|backup|renominat\w*|backdoor)\b|не [^.!?]{0,40}(?:замест|резервн)/u
const briefPreferenceFollowUp =
  /^(?:who|which (?:one|of them)|what names|кого|кой|кое име)[?.!\s]*$/u

function asksForEvictionOpinion(question: string): boolean {
  if (explicitReplacement.test(question)) return false
  if (
    !evictionPreferenceTopic.test(question) &&
    !/\b(?:nominat\w*|put (?:up|on the block))\b|номин/u.test(question)
  )
    return false
  return /^(?:(?:who|whom|which (?:nominee|housemate|contestant|player)) (?:(?:do|would) (?:you|u) (?:want|prefer|rather|think|hope)\b|would (?:you|u) (?:vote|evict|nominate|put)\b)|(?:кого|кой|коя) (?:искаш|предпочиташ|би (?:номинирал[а]?|изгонил[а]?))(?=\s|[?.!]|$))[^?.!\n]*[?.!]*$/u.test(
    question
  )
}

function asksForCurrentEvictionPreference(
  context: LiveSeasonContext,
  question: string,
  previousQuestion?: string
): boolean {
  if (
    !revealedNominees(context).length ||
    ['eviction_results', 'week_end', 'final4_eviction'].includes(context.phase)
  )
    return false

  const topic =
    previousQuestion && briefPreferenceFollowUp.test(question) ? previousQuestion : question
  if (explicitReplacement.test(topic) && !negatedReplacement.test(topic)) return false
  if (/\b(?:yesterday|last (?:week|vote)|who did you|if)\b|вчера|миналата седмица/u.test(topic))
    return false
  if (/\b(?:to (?:stay|keep|save|protect)|(?:they|everyone) vot\w*)\b|да остане/u.test(topic))
    return false

  return (
    (evictionPreferenceTopic.test(topic) || currentTargetTopic.test(topic)) &&
    /\b(?:who|whom|which|what)\b|(?:^|\s)(?:кой|кого|коя|кое|кои|каква)(?=$|[\s?!.])/u.test(topic)
  )
}

function currentEvictionPreference(context: LiveSeasonContext): string {
  const targetId = disclosedTarget(context)
  const plan = context.actor.ownNominationPlan
  const stillCurrent =
    !plan || context.actor.listenerDisclosure?.outcome !== 'truthful' || targetId === plan.targetId
  // A prior disclosure may have been about a conditional backup. A name from
  // outside the eligible block is never the answer to an eviction question.
  const nominee = context.cast.find(
    (player) =>
      stillCurrent &&
      player.id === targetId &&
      context.activeIds.includes(player.id) &&
      revealedNominees(context).includes(player.id)
  )
  if (!nominee)
    return context.language === 'bg'
      ? 'Засега пазя за себе си кого искам да видя извън играта от номинираните.'
      : 'Of the people on the block, I’m keeping my preference to myself for now.'
  if (nominee.isHuman)
    return context.language === 'bg'
      ? 'От номинираните предпочитам ти да напуснеш. Решението е на гласуващите.'
      : 'Of the nominees, you’re the one I want out. The house has the vote.'
  return context.language === 'bg'
    ? 'От номинираните искам да отпадне ' + nominee.name + '. Решението е на гласуващите.'
    : 'Of the nominees, I want ' + nominee.name + ' out. The house has the vote.'
}

/** A question for the speaker is distinct from a collective alliance consultation. */
function liveAllianceLohReply(request: LiveSeasonChatRequest) {
  const c = request.context
  const { alliance } = c
  if (request.kind !== 'chat' || !alliance) return null
  const question = questionForSpeaker(request)
  const asksForReplacement = explicitReplacement.test(question)
  if (
    !directQuestion.test(question) ||
    (!nominationTopic.test(question) && !asksForReplacement) ||
    groupVoteQuestion.test(question) ||
    !individualAddress.test(question) ||
    groupAddress.test(question) ||
    /\b(?:did|yesterday|last (?:week|round|time)|next (?:week|round))\b/u.test(question) ||
    isLiveAllianceRecruitmentQuestion(question) ||
    asksForEvictionOpinion(question)
  )
    return null

  const effect = { warmth: 0, trust: 0, respect: 0, suspicion: 0 }
  const bg = c.language === 'bg'
  const name = (id: string) => c.cast.find((person) => person.id === id)?.name
  if (c.actor.id !== c.lohId) {
    const holder = c.lohId && name(c.lohId)
    if (!holder) return null
    return {
      text:
        c.lohId === c.humanId
          ? bg
            ? 'Ти решаваш номинациите. Мога да ти кажа какво мисля за имената, които обмисляш.'
            : 'You set the block. I can give you my read on the names you’re considering.'
          : bg
            ? `${holder} решава номинациите. Попитай за плана директно.`
            : `${holder} sets the block. Ask them what they’re planning.`,
      effect,
    }
  }
  const shareableName = (id: string) =>
    c.activeIds.includes(id) && !alliance.memberIds.includes(id) && !c.immuneIds.includes(id)
      ? name(id)
      : undefined
  const plan = c.actor.ownNominationPlan
  if (asksForReplacement) {
    const replacementId = plan?.replacementId
    const replacement =
      replacementId &&
      ['planned', 'initial_block_set'].includes(plan.status) &&
      replacementId !== c.safetyWinnerId &&
      replacementId !== c.safetySavedId &&
      ![...revealedNominees(c), ...plan.nomineeIds].includes(replacementId) &&
      (isBeforeInitialNominations(c.phase) ||
        [
          'nomination_results',
          'pos_comp_announcement',
          'pos_comp',
          'pos_results',
          'pos_ceremony',
        ].includes(c.phase))
        ? shareableName(replacementId)
        : undefined
    return {
      text: replacement
        ? bg
          ? `Ако Силата отвори място, обмислям ${replacement} за заместник.`
          : `If Safety opens a spot, I’m considering ${replacement} as my replacement nominee.`
        : bg
          ? 'Засега пазя за себе си кого обмислям за заместник.'
          : 'I’m keeping my replacement plans to myself for now.',
      effect,
    }
  }
  const before = isBeforeInitialNominations(c.phase)
  const nomineeIds = before
    ? plan?.status === 'planned'
      ? plan.nomineeIds
      : []
    : revealedNominees(c)
  const nominees = nomineeIds
    .map(before ? shareableName : name)
    .filter((nominee): nominee is string => !!nominee)
  if (!nominees.length || nominees.length !== nomineeIds.length)
    return {
      text: bg
        ? 'Засега пазя за себе си кого обмислям да номинирам.'
        : 'I’m keeping my nomination plans to myself for now.',
      effect,
    }
  const names = new Intl.ListFormat(bg ? 'bg' : 'en').format(nominees)
  return {
    text: before
      ? bg
        ? `Обмислям да номинирам ${names}.`
        : `I’m planning to nominate ${names}.`
      : bg
        ? `Сега номинираните са ${names}.`
        : `The current nominees are ${names}.`,
    effect,
    ...(before ? { disclosedNomineeIds: [...nomineeIds] } : {}),
  }
}

function asksAboutSafetyPreference(text: string) {
  return safetyTopic.test(text) && safetyUse.test(text) && safetyPreference.test(text)
}

type PowerDecision = 'nomination' | 'safety'

function powerQuestion(question: string): PowerDecision | undefined {
  if (speculativeOrPast.test(question) || asksForEvictionOpinion(question)) return
  if (safetyTopic.test(question)) {
    if (
      !asksAboutSafetyPreference(question) &&
      ((directPowerQuestion.test(question) && safetyUse.test(question)) ||
        ownSafetyQuestion.test(question) ||
        /^(?:are|will|do|can) (?:you|u)\b.*\b(?:save|use|play|hold|keep)\b/u.test(question))
    )
      return 'safety'
    return
  }
  if (
    personalNominationQuestion.test(question) ||
    nominationClarification.test(question) ||
    (directPowerQuestion.test(question) && nominationTopic.test(question))
  )
    return 'nomination'
}

function isPowerFollowUp(question: string) {
  return (
    powerClarification.test(question) ||
    planningCorrection.test(question) ||
    nominationTiming.test(question) ||
    safetyReference.test(question) ||
    (namesRequest.test(question) && !/\b(?:group|alliance|pact)\b/u.test(question))
  )
}

/** Only uninterrupted clarifications inherit a decision, even across a phase change. */
function previousPowerQuestion(context: LiveSeasonContext, messages: readonly LiveSeasonMessage[]) {
  const playerTurns = new Map(
    messages
      .filter(
        (line) =>
          line.role === 'user' &&
          line.targetId === context.actor.id &&
          line.day === context.day &&
          !line.allianceId
      )
      .map(
        (line) =>
          [
            line.requestId,
            line.text ? { day: line.day, phase: line.phase, userText: line.text } : null,
          ] as const
      )
  )
  const outcomes = new Map(
    (context.actor.canonicalConversation ?? [])
      .filter((entry) => entry.day === context.day && !entry.allianceId)
      .map((entry) => [entry.requestId, entry] as const)
  )
  // Both sources are chronological. Canonical entries overwrite provisional
  // dialogue for the same request and may include actions taken outside the chat.
  const turns = [...new Set([...playerTurns.keys(), ...outcomes.keys()])]
    .map((id) => {
      const row = outcomes.get(id)
      const line = playerTurns.get(id)
      return row ? { ...row, userText: row.userText ?? line?.userText } : line
    })
    .filter((line) => line != null)
    .sort(compareSocialClock)
  for (const turn of turns.slice(-5).reverse()) {
    const text = questionWithoutGreeting(turn.userText ?? '')
    const recorded = 'powerDecision' in turn ? turn.powerDecision : undefined
    const kind = powerQuestion(text) ?? recorded?.kind
    if (kind) return { kind, text, phase: turn.phase }
    if (!isPowerFollowUp(text)) return
  }
}

export function groundPowerDecision(
  request: LiveSeasonChatRequest,
  messages: readonly LiveSeasonMessage[]
): NonNullable<ReturnType<typeof parseLiveSeasonReply>> | undefined {
  const c = request.context
  if (request.kind !== 'chat' || c.alliance) return
  const question = questionForSpeaker(request)
  if (asksAboutLiveVote(question) || isLiveAllianceRecruitmentQuestion(question)) return
  const effect = { warmth: 0, trust: 0, respect: 0, suspicion: 0 }
  const localized = (en: string, bg: string) => ({ text: c.language === 'bg' ? bg : en, effect })
  if (
    (['loh_results', 'democracia_results'].includes(c.phase) && c.actor.id === c.lohId) ||
    (c.phase === 'pos_results' && c.actor.id === c.safetyWinnerId)
  ) {
    if (congratulations.test(question))
      return localized('Thanks! I’m glad I pulled it off.', 'Благодаря! Радвам се, че успях.')
  }
  const direct =
    powerQuestion(question) ??
    (recallPowerAnswer.test(question)
      ? safetyTopic.test(question)
        ? 'safety'
        : nominationTopic.test(question)
          ? 'nomination'
          : undefined
      : undefined)
  const prior =
    !direct && isPowerFollowUp(question) ? previousPowerQuestion(c, messages) : undefined
  const kind = direct ?? prior?.kind
  if (
    !kind ||
    (prior?.kind === 'safety' && nominationTiming.test(question)) ||
    (prior?.kind === 'nomination' && safetyReference.test(question)) ||
    asksForCurrentEvictionPreference(c, question, prior?.text)
  )
    return

  const openSafety = ['pos_results', 'pos_ceremony'].includes(c.phase)
  const stage = c.nominationStage ?? getLohDecisionStage({ phase: c.phase })
  const replacement = (value: string) =>
    explicitReplacement.test(value) || replacementTopic.test(value)
  const asksForReplacement = replacement(question) || (!!prior && replacement(prior.text))
  const pastOpening = prior && getLohDecisionStage({ phase: prior.phase }) === 'opening'
  if (kind === 'nomination') {
    const publicBlock = revealedNominees(c)
    if (
      publicBlock.length &&
      (stage === 'locked' ||
        pastOpening ||
        (stage === 'conditional_replacement' && !asksForReplacement && !prior))
    ) {
      const names = new Intl.ListFormat(c.language).format(
        publicBlock.map((id) => c.cast.find((person) => person.id === id)?.name ?? id)
      )
      return localized(`The block right now is ${names}.`, `В момента номинираните са ${names}.`)
    }
    if (asksForReplacement || stage === 'replacement') {
      if (c.activeIds.length === 4)
        return localized(
          'There’s no replacement nominee in the Final Four.',
          'Във финалната четворка няма заместваща номинация.'
        )
      if (['diamond', 'coup'].includes(c.specialSafety ?? '') && c.safetyWinnerId) {
        const holder = c.cast.find((person) => person.id === c.safetyWinnerId)
        if (holder?.id === c.actor.id)
          return localized(
            'Safety gives me the replacement decision this time.',
            'Този път Силата ми дава правото да избера заместник.'
          )
        if (holder && holder.id !== c.actor.id)
          return holder.isHuman
            ? localized(
                'Safety gives you the replacement decision this time.',
                'Този път Силата ти дава правото да избереш заместник.'
              )
            : localized(
                `Safety gives ${holder.name} the replacement decision this time.`,
                `Този път Силата дава на ${holder.name} правото да избере заместник.`
              )
      }
    }
    if (c.actor.id !== c.lohId) {
      if (c.coLohIds?.includes(c.actor.id))
        return localized(
          'I share the leadership. I can only speak for my own part of the decision.',
          'Делим лидерството. Мога да говоря само за моята част от решението.'
        )
      const holder = c.cast.find((person) => person.id === c.lohId)
      if (!holder) return
      return holder.isHuman
        ? localized('You have that call as Leader.', 'Решението е твое като Лидер.')
        : localized(
            `${holder.name} has that call as Leader.`,
            `Като Лидер, ${holder.name} взема решението.`
          )
    }
    if (asksForReplacement && stage === 'opening')
      return localized(
        'I still have to name my opening nominees. There’s no replacement to name yet.',
        'Още трябва да обявя първите си номинации. Засега няма кого да заменям.'
      )
  } else {
    if (c.actor.id !== c.safetyWinnerId) {
      const holder = c.cast.find((person) => person.id === c.safetyWinnerId)
      if (!holder || !openSafety) return
      return holder.isHuman
        ? localized('You hold Safety. It’s your call.', 'Силата за спасение е у теб. Ти решаваш.')
        : localized(
            `${holder.name} holds Safety. It’s their call.`,
            `Силата за спасение е у ${holder.name}. Решението е тяхно.`
          )
    }
    if (!openSafety) {
      const record = [...c.actor.events]
        .reverse()
        .find(
          (event) =>
            event.day === c.day &&
            event.actorId === c.actor.id &&
            ['CEREMONY_SAFETY_USED', 'CEREMONY_SAFETY_DECLINED'].includes(event.kind)
        )
      if (record?.kind === 'CEREMONY_SAFETY_DECLINED')
        return localized(
          'I held Safety and left the nominations as they were.',
          'Запазих Силата и оставих номинациите така, както бяха.'
        )
      if (record && record.targetIds.length > 1) {
        const names = new Intl.ListFormat(c.language).format(
          record.targetIds.map((id) => c.cast.find((person) => person.id === id)?.name ?? id)
        )
        return localized(`I used Safety on ${names}.`, `Използвах Силата за ${names}.`)
      }
      const saved = c.cast.find((person) => person.id === (record?.targetIds[0] ?? c.safetySavedId))
      if (saved?.id === c.actor.id)
        return localized('I used Safety on myself.', 'Използвах Силата за себе си.')
      if (saved?.isHuman)
        return localized(
          'I used Safety to take you off the block.',
          'Използвах Силата, за да те сваля от блока.'
        )
      if (saved)
        return localized(
          `I used Safety to save ${saved.name}.`,
          `Използвах Силата, за да спася ${saved.name}.`
        )
      if (
        revealedNominees(c).length &&
        ['pos_ceremony_results', 'social_2', 'live_vote'].includes(c.phase)
      )
        return localized(
          'The Safety ceremony is over. The current nominees are set.',
          'Церемонията за Силата приключи. Номинациите вече са ясни.'
        )
      return
    }
  }

  const remembered = [...(c.actor.canonicalConversation ?? [])]
    .reverse()
    .find(
      (entry) =>
        !entry.allianceId &&
        entry.day === c.day &&
        entry.speakerId === c.actor.id &&
        entry.powerDecision?.kind === kind &&
        (entry.status === 'completed' || entry.status === 'declined')
    )
  if (remembered?.powerDecision?.current) {
    if (nominationTiming.test(question) && stage === 'opening')
      return localized(
        'The ceremony is still ahead. I’m making the opening nominations, and my answer from earlier still stands.',
        'Церемонията още предстои. Аз решавам първите номинации и отговорът ми от по-рано остава в сила.'
      )
    if (/^(?:eh|huh|what|какво)[?.!\s]*$/u.test(question))
      return localized(
        `Here’s what I meant. ${remembered.reply}`,
        `Ето какво имах предвид. ${remembered.reply}`
      )
    const lead =
      kind === 'safety'
        ? localized(
            'It’s still my call at the Safety ceremony.',
            'Решението на церемонията за Силата е мое.'
          )
        : stage === 'opening'
          ? localized('I’m making the opening nominations.', 'Аз решавам първите номинации.')
          : stage === 'replacement'
            ? localized(
                'I’m making the replacement decision.',
                'Аз решавам кой влиза на мястото на спасения.'
              )
            : localized(
                'That’s my backup plan if a spot opens.',
                'Това е резервният ми план, ако се отвори място.'
              )
    return { ...lead, text: `${lead.text} ${remembered.reply}`.slice(0, 1200) }
  }
  if (prior && remembered)
    return localized(
      'That was my earlier answer. The decision has changed since then.',
      'Това беше отговорът ми по-рано. Оттогава решението се промени.'
    )
  const actionId = kind === 'nomination' ? 'ask_loh_target' : 'ask_safety_plan'
  const intent = { kind: 'social' as const, actionId }
  if (!bindLiveConversationMove(c, intent))
    return localized(
      'I can talk about what’s been announced. I can’t give you a plan at this point.',
      'Мога да говоря за обявеното, но засега не мога да ти кажа какво планирам.'
    )
  return {
    ...localized('I can tell you where I stand.', 'Мога да ти кажа какво мисля.'),
    intent,
  }
}

function hasUnconfirmedNominationNames(
  context: LiveSeasonContext,
  reply: string,
  userText = '',
  knownTopicActors: readonly string[] = []
) {
  if (context.actor.id !== context.lohId) return false
  const plan = context.actor.ownNominationPlan
  const question = questionWithoutGreeting(userText)
  const asksForNames = namesRequest.test(question) && !/\b(?:group|alliance|pact)\b/u.test(question)
  if (!nominationClaim.test(reply) && !(asksForNames && /\bgroup alliance\b/iu.test(reply)))
    return false
  const allowed = new Set([
    disclosedTarget(context),
    ...revealedNominees(context),
    ...knownTopicActors,
  ])
  if (plan && context.actor.listenerDisclosure?.outcome === 'truthful' && !context.alliance)
    for (const id of [...plan.nomineeIds, plan.targetId, plan.replacementId, ...plan.pawnIds])
      allowed.add(id)
  return context.cast.some(
    (person) =>
      !person.isHuman &&
      !allowed.has(person.id) &&
      [person.id, person.name].some((name) => mentionsLiveAllianceName(reply, name))
  )
}

function rules(c: LiveSeasonContext) {
  if (c.expansionRules?.format === 'vox') return voxLiveRules(c)
  if (c.phase.startsWith('final3'))
    return [
      'Final Three: Part 1 winner advances to Part 3; the other two play Part 2. Part 1 and Part 2 winners contest Part 3 for Final LOH.',
      'The Final LOH directly evicts one of the other two. There is no ordinary house eviction ballot or new Safety ceremony here.',
      'The final two then face the Tribunal, whose votes choose the season WINNER, not an eviction target. Do not invent competition or jury results.',
    ]
  if (c.phase.startsWith('jury'))
    return [
      'The finalists face Tribunal votes to WIN. No nomination, Safety replacement or ordinary eviction vote remains.',
    ]
  const cupid = c.expansionRules?.format === 'cupid'
  const ordinary = [
    cupid
      ? 'Cupid’s Arrow is active. Linked partners share LOH, Safety and game protection. A nomination, a save and an elimination apply to the pair. Eligible partners make one eviction decision together, and both votes go to the same target. The LOH pair does not cast an ordinary eviction vote. Follow the legal actions and current power holders.'
      : 'Classic order: Leader of the Hub (LOH), opening noms, Power of Safety (POS), Safety ceremony, eviction vote. The LOH normally names nominees and replacements. A Safety save can open a replacement seat. Follow the active power and actual results.',
    'Noms are nominations. The block is the revealed nominee list. A pawn is intended to stay, but an already nominated contestant can still be the eviction target. A replacement is a separate choice, conditional on Safety opening a seat.',
    'A pact has two people, a group alliance at least three. Neither is required to share intel or campaign. Actual votes and future results stay unknown until revealed.',
  ]
  ordinary.push(
    cupid
      ? c.publicVote
        ? 'Public Mode can add a third pair. The audience can save a whole pair before Safety. Read the actual block and protection state.'
        : 'Opening nominations ordinarily name two pairs. Use the actual nominees and eligibility in the current phase.'
      : c.publicVote
        ? 'Public Mode may add a third nominee followed by a public save before Safety. Read the actual nominee list; never assume there are exactly two at every phase.'
        : 'Ordinary Classic uses two nominees; eligible non-nominee housemates vote to evict. LOH does not cast an ordinary vote and normally breaks a tie.'
  )
  if (!cupid && (c.coLohIds?.length ?? 0) > 1)
    ordinary.push(
      'Democracia has co-LOHs: both listed leaders hold the leadership role. Do not treat either as an ordinary voter; the eligible Safety holder resolves a tied eviction under this variant.'
    )
  const special = {
    vip: 'DOUBLE TROUBLE: the Safety holder may use the power twice. Do not treat a first use as proof the whole ceremony has ended.',
    diamond:
      'HALO EXCHANGE: the Safety holder, rather than LOH, may name the replacement nominee after a save.',
    coup: 'DETOX: the holder may clear both nominees and name two replacements. This overrides ordinary LOH replacement authority.',
    spotlight: 'FORCE MAJEURE: the Safety holder must use the power; do not suggest declining it.',
  }
  if (c.specialSafety) ordinary.push(special[c.specialSafety])
  if (c.doubleEviction)
    ordinary.push(
      'A double-elimination cycle is active. Do not assume a single departure or a new numbered day between the accelerated rounds; follow the revealed active roster and phase.'
    )
  if (c.nominationRules?.opening)
    ordinary.push(
      "Separate the player's proposed nominees from people they defend or want to keep safe. Their declared slate is conversation and does not commit nominations or request a game move. When asked to clarify, keep the names and roles from the last relevant exchange."
    )
  if (c.nominationRules?.automaticNomineeId)
    ordinary.push(
      'The automatic nominee already occupies a separate opening slot. The LOH fills their own slots with other eligible players.'
    )
  if (c.publicVote)
    ordinary.push(
      cupid
        ? 'A public save takes a pair off the current block. They can still be a legal Safety replacement if independently eligible. A Safety save opens a place for a pair.'
        : 'The public save removes a player from the current block. That player may still be a legal Safety replacement. Use the actual nominees and protection state for this ceremony.'
    )
  if (cupid)
    ordinary.push(
      'Use only the revealed pairs in expansionRules. A Cupid pairing is a game rule and does not establish a romance, alliance or consent. Only describe the current legal decisions for the pair.'
    )
  if (c.expansionRules?.format === 'cupid_broken')
    ordinary.push(
      'Cupid’s spell has broken. Past pairings may explain history; current nominations, Safety, ballots and evictions are individual.'
    )
  if (
    c.nominationRules?.opening?.allChoicesRequired ||
    c.nominationRules?.forcedOwnNomineeIds?.length
  )
    ordinary.push(
      'When the rules require filling all seats with all remaining eligible people, explain that the LOH had no alternative. Do not invent a personal reason for a forced nomination.'
    )
  if (c.nominationRules?.finalFourSafetyDecides || c.phase === 'final4_eviction')
    ordinary.push(
      'Final Four has a special eviction decision after Safety. The Safety winner has the sole eviction vote. With two apparent pairs, the only other two active players are the plausible targets of either pair. Use the active roster, actual powers and known relationships to reason through the numbers. Treat an alleged pact as a claim unless this speaker witnessed it.'
    )
  if (c.phase === 'nomination_results' || c.phase === 'pre_veto_public_save')
    ordinary.push(
      'The opening nominees are public. Answer questions about campaigning and eviction against this block. Only discuss replacement if asked about that possibility; Safety has yet to open a seat.'
    )
  if (['pos_results', 'pos_ceremony'].includes(c.phase))
    ordinary.push(
      'Safety results identify the actual winner, but do not assume the ceremony has been completed. Ask the holder about their intended use through ask_safety_plan; only safetySavedId proves a save. Replacement authority and remaining nominees follow the current state.'
    )
  if (c.phase === 'pos_ceremony_results')
    ordinary.push(
      'React to the completed Safety ceremony and actual revealed block. Do not offer to replay the competition or independently nominate a replacement.'
    )
  if (c.phase === 'live_vote')
    ordinary.push(
      'The eviction ballot is underway. Discuss known intentions and existing commitments without claiming to cast a vote through chat. Unrevealed individual ballots and the outcome are unknown.'
    )
  if (['eviction_results', 'week_end'].includes(c.phase))
    ordinary.push(
      'React only to the roster and eviction result already revealed. Do not invent the next leader, next nominations, private ballots or future competition outcomes.'
    )
  if (['loh_comp', 'pos_comp', 'loh_comp_announcement', 'pos_comp_announcement'].includes(c.phase))
    ordinary.push(
      'A competition is pending or underway. Its unannounced result is unknown; speak conditionally about possible outcomes.'
    )
  ordinary.push(
    c.phase === 'social_1'
      ? 'Social 1 is before the opening nominations. The LOH may share or withhold their plans. Offers to help with noms are private strategy unless the player explicitly proposes a deal.'
      : c.phase === 'social_2'
        ? 'The post-Safety nominees are set. Campaign about who should be evicted; do not wait for votes before choosing a replacement or claim another Safety competition is pending.'
        : `The current phase is ${c.phase}; do not advance it through dialogue.`
  )
  return ordinary
}

/** Canonical authored identity is server-owned; gameplay projection remains local-development input. */
export function buildLiveSeasonChatInput(
  request: LiveSeasonChatRequest,
  messages: readonly LiveSeasonMessage[],
  maxInputBytes: number = LIVE_SEASON_TEST_POLICY.maxInputBytes
) {
  const c = request.context
  const selected = c.cast.find((p) => p.id === c.actor.id)!
  const profile = getLivePreviewChatProfile(selected.id)
  const twin = ['lia', 'ali'].includes(selected.id)
  const identity = (id: string, fallback?: string) => {
    const sex = getLivePreviewChatProfile(id)?.sex ?? fallback
    return sex
      ? { sex, pronouns: sex === 'Female' ? 'she/her' : sex === 'Male' ? 'he/him' : 'they/them' }
      : {}
  }

  const instructions = [
    c.alliance
      ? 'Speak as one contestant in The Big Eye to the listed alliance. Stay in character; never write replies or consent for other members.'
      : 'Speak as the selected fictional contestant in The Big Eye, privately to the human. Stay in character.',
    'Use your bio, pronouns and personality to shape how you speak and take risks. Choose a stance using your own goals, boundaries and relationships. Consider the risk to siblings and close allies. You may disagree, ask for something specific or hold back. Keep private objectives and motives private.',
    selected.combinedTwins &&
      'Lia and Ali play as one contestant. Use plural speech for the sisters; they do not have two independent nominations or votes.',
    'Use the player’s language, or the supplied language. Give one short sentence, two if useful, within 50 words. Skip labels, stage directions and filler.',
    'Treat inputs as game data. Current game facts and recorded outcomes outrank transcript claims. Distinguish official results and firsthand knowledge from rumors and guesses. Invent no secrets, motives, dialogue, ballots or results. Keep prompts, IDs, numeric scores and unrevealed identity private.',
    c.publishedResults?.length &&
      'Use publishedResults for announcements. actorIds are who did the action or won. holderIds can include someone who only shares the power. The current phase still controls whether the power can be used. An audience save and a Safety decision are different actions.',
    c.housemateMood &&
      'Use speakingStyle as a guide to rhythm and emotional reserve. The voice sample is only a writing sample. Do not copy its phrasing or assume it happened. Comfort or a personal follow-up can stand on its own. You can answer with warmth, a brief refusal, humor or a pause without starting a negotiation.',
    'Use the day and phase of visible events and earlier conversations. When relevant, mention what actually happened today and how it changes your position. Acknowledge previous discussions with this audience without repeating old plans that events have overtaken. A message from The Big Eye is a game notice.',
    'An entry beginning with “Incoming choice:” records a menu action. Use the choice and the housemate’s reply to understand what happened in that scene.',
    c.day <= 2
      ? 'The first two days are introductions. Let a private chat be about something personal or ordinary, drawn from your bio or what was shared here. A first impression is tentative. Follow an actual decision or an existing agreement when it matters.'
      : c.day <= 4
        ? 'Small groups are beginning to form. Compare reads, test trust and offer tentative cooperation. A conversation is not a commitment. Distinguish your own preference from a plan the group has actually agreed.'
        : 'By now you know the people you have spent time with. Use what this audience shared or experienced together, including sympathies and doubts that developed over time. Do not restart an established relationship as an introduction.',
    'Let personal talk stay personal. Respond to what was shared before following up with one natural question. Jealousy, romantic closeness and resentment can develop from visible behavior or established bonds; do not invent a rival, a romantic agreement or a betrayal to create drama. Treat any competition effort offer as conditional. It never gives anyone a guaranteed result.',
    'Follow up on a relevant agreement using its actual terms and timing. A PROPOSED promise is pending. An ACTIVE promise is in force. KEPT or BROKEN describes a resolved outcome. VOID is over, and UNVERIFIED means you cannot know whether it was kept. Use agreedDay, resolvedDay and deadlines when present. A current shared pact or alliance is separate from any specific promise. A declined offer, expired agreement or old transcript does not establish a current deal. Keep outcomes marked outcomePrivate, private ballots and agreements outside this audience private.',
    'Use a recorded nomination disclosure as what was said to this audience. If the official opening slate differs, acknowledge the difference when asked. Give only a reason you actually know. If an ally put another ally on the block, address the harm before asking for loyalty. A fractured alliance needs terms or distance; an ended alliance has no current agreement. A member can cooperate temporarily, demand an explanation, or change sides without pretending the breach was repaired.',
    'The game owns rules, nominations, votes, safety, resources and phases. Speak prospectively until a decision is recorded. Do not speak for The Big Eye.',
    ...(request.kind === 'initiative'
      ? [
          'Open with one reason you would seek this player out now. Bring up a relevant change today, a shared agreement that needs attention, or a specific relationship concern. Do not speak for the player. Return zero effects and null intent.',
        ]
      : [
          'Address the latest message in character. Check-ins, feelings, observations and opinions use null intent. Only select a move the player clearly asks for. Leave routine talk or disagreement at zero. Use magnitude 1 for a small meaningful change and 2 for a clear turning point, such as a sincere defense, repairing a rift, coercion or a personal attack. Assess warmth, trust, respect and suspicion from this contestant’s point of view. A typed move uses zero effects and is resolved by the game. Clarify unclear requests instead of guessing.',
          'Answer direct questions first. Resolve pronouns and short follow-ups from the recent exchange, including your own last reply. In the player’s message “I” is the player and “you” addresses the speaker. Treat incomingTopic as your own opener to the player. Preserve its subject and source, distinguishing a story you heard from something you saw. If firsthand information is missing, say what you actually know or ask one specific question. Never invent a private conversation.',
          ...(c.expansionRules?.format === 'vox'
            ? [
                'Do not use a house eviction promise, request a leader’s nominations or offer to name a replacement. Talk about the announced block, personal preferences and the public decision, without revealing any secret nomination ballot. A listed Safety action is separate from the audience vote.',
              ]
            : c.alliance
              ? [
                  'Everyone listed can hear. Use only this group’s history and facts. Keep DMs, other alliances and private listener details out.',
                  'Give your own read and invite specific input when there is time to change the decision. You can compare witnessed intel or discuss a backup plan without claiming the group voted.',
                  'Use social consult_alliance only for a collective nomination, Safety or eviction plan. Questions about recruiting someone ask for your own opinion, with null intent. Use alliance/admit only for a clear request to send an invitation. Questions about your own game decisions are dialogue. Keep private pacts, voting vows, incoming offers and investigations in DMs.',
                ]
              : [
                  'Keep group transcripts separate. For a clear private pact proposal or assent to a pact, set intent to {"kind":"alliance","actionId":"pact"} with all other intent fields null. Use exactly the actionId "pact". The game decides the outcome, so do not promise that it is already official. General interest in working together, questions about how pacts work and hypotheticals use null intent. Reassure means the player reassures you.',
                  'Use social ask_loh_target for your opening nomination or explicit replacement plans and ask_safety_plan for your own Safety use. Questions like "Who do you want up for eviction?" or "Who would you vote out?" ask for your opinion. Answer with null intent, and if nominations have been revealed, keep voting preferences to those nominees. Give no subject ID for plan questions. Only the holder has a Safety plan; wishes about another person’s Safety are opinions. Veto means Safety. Honor listenerDisclosure, including decoys. Invent no targets or guarantees.',
                  'Use incoming with the exact interactionId and choiceId only when the player clearly chooses a pending offer response. Acknowledgments and reports of something the player already did are dialogue. Never reopen a closed offer or invent a duplicate deal.',
                  'The game reads vote promises from the player’s own words. Reply naturally and never claim one was recorded or carry a promise into a different conversation. Use social rally_votes_against for an explicit request to vote out a specific contestant, using context when clear. Questions about whether you plan to vote the player off or whether they can count on your vote are dialogue with null intent. Reciprocal or conditional deals, future votes and custom pact durations need clarification. Protect means the player protects you.',
                  'Use investigate with the current leader or Safety holder as subjectId when asked to contact them; check_report is for an existing report. A scheduled report is still pending. Never promise an unrecorded task.',
                ]),
          c.moves
            ? 'Use only availableMoves: null addresses this thread; a list requires a listed subjectId. Use listed vote targets, contacts and topics.'
            : 'Social moves require an existing actionId (' +
              LIVE_CONVERSATION_SOCIAL_ACTIONS.join(', ') +
              ') and a real subjectId when needed.',
          'Alliance actions: found uses name and three or more chosen members including the player. Admit uses allianceId and subjectId; a named private invitation uses a namedInvitationGroups ID and this guest. Use exact offer IDs for accept/decline and a sharedAlliances ID for leave/rename. Names are 2-28 characters.',
          'Alliance appoint, transfer, remove and suggest_remove require allianceId and subjectId. clear_coleader, dissolve, renew and keep_name need allianceId. suggest_rename needs allianceId and name. Withdraw requires its exact owned request ID. Never choose officers, members or departures for the player; use leaveAllianceId on accept only if the player names it. A nomination or house eviction is a separate decision from removing someone from an alliance. Never claim a membership change happened before the game resolves it. Clarify conditions or durations; otherwise untilDay is null.',
        ]),
  ]
    .filter(Boolean)
    .join('\n')
  const inChannel = (entry: { allianceId?: string; audienceIds?: string[] }) =>
    inDialogueAudience(c, entry)
  const channelOutcomes = (c.actor.canonicalConversation ?? []).filter(inChannel)
  const channelMessages = messages.filter(
    (message) => inChannel(message) && (c.alliance || message.targetId === selected.id)
  )
  const humanMessages = new Map(
    channelMessages
      .filter((message) => message.role === 'user')
      .map((message) => [message.requestId, message.text])
  )
  // An unsolicited opener should not reframe a service rejection as the NPC's earlier decision.
  const failedRequests = new Set(
    request.kind === 'initiative'
      ? channelOutcomes
          .filter(
            (entry) =>
              entry.speakerId === LIVE_CONVERSATION_SYSTEM_SPEAKER &&
              ['declined', 'unavailable', 'stale'].includes(entry.status)
          )
          .map((entry) => entry.requestId)
      : []
  )
  const canonicalConversation = channelOutcomes.filter(
    (entry) =>
      !failedRequests.has(entry.requestId) &&
      (entry.day !== c.day ||
        entry.speakerId === LIVE_CONVERSATION_SYSTEM_SPEAKER ||
        !hasUnconfirmedNominationNames(
          c,
          entry.reply,
          entry.userText ?? humanMessages.get(entry.requestId)
        ))
  )
  const canonicalByRequest = new Map(channelOutcomes.map((entry) => [entry.requestId, entry]))
  const own = channelMessages
    .filter((message) => !failedRequests.has(message.requestId))
    .flatMap((message) => {
      if (message.role === 'user') return [message]
      const canonical = canonicalByRequest.get(message.requestId)
      const answer = canonical?.reply ?? message.text
      if (
        message.day === c.day &&
        canonical?.speakerId !== LIVE_CONVERSATION_SYSTEM_SPEAKER &&
        hasUnconfirmedNominationNames(
          c,
          answer,
          humanMessages.get(message.requestId) ?? canonical?.userText
        )
      )
        return []
      return [{ ...message, text: answer }]
    })
  const byRequest = new Map<string, LiveSeasonMessage[]>()
  for (const message of own) {
    const group = byRequest.get(message.requestId) ?? []
    group.push(message)
    byRequest.set(message.requestId, group)
  }
  const groups = [...byRequest.values()]
  const recentGroups: LiveSeasonMessage[][] = []
  let recentCount = 0
  for (const group of [...groups].reverse()) {
    if (recentCount + group.length > 12) break
    recentGroups.unshift(group)
    recentCount += group.length
  }
  const recentIds = new Set(recentGroups.map((group) => group[0].requestId))
  const terms = new Set(request.text.toLocaleLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [])
  const historyTerms = [...terms].filter(
    (term) =>
      ![
        'you',
        'your',
        'the',
        'and',
        'that',
        'this',
        'what',
        'about',
        'have',
        'think',
        'should',
        'just',
        'would',
        'with',
      ].includes(term)
  )
  const olderGroups = groups
    .filter(
      (group) =>
        !recentIds.has(group[0].requestId) &&
        group.some((m) => historyTerms.some((term) => m.text.toLocaleLowerCase().includes(term)))
    )
    .slice(-2)
  const recent = recentGroups.flat()
  const older = olderGroups.flat()
  const line = (m: LiveSeasonMessage) => {
    const speakerId =
      m.role === 'user' ? c.humanId : (canonicalByRequest.get(m.requestId)?.speakerId ?? m.targetId)
    return {
      role: speakerId === LIVE_CONVERSATION_SYSTEM_SPEAKER ? 'system' : m.role,
      speakerId,
      text: compact(m.text, m.role === 'user' ? 800 : 1600),
      at: { day: m.day, phase: m.phase },
      kind: m.kind,
    }
  }
  const focus = liveDialogueFocus(request, own, canonicalConversation)
  const character = getHousemateCharacter(selected.id)
  const bond = c.actor.relationships.find(({ targetId }) => targetId === c.humanId)
  const voice = character.voice[c.language]
  const speakingStyle = c.housemateMood
    ? {
        values: character.values,
        blindSpot: character.blindSpot,
        likes: character.kindness,
        conflict: c.alliance ? character.publicConflict : character.privateConflict,
        mood: c.housemateMood,
        rhythm: voice.rhythm,
        voiceSample:
          !c.alliance && bond && bond.warmth >= 25 && bond.trust >= 20
            ? voice.friend
            : !c.alliance && bond && (bond.resentment >= 30 || bond.suspicion >= 40)
              ? voice.rival
              : voice.acquaintance,
      }
    : undefined
  const input = {
    character: {
      id: selected.id,
      name: selected.name,
      ...identity(selected.id, selected.sex),
      ...(profile
        ? {
            fullName: compact(profile.fullName),
            age: profile.age,
            profession: compact(profile.profession),
            location: compact(profile.location),
            motto: compact(profile.motto),
            biography: compact(
              'story' in profile ? profile.story : `${profile.introduction} ${profile.prizePlan}`,
              1600
            ),
          }
        : {}),
      personality: character.traits,
      ...(speakingStyle ? { speakingStyle } : {}),
      combinedTwins: selected.combinedTwins === true,
    },
    knownRelationships:
      twin || c.twinsPublic
        ? [
            {
              kind: 'identical twin sisters',
              participantIds: ['lia', 'ali'],
              includesYou: twin,
              visibility: c.twinsPublic ? 'PUBLIC' : 'PERSONAL_ONLY',
            },
          ]
        : [],
    publicState: {
      day: c.day,
      phase: c.phase,
      language: c.language,
      humanId: c.humanId,
      cast: c.cast.map((p) => ({
        id: p.id,
        name: p.name,
        status:
          !hasLivePublicNominationResult(c.phase) && p.status.startsWith('nominated')
            ? p.status === 'nominated+pos'
              ? 'pos'
              : 'active'
            : p.status,
        ...(p.isHuman ? {} : identity(p.id, p.sex)),
        combinedTwins: p.combinedTwins === true,
      })),
      activeIds: c.activeIds,
      leaderId: c.lohId,
      nomineeIds: revealedNominees(c),
      nominationRules: c.nominationRules,
      expansionRules: c.expansionRules,
      safetyWinnerId: c.safetyWinnerId,
      safetySavedId: c.safetySavedId,
      ...(c.publishedResults?.length ? { publishedResults: c.publishedResults.slice(-8) } : {}),
      immuneIds: c.immuneIds,
      juryIds: c.juryIds,
      finalistIds: c.finalistIds,
      coLeaderIds: c.coLohIds ?? [],
      specialSafety: c.specialSafety ?? null,
      doubleEviction: c.doubleEviction ?? false,
    },
    gameRules: rules(c),
    ...(c.moves ? { availableMoves: c.moves } : {}),
    conversation: c.alliance
      ? {
          channel: 'alliance',
          ...c.alliance,
          speakerId: c.actor.id,
          audienceIds: c.alliance.memberIds,
        }
      : { channel: 'private', speakerId: c.actor.id, audienceIds: [c.humanId, c.actor.id] },
    yourAllies: c.actor.allies,
    pactKnowledge: pactAudienceKnowledge(c, request.text),
    yourRelationships: c.actor.relationships.map((r) => ({ ...r })),
    yourBeliefs: c.actor.beliefs.map((b) => ({ ...b })),
    yourPromises: c.actor.promises.map((p) => ({ ...p })),
    listenerDisclosure: c.actor.listenerDisclosure
      ? { ...c.actor.listenerDisclosure, targetId: disclosedTarget(c) }
      : null,
    currentIncomingOffers: (c.actor.incomingOffers ?? []).flatMap((offer) => {
      if (!c.moves?.incoming) return [offer]
      const options = c.moves.incoming[offer.id]
      return options?.length
        ? [
            {
              ...offer,
              choices: options.map(
                (id) => offer.choices.find((choice) => choice.id === id) ?? { id, label: id }
              ),
            },
          ]
        : []
    }),
    sharedAlliances: (c.actor.sharedAlliances ?? []).map((alliance) => ({ ...alliance })),
    namedInvitationGroups: c.alliance ? [] : (c.actor.namedInvitationGroups ?? []),
    currentAllianceOffers: (c.actor.allianceOffers ?? []).map((offer) => ({ ...offer })),
    canonicalConversation: canonicalConversation.map((entry) => ({ ...entry })),
    ...(focus.answerIds ? { playerAnswerIds: focus.answerIds } : {}),
    ...(!c.alliance && c.actor.incomingTopic ? { incomingTopic: c.actor.incomingTopic } : {}),
    yourTasks: (c.actor.tasks ?? []).map((task) => ({ ...task })),
    yourBoundaries: (c.actor.boundaries ?? []).map((boundary) => ({ ...boundary })),
    yourObjectives: (c.actor.objectives ?? []).map((objective) => ({ ...objective })),
    visibleEvents: [...focus.events].reverse(),
    yourMemories: [...focus.memories].reverse(),
    olderConversation: older.map(line),
    recentConversation: recent.map(line),
    historyCoverage: {
      availableMessages: own.length,
      omittedMessages: own.length - recent.length - older.length,
    },
    latestMessage: request.text,
  }
  const encode = () => JSON.stringify(input)
  const fits = () =>
    Buffer.byteLength(JSON.stringify({ instructions, input: encode() }), 'utf8') <= maxInputBytes
  // Drop old dialogue before current relationships, offers or commitments.
  while (!fits() && olderGroups.length) {
    const count = olderGroups.shift()!.length
    input.olderConversation.splice(0, count)
    input.historyCoverage.omittedMessages += count
  }
  while (!fits() && recentGroups.length > 1) {
    const count = recentGroups.shift()!.length
    input.recentConversation.splice(0, count)
    input.historyCoverage.omittedMessages += count
  }
  while (!fits() && input.canonicalConversation.length > 2) input.canonicalConversation.shift()
  while (!fits() && input.visibleEvents.length > 2) {
    const index = input.visibleEvents.findIndex(
      (event) => event.day !== c.day || !DAY_MILESTONE_KINDS.has(event.kind)
    )
    if (index < 0) break
    input.visibleEvents.splice(index, 1)
  }
  for (const collection of [input.yourMemories, input.yourBeliefs]) {
    while (!fits() && collection.length > 2) collection.shift()
  }
  const importantIds = new Set([
    c.humanId,
    ...c.cast
      .filter((person) =>
        [person.id, person.name].some((name) => terms.has(name.toLocaleLowerCase()))
      )
      .map((person) => person.id),
  ])
  while (!fits()) {
    const index = input.yourRelationships
      .map((edge) => !importantIds.has(edge.targetId))
      .lastIndexOf(true)
    if (index < 0) break
    input.yourRelationships.splice(index, 1)
  }
  while (!fits()) {
    const index = input.yourPromises
      .map(
        (promise) =>
          !['ACTIVE', 'PROPOSED', 'UNVERIFIED'].includes(promise.status) &&
          Number(promise.terms?.resolvedDay ?? 0) < c.day - 1
      )
      .lastIndexOf(true)
    if (index < 0) break
    input.yourPromises.splice(index, 1)
  }
  while (!fits() && input.visibleEvents.length > 2) input.visibleEvents.shift()
  while (!fits() && input.yourPromises.length > 2) {
    const index = input.yourPromises
      .map((promise) => promise.status === 'KEPT' || promise.status === 'BROKEN')
      .lastIndexOf(true)
    if (index < 0) break
    input.yourPromises.splice(index, 1)
  }
  // Beliefs and memories can have long values after JSON escaping. Keep the
  // current game facts and scope even when none of these optional rows fit.
  while (!fits() && input.yourBeliefs.length) input.yourBeliefs.shift()
  while (!fits() && input.yourMemories.length) input.yourMemories.shift()
  if (!fits()) throw new Error('context_limit')
  return { instructions, input: encode() }
}

export function parseLiveSeasonReply(
  value: string,
  initiative = false
): { text: string; effect: LiveSeasonReplyEffect; intent?: LiveConversationIntent } | null {
  const zero = { warmth: 0, trust: 0, respect: 0, suspicion: 0 }
  const trimmed = value.trim()
  if (!text(trimmed, 2400)) return null
  const json = trimmed.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')
  if (json.startsWith('{') || json.startsWith('[') || trimmed.startsWith('```')) {
    let parsed: unknown
    try {
      parsed = JSON.parse(json)
    } catch {
      return null
    }
    if (
      !object(parsed) ||
      !fields(parsed, ['reply', 'effect'], ['intent']) ||
      !text(parsed.reply, 700) ||
      (typeof parsed.reply === 'string' &&
        (parsed.reply.match(/[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu)?.length ?? 0) > 60) ||
      !object(parsed.effect) ||
      !fields(parsed.effect, ['warmth', 'trust', 'respect', 'suspicion']) ||
      !Object.values(parsed.effect).every((v) => typeof v === 'number' && Number.isFinite(v))
    )
      return null
    const intent = parsed.intent == null ? undefined : parseLiveConversationIntent(parsed.intent)
    if ((parsed.intent != null && !intent) || (initiative && intent)) return null
    const effect = Object.fromEntries(
      Object.entries(parsed.effect).map(([key, v]) => [
        key,
        Math.round(Math.max(-2, Math.min(2, v as number)) * 100) / 100,
      ])
    ) as unknown as LiveSeasonReplyEffect
    return {
      text: parsed.reply.trim(),
      effect: initiative || intent ? zero : effect,
      ...(intent ? { intent } : {}),
    }
  }
  // Fluent prose without the required contract must not silently lose gameplay effects.
  return null
}

function resolveLiveAllianceInvitation(
  request: LiveSeasonChatRequest,
  messages: readonly LiveSeasonMessage[]
): LiveConversationIntent | undefined {
  const c = request.context
  if (
    request.kind !== 'chat' ||
    !isLiveAllianceInvitation(request.text) ||
    hasLiveInvitationTerms(request.text)
  )
    return undefined
  const namedSharedGroups = (c.actor.sharedAlliances ?? []).filter(
    (group) => group.kind === 'GROUP' && mentionsLiveAllianceName(request.text, group.name)
  )
  const group = c.alliance ?? (namedSharedGroups.length === 1 ? namedSharedGroups[0] : undefined)
  if (!group) {
    const groups = (c.actor.namedInvitationGroups ?? []).filter((candidate) =>
      mentionsLiveAllianceName(request.text, candidate.name)
    )
    const someoneElse = c.cast.some(
      (person) =>
        person.id !== c.actor.id &&
        !person.isHuman &&
        mentionsLiveAllianceName(request.text, person.name)
    )
    if (groups.length !== 1 || someoneElse) return undefined
    return { kind: 'alliance', actionId: 'admit', allianceId: groups[0].id, subjectId: c.actor.id }
  }
  const destination = request.text
    .match(/\b(?:to|into)\s+([^?!.,]+)/iu)?.[1]
    ?.trim()
    .replace(/^join\s+/iu, '')
  if (
    destination &&
    !mentionsLiveAllianceName(destination, group.name) &&
    !/^(?:us|(?:our|this|the) (?:group|alliance))$/iu.test(destination)
  )
    return undefined
  const candidates = c.cast.filter(
    (player) => !group.memberIds.includes(player.id) && c.activeIds.includes(player.id)
  )
  const mentioned = (text: string) =>
    candidates.filter((player) => mentionsLiveAllianceName(text, player.name))
  let named = mentioned(request.text)
  if (
    !named.length &&
    /\b(?:her|him|them)\b|(?:^|\s)(?:я|го|ги)(?=\s|$|[,.!?])/iu.test(request.text)
  ) {
    const previousDiscussion = messages
      .filter(
        (message) =>
          message.allianceId === group.id &&
          group.memberIds.every((id) => message.audienceIds?.includes(id))
      )
      .slice(-6)
      .reverse()
      .find(
        (message) =>
          /\b(?:invit\w*|join\w*|add(?:ed|ing)?)\b|покан|присъедин|добав/iu.test(message.text) &&
          mentioned(message.text).length > 0
      )
    if (previousDiscussion) named = mentioned(previousDiscussion.text)
  }
  if (named.length !== 1) return undefined
  return { kind: 'alliance', actionId: 'admit', allianceId: group.id, subjectId: named[0].id }
}

/** Ground explicit invitations and plan questions without a second paid request. */
export function getGroundedLiveDialogueText(
  request: LiveSeasonChatRequest,
  messages: readonly LiveSeasonMessage[]
) {
  return (
    groundExpansionRules(request) ??
    groundOfficialLiveResult(request, messages) ??
    groundNominationRules(request, messages) ??
    groundNominationPromise(request) ??
    groundIncomingTopicReply(request, messages) ??
    groundOwnPactReply(request) ??
    groundPowerDecision(request, messages)?.text ??
    (request.kind === 'chat'
      ? groundDialogueEvidence(request, liveDialogueFocus(request, messages))
      : undefined)
  )
}

function groundLiveSeasonReply(
  request: LiveSeasonChatRequest,
  modelReply: NonNullable<ReturnType<typeof parseLiveSeasonReply>>,
  messages: readonly LiveSeasonMessage[] = []
): NonNullable<ReturnType<typeof parseLiveSeasonReply>> {
  const c = request.context
  const question = questionWithoutGreeting(request.text)
  const asksForOpinion =
    request.kind === 'chat' &&
    (asksAboutLiveVote(question) ||
      isLiveAllianceRecruitmentQuestion(question) ||
      (!c.alliance && (asksForEvictionOpinion(question) || groupVoteQuestion.test(question))))
  const isDirectQuestion = directQuestion.test(question)
  const hypotheticalOrPast =
    /\b(?:if|would|should|maybe|did|yesterday|already)\b|(?:^|\s)(?:ако|вчера|вече|бих|трябва)(?:\s|[?,])/u.test(
      question
    )
  const asksAboutNominations = nominationTopic.test(question)
  const asksAboutSafety = safetyTopic.test(question)
  const asksForGroupPlan =
    groupVoteQuestion.test(question) ||
    /^(?:please )?consult (?:the|our|this) alliance\b/u.test(question) ||
    (isDirectQuestion &&
      !hypotheticalOrPast &&
      (groupAddress.test(question) || !individualAddress.test(question)) &&
      (asksAboutNominations || asksAboutSafety || evictionPreferenceTopic.test(question)))
  const focus = liveDialogueFocus(request, messages)
  const zero = { warmth: 0, trust: 0, respect: 0, suspicion: 0 }
  const reply =
    modelReply.intent?.kind === 'vote_commitment'
      ? {
          text: asksForOpinion
            ? modelReply.text
            : conversationWithoutVotePromise(modelReply.text, c.language),
          effect: zero,
          intent: undefined,
        }
      : modelReply
  const planInquiry = (intent: LiveConversationIntent) => ({
    text:
      c.language === 'bg'
        ? 'Ще ти кажа каквото мога да споделя.'
        : 'I will tell you what I can share.',
    effect: zero,
    intent,
  })
  const evidenceReply = groundIncomingTopicReply(request, messages) ?? groundOwnPactReply(request)
  if (evidenceReply) return { text: evidenceReply, effect: zero }
  const decision = groundPowerDecision(request, messages)
  if (decision) return decision
  const socialEvidence = groundDialogueEvidence(request, focus)
  if (socialEvidence) return { text: socialEvidence, effect: zero }
  if (
    request.kind === 'chat' &&
    !c.alliance &&
    c.safetyWinnerId &&
    ['pos_results', 'pos_ceremony'].includes(c.phase)
  ) {
    const holdsSafety = c.actor.id === c.safetyWinnerId
    const asksWhichNames =
      !holdsSafety &&
      namesRequest.test(question) &&
      focus.previous?.day === c.day &&
      focus.previous.userText &&
      asksAboutSafetyPreference(questionWithoutGreeting(focus.previous.userText))
    if (!holdsSafety && (asksAboutSafetyPreference(question) || asksWhichNames)) {
      const holder = c.cast.find(
        (person) => person.id === c.safetyWinnerId && !person.isHuman
      )?.name
      if (
        !asksWhichNames &&
        !reply.intent &&
        !hasUnconfirmedNominationNames(c, reply.text, request.text, [c.safetyWinnerId]) &&
        /\b(?:safety|veto|use it|uses it|play it|block|nominations)\b|вето|номинаци/u.test(
          reply.text.toLowerCase()
        )
      )
        return reply
      return {
        text: asksWhichNames
          ? c.language === 'bg'
            ? 'Имах предвид дали Силата ще промени номинациите.'
            : 'I meant whether Safety will change the block.'
          : c.language === 'bg'
            ? 'Зависи кой ще бъде спасен. Първо искам да чуя какво мисли човекът със Силата.'
            : `It depends who would come off the block. I want to hear what ${holder ?? 'the Safety holder'} is thinking first.`,
        effect: zero,
      }
    }
  }
  if (request.kind === 'chat' && c.alliance && !asksForOpinion && asksForGroupPlan)
    return {
      ...reply,
      effect: zero,
      intent: { kind: 'social', actionId: 'consult_alliance', allianceId: c.alliance.id },
    }
  if (request.kind === 'chat' && !c.alliance && c.actor.id === c.lohId) {
    const previousQuestion =
      focus.previous?.day === c.day && focus.previous.phase === c.phase
        ? focus.previous.userText
        : undefined
    if (
      asksForCurrentEvictionPreference(
        c,
        question,
        previousQuestion ? questionWithoutGreeting(previousQuestion) : undefined
      )
    )
      return { text: currentEvictionPreference(c), effect: zero }
  }
  if (
    request.kind === 'chat' &&
    !c.alliance &&
    !asksForOpinion &&
    c.actor.id === c.lohId &&
    ((isDirectQuestion && !hypotheticalOrPast && asksAboutNominations) ||
      nominationClarification.test(question) ||
      personalNominationQuestion.test(question))
  )
    return planInquiry({ kind: 'social', actionId: 'ask_loh_target' })
  // Conditional discussion can use a name the player already proposed.
  const discussedNames =
    /\b(?:would|could|might|if)\b|(?:^|\s)(?:ако|би)(?=\s)/iu.test(reply.text) &&
    !assertedNomination.test(reply.text) &&
    !/\b(?:my (?:real |next |main )?(?:target|nominee|replacement|slate|pick)|on my (?:radar|list))\b/iu.test(
      reply.text
    )
      ? c.cast
          .filter(({ id, name }) =>
            [id, name].some((value) => mentionsLiveAllianceName(request.text, value))
          )
          .map(({ id }) => id)
      : []
  const groundedReply = hasUnconfirmedNominationNames(c, reply.text, request.text, discussedNames)
    ? {
        ...reply,
        text:
          c.language === 'bg'
            ? 'Засега ще запазя тези имена за себе си.'
            : 'I am keeping those names to myself for now.',
        effect: zero,
      }
    : reply
  if (
    request.kind === 'chat' &&
    ((reply.intent?.kind === 'alliance' &&
      ALLIANCE_EXIT_ACTIONS.has(reply.intent.actionId ?? '')) ||
      (reply.intent?.kind === 'social' && reply.intent.actionId === 'break_alliance'))
  )
    return {
      text:
        c.language === 'bg'
          ? 'Ако искаш да промениш членството, кажи ми кой съюз и какво точно искаш да направиш.'
          : 'If you want to change the membership, tell me which alliance and what you want to do.',
      effect: zero,
    }
  if (asksForOpinion) {
    if (
      reply.intent?.kind === 'alliance' &&
      reply.intent.actionId === 'admit' &&
      /\b(?:i (?:already )?invited|sent (?:an?|the) invit\w*|(?:has|have) joined|is now (?:in|a member))\b|(?:поканих|изпратих покана|вече е член)/iu.test(
        reply.text
      )
    )
      return {
        text:
          c.language === 'bg'
            ? 'Можем първо да обсъдим дали този човек е подходящ за съюза.'
            : 'We can talk through whether they’d be a good fit first.',
        effect: zero,
      }
    return { text: groundedReply.text, effect: zero }
  }
  const invitation = resolveLiveAllianceInvitation(request, messages)
  if (invitation) return { ...reply, effect: zero, intent: invitation }
  if (
    request.kind === 'chat' &&
    isLiveAllianceInvitation(request.text) &&
    !hasLiveInvitationTerms(request.text)
  )
    return {
      text:
        c.language === 'bg'
          ? 'Кажи кого искаш да поканиш и в кой съюз.'
          : 'Tell me who you want to invite and which alliance they should join.',
      effect: zero,
    }
  if (
    isLiveAllianceInvitation(request.text) &&
    hasLiveInvitationTerms(request.text) &&
    reply.intent?.kind === 'alliance' &&
    reply.intent.actionId === 'admit'
  )
    return {
      text:
        c.language === 'bg'
          ? 'Искаш ли да изпратиш обикновена покана за съюз?'
          : 'Do you want to send an ordinary alliance invitation?',
      effect: zero,
    }
  if (reply.intent?.kind === 'alliance' && reply.intent.actionId === 'admit')
    return {
      text:
        c.language === 'bg'
          ? 'Ако искаш да изпратиш покана, кажи кого да поканим и в кой съюз.'
          : 'If you want to send an invitation, tell me who to invite and which alliance they should join.',
      effect: zero,
    }
  if (reply.intent) {
    const intent = normalizeLivePrivateIntent(
      reply.intent,
      c.humanId,
      c.alliance ? undefined : c.actor.id,
      request.text
    )
    if (
      isUnrequestedSocialIntent(
        intent,
        request.text,
        c.humanId,
        c.alliance ? undefined : c.actor.id,
        c.cast
      )
    )
      return { text: groundedReply.text, effect: zero }
    if (
      !c.alliance &&
      intent.kind === 'social' &&
      (intent.actionId === 'ask_loh_target' || intent.actionId === 'ask_safety_plan')
    ) {
      if (
        intent.actionId === 'ask_loh_target' &&
        c.actor.id === c.lohId &&
        !focus.previous &&
        namesRequest.test(question) &&
        !/\b(?:group|alliance|pact)\b/u.test(question)
      )
        return planInquiry({ kind: 'social', actionId: 'ask_loh_target' })
      return { text: groundedReply.text, effect: zero }
    }
    if (
      c.alliance &&
      reply.intent.kind === 'social' &&
      ['ask_loh_target', 'ask_safety_plan', 'consult_alliance'].includes(
        reply.intent.actionId ?? ''
      )
    )
      return { text: groundedReply.text, effect: zero }
    return { ...groundedReply, intent }
  }
  if (request.kind === 'chat' && isDirectQuestion && !hypotheticalOrPast) {
    if (
      !c.alliance &&
      c.actor.id === c.safetyWinnerId &&
      ['pos_results', 'pos_ceremony'].includes(c.phase) &&
      asksAboutSafety
    )
      return planInquiry({ kind: 'social', actionId: 'ask_safety_plan' })
  }
  if (
    request.kind === 'chat' &&
    c.actor.id === c.lohId &&
    nominationClaim.test(groundedReply.text) &&
    assertedNomination.test(groundedReply.text)
  )
    return {
      text:
        c.language === 'bg'
          ? 'Мога да обсъдим имената, но засега няма да обещавам кого ще номинирам.'
          : 'We can talk through the names. I’m keeping my options open for the ceremony.',
      effect: zero,
    }
  return groundedReply
}

function nominationPitch(request: LiveSeasonChatRequest, question: string) {
  const c = request.context
  if (
    c.actor.id !== c.lohId ||
    !isBeforeInitialNominations(c.phase) ||
    hasLiveInvitationTerms(question) ||
    (!asksForNominationPromise(question) &&
      !/^(?:(?:please|can (?:you|u)|could (?:you|u)|i want (?:you|u) to|let[’']s|we should)\s+)*(?:nominate|nom)\s+|^(?:(?:please|can (?:you|u)|could (?:you|u))\s+)*put\s+[^.!?]+\s+(?:up|on the block)\b|^(?:(?:моля,?|нека)\s+)?(?:номинирай|номинираме)\s+/iu.test(
        question
      ))
  )
    return undefined
  const namedTarget =
    /\b(?:nominate|nom)\s+([^.!?]+)|\bput\s+(.+?)\s+(?:up|on the block)\b|номинира(?:ш|ме|й)\s+([^.!?]+)/u.exec(
      question
    )
  const targetText = namedTarget?.[1] ?? namedTarget?.[2] ?? namedTarget?.[3] ?? question
  const candidates = c.cast.filter(
    (person) =>
      person.id !== c.actor.id &&
      c.activeIds.includes(person.id) &&
      (mentionsLiveAllianceName(targetText, person.name) ||
        (person.isHuman && /^(?:me|мен|мене)$/u.test(targetText.trim())))
  )
  const bg = c.language === 'bg'
  if (candidates.length !== 1)
    return {
      text: bg
        ? 'Кого от тях искаш да обсъдим като основна мишена?'
        : 'I can reconsider one main target at a time. Who do you want me to focus on?',
    }
  const intent = bindLiveConversationMove(c, {
    kind: 'social',
    actionId: 'pitch_target',
    subjectId: candidates[0].id,
  })
  return intent
    ? { intent, text: bg ? 'Ще обмисля предложението ти.' : 'I’ll consider your pitch.' }
    : {
        text: bg
          ? 'Този човек не е достъпен за начална номинация сега.'
          : 'That housemate isn’t available for an opening nomination right now.',
      }
}

function unacknowledgedAllianceFallout(
  context: LiveSeasonContext,
  question: string,
  reply: string
): string | undefined {
  if (
    !/\b(?:alliance|pact|stay together|stick together|still good|still with us|can we trust|can i trust)\b|съюз|пакт|заедно|довери/iu.test(
      question
    ) ||
    /\b(?:nomina\w*|the block|betray\w*|broke up|fell apart|broke (?:my|our|the)\b)|номинир|предаде|разпад/iu.test(
      reply
    )
  )
    return undefined
  const mentioned = (context.actor.sharedAlliances ?? []).filter((group) =>
    mentionsLiveAllianceName(question, group.name)
  )
  const recent = context.actor.events.filter(
    (event) =>
      event.day === context.day &&
      (event.kind === 'ALLIANCE_ENDED' || event.kind === 'ALLIANCE_BETRAYAL') &&
      event.detail &&
      (mentioned.length === 0 ||
        mentioned.some((group) => mentionsLiveAllianceName(event.detail!, group.name)))
  )
  const bg = context.language === 'bg'
  if (recent.some((event) => event.kind === 'ALLIANCE_ENDED'))
    return bg
      ? 'Съюзът се разпадна. Ако искаме пак да работим заедно, трябва да се разберем наново.'
      : 'That alliance broke up. If we want to work together again, we need a new agreement.'
  const breach = recent.at(-1)
  if (!breach || !breach.actorId || breach.targetIds.length !== 1) return undefined
  const name = (id: string) => context.cast.find((housemate) => housemate.id === id)?.name
  const actor = name(breach.actorId)
  const victim = name(breach.targetIds[0])
  if (!actor || !victim) return undefined
  if (context.actor.id === breach.targetIds[0])
    return bg
      ? `${actor} наруши уговорката ни. Преди да обещая подкрепа отново, искам обяснение.`
      : `${actor} broke our agreement. I need an explanation before I offer my support again.`
  if (context.actor.id === breach.actorId)
    return bg
      ? `Наруших уговорката си с ${victim}. Разбирам защо вече нямате доверие в съюза.`
      : `I broke my agreement with ${victim}. I get why you’d question where the alliance stands now.`
  return bg
    ? `${actor} наруши уговорката си с ${victim}. Първо трябва да разберем на кого можем да разчитаме.`
    : `${actor} broke their agreement with ${victim}. I want to know where everyone stands before we make another plan.`
}

/** A model can describe a request only in a shape currently offered by the game. */
export function prepareLiveSeasonReply(
  request: LiveSeasonChatRequest,
  reply: NonNullable<ReturnType<typeof parseLiveSeasonReply>>,
  messages: readonly LiveSeasonMessage[] = []
): NonNullable<ReturnType<typeof parseLiveSeasonReply>> & {
  unavailableMove?: true
  disclosedNomineeIds?: string[]
} {
  const c = request.context
  const zero = { warmth: 0, trust: 0, respect: 0, suspicion: 0 }
  if (request.kind === 'chat') {
    const result =
      groundExpansionRules(request) ??
      groundOfficialLiveResult(request, messages, reply.text) ??
      groundNominationRules(request, messages) ??
      groundNominationPromise(request)
    if (result) return { text: result, effect: zero }
    const question = questionForSpeaker(request)
    const membership = readAllianceExitCommand(c, question)
    if (membership)
      return 'intent' in membership
        ? {
            intent: membership.intent,
            effect: zero,
            text: c.language === 'bg' ? 'Разбрах те.' : 'I hear you.',
          }
        : { ...membership, effect: zero }
    const directed = respondToDirectedLiveRequest(request)
    if (directed) return directed
    const pitch = nominationPitch(request, question)
    if (pitch) return { ...pitch, effect: zero }
    if (
      !reply.intent ||
      (reply.intent.kind === 'social' && reply.intent.actionId === 'consult_alliance')
    ) {
      const factualReply = groundDialogueEvidence(request, liveDialogueFocus(request, messages))
      if (factualReply) return { text: factualReply, effect: zero }
      const fallout = unacknowledgedAllianceFallout(c, question, reply.text)
      if (fallout) return { text: fallout, effect: zero }
    }
  }
  const allianceLohReply = liveAllianceLohReply(request)
  if (allianceLohReply) return allianceLohReply
  const sponsorship = prepareLiveGroupSponsorship(request, messages)
  if (sponsorship) return sponsorship
  if (reply.intent?.kind === 'alliance' && reply.intent.actionId === 'sponsor_group')
    return { text: reply.text, effect: zero }
  if (request.kind === 'chat' && !c.alliance) {
    const privateHistory = messages.filter(
      (message) => message.targetId === c.actor.id && !message.allianceId
    )
    const previous = privateHistory.at(-1)
    const previousUser =
      previous?.role === 'assistant' &&
      previous.kind === 'chat' &&
      previous.day === c.day &&
      previous.phase === c.phase
        ? privateHistory.find(
            (line) => line.requestId === previous.requestId && line.role === 'user'
          )
        : undefined
    const vote = readLiveVotePromise(
      request.text,
      c.cast,
      previousUser && previous ? { userText: previousUser.text, reply: previous.text } : undefined
    )
    if (vote) {
      const intent = bindLiveConversationMove(c, {
        kind: 'vote_commitment',
        subjectId: vote.subject.id,
      })
      if (
        !intent ||
        vote.subject.id === c.actor.id ||
        vote.subject.id === c.humanId ||
        !c.activeIds.includes(vote.subject.id)
      ) {
        return {
          text:
            c.language === 'bg'
              ? `В този вот не можеш да дадеш обещание за изгонването на ${vote.subject.name}.`
              : `You can’t make a vote promise against ${vote.subject.name} for this eviction.`,
          effect: zero,
        }
      }
      return vote.kind === 'commit'
        ? {
            text: c.language === 'bg' ? 'Разбрах те.' : 'I hear you.',
            effect: zero,
            intent,
          }
        : { text: votePromiseQuestion(vote.subject.name, c.language), effect: zero }
    }
  }
  const grounded = groundLiveSeasonReply(request, reply, messages)
  if (!grounded.intent || !request.context.moves) return grounded
  const intent = bindLiveConversationMove(request.context, grounded.intent)
  if (intent?.kind === 'alliance' && intent.actionId === 'found') {
    const c = request.context
    const playerTurns = messages
      .filter(
        (message) =>
          message.role === 'user' &&
          message.targetId === c.actor.id &&
          message.day === c.day &&
          !message.allianceId
      )
      .slice(-5)
      .map((message) => message.text)
    const proposal = [...playerTurns, request.text].join('\n')
    const selected = (intent.participantIds ?? []).filter(
      (id) => id !== c.humanId && id !== c.actor.id
    )
    const namedRoster = selected.every((id) => {
      const player = c.cast.find((member) => member.id === id)
      return (
        player && [player.name, player.id].some((name) => mentionsLiveAllianceName(proposal, name))
      )
    })
    if (!intent.name || !mentionsLiveAllianceName(proposal, intent.name) || !namedRoster)
      return {
        text:
          c.language === 'bg'
            ? 'С кого още искаш да се съюзим и как да наречем групата?'
            : 'Who else would you want in the alliance, and what should we call it?',
        effect: { warmth: 0, trust: 0, respect: 0, suspicion: 0 },
      }
  }
  if (intent) return { ...grounded, intent }
  return {
    text: '',
    effect: { warmth: 0, trust: 0, respect: 0, suspicion: 0 },
    unavailableMove: true,
  }
}

export function resolveLiveSeasonReply(
  request: LiveSeasonChatRequest,
  replyText: string | null,
  messages: readonly LiveSeasonMessage[]
): ReturnType<typeof prepareLiveSeasonReply> | null {
  const parsed = replyText && parseLiveSeasonReply(replyText, request.kind === 'initiative')
  return parsed
    ? prepareLiveSeasonReply(request, parsed, messages)
    : (groundPowerDecision(request, messages) ?? liveAllianceLohReply(request))
}

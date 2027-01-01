import { LIVE_CONVERSATION_SYSTEM_SPEAKER } from '../../src/live/season/conversationTypes'
import { mentionsLiveAllianceName } from '../../src/live/season/allianceInvitation'
import { compareSocialClock } from '../../src/social/reality/clock'
import type {
  LiveSeasonChatRequest,
  LiveSeasonContext,
  LiveSeasonMessage,
} from '../../src/live/season/protocol'

type Outcome = NonNullable<LiveSeasonContext['actor']['canonicalConversation']>[number]
type Event = LiveSeasonContext['actor']['events'][number]
type Memory = LiveSeasonContext['actor']['memories'][number]

export function inDialogueAudience(
  context: LiveSeasonContext,
  entry: { allianceId?: string; audienceIds?: readonly string[] }
) {
  return context.alliance
    ? entry.allianceId === context.alliance.id &&
        context.alliance.memberIds.every((id) => entry.audienceIds?.includes(id))
    : !entry.allianceId
}

export function latestDialogueExchange(
  context: LiveSeasonContext,
  messages: readonly LiveSeasonMessage[],
  outcomes: readonly Outcome[] = context.actor.canonicalConversation ?? []
) {
  const history = messages.filter(
    (line) =>
      inDialogueAudience(context, line) &&
      (!!context.alliance || line.targetId === context.actor.id)
  )
  const canonical = outcomes.filter((entry) => inDialogueAudience(context, entry))
  const last = history.at(-1)
  const outcome = canonical.at(-1)
  const byRequest = [...canonical].reverse().find((entry) => entry.requestId === last?.requestId)
  const ended = last?.role === 'assistant'
  const order = outcome && last ? compareSocialClock(outcome, last) : 0
  if (outcome && (!last || order > 0 || (order === 0 && byRequest))) {
    return {
      requestId: outcome.requestId,
      userText:
        outcome.userText ??
        history.find((line) => line.requestId === outcome.requestId && line.role === 'user')?.text,
      reply: outcome.reply,
      speakerId: outcome.speakerId ?? context.actor.id,
      day: outcome.day,
      phase: outcome.phase,
    }
  }
  if (!last) return undefined
  return {
    requestId: last.requestId,
    userText: ended
      ? (byRequest?.userText ??
        history.find((line) => line.requestId === last.requestId && line.role === 'user')?.text)
      : last.text,
    reply: ended ? (byRequest?.reply ?? last.text) : undefined,
    speakerId: ended ? (byRequest?.speakerId ?? last.targetId) : undefined,
    day: last.day,
    phase: last.phase,
  }
}

type Exchange = ReturnType<typeof latestDialogueExchange>
const personQuestion =
  /(?:^|[.!?]\s*|[,;]\s*)(?:who(?:m)?|which (?:of (?:us|them)|people|players|contestants|ones?)|(?:кой|коя|кои|кого))\s[^?]{1,140}\?/iu
const nominationTalk =
  /\b(?:nominat\w*|noms|nominees?|block|pawn|replacement|put(?:ting)?\s+.+?\s+up|go(?:es|ing)? up)\b|номин|пешка|блок/iu
const conflictTalk =
  /\b(?:betray\w*|broke (?:the|our|your|his|her).*?(?:trust|pact|word|deal|agreement)|backstab\w*|leak\w*|sold .* out|breach\w*|fractur\w*)\b|преда|издад|наруши|разцеп/iu
const causalKinds = new Set(['ALLIANCE_BETRAYAL', 'ALLIANCE_NOMINATION_FALLOUT'])
const safetyTalk = /\b(?:safety|veto|sav(?:e[ds]?|ing)|off the block)\b|спаси|спася|защит|вето/iu
const safetyUse =
  /\b(?:sav(?:e[ds]?|ing)|us(?:e[ds]?|ing)|play(?:ed|ing)?|off the block|hold(?:ing)?|held)\b|спаси|спася|използва|запази/iu
const retrospective =
  /\b(?:did|was|were|saved|used|played|happened|earlier|yesterday|already|now\s+(?:you|u)\s+save)\b|вчера|вече|спаси|използва|какво стана/iu
const explanatoryQuestion =
  /\b(?:what happened|what (?:did|changed|was|exactly)|how|why|tell me|explain|details?|exactly|specifics?)\b|как(?:во)?|защо|подробност|точно/iu
const followUp =
  /^(?:(?:and|but|so|ok(?:ay)?|а|но|добре)[,.\s]+)*(?:(?:why|how|what happened|what changed|what|what (?:exactly|did they say)|who (?:said that|was it)|(?:some |the )?details|more|explain)(?: (?:exactly|though|then|so|please|the details))?|какво стана|как точно|защо|какво точно|подробности)[?.!\s]*$/iu
const playerPronoun = /^(?:i|me|myself|аз|мен|мене)$/iu
const addressedPronoun = /^(?:you|yourself|ти|теб|тебе)$/iu

function isFollowUp(text: string) {
  return (
    followUp.test(text.trim()) ||
    (explanatoryQuestion.test(text) &&
      /\b(?:what happened|what went down|what did (?:he|she|they) do|how did (?:he|she|they))\b/iu.test(
        text
      ))
  )
}

function listNames(names: string[], language: string) {
  return new Intl.ListFormat(language === 'bg' ? 'bg' : 'en').format(names)
}

function namedIds(context: LiveSeasonContext, text: string) {
  return context.cast
    .filter((person) =>
      [person.id, person.name].some((name) => mentionsLiveAllianceName(text, name))
    )
    .map((person) => person.id)
}

function displayName(context: LiveSeasonContext, id: string) {
  return context.cast.find((person) => person.id === id)?.name
}

function recountIncident(context: LiveSeasonContext, incident: Event) {
  const person = displayName(context, context.actor.id)
  const explanation = incident.detail
  if (!person || !explanation) return explanation
  if (incident.actorId === context.actor.id && explanation.startsWith(`${person} `))
    return `I${explanation.slice(person.length)}`
  return explanation
}

function shortPlayerAnswer(context: LiveSeasonContext, text: string, previous: Exchange) {
  if (
    !previous ||
    previous.speakerId === LIVE_CONVERSATION_SYSTEM_SPEAKER ||
    !previous.reply ||
    !personQuestion.test(previous.reply) ||
    // Calling out a different NPC does not resume a previous speaker's question to the player.
    (context.alliance && previous.speakerId !== context.actor.id)
  )
    return undefined
  const pieces = text
    .trim()
    .replace(/[.!?…]+$/u, '')
    .split(/\s*(?:[,/&+]\s*(?:(?:and|и)\s+)?|\s+(?:and|и)\s+)\s*/iu)
  if (!pieces.length || pieces.length > 4) return undefined
  const ids = pieces.map((piece) => {
    if (playerPronoun.test(piece)) return context.humanId
    if (addressedPronoun.test(piece)) return context.actor.id
    return context.cast.find((person) =>
      [person.id, person.name].some(
        (name) => name.toLocaleLowerCase() === piece.toLocaleLowerCase()
      )
    )?.id
  })
  return ids.every((id): id is string => !!id && context.activeIds.includes(id))
    ? [...new Set(ids)]
    : undefined
}

function rankDialogueEvidence(
  context: LiveSeasonContext,
  text: string,
  previous: Pick<NonNullable<Exchange>, 'day' | 'userText' | 'reply'> | undefined
) {
  const topic =
    isFollowUp(text) && previous
      ? [text, previous.userText, previous.reply].filter(Boolean).join(' ')
      : text
  const mentioned = namedIds(context, text)
  const references = namedIds(context, topic)
  const strength = (record: Event | Memory) => {
    const participants = [record.actorId, ...record.targetIds]
    return (
      mentioned.filter((id) => participants.includes(id)).length * 8 +
      references.filter((id) => participants.includes(id)).length * 3 +
      (record.day === context.day ? 2 : 0) +
      (isFollowUp(text) && record.day === previous?.day ? 4 : 0) +
      (participants.includes(context.actor.id) ? 1 : 0) +
      (safetyTalk.test(topic) && /^(?:CEREMONY_SAFETY_|ALLIANCE_SAFETY_FALLOUT)/u.test(record.kind)
        ? 8
        : 0) +
      (conflictTalk.test(topic) && /BETRAYAL|ALLIANCE_BREACH_|ALLIANCE_CONFLICT/u.test(record.kind)
        ? 8
        : 0) +
      (nominationTalk.test(topic) &&
      /^(?:ALLIANCE_STRATEGY_MEETING|ALLIANCE_NOMINATION_FALLOUT)$/u.test(record.kind)
        ? 8
        : 0)
    )
  }
  const rank = <Record extends Event | Memory>(collection: Record[]) =>
    [...collection].reverse().sort((a, b) => strength(b) - strength(a) || b.day - a.day)
  return {
    topic,
    entities: references,
    events: rank(context.actor.events),
    memories: rank(context.actor.memories),
  }
}

export function liveDialogueFocus(
  request: LiveSeasonChatRequest,
  messages: readonly LiveSeasonMessage[],
  outcomes?: readonly Outcome[]
) {
  const previous = latestDialogueExchange(request.context, messages, outcomes)
  const evidence = rankDialogueEvidence(request.context, request.text, previous)
  return {
    previous,
    heard: [...(outcomes ?? request.context.actor.canonicalConversation ?? [])]
      .filter((entry) => inDialogueAudience(request.context, entry))
      .slice(-5)
      .map((entry) => entry.reply)
      .concat(previous?.reply ?? []),
    answerIds: shortPlayerAnswer(request.context, request.text, previous),
    ...evidence,
  }
}

function recallDispute(
  request: LiveSeasonChatRequest,
  focus: ReturnType<typeof liveDialogueFocus>
) {
  const { context, text } = request
  const { events, previous, entities, heard } = focus
  if (!explanatoryQuestion.test(text)) return undefined

  const followup = isFollowUp(text)
  const currentTopic = conflictTalk.test(text) || nominationTalk.test(text)
  const userTopic = currentTopic || !followup ? text : (previous?.userText ?? text)
  const dayMatch = /\bday\s+(\d+)|ден\s+(\d+)/iu.exec(userTopic)
  const day = dayMatch
    ? Number(dayMatch[1] ?? dayMatch[2])
    : /\byesterday\b|вчера/iu.test(userTopic)
      ? context.day - 1
      : undefined
  const asksAboutNomination = nominationTalk.test(userTopic) && retrospective.test(userTopic)
  const asksWhatBroke = conflictTalk.test(userTopic) && !asksAboutNomination
  const sceneOverview = /\bwhat (?:happened|went down)\b|какво стана/iu.test(text)
  if (!asksAboutNomination && !asksWhatBroke && !sceneOverview && !followup) return undefined

  const named = namedIds(context, userTopic)
  const subjects = named.length ? named : entities
  const eligible = events.filter(
    (event) =>
      causalKinds.has(event.kind) &&
      event.detail &&
      (day === undefined || day === event.day) &&
      (subjects.length
        ? subjects.some((id) => event.actorId === id || event.targetIds.includes(id))
        : (day !== undefined || event.day === context.day) &&
          (context.alliance ||
            event.actorId === context.actor.id ||
            event.targetIds.includes(context.actor.id)))
  )
  // An explicit question about the initiating act must not be answered with its later consequence.
  const relevantKind = asksAboutNomination ? 'ALLIANCE_NOMINATION_FALLOUT' : 'ALLIANCE_BETRAYAL'
  const matchingKind =
    (asksAboutNomination || asksWhatBroke) &&
    ((asksWhatBroke && named.length === 1
      ? eligible.find((event) => event.kind === relevantKind && event.actorId === named[0])
      : undefined) ??
      eligible.find((event) => event.kind === relevantKind))
  const event = matchingKind || eligible[0]
  if (!event) return undefined
  const previousBeat = events.some(
    (beat) =>
      beat.incidentId &&
      beat.incidentId === event.incidentId &&
      beat.detail &&
      previous?.reply?.includes(beat.detail)
  )
  if (!asksAboutNomination && !asksWhatBroke && !sceneOverview && !previousBeat) return undefined

  const multipleIncidents = new Set(
    eligible.map((candidate) => candidate.incidentId).filter(Boolean)
  )
  if (!subjects.length && !asksAboutNomination && !asksWhatBroke && multipleIncidents.size > 1) {
    return context.language === 'bg'
      ? 'За кой спор питаш? Кажи ми между кого беше.'
      : 'Which falling-out do you mean? Tell me who was involved.'
  }

  // Carry the incident into a short request for more detail and advance to a known exchange.
  if (followup && previousBeat && event.incidentId) {
    const alreadyHeard = (beat: Event) =>
      heard.some((line) => beat.detail && line.includes(beat.detail))
    const newBeat = events.find(
      (candidate) =>
        candidate.incidentId === event.incidentId &&
        ['ALLIANCE_BREACH_CONFRONTATION', 'ALLIANCE_BETRAYAL_REACTION'].includes(candidate.kind) &&
        candidate.detail &&
        !alreadyHeard(candidate)
    )
    const confrontation = events.find(
      (candidate) =>
        candidate.incidentId === event.incidentId &&
        candidate.kind === 'ALLIANCE_BREACH_CONFRONTATION' &&
        candidate.detail &&
        !alreadyHeard(candidate)
    )
    if (confrontation?.detail || newBeat?.detail) return confrontation?.detail ?? newBeat?.detail
  }
  const reply = recountIncident(context, event)
  if (followup && reply && heard.includes(reply) && event.incidentId) {
    return context.language === 'bg'
      ? 'Това знам за случилото се. За причините ще трябва да чуеш и тях.'
      : 'That’s what I can tell you about what happened. You’ll have to hear their side for the rest.'
  }
  return reply
}

function safetyExplanation(event: Event | undefined, savedIds: string[], bg: boolean) {
  const reasons = event?.safetySaveChoices?.filter(({ targetId }) => savedIds.includes(targetId))
  // Keep the explanation tied to the selected person. A reason for one save can't explain another.
  if (!reasons?.length || savedIds.length !== 1) return ''
  switch (reasons[0].reason) {
    case 'personal_connection':
      return bg
        ? ' Имах лична причина да застана зад този човек.'
        : ' I still cared what happened to them.'
    case 'coalition_value':
      return bg
        ? ' Прецених, че още можем да играем заедно.'
        : ' I thought there was still a way for us to work together in this game.'
    case 'protection_commitment':
      return bg
        ? ' Още чувствах отговорност да помогна.'
        : ' I still felt responsible for keeping them safe.'
    case 'lower_threat':
      return bg
        ? ' Смятах, че другите на блока са по-голям риск за играта ми.'
        : ' I saw the others on the block as a bigger risk to my game.'
    case 'strategic_trade':
      return bg
        ? ' Прецених, че смяната на блока е по-добра за играта ми.'
        : ' I thought changing the block put me in a better position.'
    case 'outside_advice':
      return bg
        ? ' Взех предвид и как другите виждат този вот.'
        : ' What I was hearing about the vote mattered to my decision.'
    case 'close_call':
      return bg
        ? ' Колебаех се до самия край.'
        : ' It was a close call. I could see a case for the other choice too.'
    case 'only_option':
      return bg
        ? ' Това беше единственото възможно спасяване.'
        : ' That was the only person I could take off the block.'
    case 'family':
      return bg
        ? ' Имах лична причина да помогна.'
        : ' I had a personal reason to keep them in the game.'
    case 'self_preservation':
      return bg ? ' Исках да остана в играта.' : ' I wanted to stay in the game.'
  }
}

export function groundDialogueEvidence(
  request: LiveSeasonChatRequest,
  focus: ReturnType<typeof liveDialogueFocus>
): string | undefined {
  if (request.kind !== 'chat') return
  const { context, text } = request
  const bg = context.language === 'bg'
  const { answerIds, events, entities, previous, topic } = focus
  // An answer to a cast question is dialogue. "I" and "you" switch perspective.
  if (answerIds?.some((id) => id === context.humanId || id === context.actor.id)) {
    const priorQuestion = previous?.reply ?? ''
    const choice =
      /\b(?:think|consider|trust|safe|safest|would|should|want|pick|choose|nominat\w*)\b|мислиш|смяташ|вярваш|искаш|избереш|номинир/iu.test(
        priorQuestion
      )
    const names = listNames(
      answerIds.map((id) => {
        if (id === context.humanId)
          return choice ? (bg ? 'себе си' : 'yourself') : bg ? 'ти' : 'you'
        if (id === context.actor.id) return bg ? 'мен' : 'me'
        return displayName(context, id)!
      }),
      context.language
    )
    if (/\b(?:safe|safest)\b|сигур|спокой/iu.test(priorQuestion))
      return previous?.day === context.day
        ? bg
          ? `Мислиш, че ${names} сте в безопасност. Какво те кара да мислиш така?`
          : `So you see ${names} as safe. What's giving you that read?`
        : bg
          ? `Тогава смяташе, че ${names} сте в безопасност. Още ли мислиш така?`
          : `You had ${names} down as safe that day. Do you still see it that way?`
    if (!choice) return bg ? `А, значи ${names}. Разбрах.` : `Oh, so it was ${names}. Got it.`
    return bg
      ? `Ясно, имаш предвид ${names}. Как стигна до този избор?`
      : `Okay, you mean ${names}. What made you pick ${answerIds.length === 1 ? 'that person' : 'that group'}?`
  }
  if (
    safetyTalk.test(topic) &&
    safetyUse.test(topic) &&
    (retrospective.test(text) || (isFollowUp(text) && retrospective.test(topic)))
  ) {
    const candidates = events.filter(
      (event) =>
        /^CEREMONY_SAFETY_(?:USED|DECLINED)$/u.test(event.kind) &&
        (event.actorId === context.actor.id ||
          entities.includes(event.actorId) ||
          event.day === context.day) &&
        (!entities.length ||
          event.targetIds.some((id) => entities.includes(id)) ||
          entities.includes(event.actorId))
    )
    const record = candidates.find((event) => event.actorId === context.actor.id) ?? candidates[0]
    const fallout = events.find(
      (event) =>
        event.kind === 'ALLIANCE_SAFETY_FALLOUT' &&
        event.actorId === context.actor.id &&
        event.day === (record?.day ?? context.day) &&
        (!entities.length || event.targetIds.some((id) => entities.includes(id)))
    )
    const holder =
      record?.actorId ?? fallout?.actorId ?? (context.safetySavedId ? context.safetyWinnerId : null)
    const recordedTargets =
      record?.kind === 'CEREMONY_SAFETY_USED'
        ? record.targetIds
        : (fallout?.targetIds ?? (!record && context.safetySavedId ? [context.safetySavedId] : []))
    const namedTargets = recordedTargets.filter((id) => entities.includes(id))
    const savedIds = namedTargets.length ? namedTargets : recordedTargets
    const saved = listNames(
      savedIds.flatMap((id) => displayName(context, id) ?? []),
      context.language
    )
    if (
      saved &&
      holder === context.actor.id &&
      (!entities.length ||
        savedIds.some((id) => entities.includes(id)) ||
        entities.includes(holder))
    ) {
      const motive = safetyExplanation(
        record?.safetySaveChoices?.length ? record : fallout,
        savedIds,
        bg
      )
      if (fallout)
        return bg
          ? `Аз използвах Силата, за да спася ${saved}.${motive} Спорът ни в съюза остава отворен.`
          : `I did use Safety on ${saved}.${motive} We still have to settle what happened in our alliance.`
      if (motive)
        return bg
          ? `Аз използвах Силата за ${saved}.${motive}`
          : `I did use Safety on ${saved}.${motive}`
      const nomination = events.find(
        (event) =>
          event.kind === 'CEREMONY_NOMINATIONS_LOCKED' &&
          event.day === (record?.day ?? context.day) &&
          savedIds.some((id) => event.targetIds.includes(id))
      )
      const leaderId =
        nomination?.actorId ?? (!record || record.day === context.day ? context.lohId : null)
      const leader = leaderId ? displayName(context, leaderId) : undefined
      const previousPlan =
        /\b(?:hold(?:ing)?|keep(?:ing)?|haven.t decided|for now)\b|запаз|още не/u.test(
          previous?.reply?.toLocaleLowerCase() ?? ''
        )
      if (bg)
        return `Аз използвах Силата, за да спася ${saved}.${leader && leaderId !== holder ? ` Номинацията беше на ${leader}, а аз реших кого да спася.` : ''}`
      return `I did use Safety on ${saved}.${
        leader && leaderId !== holder
          ? ` ${leader} made the nomination, and I made the call to take ${saved} off the block.`
          : previousPlan
            ? ' I was leaning toward holding it earlier and changed my mind at the ceremony.'
            : ''
      }`
    }
    if (record?.kind === 'CEREMONY_SAFETY_DECLINED' && record.actorId === context.actor.id)
      return bg
        ? 'Аз реших да запазя Силата на церемонията.'
        : 'I decided to hold Safety at the ceremony.'
  }

  const dispute = recallDispute(request, focus)
  if (dispute) return dispute

  if (
    context.alliance &&
    nominationTalk.test(text) &&
    /^(?:(?:i\s+(?:think|say|would|want)|we\s+should|(?:do you|would you) (?:agree|support|back)|what do you think)|мисля|според мен|трябва)/iu.test(
      text.trim()
    )
  ) {
    const proposed = namedIds(context, text)
    if (!proposed.length) return undefined
    const talkingBackup = /\b(?:replacement|backup|fallback|alternate)\b|заместник|резерв/iu.test(
      text
    )
    const agendas = talkingBackup
      ? ['replacement', 'replacement_intel', 'backup_plan']
      : ['nominations']
    const shared = events.find(
      (event) =>
        event.day === context.day &&
        event.kind === 'ALLIANCE_STRATEGY_MEETING' &&
        (event.allianceStrategy
          ? agendas.includes(event.allianceStrategy.agenda)
          : event.targetIds.length && proposed.some((id) => event.targetIds.includes(id)))
    )
    if (shared) {
      const strategy = shared.allianceStrategy
      if (strategy) {
        const names = (ids: string[]) =>
          listNames(
            ids.flatMap((id) => displayName(context, id) ?? []),
            context.language
          )
        const slate = names(strategy.targetIds)
        const backup = names(strategy.fallbackTargetIds)
        const newSuggestion = proposed.every(
          (id) => !strategy.targetIds.includes(id) && !strategy.fallbackTargetIds.includes(id)
        )
          ? bg
            ? `Предложението за ${names(proposed)} е ново за групата.`
            : `${names(proposed)} would be a change from what we discussed.`
          : ''
        const advice = names(
          strategy.recommendations.find(({ advisorId }) => advisorId === context.actor.id)
            ?.targetIds ?? []
        )
        return (
          (bg
            ? [
                advice && `Аз предложих ${advice}.`,
                slate && `Съюзът се спря на ${slate}.`,
                backup && `Резервният ни вариант е ${backup}.`,
                newSuggestion,
              ]
            : [
                advice && `I recommended ${advice}.`,
                slate && `Our shortlist was ${slate}.`,
                backup && `We kept ${backup} as a backup.`,
                newSuggestion,
              ]
          )
            .filter(Boolean)
            .join(' ') || undefined
        )
      }
      const discussed = listNames(
        shared.targetIds.flatMap((id) => displayName(context, id) ?? []),
        context.language
      )
      return bg
        ? `Вече обсъдихме ${discussed}. Какво накланя везните за теб?`
        : `We talked about ${discussed} in here. What tips it for you?`
    }
  }
}

import {
  liveRevealedNomineeIds,
  type LiveSeasonChatRequest,
  type LiveSeasonContext,
  type LiveSeasonMessage,
} from '../../src/live/season/protocol'
import type { PublishedResult } from '../../src/types/publishedResult'
import { latestDialogueExchange } from './seasonDialogueEvidence'

type ResultTopic =
  | 'safety_winner'
  | 'leader'
  | 'immunity'
  | 'competition'
  | 'last_place'
  | 'latest'
  | 'block'
  | 'public_save'
  | 'safety_use'
  | 'saved'
  | 'eviction'

const safety = /\b(?:safety|veto|pos)\b|вето|силата за спасение/u
const leader = /\b(?:loh|hoh|leader(?:ship)?|head of (?:the )?hub)\b|лидер/u
const immunity = /\bimmun(?:ity|e)\b|имунитет/u
const winner =
  /\b(?:won|winner|win|holds?|holder|got|belongs to)\b|спечел|победител|държи|притежава/u
const question =
  /\b(?:who|what|which|tell me|did|has|was|is)\b|кой|кого|какво|кажи|дали|^спечели ли/u
const challenge = /\b(?:i|you|u)\b.*\b(?:won|win|got|hold)\b|(?:аз|ти) (?:не )?спечел/u
const clarification =
  /^(?:(?:wait|sorry|no|so|and|чакай|значи)[,\s]+)?(?:wha+t|who|huh|really|what do (?:you|u) mean|are (?:you|u) sure|какво|кой|сериозно|как така)[?!. ]*$/u
const consequence =
  /\b(?:what (?:does|will|would|did) (?:that|this|it) mean|what (?:is|comes|happens) next|what now|what (?:do|should) we do|are we (?:okay|ok|safe))\b|какво означава|какво следва|а сега|какво правим|ще се спасим/u
const lateSafety = new Set([
  'pos_ceremony_results',
  'social_2',
  'live_vote',
  'eviction_results',
  'week_end',
  'final4_eviction',
])

function normalize(text: string) {
  return text.toLocaleLowerCase().trim().replaceAll('’', "'").replace(/\s+/gu, ' ')
}

function resultTopic(text: string): ResultTopic | undefined {
  if (
    /\b(?:if|would|should|tomorrow|will win|gonna win|what if|why)\b|защо|ако|утре/u.test(text) ||
    /\b(?:replacement|saving|going to use|want|prefer)\b|заместник|предпочита/u.test(text)
  )
    return undefined
  if (
    /(?:\b(?:public|audience|viewers|fans)\b.*\b(?:save[ds]?|rescu(?:e|ed))\b|\b(?:save[ds]?|rescued)\b.*\b(?:public|audience|viewers|fans)\b|публиката.*спас|спас.*публиката)/u.test(
      text
    ) &&
    question.test(text)
  )
    return 'public_save'
  if (safety.test(text) && winner.test(text) && (question.test(text) || challenge.test(text)))
    return 'safety_winner'
  if (leader.test(text) && (winner.test(text) || /\b(?:who(?:'s| is)|current)\b|кой е/u.test(text)))
    return 'leader'
  if (immunity.test(text) && winner.test(text) && question.test(text)) return 'immunity'
  if (
    /\b(?:who(?:'s| is| are| was| were) on (?:the )?block|who (?:got|was|were) nominated|who are (?:the )?(?:current |final )?nominees|(?:current|final) (?:block|nominees))\b|кой (?:е|беше) номиниран|кои са номинираните/u.test(
      text
    )
  )
    return 'block'
  if (
    /\b(?:who (?:did|has) .+? save|(?:did|has|was) .+?\b(?:use[ds]?|play(?:ed)?) (?:the )?(?:safety|veto)|was (?:the )?(?:safety|veto) used)\b|кого спаси|използва ли (?:ветото|силата)/u.test(
      text
    )
  )
    return 'safety_use'
  if (/\bwho (?:got|was|were) saved\b|кой беше спасен|кого спасиха/u.test(text)) return 'saved'
  if (
    /\bwho (?:left|went home|got (?:evicted|eliminated)|was (?:evicted|eliminated))\b|кой (?:отпадна|беше изгонен)/u.test(
      text
    )
  )
    return 'eviction'
  if (/\bwho (?:finished|came|placed|was) (?:in )?last\b|кой (?:завърши|е) последен/u.test(text))
    return 'last_place'
  if (
    (question.test(text) && winner.test(text)) ||
    /\bwho (?:got|has) (?:the )?(?:badge|power)\b|кой получи (?:значката|силата)/u.test(text)
  )
    return 'competition'
  if (
    /\b(?:what (?:just )?happened|what was just announced|what did i miss|what's the result)\b|какво (?:стана|се случи|обявиха|пропуснах)|какъв е резултатът/u.test(
      text
    )
  )
    return 'latest'
}

const isCompetition = (event: PublishedResult) =>
  ['loh', 'safety', 'immunity', 'competition'].includes(event.kind)

type Outcome = { text: string; topic: ResultTopic; event?: PublishedResult }
const explicitPast = /\b(?:yesterday|last (?:week|day)|previous day)\b|вчера|миналия ден/u
const mixedQuestion =
  /(?:[?!.]\s*|,?\s+(?:and|but|so|и|а)\s+)(?=(?:who\b|what\b|which\b|can\b|did\b|are\b|how\b|will\b|кого|кой|как|а сега|ще))/u

function readDay(context: LiveSeasonContext, text: string) {
  return explicitPast.test(text) ? context.day - 1 : context.day
}

function resolveResult(
  context: LiveSeasonContext,
  topic: ResultTopic,
  text: string
): Outcome | undefined {
  const bg = context.language === 'bg'
  const say = (en: string, localized: string) => (bg ? localized : en)
  const name = (id: string) => context.cast.find((person) => person.id === id)?.name
  const list = (ids: readonly string[]) =>
    new Intl.ListFormat(context.language).format(ids.flatMap((id) => name(id) ?? []))
  const day = readDay(context, text)
  const today = day === context.day
  const vox = today && context.expansionRules?.format === 'vox' ? context.expansionRules : undefined
  const events = context.actor.events.filter((event) => event.day === day).reverse()
  const published = context.publishedResults?.filter((result) => result.day === day).reverse() ?? []
  const latest = (kind: PublishedResult['kind']) => published.find((event) => event.kind === kind)
  const legacyCompetition = (detail: string) =>
    events.find((event) => event.kind === 'CEREMONY_POWER_WON' && event.detail === detail)?.actorId
  const winnerIds = (kind: 'safety' | 'loh' | 'immunity') => {
    const row = latest(kind)
    if (row) return row.actorIds
    const id =
      kind === 'safety'
        ? (legacyCompetition('Won the Power of Safety.') ?? (today ? context.safetyWinnerId : null))
        : kind === 'loh'
          ? (legacyCompetition('Won Leader of the Hub.') ?? (today ? context.lohId : null))
          : (vox?.immunityId ?? legacyCompetition('Won daily immunity.'))
    return id ? [id] : []
  }
  const fallback = () =>
    today
      ? { topic, text: say('The result hasn’t been announced yet.', 'Резултатът още не е обявен.') }
      : undefined
  const said = (text: string, event?: PublishedResult) => ({ topic, text, event })
  const contestResult = (
    kind: 'safety' | 'loh' | 'immunity' | 'competition',
    ids: readonly string[],
    event?: PublishedResult
  ) => {
    const subject = list(ids)
    if (!subject) return fallback()
    const coLeaders = event?.holderIds ?? (today ? context.coLohIds : undefined) ?? []
    if (
      kind === 'loh' &&
      topic === 'leader' &&
      !winner.test(text) &&
      coLeaders.length > 1 &&
      list(coLeaders)
    ) {
      return said(
        say(list(coLeaders) + ' share the leadership.', list(coLeaders) + ' делят лидерството.'),
        event
      )
    }
    const label = {
      safety: say('Safety', 'Силата за спасение'),
      loh: say('the leadership', 'лидерството'),
      immunity: say('immunity', 'имунитет'),
      competition: event?.contestPart
        ? say(
            'Final Three round ' + event.contestPart,
            'кръг ' + event.contestPart + ' във финалната тройка'
          )
        : say('the competition', 'състезанието'),
    }[kind]
    const speaker = ids.length === 1 && ids[0] === context.actor.id
    const listener = ids.length === 1 && ids[0] === context.humanId
    const formatted = say(
      (speaker ? 'I' : listener ? 'You' : subject) + ' won ' + label + '.',
      (speaker ? 'Аз' : listener ? 'Ти' : subject) +
        (ids.length > 1 ? ' спечелиха ' : ' спечели ') +
        label +
        '.'
    )
    if (kind === 'loh' && event && coLeaders.length > ids.length && list(coLeaders)) {
      return said(
        formatted +
          say(
            ' ' + list(coLeaders) + ' share the power.',
            ' ' + list(coLeaders) + ' делят властта.'
          ),
        event
      )
    }
    if (kind === 'safety' && today && context.expansionRules?.format === 'cupid' && event) {
      const partner = list(
        (event.holderIds ?? []).filter(
          (id) =>
            !ids.includes(id) &&
            context.expansionRules?.format === 'cupid' &&
            context.expansionRules.pairs.some(
              (pair) => pair.includes(id) && ids.some((winnerId) => pair.includes(winnerId))
            )
        )
      )
      if (partner) {
        return said(
          formatted +
            say(
              ' ' + partner + ' shares the Safety protection.',
              ' ' + partner + ' също получава защитата на Силата.'
            ),
          event
        )
      }
    }
    if (kind === 'competition' && vox?.finalFour && event?.contestPart === undefined) {
      return said(
        formatted +
          say(' There’s no immunity at Final Four.', ' Във финалната четворка няма имунитет.'),
        event
      )
    }
    if (kind === 'competition' && vox && event?.kind === 'immunity' && event.contestPart === 3) {
      return said(
        formatted + say(' That earns final immunity.', ' Това носи финалния имунитет.'),
        event
      )
    }
    return said(formatted, event)
  }
  const audienceSave = () => {
    const event = latest('public_save')
    const saved = list(
      event?.targetIds ??
        (today && context.nominationRules?.publicSavedId
          ? [context.nominationRules.publicSavedId]
          : [])
    )
    return saved
      ? said(say('The public saved ' + saved + '.', 'Публиката спаси ' + saved + '.'), event)
      : undefined
  }
  const safetyUse = (includeUnknown: boolean) => {
    const event = published.find(({ kind }) => kind === 'safety_used' || kind === 'safety_declined')
    const legacy = events.find(
      ({ kind }) => kind === 'CEREMONY_SAFETY_USED' || kind === 'CEREMONY_SAFETY_DECLINED'
    )
    const saved = list([
      ...new Set(
        event
          ? published
              .filter(({ kind }) => kind === 'safety_used')
              .reverse()
              .flatMap(({ targetIds }) => targetIds)
          : legacy?.kind === 'CEREMONY_SAFETY_USED'
            ? events
                .filter(({ kind }) => kind === 'CEREMONY_SAFETY_USED')
                .reverse()
                .flatMap(({ targetIds }) => targetIds)
            : today && lateSafety.has(context.phase) && context.safetySavedId
              ? [context.safetySavedId]
              : []
      ),
    ])
    if (saved)
      return said(
        say('Safety was used to save ' + saved + '.', 'Силата беше използвана за ' + saved + '.'),
        event
      )
    if (event?.kind === 'safety_declined' || legacy?.kind === 'CEREMONY_SAFETY_DECLINED')
      return includeUnknown
        ? said(
            say(
              'Safety was held. Nobody came off the block.',
              'Силата беше запазена и никой не беше спасен.'
            ),
            event
          )
        : undefined
    return includeUnknown && today
      ? said(
          say(
            'There’s no announced Safety use to point to.',
            'Още няма обявено използване на Силата.'
          )
        )
      : undefined
  }
  switch (topic) {
    case 'safety_winner':
      return contestResult('safety', winnerIds('safety'), latest('safety'))
    case 'leader':
      if (vox) {
        const immune = vox.immunityId && name(vox.immunityId)
        const noLeader = say('There’s no LOH in Vox Populi.', 'Във Vox Populi няма лидер.')
        return said(
          immune
            ? noLeader + say(' ' + immune + ' has immunity.', ' ' + immune + ' има имунитет.')
            : noLeader
        )
      }
      return contestResult('loh', winnerIds('loh'), latest('loh'))
    case 'immunity':
      if (vox?.finalFour)
        return said(
          say(
            'The Final Four opening competition does not award immunity.',
            'Началното състезание във финалната четворка не дава имунитет.'
          )
        )
      return contestResult('immunity', winnerIds('immunity'), latest('immunity'))
    case 'competition': {
      const round = /(?:\bround\s+|кръг\s+)([123])/u.exec(text)?.[1]
      const askedName = /^(?:what did|какво спечели)\s+(.+?)(?:\s+(?:just )?win)?[?!.]*$/u.exec(
        text
      )?.[1]
      const subject = context.cast.find(({ name: label }) => normalize(label) === askedName)?.id
      const event = published.find(
        (item) =>
          isCompetition(item) &&
          (!round || item.contestPart === Number(round)) &&
          (!subject || item.actorIds.includes(subject))
      )
      if (event) {
        const kind = event.kind as 'safety' | 'loh' | 'immunity' | 'competition'
        return contestResult(event.contestPart ? 'competition' : kind, event.actorIds, event)
      }
      if (!round)
        for (const kind of ['safety', 'immunity', 'loh'] as const) {
          const ids = winnerIds(kind)
          if (ids.length && (!subject || ids.includes(subject))) return contestResult(kind, ids)
        }
      return fallback()
    }
    case 'last_place': {
      const event = published.find((item) => isCompetition(item) && item.lastPlaceId)
      const id =
        event?.lastPlaceId ??
        vox?.automaticNomineeId ??
        (today ? context.nominationRules?.automaticNomineeId : undefined)
      const last = id && name(id)
      return last
        ? said(say(last + ' finished last.', last + ' завърши последен.'), event)
        : today
          ? said(say('Last place wasn’t announced.', 'Последното място не беше обявено.'))
          : undefined
    }
    case 'latest': {
      const event = published[0]
      if (!event) {
        if (today && (context.phase === 'eviction_results' || context.phase === 'week_end'))
          return resolveResult(context, 'eviction', text)
        if (today && context.phase === 'pre_veto_public_save' && audienceSave())
          return audienceSave()
        if (today && lateSafety.has(context.phase) && safetyUse(false)) return safetyUse(false)
        if (today && context.phase === 'nomination_results')
          return resolveResult(context, 'block', text)
        return resolveResult(context, 'competition', text)
      }
      switch (event.kind) {
        case 'public_save':
          return audienceSave()
        case 'nominations':
        case 'replacement':
          return resolveResult(context, 'block', text)
        case 'safety_used':
        case 'safety_declined':
          return safetyUse(true)
        case 'eviction':
          return resolveResult(context, 'eviction', text)
        default:
          return resolveResult(context, 'competition', text)
      }
    }
    case 'block': {
      const event = latest('replacement') ?? latest('nominations')
      const publicRemovals =
        context.phase === 'pre_veto_public_save' && !context.nominationRules?.publicSavedId
          ? (latest('public_save')?.targetIds ?? [])
          : []
      const nominees = today
        ? list(liveRevealedNomineeIds(context).filter((id) => !publicRemovals.includes(id)))
        : ''
      return nominees
        ? said(
            say(
              'The current block is ' + nominees + '.',
              'В момента номинираните са ' + nominees + '.'
            ),
            event
          )
        : today
          ? said(say('There’s no announced block yet.', 'Номинациите още не са обявени.'))
          : undefined
    }
    case 'public_save':
      if (vox)
        return said(
          say(
            'Vox Populi has no separate public save. The audience decides the eviction.',
            'Във Vox Populi няма отделно публично спасяване. Публиката решава кой отпада.'
          )
        )
      return (
        audienceSave() ??
        (today
          ? said(
              context.publicVote
                ? say(
                    'The public save hasn’t been announced.',
                    'Публиката още не е обявила кого спасява.'
                  )
                : say(
                    'There is no public save in this game.',
                    'В тази игра няма спасяване от публиката.'
                  )
            )
          : undefined)
      )
    case 'safety_use':
      return safetyUse(true)
    case 'saved': {
      const publicResult = audienceSave()
      const safetyResult = safetyUse(false)
      return publicResult && safetyResult
        ? said(publicResult.text + ' ' + safetyResult.text, safetyResult.event)
        : (publicResult ?? safetyResult ?? safetyUse(true))
    }
    case 'eviction': {
      const event = latest('eviction')
      const evicted = list(
        event?.targetIds ?? [
          ...new Set(
            events
              .filter(({ kind }) => kind === 'CEREMONY_EVICTION')
              .flatMap(({ targetIds }) => targetIds)
          ),
        ]
      )
      return evicted
        ? said(
            say(
              'The announced exit was ' + evicted + '.',
              'Обявеното изгонване е на ' + evicted + '.'
            ),
            event
          )
        : today
          ? said(
              say(
                'The eviction result hasn’t been announced yet.',
                'Резултатът от изгонването още не е обявен.'
              )
            )
          : undefined
    }
  }
}

function implication(context: LiveSeasonContext, result: Outcome): string {
  const say = (en: string, bg: string) => (context.language === 'bg' ? bg : en)
  const kind = result.event?.kind ?? result.topic
  if (kind === 'safety' || kind === 'safety_winner') {
    if (context.expansionRules?.format === 'vox')
      return say(
        'Using Safety can change the block. The audience still decides who leaves.',
        'Използването на Силата може да промени блока. Публиката решава кой отпада.'
      )
    if (context.nominationRules?.finalFourSafetyDecides) {
      return say(
        'At Final Four, the Safety winner has the sole eviction vote.',
        'Във финалната четворка победителят в Силата има единствения глас за изгонване.'
      )
    }
    if (!lateSafety.has(context.phase)) {
      if (liveRevealedNomineeIds(context).includes(context.actor.id)) {
        return say(
          'I’m still on the block. Until the decision, I’m working on both Safety and the vote.',
          'Още съм сред номинираните. Докато няма решение, мисля и за Силата, и за гласуването.'
        )
      }
      return say(
        'If Safety comes into play, it can change who stays on the block.',
        'Ако Силата влезе в игра, може да промени кой остава номиниран.'
      )
    }
    return say(
      'The Safety win and the decision about using it are separate.',
      'Победата в Силата и решението за нейното използване са отделни.'
    )
  }
  if (kind === 'public_save') {
    return say(
      'The public took someone off the opening block. A later replacement is still possible if the rules allow it.',
      'Публиката свали човек от първоначалните номинации. Той все още може да стане заместник, ако правилата го позволяват.'
    )
  }
  if (kind === 'loh' || kind === 'leader') {
    return context.nominationStage === 'opening'
      ? say(
          'There’s still time to make a case before the nominations are locked.',
          'Все още има време за разговор, преди номинациите да станат окончателни.'
        )
      : ''
  }
  return ''
}

function correctedClaim(request: LiveSeasonChatRequest, proposedReply: string) {
  const { context } = request
  const clauses = normalize(proposedReply).split(/[.!?;]+\s*|,\s*(?=but\b|но )/u)
  for (const clause of clauses) {
    if (
      /\b(?:joking|if|wish|thought|yesterday|might|could|would)\b|шегувам|ако|мислех|вчера|може би/u.test(
        clause
      )
    )
      continue
    const match =
      /^(?:(?:yeah|yes|no|well|baby|да|не)[,\s]+)?(.+?)\s+(?:did win|won|has won|took|holds?|спечелихме|спечелиха|спечелих|спечели|държи)\s+(.+)$/u.exec(
        clause.trim()
      )
    if (!match) continue
    const subject = match[1]
    const object = match[2]
    const topic = safety.test(object)
      ? 'safety_winner'
      : leader.test(object)
        ? 'leader'
        : immunity.test(object)
          ? 'immunity'
          : undefined
    if (!topic) continue
    const id = /^(?:i|аз)$/u.test(subject)
      ? context.actor.id
      : /^(?:you|ти)$/u.test(subject)
        ? context.humanId
        : context.cast.find((person) => normalize(person.name) === subject)?.id
    if (!id) continue
    const canonical = resolveResult(context, topic, '')
    const isHolding = /\bholds?\b|държи/u.test(clause)
    const actual =
      topic === 'leader'
        ? context.coLohIds?.length
          ? context.coLohIds
          : [context.lohId]
        : topic === 'safety_winner'
          ? [context.safetyWinnerId]
          : context.expansionRules?.format === 'vox'
            ? [context.expansionRules.immunityId]
            : []
    const allowed = !isHolding && canonical?.event ? canonical.event.actorIds : actual
    if (
      (topic !== 'immunity' || canonical?.event || context.expansionRules?.format === 'vox') &&
      !allowed.includes(id)
    )
      return canonical?.text
  }
  return undefined
}

/** Resolve public facts from the same announcement the badge and game log show. */
export function groundOfficialLiveResult(
  request: LiveSeasonChatRequest,
  messages: readonly LiveSeasonMessage[],
  proposedReply?: string
): string | undefined {
  if (request.kind !== 'chat') return undefined
  const { context } = request
  const text = normalize(request.text)
  const parts = text.split(mixedQuestion, 3)
  const results = parts.flatMap((part) => {
    const topic = resultTopic(part)
    const result = topic && resolveResult(context, topic, part)
    return result ? [result] : []
  })
  if (results.length) {
    const extra =
      parts.length > 1 && parts.some((part) => consequence.test(part))
        ? implication(context, results[0])
        : ''
    const announced = [
      ...new Set([...results.map((result) => result.text), extra].filter(Boolean)),
    ].join(' ')
    if (parts.length > 1 && parts.some((part) => !resultTopic(part) && !consequence.test(part))) {
      if (!proposedReply) return undefined
      if (correctedClaim(request, proposedReply)) return announced
      if (normalize(proposedReply).startsWith(normalize(announced))) return proposedReply
      return announced + ' ' + proposedReply
    }
    return announced
  }

  if (clarification.test(text) || consequence.test(text)) {
    const previous = latestDialogueExchange(context, messages)
    if (previous?.day === context.day) {
      const previousText = normalize(previous.userText ?? '')
      const topic = resultTopic(previousText.split(mixedQuestion, 1)[0])
      const prior = topic && resolveResult(context, topic, previousText)
      if (prior) return (consequence.test(text) && implication(context, prior)) || prior.text
    }
  }

  return proposedReply ? correctedClaim(request, proposedReply) : undefined
}

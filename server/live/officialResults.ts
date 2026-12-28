import {
  hasLivePublicNominationResult,
  type LiveSeasonChatRequest,
  type LiveSeasonContext,
  type LiveSeasonMessage,
} from '../../src/live/season/protocol'
import { latestDialogueExchange } from './seasonDialogueEvidence'

type ResultTopic = 'safety_winner' | 'leader' | 'block' | 'safety_use' | 'eviction'
const safety = /\b(?:safety|veto|pos)\b|вето|силата за спасение/u
const leader = /\b(?:loh|hoh|leader(?:ship)?|head of (?:the )?hub)\b|лидер/u
const winner =
  /\b(?:won|winner|win|holds?|holder|got|belongs to)\b|спечел|победител|държи|притежава/u
const question = /\b(?:who|what|which|tell me|did|has|was|is)\b|кой|кого|какво|кажи|дали/u
const challenge = /\b(?:i|you|u)\b.*\b(?:won|win|got|hold)\b|(?:аз|ти) (?:не )?спечел/u
const clarification =
  /^(?:(?:wait|sorry|no|so|and|чакай|значи)[,\s]+)?(?:what|who|huh|really|what do (?:you|u) mean|are (?:you|u) sure|какво|кой|сериозно|как така)[?!. ]*$/u
const laterThanSafety = new Set([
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
    /\b(?:if|would|should|tomorrow|yesterday|last (?:week|day)|previous|will win|gonna win|what if|why)\b|вчера|минал|защо|ако|утре/u.test(
      text
    ) ||
    /\b(?:nominate|replacement|saving|going to use|want|prefer)\b|заместник|предпочита/u.test(text)
  )
    return undefined
  if (safety.test(text) && winner.test(text) && (question.test(text) || challenge.test(text)))
    return 'safety_winner'
  if (leader.test(text) && (winner.test(text) || /\b(?:who(?:'s| is)|current)\b|кой е/u.test(text)))
    return 'leader'
  if (
    /\b(?:who(?:'s| is| are| was| were) on (?:the )?block|who (?:got|was|were) nominated|who are (?:the )?(?:current |final )?nominees|(?:current|final) (?:block|nominees))\b|кой (?:е|беше) номиниран|кои са номинираните/u.test(
      text
    )
  )
    return 'block'
  if (
    /\b(?:who (?:got|was|were) saved|who (?:did|has) .+? save|(?:did|has|was) .+?\b(?:use[ds]?|play(?:ed)?) (?:the )?(?:safety|veto)|was (?:the )?(?:safety|veto) used)\b|кой беше спасен|кого спаси|използва ли (?:ветото|силата)/u.test(
      text
    )
  )
    return 'safety_use'
  if (
    /\bwho (?:left|went home|got (?:evicted|eliminated)|was (?:evicted|eliminated))\b|кой (?:отпадна|беше изгонен)/u.test(
      text
    )
  )
    return 'eviction'
  return undefined
}

function formatResult(context: LiveSeasonContext, topic: ResultTopic): string {
  const bg = context.language === 'bg'
  const say = (en: string, localized: string) => (bg ? localized : en)
  const name = (id: string) => context.cast.find((person) => person.id === id)?.name
  const list = (ids: readonly string[]) =>
    new Intl.ListFormat(context.language).format(ids.flatMap((id) => name(id) ?? []))
  const competitionWinner = (detail: string) =>
    [...context.actor.events]
      .reverse()
      .find(
        (event) =>
          event.day === context.day &&
          event.kind === 'CEREMONY_POWER_WON' &&
          event.detail === detail
      )?.actorId
  const role = (id: string | null, en: string, localized: string) => {
    const winnerName = id && name(id)
    if (!winnerName)
      return say('The result hasn’t been announced yet.', 'Резултатът още не е обявен.')
    if (id === context.humanId) return say('You won ' + en + '.', 'Ти спечели ' + localized + '.')
    if (id === context.actor.id) return say('I won ' + en + '.', 'Аз спечелих ' + localized + '.')
    return say(winnerName + ' won ' + en + '.', winnerName + ' спечели ' + localized + '.')
  }
  switch (topic) {
    case 'safety_winner':
      return role(
        competitionWinner('Won the Power of Safety.') ?? context.safetyWinnerId,
        'Safety',
        'Силата за спасение'
      )
    case 'leader': {
      const leaders = list(context.coLohIds ?? [])
      return leaders && (context.coLohIds?.length ?? 0) > 1
        ? say(leaders + ' share the leadership.', leaders + ' делят лидерството.')
        : role(context.lohId, 'the leadership', 'лидерството')
    }
    case 'block': {
      const nominees = hasLivePublicNominationResult(context.phase) ? list(context.nomineeIds) : ''
      return nominees
        ? say(
            'The current block is ' + nominees + '.',
            'В момента номинираните са ' + nominees + '.'
          )
        : say('There’s no announced block yet.', 'Номинациите още не са обявени.')
    }
    case 'safety_use': {
      const events = context.actor.events.filter(({ day }) => day === context.day)
      const saved =
        list([
          ...new Set(
            events
              .filter(({ kind }) => kind === 'CEREMONY_SAFETY_USED')
              .flatMap(({ targetIds }) => targetIds)
          ),
        ]) ||
        (laterThanSafety.has(context.phase) && context.safetySavedId
          ? list([context.safetySavedId])
          : '')
      if (saved)
        return say(
          'Safety was used to save ' + saved + '.',
          'Силата беше използвана за ' + saved + '.'
        )
      if (events.some(({ kind }) => kind === 'CEREMONY_SAFETY_DECLINED'))
        return say(
          'Safety was held. Nobody came off the block.',
          'Силата беше запазена и никой не беше спасен.'
        )
      return say(
        'There’s no announced Safety use to point to.',
        'Още няма обявено използване на Силата.'
      )
    }
    case 'eviction': {
      const evicted = list([
        ...new Set(
          context.actor.events
            .filter(({ day, kind }) => day === context.day && kind === 'CEREMONY_EVICTION')
            .flatMap(({ targetIds }) => targetIds)
        ),
      ])
      return evicted
        ? say(
            'The announced exit was ' + evicted + '.',
            'Обявеното изгонване е на ' + evicted + '.'
          )
        : say(
            'The eviction result hasn’t been announced yet.',
            'Резултатът от изгонването още не е обявен.'
          )
    }
  }
}

/** Public results are read from the game before a model can turn them into a dispute. */
export function groundOfficialLiveResult(
  request: LiveSeasonChatRequest,
  messages: readonly LiveSeasonMessage[],
  proposedReply?: string
): string | undefined {
  if (request.kind !== 'chat') return undefined
  const { context } = request
  const text = normalize(request.text)
  const direct = resultTopic(text)
  if (direct) return formatResult(context, direct)

  const previous = clarification.test(text) ? latestDialogueExchange(context, messages) : undefined
  if (previous?.day === context.day) {
    const topic = resultTopic(normalize(previous.userText ?? ''))
    if (topic) return formatResult(context, topic)
    // Short repairs can follow a recorded factual answer across consecutive turns.
    const grounded = (['safety_winner', 'leader', 'block', 'safety_use', 'eviction'] as const).find(
      (kind) => previous.reply === formatResult(context, kind)
    )
    if (grounded) return formatResult(context, grounded)
  }

  if (
    !proposedReply ||
    /\b(?:joking|if|wish|thought)\b|шегувам|ако|мислех/u.test(normalize(proposedReply))
  )
    return
  const claims = normalize(proposedReply)
  for (const [topic, term, winnerId] of [
    ['safety_winner', safety, context.safetyWinnerId],
    ['leader', leader, context.lohId],
  ] as const) {
    const assertedId =
      /(?:^|[.!?—]\s*)(?:(?:yeah|no|baby)[,\s]+)?(?:i (?:did )?won|i hold|аз спечелих)\b/u.test(
        claims
      )
        ? context.actor.id
        : /(?:^|[.!?—]\s*)you (?:won|hold)\b|^ти спечели/u.test(claims)
          ? context.humanId
          : null
    if (
      assertedId &&
      term.test(claims) &&
      assertedId !== winnerId &&
      (topic !== 'leader' || !context.coLohIds?.includes(assertedId))
    )
      return formatResult(context, topic)
  }
  return undefined
}

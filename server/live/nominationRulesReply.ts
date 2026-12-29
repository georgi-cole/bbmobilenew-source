import { mentionsLiveAllianceName } from '../../src/live/season/allianceInvitation'
import { readLiveNominationStatement } from '../../src/live/season/nominationStatement'
import {
  hasLivePublicNominationResult,
  type LiveSeasonChatRequest,
  type LiveSeasonMessage,
} from '../../src/live/season/protocol'
import { latestDialogueExchange } from './seasonDialogueEvidence'

const whyNomination =
  /\bwhy (?:did|would) (?:you|u) (?:nominate|put)\b|\bwhy (?:am|was) i (?:nominated|on the block)\b|защо (?:ме номинира|съм номиниран|съм на блока|номинира)/iu
const me = /\b(?:me|myself|am i|was i)\b|(?:^|\s)(?:ме|мен|съм)(?=[\s?.!]|$)/iu
const clarify =
  /^(?:wha+t|what do you mean|how so|meaning|explain|какво|какво имаш предвид|как така)[?!.\s]*$/iu
const past = /\b(?:yesterday|last (?:round|day|week)|day\s+\d+)\b|вчера|предишн|ден\s+\d+/iu
const coalition =
  /\b(?:alliance|pact|duo|working together|a pair|vot(?:e|ing) together|locked in)\b|съюз|алианс|пакт|заедно/iu
const cooperation =
  /\b(?:stick together|split them|pick us off|one by one|split (?:the|their) (?:pair|votes)|need (?:each other|to work together)|they(?:'ll| will)\s+\w+\s+us)\b|да се държим заедно|да ги разделим|ще ни (?:изгонят|махнат)|един по един/iu
const onlyFour =
  /\b(?:only (?:four|4)|(?:no|aren't any) (?:other|more) (?:names|players|people)|no one (?:else|left)|just (?:us|four|4))\b|само четирима|само 4|няма друг/iu

export function groundNominationRules(
  request: LiveSeasonChatRequest,
  messages: readonly LiveSeasonMessage[]
): string | undefined {
  if (request.kind !== 'chat') return
  const { context: c, text } = request
  const rules = c.nominationRules
  if (!rules) return
  const previous = latestDialogueExchange(c, messages)
  const previousUser =
    previous?.day === c.day && previous.phase === c.phase ? previous.userText : undefined
  const say = (en: string, bg: string) => (c.language === 'bg' ? bg : en)
  const name = (id: string) => c.cast.find((person) => person.id === id)?.name ?? id
  const list = (ids: string[]) => new Intl.ListFormat(c.language).format(ids.map(name))
  const namesIn = (message: string) =>
    c.cast.filter(({ name }) => mentionsLiveAllianceName(message, name)).map(({ id }) => id)
  const topic = clarify.test(text.trim()) && previousUser ? previousUser : text

  if (hasLivePublicNominationResult(c.phase) && whyNomination.test(topic) && !past.test(topic)) {
    const subjects = [
      ...new Set([...(me.test(topic) ? [c.humanId] : []), ...namesIn(topic)]),
    ].filter((id) => id !== c.actor.id)
    if (subjects.length === 1) {
      const [subject] = subjects
      if (subject === rules.automaticNomineeId)
        return say(
          `${name(subject)} went on the opening block automatically after the competition. That slot was already set when the LOH made the other nominations.`,
          `${name(subject)} попадна автоматично сред първите номинирани след състезанието. Това място вече беше определено, когато ЛОХ направи останалите номинации.`
        )
      if (rules.forcedOwnNomineeIds?.includes(subject))
        return say(
          subject === c.humanId
            ? 'I had to fill every available spot with the only eligible people. Your name was on that list, so I had no alternative.'
            : `${name(subject)} was one of the only eligible people. The rules required me to fill all the spots, so I had no alternative.`,
          subject === c.humanId
            ? 'Трябваше да запълня всички места с единствените допустими играчи. Ти беше сред тях и нямах друг избор.'
            : `${name(subject)} беше сред единствените допустими играчи. Трябваше да запълня всички места и нямах друг избор.`
        )
    }
  }

  if (rules.opening && c.humanId === c.lohId) {
    const plan = readLiveNominationStatement(topic, c.cast)
    if (plan) {
      const chosen = plan.targetIds.filter(
        (id) => id !== rules.automaticNomineeId && id !== c.lohId && c.activeIds.includes(id)
      )
      const outside = plan.targetIds.filter(
        (id) => id !== rules.automaticNomineeId && !chosen.includes(id)
      )
      const automatic =
        rules.automaticNomineeId && plan.targetIds.includes(rules.automaticNomineeId)
          ? say(
              `${name(rules.automaticNomineeId)} already has the automatic nomination. That doesn't use one of your picks.`,
              `${name(rules.automaticNomineeId)} вече има автоматична номинация. Това не заема място от твоя избор.`
            )
          : undefined
      const heard = chosen.length
        ? say(
            `You're considering ${list(chosen)} for your LOH nominations.`,
            `Обмисляш ${list(chosen)} за своите номинации като ЛОХ.`
          )
        : undefined
      const invalid = outside.length
        ? say(
            `You can't nominate ${list(outside)} this round.`,
            `В този кръг не можеш да номинираш ${list(outside)}.`
          )
        : undefined
      const remaining = rules.opening.slots - chosen.length
      const slots =
        remaining === 0
          ? undefined
          : say(
              remaining < 0
                ? `You can choose only ${rules.opening.slots}.`
                : `You still have ${remaining} ${remaining === 1 ? 'spot' : 'spots'} to fill.`,
              remaining < 0
                ? `Можеш да избереш само ${rules.opening.slots}.`
                : `Остават ти ${remaining} ${remaining === 1 ? 'място' : 'места'} за избор.`
            )
      const defense = plan.defendedIds.length
        ? say(
            `And I hear you want to keep ${list(plan.defendedIds)} safe.`,
            `Разбирам, че искаш да запазиш ${list(plan.defendedIds)} извън блока.`
          )
        : undefined
      return [automatic, heard, invalid, slots, defense].filter(Boolean).join(' ')
    }
  }

  if (
    !rules.finalFourSafetyDecides ||
    !c.activeIds.includes(c.humanId) ||
    !c.activeIds.includes(c.actor.id)
  )
    return
  const rivals = c.activeIds.filter((id) => id !== c.humanId && id !== c.actor.id)
  const pairIn = (message: string) => {
    const named = namesIn(message)
    return rivals.every((id) => named.includes(id)) && coalition.test(message)
  }
  const madeCase = pairIn(topic) && cooperation.test(topic)
  const clarifiedCase =
    previousUser &&
    onlyFour.test(text) &&
    (pairIn(previousUser) ||
      (onlyFour.test(previousUser) && previous?.reply && pairIn(previous.reply)))
  if (rivals.length !== 2 || (!madeCase && !clarifiedCase)) return
  const together = say(
    `If ${list(rivals)} are working together, you and I are their only other options. Splitting them gives both of us a better shot.`,
    `Ако ${list(rivals)} играят заедно, единствените им други мишени сме ти и аз. Ако ги разделим, шансът ни се подобрява.`
  )
  if (c.phase === 'final4_eviction' && c.safetyWinnerId) {
    const voter = c.safetyWinnerId
    const block = list(c.nomineeIds)
    return (
      together +
      ' ' +
      (voter === c.actor.id
        ? say(
            `I have the sole vote and can evict one of ${block}.`,
            `Само аз гласувам и мога да изгоня един от ${block}.`
          )
        : voter === c.humanId
          ? say(
              `You have the sole vote and can evict one of ${block}.`,
              `Само ти гласуваш и можеш да изгониш един от ${block}.`
            )
          : say(
              `The sole vote belongs to ${name(voter)}, who can evict one of ${block}.`,
              `Само ${name(voter)} гласува и може да изгони един от ${block}.`
            ))
    )
  }
  const forcedOpening = rules.opening?.allChoicesRequired && c.lohId === c.actor.id
  const constraints = forcedOpening
    ? say(
        rules.automaticNomineeId
          ? `${name(rules.automaticNomineeId)} is already the automatic nominee. The rules leave me exactly enough eligible people to fill my own slots.`
          : 'The rules leave me exactly enough eligible people to fill my nomination slots.',
        rules.automaticNomineeId
          ? `${name(rules.automaticNomineeId)} вече има автоматична номинация. За моите места остават точно толкова допустими играчи, колкото трябва да избера.`
          : 'За моите места остават точно толкова допустими играчи, колкото трябва да избера.'
      )
    : undefined
  const audience =
    c.publicVote && !rules.publicSavedId
      ? say(
          'The audience can still change who is on the block.',
          'Публиката още може да промени кой е на блока.'
        )
      : undefined
  const safety = say(
    'The Safety winner gets the sole eviction vote.',
    'Победителят в Safety има единствения глас за изгонване.'
  )
  return [together, constraints, audience, safety].filter(Boolean).join(' ')
}

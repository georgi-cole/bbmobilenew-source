import type {
  LiveSeasonChatRequest,
  LiveSeasonIncomingTopic,
  LiveSeasonMessage,
} from '../../src/live/season/protocol'
import { compareSocialClock } from '../../src/social/reality/clock'
import { SCENE_DEFINITIONS } from '../../src/social/incomingSceneDefinitionBank'

const directTopic =
  /\b(?:my name|that heat|this heat|heat on me|protect me|that warning|you warned me|heads[ -]up|that message|when you messaged me)\b|името ми|кой ме натиска|този натиск|ще ме пазиш|ме предупреди/iu
const askForOrigin =
  /\b(?:who|what|why|how|details?|meaning|explain)\b|кой|кого|как|защо|подробност|обясни/iu
const shortFollowUp =
  /^(?:(?:but |so )?(?:who|why|how|what happened|what do (?:you|u) mean|what did (?:you|u) mean)(?: exactly| though| said that| told (?:you|u))?|(?:tell me|give me) (?:more|(?:the )?details)|(?:а |но )?(?:кой|защо|как|какво стана|какво имаш предвид|кажи ми повече)(?: точно)?)[?!.\s]*$/iu
const topicClarification =
  /^(?:about what|what about|what (?:was|is) that about|what were (?:you|u) talking about|which warning|за какво|за кое|какво беше това)[?.! ]*$/iu
const removeAddress = (text: string) =>
  text
    .trim()
    .replace(/[, ]+(?:my love|babe|baby|darling|love|скъпи|скъпа|любов моя)([?.!]*)$/iu, '$1')
const asksForSupport =
  /\b(?:what (?:can|could|will|would) (?:you|u) do|how (?:can|could|will|would) (?:you|u) (?:help|protect))\b|как (?:можеш|ще) (?:да помогнеш|ме пазиш)/iu
const asksForEvidence =
  /\b(?:details?|evidence|proof|how do (?:you|u) know|did (?:you|u) hear|are (?:you|u) sure|what (?:exactly )?was said)\b|подробност|доказателств|откъде знаеш|сигурен ли|сигурна ли/iu

/** Give each follow-up a different part of the same evidence, including where it runs out. */
function protectionAccount(
  basis: LiveSeasonIncomingTopic['basis'],
  source: string | undefined,
  bg: boolean
) {
  if (source && basis === 'witnessed_campaign') {
    return bg
      ? {
          source: `${source} поиска гласове срещу теб. Чух го лично и затова ти писах. Не знам кой вече се е навил.`,
          evidence:
            'Чух искането лично. Мога да потвърдя, че са търсили подкрепа срещу теб, но нямам потвърден глас или списък с хора, които са се съгласили.',
        }
      : {
          source: `${source} asked for votes against you. I heard it myself, so I wanted to give you a heads-up. I don’t know who’s agreed yet.`,
          evidence:
            'What I heard was a pitch to vote you out. That tells me someone was trying to line up votes. I don’t have anyone on record agreeing to it.',
        }
  }
  if (source && basis === 'public_nomination') {
    return bg
      ? {
          source: `Имах предвид номинацията ти от ${source}. Предложих да ти помогна, ако това се пренесе и в гласуването.`,
          evidence:
            'Имах предвид обявената номинация. Знаем кой те сложи на блока, но от това не става ясно кой би гласувал срещу теб.',
        }
      : {
          source: `I meant ${source} putting you on the block. I was offering to help if that carried over into the vote.`,
          evidence:
            'I was going off the ceremony itself. We know who put you on the block. I haven’t verified anyone’s vote.',
        }
  }
  if (basis === 'confidential_campaign') {
    return bg
      ? {
          source:
            'Чух лично да искат гласове срещу теб. Затова ти писах. Ако ти кажа кой, ще стане ясно и кой ми се е доверил.',
          evidence:
            'Искаха подкрепа за изгонването ти. Това мога да ти кажа от първа ръка. Нямам потвърждение, че са си осигурили гласове.',
        }
      : {
          source:
            'I heard someone ask for votes against you. That’s why I came to you. Naming them would give away who trusted me with it.',
          evidence:
            'I can tell you what they were trying to do. They were looking for support to vote you out. I can’t confirm that anyone agreed to it.',
        }
  }
  return bg
    ? {
        source:
          'Имах предвид, че може да повдигнат името ти. Това беше моя преценка. Нямам потвърден източник, когото да назова.',
        evidence:
          'Заговорих те заради риск, който аз усещам. Нямах конкретна заплаха или искане за гласове срещу теб, което да потвърдя.',
      }
    : {
        source:
          'I thought your name might come up. That was my read of the room. I don’t have a confirmed source I can point you to.',
        evidence:
          'I wanted to check where we stood in case anyone made a move. I didn’t have a specific threat or vote pitch that I could verify.',
      }
}

const sceneCopy: Record<string, { en: string; bg: string }> = {
  targeted_snark: {
    en: 'I meant how your moves are starting to draw attention. That was my read of your game.',
    bg: 'Имах предвид, че ходовете ти започват да привличат внимание. Това е моя преценка.',
  },
  ignored_warning: {
    en: 'I meant the distance between us. I’ve been wondering where I stand with you.',
    bg: 'Имах предвид дистанцията между нас. Чудя се как стоят нещата помежду ни.',
  },
  nomination_aftershock: {
    en: 'I meant the nomination. I wanted to talk about what it changes between us.',
    bg: 'Имах предвид номинацията. Исках да обсъдим какво променя между нас.',
  },
}

function incomingAccount(topic: LiveSeasonIncomingTopic, name: string | undefined, bg: boolean) {
  const scenarioKey = topic.scenarioKey
  const scene =
    scenarioKey && Object.hasOwn(SCENE_DEFINITIONS, scenarioKey)
      ? SCENE_DEFINITIONS[scenarioKey]
      : undefined
  const authored =
    scenarioKey && Object.hasOwn(sceneCopy, scenarioKey) ? sceneCopy[scenarioKey] : undefined
  const subject = name ? (bg ? ' Става дума за ' + name + '.' : ' I meant ' + name + '.') : ''
  const topicName = scene?.topic.replace(/\btheir\b/g, 'my').replace('the two of you', 'us')
  const fallback = bg
    ? 'Имах предвид ' +
      (topic.purpose === 'relationship'
        ? 'отношенията ни'
        : topic.purpose === 'strategy'
          ? 'решението, което обсъждахме'
          : 'ситуацията, която споменах') +
      '.'
    : topicName
      ? 'I was talking about ' + topicName + '.'
      : 'I was following up on what I mentioned in that message.'
  return {
    source: (authored ? (bg ? authored.bg : authored.en) : fallback) + subject,
    evidence:
      topic.detail ??
      (bg
        ? 'Това е, което мога да ти кажа за повода. Нямам други потвърдени подробности.'
        : 'That’s what I meant in that message. I don’t have more confirmed details to add.'),
  }
}

/** Use the origin the player opened, with the addressee and certainty fixed by game evidence. */
export function groundIncomingTopicReply(
  request: LiveSeasonChatRequest,
  messages: readonly LiveSeasonMessage[]
): string | undefined {
  const c = request.context
  const topic = c.actor.incomingTopic
  if (c.alliance || request.kind !== 'chat' || !topic || (!topic.purpose && !topic.scenarioKey))
    return undefined
  const protection = topic.purpose === 'protection' && topic.subjectId === c.humanId
  const text = removeAddress(request.text)
  const references = (value: string) => directTopic.test(value) && askForOrigin.test(value)
  const bg = c.language === 'bg'
  const source = c.cast.find((player) => player.id === topic.sourceId)?.name
  const subject = c.cast.find((player) => player.id === topic.subjectId && !player.isHuman)?.name
  const account = protection
    ? protectionAccount(topic.basis, source, bg)
    : incomingAccount(topic, subject, bg)
  const recentTurns = [...(c.actor.canonicalConversation ?? [])].reverse()
  const focusRequestId = topic.openedAfterRequestId ?? topic.requestId
  const openingIndex = recentTurns.findIndex((entry) => entry.requestId === focusRequestId)
  const afterOpening = openingIndex < 0 ? recentTurns : recentTurns.slice(0, openingIndex)
  const recent = [...messages]
    .reverse()
    .filter(
      (entry) =>
        entry.targetId === c.actor.id && !entry.allianceId && compareSocialClock(entry, topic) >= 0
    )
  const previous = afterOpening.find((entry) => entry.userText)
  const externalOpening = recent.findIndex((entry) => entry.requestId === focusRequestId)
  const external = (
    externalOpening >= 0 ? recent.slice(0, externalOpening) : openingIndex >= 0 ? [] : recent
  ).find((entry) => entry.role === 'user')
  const prior = previous?.userText ?? external?.text
  const priorReply =
    previous?.reply ??
    recent.find((entry) => entry.role === 'assistant' && entry.requestId === external?.requestId)
      ?.text
  const groundedPreviously = priorReply === account.source || priorReply === account.evidence
  const continuing = groundedPreviously || Boolean(prior && references(prior))
  const short = shortFollowUp.test(text) || topicClarification.test(text)
  const supportQuestion = protection && asksForSupport.test(text)
  const evidenceQuestion = asksForEvidence.test(text)
  if (
    !references(text) &&
    !(
      (short || supportQuestion || evidenceQuestion) &&
      ((!prior && (openingIndex >= 0 || externalOpening >= 0)) || continuing)
    )
  )
    return undefined

  if (supportQuestion) {
    return bg
      ? 'С онова съобщение предложих да поговорим за подкрепа, ако се наложи. Самото съобщение не беше обещание за глас или за използване на Силата.'
      : 'In that message I offered to talk about what support I could give if it came to that. The message itself wasn’t a promise about my vote or Safety.'
  }
  if (priorReply === account.evidence && !/\bwho\b|кой|кого/iu.test(text)) {
    return bg
      ? 'Това е всичко, което мога да потвърдя засега. Останалото би било догадки.'
      : 'That’s as far as my information goes right now. Anything beyond that would be guessing.'
  }
  return continuing && (evidenceQuestion || short || priorReply === account.source)
    ? account.evidence
    : account.source
}

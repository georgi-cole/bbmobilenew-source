import { mentionsLiveAllianceName } from '../../src/live/season/allianceInvitation'
import type { LiveSeasonChatRequest, LiveSeasonContext } from '../../src/live/season/protocol'

const pactTalk = /\bpacts?\b|\bside deals?\b|пакт|договорка/iu
const ownStatusQuestion =
  /^(?:\s*(?:hey|so|be honest)[, ]+)*(?:are (?:you|u)|r (?:you|u)|do (?:you|u) have|have (?:you|u) got|is there|who(?:'s| is| are)|how many|tell me (?:if|who)|(?:ти )?(?:имаш ли|в пакт ли си)|с кого|с кой|кой|кажи ми дали)(?=\s|$)/iu
const partnerPhrase = /(?:\b(?:with|between)|(?:^|\s)(?:със|с|между))\s+(.+)$/iu
const isListener = /^(?:me|us|мен|мене|нас)(?=$|\s|[?.!,])/iu
const proposedChange =
  /\b(?:want to|would like|going to|looking to|open to|make|form|start|ready to|join)\b|искаш ли|да направим|да направите|да сключим/iu

function pactDisclosureIsOpen(context: LiveSeasonContext) {
  if (context.alliance || !context.actor.ownPacts) return false
  const relationship = context.actor.relationships.find(
    ({ targetId }) => targetId === context.humanId
  )
  return (
    !!relationship &&
    relationship.trust >= 55 &&
    relationship.warmth >= 45 &&
    relationship.suspicion <= 35
  )
}

/** Give language generation only names the speaker is willing to discuss with this listener. */
export function pactAudienceKnowledge(context: LiveSeasonContext, message: string) {
  if (context.alliance || !context.actor.ownPacts || !pactTalk.test(message)) return undefined
  const openlyDiscussesPacts = pactDisclosureIsOpen(context)
  const partnerNames = context.actor.ownPacts
    .filter(({ knownToListener }) => knownToListener || openlyDiscussesPacts)
    .flatMap(({ partnerId }) => context.cast.find(({ id }) => id === partnerId)?.name ?? [])
  return { partnerNames, openlyDiscussesPacts }
}

export function groundOwnPactReply(request: LiveSeasonChatRequest): string | undefined {
  const { context: c, kind, text } = request
  if (
    kind !== 'chat' ||
    !pactTalk.test(text) ||
    !ownStatusQuestion.test(text) ||
    proposedChange.test(text)
  )
    return undefined

  const bg = c.language === 'bg'
  const guarded = bg
    ? 'Говоря за такива договорки насаме с хората, които засягат.'
    : 'I only discuss personal pacts with the people they concern.'
  if (c.alliance) return guarded

  const phrase = text.trim().match(partnerPhrase)?.[1] ?? ''
  const withListener = isListener.test(phrase)
  const named = c.cast.filter(
    ({ id, name }) =>
      id !== c.actor.id && [id, name].some((value) => mentionsLiveAllianceName(phrase, value))
  )
  const partner = withListener ? c.cast.find(({ id }) => id === c.humanId) : named[0]
  if (!partner || named.length > 1 || (withListener && named.some(({ id }) => id !== c.humanId)))
    return guarded
  if (!c.actor.ownPacts) return guarded
  const fact = c.actor.ownPacts.find(({ partnerId }) => partnerId === partner.id)
  if (partner.id !== c.humanId && !fact?.knownToListener && !pactDisclosureIsOpen(c)) return guarded
  if (partner.id === c.humanId)
    return bg
      ? fact
        ? 'Да. Двамата имаме личен пакт.'
        : 'Нямаме личен пакт помежду си.'
      : fact
        ? 'Yes. We have a personal pact.'
        : 'The two of us don’t have a personal pact.'
  return bg
    ? fact
      ? `Да, имам личен пакт с ${partner.name}.`
      : `Нямам личен пакт с ${partner.name}.`
    : fact
      ? `Yes, I have a personal pact with ${partner.name}.`
      : `I don’t have a personal pact with ${partner.name}.`
}

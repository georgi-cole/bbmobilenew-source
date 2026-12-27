import { hasLiveInvitationTerms, mentionsLiveAllianceName } from './allianceInvitation'
import type { LiveConversationIntent } from './conversationTypes'
import type { LiveSeasonCastMember, LiveSeasonContext, LiveSeasonReplyEffect } from './protocol'

const groupWords =
  /\b(?:alliance|group|trio|three[- ]way|three of us)\b|(?:^|\s)(?:съюз|алианс|група|тройка|тримата)(?=\s|$|[,.!?])/iu
const expand =
  /\b(?:turn|convert|expand|upgrade|make|start|build|form(?:ing)?|bring|ask|invite|talk to|check with)\b|(?:^|\s)(?:направим|направите|създадем|създадете|превърнем|разширим|попитай|говори с|покани)(?=\s|$|[,.!?])/iu
const formation =
  /\b(?:(?:turn|convert) [^.!?]{1,60} into|expand|upgrade|start|build|form(?:ing)?|join (?:a new|a) (?:group|alliance)|(?:a|a new) (?:alliance|group) with us|make (?:a|an|it)|three of us|us three|trio|three[- ]way|you[ ,]+me[ ,]+and|me[ ,]+you[ ,]+and)\b|(?:^|\s)(?:направим|направите|създадем|създадете|превърнем|разширим|тримата)(?=\s|$|[,.!?])/iu
const inviteThird =
  /\b(?:ask|talk to|check with|bring|invite)\b|(?:^|\s)(?:попитай|говори с|покани)(?=\s|$|[,.!?])/iu
const explicitThird =
  /\b(?:three[- ]way|third (?:member|person)|trio|three of us|us three)\b|(?:^|\s)(?:тримата|тройка|трети)(?=\s|$|[,.!?])/iu
const exploring =
  /^(?:why (?:not|don't (?:we|you))|what (?:if|about)|could (?:we|this)|how about|защо не|ами ако|можем ли)(?=\s|[,.!?]|$)/iu
const reject =
  /\b(?:don['’]t|do not|never|not yet|hold off|avoid|shouldn't)\b|(?:^|\s)(?:недей|не искам|още не)(?=\s|$|[,.!?])/iu
const askToJoin =
  /^(?:i want in|i['’]m in|count me in|i want to join|искам и аз|включи ме)[.!?\s]*$/iu
const proceed =
  /^(?:(?:yes|yeah|yep|sure|ok(?:ay)?)[,\s]+)?(?:i want in|i want to join|i['’]m in|count me in|go ahead|do it|please do|(?:go )?ask (?:them|him|her)|yes|yeah|yep|sure|ok(?:ay)?|искам да участвам|искам да вляза|искам и аз|включи ме|попитай (?:го|я|ги)|да|добре)[.!?\s]*$/iu

function readLiveGroupSponsorship(
  message: string,
  participants: readonly LiveSeasonCastMember[],
  humanId: string,
  sponsorId: string,
  previousUserText?: string
) {
  const candidates = participants.filter(
    ({ isHuman, id }) => !isHuman && id !== humanId && id !== sponsorId
  )
  const proposal = (input: string) => {
    const text = input.trim().replace(/\s+/gu, ' ')
    const opening = text.match(exploring)?.[0]
    // “What if we…” and “ask them if they would…” start questions rather than set conditions.
    const terms = text
      .slice(opening?.length ?? 0)
      .replace(/\bif (?=(?:they|he|she) (?:would|might|could|wants? to)\b)/iu, 'whether ')
    const asksConsultation = inviteThird.test(text)
    if (
      reject.test(terms) ||
      hasLiveInvitationTerms(terms) ||
      /\b(?:called|name (?:it|the alliance|the group))\b/iu.test(text) ||
      !groupWords.test(text) ||
      !expand.test(text) ||
      !formation.test(text)
    )
      return null
    const referredMembers = candidates.filter((member) =>
      mentionsLiveAllianceName(text, member.name)
    )
    if (!referredMembers.length && !explicitThird.test(text)) return null
    const evenWhenAsking = /^(?:why not|what (?:if|about)|how about|защо не|ами ако)/iu.test(text)
    return {
      member: referredMembers.length === 1 ? referredMembers[0] : undefined,
      confirm: Boolean(opening) && (!asksConsultation || evenWhenAsking),
    }
  }

  const direct = proposal(message)
  if (direct) return direct
  if (!previousUserText) return null
  const previous = proposal(previousUserText)
  if (!previous) return null
  const answer = message.trim()
  if (previous.member)
    return previous.confirm && proceed.test(answer)
      ? { member: previous.member, confirm: false }
      : null
  const possibleName = answer
    .replace(/^(?:i mean|just|how about|имам предвид|само)\s+/iu, '')
    .replace(/(?:[,\s]+(?:please|моля))?[.!?]*$/iu, '')
    .trim()
    .toLowerCase()
  const matches = candidates.filter((member) => member.name.toLowerCase() === possibleName)
  return matches.length === 1 ? { member: matches[0], confirm: false } : null
}

/** Prepare choices from the player's words and the actual cast, with no model call. */
export function resolveLiveGroupSponsorship(
  context: LiveSeasonContext,
  message: string,
  previousUserText?: string
): { text: string; effect: LiveSeasonReplyEffect; intent?: LiveConversationIntent } | null {
  const { actor, alliance, cast, humanId, language, moves, activeIds } = context
  if (alliance || !moves) return null
  const effect = { warmth: 0, trust: 0, respect: 0, suspicion: 0 }
  const bg = language === 'bg'
  const group = readLiveGroupSponsorship(message, cast, humanId, actor.id, previousUserText)
  if (
    !group &&
    askToJoin.test(message.trim()) &&
    actor.allianceOffers?.some(
      (offer) =>
        offer.kind === 'FOUND' &&
        offer.proposerId === actor.id &&
        offer.availableActions?.includes('accept')
    )
  )
    return {
      text: bg
        ? 'Предложението вече е във Входящи. Оттам можеш да го приемеш или откажеш.'
        : 'The group offer is already in Incoming. You can accept or decline it there.',
      effect,
    }
  if (!group) return null
  if (!moves.found)
    return {
      text: bg
        ? 'В момента не мога да внеса предложение за нов съюз.'
        : "I can't put a new group proposal on the table right now.",
      effect,
    }
  if (!group.member)
    return {
      text: bg
        ? 'Кого точно искаш да питам за третото място?'
        : 'Who exactly do you want me to ask about being our third?',
      effect,
    }
  const { name, id } = group.member
  if (!activeIds.includes(id))
    return {
      text: bg
        ? `${name} не може да участва в такова предложение сега.`
        : `${name} isn't available for a group proposal right now.`,
      effect,
    }
  if (group.confirm)
    return {
      text: bg
        ? `Искаш ли да попитам ${name} за съюз между трима ни? Всеки ще реши за себе си.`
        : `Do you want me to ask ${name} about a group for the three of us? We would each have to agree.`,
      effect,
    }
  return {
    text: bg ? `Ще говоря с ${name}.` : `I'll talk to ${name}.`,
    intent: { kind: 'alliance', actionId: 'sponsor_group', subjectId: id },
    effect,
  }
}

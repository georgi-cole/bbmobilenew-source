import {
  hasLiveInvitationTerms,
  mentionsLiveAllianceName,
} from '../../src/live/season/allianceInvitation'
import type { LiveConversationIntent } from '../../src/live/season/conversationTypes'
import type { LiveSeasonContext } from '../../src/live/season/protocol'
import { bindLiveConversationMove } from './seasonChatMoves'
import { readOwnAllianceDeparture } from '../../src/live/season/allianceDeparture'

export const ALLIANCE_EXIT_ACTIONS = new Set(['leave', 'dissolve', 'remove', 'suggest_remove'])

type AllianceChatCommand = { intent: LiveConversationIntent } | { text: string }

const genericGroup =
  /^(?:(?:the|our|this|my|your)\s+)?(?:alliance|group|pact|personal pact|coalition)$|^(?:(?:този|нашия|нашият|това)\s+)?(?:съюз|група|пакт)(?:а|ът|та)?$/iu
const conditionalOrStated =
  /\b(?:maybe|instead of|don[’']t|do not|not yet|whether|when)\b|(?:^|\s)(?:може би|недей|не още|дали)(?=\s|$)/iu

/** Act on a plainly stated membership change, with the game's current roster and permissions. */
export function readAllianceExitCommand(
  context: LiveSeasonContext,
  question: string
): AllianceChatCommand | undefined {
  if (hasLiveInvitationTerms(question) || conditionalOrStated.test(question)) return undefined
  const command = question
    .replace(
      /^(?:(?:please|let[’']s|can (?:you|u)|could (?:you|u)|i want to|моля|нека|искам да)\s+)+/iu,
      ''
    )
    .replace(/[\s.!?]+$/u, '')
    .replace(/\s+(?:(?:right )?now|сега)$/iu, '')
  const leaving = readOwnAllianceDeparture(question)
  const ending =
    /^(?:dissolve|disband|end|break(?: up)?|разпусни|разпуснем|развали|прекрати)\s+(.+)$/iu.exec(
      command
    )
  const removing =
    /^(?:remove|kick|expel|evict|изключи|изгони|махни)\s+(.+?)\s+(?:from|out of|от)\s+(.+)$/iu.exec(
      command
    ) ?? (context.alliance ? /^(?:kick)\s+(.+?)\s+out$/iu.exec(command) : null)
  if (!leaving && !ending && !removing) return undefined
  // “Can you evict Ash?” remains a game question. Only an explicit alliance
  // destination or a direct “kick Ash out” inside a group targets membership.
  const scope = leaving ?? ending?.[1] ?? removing?.[2] ?? ''
  const shared = context.actor.sharedAlliances ?? []
  const named = shared.filter((group) => mentionsLiveAllianceName(scope, group.name))
  const asksForPact = /\bpact\b|пакт/iu.test(scope)
  const generic = genericGroup.test(scope) || /^(?:(?:our|the|my) )?pact with /iu.test(scope)
  if (removing && scope && !named.length && !generic) return undefined
  if (
    !removing &&
    !named.length &&
    !/\b(?:alliance|group|pact|coalition)\b|съюз|група|пакт/iu.test(scope)
  )
    return undefined
  const groups = context.alliance
    ? shared.filter(
        (group) =>
          group.id === context.alliance?.id &&
          (named.includes(group) || (!asksForPact && (!scope || generic)))
      )
    : named.length
      ? named
      : generic
        ? shared.filter((group) => (asksForPact ? group.kind === 'PACT' : group.kind === 'GROUP'))
        : []
  const bg = context.language === 'bg'
  if (groups.length !== 1)
    return {
      text: bg ? 'Кажи кой общ съюз или пакт имаш предвид.' : 'Which alliance or pact do you mean?',
    }
  const group = groups[0]
  const actionId = removing ? 'remove' : leaving || group.kind === 'PACT' ? 'leave' : 'dissolve'
  const scopeMatchesPactPartner =
    !asksForPact ||
    !/\bwith\b/iu.test(scope) ||
    context.cast.some(
      (person) => person.id === context.actor.id && mentionsLiveAllianceName(scope, person.name)
    ) ||
    /\bwith (?:you|u)\b/iu.test(scope)
  if (!scopeMatchesPactPartner)
    return {
      text: bg
        ? 'Този личен пакт не е част от разговора.'
        : 'That personal pact isn’t part of this conversation.',
    }

  const namedMembers = removing
    ? context.cast.filter(
        (member) =>
          group.memberIds.includes(member.id) &&
          member.id !== context.humanId &&
          mentionsLiveAllianceName(removing[1], member.name)
      )
    : []
  if (removing && namedMembers.length !== 1)
    return {
      text: bg
        ? 'Кой член на този съюз искаш да отстраниш?'
        : 'Which member of this alliance do you want to remove?',
    }

  const proposed: LiveConversationIntent = {
    kind: 'alliance',
    actionId,
    allianceId: group.id,
    ...(removing ? { subjectId: namedMembers[0].id } : {}),
  }
  const intent =
    bindLiveConversationMove(context, proposed) ??
    (removing && bindLiveConversationMove(context, { ...proposed, actionId: 'suggest_remove' }))
  if (intent?.actionId === 'leave' && (!leaving || !context.moves?.confirmAllianceLeave))
    return {
      text: bg
        ? 'Можеш да напуснеш от контролите на съюза.'
        : 'You can leave from the alliance controls.',
    }
  if (intent) return { intent }
  return {
    text:
      actionId === 'dissolve'
        ? bg
          ? 'Само лидерът може да разпусне този съюз.'
          : 'Only the alliance leader can dissolve the group.'
        : bg
          ? 'Тази промяна в съюза в момента не е достъпна.'
          : 'That alliance change isn’t available to you right now.',
  }
}

import { bindLiveConversationMove } from './seasonChatMoves'
import {
  readLiveEvictionPitch,
  readLiveProtectionRequest,
} from '../../src/live/season/directedRequests'
import { mentionsLiveAllianceName } from '../../src/live/season/allianceInvitation'
import {
  hasLivePublicNominationResult,
  type LiveSeasonChatRequest,
} from '../../src/live/season/protocol'
import type { LiveConversationIntent } from '../../src/live/season/conversationTypes'

const zero = { warmth: 0, trust: 0, respect: 0, suspicion: 0 }

export function respondToDirectedLiveRequest(request: LiveSeasonChatRequest) {
  if (request.kind !== 'chat') return undefined
  const c = request.context
  const say = (en: string, bg: string, intent?: LiveConversationIntent) => ({
    text: c.language === 'bg' ? bg : en,
    effect: zero,
    ...(intent ? { intent } : {}),
  })
  const named = (value: string) =>
    c.cast.filter(
      ({ id, name }) => mentionsLiveAllianceName(value, name) || value === id.toLocaleLowerCase()
    )
  const bind = (move: LiveConversationIntent) => bindLiveConversationMove(c, move)
  const protection = readLiveProtectionRequest(request.text)
  if (protection) {
    if (c.alliance)
      return say(
        'Let’s talk about your protection in private.',
        'Нека говорим насаме за твоята защита.'
      )
    if (protection.kind === 'relay') {
      const contacts = named(protection.contact)
      if (contacts.length !== 1)
        return say('Who do you want me to speak to?', 'С кого искаш да говоря?')
      const [contact] = contacts
      const intent =
        c.moves &&
        bind({ kind: 'investigate', actionId: 'lobby_nomination', subjectId: contact.id })
      return intent
        ? say(
            'You want me to make your case to ' + contact.name + '.',
            'Искаш да говоря с ' + contact.name + ' в твоя защита.',
            intent
          )
        : say(
            'I can talk strategy with you. There’s no open nomination decision I can take that request to with ' +
              contact.name +
              '.',
            'Можем да обсъдим стратегията. В момента ' +
              contact.name +
              ' няма отворено решение за тази молба.'
          )
    }
    const safetyIsOpen = ['pos_results', 'pos_ceremony'].includes(c.phase)
    if (
      protection.kind === 'safety' &&
      safetyIsOpen &&
      c.safetyWinnerId === c.actor.id &&
      c.nomineeIds.includes(c.humanId)
    ) {
      const intent = bind({ kind: 'social', actionId: 'ask_use_safety', subjectId: c.humanId })
      if (intent)
        return say(
          'I’ll consider your case for Safety.',
          'Ще обмисля дали да използвам Силата за теб.',
          intent
        )
    }
    if (protection.kind === 'safety' && safetyIsOpen && c.safetyWinnerId !== c.actor.id)
      return say(
        'The Safety holder makes that call. I can help you think through what to ask them.',
        'Човекът със Силата решава. Мога да ти помогна да прецениш какво да поискаш.'
      )
    return say(
      'I can hear you out. Are you worried about being nominated or about the eviction vote?',
      'Ще те изслушам. Тревожиш се за номинациите или за вота за изгонване?'
    )
  }

  const eviction = readLiveEvictionPitch(request.text)
  if (!eviction) return undefined
  const candidates = named(eviction.target)
  // Pronouns and context-dependent names still go through the ordinary dialogue.
  if (!candidates.length && /^(?:him|her|them|he|she|го|я|тях)$/u.test(eviction.target))
    return undefined
  if (candidates.length !== 1)
    return say('Who do you mean for the eviction?', 'Кого имаш предвид за изгонването?')
  const [subject] = candidates
  const name = subject.name
  if (!c.activeIds.includes(subject.id))
    return say(name + ' is already out of the game.', name + ' вече е извън играта.')
  if (['eviction_results', 'week_end'].includes(c.phase))
    return say(
      'That vote is over. We can talk about what happens next.',
      'Този вот приключи. Можем да говорим за следващия ход.'
    )
  if (subject.id === c.actor.id)
    return say(
      'If you want me out, tell me where that’s coming from.',
      'Ако искаш да ме изгониш, кажи ми какво те доведе дотам.'
    )
  if (!hasLivePublicNominationResult(c.phase) || !c.nomineeIds.includes(subject.id))
    return say(
      name + ' isn’t on the announced block. What makes them your target for nominations?',
      name + ' не е сред обявените номинирани. Защо искаш да бъде номиниран?'
    )
  if (eviction.kind === 'request' && c.alliance)
    return say('Ask me about my vote in private.', 'Попитай ме насаме за моя глас.')
  if (eviction.kind === 'request') {
    const intent = bind({ kind: 'social', actionId: 'rally_votes_against', subjectId: subject.id })
    if (intent)
      return say(
        'I hear your case for voting out ' + name + '.',
        'Чух искането ти да гласувам срещу ' + name + '.',
        intent
      )
  }
  const relationship = c.actor.relationships.find(({ targetId }) => targetId === subject.id)
  if ((relationship?.loyalty ?? 0) >= 42 || (relationship?.trust ?? 0) >= 38)
    return say(
      'I have reasons to keep ' + name + ' here. What makes you want them out?',
      'Имам причини да искам ' + name + ' да остане. Защо ти искаш да отпадне?'
    )
  return say(
    'What’s your case for sending ' + name + ' out over the other nominees?',
    'Какво те кара да предпочиташ изгонването на ' + name + ' пред другите номинирани?'
  )
}

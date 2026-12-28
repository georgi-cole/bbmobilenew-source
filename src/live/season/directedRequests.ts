import type { LiveConversationIntent } from './conversationTypes'

const normalize = (text: string) =>
  text
    .trim()
    .toLocaleLowerCase()
    .replaceAll('’', "'")
    .replace(/\s+/gu, ' ')
    .replace(/^(?:[\p{L}'-]+(?: [\p{L}'-]+){0,2}),\s+/u, '')

const qualification =
  /\b(?:if|unless|hypothetically|what if|don't|do not|not yet|maybe later)\b|(?:^|\s)(?:ако|освен ако|недей|може би)(?:\s|$)/u

export function readLiveProtectionRequest(message: string) {
  const text = normalize(message)
  const relay =
    /^(?:(?:please|(?:can|could|will|would) (?:you|u)|i (?:need|want) (?:you|u) to)\s+)*(?:tell|ask|convince|помоли|кажи на)\s+(.+?)\s+(?:not to nominat\w* me|to keep me off (?:the )?block|да не ме номинира|да ме остави извън блока)[?.! ]*$/u.exec(
      text
    )
  if (relay && !qualification.test(text)) return { kind: 'relay' as const, contact: relay[1] }
  if (
    /^(?:(?:please|(?:can|could|will|would) (?:you|u)|i (?:need|want) (?:you|u) to)\s+)*(?:(?:(?:protect|back|save) me|keep me (?:safe|off the block)|watch my back)\b|(?:use|play) (?:the )?(?:safety|veto) on me\b)|^(?:можеш ли да ме (?:пазиш|спасиш)|ще ме (?:пазиш|спасиш)|пази ме|спаси ме|използвай (?:силата|ветото) за мен)/u.test(
      text
    )
  ) {
    const safety = /\b(?:safety|veto|save me)\b|спаси|ветото|силата/u.test(text)
    return {
      kind: safety && !qualification.test(text) ? ('safety' as const) : ('support' as const),
    }
  }
  return undefined
}

export function asksForNominationPromise(message: string): boolean {
  const text = normalize(message)
  return (
    !qualification.test(text) &&
    /^(?:(?:can|could|will|would) (?:you|u) |please )?(?:promise(?: me)?|give me your word)(?: that)? (?:you(?:'ll| will| are going to)|to) (?:nominate|nom|put)\b|^(?:можеш ли да )?обещай?(?: ми)?(?: че)? ще номинираш\b/u.test(
      text
    )
  )
}

export function readLiveEvictionPitch(message: string) {
  const text = normalize(message).replace(/[?.! ]+$/u, '')
  if (qualification.test(text) || /\b(?:from|out of) (?!the (?:game|hub)$)/u.test(text))
    return undefined
  const request =
    /^(?:(?:please|(?:can|could|will|would) (?:you|u)|(?:you|u) need to|i (?:need|want) (?:you|u) to)\s+)*(?:vote (?:to evict |out |against )?|evict |send )(.+?)(?: out| home)?$/u.exec(
      text
    ) ?? /^(?:моля,? )?(?:гласувай да изгоним|гласувай срещу|изгони)\s+(.+)$/u.exec(text)
  if (request) return { kind: 'request' as const, target: request[1] }
  const preference =
    /^(?:i (?:really )?(?:want|wanna|would like) (.+?) (?:out|gone|evicted|eliminated|to (?:go home|leave))|искам (.+?) да (?:отпадне|си тръгне|бъде изгонен))$/u.exec(
      text
    )
  return preference
    ? { kind: 'preference' as const, target: preference[1] ?? preference[2] }
    : undefined
}

/** A player request and a promise in the opposite direction cannot use the same move. */
export function directedLiveMoveMismatch(intent: LiveConversationIntent, message: string): boolean {
  const protection = readLiveProtectionRequest(message)
  if (protection) {
    if (protection.kind === 'safety')
      return intent.kind !== 'social' || intent.actionId !== 'ask_use_safety'
    if (protection.kind === 'relay')
      return intent.kind !== 'investigate' || intent.actionId !== 'lobby_nomination'
    return true
  }
  const text = normalize(message)
  if (intent.kind === 'social' && intent.actionId === 'protect')
    return (
      qualification.test(text) ||
      !/^(?:i (?:will|can|promise to)|i'll|ще|обещавам да)\s+(?:protect (?:you|u)|keep (?:you|u) safe|пазя теб|те пазя)/u.test(
        text
      )
    )
  if (
    intent.kind === 'social' &&
    ['whisper', 'share_intel'].includes(intent.actionId ?? '') &&
    /^(?:(?:can|could|will|would) (?:you|u)|i (?:need|want) (?:you|u) to)\s+(?:tell|ask|talk to|convince)\s+/u.test(
      text
    )
  )
    return true
  const eviction = readLiveEvictionPitch(message)
  return (
    !!eviction &&
    (eviction.kind !== 'request' ||
      intent.kind !== 'social' ||
      intent.actionId !== 'rally_votes_against')
  )
}

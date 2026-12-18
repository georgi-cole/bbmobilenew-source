export function hasLiveInvitationTerms(text: string): boolean {
  const request = text.trim().toLocaleLowerCase()
  return /\b(?:if|unless|until|only (?:for|if)|after (?:we|you|i|this|the next)|provided that|temporary|temporarily|for (?:a|\d+|one|two|three|four|five) (?:day|week|round)s?)\b|(?:^|\s)(?:ако|освен ако|само|докато|след като|временно|до ден|за \d+ дни)(?=\s|$|[,.!?])/u.test(
    request
  )
}

/** These requests can unambiguously start an invitation in the current thread. */
export function isLiveAllianceInvitation(text: string): boolean {
  const request = text.trim().toLocaleLowerCase()
  return /^(?:(?:ok(?:ay)?|yes|sure|добре|да)[,\s]+)?(?:(?:please\s+)?(?:join|invite)\b|(?:do (?:you|u) want|would (?:you|u) like) to join\b|(?:i(?:\s+am|['’]m|\s+will|['’]ll)|let['’]s)\s+(?:inviting|invite)\b|(?:ще поканя|каня|покани|присъедини се|искаш ли да се присъединиш)(?=\s|$))/u.test(
    request
  )
}

export function mentionsLiveAllianceName(text: string, name: string): boolean {
  const words = (value: string) =>
    value
      .toLocaleLowerCase()
      .match(/[\p{L}\p{N}]+/gu)
      ?.join(' ')
  const subject = words(name)
  return Boolean(subject && ` ${words(text) ?? ''} `.includes(` ${subject} `))
}

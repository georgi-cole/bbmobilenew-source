export function hasLiveInvitationTerms(text: string): boolean {
  const request = text.trim().toLocaleLowerCase()
  return /\b(?:if|unless|until|only (?:for|if)|after (?:we|you|i|this|the next)|provided that|temporary|temporarily|for (?:a|\d+|one|two|three|four|five) (?:day|week|round)s?)\b|(?:^|\s)(?:ако|освен ако|само|докато|след като|временно|до ден|за \d+ дни)(?=\s|$|[,.!?])/u.test(
    request
  )
}

/** These requests can unambiguously start an invitation in the current thread. */
export function isLiveAllianceInvitation(text: string): boolean {
  const request = text.trim().toLocaleLowerCase()
  return /^(?:(?:ok(?:ay)?|yes|sure|добре|да)[,\s]+)?(?:(?:please\s+|(?:can|could) (?:you|u) )?(?:(?:join|invite)\b|(?:add|bring)\s+[^.!?]+\s+(?:to|into)\s+)|(?:do (?:you|u) want|would (?:you|u) like) to join\b|(?:i(?:\s+am|['’]m|\s+will|['’]ll)|let['’]s)\s+(?:inviting|invite)\b|(?:ще поканя|каня|покани|присъедини се|искаш ли да се присъединиш)(?=\s|$))/u.test(
    request
  )
}

/** We can discuss bringing in a member before anyone actually sends an invitation. */
export function isLiveAllianceRecruitmentQuestion(text: string): boolean {
  const request = text.trim().toLocaleLowerCase().replace(/\s+/gu, ' ')
  return (
    /^(?:(?:should (?:we|i)|do (?:you|u) think (?:we|i) should) (?:maybe |try to )?|(?:what (?:do (?:you|u) think )?|how do (?:you|u) feel )about )\s*(?:invit(?:e|ing)|add(?:ing)?|bring(?:ing)?|recruit(?:ing)?)\b/u.test(
      request
    ) ||
    /^(?:would |do (?:you|u) think )[^.!?]+\b(?:be a good fit|join us|join (?:the|our) (?:group|alliance))\b/u.test(
      request
    ) ||
    /^(?:дали|трябва ли|да опитаме ли да|какво мислиш да)\s+[^.!?]*(?:покан|добав)\p{L}*/u.test(
      request
    )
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

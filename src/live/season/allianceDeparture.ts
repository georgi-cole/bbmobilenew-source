/** The requester must be the one leaving. A request for the speaker to leave is different. */
export function readOwnAllianceDeparture(message: string): string | undefined {
  const text = message.trim().toLocaleLowerCase().replaceAll('’', "'").replace(/\s+/gu, ' ')
  if (
    /\b(?:if|maybe|don't|do not|not yet|whether|when)\b|(?:^|\s)(?:ако|може би|недей|дали)(?:\s|$)/u.test(
      text
    )
  )
    return undefined
  const command = text.replace(/[.!? ]+$/u, '').replace(/\s+(?:right now|now|сега)$/u, '')
  return (
    /^(?:(?:please|i want to|i'd like to|i (?:am|will be)|i'm|im|искам да|моля)\s+)?(?:leav(?:e|ing)|quit(?:ting)?|exit(?:ing)?|walk(?:ing)? away from|break(?:ing)? (?:away )?from|i want out of|напускам|напусна|излизам от)\s+(.+)$/u.exec(
      command
    )?.[1] ?? /^(?:end|break(?: up)?)\s+((?:my|our) pact(?: with .+)?)$/u.exec(command)?.[1]
  )
}

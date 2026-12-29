import { mentionsLiveAllianceName } from './allianceInvitation'
import type { LiveSeasonCastMember } from './protocol'

const nominationPlan =
  /^(?:no[, ]+|actually[, ]+)?(?:(?:imma|ima|i will|i'll|i(?:'m| am) (?:going to|gonna|planning to)|my plan is to)\s+(?:nominate|nom|put)|(?:ще|мисля да|смятам да) номинирам)\s+([^.;!?]+)/iu
const separateRequest =
  /[?]|(?:[,;.!]|\b(?:and|but|so)\b)\s*(?:please\b|(?:can|could|will|would) (?:you|u)\b|i (?:need|want) (?:you|u) to\b|(?:ask|tell|vote|save|nominate|promise|protect)\s)|(?:^|\s)(?:моля|можеш ли|искам да)/iu
const defense =
  /\b(?:loyal|had my back|has my back|stuck with me|trust|protect|keep (?:them|him|her|\S+) safe|leave .+ off the block)\b|лоял|вярвам|подкреп|пазя/iu
const negatedDefense =
  /\b(?:not|never|don't|doesn't|wasn't|isn't|hasn't|no longer|can't)\b|(?:^|\s)не\s/iu

function words(value: string) {
  return (
    value
      .toLocaleLowerCase()
      .match(/[\p{L}\p{N}]+/gu)
      ?.join(' ') ?? ''
  )
}

/** Accept a declared slate when the object of the nomination verb is a list of cast names. */
export function readLiveNominationStatement(
  message: string,
  cast: readonly LiveSeasonCastMember[]
): { targetIds: string[]; defendedIds: string[] } | undefined {
  const match = nominationPlan.exec(message.trim().replaceAll('’', "'"))
  if (!match || separateRequest.test(message)) return
  const [whole, objects] = match
  const [names, ...clauses] = objects.split(
    /[,;]\s*(?=(?:[^,;]+\s+(?:has|had|is|was|stays|can|will|should|е|беше)\b)|(?:i |аз ))|\s+(?:but|because|since|но|защото)\s+/iu
  )
  const targetText = names
    .replace(/^up\s+/iu, '')
    .replace(/\s+(?:up|on the block|today|tonight|for elimination|днес)+$/iu, '')
  let remaining = words(targetText)
  const sorted = cast
    .map(({ id, name }) => ({ id, name: words(name) }))
    .filter(({ name }) => name)
    .sort((a, b) => b.name.length - a.name.length)
  const targetIds: string[] = []
  while (remaining) {
    const person = sorted.find(({ name }) => remaining === name || remaining.startsWith(name + ' '))
    if (!person || targetIds.includes(person.id)) return
    targetIds.push(person.id)
    remaining = remaining
      .slice(person.name.length)
      .trim()
      .replace(/^(?:and|и)\s+/u, '')
  }
  if (!targetIds.length) return
  const reasons = [...clauses, message.trim().slice(whole.length)]
    .flatMap((clause) => clause.split(/[.;]|\bbut\b|\s+но\s+/iu))
    .filter((clause) => defense.test(clause) && !negatedDefense.test(clause))
  const defendedIds = cast
    .filter(
      ({ id, name }) =>
        !targetIds.includes(id) && reasons.some((clause) => mentionsLiveAllianceName(clause, name))
    )
    .map(({ id }) => id)
  return { targetIds, defendedIds }
}

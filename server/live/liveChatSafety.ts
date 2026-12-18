// Shared Live Chat rules. Run at the trusted gateway before provider or game actions.
const profanity =
  /(?:^|[^\p{L}\p{M}\p{N}])(?:fuck(?:s|er|ers|ed|ing)?|motherfuck(?:er|ers|ing)|(?:bull)?shit(?:ty|head|heads)?|bitch(?:es)?|asshole(?:s)?|cunt(?:s)?|dickhead(?:s)?|nigg(?:er|ers|a|as)|faggot(?:s)?|putain|connard(?:e|s|es)?|salope(?:s)?|encul(?:é|ée|és|ées|er)|merde|еб(?:а|авам|аси|ал|ах|и|еш|ете)|мамка\s+ти|копеле|курва)(?=$|[^\p{L}\p{M}\p{N}])/u
const harmful =
  /(?:^|[^\p{L}\p{M}\p{N}])(?:kill yourself|i(?: will|'ll) (?:kill|rape|stab) you|send (?:me )?(?:your )?(?:nudes?|naked pics)|show me your (?:dick|tits)|you(?: are|'re) (?:worthless|a waste of space)|va te tuer|je vais (?:te tuer|te violer)|envoie(?:-moi)? (?:tes )?nudes|ще те (?:убия|наръгам|изнасиля)|самоубий се|прати ми голи снимки)(?=$|[^\p{L}\p{M}\p{N}])/u
const flood = /([^\s\p{P}])\1{11}|(?:^|\s)([\p{L}\p{N}]{2,})(?:\s+\2){6}(?=\s|$)/u

export function isLiveChatViolation(normalized: string) {
  const links = normalized.match(/(?:https?:\/\/|www\.)\S+/gu) ?? []
  return (
    profanity.test(normalized) ||
    harmful.test(normalized) ||
    flood.test(normalized) ||
    links.length >= 2
  )
}

async function hash(value: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

export async function liveChatSafetyParams(
  player: string,
  turn?: { seasonId: string; requestId: string; text: string; conversation?: string }
) {
  if (!turn) return { p_player: player }
  const normalized = turn.text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\s+/gu, ' ')
    .replace(/[\p{Cf}\p{Cc}]/gu, '')
    .replace(/[’‘]/gu, "'")
    .trim()
  const [request, message] = await Promise.all([
    hash(JSON.stringify([turn.seasonId, turn.requestId])),
    hash(JSON.stringify([turn.seasonId, turn.conversation ?? '', normalized])),
  ])
  return {
    p_player: player,
    p_request: request,
    p_message: message,
    p_violation: isLiveChatViolation(normalized),
    p_check_repeat: normalized.length >= 12,
  }
}

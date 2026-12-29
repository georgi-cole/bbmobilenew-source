import type { LiveConversationEntry, LiveConversationIntent } from './conversationTypes'
import { isLiveAllianceRecruitmentQuestion } from './allianceInvitation'
import { directedLiveMoveMismatch } from './directedRequests'
import { readLiveNominationStatement } from './nominationStatement'
import type { LiveSeasonCastMember } from './protocol'

const privateRapportActions = new Set([
  'compliment',
  'reassure',
  'share_personal_story',
  'build_quiet_bond',
  'apologize',
  'repair_bond',
])

export function asksAboutLiveVote(message: string): boolean {
  const text = message.trim().toLocaleLowerCase().replace(/\s+/gu, ' ')
  return (
    /^(?:can (?:i|we) count on|do (?:i|we) have) (?:your|ur) (?:vote|support)(?: (?:tonight|today|this week|in the eviction))?[?!.]*$/u.test(
      text
    ) ||
    /^(?:(?:are|r) (?:you|u) (?:(?:gonna|going to|planning to|about to) vote|voting)|(?:will|would|do) (?:you|u) (?:want to )?vote me|(?:who|whom) (?:are|r) (?:you|u) (?:voting|(?:going to|gonna) vote))\b[^.!?]*[?!.]*$/u.test(
      text
    ) ||
    /^(?:ще гласуваш ли (?:за мен|срещу мен)|мога ли да разчитам на гласа ти)[?!.]*$/u.test(text)
  )
}

function isConversationOnly(message: string): boolean {
  const text = message.trim().toLocaleLowerCase().replaceAll('’', "'").replace(/\s+/gu, ' ')
  return (
    asksAboutLiveVote(text) ||
    isLiveAllianceRecruitmentQuestion(text) ||
    /^(?:i (?:wanna|want to|would like to)|i'd like to) work with (?:you|u)(?: (?:here|now|from now on|this (?:day|week|round)))?[?!.]*$/u.test(
      text
    ) ||
    /^(?:i (?:hope we can|want us to)|can we) work together(?: (?:here|now|from now on|this (?:day|week|round)))?[?!.]*$/u.test(
      text
    )
  )
}

/** A clear disclosure can invite conversation without requesting a game action. */
function isPlainPersonalDisclosure(message: string): boolean {
  const text = message.trim().toLocaleLowerCase().replaceAll('’', "'")
  if (
    text.includes('?') ||
    /\b(?:please|(?:can|could|would|will) you|i (?:want|need) you to|i (?:want|need|would like) to (?:join|leave|invite|vote|nominate|save|accept|withdraw|renew|dissolve|ask|talk to)|let's|(?:i will|i'll|i promise to) vote)\b|(?:^|[,;.!]\s*|\b(?:and|but|so)\s+)(?:vote|nominate|save|invite|ask|tell|promise|agree|accept|decline|join|protect|reassure|yes|no thanks)\b|(?:^|\s)(?:моля|можеш ли|искам да|ще гласувам|peux-tu|s'il te plaît)(?=\s|$|[,.!])/u.test(
      text
    )
  )
    return false

  return (
    /^(?:(?:hey|hi|hello)[,!]?\s+)?i (?:really )?like you(?: a lot)?[.!]*$/u.test(text) ||
    /^(?:i (?:am|feel)|i'm|im)\s+(?:(?:quite|a (?:little|bit)|really|pretty|very|so|kind of)\s+)*(?:nervous|anxious|scared|overwhelmed|worried)\b/u.test(
      text
    ) ||
    /^(?:this is|it is|it's) my first (?:time|season|reality|show)\b/u.test(text) ||
    /^i (?:need|could use) (?:an? an?chor|some support|someone (?:to|i can) (?:trust|lean on|talk to))\b/u.test(
      text
    ) ||
    /^(?:притеснявам се|нервен съм|нервна съм|страх ме е|за първи път съм|je (?:suis|me sens) (?:un peu )?(?:stressé[e]?|nerveux|nerveuse|anxieux|anxieuse)(?=\s|$|[,.!])|c'est ma première fois)/u.test(
      text
    )
  )
}

export function isUnrequestedSocialIntent(
  intent: LiveConversationIntent,
  message: string,
  humanId?: string,
  privateTargetId?: string,
  cast?: readonly LiveSeasonCastMember[]
): boolean {
  if (
    directedLiveMoveMismatch(intent, message) ||
    isConversationOnly(message) ||
    (cast && readLiveNominationStatement(message, cast)) ||
    isPlainPersonalDisclosure(message)
  )
    return true
  if (
    /^(?:(?:glad|happy) (?:to (?:have )?help(?:ed)?|I could help)|i do|what (?:is|was) that supposed to mean|[:;]-?[)D]|(?:as (?:i )?promised[, ]+)?i (?:took you off(?: the block)?|saved you|used safety on you))[?.!]*$/iu.test(
      message.trim()
    )
  )
    return true
  if (
    intent.kind === 'social' &&
    privateRapportActions.has(intent.actionId ?? '') &&
    /^(?:how are you(?: doing| feeling| holding up)?|are you (?:doing )?(?:ok(?:ay)?|all right)|как си|добре ли си|tu vas bien|comment vas-tu)(?:,? [\p{L}'’-]+)?[?!.]*$/iu.test(
      message.trim()
    )
  )
    return true
  if (
    intent.kind === 'alliance' &&
    intent.actionId === 'pact' &&
    /^(?:(?:what (?:is|are|does)|what['’]s|how (?:does|do))\b[^.!?]+\??|(?:what if|suppose)\b[^.!?]+\??)$/iu.test(
      message.trim()
    )
  )
    return true
  if (
    intent.kind !== 'social' ||
    !privateRapportActions.has(intent.actionId ?? '') ||
    !privateTargetId ||
    !humanId
  )
    return false

  // These moves use the private recipient directly. When a reply makes the
  // human the subject or encodes the existing pair as a roster, it is describing
  // their interaction. There is no separate player move to apply.
  const participants = intent.participantIds ?? []
  return (
    intent.subjectId === humanId ||
    (participants.length > 0 &&
      participants.every((id) => id === humanId || id === privateTargetId))
  )
}

export function wasMisreadPersonalDisclosure(
  entry: LiveConversationEntry,
  message = entry.userText ?? '',
  humanId?: string
): boolean {
  return (
    entry.source === 'ai' &&
    entry.intent !== undefined &&
    ((entry.status === 'completed' && isConversationOnly(message)) ||
      ((entry.status === 'unavailable' || entry.status === 'declined') &&
        isUnrequestedSocialIntent(
          entry.intent,
          message,
          humanId,
          entry.allianceId ? undefined : entry.targetId
        )))
  )
}

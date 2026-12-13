import type { LiveConversationEntry, LiveConversationIntent } from './conversationTypes'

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
    /^(?:i (?:am|feel)|i'm|im)\s+(?:(?:quite|a (?:little|bit)|really|pretty|very|so|kind of)\s+)*(?:nervous|anxious|scared|overwhelmed|worried)\b/u.test(
      text
    ) ||
    /^(?:this is|it is|it's) my first (?:time|season|reality|show)\b/u.test(text) ||
    /^(?:притеснявам се|нервен съм|нервна съм|страх ме е|за първи път съм|je (?:suis|me sens) (?:un peu )?(?:stressé[e]?|nerveux|nerveuse|anxieux|anxieuse)(?=\s|$|[,.!])|c'est ma première fois)/u.test(
      text
    )
  )
}

export function isUnrequestedSocialIntent(
  intent: LiveConversationIntent,
  message: string,
  humanId: string
): boolean {
  return (
    isPlainPersonalDisclosure(message) ||
    (intent.kind === 'social' && intent.actionId === 'reassure' && intent.subjectId === humanId)
  )
}

export function wasMisreadPersonalDisclosure(
  entry: LiveConversationEntry,
  message = entry.userText ?? ''
): boolean {
  return (
    entry.source === 'ai' &&
    (entry.status === 'unavailable' || entry.status === 'declined') &&
    entry.intent !== undefined &&
    isPlainPersonalDisclosure(message)
  )
}

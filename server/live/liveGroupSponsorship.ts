import { resolveLiveGroupSponsorship } from '../../src/live/season/groupSponsorship'
import type { LiveSeasonChatRequest, LiveSeasonMessage } from '../../src/live/season/protocol'

export function prepareLiveGroupSponsorship(
  { kind, text, context }: LiveSeasonChatRequest,
  messages: readonly LiveSeasonMessage[]
) {
  if (kind !== 'chat' || !context.moves?.sponsorGroup) return null
  const { actor, day, phase } = context
  const previous = [...messages]
    .reverse()
    .find(
      (line) =>
        line.targetId === actor.id &&
        !line.allianceId &&
        line.kind === 'chat' &&
        line.role === 'user'
    )
  return resolveLiveGroupSponsorship(
    context,
    text,
    previous?.day === day && previous.phase === phase ? previous.text : undefined
  )
}

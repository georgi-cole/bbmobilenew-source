import { getSocialPersonality } from './socialPersonalityBank'
import { hasSpentTimeTogether, liveSocialStage } from './liveSocialProgression'
import { formatIntelLeadText } from './intelligenceSystem'
import { isRealityFactEligibleForCurrentUse } from './intelligenceEligibility'
import { canActorKnowFact } from './reality/knowledge'
import { seededUnit } from './seededUnit'
import {
  hasRelationshipBoundary,
  planRelationshipStoryBeat,
  type RelationshipStoryBeat,
} from './reality/relationshipAutonomy'
import type { RealityDomainState, RealityRelationshipIntentKind } from './reality/types'
import type { AutonomyContext, AutonomyPlayer } from './incomingInteractionAutonomy'
import type { IncomingInteraction } from './types'

const SCENE_FOR_INTENT: Partial<
  Record<RealityRelationshipIntentKind, RelationshipStoryBeat['scenarioKey']>
> = {
  RECRUIT: 'relationship_alliance_follow_up',
  EXPLORE_ROMANCE: 'relationship_romance_check_in',
  MAINTAIN_ROMANCE: 'relationship_romance_check_in',
  CONFIDE: 'relationship_confidant_check_in',
  CONFRONT: 'relationship_frustration_follow_up',
  SEEK_REASSURANCE: 'relationship_frustration_follow_up',
  UNDERMINE: 'relationship_frustration_follow_up',
  REPAIR: 'relationship_repair_follow_up',
}

export function planLivePersonalConversation(
  actorId: string,
  playerId: string,
  context: AutonomyContext,
  pending: readonly IncomingInteraction[],
  alreadyAllies: boolean
) {
  const { reality, week: day, phase } = context
  if (!reality || !['week_start', 'social_1', 'social_2'].includes(phase)) return null
  if (hasRelationshipBoundary(reality, playerId, actorId, 'MINIMIZE_CONTACT')) return null
  if (
    pending.some(
      (entry) =>
        entry.createdWeek === day &&
        entry.fromId === actorId &&
        entry.payload?.liveTopic === 'personal'
    )
  )
    return null

  const stage = liveSocialStage(day)
  const familiar = hasSpentTimeTogether(reality, actorId, playerId)
  const edge = reality.relationships[actorId]?.[playerId]
  const grievance = Object.values(reality.grievances).some(
    (entry) =>
      entry.holderId === actorId && entry.againstId === playerId && entry.status !== 'RESOLVED'
  )
  const jealousy =
    stage === 'established' &&
    context.romanceEnabled !== false &&
    !hasRelationshipBoundary(reality, playerId, actorId, 'NO_CONFLICT_DISCUSSION')
      ? Object.values(reality.threads).find(
          (thread) =>
            thread.type === 'JEALOUSY' &&
            thread.status === 'OPEN' &&
            thread.jealousObserverId === actorId &&
            thread.romanticPartnerId === playerId &&
            (thread.earliest?.day ?? 0) >= day - 2 &&
            context.players.some(
              ({ id, status }) =>
                id === thread.romanticRivalId && status !== 'evicted' && status !== 'jury'
            ) &&
            !pending.some(
              (entry) => entry.payload?.relationshipThreadEventId === thread.triggerEventId
            )
        )
      : undefined
  const beat = planRelationshipStoryBeat(reality, {
    ownerId: actorId,
    targetId: playerId,
    at: { day, phase },
    romanceEnabled: context.romanceEnabled,
    characterAware: true,
  })
  if (stage !== 'introductions' && familiar && !beat && !jealousy) return null

  let intent: RealityRelationshipIntentKind = familiar ? 'DEEPEN_BOND' : 'CONNECT'
  if (jealousy) intent = 'SEEK_REASSURANCE'
  else if (beat?.storyFamily === 'conflict' && (grievance || stage === 'established'))
    intent = beat.intent
  else if (stage !== 'introductions' && beat?.storyFamily === 'repair') intent = 'REPAIR'
  else if (stage !== 'introductions' && familiar && beat) {
    if (beat.intent === 'RECRUIT' && !alreadyAllies && (edge?.trust ?? 0) >= 12) intent = 'RECRUIT'
    if (beat.storyFamily === 'romance' && (edge?.attraction ?? 0) >= 28) intent = beat.intent
    if (beat.intent === 'CONFIDE') intent = 'CONFIDE'
  }
  const relationshipBeatId = `relationship-beat:${actorId}:${playerId}:${intent}:${day}`
  if (reality.relationshipAutonomy.reservedBeatIds.includes(relationshipBeatId)) return null
  const rival = context.players.find(({ id }) => id === jealousy?.romanticRivalId)
  return {
    type: intent === 'RECRUIT' ? ('alliance_proposal' as const) : ('check_in' as const),
    scenarioKey: SCENE_FOR_INTENT[intent] ?? 'relationship_friendship_check_in',
    liveTopic: intent === 'RECRUIT' ? undefined : ('personal' as const),
    relationshipIntent: intent,
    relationshipBeatId,
    ...(jealousy && rival
      ? {
          relationshipThreadId: jealousy.id,
          relationshipThreadEventId: jealousy.triggerEventId,
          subjectId: rival.id,
        }
      : {}),
    authoredOpening: livePersonalOpening({
      actorId,
      day,
      familiar,
      intent,
      grievance,
      playerOnBlock: (context.nomineeIds ?? []).includes(playerId),
      firstPhase: phase !== 'social_2',
      witnessedRival: rival?.name ?? rival?.id,
    }),
  }
}

/** Revisit house talk only when every listener is entitled to the underlying fact. */
export function readSharedAllianceIntel(
  reality: RealityDomainState,
  memberIds: readonly string[],
  day: number,
  players: readonly AutonomyPlayer[]
) {
  const fact = Object.values(reality.facts)
    .reverse()
    .find(
      (item) =>
        item.day >= day - 1 &&
        item.day <= day &&
        [
          'COMPETITION_THROW_SUSPICION',
          'SECRET_MEETING',
          'ALLIANCE_PUBLIC_CLAIM',
          'ALLIANCE_EXPOSED',
        ].includes(item.propositionType) &&
        !item.subjectIds.some((id) => memberIds.includes(id)) &&
        memberIds.every((id) => canActorKnowFact(item, id)) &&
        isRealityFactEligibleForCurrentUse(item, players)
    )
  return fact
    ? formatIntelLeadText(
        fact,
        players.map(({ id, name }) => ({ id, name: name ?? id }))
      )
    : undefined
}

function livePersonalOpening(input: {
  actorId: string
  day: number
  familiar: boolean
  intent?: string
  witnessedRival?: string
  grievance?: boolean
  playerOnBlock?: boolean
  firstPhase: boolean
}) {
  const voice = getSocialPersonality(input.actorId, true)
  const open = voice.warmth >= 0.6
  const direct = voice.assertiveness >= 0.62
  if (input.witnessedRival) {
    return direct
      ? `I saw you with ${input.witnessedRival}, and I got a little jealous. Can we talk about it?`
      : `Seeing you with ${input.witnessedRival} got to me more than I expected. Could we talk somewhere quiet?`
  }
  switch (input.intent) {
    case 'EXPLORE_ROMANCE':
      return direct
        ? 'I keep looking for a reason to sit next to you. Are you feeling that too?'
        : 'I caught myself hoping you’d come find me. Would you want some time together, just us?'
    case 'MAINTAIN_ROMANCE':
      return open
        ? 'I miss when we could talk without checking who was watching. Want to sit with me for a bit?'
        : 'I want to know how you’re feeling about us. We can leave the game out of it.'
    case 'REPAIR':
      return 'I’ve been thinking about how we left things. Would you let me try to clear the air?'
    case 'SEEK_REASSURANCE':
    case 'CONFRONT':
      return input.grievance
        ? direct
          ? 'What happened between us still stings. Can we talk about it plainly?'
          : 'I’ve been quieter around you since things went wrong between us. Do you have a minute?'
        : 'I’m having a harder time reading you lately. How are things between us from your side?'
    case 'CONFIDE':
      return open
        ? 'Being watched all day gets to me more than I let on. How have you been handling it?'
        : 'Can I tell you something I’ve been keeping to myself? I’ve had a harder time settling in than it looks.'
    case 'RECRUIT':
      return direct
        ? 'I’m looking for someone I can compare notes with before plans change. Would you be open to working together?'
        : 'I’ve liked the way we’ve talked so far. Would you want to start checking in before we make game decisions?'
  }
  if (input.playerOnBlock) {
    return open
      ? 'How are you doing away from all the campaigning? I can listen if you need that.'
      : 'You’ve probably had enough people asking about the block. Want some company for a bit?'
  }
  const stage = liveSocialStage(input.day)
  if (!input.familiar && stage === 'established') {
    return open
      ? 'It feels strange that we’ve lived under the same roof this long and barely talked one on one. Want to change that?'
      : 'I’ve seen you around everyone else. I’d rather get to know you without the whole room listening.'
  }
  if (stage === 'introductions' || !input.familiar) {
    if (input.firstPhase) {
      return open
        ? 'We haven’t had much time to settle in. What’s something you miss when you’re away from home?'
        : 'I’m still getting used to having everyone around all the time. Are you finding it easy to settle in?'
    }
    return direct
      ? 'Now that we’ve had a minute to breathe, what do you usually do when you need space?'
      : 'Want to sit with me for a bit? I’m curious what you’re like away from the cameras.'
  }
  const lines = open
    ? [
        'I like that we can sit together without figuring out the whole house. What’s been on your mind today?',
        'Tell me something good that happened today. I could use a break from everybody’s theories.',
        'Come sit with me for a bit. What would you be doing right now if you were back home?',
      ]
    : [
        'I’ve been taking a bit of time to myself. How’s the day been for you, away from the game?',
        'I could use a quiet minute with someone I know. Want to sit for a bit?',
        'Everyone’s in a rush to talk game. I’d rather hear how you’re actually doing.',
      ]
  return lines[Math.floor(seededUnit(input.day, input.actorId) * lines.length)]!
}

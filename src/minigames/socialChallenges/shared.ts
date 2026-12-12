import type { GenericMinigameProps } from '../reactComponents'

export {
  buildChallengeCompletion,
  challengeRng,
  isSocialChallengeGameKey,
  pickWeighted,
  shuffle,
  socialPreference,
  type SocialChallengeCompletion,
  type SocialChallengeRead,
} from './sharedCore'

export type ChallengePlayer = NonNullable<GenericMinigameProps['participants']>[number]

export function getChallengePlayers(props: GenericMinigameProps): ChallengePlayer[] {
  const players =
    props.participants ??
    props.participantIds?.map((id) => ({
      id,
      name: id,
      isHuman: false,
      precomputedScore: 0,
      previousPR: null,
    })) ??
    []
  return [...new Map(players.map((player) => [player.id, player])).values()]
}

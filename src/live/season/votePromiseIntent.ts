import type { LiveSeasonContext } from './protocol'

type Housemate = { id: string; name: string }
type VoteTurn = { userText?: string; reply: string }
type VotePromiseIntent = { kind: 'commit' | 'clarify'; subject: Housemate }

const normalize = (text: string) =>
  text.trim().toLowerCase().replace(/[‘’]/gu, "'").replace(/\s+/gu, ' ')

const directVote =
  /^(?:(?:i promise )?i(?:'ll| will|'m going to| am going to) vote|i(?: promise to| commit to)? vote|i(?:'m| am) voting|i commit to voting) (?:to evict |against |for |out )?(.+)$/u
const directBallot = /^my (?:eviction )?vote (?:is for|is against|goes to) (.+)$/u
const directBulgarian =
  /^(?:ще гласувам|обещавам да гласувам|гласувам) (?:за изгонването на |срещу |за )(.+)$/u
const tentativePlan =
  /^(?:let's|let us|we should|should we|maybe we should) (?:attack |target |go after |evict |vote (?:to evict |against |for |out )?)(.+)$/u
const tentativeVote =
  /^i (?:might|may|think i'll|would like to|want to) vote (?:to evict |against |for |out )?(.+)$/u
const tentativeBulgarian =
  /^(?:да гласуваме (?:за изгонването на |срещу |за )|да атакуваме |да изгоним )(.+)$/u
const affirmative =
  /^(?:yes(?:,? (?:please|i confirm|i will))?|i confirm|confirm|да|потвърждавам)[.!]*$/u

function readVoteStatement(message: string, cast: readonly Housemate[]): VotePromiseIntent | null {
  const text = normalize(message)
    .replace(/^(?:(?:yes|no|ok(?:ay)?|actually|hey|hi|не|добре)[,!]?|да[,!]) /u, '')
    .replace(/[.!?]+$/u, '')
    .replace(/ (?:today|tonight|(?:for|at) (?:this|today's) eviction|днес|тази вечер)$/u, '')
  const direct = directVote.exec(text) ?? directBallot.exec(text) ?? directBulgarian.exec(text)
  const candidate =
    direct ?? tentativePlan.exec(text) ?? tentativeVote.exec(text) ?? tentativeBulgarian.exec(text)
  if (!candidate) return null

  const name = candidate[1].replace(/ out$/u, '')
  const matches = cast.filter(
    (player) => normalize(player.name) === name || normalize(player.id) === name
  )
  if (matches.length !== 1) return null
  return { kind: direct && !message.includes('?') ? 'commit' : 'clarify', subject: matches[0] }
}

export function votePromiseQuestion(name: string, language: LiveSeasonContext['language']) {
  return language === 'bg'
    ? `Обещаваш ли да гласуваш за изгонването на ${name} днес? Отговори с „да“, за да потвърдиш.`
    : `Are you promising to vote to evict ${name} today? Reply yes to confirm.`
}

/** A short confirmation is meaningful only after our own question in this conversation. */
export function readLiveVotePromise(
  message: string,
  cast: readonly Housemate[],
  previous?: VoteTurn
): VotePromiseIntent | null {
  if (previous?.userText && affirmative.test(normalize(message))) {
    const pending = readVoteStatement(previous.userText, cast)
    if (
      pending?.kind === 'clarify' &&
      [
        votePromiseQuestion(pending.subject.name, 'en'),
        votePromiseQuestion(pending.subject.name, 'bg'),
      ].includes(previous.reply)
    )
      return { kind: 'commit', subject: pending.subject }
  }
  return readVoteStatement(message, cast)
}

/** Keep a natural reply when the model attached the wrong action to it. */
export function conversationWithoutVotePromise(
  reply: string,
  language: LiveSeasonContext['language']
): string {
  if (!/\b(?:vot\w*|ballot|evict\w*|promis\w*|commit\w*)\b|гласув|обеща|изгонва/iu.test(reply))
    return reply
  return language === 'bg' ? 'Слушам те. Разкажи ми още.' : 'I hear you. Tell me more.'
}

import type { PreviewSession } from './types'

export const LIVE_PHASE_NAMES: Record<string, string> = {
  social_1: 'Social Phase',
  nominations: 'Nominations',
  nomination_results: 'Nominations',
  pos_comp_announcement: 'Power of Safety',
  pos_comp: 'Safety Challenge',
  pos_results: 'Safety Results',
  pos_ceremony: 'Safety Ceremony',
  pos_ceremony_results: 'Safety Ceremony',
  social_2: 'Last Conversations',
  live_vote: 'Live Vote',
  eviction_results: 'Eviction',
  week_end: 'End of Day',
  week_start: 'A New Day',
}

export function publicPreviewBroadcasts(session: PreviewSession) {
  const { view } = session
  return (
    view.dayCycle?.broadcasts ??
    view.voting?.broadcasts ??
    view.safety?.broadcasts ??
    view.nominations?.broadcasts ??
    []
  )
}

export function describePreviewStage(session: PreviewSession) {
  const { view } = session
  const name = (id: string | null | undefined) =>
    session.cast.find((actor) => actor.id === id)?.name ?? 'участника'
  let text = 'Натисни Play, за да продължиш деня.'
  let action = 'Продължи'
  if (view.socialWindow.status === 'OPEN') {
    text = 'Избери съквартирант или отвори Social, за да поговорите. Когато си готов, натисни Play.'
    action = 'Приключи разговорите'
  } else if (view.nominations?.awaitingYourNominations) {
    text = 'Ти си LOH. Избери двама участници за номинация.'
    action = 'Избери номинации'
  } else if (view.nominations && view.phase === 'nomination_results') {
    text = `Номинирани са ${view.nominations.nomineeIds.map(name).join(' и ')}. Предстои Power of Safety.`
    action = 'Към Safety'
  } else if (view.safety?.competition && view.phase === 'pos_comp') {
    text = view.safety.competition.awaitingYourChoice
      ? 'Твоят двубой започва. Избери камък, ножица или хартия.'
      : 'Следващият двубой определя кой остава в състезанието.'
    action = 'Отвори състезанието'
  } else if (view.safety?.awaitingYourSafetyDecision) {
    text = 'Ти държиш Safety. Ще спасиш ли някого от номинация?'
    action = 'Решение за Safety'
  } else if (view.safety?.awaitingYourSafetySave) {
    text = 'Избери кого ще спасиш от номинация.'
    action = 'Избери кого спасяваш'
  } else if (view.safety?.awaitingYourReplacement) {
    text = 'Кой ще заеме освободеното място сред номинираните?'
    action = 'Избери замяна'
  } else if (view.voting?.awaitingYourVote) {
    text = 'Време е да гласуваш. Кого искаш да напусне къщата?'
    action = 'Гласувай'
  } else if (view.voting?.pendingEviction) {
    text = view.voting.pendingEviction.message
    action = 'Потвърди елиминацията'
  } else if (view.voting?.complete) {
    text = view.voting.playerEliminated
      ? 'Твоето участие приключи. Следва обзорът на Ден 1.'
      : `${name(view.voting.evictedId)} напуска. Време е за обзора на деня.`
    action = 'Към края на деня'
  } else if (view.dayCycle?.complete) {
    text = view.dayCycle.playerEliminated
      ? 'Тестовият сезон приключи с твоето отпадане. Обзорът на Ден 1 е запазен.'
      : 'Ден 2 е започнал. Дотук е готовата част от локалния LIVE тест.'
    action = 'Виж обзора'
  } else if (view.dayCycle) {
    text = 'Ден 1 приключва. Отношенията и обещанията се пренасят към новия ден.'
    action = view.phase === 'week_end' ? 'Започни Ден 2' : 'Завърши Ден 1'
  }
  const latest = publicPreviewBroadcasts(session)
    .filter((broadcast) => !('resolved' in broadcast) || broadcast.resolved !== true)
    .at(-1)
  return { title: LIVE_PHASE_NAMES[view.phase] ?? 'LIVE', text, action, broadcast: latest?.text }
}

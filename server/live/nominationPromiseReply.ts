import type { LiveSeasonChatRequest } from '../../src/live/season/protocol'
import { mentionsLiveAllianceName } from '../../src/live/season/allianceInvitation'
import { LIVE_NOMINATION_PROMISE } from '../../src/social/reality/nominationPromises'

const accountability =
  /\b(?:promis\w*|gave (?:me|us) your word|said (?:you|u) would|we agreed|went back on|broke (?:your|our) word)\b|обеща|уговор|даде дума/iu

/** A nomination agreement is the speaker's own commitment, visible to this audience. */
export function groundNominationPromise(request: LiveSeasonChatRequest): string | undefined {
  if (request.kind !== 'chat' || !accountability.test(request.text)) return
  const { context: c } = request
  const referencesNomination =
    /\b(?:nominat\w*|noms|put (?:him|her|them) up|block)\b|номин|блок/iu.test(request.text)
  const named = c.cast.filter(
    ({ id, name }) =>
      id !== c.humanId && id !== c.actor.id && mentionsLiveAllianceName(request.text, name)
  )
  const shortReference = /^(?:you|u) promised(?: me| that)?[?.! ]*$/iu.test(request.text)
  if (!referencesNomination && !named.length && !shortReference) return
  const candidates = c.actor.promises.filter(
    (promise) =>
      promise.kind === LIVE_NOMINATION_PROMISE &&
      promise.promisorId === c.actor.id &&
      promise.beneficiaryIds.includes(c.humanId) &&
      promise.deadline &&
      promise.deadline.day >= c.day - 1 &&
      !promise.terms?.outcomePrivate &&
      typeof promise.terms?.targetId === 'string'
  )
  const known = named.length
    ? candidates.filter((promise) => named.some(({ id }) => id === promise.terms?.targetId))
    : referencesNomination || candidates.length === 1
      ? candidates
      : []
  const subjects = [...new Set(known.map((promise) => promise.terms?.targetId))]
  const say = (en: string, bg: string) => (c.language === 'bg' ? bg : en)
  if (
    !subjects.length &&
    referencesNomination &&
    /\b(?:never|didn['’]t|did not)\b|не номинира/iu.test(request.text)
  ) {
    const events = [...c.actor.events].reverse()
    const announced = c.actor.events.find(
      (event) =>
        event.kind === 'CEREMONY_NOMINATIONS_LOCKED' &&
        ['nominations', 'nomination_results'].includes(event.phase) &&
        event.actorId === c.actor.id &&
        event.day >= c.day - 1
    )
    const discussed =
      announced &&
      events.find(
        (event) =>
          ['LIVE_NOMINATION_PLAN_DISCLOSED', 'LIVE_NOMINATION_PLAN_CHANGED'].includes(event.kind) &&
          event.actorId === c.actor.id &&
          event.day === announced.day
      )
    const leftOff = discussed?.targetIds.filter(
      (id) =>
        !announced?.targetIds.includes(id) &&
        (!named.length || named.some((person) => person.id === id))
    )
    if (leftOff?.length === 1) {
      const name = c.cast.find(({ id }) => id === leftOff[0])?.name
      if (name)
        return say(
          'I did tell you ' +
            name +
            ' was in my plan. I changed the slate before the ceremony, and I understand why that matters to you.',
          'Казах ти, че ' +
            name +
            ' е в плана ми. Промених номинациите преди церемонията и разбирам защо това е важно за теб.'
        )
    }
  }
  if (subjects.length !== 1) return
  const [promise] = known
  const name = c.cast.find(({ id }) => id === subjects[0])?.name
  if (!name) return
  if (promise.status === 'BROKEN')
    return say(
      'I gave you my word about ' +
        name +
        ' and put up a different slate. I know I left you counting on something I didn’t do.',
      'Дадох ти дума за ' +
        name +
        ', а номинирах други. Знам, че те оставих да разчиташ на нещо, което не направих.'
    )
  if (promise.status === 'KEPT')
    return say(
      'I said I’d nominate ' + name + ', and that was part of my announced slate.',
      'Казах, че ще номинирам ' + name + ', и това беше част от обявените ми номинации.'
    )
  if (promise.status === 'VOID')
    return say(
      'That promise was for a nomination I had the power to make. The decision changed and the promise ended.',
      'Обещанието беше за номинация, която зависеше от мен. Решението се промени и уговорката приключи.'
    )
  if (promise.status === 'ACTIVE')
    return say(
      'Yes, I gave you my word about ' + name + '. My opening nomination is still ahead.',
      'Да, дадох ти дума за ' + name + '. Обявяването на номинациите още предстои.'
    )
  return undefined
}

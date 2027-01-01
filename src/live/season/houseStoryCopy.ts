import type { RealityDomainState, RealityHouseStoryBeat } from '../../social/reality/types'

export function houseStoryThreadIds(seasonId: string) {
  return {
    confidence: `live-story:${seasonId}:confidence`,
    cooperation: `live-story:${seasonId}:cooperation`,
  }
}

export function visibleHouseStories(
  reality: RealityDomainState,
  seasonId: string,
  viewerId: string
) {
  const visible = (threadId: string, kind: string) => {
    const beats = reality.threads[threadId]?.houseStoryBeats?.filter(
      (beat) =>
        beat.visibility === 'HOUSE_PUBLIC' ||
        beat.actorId === viewerId ||
        beat.targetId === viewerId
    )
    const latest = beats?.at(-1)
    return beats && latest ? [{ kind, threadId, beats, latest }] : []
  }
  const existing = Object.entries(houseStoryThreadIds(seasonId)).flatMap(([kind, threadId]) =>
    visible(threadId, kind)
  )
  const background = Object.values(reality.threads)
    .filter(
      ({ id, backgroundExchange }) =>
        backgroundExchange && id.startsWith(`house-exchange:${seasonId}:`)
    )
    .flatMap(({ id, backgroundExchange }) => visible(id, backgroundExchange!.family))
    .reverse()
  return [
    ...existing,
    ...background.filter(({ kind }) => kind === 'strategy').slice(0, 2),
    ...background.filter(({ kind }) => kind !== 'strategy').slice(0, 1),
  ]
}

export function houseStoryTitle(kind: string, bg: boolean) {
  switch (kind) {
    case 'confidence':
      return bg ? 'Дадена дума' : 'A word in confidence'
    case 'strategy':
      return bg ? 'Разговори за играта' : 'Behind the game'
    case 'bond':
      return bg ? 'Личен разговор' : 'A personal moment'
    case 'repair':
      return bg ? 'Опит за помирение' : 'Making amends'
    default:
      return bg ? 'Съюз под въпрос' : 'A deal on shaky ground'
  }
}

export function houseStoryBeatText(
  beat: Omit<RealityHouseStoryBeat, 'eventId'>,
  name: (id: string) => string,
  bg: boolean
): string {
  const actor = name(beat.actorId)
  const target = name(beat.targetId)
  const subject = beat.subjectId ? name(beat.subjectId) : ''
  switch (beat.kind) {
    case 'confidence':
      return bg
        ? `${actor}: „Ако търсиш с кого да обсъждаш вота, думите ти си остават между нас, ${target}.“`
        : `${actor}: “If you want to sound people out about the vote, your plans stay between us, ${target}.”`
    case 'offer':
      return bg
        ? `${actor}: „${target}, искаш ли първо да си сверим плановете за вота?“ Двамата се уговарят да говорят пак.`
        : `${actor}: “${target}, want to compare notes before the vote?” They agree to talk again.`
    case 'leak':
      return bg
        ? `${actor} разказва на ${target} за тайния разговор и добавя свое твърдение: „${subject} лично ми каза да събирам гласове срещу теб.“`
        : `${actor} tells ${target} about the private conversation and adds a claim. “${subject} told me to round up votes against you.”`
    case 'report':
      return bg
        ? `${actor}: „${subject} ми преразказа разговора ви, ${target}. Казва, че искаш гласове срещу мен. Това вярно ли е?“`
        : `${actor}: “${subject} told me about your conversation, ${target}. They said you wanted votes against me. Is that true?”`
    case 'confrontation':
      return bg
        ? `${actor}: „${target}, обеща ми да мълчиш. После пред ${subject} излезе, че аз събирам гласове. Кога ти казах такова нещо?“`
        : `${actor}: “You promised to keep it between us, ${target}. Then you told ${subject} I wanted votes against them. When did I ever say that?”`
    case 'admission':
      return bg
        ? `${actor}: „Да, ${target}. Разказах разговора ни. Частта за гласовете я измислих.“`
        : `${actor}: “Yes, ${target}. I told them about our conversation. I made up the part about the votes.”`
    case 'deflection':
      return bg
        ? `${actor}: „А сега ти го изкарваш така, сякаш вотът зависи от мен, ${target}. Внимавай какво ми приписваш.“`
        : `${actor}: “Now you’re making it sound like I decided the vote, ${target}. Watch what you pin on me.”`
    case 'withdrawal':
      return bg
        ? `${actor}: „След всичко, което чух, с теб няма да редим общ план, ${target}. Решението за вота си е мое.“`
        : `${actor}: “After hearing both of you, I’m done planning with you, ${target}. I’ll decide my own vote.”`
    case 'conditions':
      return bg
        ? `${actor}: „Слушам те, ${target}. След този скандал ще проверявам всичко лично. Решението за вота си е мое.“`
        : `${actor}: “I’ll listen, ${target}, but after that argument I’m checking every claim myself. I’ll decide my own vote.”`
    case 'departure':
      return bg
        ? `Разговорът за общ план между ${actor} и ${target} пропадна след отпадането на ${subject}.`
        : `The plan for ${actor} and ${target} to compare notes ended when ${subject} left the game.`
    case 'strategy_pitch':
      return beat.response === 'ACCEPT'
        ? bg
          ? `${target} подкрепи предложението на ${actor} за ${subject}.`
          : `${target} backed ${actor}’s proposal about ${subject}.`
        : bg
          ? `${actor} предложи на ${target} ход срещу ${subject}. Подкрепата остана несигурна.`
          : `${actor} pitched a move against ${subject} to ${target}. Support was still uncertain.`
    case 'personal_check_in':
      return beat.response === 'ACCEPT'
        ? bg
          ? `${actor} и ${target} поговориха насаме.`
          : `${actor} and ${target} took time for a private conversation.`
        : bg
          ? `${actor} опита да поведе личен разговор, но ${target} запази дистанция.`
          : `${actor} tried to open up, but ${target} kept some distance.`
    case 'warning_shared':
    case 'incoming_warning':
      return bg
        ? `${actor} предупреди ${target} за предложение на ${subject}.`
        : `${actor} warned ${target} about a proposal from ${subject}.`
    case 'claim_checked':
      return beat.response === 'ACCEPT'
        ? bg
          ? `${target} потвърди пред ${actor}, че е обсъждал ход срещу ${subject}.`
          : `${target} confirmed to ${actor} that a move against ${subject} had been discussed.`
        : bg
          ? `${actor} не получи потвърждение от ${target} за слуха около ${subject}.`
          : `${actor} asked ${target} about ${subject}. The claim remained unconfirmed.`
    case 'reconciliation':
      return beat.response === 'ACCEPT'
        ? bg
          ? `${target} прие извинението на ${actor}.`
          : `${target} accepted ${actor}’s apology.`
        : bg
          ? `${actor} се извини, а ${target} още имаше нужда от време.`
          : `${actor} apologized. ${target} still needed time.`
  }
}

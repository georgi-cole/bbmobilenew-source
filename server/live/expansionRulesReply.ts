import { mentionsLiveAllianceName } from '../../src/live/season/allianceInvitation'
import type { LiveSeasonChatRequest, LiveSeasonContext } from '../../src/live/season/protocol'

export function voxLiveRules(context: LiveSeasonContext): string[] {
  const format = context.expansionRules
  if (format?.format !== 'vox') return []
  const rules = [
    'Vox Populi is audience-led. There is no Leader of the Hub or LOH nomination plan. The audience decides evictions and the season winner regardless of the Public Mode setting.',
    'Only reveal published results. Never name or infer an individual secret nomination ballot. A conversation may discuss preferences but cannot cast a ballot or promise an audience vote.',
  ]
  if (format.finaleStage || context.phase.startsWith('jury')) {
    return [
      ...rules,
      'The last two face a final audience vote for the season winner. The Tribunal does not decide the winner. Do not predict or announce an unconfirmed verdict.',
    ]
  }
  if (context.phase.startsWith('final3')) {
    return [
      ...rules,
      'Final Three Parts 1 and 2 qualify winners to Part 3. Part 3 awards final immunity. The other two face an audience eviction vote for the remaining Final Two place. The immunity winner has no power to evict either finalist.',
    ]
  }
  if (format.finalFour) {
    rules.push(
      'At Final Four winning the opening competition grants no immunity. Last place starts on the block and the other three each cast one secret nomination choice. The audience still decides eviction.'
    )
  } else {
    rules.push(
      'The opening competition grants immunity to its winner and automatically nominates last place. The remaining places come from housemates’ secret nomination ballots. In a normal round each eligible housemate can name two targets, subject to available choices and any extra choice granted by the game. Follow the announced block rather than guessing how many people tied.'
    )
  }
  rules.push(
    'The Power of Safety can remove an eligible nominee. If a replacement is needed the game uses the existing nomination tally and protection rules. Neither the immunity winner nor the Safety holder names a replacement. The remaining block faces the audience.'
  )
  return rules
}

const historical = /\b(?:yesterday|last (?:round|week|day)|previous)\b|вчера|минал/iu
const evictionAuthority =
  /\b(?:who (?:can |will )?(?:decides?|chooses?|votes?) (?:on |for |in )?(?:the )?(?:eviction|elimination|who (?:leaves|goes|(?:gets|is) evicted))|who (?:gets? to|can) evict|does the (?:public|audience|house) (?:vote|evict)|who has the (?:sole |final )?eviction vote)\b|кой (?:решава кого да изгон|гласува за изгон|взима решението за изгон)/iu
const winnerAuthority =
  /\b(?:who (?:decides|chooses|votes for|picks) (?:the |this season's )?winner|who votes (?:in|at) the finale|does (?:the )?(?:jury|tribunal|public|audience) (?:choose|pick|decide) (?:the )?winner)\b|кой (?:избира победителя|решава кой печели)/iu
const replacementAuthority =
  /\b(?:who (?:chooses|names|picks|decides|can name) (?:the |a )?(?:replacement|backup)|(?:can|will|does) (?:you|the (?:loh|leader|safety winner|safety holder)) (?:pick|choose|name) (?:the |a )?(?:replacement|backup))\b|кой (?:избира|определя) заместника/iu
const ballotDisclosure =
  /\b(?:who (?:did|have) (?:you|u) (?:vote (?:for|to nominate)|nominate)|how did (?:you|u) vote|who voted (?:for|to nominate))\b|за кого гласува|кой гласува|кого номинира/iu
const nominationAuthority =
  /\b(?:who (?:chooses|makes|decides|picks) (?:the )?(?:nominees|nominations)|who (?:can nominate|nominates)|why (?:did (?:you|u) (?:nominate|put)|(?:am|was) i (?:nominated|on the block))|(?:did|can|will) (?:you|u|the loh) nominate)\b|кой (?:номинира|определя номинациите)|защо (?:ме номинира|съм номиниран)/iu
const voxOverview = /\bhow does vox populi work\b|как работи vox populi/iu
const pairRules =
  /\b(?:how (?:do|does) (?:cupid|pair|pairs|paired|the spell)|what (?:happens|if).*(?:pair|partner|spell)|(?:are|do|can|will) (?:we|partners|a pair|you and i).*(?:vote|sav(?:e[ds]?|ing)|nominat(?:e[ds]?|ing)|evict(?:s|ed|ing|ion)?|eliminat(?:e[ds]?|ion)|separat(?:e[ds]?|ely))|is (?:cupid.s |the )?spell (?:still |already )?(?:active|broken)|(?:did|has) (?:cupid|the spell) (?:break|broken|end|ended))\b|как (?:работи купидон|гласуват двойките)|магьосничеството|магията.*(?:край|падна)|ако.*партньор/iu
const partnerQuestion =
  /\b(?:who(?:'s| is) (?:my|your) (?:cupid )?partner|who (?:am i|are you) paired with|who is .+? (?:paired|partnered) with)\b|кой е (?:моят|твоят) партньор|с кого (?:съм|си) в двойка/iu

/** Direct rule questions use the engine's active format even when the provider is unavailable. */
export function groundExpansionRules(request: LiveSeasonChatRequest): string | undefined {
  if (request.kind !== 'chat' || historical.test(request.text)) return
  const { context: c, text } = request
  const expansion = c.expansionRules
  if (!expansion) return
  const say = (en: string, bg: string) => (c.language === 'bg' ? bg : en)
  const name = (id: string) => c.cast.find((player) => player.id === id)?.name
  if (expansion.format === 'vox') {
    const endgame = Boolean(
      expansion.finaleStage || c.phase.startsWith('final3') || c.phase.startsWith('jury')
    )
    if (voxOverview.test(text))
      return say(
        'There’s no LOH in Vox Populi. The house nominates by secret ballot. The audience decides the evictions and the season winner.',
        'Във Vox Populi няма лидер. Съквартирантите номинират с таен вот. Публиката решава кой отпада и кой печели.'
      )
    if (winnerAuthority.test(text))
      return say(
        'The audience chooses the season winner in the final public vote.',
        'Публиката избира победителя във финалния зрителски вот.'
      )
    if (evictionAuthority.test(text))
      return say(
        'The audience decides who leaves Vox Populi.',
        'Публиката решава кой напуска Vox Populi.'
      )
    if (replacementAuthority.test(text)) {
      if (endgame)
        return say(
          'There is no Safety replacement at this stage.',
          'На този етап няма заместник след Силата.'
        )
      return say(
        'If Safety opens a spot, the game uses the nomination tally to find the next eligible replacement.',
        'Ако Силата освободи място, играта използва сбора от номинационните гласове, за да определи допустимия заместник.'
      )
    }
    if (ballotDisclosure.test(text))
      return say(
        'The nomination ballots are secret. We can talk about who ended up on the block.',
        'Номинационните бюлетини са тайни. Можем да обсъдим кой е на блока.'
      )
    if (nominationAuthority.test(text)) {
      if (endgame)
        return say(
          'There is no new nomination ballot at this stage. Final immunity and the audience decide the last elimination.',
          'На този етап няма нова номинационна бюлетина. Финалният имунитет и публиката решават последното изгонване.'
        )
      if (
        expansion.automaticNomineeId === c.humanId &&
        /\bwhy\b.*\b(?:me|i)\b|защо.*(?:ме|съм)/iu.test(text)
      )
        return say(
          'You went straight onto the block because you finished last in the opening competition. The house fills the other spots by secret ballot.',
          'Ти попадна директно на блока, защото завърши последен в началното състезание. Останалите места се определят с таен вот.'
        )
      return say(
        'Last place is nominated automatically. The house fills the other places by secret ballot.',
        'Последният в състезанието получава автоматична номинация. Останалите места се определят с таен вот.'
      )
    }
    return
  }

  if (expansion.format === 'cupid_broken') {
    if (pairRules.test(text) || partnerQuestion.test(text))
      return say(
        'Cupid’s spell has broken. We’re playing individually now. Past partnerships still matter socially.',
        'Магията на Купидон се развали. Вече играем поотделно. Предишните партньорства още влияят на отношенията.'
      )
    if (winnerAuthority.test(text))
      return say(
        'The Tribunal votes for the winner at the finale.',
        'Трибуналът гласува за победителя на финала.'
      )
    return
  }

  if (partnerQuestion.test(text)) {
    const subjectId = /\bmy\b|\bam i\b|моят|съм/iu.test(text)
      ? c.humanId
      : /\byour\b|\bare you\b|твоят|\bси\b/iu.test(text)
        ? c.actor.id
        : c.cast.find((player) => mentionsLiveAllianceName(text, player.name))?.id
    const pair = expansion.pairs.find((members) => subjectId && members.includes(subjectId))
    if (pair)
      return say(
        `${name(pair[0])} and ${name(pair[1])} are a Cupid pair.`,
        `${name(pair[0])} и ${name(pair[1])} са двойка на Купидон.`
      )
    return expansion.pairs.length
      ? say(
          'I don’t have a current pairing for that housemate.',
          'Нямам потвърдена двойка за този съквартирант.'
        )
      : say('The pairs haven’t been revealed.', 'Двойките още не са обявени.')
  }
  if (pairRules.test(text))
    return say(
      'While the spell is active, partners share game powers and protections. Nominations, saves and evictions apply to the pair. Eligible partners make one eviction decision together, and both votes go to the same target.',
      'Докато магията е активна, партньорите споделят силите и защитите си. Номинацията, спасяването и изгонването важат за двойката. Партньорите вземат общо решение и двата им гласа отиват за един и същ номиниран.'
    )
}

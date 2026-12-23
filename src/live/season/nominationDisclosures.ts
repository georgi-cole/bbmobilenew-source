import type { GameState } from '../../types'
import type { RealitySocialEvent } from '../../social/reality/types'
import { isBeforeInitialNominations } from '../../social/lohConsultationCopy'
import { mentionsLiveAllianceName } from './allianceInvitation'
import type { LiveConversationEntry } from './conversationTypes'
import type { LiveSeasonContext } from './protocol'

function disclosedNominees(entry: LiveConversationEntry, players: GameState['players']): string[] {
  if (entry.disclosedNomineeIds?.length) return entry.disclosedNomineeIds
  // Recover the old game's explicit slate lines in an existing save. Tentative
  // reads, decoys and loose conversation aren't recorded as a full slate.
  const slate = entry.reply.match(
    /^(?:My planned opening nominees are |You convinced me\. I now plan to nominate |I[’']m planning to nominate |Обмислям да номинирам )([^.;]+)[.;]/iu
  )?.[1]
  return slate
    ? players
        .filter(
          (player) =>
            mentionsLiveAllianceName(slate, player.name) ||
            (player.isUser && /\byou\b/iu.test(slate))
        )
        .map((player) => player.id)
    : []
}

export function projectLiveNominationDisclosures(
  game: GameState,
  events: readonly RealitySocialEvent[],
  humanId: string,
  targetId: string,
  alliance: LiveSeasonContext['alliance']
): LiveSeasonContext['actor']['events'] {
  const latest = new Map<string, LiveSeasonContext['actor']['events'][number]>()
  const names = (ids: readonly string[]) =>
    new Intl.ListFormat('en').format(
      ids.map((id) => game.players.find((player) => player.id === id)?.name ?? id)
    )
  for (const entry of (game.liveSeason?.conversationEntries ?? []).slice().reverse()) {
    if (
      entry.day < game.week - 1 ||
      entry.day > game.week ||
      entry.status !== 'completed' ||
      !isBeforeInitialNominations(entry.phase) ||
      latest.has(entry.targetId)
    )
      continue
    const heard = entry.allianceId
      ? alliance
        ? entry.allianceId === alliance.id &&
          alliance.memberIds.every((id) => entry.audienceIds?.includes(id))
        : [humanId, targetId].every((id) => entry.audienceIds?.includes(id))
      : !alliance && entry.targetId === targetId
    if (!heard) continue
    const original = disclosedNominees(entry, game.players)
    if (original.length === 0) continue
    const actual = events.find(
      (event) =>
        event.type === 'CEREMONY_NOMINATIONS_LOCKED' &&
        event.day === entry.day &&
        event.actorId === entry.targetId &&
        !event.tags.includes('nomination_stage:REPLACEMENT') &&
        !event.tags.includes('replacement_nominee')
    )
    const changed =
      actual &&
      (actual.targetIds.length !== original.length ||
        actual.targetIds.some((id) => !original.includes(id)))
    latest.set(entry.targetId, {
      kind: changed ? 'LIVE_NOMINATION_PLAN_CHANGED' : 'LIVE_NOMINATION_PLAN_DISCLOSED',
      day: entry.day,
      phase: actual?.phase ?? entry.phase,
      actorId: entry.targetId,
      targetIds: [...(actual?.targetIds ?? original)],
      outcome: changed ? 'CHANGED' : actual ? 'FOLLOWED' : 'PENDING',
      detail:
        `${names([entry.targetId])} told this audience they planned to nominate ${names(original)}.` +
        (actual ? ` Their announced opening nominees were ${names(actual.targetIds)}.` : ''),
    })
    if (latest.size >= 2) break
  }
  return [...latest.values()]
}

import { canCastClassicEvictionVoteFromRead } from '../../src/ai/evictionVoting'
import { selectOrdinarySafetyReplacementCandidates } from '../../src/ai/safetyReplacement'
import type { LiveStoredSeason } from './seasonService'

type ChatRulesState = {
  authority: LiveStoredSeason['authority']
  gameplay?: Extract<LiveStoredSeason, { gameplay: unknown }>['gameplay']
}

const RULES = [
  'LOH chooses two initial nominees and any required replacement. Other contestants can persuade but cannot nominate.',
  'Power of Safety (POS) wins are not completed saves. At the ceremony a nominated winner automatically saves themself; a non-nominated winner may save one nominee or decline. LOH replaces a saved nominee before voting. LOH, POS holder, saved players and current nominees cannot be replacements.',
  'After the final block is set, eligible housemates vote to evict a nominee. Nominees and LOH do not cast regular votes; LOH breaks ties. Votes are not known in advance.',
  'A pawn/decoy is someone nominated with the intention of keeping them; an eviction target is someone the speaker wants voted out. An already-nominated player can still be the eviction target. Pawns can be evicted if votes turn; no promised result is guaranteed.',
] as const

/** Ordinary Classic only: public mechanics and chronology, never AI plans or ballots. */
export function buildLivePreviewChatRules(season: ChatRulesState, actorId: string) {
  if (!season.gameplay) throw new Error('Unsupported LIVE chat rules')
  const game = season.gameplay
  const phase = game.phase
  const safety = 'posWinnerId' in game ? game : null
  const winnerId = safety?.posWinnerId ?? null
  const savedIds = [...(safety?.povProtectedIds ?? [])]
  const beforeCeremony = phase === 'pos_results' || phase === 'pos_ceremony'
  const replacementPending =
    phase === 'pos_ceremony_results' && savedIds.length > 0 && game.nomineeIds.length === 1
  const blockIsFinal =
    ['social_2', 'live_vote'].includes(phase) ||
    (phase === 'pos_ceremony_results' &&
      game.nomineeIds.length === 2 &&
      !safety?.awaitingPovDecision &&
      !safety?.awaitingPovSaveTarget) ||
    (phase === 'eviction_results' && game.nomineeIds.length === 2)

  let phaseMeaning: string
  if (phase === 'social_1' || phase === 'nominations' || game.awaitingNominations) {
    phaseMeaning = 'Initial nominations are still ahead; discuss who should go on the block.'
  } else if (phase === 'nomination_results') {
    phaseMeaning = 'Initial nominees are known. Safety has not been won or used yet.'
  } else if (phase === 'pos_comp_announcement' || phase === 'pos_comp') {
    phaseMeaning = 'Safety competition is ahead or underway; its winner is not known yet.'
  } else if (beforeCeremony) {
    phaseMeaning =
      'Safety winner is known; the save and replacement have not happened. Plan the potential final block now, before voting.'
  } else if (replacementPending) {
    phaseMeaning =
      'A nominee was saved. LOH must name the replacement before final pitches and votes.'
  } else if (phase === 'pos_ceremony_results' && !blockIsFinal) {
    phaseMeaning =
      'Safety holder is still deciding whether or whom to save; replacement follows any save.'
  } else if (phase === 'pos_ceremony_results' || phase === 'social_2') {
    phaseMeaning =
      'Final nominees are set. Discuss whom to evict and campaign before the live vote.'
  } else if (phase === 'live_vote') {
    phaseMeaning =
      'Housemates are voting on the final nominees; do not invent anyone’s ballot or the result.'
  } else {
    phaseMeaning =
      'The voting or day-end result is being resolved; use only recorded public outcomes.'
  }

  return {
    rules: RULES,
    phaseMeaning,
    blockIsFinal,
    initialNomineeCandidates:
      game.nomineeIds.length === 0 &&
      ['social_1', 'nominations', 'nomination_results'].includes(phase)
        ? game.players
            .filter(
              (player) =>
                player.id !== game.lohId &&
                season.authority.context.activeActorIds.includes(player.id)
            )
            .map((player) => player.id)
        : [],
    safety: {
      winnerId,
      savedIds,
      selfSaveAtCeremonyId:
        beforeCeremony && winnerId && game.nomineeIds.includes(winnerId) ? winnerId : null,
      replacementPending,
      replacementCandidatesIfNeeded:
        safety && winnerId && (beforeCeremony || replacementPending)
          ? selectOrdinarySafetyReplacementCandidates({
              players: game.players,
              lohId: game.lohId,
              holderId: winnerId,
              nomineeIds: game.nomineeIds,
              savedId: safety.povSavedId,
              protectedIds: savedIds,
            }).map((player) => player.id)
          : [],
    },
    yourVoteRole:
      actorId === game.lohId
        ? 'LOH: tie-breaker only, no regular eviction vote'
        : canCastClassicEvictionVoteFromRead(
              {
                players: game.players,
                nomineeIds: game.nomineeIds,
                leaderRoleIds: game.lohId ? [game.lohId] : [],
              },
              actorId
            )
          ? 'Regular voter if the final block leaves you eligible'
          : 'Currently ineligible for a regular eviction vote',
  }
}

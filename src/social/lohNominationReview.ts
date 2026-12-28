import { isCanonicalPlanningDay } from '../ai/lohNominationPlan'
import { adoptLiveConversationNominationTarget } from '../live/season/conversationState'
import { getEligibleNominationTargets, getNominationTargetScore } from '../store/gameSlice'
import type { RootState } from '../store/store'
import { isProtectedSocialAlly } from './allianceTargetContinuity'
import { getPersistentSocialHistory } from './socialHistory'

const openingPhases = ['loh_results', 'social_1', 'nominations']

/** Review arguments the leader actually received before the nomination result is recorded. */
export function reviewLohNominations({ game, social }: RootState) {
  const plan = game.lohNominationPlan
  if (
    game.phase !== 'nominations' ||
    !isCanonicalPlanningDay(game) ||
    !plan ||
    plan.status !== 'planned' ||
    plan.week !== game.week ||
    plan.lohId !== game.lohId ||
    game.players.find(({ id }) => id === plan.lohId)?.isUser
  )
    return null

  const { lohId } = plan
  const legal = getEligibleNominationTargets(game, lohId)
  const candidates = new Map(legal.map((player) => [player.id, player]))
  const persuasion = new Map<string, Map<string, number>>()
  const protection = new Map<string, number>()
  const credibility = (speakerId: string) => {
    const edge = social.reality.relationships[lohId]?.[speakerId]
    const affinity = social.relationships[lohId]?.[speakerId]?.affinity ?? 0
    const aligned = isProtectedSocialAlly(social.reality, social.relationships, lohId, speakerId)
    return Math.max(
      0,
      Math.min(
        20,
        4 +
          (edge?.trust ?? affinity) / 8 +
          (edge?.reliability ?? 0) / 10 -
          (edge?.suspicion ?? 0) / 8 +
          (aligned ? 3 : 0)
      )
    )
  }
  for (const entry of getPersistentSocialHistory(social)) {
    if (
      entry.actionId !== 'pitch_target' ||
      entry.week !== game.week ||
      !openingPhases.includes(entry.phase ?? '') ||
      entry.targetId !== lohId ||
      entry.actorId === lohId ||
      !entry.subjectId ||
      !candidates.has(entry.subjectId) ||
      (entry.targetReactions?.[lohId]
        ? entry.targetReactions[lohId] !== 'ACCEPT'
        : entry.outcome !== 'success')
    )
      continue
    const prior = persuasion.get(entry.subjectId) ?? new Map<string, number>()
    const weight = credibility(entry.actorId)
    if (weight < 6) continue
    prior.set(entry.actorId, weight)
    persuasion.set(entry.subjectId, prior)
  }

  for (const promise of Object.values(social.reality.promises)) {
    if (
      promise.kind === 'protect' &&
      promise.status === 'ACTIVE' &&
      promise.createdAt.day === game.week &&
      openingPhases.includes(promise.createdAt.phase) &&
      promise.beneficiaryIds.includes(lohId) &&
      candidates.has(promise.promisorId)
    )
      protection.set(promise.promisorId, credibility(promise.promisorId))
  }
  if (!persuasion.size && !protection.size) return null

  const current = candidates.get(plan.targetId)
  const score = (id: string) => {
    const player = candidates.get(id)
    if (!player) return -Infinity
    const backing = [...(persuasion.get(id)?.values() ?? [])].sort((a, b) => b - a)
    return (
      getNominationTargetScore(game, lohId, player) +
      (backing[0] ?? 0) +
      Math.min(8, (backing[1] ?? 0) * 0.6) -
      (protection.get(id) ?? 0)
    )
  }
  const willingToSpare = plan.initialNomineeIds.filter(
    (id) =>
      id !== plan.targetId &&
      (protection.get(id) ?? 0) >= 13 &&
      legal.some(
        (alternative) =>
          !plan.initialNomineeIds.includes(alternative.id) &&
          alternative.id !== plan.targetId &&
          score(alternative.id) >= score(id) + 4
      )
  )
  const reconsiderPrimary = (protection.get(plan.targetId) ?? 0) >= 13
  const alternative = legal
    .filter(({ id }) => id !== plan.targetId && (persuasion.has(id) || reconsiderPrimary))
    .sort((a, b) => score(b.id) - score(a.id) || a.id.localeCompare(b.id))[0]
  const changePrimary = alternative && score(alternative.id) >= score(plan.targetId) + 5
  const targetId = changePrimary ? alternative.id : current?.id
  if (!targetId || (!changePrimary && !willingToSpare.length)) return null

  const spareIds = [
    ...willingToSpare,
    ...(changePrimary && reconsiderPrimary ? [plan.targetId] : []),
  ]
  const supporter = [...(persuasion.get(targetId) ?? [])].sort((a, b) => b[1] - a[1])[0]?.[0]
  return adoptLiveConversationNominationTarget({
    seasonId: game.gameId,
    day: game.week,
    lohId,
    subjectId: targetId,
    requesterId: supporter ?? spareIds[0] ?? lohId,
    expectedRevision: plan.revision ?? 1,
    source: 'social_review',
    spareIds,
  })
}

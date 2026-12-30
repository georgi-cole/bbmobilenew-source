import type { NpcDecision, NpcPlanningSnapshot, NpcSeasonPlan } from '../ai/npcSeasonPlan'
import type { RootState } from '../store/store'
import type { Middleware } from '@reduxjs/toolkit'
import { syncNpcSeasonPlans } from '../store/gameSlice'
import type { GameState, Player } from '../types'
import { getSocialPersonality } from './socialPersonalityBank'
import { isCurrentAlliance } from './reality/allianceIdentity'
import { readWitnessedCampaignVotes } from './reality/campaignVotePromises'
import { resolveStrategicModeContext } from './strategicModeContext'
import { reviewLohNominations } from './lohNominationReview'
import { getLohDecisionStage } from './lohReplacementWindow'
import { recordPublishedSocialCeremonies } from './ceremonyRecorder'
import type { RealitySocialEvent } from './reality/types'
import { reflectOnObservedCommitments } from './reality/memory'

type Reason = NpcPlanningSnapshot['reason']
type PlanningState = Pick<RootState, 'game' | 'social' | 'publicOpinion'>

const stages: Partial<Record<GameState['phase'], Reason>> = {
  season_start: 'opening',
  week_start: 'opening',
  loh_results: 'opening',
  democracia_results: 'opening',
  social_1: 'opening',
  nominations: 'opening',
  nomination_results: 'block',
  pre_veto_public_save: 'block',
  pos_comp_announcement: 'block',
  pos_comp: 'block',
  pos_results: 'safety_holder',
  pos_ceremony: 'safety_holder',
  pos_ceremony_results: 'safety_result',
  final4_eviction: 'vote',
  social_2: 'vote',
  live_vote: 'vote',
  eviction_results: 'exit',
  week_end: 'exit',
}

const decisions: Record<Reason, readonly NpcDecision[]> = {
  opening: ['nominations', 'safety', 'eviction'],
  block: ['safety', 'eviction', 'relationships'],
  public_save: ['safety', 'eviction', 'relationships'],
  safety_holder: ['safety', 'eviction', 'relationships'],
  safety_result: ['eviction', 'relationships', 'nominations'],
  vote: ['eviction', 'relationships', 'nominations'],
  exit: ['relationships', 'nominations', 'safety'],
}

function isInGame(player: Pick<Player, 'status'>) {
  return player.status !== 'evicted' && player.status !== 'jury'
}

function bounded(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value))
}

function characterSimulationEnabled(game: GameState): boolean {
  return game.liveSeason?.enabled === true && game.liveSeason.houseStoryVersion === 2
}

/** A reveal may precede the award's gameplay transition. Use it for plans
 * while the canonical move selectors still govern which actions are available. */
function publishedPlanningBoard(game: GameState): GameState {
  if (!game.liveSeason?.enabled) return game
  const announced = game.publishedResults
    ?.filter(
      (result) =>
        result.day === game.week &&
        ((game.phase === 'loh_comp' && ['loh', 'immunity'].includes(result.kind)) ||
          (game.phase === 'pos_comp' && result.kind === 'safety') ||
          (game.phase === 'pre_veto_public_save' && result.kind === 'public_save'))
    )
    .at(-1)
  if (!announced) return game
  const winner = announced.actorIds[0]
  if (announced.kind === 'loh' && winner) {
    return {
      ...game,
      phase: 'loh_results',
      lohId: winner,
      coLohIds: announced.holderIds && announced.holderIds.length > 1 ? announced.holderIds : [],
    }
  }
  if (announced.kind === 'immunity' && winner && game.voxPopuli?.status === 'active') {
    return {
      ...game,
      phase: 'loh_results',
      voxPopuli: { ...game.voxPopuli, immunityWinnerId: winner },
    }
  }
  if (announced.kind === 'safety' && winner) {
    return { ...game, phase: 'pos_results', posWinnerId: winner }
  }
  if (announced.kind === 'public_save' && announced.targetIds[0]) {
    return {
      ...game,
      publicSavedNomineeId: announced.targetIds[0],
      nomineeIds: game.nomineeIds.filter((id) => !announced.targetIds.includes(id)),
    }
  }
  return game
}

function checkpointFor(game: GameState) {
  if (
    !game.gameId ||
    !game.players?.length ||
    game.mode === 'survival' ||
    game.status === 'completed' ||
    game.status === 'failed'
  )
    return null
  const stage = stages[game.phase]
  if (!stage) return null
  const ceremonyStage = stage === 'safety_result' ? getLohDecisionStage(game) : undefined
  const reason =
    stage === 'block' && game.publicSavedNomineeId
      ? 'public_save'
      : ceremonyStage === 'conditional_replacement'
        ? 'safety_holder'
        : stage
  const checkpoint = [
    game.gameId,
    game.week,
    reason,
    ceremonyStage,
    game.lohId,
    game.coLohIds?.join(','),
    game.posWinnerId,
    game.povSavedId,
    game.publicSavedNomineeId,
    game.nomineeIds.join(','),
    game.replacementNomineeIds?.join(','),
    game.lohNominationPlan?.revision,
    game.lohNominationPlan?.status,
    game.doubleEviction?.weekActive,
    game.publicModeEnabled,
    game.players
      .filter(isInGame)
      .map(({ id }) => id)
      .join(','),
  ].join(':')
  return { reason, checkpoint }
}

type ActiveSituation = ReturnType<typeof resolveStrategicModeContext>

function publicSupportByPlayer(state: PlanningState) {
  const result = new Map<string, number>()
  const { game } = state
  const publication = state.publicOpinion?.publishedStandings
  if (!game.publicModeEnabled || publication?.gameId !== game.gameId || publication.day > game.week)
    return result
  const decay = 1 / (1 + (game.week - publication.day) * 0.6)
  const count = Math.max(1, publication.standings.length - 1)
  publication.standings.forEach(({ playerId }, index) => {
    result.set(playerId, (1 - index / count) * decay)
  })
  return result
}

function planForActor(
  state: PlanningState,
  actor: Player,
  alive: Player[],
  rules: ActiveSituation,
  audience: ReadonlyMap<string, number>,
  exposedLeakers: ReadonlySet<string>,
  reason: Reason
): NpcSeasonPlan {
  const { game, social } = state
  const reality = social.reality
  const ownAlliances = Object.values(reality?.alliances ?? {}).filter(
    (alliance) => isCurrentAlliance(alliance) && alliance.memberIds.includes(actor.id)
  )
  const allies = new Set(ownAlliances.flatMap(({ memberIds }) => memberIds))
  const previous =
    game.npcPlanning?.gameId === game.gameId ? game.npcPlanning.plans[actor.id] : undefined
  const personalPlanning = characterSimulationEnabled(game)
  const personality = getSocialPersonality(actor.id, personalPlanning)
  const observedCommitments =
    personalPlanning && reality
      ? reflectOnObservedCommitments(reality, actor.id, { day: game.week, phase: game.phase })
      : undefined
  const betrayalThreshold = personalPlanning ? (personality.loyalty - 0.5) * 0.7 : 0
  const pressure = personalPlanning ? (reality?.contestants[actor.id]?.stress ?? 0) : 0
  const finalPressure = bounded((11 - alive.length) / 6, 0, 1)
  const nominees = new Set(rules.nomineeIds)
  const witnessedVotes = readWitnessedCampaignVotes(reality, game.week, actor.id, nominees)
  const order = alive
    .filter(({ id }) => id !== actor.id)
    .map((player) => {
      const id = player.id
      const relationship = reality?.relationships[actor.id]?.[id]
      const affinity = social.relationships?.[actor.id]?.[id]?.affinity ?? 0
      const trust = bounded((relationship?.trust ?? affinity) / 100, -1, 1)
      const loyalty = bounded((relationship?.loyalty ?? 0) / 100, -1, 1)
      const conflictingVotes =
        (witnessedVotes.get(id)?.size ?? 0) > 1 &&
        rules.format === 'classic' &&
        !rules.doubleEviction
      const exposed = exposedLeakers.has(id)
      const suspicion = bounded(
        (relationship?.suspicion ?? 0) / 100 + (conflictingVotes ? 0.58 : 0) + (exposed ? 0.38 : 0),
        0,
        1
      )
      const hardBoundary =
        (relationship?.resentment ?? 0) > 44 || affinity < -35 || suspicion >= 0.55
      const observedWins = bounded(
        ((player.stats?.lohWins ?? 0) + (player.stats?.posWins ?? 0) * 0.8) / 4,
        0,
        1
      )
      const socialThreat = bounded(
        (game.strategicThreatReadsByActorId?.[actor.id]?.[id]?.score ?? 0) / 12,
        0,
        1
      )
      const publishedSupport = audience.get(id) ?? 0
      const strength = observedWins * 1.65 + socialThreat * 1.55 + publishedSupport * 0.85
      const member = allies.has(id)
      const reflection = observedCommitments?.get(id)
      const followThrough = reflection
        ? bounded(
            (reflection.keptEventIds.length - reflection.brokenEventIds.length) * 0.06,
            -0.15,
            0.15
          )
        : 0
      const personalBond =
        personalPlanning && relationship
          ? bounded(
              (relationship.intimacy / 100) * (0.25 + 0.35 * personality.warmth) +
                (relationship.gratitude / 100) * (0.3 + 0.4 * personality.loyalty),
              -0.3,
              0.85
            )
          : 0
      const valueOfProtection = bounded(
        Math.max(0, affinity) / 100 + Math.max(0, trust + loyalty) * 0.5 + (member ? 0.55 : 0),
        0,
        1.55
      )
      const canRelyOn = (member || trust > 0.24 || affinity > 28) && !hardBoundary
      const trustScore =
        affinity / 95 +
        trust * 1.4 +
        loyalty * 0.85 -
        suspicion +
        (member ? 0.75 : 0) +
        observedWins * 0.35 +
        personalBond +
        followThrough +
        (previous?.coreIds.includes(id) ? 0.16 : 0)
      const intimidated = (Math.max(0, -affinity) / 100) * 1.15 + Math.max(0, -trust) * 0.65
      const pastShot =
        game.lastWeekNominationRecord?.lohId === id &&
        game.lastWeekNominationRecord.nomineeIds.includes(actor.id)
      const risk =
        strength * (0.8 + finalPressure * 0.65) +
        intimidated +
        (pastShot ? 1 : 0) +
        (conflictingVotes ? 0.85 : 0) +
        (exposed ? 0.95 : 0)
      const strategicCost =
        valueOfProtection * (1.3 - finalPressure * 0.42) +
        personalBond * (0.48 + personality.loyalty * 0.72) +
        (member ? loyalty * betrayalThreshold : 0)
      return {
        id,
        member,
        canRelyOn,
        hardBoundary,
        trustScore,
        strength,
        valueOfProtection,
        personalBond,
        publishedSupport,
        threat:
          risk * (1 + (personalPlanning ? pressure / 1000 : 0)) -
          strategicCost -
          (member ? 0.35 : 0),
      }
    })
  const byTrust = order
    .filter((entry) => !entry.hardBoundary)
    .sort((a, b) => b.trustScore - a.trustScore || a.id.localeCompare(b.id))
  const coreIds = byTrust.slice(0, 2).map(({ id }) => id)
  const protectedIds = new Set([
    ...rules.powers.lohIds,
    ...(game.povProtectedIds ?? []),
    rules.powers.immunityWinnerId,
    ...rules.powers.safetyCoholderIds,
    rules.powers.safetyHolderId,
    ...(game.storeNominationProtections ?? [])
      .filter(({ week }) => week === game.week)
      .map(({ targetId }) => targetId),
    ...(reason === 'opening' && game.publicModeEnabled && !rules.doubleEviction
      ? [game.lastHohCompFinisherId]
      : []),
  ])
  const houseVoters = alive.filter(
    ({ id }) => !nominees.has(id) && !rules.powers.lohIds.includes(id)
  )
  const majority = Math.floor(houseVoters.length / 2) + 1
  const readyVoters = new Set(houseVoters.map(({ id }) => id))
  const side = new Set(byTrust.filter((entry) => entry.canRelyOn).map(({ id }) => id))
  const hasAlternativeProtection = byTrust.some(
    (entry) => entry.canRelyOn && !nominees.has(entry.id)
  )
  // Shared membership alone never counts as a vote to eliminate a member.
  const feasibleCut =
    reason === 'vote' || reason === 'safety_result'
      ? order
          .filter((entry) => {
            if (
              !entry.member ||
              !nominees.has(entry.id) ||
              !readyVoters.has(actor.id) ||
              !hasAlternativeProtection ||
              alive.length > 10 ||
              rules.authority.eviction !== 'house_vote' ||
              rules.format !== 'classic' ||
              rules.doubleEviction
            )
              return false
            const supporters = new Set(
              [...witnessedVotes]
                .filter(
                  ([id, targets]) =>
                    targets.size === 1 && targets.has(entry.id) && readyVoters.has(id)
                )
                .map(([id]) => id)
            )
            supporters.add(actor.id)
            for (const id of side) {
              if (
                readyVoters.has(id) &&
                !witnessedVotes.has(id) &&
                !ownAlliances.some(
                  ({ memberIds }) => memberIds.includes(id) && memberIds.includes(entry.id)
                )
              )
                supporters.add(id)
            }
            return (
              supporters.size >= majority &&
              entry.strength >=
                1.45 +
                  entry.valueOfProtection * 0.48 -
                  finalPressure * 0.15 -
                  personality.riskTolerance * 0.18 +
                  betrayalThreshold +
                  entry.personalBond * 0.35
            )
          })
          .sort((a, b) => b.threat - a.threat || a.id.localeCompare(b.id))[0]
      : undefined
  const future = order
    .filter(({ id }) => !protectedIds.has(id) && !nominees.has(id))
    .sort((a, b) => {
      const publicSaveRisk = game.publicModeEnabled && !game.publicSavedNomineeId ? 0.72 : 0
      return (
        b.threat - a.threat - publicSaveRisk * (b.publishedSupport - a.publishedSupport) ||
        a.id.localeCompare(b.id)
      )
    })
  const upcomingBlock = order
    .filter(({ id }) => nominees.has(id))
    .sort((a, b) => b.threat - a.threat || a.id.localeCompare(b.id))
  const voteOrder = feasibleCut
    ? [feasibleCut, ...upcomingBlock.filter(({ id }) => id !== feasibleCut.id)]
    : nominees.size
      ? upcomingBlock
      : future
  const savedAlly = upcomingBlock
    .filter((entry) => entry.canRelyOn && entry.trustScore > 0.6)
    .sort((a, b) => b.trustScore - a.trustScore || a.id.localeCompare(b.id))
  const lohPlan =
    game.lohNominationPlan?.week === game.week && game.lohNominationPlan.lohId === actor.id
      ? game.lohNominationPlan
      : undefined
  const privateTarget =
    reason === 'opening' &&
    lohPlan &&
    ['planned', 'initial_block_set'].includes(lohPlan.status) &&
    !protectedIds.has(lohPlan.targetId)
      ? lohPlan.targetId
      : null
  const byDecision: Record<
    NpcDecision,
    Pick<NpcSeasonPlan['moves'][number], 'targetId' | 'fallbackId'>
  > = {
    nominations: {
      targetId: privateTarget ?? future[0]?.id ?? upcomingBlock[0]?.id ?? null,
      fallbackId: future.find(({ id }) => id !== (privateTarget ?? future[0]?.id))?.id ?? null,
    },
    safety: {
      targetId: nominees.has(actor.id) || !nominees.size ? actor.id : (savedAlly[0]?.id ?? null),
      fallbackId: !nominees.size
        ? (coreIds[0] ?? null)
        : nominees.has(actor.id)
          ? (savedAlly[0]?.id ?? null)
          : (savedAlly[1]?.id ?? null),
    },
    eviction: { targetId: voteOrder[0]?.id ?? null, fallbackId: voteOrder[1]?.id ?? null },
    relationships: { targetId: coreIds[0] ?? null, fallbackId: coreIds[1] ?? null },
  }
  return {
    coreIds,
    moves: decisions[reason].map((decision) => ({ decision, ...byDecision[decision] })),
    ...(feasibleCut ? { opportunityTargetId: feasibleCut.id } : {}),
  }
}

/** Each plan uses witnessed competition results, its owner's relationships and
 * commitments, and the last published audience standings. No hidden ballots or live ratings. */
export function planNpcSeason(
  state: PlanningState,
  refreshEvidence: boolean | ReadonlySet<string> = false
): NpcPlanningSnapshot | null {
  const game = publishedPlanningBoard(state.game)
  const observed = game === state.game ? state : { ...state, game }
  const checkpoint = checkpointFor(game)
  if (!checkpoint || (!refreshEvidence && game.npcPlanning?.checkpoint === checkpoint.checkpoint))
    return null
  const rules = resolveStrategicModeContext(game)
  const alive = game.players.filter(isInGame)
  const audience = publicSupportByPlayer(observed)
  const exposedLeakers = new Set(
    (state.social.reality?.events ?? [])
      .filter(
        (event) =>
          event.type === 'ALLIANCE_PUBLICLY_EXPOSED' &&
          event.visibility === 'HOUSE_PUBLIC' &&
          game.week - event.day <= 3 &&
          event.day <= game.week &&
          event.tags.includes('ATTRIBUTED_LEAK')
      )
      .flatMap((event) => (event.actorId ? [event.actorId] : []))
  )
  const previous = game.npcPlanning
  const plans = Object.fromEntries(
    alive
      .filter(({ isUser }) => !isUser)
      .map((actor) => {
        const existing = previous?.checkpoint === checkpoint.checkpoint && previous.plans[actor.id]
        const refreshActor = typeof refreshEvidence !== 'boolean' && refreshEvidence.has(actor.id)
        const plan =
          existing && typeof refreshEvidence !== 'boolean' && !refreshActor
            ? existing
            : planForActor(
                observed,
                actor,
                alive,
                rules,
                audience,
                exposedLeakers,
                checkpoint.reason
              )
        return [actor.id, plan]
      })
  )
  return { gameId: game.gameId, day: game.week, ...checkpoint, plans }
}

function affectedActors(event: RealitySocialEvent): readonly string[] {
  const fightOrRepair = event.actionId === 'apologize' || event.actionId === 'confront'
  if (
    !fightOrRepair &&
    event.actionId !== 'pitch_target' &&
    event.relatedPromiseIds.length === 0 &&
    !event.tags.includes('BACKGROUND_EXCHANGE')
  )
    return []
  return [...event.participantIds, ...event.witnessIds]
}

function refreshActorIds(before: PlanningState, after: PlanningState): ReadonlySet<string> | false {
  if (
    !characterSimulationEnabled(after.game) ||
    before.game.gameId !== after.game.gameId ||
    before.social.reality === after.social.reality ||
    !before.social.reality ||
    !after.social.reality
  )
    return false
  const ids = new Set(
    after.social.reality.events
      .slice(-16)
      .filter(
        (event) =>
          event.sequence >= before.social.reality.nextSequence && event.day === after.game.week
      )
      .flatMap(affectedActors)
  )
  return ids.size > 0 ? ids : false
}

/** Run between the official-result reducers and any allied outreach for that decision. */
export const npcSeasonPlanningMiddleware: Middleware = (api) => (next) => (action) => {
  const before = api.getState() as RootState
  const type = (action as { type?: string }).type
  if (type === 'game/advance') {
    const revision = reviewLohNominations(before)
    if (revision) api.dispatch(revision)
    if (before.game.phase === 'social_2') {
      const finalVotePlan = planNpcSeason(before, true)
      if (finalVotePlan) api.dispatch(syncNpcSeasonPlans(finalVotePlan))
    }
  }
  const result = next(action)
  if (type !== 'game/hydrateGame') {
    recordPublishedSocialCeremonies(api, before.game, (api.getState() as RootState).game)
  }
  const after = api.getState() as RootState
  const refreshedEvidence =
    type === 'social/hydrateSocial' || type === 'publicOpinion/publishAudienceStandings'
  const refresh = refreshedEvidence || refreshActorIds(before, after)
  if (type !== syncNpcSeasonPlans.type && (before.game !== after.game || refresh)) {
    const snapshot = planNpcSeason(after, refresh)
    if (snapshot) api.dispatch(syncNpcSeasonPlans(snapshot))
  }
  return result
}

import type { LiveAuthoritySnapshot } from '../../src/live/authority'
import {
  addEarnedEnergy,
  SOCIAL_RESOURCE_CALIBRATION as CAL,
} from '../../src/social/socialResourceCalibration'
import { DEFAULT_SOCIAL_RUNTIME_CONFIG } from '../../src/social/socialRuntimeConfig'

type Actor = LiveAuthoritySnapshot['actors'][string]

/**
 * Resource mutations for the restricted Classic/Reality Safety runtime. The
 * transaction caller owns command replay, phase validation and one-time rewards;
 * these helpers do not change authority revision or accept arbitrary game saves.
 * Bundled tuning is pinned here; browser remote-config overrides are not read.
 */
function actorsFor(authority: LiveAuthoritySnapshot, ids: readonly string[]): Actor[] {
  if (authority.context.gameMode !== 'CLASSIC' || authority.context.socialIntensity !== 'REALITY') {
    throw new Error('Unsupported LIVE Safety resource profile')
  }
  return ids.map((id) => {
    const actor = Object.hasOwn(authority.actors, id) ? authority.actors[id] : undefined
    if (
      !actor ||
      actor.id !== id ||
      !actor.active ||
      !authority.context.activeActorIds.includes(id) ||
      [actor.resources.energy, actor.resources.influence, actor.resources.info].some(
        (value) => !Number.isFinite(value) || value < 0
      )
    ) {
      throw new Error('Invalid LIVE Safety resource actor')
    }
    return actor
  })
}

function addEnergy(actor: Actor, amount: number): void {
  const current = actor.resources.energy
  const earned = addEarnedEnergy(current, amount, 'drama')
  // The canonical calibration preserves a carried bank above the earning cap.
  if (earned !== current) actor.resources.energy = Math.max(0, Math.round(earned))
}

function addInfluence(actor: Actor, amount: number): void {
  actor.resources.influence = Math.max(
    0,
    Math.min(
      DEFAULT_SOCIAL_RUNTIME_CONFIG.economy.influenceCap,
      Math.round(actor.resources.influence + amount)
    )
  )
}

/** The v2 promotion grants the omitted original campaign reward exactly once. */
export function grantLiveInitialNominationResources(
  authority: LiveAuthoritySnapshot,
  nomineeIds: readonly string[]
): void {
  const nominees = actorsFor(authority, [...new Set(nomineeIds)])
  for (const nominee of nominees) addEnergy(nominee, CAL.nomination.campaignEnergy)
}

/**
 * Matches rewardNewPower + rewardPodium in relationshipResourcePolicyMiddleware.
 * The host flattens tied groups before awarding positions 2 and 3. Tied actors
 * do not all receive the same reward. RPS supplies its sole champion first.
 */
export function grantLiveSafetyCompetitionResources(
  authority: LiveAuthoritySnapshot,
  input: { winnerId: string; lohId: string; rankedGroups: readonly (readonly string[])[] }
): void {
  const placements = input.rankedGroups.flat()
  if (
    placements[0] !== input.winnerId ||
    new Set(placements).size !== placements.length ||
    input.rankedGroups.some((group) => group.length === 0)
  ) {
    throw new Error('Invalid LIVE Safety competition placements')
  }
  const rankedActors = actorsFor(authority, placements)
  actorsFor(authority, [input.lohId])
  const winner = rankedActors[0]
  addEnergy(winner, CAL.competition.winnerEnergy)
  addInfluence(winner, CAL.competition.posInfluence)
  if (input.winnerId === input.lohId) {
    addInfluence(winner, CAL.competition.allPowerExtraInfluence)
  }
  if (rankedActors[1]) addEnergy(rankedActors[1], CAL.competition.secondEnergy)
  if (rankedActors[2]) addEnergy(rankedActors[2], CAL.competition.thirdEnergy)
}

export function grantLiveReplacementResources(
  authority: LiveAuthoritySnapshot,
  targetId: string
): void {
  const [target] = actorsFor(authority, [targetId])
  addEnergy(target, CAL.nomination.campaignEnergy)
}

/**
 * Only the explicit human save action receives this observed browser reward.
 * Automatic/AI saves happen on ceremony entry and currently miss the browser's
 * old-phase reward guard; this adapter deliberately preserves that behavior.
 */
export function grantLiveExplicitSafetySaveResources(
  authority: LiveAuthoritySnapshot,
  holderId: string,
  savedId: string
): void {
  const [holder, saved] = actorsFor(authority, [holderId, savedId])
  addEnergy(saved, CAL.nomination.savedEnergy)
  if (holderId !== savedId) addInfluence(holder, CAL.nomination.safetyFavorInfluence)
}

/** Call once on entry to social_2, using the persisted opening-window spend. */
export function grantLiveSecondWindResources(
  authority: LiveAuthoritySnapshot,
  spentEnergyByActor: Record<string, number>
): void {
  const actors = actorsFor(authority, authority.context.activeActorIds)
  const spends = actors.map((actor) => {
    const spent = Object.hasOwn(spentEnergyByActor, actor.id) ? spentEnergyByActor[actor.id] : 0
    if (!Number.isFinite(spent) || spent < 0) {
      throw new Error('Invalid LIVE opening Energy spend')
    }
    return spent
  })
  actors.forEach((actor, index) => {
    if (spends[index] >= CAL.drama.secondWindSpendThreshold) {
      addEnergy(actor, CAL.drama.activeSecondWind)
    }
  })
}

/**
 * Derive once while promoting a v2 season. Its authority receipts contain only
 * human social_1 commands; later windows must update a separate persisted spend
 * record. Replayed commands occupy one receipt and cannot count twice. Costs,
 * including unsuccessful action costs, matter rather than remaining balances.
 */
export function deriveLiveOpeningEnergySpend(
  authority: LiveAuthoritySnapshot
): Record<string, number> {
  actorsFor(authority, authority.context.activeActorIds)
  const spent = Object.fromEntries(authority.context.activeActorIds.map((id) => [id, 0]))
  if (!Object.hasOwn(spent, authority.humanActorId)) {
    throw new Error('Invalid LIVE opening Energy actor')
  }
  for (const [requestId, record] of Object.entries(authority.receipts)) {
    const { receipt } = record
    const energy = receipt.costs.energy
    if (
      receipt.requestId !== requestId ||
      receipt.seasonId !== authority.seasonId ||
      !Number.isFinite(energy) ||
      energy < 0
    ) {
      throw new Error('Invalid LIVE opening Energy receipt')
    }
    spent[authority.humanActorId] += energy
    if (!Number.isFinite(spent[authority.humanActorId])) {
      throw new Error('Invalid LIVE opening Energy total')
    }
  }
  return spent
}

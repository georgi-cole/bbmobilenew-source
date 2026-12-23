import { resolveLanguagePreference } from '../../i18n/languages'
import { MAX_HUMAN_SOCIAL_ENERGY } from '../../social/constants'
import { getSocialResourceCap } from '../../social/socialStateMigration'
import type { RootState } from '../../store/store'
import { LIVE_SEASON_TEST_POLICY, type LiveSeasonStatus } from './protocol'

export function getLiveSocialResources(state: Pick<RootState, 'game' | 'social'>, humanId: string) {
  return state.game.weekendInterlude?.active
    ? state.game.weekendInterlude.wallet
    : {
        energy: state.social.energyBank[humanId] ?? 0,
        influence: state.social.influenceBank[humanId] ?? 0,
        info: state.social.infoBank[humanId] ?? 0,
      }
}

export function getLiveChatPower(
  state: Pick<RootState, 'game' | 'social'>,
  humanId: string,
  limit: LiveSeasonStatus['limit']
) {
  if (!limit.socialEnergy) return limit.remainingReplies / Math.max(1, limit.dailyReplies)
  const capacity = state.game.weekendInterlude?.active
    ? MAX_HUMAN_SOCIAL_ENERGY
    : getSocialResourceCap('energy')
  const remaining =
    limit.socialEnergy.freeRepliesRemaining +
    Math.floor(getLiveSocialResources(state, humanId).energy)
  if (limit.vipReplies)
    return Math.min(remaining, limit.remainingReplies) / Math.max(1, limit.dailyReplies)
  return remaining / (LIVE_SEASON_TEST_POLICY.freeChatInteractions + capacity)
}

export function liveChatNeedsSocialEnergy(
  state: Pick<RootState, 'game' | 'social'>,
  humanId: string,
  limit: LiveSeasonStatus['limit'] | undefined
): boolean {
  return (
    limit?.socialEnergy?.freeRepliesRemaining === 0 &&
    getLiveSocialResources(state, humanId).energy < 1
  )
}

export function liveChatSocialEnergyNotice(bg: boolean): string {
  return bg ? 'Социалната енергия за чата е изчерпана.' : 'Live Chat is out of Social Energy.'
}

type Resources = ReturnType<typeof getLiveSocialResources>

export function liveResourceShortfall(
  state: RootState,
  balances: Resources,
  costs: Resources
): string | undefined {
  const bg = resolveLanguagePreference(state.settings?.localization?.language).startsWith('bg')
  const names = bg
    ? { energy: 'социална енергия', influence: 'влияние', info: 'информация' }
    : { energy: 'Social Energy', influence: 'Influence', info: 'Info' }
  const missing = (['energy', 'influence', 'info'] as const)
    .filter((resource) => balances[resource] < costs[resource])
    .map(
      (resource) =>
        `${costs[resource]} ${names[resource]} (${bg ? 'имаш' : 'you have'} ${balances[resource]})`
    )
  return missing.length
    ? `${bg ? 'За това действие са нужни' : 'This action needs'} ${missing.join(', ')}.`
    : undefined
}

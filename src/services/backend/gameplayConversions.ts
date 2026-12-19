import { Capacitor, registerPlugin } from '@capacitor/core'
import { canUseOptionalFeature, subscribePlayerSafety } from '../../safety/playerSafety'
import { canAccessSpecialSettings } from '../../utils/debugMode'
import { readAppDistribution } from './appDistribution'
import { resolveAppEnvironment } from './appEnvironment'

type GameplayMilestone = 'first_challenge_completed' | 'first_eviction_reached'

const FirebaseGameplay = registerPlugin<{
  setCollection(options: { enabled: boolean }): Promise<void>
  logMilestone(options: { name: GameplayMilestone }): Promise<{ recorded: boolean }>
}>('FirebaseGameplay')

const environment = resolveAppEnvironment(
  import.meta.env.VITE_APP_ENVIRONMENT,
  import.meta.env.DEV,
  import.meta.env.VITE_BUILD_TARGET
)
export const isAndroidCampaignMeasurementAvailable =
  import.meta.env.VITE_ANDROID_CAMPAIGN_MEASUREMENT === 'true' &&
  environment === 'production' &&
  Capacitor.isNativePlatform() &&
  Capacitor.getPlatform() === 'android'

let playInstall: Promise<boolean> | undefined
let operations = Promise.resolve()

function allowed() {
  return canUseOptionalFeature('campaignMeasurement') && !canAccessSpecialSettings()
}

function enqueue(operation: () => Promise<void>) {
  operations = operations.then(operation).catch(() => undefined)
}

function fromGooglePlay() {
  return (playInstall ??= readAppDistribution(environment).then(
    ({ fields }) => fields.distribution_channel === 'google_play'
  ))
}

export function startGameplayConversionConsent() {
  if (!isAndroidCampaignMeasurementAvailable) return
  const sync = () => {
    enqueue(async () => {
      const play = await fromGooglePlay()
      await FirebaseGameplay.setCollection({ enabled: play && allowed() })
    })
  }
  subscribePlayerSafety(sync)
  sync()
}

export function recordGameplayMilestone(name: GameplayMilestone, profileId: string | null) {
  if (!isAndroidCampaignMeasurementAvailable || !allowed()) return
  enqueue(async () => {
    if (!(await fromGooglePlay()) || !allowed()) return
    // Keep the profile identifier on-device. Google receives only the milestone name.
    const key = `bbmobilenew:campaign-milestone:${profileId ?? 'guest'}:${name}`
    if (localStorage.getItem(key)) return
    const { recorded } = await FirebaseGameplay.logMilestone({ name })
    if (recorded) localStorage.setItem(key, '1')
  })
}

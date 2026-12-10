import { claimClassicWelcomeSeason } from '../services/backend/playerSignIn'
import {
  flushDurablePersistence,
  getDurableItem,
  setDurableItem,
} from '../store/durablePersistence'

const keyFor = (accountId: string) => `bbmobilenew:classicWelcome:v1:${accountId}`

export async function prepareClassicWelcomeSeason(accountId: string): Promise<string | undefined> {
  const key = keyFor(accountId)
  const stored = getDurableItem(key)
  if (stored === 'used') return undefined
  const id = stored ?? crypto.randomUUID()
  if (!stored && (!setDurableItem(key, id) || !(await flushDurablePersistence())))
    throw new Error('Unable to reserve the first season.')
  const claimed = await claimClassicWelcomeSeason(accountId, id)
  if (claimed) return id
  setDurableItem(key, 'used')
  return undefined
}

export function recordClassicWelcomeSeasonStarted(accountId: string) {
  setDurableItem(keyFor(accountId), 'used')
  void flushDurablePersistence()
}

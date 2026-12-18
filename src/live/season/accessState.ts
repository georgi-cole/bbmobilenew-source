import { useSyncExternalStore } from 'react'

type AccessStatus = 'checking' | 'sign-in-required' | 'unavailable'
type AccessSnapshot = { scope: string | null; status: AccessStatus; retry: number }

let snapshot: AccessSnapshot = { scope: null, status: 'checking', retry: 0 }
const listeners = new Set<() => void>()

function publish(next: AccessSnapshot) {
  snapshot = next
  listeners.forEach((listener) => listener())
}

export function setLiveAccessStatus(scope: string, status: AccessStatus) {
  if (snapshot.scope !== scope || snapshot.status !== status)
    publish({ ...snapshot, scope, status })
}

export function retryLiveAccess() {
  publish({ ...snapshot, status: 'checking', retry: snapshot.retry + 1 })
}

export function liveAccessScope(seasonId: string, profileId: string) {
  return JSON.stringify([seasonId, profileId])
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useLiveAccess() {
  return useSyncExternalStore(
    subscribe,
    () => snapshot,
    () => snapshot
  )
}

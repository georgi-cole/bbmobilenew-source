import type { GameState, Player } from '../../types'

export function shouldShowGameControlDock(
  hasStartedGame: boolean,
  _blockers: readonly boolean[],
  allowWhenInactive = false
): boolean {
  // The control dock is persistent chrome for the main game screen. Gameplay
  // overlays may block interaction above it, but they must never unmount the
  // navbar and leave the player without navigation after a stale flow flag.
  return hasStartedGame || allowWhenInactive
}

/** Full-screen season-end chats provide their own Continue/Skip controls. */
export function shouldRenderGameControlDock(
  dockAvailable: boolean,
  seasonFinaleActive: boolean
): boolean {
  return dockAvailable && !seasonFinaleActive
}
export function getSpotlightLeader(
  game: Pick<GameState, 'lohId' | 'voxPopuli'>,
  alivePlayers: readonly Player[],
  awaitingReveal: boolean
): Player | undefined {
  if (!game.lohId || awaitingReveal || game.voxPopuli?.status === 'active') return undefined

  return alivePlayers.find(
    (player) =>
      player.id === game.lohId &&
      (player.status === 'loh' || player.status === 'loh+pos') &&
      typeof player.name === 'string' &&
      player.name.trim().length > 0
  )
}

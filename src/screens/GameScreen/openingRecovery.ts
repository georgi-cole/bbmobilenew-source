import type { Dispatch, UnknownAction } from '@reduxjs/toolkit'
import { contestantFromPlayer, withSeasonContestant } from '../../appearance/seasonContestant'
import { withSeasonLaunchIntent } from '../../modes/seasonLaunchIntent'
import { seasonTutorialCompletionStorageKey } from '../../onboarding/seasonTutorialPreference'
import {
  setTutorialReplayEnabled,
  tutorialReplayStorageKey,
} from '../../onboarding/tutorialGuidePreference'
import { hydratePublicOpinion } from '../../publicOpinion/publicOpinionSlice'
import { hydrateSocial } from '../../social/socialSlice'
import { loadSeasonArchives } from '../../store/archivePersistence'
import { hydrateChallenge } from '../../store/challengeSlice'
import {
  flushDurablePersistence,
  getDurableItem,
  setDurableItem,
} from '../../store/durablePersistence'
import { hydrateFinale } from '../../store/finaleSlice'
import { hydrateGame, resetGame } from '../../store/gameSlice'
import {
  openingRecoveryBackupKey,
  openingRecoveryDismissalKey,
} from '../../store/openingRecoveryStorage'
import {
  applyOpeningStoryRecovery,
  archiveKeyForProfile,
  type StoredProfile,
} from '../../store/profilesSlice'
import { withRunAutosaveSuspended } from '../../store/runAutosaveGate'
import { retrySavePersistenceWrites } from '../../store/saveStatePersistence'
import type { RootState } from '../../store/store'

export type OpeningRecoveryState = Pick<
  RootState,
  'game' | 'profiles' | 'social' | 'finale' | 'challenge' | 'publicOpinion'
>
export type OpeningRecoveryStore = {
  getState: () => OpeningRecoveryState
  dispatch: Dispatch<UnknownAction>
}
export type OpeningRecoveryIdentity = { profileId: string; gameId: string }
type RecoveryBackup = OpeningRecoveryIdentity & {
  version: 1
  savedAt: string
  profile: StoredProfile
  state: Omit<OpeningRecoveryState, 'profiles'>
  tutorialReplay: string | null
  tutorialCompletion: string | null
}
export type OpeningRecoveryResult = 'saved' | 'save-failed' | 'backup-failed' | 'changed'

/** An explicit repair is offered only before this first Classic has been played. */
export function canRecoverMissingOpening(state: OpeningRecoveryState): boolean {
  const { game, profiles, social, challenge, finale } = state
  const human = game.players.find((player) => player.isUser)
  return Boolean(
    !profiles.isGuest &&
    profiles.activeProfileId &&
    profiles.profiles.some((profile) => profile.id === profiles.activeProfileId) &&
    game.gameId &&
    game.mode !== 'survival' &&
    !game.expansionMode &&
    game.cupidArrow?.status !== 'active' &&
    game.voxPopuli?.status !== 'active' &&
    game.season === 1 &&
    game.week === 1 &&
    game.phase === 'season_start' &&
    !game.houseWelcome &&
    !game.seasonArchives?.length &&
    !game.isLive &&
    human?.status === 'active' &&
    !game.lohId &&
    !game.posWinnerId &&
    !game.nomineeIds.length &&
    !game.pendingMinigame &&
    !game.pendingEviction &&
    !game.seasonFinale &&
    !finale.isActive &&
    !challenge.pending &&
    !challenge.history.length &&
    !game.players.some((player) => player.status !== 'active') &&
    !social.actionHistory?.some((entry) => entry.actorId === human.id) &&
    !social.sessionLogs.some((entry) => entry.actorId === human.id) &&
    !social.incomingInteractions.some(
      (entry) => entry.resolutionOrigin === 'player' || entry.dialogue
    ) &&
    !social.commitments.some((entry) => entry.promisorId === human.id)
  )
}

export function openingRecoveryIdentity(
  state: OpeningRecoveryState
): OpeningRecoveryIdentity | null {
  const profileId = state.profiles.activeProfileId
  return !state.profiles.isGuest && profileId ? { profileId, gameId: state.game.gameId } : null
}

function matches(state: OpeningRecoveryState, expected: OpeningRecoveryIdentity): boolean {
  return (
    !state.profiles.isGuest &&
    state.profiles.activeProfileId === expected.profileId &&
    state.game.gameId === expected.gameId
  )
}

export function hasKeptOpeningSeason(identity: OpeningRecoveryIdentity): boolean {
  return getDurableItem(openingRecoveryDismissalKey(identity.profileId)) === identity.gameId
}

export async function keepOpeningSeason(identity: OpeningRecoveryIdentity): Promise<void> {
  setDurableItem(openingRecoveryDismissalKey(identity.profileId), identity.gameId)
  await flushDurablePersistence()
}

function readBackup(identity: OpeningRecoveryIdentity): RecoveryBackup | null {
  try {
    const raw = getDurableItem(openingRecoveryBackupKey(identity.profileId))
    if (!raw) return null
    const backup = JSON.parse(raw) as RecoveryBackup
    return backup.version === 1 &&
      backup.profileId === identity.profileId &&
      backup.gameId === identity.gameId &&
      backup.profile?.id === identity.profileId &&
      backup.state?.game?.gameId === identity.gameId
      ? backup
      : null
  } catch {
    return null
  }
}

export async function saveRecoveredOpening(
  store: OpeningRecoveryStore,
  identity: OpeningRecoveryIdentity,
  checkpoint: () => Promise<boolean>
): Promise<OpeningRecoveryResult> {
  const state = store.getState()
  if (!matches(state, identity) || !state.game.houseWelcome || !readBackup(identity))
    return 'changed'
  retrySavePersistenceWrites()
  try {
    return (await checkpoint()) ? 'saved' : 'save-failed'
  } catch {
    return 'save-failed'
  }
}

export async function recoverMissingOpening(
  store: OpeningRecoveryStore,
  checkpoint: () => Promise<boolean>
): Promise<OpeningRecoveryResult> {
  const before = store.getState()
  const identity = openingRecoveryIdentity(before)
  if (
    !identity ||
    !canRecoverMissingOpening(before) ||
    loadSeasonArchives(archiveKeyForProfile(identity.profileId))?.length
  )
    return 'changed'
  const profile = before.profiles.profiles.find((entry) => entry.id === identity.profileId)!
  const key = openingRecoveryBackupKey(identity.profileId)
  try {
    // Never overwrite the original with a partially repaired state on a retry.
    if (getDurableItem(key) && !readBackup(identity)) return 'backup-failed'
    if (!getDurableItem(key)) {
      const backup: RecoveryBackup = {
        version: 1,
        ...identity,
        savedAt: new Date().toISOString(),
        profile,
        state: {
          game: before.game,
          social: before.social,
          finale: before.finale,
          challenge: before.challenge,
          publicOpinion: before.publicOpinion,
        },
        tutorialReplay: localStorage.getItem(tutorialReplayStorageKey(identity.profileId)),
        tutorialCompletion: sessionStorage.getItem(
          seasonTutorialCompletionStorageKey(identity.profileId, identity.gameId)
        ),
      }
      if (!setDurableItem(key, JSON.stringify(backup))) return 'backup-failed'
    }
    if (!(await flushDurablePersistence())) return 'backup-failed'
  } catch {
    return 'backup-failed'
  }
  const current = store.getState()
  if (
    !matches(current, identity) ||
    !canRecoverMissingOpening(current) ||
    loadSeasonArchives(archiveKeyForProfile(identity.profileId))?.length
  )
    return 'changed'
  const contestant =
    current.game.seasonContestant ??
    contestantFromPlayer(current.game.players.find((player) => player.isUser)!)
  withRunAutosaveSuspended(() => {
    try {
      sessionStorage.removeItem(
        seasonTutorialCompletionStorageKey(identity.profileId, identity.gameId)
      )
    } catch {
      /* Tutorial preferences never bypass the durable backup requirement. */
    }
    setTutorialReplayEnabled(identity.profileId, false, true)
    store.dispatch(applyOpeningStoryRecovery({ profileId: identity.profileId }))
    withSeasonContestant(contestant, () =>
      withSeasonLaunchIntent(
        'classic',
        () => store.dispatch(resetGame([])),
        current.game.firstSeasonReality === true ? identity.gameId : undefined,
        identity.gameId
      )
    )
    // The identity context itself grants nothing; retain only access this run already had.
    store.dispatch(
      hydrateGame({
        ...store.getState().game,
        firstSeasonReality: current.game.firstSeasonReality,
        dramaSocialMode: current.game.dramaSocialMode,
      })
    )
  })
  const rebuilt = store.getState().game
  if (
    rebuilt.gameId !== identity.gameId ||
    rebuilt.houseWelcome?.beat !== 'arrival' ||
    !['lia', 'finn', 'rae'].every((id) => rebuilt.players.some((player) => player.id === id))
  )
    return 'save-failed'
  return saveRecoveredOpening(store, identity, checkpoint)
}

/** The visible failure dialog can restore its original snapshot, not only retry. */
export async function restoreOpeningRecoveryBackup(
  store: OpeningRecoveryStore,
  identity: OpeningRecoveryIdentity,
  checkpoint: () => Promise<boolean>
): Promise<boolean> {
  const backup = readBackup(identity)
  if (!backup || !matches(store.getState(), identity)) return false
  withRunAutosaveSuspended(() => {
    store.dispatch(
      applyOpeningStoryRecovery({
        profileId: identity.profileId,
        bellaProgress: backup.profile.bellaProgress,
      })
    )
    store.dispatch(hydrateGame(backup.state.game))
    store.dispatch(hydrateSocial(backup.state.social))
    store.dispatch(hydrateFinale(backup.state.finale))
    store.dispatch(hydrateChallenge(backup.state.challenge))
    store.dispatch(hydratePublicOpinion(backup.state.publicOpinion))
    const replayKey = tutorialReplayStorageKey(identity.profileId)
    if (backup.tutorialReplay === null) localStorage.removeItem(replayKey)
    else localStorage.setItem(replayKey, backup.tutorialReplay)
    const completionKey = seasonTutorialCompletionStorageKey(identity.profileId, identity.gameId)
    if (backup.tutorialCompletion === null) sessionStorage.removeItem(completionKey)
    else sessionStorage.setItem(completionKey, backup.tutorialCompletion)
  })
  retrySavePersistenceWrites()
  try {
    return await checkpoint()
  } catch {
    return false
  }
}

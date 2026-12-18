import type { Dispatch, UnknownAction } from '@reduxjs/toolkit'
import type { SeasonContestant } from '../appearance/seasonContestant'
import { withSeasonContestant } from '../appearance/seasonContestant'
import {
  activateCupidArrowNow,
  activateVoxPopuliNow,
  configureLiveSeason,
  hydrateGame,
  resetGame,
  setCupidArrowSchedule,
  setSeasonExpansion,
  setVoxPopuliSchedule,
} from '../store/gameSlice'
import type { SeasonArchive } from '../store/seasonArchive'
import { withRunAutosaveSuspended } from '../store/runAutosaveGate'
import { createSurvivorRun } from './survivorRun'
import { withLiveSeasonLaunch, withSeasonLaunchIntent } from './seasonLaunchIntent'
import { rulesetExpansion, type SeasonRuleset } from './seasonRulesets'
import { isLiveSeasonRuntime } from '../live/season/runtime'

export type NewSeasonMode = SeasonRuleset | 'survival' | 'live'

export function parseNewSeasonMode(value: string | null): NewSeasonMode {
  if (value === 'live' && isLiveSeasonRuntime) return 'live'
  return value === 'survival' || value === 'cupidArrow' || value === 'voxPopuli' ? value : 'classic'
}

/** Install the contestant before roster, pairing and story initialization run. */
export function launchSeasonWithContestant(
  dispatch: Dispatch<UnknownAction>,
  mode: NewSeasonMode,
  contestant: SeasonContestant,
  archives?: SeasonArchive[]
): void {
  if (mode === 'live' && !isLiveSeasonRuntime) return
  withRunAutosaveSuspended(() => {
    withSeasonContestant(contestant, () => {
      if (mode === 'survival') {
        dispatch(hydrateGame(createSurvivorRun()))
        return
      }
      if (mode === 'live') {
        withLiveSeasonLaunch(() =>
          withSeasonLaunchIntent('classic', () => {
            dispatch(resetGame(archives))
            dispatch(setSeasonExpansion(null))
            dispatch(configureLiveSeason())
          })
        )
        return
      }
      withSeasonLaunchIntent(mode, () => {
        dispatch(resetGame(archives))
        const expansion = rulesetExpansion(mode)
        dispatch(setSeasonExpansion(expansion))
        if (expansion === 'cupidArrow') {
          dispatch(setVoxPopuliSchedule(null))
          dispatch(activateCupidArrowNow())
        } else if (expansion === 'voxPopuli') {
          dispatch(setCupidArrowSchedule(null))
          dispatch(activateVoxPopuliNow())
        }
      })
    })
  })
}

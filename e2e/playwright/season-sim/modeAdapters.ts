import { expect, type Page } from '@playwright/test'

import { readAppState } from '../support/test'
import { skipHouseWelcome, skipOpeningTour } from '../support/profile'
import type { SeasonSimulationMode } from './types'
import type { RootState } from '../../../src/store/store'

const MODE_LAUNCH_TIMEOUT = 30_000

export interface ModeAdapter {
  readonly mode: SeasonSimulationMode
  launch(page: Page): Promise<void>
  isTerminal(page: Page, state?: RootState): Promise<boolean>
  describeTerminal(page: Page, state?: RootState): Promise<string | null>
}

async function isSeasonCompleteUiVisible(page: Page): Promise<boolean> {
  return page
    .getByRole('heading', { name: 'Season Complete', exact: true })
    .isVisible()
    .catch(() => false)
}

async function isHumanEliminatedUiVisible(page: Page): Promise<boolean> {
  return page
    .getByRole('heading', { name: 'Your season is over', exact: true })
    .isVisible()
    .catch(() => false)
}

function humanExitStatus(state: Awaited<ReturnType<typeof readAppState>>): string | null {
  const human = state.game.players.find((player) => player.isUser)
  return human && (human.status === 'evicted' || human.status === 'jury') ? human.status : null
}

async function openPlayMenu(page: Page): Promise<void> {
  await page
    .getByRole('navigation', { name: 'Main menu' })
    .getByRole('button', { name: 'Play', exact: true })
    .click()
  await expect(page.getByRole('navigation', { name: 'Play menu' })).toBeVisible()
}

function finiteAdapter(
  mode: Exclude<SeasonSimulationMode, 'survival'>,
  label: string
): ModeAdapter {
  return {
    mode,
    async launch(page) {
      await openPlayMenu(page)
      await page
        .getByRole('navigation', { name: 'Play menu' })
        .getByRole('button', { name: label, exact: true })
        .click()
      if (label === 'Classic') {
        await expect(page.getByRole('region', { name: 'Game action zone' })).toBeVisible({
          timeout: MODE_LAUNCH_TIMEOUT,
        })
        // The game controls mount behind the cinematic and opening guide. Use
        // both visible dismissals before the ordinary Day 1 simulation starts;
        // the complete opening and guide have their own browser journey.
        await skipHouseWelcome(page)
        await skipOpeningTour(page)
        return
      }
      const contestantHeading = page.getByRole('heading', { name: 'Choose your contestant' })
      const gameActionZone = page.getByRole('region', { name: 'Game action zone' })
      await expect
        .poll(
          async () =>
            (await contestantHeading.isVisible().catch(() => false)) ||
            (await gameActionZone.isVisible().catch(() => false)),
          { timeout: MODE_LAUNCH_TIMEOUT }
        )
        .toBe(true)
      if (await contestantHeading.isVisible().catch(() => false)) {
        await page.getByRole('button', { name: 'Start Season', exact: true }).click()
      }
      await expect(gameActionZone).toBeVisible({ timeout: MODE_LAUNCH_TIMEOUT })
    },
    async isTerminal(page, suppliedState) {
      const state = suppliedState ?? (await readAppState(page))
      const terminalByState =
        humanExitStatus(state) !== null ||
        state.game.status !== 'active' ||
        state.game.seasonFinale?.phase === 'seasonComplete'
      if (suppliedState) return terminalByState
      return (
        (await isSeasonCompleteUiVisible(page)) ||
        (await isHumanEliminatedUiVisible(page)) ||
        terminalByState
      )
    },
    async describeTerminal(page, suppliedState) {
      const state = suppliedState ?? (await readAppState(page))
      const exitStatus = humanExitStatus(state)
      if (exitStatus) return `human-out-of-game-${exitStatus}`
      if (await isSeasonCompleteUiVisible(page)) return 'season-complete-modal'
      if (await isHumanEliminatedUiVisible(page)) return 'human-eliminated'
      if (state.game.seasonFinale?.phase === 'seasonComplete') return 'season-complete'
      return state.game.status !== 'active' ? `run-${state.game.status}` : null
    },
  }
}

const survivalAdapter: ModeAdapter = {
  mode: 'survival',
  async launch(page) {
    await openPlayMenu(page)
    await page
      .getByRole('navigation', { name: 'Play menu' })
      .getByRole('button', { name: 'Surveyeval', exact: true })
      .click()
    const rules = page.getByRole('dialog', { name: 'How Surveyeval Works', exact: true })
    if (await rules.isVisible().catch(() => false)) {
      const continueButton = rules.getByRole('button', { name: 'Enter Surveyeval', exact: true })
      await expect(continueButton).toBeVisible()
      await continueButton.click()
    }
    await expect(page.getByRole('heading', { name: 'Choose your contestant' })).toBeVisible()
    await page.getByRole('button', { name: 'Start Season', exact: true }).click()
    await expect(page.getByRole('region', { name: 'Game action zone' })).toBeVisible({
      timeout: MODE_LAUNCH_TIMEOUT,
    })
  },
  async isTerminal(page, suppliedState) {
    const state = suppliedState ?? (await readAppState(page))
    return state.game.mode === 'survival' && state.game.status !== 'active'
  },
  async describeTerminal(page, suppliedState) {
    const state = suppliedState ?? (await readAppState(page))
    return state.game.status !== 'active' ? `surveyeval-${state.game.status}` : null
  },
}

export function getModeAdapter(mode: SeasonSimulationMode): ModeAdapter {
  if (mode === 'survival') return survivalAdapter
  if (mode === 'voxPopuli') return finiteAdapter(mode, 'Vox Populi')
  if (mode === 'cupidArrow') return finiteAdapter(mode, "Cupid's Arrow")
  return finiteAdapter(mode, 'Classic')
}

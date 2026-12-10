import type { Page, TestInfo } from '@playwright/test'
import {
  closeDebugPanelIfOpen,
  dismissPermissionPromptIfPresent,
  expect,
  readAppState,
  test,
} from './support/test'
import { openProfileCreationForm } from './support/profile'

const SCREEN_TIMEOUT = 30_000

async function createFirstSeason(page: Page, name: string) {
  page.setDefaultTimeout(15_000)
  await page.goto('./')
  const mainMenu = page.getByRole('navigation', { name: 'Main menu' })
  await expect(mainMenu).toBeVisible({ timeout: SCREEN_TIMEOUT })
  await closeDebugPanelIfOpen(page)
  await dismissPermissionPromptIfPresent(page)
  await openProfileCreationForm(page)
  await page.getByLabel('Display Name').fill(name)
  await page.getByLabel('Age').fill('28')
  await page.getByLabel('Location', { exact: false }).first().fill('QA Test City')
  await page.getByLabel('Sex (Reality storylines)').selectOption('Male')
  await page.getByRole('button', { name: 'Save Profile', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'My profile', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Go back' }).click()
  await mainMenu.getByRole('button', { name: 'Play', exact: true }).click()
  const playMenu = page.getByRole('navigation', { name: 'Play menu' })
  await expect(playMenu).not.toContainText('Full season · Free')
  await playMenu.getByRole('button', { name: 'Classic', exact: true }).click()
  await expect(page.locator('dialog.house-welcome')).toBeVisible({ timeout: SCREEN_TIMEOUT })
}

async function watchOpening(page: Page, testInfo: TestInfo) {
  const cinematic = page.locator('dialog.house-welcome')
  // Follow the rendered sequence in real time. This catches missing cinematic
  // entry, scene ordering, duplicate React keys and premature guide handoffs.
  for (const beat of [
    'lia',
    'finn',
    'rae',
    'blackout',
    'tv-awakening',
    'host',
    'lia-spin',
    'lia-result',
    'finn-spin',
    'finn-result',
    'rae-spin',
    'rae-result',
    'wheel-ready',
  ]) {
    await expect(cinematic).toHaveAttribute('data-beat', beat, { timeout: 12_000 })
    await expect(page.locator('.season-tutorial')).toHaveCount(0)
    if (beat === 'blackout' || beat === 'tv-awakening' || beat === 'host') {
      await page.screenshot({ path: testInfo.outputPath(`${beat}.png`) })
    }
  }
  await cinematic.getByRole('button', { name: 'Spin the wheel', exact: true }).click()
  await expect(cinematic).toHaveAttribute('data-beat', 'wheel-spinning')
  await expect(cinematic).toHaveAttribute('data-beat', 'wheel-reveal', { timeout: 10_000 })
  await expect(cinematic.getByText('Safe for Day 1', { exact: true })).toBeVisible()
  await expect(cinematic).toBeHidden({ timeout: 10_000 })
  const { game } = await readAppState(page)
  const human = game.players.find((player) => player.isUser)
  expect(game.houseWelcome?.wheelSafeIds).toContain(human?.id)
  expect(game.houseWelcome?.pactRequestId).toBeUndefined()
}

async function guideToIncoming(page: Page) {
  const playGuide = page.locator('.season-tutorial[data-step="opening-play"]')
  await expect(playGuide).toBeVisible({ timeout: SCREEN_TIMEOUT })
  await expect(playGuide.getByRole('button', { name: 'Next', exact: true })).toHaveCount(0)
  const playFace = page.locator('[data-onboarding-target="play"]')
  const play = page.getByRole('button', { name: 'Advance to next phase', exact: true })
  const [buttonBox, spotlightBox] = await Promise.all([
    playFace.boundingBox(),
    playGuide.locator('.season-tutorial__spotlight').boundingBox(),
  ])
  expect(buttonBox).not.toBeNull()
  expect(spotlightBox).not.toBeNull()
  expect(Math.abs(spotlightBox!.width - buttonBox!.width)).toBeLessThanOrEqual(10)
  expect(Math.abs(spotlightBox!.height - buttonBox!.height)).toBeLessThanOrEqual(10)
  await play.click()
  const tvGuide = page.locator('.season-tutorial[data-step="opening-tv"]')
  await expect(tvGuide).toBeVisible()
  await tvGuide.getByRole('button', { name: 'Next', exact: true }).click()
  const logGuide = page.locator('.season-tutorial[data-step="opening-log"]')
  await expect(logGuide).toBeVisible()
  // The Log is a deliberate reading stop, not the old missing-target flash.
  await page.waitForTimeout(1_200)
  await expect(logGuide).toBeVisible()
  await logGuide.getByRole('button', { name: 'Next', exact: true }).click()

  const incomingGuide = page.locator('.season-tutorial[data-step="opening-incoming"]')
  for (let acknowledgement = 0; acknowledgement < 4; acknowledgement += 1) {
    if (await incomingGuide.isVisible()) break
    await expect(play).toBeEnabled()
    await play.click()
    await page.waitForTimeout(300)
  }
  await expect(incomingGuide).toBeVisible({ timeout: SCREEN_TIMEOUT })
  await expect(incomingGuide.getByRole('button', { name: 'Next', exact: true })).toHaveCount(0)
  await expect(page.locator('[data-house-welcome-pact="true"]')).toBeHidden()
  const { game } = await readAppState(page)
  expect(game.week).toBe(1)
  expect(game.houseWelcome?.pactRequestId).toBeTruthy()
  return game.houseWelcome!.pactRequestId!
}

async function reloadAndResume(page: Page) {
  await page.reload()
  const mainMenu = page.getByRole('navigation', { name: 'Main menu' })
  const game = page.locator('.game-screen-shell')
  await expect
    .poll(async () => (await mainMenu.isVisible()) || (await game.isVisible()), {
      timeout: SCREEN_TIMEOUT,
    })
    .toBe(true)
  await closeDebugPanelIfOpen(page)
  if (await mainMenu.isVisible()) {
    await mainMenu.getByRole('button', { name: 'Play', exact: true }).click()
    await page
      .getByRole('navigation', { name: 'Play menu' })
      .getByRole('button', { name: 'Continue Last' })
      .click()
  }
  await expect(game).toBeVisible({ timeout: SCREEN_TIMEOUT })
}

async function answerPactAndEnterSocial(page: Page, accept: boolean) {
  await expect(page.locator('.season-tutorial[data-step="opening-incoming"]')).toBeVisible()
  await page.getByRole('button', { name: /^Incoming requests/ }).click()
  const offer = page.locator('[data-house-welcome-pact="true"]')
  await expect(offer).toBeVisible()
  await expect(offer).toContainText('Lia')
  await expect(offer.locator('img')).toHaveCount(1)
  await expect
    .poll(() => offer.locator('img').evaluate((image: HTMLImageElement) => image.naturalWidth))
    .toBeGreaterThan(0)
  await offer
    .getByRole('button', { name: accept ? 'Accept the pact' : 'Decline', exact: true })
    .click()

  const socialGuide = page.locator('.season-tutorial[data-step="opening-social"]')
  await expect(socialGuide).toBeVisible()
  await expect(page.getByRole('dialog', { name: 'Social Phase', exact: true })).toBeHidden()
  await expect(socialGuide.getByRole('button', { name: 'Next', exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: /^Social(?: \(|$)/ }).click()
  const socialTour = page.getByTestId('reality-social-tutorial')
  await expect(socialTour).toBeVisible()
  await expect(socialTour).toHaveAttribute('data-step', 'opening-pact')
  await expect(socialTour).toContainText('Your decision with Lia')
  await expect(page.getByTestId('reality-social-tutorial-prompt')).toHaveCount(0)
  const state = await readAppState(page)
  expect(state.game.houseWelcome?.pactAnswer).toBe(accept ? 'accepted' : 'declined')
  const humanId = state.game.players.find((player) => player.isUser)!.id
  const pacts = Object.values(state.social.reality.alliances).filter(
    (alliance) =>
      alliance.kind === 'PACT' &&
      alliance.memberIds.includes('lia') &&
      alliance.memberIds.includes(humanId) &&
      alliance.status !== 'DISSOLVED'
  )
  expect(pacts).toHaveLength(accept ? 1 : 0)
}

test.describe('Original Early Start opening and guided pact', () => {
  test.setTimeout(180_000)

  test('plays the cinematic and guides real Incoming and Social taps after reload @smoke @mobile', async ({
    page,
  }, testInfo) => {
    await createFirstSeason(page, 'Opening acceptance')
    await watchOpening(page, testInfo)
    const requestId = await guideToIncoming(page)
    const gameId = (await readAppState(page)).game.gameId
    await reloadAndResume(page)
    const restored = await readAppState(page)
    expect(restored.game.gameId).toBe(gameId)
    expect(restored.game.houseWelcome?.pactRequestId).toBe(requestId)
    await expect(page.locator('dialog.house-welcome')).toHaveCount(0)
    await answerPactAndEnterSocial(page, true)
  })

  test('keeps the guide after skipping the film and respects a declined pact @smoke @mobile', async ({
    page,
  }) => {
    await createFirstSeason(page, 'Opening refusal')
    await page.keyboard.press('Escape')
    await expect(page.locator('dialog.house-welcome')).toHaveCount(0)
    await guideToIncoming(page)
    await answerPactAndEnterSocial(page, false)
  })
})

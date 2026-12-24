import type { Locator, Page } from '@playwright/test'
import {
  closeDebugPanelIfOpen,
  dismissPermissionPromptIfPresent,
  expect,
  readAppState,
  test,
} from './support/test'
import { openProfileCreationForm, skipHouseWelcome, skipOpeningTour } from './support/profile'

test.use({ reducedMotion: 'reduce', deviceScaleFactor: 1 })

function visibleHitPoint(locator: Locator) {
  return locator.evaluate((element) => {
    const rect = element.getBoundingClientRect()
    const x = rect.left + rect.width / 2
    const y = rect.top + rect.height / 2
    return element.contains(document.elementFromPoint(x, y)) ? { x, y } : null
  })
}

async function clickVisibleCenter(page: Page, locator: Locator) {
  await expect.poll(() => visibleHitPoint(locator)).not.toBeNull()
  const point = await visibleHitPoint(locator)
  if (!point) throw new Error('The control moved out of reach before it could be clicked.')
  await page.mouse.click(point.x, point.y)
}

test('Classic reflows from tablet portrait to a wide browser and back to a phone', async ({
  page,
}) => {
  test.setTimeout(180_000)
  await page.setViewportSize({ width: 820, height: 1180 })
  await page.goto('./')
  const menu = page.getByRole('navigation', { name: 'Main menu' })
  await expect(menu).toBeVisible({ timeout: 45_000 })
  await closeDebugPanelIfOpen(page)
  await dismissPermissionPromptIfPresent(page)
  await expect(menu).toHaveCSS('display', 'grid')
  await openProfileCreationForm(page)
  await page.getByLabel('Display Name').fill('Tablet QA')
  await page.getByRole('spinbutton', { name: 'Character age', exact: true }).fill('28')
  await page.getByRole('spinbutton', { name: 'Your real age', exact: true }).fill('28')
  await page.getByLabel('Location', { exact: false }).first().fill('QA Test City')
  await page.getByLabel('Sex (Reality storylines)').selectOption('Male')
  await page.getByRole('button', { name: 'Save Profile', exact: true }).click()
  await page.getByRole('button', { name: 'Go back', exact: true }).click()

  await menu.getByRole('button', { name: 'Play', exact: true }).click()
  await page
    .getByRole('navigation', { name: 'Play menu' })
    .getByRole('button', { name: 'Classic', exact: true })
    .click()
  await skipHouseWelcome(page)
  await skipOpeningTour(page)
  const game = page.locator('.game-screen-shell')
  const tv = game.locator(':scope > .tv-zone')
  const roster = game.locator(':scope > [data-houseguest-roster]')
  const actions = game.getByRole('toolbar', { name: 'Game actions' })
  const more = actions.getByRole('button', { name: 'More', exact: true })
  const moreMenu = page.getByRole('menu', { name: 'More destinations' })
  await expect(game).toHaveAttribute('data-game-mode', 'classic')
  await expect(tv).toBeVisible()
  await expect(roster).toBeVisible()
  const gameId = (await readAppState(page)).game.gameId
  await expect(game).toHaveCSS('width', '620px')
  await expect(game).toHaveCSS('display', 'flex')

  for (const viewport of [
    { width: 1024, height: 768 },
    { width: 1440, height: 900 },
  ]) {
    await page.setViewportSize(viewport)
    await expect(game).toHaveCSS('display', 'grid')
    await expect
      .poll(async () => {
        const tvBox = await tv.boundingBox()
        const rosterBox = await roster.boundingBox()
        const actionsBox = await actions.boundingBox()
        return Boolean(
          tvBox &&
          rosterBox &&
          actionsBox &&
          rosterBox.x + rosterBox.width <= tvBox.x &&
          rosterBox.width >= tvBox.width * 1.6 &&
          tvBox.height < rosterBox.height * 0.65 &&
          actionsBox.x >= tvBox.x &&
          actionsBox.x + actionsBox.width <= tvBox.x + tvBox.width &&
          actionsBox.y >= tvBox.y + tvBox.height &&
          actionsBox.y - (tvBox.y + tvBox.height) < 24
        )
      })
      .toBe(true)
    const lastPlayer = roster.getByRole('button').last()
    await lastPlayer.scrollIntoViewIfNeeded()
    await expect.poll(() => visibleHitPoint(lastPlayer)).not.toBeNull()
    await clickVisibleCenter(page, more)
    await expect(moreMenu).toBeVisible()
    await clickVisibleCenter(page, more)
    await expect(moreMenu).toBeHidden()
  }

  await page.setViewportSize({ width: 390, height: 844 })
  await expect(game).toHaveCSS('width', '390px')
  await expect(game).toHaveCSS('display', 'flex')
  expect((await readAppState(page)).game.gameId).toBe(gameId)
})

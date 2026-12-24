import {
  closeDebugPanelIfOpen,
  dismissPermissionPromptIfPresent,
  expect,
  readAppState,
  test,
} from './support/test'
import { openProfileCreationForm, skipHouseWelcome, skipOpeningTour } from './support/profile'

test('Classic reflows from tablet portrait to a wide browser and back to a phone', async ({
  page,
}) => {
  test.setTimeout(120_000)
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
        return Boolean(tvBox && rosterBox && tvBox.x + tvBox.width <= rosterBox.x)
      })
      .toBe(true)
    const lastPlayer = roster.getByRole('button').last()
    await lastPlayer.scrollIntoViewIfNeeded()
    await lastPlayer.click({ trial: true })
    await page.getByRole('button', { name: 'More', exact: true }).click()
    await expect(page.getByRole('menu', { name: 'More destinations' })).toBeVisible()
    await page.getByRole('button', { name: 'More', exact: true }).click()
  }

  await page.setViewportSize({ width: 390, height: 844 })
  await expect(game).toHaveCSS('width', '390px')
  await expect(game).toHaveCSS('display', 'flex')
  expect((await readAppState(page)).game.gameId).toBe(gameId)
})

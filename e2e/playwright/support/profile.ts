import { expect, type Page } from '@playwright/test'

/** Skip the presentation, finish the player spin, then test the ordinary game controls. */
export async function skipHouseWelcome(page: Page): Promise<void> {
  await page.locator('.game-screen-shell').waitFor({ timeout: 30_000 })
  const welcome = page.locator('dialog.house-welcome')
  if (await welcome.count()) {
    await welcome.waitFor({ state: 'visible' })
    const skip = welcome.getByRole('button', { name: 'Skip to wheel', exact: true })
    if (await skip.isVisible()) await skip.click()
    const spin = welcome.getByRole('button', { name: 'Spin the wheel', exact: true })
    if (await spin.isVisible()) await spin.click()
    await welcome.waitFor({ state: 'hidden', timeout: 15_000 })
  }
}

/** Open the current Changing Room flow through the controls a player sees. */
export async function openProfileCreationForm(page: Page): Promise<void> {
  await page
    .getByRole('navigation', { name: 'Main menu' })
    .getByRole('button', { name: 'Profile', exact: true })
    .click()
  await page.getByRole('button', { name: 'Play without signing in', exact: true }).click()
  await page.getByRole('button', { name: 'Choose this look', exact: true }).click()
  const reveal = page.getByRole('dialog', { name: /^Look \d+$/ })
  const continueButton = reveal.getByRole('button', { name: 'Continue', exact: true })
  await expect(continueButton).toBeVisible({ timeout: 15_000 })
  await continueButton.click()
  await expect(page.getByLabel('Display Name')).toBeVisible()
}

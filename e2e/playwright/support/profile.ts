import { expect, type Page } from '@playwright/test'

/** Skip the presentation and finish the player spin, leaving its guide available. */
export async function skipHouseWelcome(page: Page): Promise<void> {
  await page.locator('.game-screen-shell').waitFor({ timeout: 30_000 })
  const welcome = page.locator('dialog.house-welcome')
  if (await welcome.count()) {
    await welcome.waitFor({ state: 'visible' })
    const skip = welcome.getByRole('button', { name: 'Skip', exact: true })
    if (await skip.isVisible()) await skip.click()
    const spin = welcome.getByRole('button', { name: 'Spin the wheel', exact: true })
    if (await spin.isVisible()) await spin.click()
    await welcome.waitFor({ state: 'hidden', timeout: 15_000 })
  }
}

/** Choose the visible guide dismissal before testing ordinary gameplay controls. */
export async function skipOpeningTour(page: Page): Promise<void> {
  const tour = page.locator('.season-tutorial')
  await expect(tour).toBeVisible({ timeout: 15_000 })
  await tour.getByRole('button', { name: 'Skip tour', exact: true }).click()
  await expect(tour).toBeHidden()
}

/** Open the current Changing Room flow through the controls a player sees. */
export async function openProfileCreationForm(page: Page): Promise<void> {
  await page
    .getByRole('navigation', { name: 'Main menu' })
    .getByRole('button', { name: 'Profile', exact: true })
    .click()
  await page.getByRole('button', { name: 'Play without signing in', exact: true }).click()
  await chooseProfileCreationLook(page)
}

export async function chooseProfileCreationLook(page: Page): Promise<void> {
  await expect(page.getByRole('heading', { name: 'Choose your look', level: 1 })).toBeVisible()
  await page.getByRole('button', { name: 'Choose this look', exact: true }).click()
  const reveal = page.getByRole('dialog', { name: /^Look \d+$/ })
  const continueButton = reveal.getByRole('button', { name: 'Continue', exact: true })
  await expect(continueButton).toBeVisible({ timeout: 15_000 })
  await continueButton.click()
  await expect(page.getByLabel('Display Name')).toBeVisible()
}

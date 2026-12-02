import { dismissPermissionPromptIfPresent, expect, readAppState, test } from './support/test'

test('Day 1 tutorial uses a single set of phone insets and exits through Home @mobile', async ({
  page,
}) => {
  test.setTimeout(120_000)
  await page.addInitScript(() => {
    if (window === window.top) window.name = 'phone-preview:iphone'
  })
  await page.setViewportSize({ width: 393, height: 852 })
  await page.goto('./')
  const mainMenu = page.getByRole('navigation', { name: 'Main menu' })
  await expect(mainMenu).toBeVisible({ timeout: 60_000 })
  await dismissPermissionPromptIfPresent(page)
  const before = await readAppState(page)
  await mainMenu.getByRole('button', { name: 'How to play', exact: true }).click()
  const help = page.getByRole('navigation', { name: 'How to play menu' })
  const tutorial = help.getByRole('button', { name: 'Day 1 tutorial' })
  await tutorial.click()

  const frame = page.getByTitle('Day 1 tutorial')
  const game = frame.contentFrame()
  await expect(game.getByRole('heading', { name: 'Day 1 in the Hub' })).toBeVisible({
    timeout: 30_000,
  })
  expect(await frame.boundingBox()).toEqual({ x: 0, y: 0, width: 393, height: 852 })
  await expect(page.getByLabel('iPhone simulated status bar')).toHaveCount(0)
  await expect(game.locator('.app-shell__main')).toHaveCSS('padding-top', '59px')
  await expect(game.locator('html')).toHaveCSS('--safe-area-inset-bottom', '34px')
  await expect(game.getByRole('button', { name: 'Music', exact: true })).toHaveAttribute(
    'aria-pressed',
    'false'
  )
  await expect(game.getByRole('button', { name: 'Exit tutorial' })).toHaveCount(0)

  await page.evaluate(() => {
    const style = document.documentElement.style
    style.setProperty('--safe-area-inset-top', '47px')
    style.setProperty('--app-safe-area-top-fallback', '0px')
    window.dispatchEvent(new Event('resize'))
  })
  await expect(game.locator('.app-shell__main')).toHaveCSS('padding-top', '47px')
  await game
    .getByRole('toolbar', { name: 'Game actions' })
    .getByRole('button', { name: 'Home' })
    .click()
  await expect(tutorial).toBeVisible()
  await expect(frame).toHaveCount(0)
  const after = await readAppState(page)
  expect(after.game.gameId).toBe(before.game.gameId)
  expect(after.settings.audio).toEqual(before.settings.audio)
})

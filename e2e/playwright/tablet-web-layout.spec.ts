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

const eeePadViewports = [
  { width: 1280, height: 624 },
  { width: 800, height: 1096 },
]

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
  const welcome = page.locator('dialog.house-welcome')
  await expect(welcome).toBeVisible({ timeout: 15_000 })
  const portraitWelcome = (await welcome.boundingBox())!
  expect(portraitWelcome.width).toBeLessThan(portraitWelcome.height)

  await page.setViewportSize({ width: 1170, height: 1344 })
  await expect(page.locator('html')).toHaveAttribute('data-game-cinematic-frame', 'landscape')
  const welcomeFrame = (await page.locator('.game-screen-shell').boundingBox())!
  const wideWelcome = (await welcome.boundingBox())!
  for (const edge of ['x', 'y', 'width', 'height'] as const) {
    expect(wideWelcome[edge]).toBeCloseTo(welcomeFrame[edge], 0)
  }
  await expect(welcome).toHaveAttribute('data-beat', 'lia')
  await expect(welcome.getByText('Come sit with us.', { exact: false })).toBeVisible()
  if (process.env.VISUAL_AUDIT_WRITE === '1') {
    await welcome.screenshot({ path: test.info().outputPath('wide-house-welcome.png') })
  }
  await page.setViewportSize({ width: 820, height: 1180 })
  await expect(page.locator('html')).not.toHaveAttribute('data-game-cinematic-frame', 'landscape')
  await skipHouseWelcome(page)
  await skipOpeningTour(page)
  const game = page.locator('.game-screen-shell')
  const tv = game.locator(':scope > .tv-zone')
  const broadcast = tv.locator('.tv-zone__bezel')
  const log = tv.getByRole('region', { name: 'Recent game events' })
  const roster = game.locator(':scope > [data-houseguest-roster]')
  const players = roster.locator('[data-player-id]')
  const spotlight = game.getByRole('complementary', { name: 'Your player: Tablet QA' })
  const actions = game.getByRole('toolbar', { name: 'Game actions' })
  const actionCaptions = actions.locator('.game-control-dock__caption')
  const more = actions.getByRole('button', { name: 'More', exact: true })
  const moreMenu = page.getByRole('menu', { name: 'More destinations' })
  await expect(game).toHaveAttribute('data-game-mode', 'classic')
  await expect(tv).toBeVisible()
  await expect(roster).toBeVisible()
  const gameId = (await readAppState(page)).game.gameId
  await expect(game).toHaveCSS('width', '620px')
  await expect(game).toHaveCSS('display', 'flex')
  await expect(spotlight).toHaveCount(0)

  for (const viewport of [
    { width: 1024, height: 768 },
    { width: 1280, height: 624 },
    { width: 1440, height: 900 },
  ]) {
    await page.setViewportSize(viewport)
    await expect(game).toHaveCSS('display', 'grid')
    await expect(spotlight).toBeVisible()
    await expect(players).toHaveCount(16)
    await expect(log.getByRole('button', { name: 'View all' })).toBeVisible()
    await expect(
      game.locator('.game-wide-status').getByRole('list', { name: 'Game status chips' })
    ).toBeVisible()
    await expect(tv.getByRole('button', { name: 'Music', exact: true })).toBeVisible()
    await expect(actions.locator('.fab-shell')).toHaveCSS('content', /fab_shell_wide\.svg/)
    await expect(actionCaptions).toHaveText([
      'Home',
      'Social',
      'Requests',
      'Public meter',
      'Confessional',
      'More',
    ])
    await expect(actions.locator('.hit-play .game-control-dock__caption')).toHaveCount(0)
    await expect(more).toHaveCSS('border-top-width', '1px')
    await expect(actionCaptions.last()).toBeVisible()
    await expect(roster.locator('span[role="listitem"]').first()).toHaveCSS('font-size', '15px')
    const titleStyles = await Promise.all([
      game.locator('.game-wide-brand').evaluate((element) => getComputedStyle(element).font),
      roster
        .getByRole('heading', { name: /^Hubmates/ })
        .evaluate((element) => getComputedStyle(element).font),
      tv
        .getByRole('heading', { name: 'Live Stream', exact: true })
        .evaluate((element) => getComputedStyle(element).font),
    ])
    expect(new Set(titleStyles).size).toBe(1)
    await expect
      .poll(async () => {
        const [spotlightBox, tvBox, logBox, rosterBox, first, last, actionsBox] = await Promise.all(
          [
            spotlight.boundingBox(),
            broadcast.boundingBox(),
            log.boundingBox(),
            roster.boundingBox(),
            players.first().boundingBox(),
            players.last().boundingBox(),
            actions.boundingBox(),
          ]
        )
        return Boolean(
          spotlightBox &&
          tvBox &&
          logBox &&
          rosterBox &&
          first &&
          last &&
          actionsBox &&
          spotlightBox.x + spotlightBox.width <= rosterBox.x &&
          rosterBox.x + rosterBox.width <= tvBox.x &&
          Math.abs(spotlightBox.width - tvBox.width) <= 1 &&
          Math.abs(spotlightBox.y - first.y) <= 4 &&
          Math.abs(tvBox.y - first.y) <= 4 &&
          Math.abs(spotlightBox.y + spotlightBox.height - (last.y + last.height)) <= 6 &&
          Math.abs(logBox.y + logBox.height - (last.y + last.height)) <= 6 &&
          logBox.y >= tvBox.y + tvBox.height &&
          logBox.y - (tvBox.y + tvBox.height) <= 12 &&
          tvBox.height < rosterBox.height * 0.55 &&
          Math.abs(actionsBox.x - spotlightBox.x) <= 1 &&
          Math.abs(actionsBox.x + actionsBox.width - (tvBox.x + tvBox.width)) <= 1 &&
          Math.abs(actionsBox.y - (rosterBox.y + rosterBox.height) - 10) <= 1
        )
      })
      .toBe(true)
    const lastPlayer = roster.getByRole('button').last()
    await lastPlayer.scrollIntoViewIfNeeded()
    await expect.poll(() => visibleHitPoint(lastPlayer)).not.toBeNull()
    await clickVisibleCenter(page, more)
    await expect(moreMenu).toBeVisible()
    const destinations = moreMenu.locator('.game-control-dock__caption')
    await expect(destinations).toHaveText([
      'Settings',
      'Profile',
      'Rules',
      'Hall of Fame',
      'Store',
      'Report a bug',
    ])
    await expect(destinations.first()).toBeVisible()
    const moreBox = (await more.boundingBox())!
    const menuBox = (await moreMenu.boundingBox())!
    const firstItem = (await moreMenu.getByRole('menuitem').first().boundingBox())!
    expect(menuBox.x).toBeCloseTo(moreBox.x, 0)
    expect(moreBox.y - menuBox.y - menuBox.height).toBeCloseTo(-1, 0)
    expect(firstItem.x).toBeGreaterThan(menuBox.x)
    expect(firstItem.x + firstItem.width).toBeLessThan(menuBox.x + menuBox.width)
    await expect(moreMenu).toHaveCSS('background-image', /linear-gradient/)
    expect(firstItem.height).toBeCloseTo(moreBox.height, 0)
    await clickVisibleCenter(page, more)
    await expect(moreMenu).toBeHidden()
  }

  await clickVisibleCenter(page, spotlight.getByRole('button', { name: 'View profile' }))
  const profile = page.getByRole('dialog', { name: 'Tablet QA details' })
  await expect(profile).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(profile).toBeHidden()
  await clickVisibleCenter(page, log.getByRole('button', { name: 'View all' }))
  const logDialog = page.getByRole('dialog', { name: 'Game log' })
  await expect(logDialog.getByRole('button', { name: /game event:/i }).first()).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(logDialog).toBeHidden()

  await page.setViewportSize({ width: 390, height: 844 })
  await expect(game).toHaveCSS('display', 'flex')
  await expect(spotlight).toHaveCount(0)
  await expect(log).toHaveCount(0)
  await expect(actionCaptions.last()).toBeHidden()
  await expect
    .poll(() =>
      game.evaluate((element) => {
        const { left, right, width } = element.getBoundingClientRect()
        const viewportWidth = document.documentElement.clientWidth
        return left >= 0 && right <= viewportWidth + 1 && width >= viewportWidth * 0.9
      })
    )
    .toBe(true)
  expect((await readAppState(page)).game.gameId).toBe(gameId)
})

test('a competition reflows its briefing, arena, reference and results on wide screens', async ({
  page,
}) => {
  test.setTimeout(180_000)
  await page.setViewportSize({ width: 1024, height: 768 })
  await page.goto(
    './#/minigame-lab?game=colorMatch&players=12&skipRules=0&skipCountdown=1&freeze=1'
  )
  await closeDebugPanelIfOpen(page)
  const competition = page.getByRole('dialog', { name: 'Color Match minigame' })
  const briefing = page.getByRole('dialog', { name: 'Color Match rules' })
  const rulesCard = briefing.locator('.minigame-rules-modal--briefing')
  await expect(rulesCard).toHaveCSS('display', 'grid')
  await clickVisibleCenter(page, briefing.getByRole('button', { name: 'Start competition' }))
  const demo = page.getByRole('dialog', { name: 'Color Match example turn' })
  await clickVisibleCenter(page, demo.getByRole('button', { name: 'Lock Colour' }))
  await clickVisibleCenter(page, demo.getByRole('button', { name: 'Got it' }))

  const arena = competition.locator('.minigame-host-playing')
  const desk = competition.getByRole('complementary', { name: 'Competition info' })
  await expect(arena.locator('.cm__card--play')).toBeVisible()
  await expect(desk.getByRole('listitem')).toHaveCount(12)
  await expect
    .poll(async () => {
      const [field, sidebar] = await Promise.all([arena.boundingBox(), desk.boundingBox()])
      return Boolean(field && sidebar && field.width > 600 && field.x + field.width < sidebar.x)
    })
    .toBe(true)
  await clickVisibleCenter(page, desk.getByRole('button', { name: 'View rules' }))
  await expect(briefing.getByRole('button', { name: 'Return to game' })).toBeVisible()
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(rulesCard).toHaveCSS('display', 'flex')
  await expect(desk).toBeHidden()
  await clickVisibleCenter(page, briefing.getByRole('button', { name: 'Return to game' }))
  await expect(arena).toBeVisible()

  await page.setViewportSize({ width: 1280, height: 800 })
  await clickVisibleCenter(page, page.getByRole('button', { name: 'Open minigame menu' }))
  await clickVisibleCenter(page, page.getByRole('menuitem', { name: /Leave competition/i }))
  await clickVisibleCenter(page, page.getByRole('button', { name: 'Exit with 0' }))
  const results = competition.locator('.minigame-host-results')
  await expect(results.getByRole('heading', { name: 'Exited early' })).toBeVisible()
  await expect.poll(async () => (await results.boundingBox())?.width ?? 0).toBeGreaterThan(700)

  await page.goto('./#/minigame-lab?game=timingBar&players=12&skipRules=1&skipCountdown=1&freeze=1')
  await page.reload()
  const timingBar = page.getByRole('dialog', { name: 'Timing Bar minigame' }).locator('.tbg__card')
  await expect(timingBar).toBeVisible()
  await expect.poll(async () => (await timingBar.boundingBox())?.width ?? 0).toBeGreaterThan(650)
})

test('Percentage Panic fits the question, all contestants and lock button on tablet', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1024, height: 768 })
  await page.goto(
    './#/minigame-lab?game=percentagePanic&players=16&skipRules=0&skipCountdown=1&freeze=1'
  )
  await closeDebugPanelIfOpen(page)
  const briefing = page.getByRole('dialog', { name: 'Percentage Panic rules' })
  const start = briefing.getByRole('button', { name: 'Start competition' })
  const actions = briefing.locator('.minigame-rules-actions')
  await expect(start).toBeVisible()
  const [buttonBox, actionBox] = await Promise.all([start.boundingBox(), actions.boundingBox()])
  expect(buttonBox!.x + buttonBox!.width / 2).toBeCloseTo(actionBox!.x + actionBox!.width / 2, 0)
  await start.click()

  const studio = page.getByRole('region', { name: 'Percentage Panic studio' })
  const competition = page.getByRole('dialog', { name: 'Percentage Panic minigame' })
  const roster = studio.locator('.pp-roster')
  const lock = studio.getByRole('button', { name: 'Lock guess' })
  await expect(roster.locator('.pp-contestant')).toHaveCount(16)
  await expect(competition.getByRole('complementary', { name: 'Competition info' })).toHaveCount(0)
  await expect(competition.getByRole('button', { name: 'View rules' })).toBeVisible()
  await expect(lock).toBeInViewport()
  await expect.poll(() => visibleHitPoint(lock)).not.toBeNull()
  expect(await roster.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
  for (const viewport of eeePadViewports) {
    await page.setViewportSize(viewport)
    await expect(lock).toBeInViewport({ ratio: 0.99 })
    await expect.poll(() => visibleHitPoint(lock)).not.toBeNull()
  }
  await clickVisibleCenter(page, lock)
  const next = studio.getByRole('button', { name: 'Next round' })
  await expect(next).toBeInViewport({ ratio: 0.99, timeout: 15_000 })
  await page.setViewportSize(eeePadViewports[0])
  await clickVisibleCenter(page, next)
  await expect(lock).toBeInViewport()
})

test('Boxpocalypse keeps the next round reachable on a short tablet', async ({ page }) => {
  await page.setViewportSize({ width: 960, height: 640 })
  await page.goto('./#/minigame-lab?game=boxedOut&players=16&skipRules=1&skipCountdown=1&freeze=1')
  await closeDebugPanelIfOpen(page)

  const arena = page.locator('.boxed-out')
  await arena.getByRole('button', { name: /^Box A:/ }).click()
  await clickVisibleCenter(page, arena.getByRole('button', { name: 'Lock my box' }))

  const nextRound = arena.getByRole('button', { name: /^round 2$/i })
  await expect(nextRound).toBeInViewport({ ratio: 0.99, timeout: 15_000 })
  await expect.poll(() => visibleHitPoint(nextRound)).not.toBeNull()

  for (const viewport of [...eeePadViewports, { width: 1024, height: 548 }]) {
    await page.setViewportSize(viewport)
    await expect(nextRound).toBeInViewport({ ratio: 0.99 })
    await expect.poll(() => visibleHitPoint(nextRound)).not.toBeNull()
  }
  const playfield = arena.locator('.boxed-out__playfield')
  await expect(playfield).toHaveCSS('overflow-y', 'auto')
  await playfield.evaluate((element) => element.scrollBy({ top: 340, behavior: 'instant' }))
  await expect.poll(() => playfield.evaluate((element) => element.scrollTop)).toBeGreaterThan(0)
  await clickVisibleCenter(page, nextRound)
  await expect(arena.locator('.boxed-out__round')).toHaveText('ROUND 2 / 10')
  await expect(arena.getByRole('button', { name: /^Box A:/ })).toBeEnabled()
})

test('Blackjack uses the full arena and keeps its tournament standings', async ({ page }) => {
  await page.setViewportSize(eeePadViewports[0])
  await page.goto(
    './#/minigame-lab?game=blackjackTournament&players=15&skipRules=1&skipCountdown=1&freeze=1'
  )
  await closeDebugPanelIfOpen(page)
  const competition = page.getByRole('dialog', { name: 'Blackjack Tournament minigame' })
  const standings = competition.getByRole('complementary', { name: 'Tournament standings' })
  await expect(standings).toBeVisible()
  await expect(competition.getByRole('complementary', { name: 'Competition info' })).toHaveCount(0)
  const host = (await competition.boundingBox())!
  const arena = (await competition.locator('.minigame-host-playing').boundingBox())!
  expect(arena.width).toBeGreaterThan(host.width * 0.94)
  await clickVisibleCenter(page, competition.getByRole('button', { name: 'View rules' }))
  const rules = page.getByRole('dialog', { name: 'Blackjack Tournament rules' })
  await clickVisibleCenter(page, rules.getByRole('button', { name: 'Return to game' }))
  await expect(standings).toBeVisible()
})

test('the required elimination vote stays tappable when rotating the Eee Pad', async ({ page }) => {
  await page.setViewportSize(eeePadViewports[0])
  await page.goto('./')
  await page.getByRole('navigation', { name: 'Main menu' }).waitFor()
  await closeDebugPanelIfOpen(page)
  const moduleBase = new URL('./', page.url()).href
  await page.evaluate(async (base) => {
    const { store } = await import(`${base}src/store/store.ts`)
    const { createInitialGameState, hydrateGame } = await import(`${base}src/store/gameSlice.ts`)
    const game = createInitialGameState({ seed: 8312 })
    const nomineeIds = game.players
      .filter((player: { isUser: boolean }) => !player.isUser)
      .slice(2, 4)
      .map((player: { id: string }) => player.id)
    store.dispatch(
      hydrateGame({
        ...game,
        status: 'active',
        phase: 'live_vote',
        nomineeIds,
        awaitingHumanVote: true,
      })
    )
    window.location.hash = '/diary-room'
  }, moduleBase)

  const room = page.getByTestId('required-confessional-shell')
  const choices = page.getByRole('group', { name: 'Elimination vote', exact: true })
  const nominees = choices.getByRole('button')
  const confirm = page.getByRole('button', { name: 'Confirm', exact: true })
  await expect(room).toBeVisible()
  await expect(nominees).toHaveCount(2)
  await expect(confirm).toBeDisabled()
  for (const [index, viewport] of eeePadViewports.entries()) {
    await page.setViewportSize(viewport)
    for (const nominee of await nominees.all()) {
      await expect(nominee).toBeInViewport({ ratio: 0.99 })
      await expect.poll(() => visibleHitPoint(nominee)).not.toBeNull()
    }
    await clickVisibleCenter(page, nominees.nth(index))
    await expect(confirm).toBeEnabled()
    await expect(confirm).toBeInViewport({ ratio: 0.99 })
    await expect.poll(() => visibleHitPoint(confirm)).not.toBeNull()
  }
  await clickVisibleCenter(page, confirm)
  await expect.poll(async () => (await readAppState(page)).game.awaitingHumanVote).toBe(false)
  const receipt = page.getByRole('region', { name: 'Confirmed decision' })
  await expect(receipt.getByText('Ballot sealed')).toBeVisible()
  await expect(receipt.locator('.pa')).toHaveCount(1)
  await expect
    .poll(async () => (await receipt.locator('.pa').boundingBox())?.width ?? 0)
    .toBeGreaterThanOrEqual(42)
  for (const viewport of [...eeePadViewports, { width: 390, height: 844 }]) {
    await page.setViewportSize(viewport)
    await expect(receipt.getByRole('button', { name: 'Continue ceremony' })).toBeInViewport()
  }
})

test('the house vote leaves and returns to the Live Stream across tablet orientations', async ({
  page,
}) => {
  test.setTimeout(60_000)
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.setViewportSize(eeePadViewports[0])
  await page.goto('./')
  await page.getByRole('navigation', { name: 'Main menu' }).waitFor()
  await closeDebugPanelIfOpen(page)
  const moduleBase = new URL('./', page.url()).href
  await page.evaluate(async (base) => {
    const { store } = await import(`${base}src/store/store.ts`)
    const { createInitialGameState, hydrateGame } = await import(`${base}src/store/gameSlice.ts`)
    const game = createInitialGameState({ seed: 8312 })
    const nomineeIds = game.players
      .filter((player: { isUser: boolean }) => !player.isUser)
      .slice(2, 4)
      .map((player: { id: string }) => player.id)
    store.dispatch(
      hydrateGame({
        ...game,
        status: 'active',
        phase: 'eviction_results',
        nomineeIds,
        voteResults: { [nomineeIds[0]]: 4, [nomineeIds[1]]: 2 },
        voteResultsMode: 'house',
        pendingEviction: { evicteeId: nomineeIds[0], evictionMessage: 'A Hubmate was eliminated.' },
      })
    )
    window.location.hash = '/game'
  }, moduleBase)

  const spotlight = page.locator('.live-vote-spotlight')
  const tally = spotlight.getByRole('status', { name: 'Vote results' })
  const dock = page.locator('.game-screen-shell .tv-zone__bezel')
  await expect(spotlight).toHaveAttribute('data-stage', 'focused')
  await spotlight.evaluate((element) => element.setAttribute('data-tally-seen', 'true'))
  await expect(tally.locator('.avrm__tv-spotlight-name').first()).toBeVisible()
  await expect
    .poll(
      async () =>
        ((await tally.boundingBox())?.width ?? 0) - ((await dock.boundingBox())?.width ?? 0)
    )
    .toBeGreaterThan(150)
  await page.setViewportSize(eeePadViewports[1])
  await expect(tally).toBeInViewport({ ratio: 0.99 })
  await expect(spotlight.getByText('By a vote of 4 to 2', { exact: true })).toBeVisible({
    timeout: 15_000,
  })
  await expect(spotlight).toHaveAttribute('data-tally-seen', 'true')
  await expect(spotlight).toHaveAttribute('data-stage', 'focused')
  await page.waitForFunction(
    () => document.querySelector('.live-vote-spotlight[data-stage="returning"]') !== null,
    null,
    { timeout: 15_000 }
  )
  await expect(spotlight).toHaveCount(0)
  await expect(dock).toBeVisible()
})

test('the rules handbook places the broadcast and reference side by side on desktop', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('./#/rules')
  await closeDebugPanelIfOpen(page)
  const handbook = page.locator('.rules-broadcast')
  const broadcast = handbook.locator('.rules-broadcast__monitor')
  const reference = handbook.getByRole('region', { name: 'Behind the scenes' })
  await expect(handbook).toHaveCSS('display', 'grid')
  await expect
    .poll(async () => {
      const [monitor, chapters] = await Promise.all([
        broadcast.boundingBox(),
        reference.boundingBox(),
      ])
      return Boolean(monitor && chapters && monitor.x + monitor.width <= chapters.x)
    })
    .toBe(true)
  const secondChannel = handbook
    .getByRole('navigation', { name: 'Browse the guide' })
    .getByRole('button')
    .nth(1)
  await clickVisibleCenter(page, secondChannel)
  await expect(secondChannel).toHaveAttribute('aria-pressed', 'true')
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(handbook).toHaveCSS('display', 'block')
  await expect(secondChannel).toHaveAttribute('aria-pressed', 'true')
})

test('Home Hub chips open layouts that fit tablet, short web, and phone viewports', async ({
  page,
}) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'share', { value: undefined }))
  await page.setViewportSize({ width: 1024, height: 768 })
  await page.goto('./')
  await closeDebugPanelIfOpen(page)
  await dismissPermissionPromptIfPresent(page)
  const chips = page.getByRole('group', { name: 'Home utilities' })
  const chip = (name: string) => chips.getByRole('button', { name, exact: true })
  const bounds = (locator: Locator) => locator.boundingBox().then((box) => box!)

  for (const name of ['Music', 'Sounds']) {
    const audio = chip(name)
    await expect(audio).toBeVisible()
    const inactive = () => audio.evaluate((el) => el.classList.contains('hub-chip--inactive'))
    const initial = await inactive()
    await audio.click()
    await expect.poll(inactive).toBe(!initial)
    await audio.click()
    await expect.poll(inactive).toBe(initial)
  }

  await chip('Players').click()
  const players = page.locator('#houseguestsModal')
  const roster = players.locator('.houseguests-list')
  const cards = roster.getByRole('button')
  await expect(roster).toHaveCSS('display', 'grid')
  expect((await bounds(players.locator('.houseguests-modal__content'))).width).toBeCloseTo(
    (await bounds(page.locator('.homehub-frame'))).width,
    0
  )
  expect((await bounds(cards.nth(1))).x).toBeGreaterThan((await bounds(cards.first())).x)
  await players.getByRole('button', { name: 'View Finn Lund' }).click()
  const bio = players.locator('.houseguests-detail')
  const portrait = bio.locator('.houseguests-detail__avatar-section')
  const story = bio.locator('.houseguests-detail__story')
  await expect(story).toBeInViewport()
  expect((await bounds(story)).x).toBeGreaterThan((await bounds(portrait)).x)
  await players.getByRole('button', { name: 'Back to Players' }).click()
  await page.setViewportSize({ width: 960, height: 548 })
  await roster.evaluate((el) => el.scrollTo(0, el.scrollHeight))
  await expect.poll(() => roster.evaluate((el) => el.scrollTop)).toBeGreaterThan(0)
  await expect(players.getByRole('button', { name: 'Back to Intro Hub' })).toBeInViewport()
  await page.keyboard.press('Escape')
  await expect(players).toBeHidden()

  await chip('Feedback').click()
  const feedback = page.getByRole('dialog', { name: 'Report a bug' })
  const details = feedback.getByRole('textbox', { name: 'What happened?', exact: false })
  const steps = feedback.getByRole('textbox', { name: 'How can we reproduce it?', exact: false })
  await expect(details).toBeVisible()
  expect((await bounds(details)).x).toBeLessThan((await bounds(steps)).x)
  await expect(feedback.getByRole('button', { name: 'Copy report' })).toBeInViewport()
  await feedback.getByRole('button', { name: 'Close dialog' }).click()

  await chip('News').click()
  const news = page.getByRole('dialog', { name: 'News' })
  await expect(news.getByRole('button', { name: 'Close', exact: true })).toBeInViewport()
  await news.getByRole('button', { name: 'Close', exact: true }).click()
  await chip('Share').click()
  const share = page.getByRole('dialog', { name: 'Share the game' })
  expect((await bounds(share)).width).toBeGreaterThan(500)
  await expect(share.getByRole('button', { name: 'Copy link' })).toBeInViewport()
  await page.keyboard.press('Escape')

  await page.setViewportSize({ width: 1024, height: 768 })
  await chip('Settings').click()
  await expect(page.locator('.settings-content--flat')).toHaveCSS('display', 'grid')
  await page.goto('./#/')
  await chip('Hall of Fame').click()
  await expect(page.locator('.hall-of-fame-screen')).toBeVisible()
  expect((await bounds(page.locator('.hall-of-fame-screen'))).width).toBeGreaterThan(850)

  await page.goto('./#/')
  await page.setViewportSize({ width: 390, height: 844 })
  await chip('Players').click()
  await expect(roster).toHaveCSS('display', 'flex')
  await players.getByRole('button', { name: 'Back to Intro Hub' }).click()
  await chip('Feedback').click()
  await expect(details).toBeVisible()
  expect((await bounds(details)).x).toBeCloseTo((await bounds(steps)).x, 0)
})

test('home destinations use their tablet layouts and preserve phone controls', async ({ page }) => {
  test.setTimeout(120_000)
  await page.setViewportSize({ width: 1024, height: 768 })
  await page.clock.setFixedTime(new Date('2027-01-01T00:30:00Z'))
  await page.goto('./')
  const home = page.getByRole('navigation', { name: 'Main menu' })
  await expect(home).toBeVisible({ timeout: 45_000 })
  await closeDebugPanelIfOpen(page)
  await dismissPermissionPromptIfPresent(page)
  await expect(home).toHaveCSS('display', 'grid')
  await expect(page.locator('#intro-hub')).toHaveCSS('display', 'flex')
  await expect(page.getByRole('heading', { name: 'The Big Eye' })).toHaveCount(0)
  await home.getByRole('button', { name: 'How to play', exact: true }).click()
  const guideMenu = page.getByRole('navigation', { name: 'How to play menu' })
  await expect(guideMenu.getByRole('button', { name: 'Read the rules' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'How to play menu' })).toHaveCount(0)
  await guideMenu.getByRole('button', { name: 'Back', exact: true }).click()
  await expect(home).toBeVisible()
  await home.getByRole('button', { name: 'Play', exact: true }).click()
  const playMenu = page.getByRole('navigation', { name: 'Play menu' })
  await expect(playMenu.getByRole('button', { name: 'Back', exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Play menu' })).toHaveCount(0)
  await playMenu.getByRole('button', { name: 'Back', exact: true }).click()
  await expect(home).toBeVisible()
  const frame = (await page.locator('.homehub-shell').boundingBox())!
  async function expectGameFrame(screen: Locator) {
    await expect(screen).toBeVisible()
    const bounds = (await screen.boundingBox())!
    for (const edge of ['x', 'y', 'width', 'height'] as const) {
      expect(bounds[edge]).toBeCloseTo(frame[edge], 0)
    }
  }
  const homeArtwork = page.locator('.homehub-intro-bg--active .homehub-intro-bg__art')
  await expect(homeArtwork).toBeVisible()
  await expect(homeArtwork).toHaveCSS('object-fit', 'cover')
  await expect(homeArtwork).toHaveAttribute('src', /\/assets\/skins\/tablet\/violet-haze\.webp$/)
  const utilities = page.getByRole('group', { name: 'Home utilities' })
  const chips = utilities.getByRole('button')
  await expect(chips).toHaveCount(8)
  const menuBounds = (await home.boundingBox())!
  const utilityBounds = (await utilities.boundingBox())!
  expect(utilityBounds.y).toBeGreaterThan(menuBounds.y + menuBounds.height)
  expect(utilityBounds.x).toBeGreaterThan(menuBounds.x + menuBounds.width)
  expect(frame.x + frame.width - utilityBounds.x - utilityBounds.width).toBeCloseTo(
    frame.width * 0.028,
    0
  )
  const chipRows = await chips.evaluateAll((elements) =>
    elements.map((element) => element.getBoundingClientRect().top)
  )
  expect(new Set(chipRows).size).toBe(1)
  const utilityGlyphs = await chips.evaluateAll((elements) =>
    elements.map((element) => {
      const icon = element.querySelector('.hub-chip__icon')
      return icon && getComputedStyle(icon, '::after').backgroundImage
    })
  )
  expect(utilityGlyphs.every((glyph) => glyph?.includes('/side_utilities_button/tablet/'))).toBe(
    true
  )
  for (const glyph of utilityGlyphs) {
    const url = glyph!.slice(5, -2)
    expect((await page.request.get(url)).ok()).toBe(true)
  }
  const settingsChip = utilities.getByRole('button', {
    name: 'Settings',
  })
  await expect(settingsChip).toBeVisible()
  const tooltipContent = () =>
    settingsChip.evaluate((element) => getComputedStyle(element, '::after').content)
  await expect.poll(tooltipContent).toBe('none')
  await settingsChip.hover()
  await expect.poll(tooltipContent).toContain('Settings')

  // The app preview can have a tall viewport around a landscape game frame.
  await page.setViewportSize({ width: 1170, height: 1344 })
  const tallFrame = (await page.locator('.homehub-frame').boundingBox())!
  const tallMenu = (await home.boundingBox())!
  const tallArtwork = (await homeArtwork.boundingBox())!
  const tallUtilities = (await utilities.boundingBox())!
  expect(tallArtwork.height).toBeCloseTo(tallFrame.height, 0)
  expect(tallMenu.x + tallMenu.width / 2 - tallFrame.x).toBeCloseTo(tallFrame.width * 0.22, 0)
  expect(tallUtilities.y).toBeGreaterThan(tallMenu.y + tallMenu.height)
  expect(tallUtilities.x).toBeGreaterThan(tallMenu.x + tallMenu.width)
  await page.setViewportSize({ width: 1024, height: 768 })

  await page.goto('./#/profile/account')
  const account = page.locator('.player-account')
  await expect(account.getByRole('heading', { name: 'Account sign-in' })).toBeVisible()
  await expectGameFrame(account)
  const accountHeader = (await account.locator('header').boundingBox())!
  const accountControls = (await account.locator('.player-account__controls').boundingBox())!
  expect(accountHeader.x + accountHeader.width).toBeLessThanOrEqual(accountControls.x)
  await page.goto('./#/profile-picker')
  await expectGameFrame(page.locator('.profile-picker'))
  await page.goto('./#/')

  await openProfileCreationForm(page)
  await page.getByLabel('Display Name').fill('Tablet Profile')
  await page.getByRole('spinbutton', { name: 'Character age', exact: true }).fill('28')
  await page.getByRole('spinbutton', { name: 'Your real age', exact: true }).fill('28')
  await page.getByLabel('Location', { exact: false }).first().fill('QA Test City')
  await page.getByLabel('Sex (Reality storylines)').selectOption('Male')
  await page.getByRole('button', { name: 'Save Profile', exact: true }).click()
  await page.goto('./#/profile')
  const profile = page.locator('.profile-screen--overview')
  await expect(profile.getByRole('heading', { name: 'My profile' })).toBeVisible()
  await expectGameFrame(profile)

  await page.goto('./#/settings')
  const settings = page.locator('.settings-content--flat')
  await expect(settings).toHaveCSS('display', 'grid')
  const gameplay = settings.getByRole('region', { name: 'Gameplay' })
  const display = settings.getByRole('region', { name: 'Display and accessibility' })
  await expect(gameplay.getByRole('checkbox', { name: 'Toggle Replay tutorials' })).toBeVisible()
  await expectGameFrame(page.locator('.settings-screen--basic'))
  const gameplayBox = (await gameplay.boundingBox())!
  const displayBox = (await display.boundingBox())!
  expect(gameplayBox.x).toBeLessThan(displayBox.x)
  expect(gameplayBox.height).toBeCloseTo(displayBox.height, 0)

  await page.goto('./#/leaderboard')
  await page.getByRole('tab', { name: 'Achievements' }).click()
  const achievements = page.getByRole('region', { name: 'Achievements' })
  await expect(achievements).toBeVisible()
  await expectGameFrame(page.locator('.hall-of-fame-screen'))

  await page.goto('./#/store')
  const marketplace = page.getByRole('navigation', { name: 'Store categories' })
  await expect(marketplace).toHaveCSS('flex-wrap', 'wrap')
  const membership = page.locator('.vip-store__vip-showcase')
  await expect(membership).toBeVisible()
  const store = page.locator('.vip-store')
  await expectGameFrame(store)
  await expect(membership).toHaveCSS(
    'grid-template-areas',
    '"intro collection" "purchase collection"'
  )
  for (const category of ['VIP', 'Game Modes', 'Expansion', 'Extras', 'Powers']) {
    await marketplace.getByRole('button', { name: category, exact: true }).click()
    if (category === 'Game Modes' || category === 'Expansion') {
      const firstProduct = store.getByRole('button', { name: /^Open / }).first()
      await expect(firstProduct).toBeInViewport({ ratio: 0.99 })
      await expect(firstProduct.locator('.vip-store__product-details')).toBeVisible()
    }
    await expect
      .poll(() => store.evaluate((el) => el.scrollHeight - el.clientHeight))
      .toBeLessThanOrEqual(1)
  }

  await page.setViewportSize(eeePadViewports[0])
  for (const category of ['Game Modes', 'Extras']) {
    await marketplace.getByRole('button', { name: category, exact: true }).click()
    for (const product of await store.getByRole('button', { name: /^Open / }).all()) {
      await expect(product).toBeInViewport({ ratio: 0.99 })
      await expect(product.locator('.vip-store__product-details')).toBeVisible()
    }
    await expect
      .poll(() => store.evaluate((el) => el.scrollHeight - el.clientHeight))
      .toBeLessThanOrEqual(1)
  }
  await marketplace.getByRole('button', { name: 'Powers', exact: true }).click()
  await page.setViewportSize({ width: 960, height: 640 })
  await expect(store).toBeVisible()
  await expect
    .poll(() => store.evaluate((el) => el.scrollHeight - el.clientHeight))
    .toBeLessThanOrEqual(1)
  await page.setViewportSize({ width: 1024, height: 768 })

  await page.goto('./#/rules')
  await expect(page.locator('.rules-broadcast')).toHaveCSS('display', 'grid')
  await expectGameFrame(page.locator('.rules-broadcast'))
  await page.setViewportSize({ width: 800, height: 1280 })
  await expect(page.locator('.rules-broadcast')).toHaveCSS('display', 'block')

  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.goto('./#/credits')
  const film = page.locator('.credits-media')
  await expect(film).toHaveAttribute('data-credits-cut', 'portrait')
  await expect(page.getByTestId('credits-background-video')).toHaveAttribute(
    'src',
    /big-eye-cinematic-background\.mp4$/
  )
  await page.getByRole('button', { name: 'Skip credits' }).click()
  await expect(home).toBeVisible()

  await page.setViewportSize({ width: 1024, height: 768 })
  await page.goto('./#/credits')
  await expect(film).toHaveAttribute('data-credits-cut', 'landscape')
  await expectGameFrame(page.locator('.credits-container--standalone'))
  await expectGameFrame(film)
  await expect(page.getByRole('complementary', { name: 'Credits' })).toHaveCount(0)
  await expect(page.getByTestId('credits-background-video')).toHaveAttribute(
    'src',
    /big-eye-cinematic-background-landscape\.mp4$/
  )
  await expect(page.getByRole('button', { name: 'Skip credits' })).toBeInViewport()
  await page.getByRole('button', { name: 'Skip credits' }).click()
  await expect(home).toBeVisible()

  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('./#/credits')
  await expect(film).toHaveAttribute('data-credits-cut', 'portrait')
  await expect(page.getByRole('button', { name: 'Skip credits' })).toBeInViewport()
  const phoneFilm = (await film.boundingBox())!
  expect(phoneFilm.width / phoneFilm.height).toBeCloseTo(9 / 16, 2)

  await page.goto('./#/settings')
  await expect(settings).toHaveCSS('display', 'flex')
  await expect(settings.getByRole('checkbox', { name: 'Toggle Replay tutorials' })).toBeVisible()

  await page.goto('./#/')
  await expect(home).toBeVisible()
  await expect(home).toHaveCSS('display', 'flex')
  await expect(homeArtwork).toHaveAttribute(
    'src',
    /\/assets\/skins\/themes\/holiday-new-year-night\.webp$/
  )
  await expect(utilities).toHaveCSS('position', 'fixed')
})

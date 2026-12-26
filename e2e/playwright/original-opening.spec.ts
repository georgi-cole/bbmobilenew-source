import type { Page, TestInfo } from '@playwright/test'
import {
  closeDebugPanelIfOpen,
  dismissPermissionPromptIfPresent,
  expect,
  readAppState,
  readDurableItem,
  test,
  writeDurableItem,
} from './support/test'
import { openProfileCreationForm, skipHouseWelcome } from './support/profile'

const SCREEN_TIMEOUT = 30_000

async function saveNewProfileDetails(page: Page, name: string, confirmAge = true) {
  await page.getByLabel('Display Name').fill(name)
  await page.getByRole('spinbutton', { name: 'Character age', exact: true }).fill('28')
  const realAge = page.getByRole('spinbutton', { name: 'Your real age', exact: true })
  if (confirmAge) await realAge.fill('28')
  else await expect(realAge).toHaveCount(0)
  await page.getByLabel('Location', { exact: false }).first().fill('QA Test City')
  await page.getByLabel('Sex (Reality storylines)').selectOption('Male')
  await page.getByRole('button', { name: 'Save Profile', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'My profile', exact: true })).toBeVisible()
}

async function createLocalProfile(page: Page, name: string) {
  page.setDefaultTimeout(15_000)
  await page.goto('./')
  const mainMenu = page.getByRole('navigation', { name: 'Main menu' })
  await expect(mainMenu).toBeVisible({ timeout: SCREEN_TIMEOUT })
  await closeDebugPanelIfOpen(page)
  await dismissPermissionPromptIfPresent(page)
  await openProfileCreationForm(page)
  await saveNewProfileDetails(page, name)
  await page.getByRole('button', { name: 'Go back' }).click()
}

async function launchClassicFromHome(page: Page) {
  const mainMenu = page.getByRole('navigation', { name: 'Main menu' })
  await expect(mainMenu).toBeVisible({ timeout: SCREEN_TIMEOUT })
  await mainMenu.getByRole('button', { name: 'Play', exact: true }).click()
  const playMenu = page.getByRole('navigation', { name: 'Play menu' })
  await expect(playMenu).not.toContainText('Full season · Free')
  await playMenu.getByRole('button', { name: 'Classic', exact: true }).click()
  await expect(page.locator('dialog.house-welcome')).toBeVisible({ timeout: SCREEN_TIMEOUT })
}

async function createFirstSeason(page: Page, name: string) {
  await createLocalProfile(page, name)
  await launchClassicFromHome(page)
}

async function createAffectedSavedOpening(page: Page) {
  await createLocalProfile(page, 'Opening recovery')
  const profileId = (await readAppState(page)).profiles.activeProfileId!
  await page.evaluate((id) => {
    const key = 'bbmobilenew:profiles:v1'
    const stored = JSON.parse(localStorage.getItem(key)!)
    const profile = stored.profiles.find((entry: { id: string }) => entry.id === id)
    profile.bellaProgress = { ...profile.bellaProgress, twinShockConsumedEver: true }
    profile.eyeoleans = 1234
    profile.eyeoleanInventory = { extra_vote: 2 }
    profile.processedEyeoleanTransactionIds = ['opening-recovery-purchase-fixture']
    localStorage.setItem(key, JSON.stringify(stored))
  }, profileId)
  await page.reload()
  await expect(page.getByRole('navigation', { name: 'Main menu' })).toBeVisible({
    timeout: SCREEN_TIMEOUT,
  })
  await closeDebugPanelIfOpen(page)
  const state = await readAppState(page)
  expect(state.game.twinShockConsumed).toBe(true)
  expect(state.game.players.some((player) => player.id === 'lia')).toBe(false)
  const savedAt = new Date().toISOString()
  // Model the affected native save with its already-granted account season.
  // No sign-in or entitlement request is made while constructing this fixture.
  const snapshot = {
    version: 1,
    profileId,
    savedAt,
    game: { ...state.game, firstSeasonReality: true, dramaSocialMode: true },
    social: state.social,
    finale: state.finale,
    publicOpinion: state.publicOpinion,
    challenge: state.challenge,
  }
  const gameId = snapshot.game.gameId
  const runId = snapshot.game.runId ?? gameId
  // Write the upgrade fixture with the game unmounted so its autosave cannot
  // replace the historical snapshot before the next application startup.
  await page.goto('legal/privacy-policy.html')
  await writeDurableItem(
    page,
    `bbmobilenew:savedRunSlot:${encodeURIComponent(profileId)}:classic`,
    JSON.stringify(snapshot)
  )
  await writeDurableItem(
    page,
    `bbmobilenew:savedRuns:${encodeURIComponent(profileId)}`,
    JSON.stringify({
      version: 2,
      profileId,
      savedAt,
      activeRunId: runId,
      lastPlayedRunId: runId,
      stats: { maxSurvivorDaysSurvived: 0, survivorAchievementsUnlocked: {} },
    })
  )
  await page.goto('./')
  const mainMenu = page.getByRole('navigation', { name: 'Main menu' })
  await expect(mainMenu).toBeVisible({ timeout: SCREEN_TIMEOUT })
  await closeDebugPanelIfOpen(page)
  await mainMenu.getByRole('button', { name: 'Play', exact: true }).click()
  await page
    .getByRole('navigation', { name: 'Play menu' })
    .getByRole('button', { name: 'Continue Last', exact: true })
    .click()
  await expect(page.locator('.game-screen-shell')).toBeVisible({ timeout: SCREEN_TIMEOUT })
  return { profileId, gameId }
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

  test('restores an affected opening while preserving its profile and existing season grant @smoke @mobile', async ({
    page,
  }) => {
    const fixture = await createAffectedSavedOpening(page)
    const recovery = page.getByRole('dialog', { name: 'Restore the first-season opening' })
    await expect(recovery).toBeVisible()
    await expect(page.locator('dialog.house-welcome')).toHaveCount(0)
    const before = await readAppState(page)
    const originalProfile = before.profiles.profiles.find(
      (profile) => profile.id === fixture.profileId
    )!
    expect(before.game.gameId).toBe(fixture.gameId)
    expect(before.game.firstSeasonReality).toBe(true)
    expect(before.game.dramaSocialMode).toBe(true)
    expect(originalProfile.eyeoleans).toBe(1234)
    expect(originalProfile.eyeoleanInventory?.extra_vote).toBe(2)
    const backupKey = `bbmobilenew:openingRecovery:v1:${encodeURIComponent(fixture.profileId)}`
    expect(await readDurableItem(page, backupKey)).toBeNull()

    await recovery.getByRole('button', { name: 'Start the opening', exact: true }).click()
    await expect(recovery).toBeHidden()
    await expect(page.locator('dialog.house-welcome')).toBeVisible()
    const backupRaw = await readDurableItem(page, backupKey)
    expect(backupRaw).toBeTruthy()
    const backup = JSON.parse(backupRaw!)
    expect(backup).toMatchObject({
      version: 1,
      profileId: fixture.profileId,
      gameId: fixture.gameId,
      state: { game: { gameId: fixture.gameId, twinShockConsumed: true } },
    })
    expect(backup.profile).toEqual(originalProfile)
    const recovered = await readAppState(page)
    const recoveredProfile = recovered.profiles.profiles.find(
      (profile) => profile.id === fixture.profileId
    )!
    expect(recovered.profiles.activeProfileId).toBe(fixture.profileId)
    expect(recoveredProfile).toMatchObject({
      id: originalProfile.id,
      name: originalProfile.name,
      appearanceSelection: originalProfile.appearanceSelection,
      eyeoleans: originalProfile.eyeoleans,
      eyeoleanInventory: originalProfile.eyeoleanInventory,
      processedEyeoleanTransactionIds: originalProfile.processedEyeoleanTransactionIds,
    })
    expect(recovered.vip.entitlements).toEqual(before.vip.entitlements)
    expect(recovered.vip.isActive).toBe(before.vip.isActive)
    expect(recovered.game.gameId).toBe(fixture.gameId)
    expect(recovered.game.firstSeasonReality).toBe(true)
    expect(recovered.game.dramaSocialMode).toBe(true)
    expect(recovered.game.seasonContestant).toEqual(before.game.seasonContestant)
    expect(recovered.game.players.find((player) => player.isUser)?.appearance).toEqual(
      before.game.players.find((player) => player.isUser)?.appearance
    )
    expect(recovered.game.houseWelcome?.guestIds).toEqual(['lia', 'finn', 'rae'])

    await skipHouseWelcome(page)
    const requestId = await guideToIncoming(page)
    await reloadAndResume(page)
    await expect(recovery).toHaveCount(0)
    const restored = await readAppState(page)
    expect(restored.game.gameId).toBe(fixture.gameId)
    expect(restored.game.firstSeasonReality).toBe(true)
    expect(restored.game.houseWelcome?.pactRequestId).toBe(requestId)
    expect(await readDurableItem(page, backupKey)).toBe(backupRaw)
    await answerPactAndEnterSocial(page, true)
  })

  test('a new profile gets its cinematic after deleting a profile with consumed Twin Shock @smoke @mobile', async ({
    page,
  }) => {
    await createLocalProfile(page, 'Opening old profile')
    const oldProfileId = (await readAppState(page)).profiles.activeProfileId
    expect(oldProfileId).toBeTruthy()

    // Set up only the previous profile's lifetime history. Every subsequent
    // deletion, profile creation and season launch uses the actual player UI.
    await page.evaluate((profileId) => {
      const key = 'bbmobilenew:profiles:v1'
      const stored = JSON.parse(localStorage.getItem(key)!) as {
        profiles: Array<{ id: string; bellaProgress?: { twinShockConsumedEver?: boolean } }>
      }
      const oldProfile = stored.profiles.find((profile) => profile.id === profileId)
      if (!oldProfile) throw new Error('The previous profile fixture is missing')
      oldProfile.bellaProgress = { ...oldProfile.bellaProgress, twinShockConsumedEver: true }
      localStorage.setItem(key, JSON.stringify(stored))
    }, oldProfileId)
    await page.reload()
    const mainMenu = page.getByRole('navigation', { name: 'Main menu' })
    await expect(mainMenu).toBeVisible({ timeout: SCREEN_TIMEOUT })
    await closeDebugPanelIfOpen(page)
    const beforeDelete = await readAppState(page)
    expect(beforeDelete.game.twinShockConsumed).toBe(true)
    expect(
      beforeDelete.profiles.profiles.find((profile) => profile.id === oldProfileId)?.bellaProgress
        ?.twinShockConsumedEver
    ).toBe(true)

    await mainMenu.getByRole('button', { name: 'Profile', exact: true }).click()
    await page.getByRole('button', { name: 'Play without signing in', exact: true }).click()
    await page.getByRole('button', { name: 'Manage profiles', exact: true }).click()
    await page
      .getByRole('button', { name: 'Delete profile Opening old profile', exact: true })
      .click()
    await page
      .getByRole('dialog', { name: 'Delete Profile?', exact: true })
      .getByRole('button', { name: 'Delete', exact: true })
      .click()
    await expect.poll(async () => (await readAppState(page)).profiles.profiles.length).toBe(0)
    expect((await readAppState(page)).game.twinShockConsumed).toBe(false)

    await page.getByRole('button', { name: /Create New Profile/ }).click()
    await page.getByRole('button', { name: 'Choose this look', exact: true }).click()
    const reveal = page.getByRole('dialog', { name: /^Look \d+$/ })
    await expect(reveal.getByRole('button', { name: 'Continue', exact: true })).toBeVisible({
      timeout: 15_000,
    })
    await reveal.getByRole('button', { name: 'Continue', exact: true }).click()
    await saveNewProfileDetails(page, 'Opening new profile', false)
    const created = await readAppState(page)
    const newProfile = created.profiles.profiles.find(
      (profile) => profile.id === created.profiles.activeProfileId
    )
    expect(newProfile?.id).toBeTruthy()
    expect(newProfile?.id).not.toBe(oldProfileId)
    expect(newProfile?.bellaProgress?.twinShockConsumedEver ?? false).toBe(false)
    expect(created.game.twinShockConsumed).toBe(false)
    expect(created.game.seasonArchives).toHaveLength(0)
    expect(created.profiles.profiles.some((profile) => profile.id === oldProfileId)).toBe(false)

    await page.getByRole('button', { name: 'Go back' }).click()
    await launchClassicFromHome(page)
    const launched = await readAppState(page)
    expect(launched.game.season).toBe(1)
    expect(launched.game.twinShockConsumed).toBe(false)
    expect(launched.game.houseWelcome?.version).toBe(2)
    expect(launched.game.houseWelcome?.guestIds).toEqual(['lia', 'finn', 'rae'])
    for (const id of ['lia', 'finn', 'rae'])
      expect(launched.game.players.some((player) => player.id === id)).toBe(true)
  })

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

  test('automatically opens the guide after an uninterrupted Skip and wheel spin @smoke @mobile', async ({
    page,
    hasTouch,
  }) => {
    await createFirstSeason(page, 'Opening touch handoff')
    const cinematic = page.locator('dialog.house-welcome')
    await expect(cinematic).toHaveAttribute('data-beat', 'lia')
    const skip = cinematic.getByRole('button', { name: 'Skip', exact: true })
    if (hasTouch) await skip.tap()
    else await skip.click()
    await expect(cinematic).toHaveAttribute('data-beat', 'wheel-ready')
    const beforeSpin = (await readAppState(page)).game
    expect(beforeSpin.houseWelcome?.guideStep).toBe('play')

    // Keep the same mounted controller and untouched tutorial preferences. A
    // reload here can hide a missing automatic cinematic-to-guide handoff.
    const spin = cinematic.getByRole('button', { name: 'Spin the wheel', exact: true })
    if (hasTouch) await spin.tap()
    else await spin.click()
    await expect(cinematic).toHaveAttribute('data-beat', 'wheel-spinning')
    await expect(cinematic).toHaveAttribute('data-beat', 'wheel-reveal', { timeout: 10_000 })
    await expect(cinematic).toBeHidden({ timeout: 10_000 })
    await expect(page.locator('.season-tutorial[data-step="opening-play"]')).toBeVisible()
    const afterSpin = (await readAppState(page)).game
    expect(afterSpin.gameId).toBe(beforeSpin.gameId)
    expect(afterSpin.houseWelcome?.guideStep).toBe('play')
    expect(afterSpin.phase).toBe('season_start')
    await guideToIncoming(page)
    await answerPactAndEnterSocial(page, false)

    const tour = page.getByTestId('reality-social-tutorial')
    const next = tour.getByRole('button', { name: 'Next', exact: true })
    for (let step = 0; step < 6; step++) {
      if ((await tour.getAttribute('data-step')) === 'normal-costs') break
      await next.click()
    }
    await expect(tour.getByRole('heading', { name: 'Check the cost' })).toBeVisible()
    const resources = page.locator('[data-reality-tutorial="resources"]')
    await expect(resources.getByLabel(/^Energy:/)).toBeVisible()
    const spotlight = tour.locator('.season-tutorial__spotlight')
    await expect
      .poll(async () => {
        const [target, highlight] = await Promise.all([
          resources.boundingBox(),
          spotlight.boundingBox(),
        ])
        return target && highlight
          ? Math.max(
              Math.abs(target.x - highlight.x - 5),
              Math.abs(target.y - highlight.y - 5),
              Math.abs(target.width - highlight.width + 10),
              Math.abs(target.height - highlight.height + 10)
            )
          : Number.POSITIVE_INFINITY
      })
      .toBeLessThanOrEqual(1)
  })

  for (const history of ['completed profile preferences', 'same-run completion receipt'] as const) {
    test(`keeps the first-opening guide after Skip and spin with ${history} @smoke @mobile`, async ({
      page,
      hasTouch,
    }) => {
      await createLocalProfile(page, `Opening retained ${history}`)
      const profileId = (await readAppState(page)).profiles.activeProfileId!
      if (history === 'completed profile preferences') {
        // Model preferences retained from an older tutorial. Never re-enable
        // them in the fixture: the unfinished opening itself owns this guide.
        await page.evaluate((id) => {
          localStorage.setItem(
            `bbmobilenew_tutorial_replay_v1:${id}`,
            JSON.stringify({
              gamePending: false,
              socialPending: false,
              lohRulesPending: false,
              posRulesPending: false,
            })
          )
        }, profileId)
      }
      await launchClassicFromHome(page)
      const gameId = (await readAppState(page)).game.gameId
      if (history === 'same-run completion receipt') {
        // Wait for a real saved checkpoint before resuming historical state;
        // seeing the initial dialog does not confirm the launch save is durable.
        await expect(page.locator('dialog.house-welcome')).toHaveAttribute('data-beat', 'lia')
        await expect
          .poll(async () => {
            const raw = await readDurableItem(
              page,
              `bbmobilenew:savedRunSlot:${encodeURIComponent(profileId)}:classic`
            )
            return raw ? JSON.parse(raw).game.gameId : null
          })
          .toBe(gameId)
        await page.evaluate(
          ({ id, run }) => {
            sessionStorage.setItem(`bbmobilenew_season_tutorial_completion_v2:${id}:${run}`, 'done')
          },
          { id: profileId, run: gameId }
        )
        // Resume historical state before any Skip or Spin input. The entire
        // reported Skip -> Spin -> guide transition below stays uninterrupted.
        await reloadAndResume(page)
      }

      const cinematic = page.locator('dialog.house-welcome')
      await expect(cinematic).toBeVisible()
      const skip = cinematic.getByRole('button', { name: 'Skip', exact: true })
      if (hasTouch) await skip.tap()
      else await skip.click()
      await expect(cinematic).toHaveAttribute('data-beat', 'wheel-ready')
      const spin = cinematic.getByRole('button', { name: 'Spin the wheel', exact: true })
      if (hasTouch) await spin.tap()
      else await spin.click()
      await expect(cinematic).toHaveAttribute('data-beat', 'wheel-spinning')
      await expect(cinematic).toHaveAttribute('data-beat', 'wheel-reveal', { timeout: 10_000 })
      await expect(cinematic).toBeHidden({ timeout: 10_000 })
      const afterSpin = (await readAppState(page)).game
      expect(afterSpin.gameId).toBe(gameId)
      expect(afterSpin.houseWelcome?.guideStep).toBe('play')
      await guideToIncoming(page)
      await answerPactAndEnterSocial(page, false)
    })
  }

  test('skips to the player wheel, restores it, and keeps the guide with a declined pact @smoke @mobile', async ({
    page,
  }) => {
    await createFirstSeason(page, 'Opening refusal')
    const cinematic = page.locator('dialog.house-welcome')
    const skip = cinematic.getByRole('button', { name: 'Skip', exact: true })
    await expect(skip).toBeInViewport()
    await skip.click()
    await expect(cinematic).toHaveAttribute('data-beat', 'wheel-ready')
    await expect(skip).toHaveCount(0)
    const beforeSpin = (await readAppState(page)).game
    const human = beforeSpin.players.find((player) => player.isUser)!
    expect(beforeSpin.houseWelcome?.wheelSafeIds).toEqual(['rae'])
    await reloadAndResume(page)
    await expect(cinematic).toHaveAttribute('data-beat', 'wheel-ready')
    await cinematic.getByRole('button', { name: 'Spin the wheel', exact: true }).click()
    await expect(cinematic).toHaveAttribute('data-beat', 'wheel-spinning')
    await expect(cinematic).toHaveAttribute('data-beat', 'wheel-reveal', { timeout: 10_000 })
    await expect(cinematic.getByText('Safe for Day 1', { exact: true })).toBeVisible()
    await expect(cinematic).toBeHidden({ timeout: 10_000 })
    const afterSpin = (await readAppState(page)).game
    expect(afterSpin.gameId).toBe(beforeSpin.gameId)
    expect(afterSpin.houseWelcome?.wheelSafeIds).toEqual(['rae', human.id])
    await guideToIncoming(page)
    await answerPactAndEnterSocial(page, false)
  })
})

import { skipHouseWelcome, skipOpeningTour } from './support/profile'
import {
  closeDebugPanelIfOpen,
  dismissPermissionPromptIfPresent,
  E2E_NEW_SEASON_FIXTURE,
  expect,
  readAppState,
  readDurableItem,
  test,
  type Page,
} from './support/test'

const PROFILE_ID = 'e2e-finale-profile'
const PROFILE_NAME = 'Finale Journey Player'
const FIXTURE_SENTINEL_KEY = 'bbmobilenew:e2e:finale-fixture'
const PROFILES_STORAGE_KEY = 'bbmobilenew:profiles:v1'
const SETTINGS_STORAGE_KEY = 'bbmobilenew_settings_v1'
const ARCHIVE_KEY = `bbmobilenew:seasonArchives:${encodeURIComponent(PROFILE_ID)}`
const CLASSIC_RUN_KEY = `bbmobilenew:savedRunSlot:${encodeURIComponent(PROFILE_ID)}:classic`
const LEGACY_SAVED_STATE_KEY = `bbmobilenew:savedSeason:${encodeURIComponent(PROFILE_ID)}`

interface FixtureRoster {
  finalists: Array<{ id: string; name: string }>
  jurors: Array<{ id: string; name: string }>
  preJury: Array<{ id: string; name: string }>
}

interface PersistedRunFacts {
  awardEvents: Array<{ awardAmount?: number; winnerId?: string }>
  favoriteWinnerId: string | null
  finaleRunnerUpId: string | null
  finaleWinnerId: string | null
  seasonFinalePhase: string | null
}

interface ArchiveSummary {
  finalPlacement: number | null
  madeJury: boolean
  playerId: string
  wonPublicFavorite: boolean
}

async function installDeterministicFinaleFixture(page: Page): Promise<void> {
  await page.addInitScript(
    ({ fixtureSentinelKey, profileId, profileName, profilesStorageKey, settingsStorageKey }) => {
      // Keep roster selection and all incidental non-game random calls stable.
      // The season uses the shared deterministic E2E launch fixture.
      let randomState = 0x6d2b79f5
      Math.random = () => {
        randomState = (randomState + 0x6d2b79f5) >>> 0
        let value = randomState
        value = Math.imul(value ^ (value >>> 15), value | 1)
        value ^= value + Math.imul(value ^ (value >>> 7), value | 61)
        return ((value ^ (value >>> 14)) >>> 0) / 4294967296
      }

      // addInitScript runs again after reload. Seed storage only once so the
      // later reloads exercise the real saved run and archive instead of
      // silently reinstalling the fixture.
      if (localStorage.getItem(fixtureSentinelKey) === 'installed') return

      // The test starts in a fresh browser context. Preserve preferences
      // initialized by the shared browser fixture, such as the weather choice.
      localStorage.setItem(
        profilesStorageKey,
        JSON.stringify({
          activeProfileId: profileId,
          isGuest: false,
          profiles: [
            {
              avatar: '🧑',
              createdAt: '2026-07-21T00:00:00.000Z',
              id: profileId,
              name: profileName,
            },
          ],
        })
      )
      localStorage.setItem(
        settingsStorageKey,
        JSON.stringify({
          audio: { musicOn: false, sfxOn: false },
          gameUX: { animations: false },
          sim: {
            enableFavoritePlayer: true,
            enableTwists: true,
            favoritePlayerAwardAmount: 25000,
            publicMode: true,
          },
        })
      )
      localStorage.setItem(fixtureSentinelKey, 'installed')
      localStorage.setItem(`bbmobilenew_season_tutorial_v1:${profileId}`, 'done')
    },
    {
      fixtureSentinelKey: FIXTURE_SENTINEL_KEY,
      profileId: PROFILE_ID,
      profileName: PROFILE_NAME,
      profilesStorageKey: PROFILES_STORAGE_KEY,
      settingsStorageKey: SETTINGS_STORAGE_KEY,
    }
  )
}

async function readPersistedRun(page: Page): Promise<PersistedRunFacts> {
  const raw = await readDurableItem(page, CLASSIC_RUN_KEY)
  if (!raw) throw new Error('profile-scoped Classic finale snapshot is missing')

  const snapshot = JSON.parse(raw) as {
    finale?: { runnerUpId?: string | null; winnerId?: string | null }
    game?: {
      favoritePlayer?: { winnerId?: string | null } | null
      history?: Array<{
        data?: { awardAmount?: number; winnerId?: string }
        type?: string
      }>
      seasonFinale?: { phase?: string } | null
    }
  }
  if (!snapshot.game) throw new Error('Classic finale snapshot is incomplete')

  return {
    awardEvents: (snapshot.game.history ?? [])
      .filter((event) => event.type === 'favoritePlayer:award')
      .map((event) => ({
        awardAmount: event.data?.awardAmount,
        winnerId: event.data?.winnerId,
      })),
    favoriteWinnerId: snapshot.game.favoritePlayer?.winnerId ?? null,
    finaleRunnerUpId: snapshot.finale?.runnerUpId ?? null,
    finaleWinnerId: snapshot.finale?.winnerId ?? null,
    seasonFinalePhase: snapshot.game.seasonFinale?.phase ?? null,
  }
}

async function readArchive(page: Page): Promise<{
  archiveCount: number
  classicRunPresent: boolean
  legacySavePresent: boolean
  seasonId: string | null
  summaries: ArchiveSummary[]
}> {
  const [archiveRaw, classicRunRaw, legacySaveRaw] = await Promise.all([
    readDurableItem(page, ARCHIVE_KEY),
    readDurableItem(page, CLASSIC_RUN_KEY),
    readDurableItem(page, LEGACY_SAVED_STATE_KEY),
  ])
  const archives = archiveRaw
    ? (JSON.parse(archiveRaw) as Array<{
        playerSummaries?: ArchiveSummary[]
        seasonId?: string
      }>)
    : []

  return {
    archiveCount: archives.length,
    classicRunPresent: classicRunRaw != null,
    legacySavePresent: legacySaveRaw != null,
    seasonId: archives[0]?.seasonId ?? null,
    summaries: archives[0]?.playerSummaries ?? [],
  }
}

/** Open the debug panel by clicking the FAB toggle (if not already open). */
async function openDebugPanel(page: Page): Promise<void> {
  const fab = page.getByRole('button', { name: 'Toggle Debug Panel' })
  await expect(fab).toBeVisible({ timeout: 10_000 })
  const panel = page.getByRole('complementary', { name: 'Debug Panel' })
  if (!(await panel.isVisible())) {
    await fab.click()
  }
  await expect(panel).toBeVisible({ timeout: 5_000 })
}

async function configureValidFinaleRoster(page: Page): Promise<FixtureRoster> {
  const statusSelect = page.getByRole('combobox', { name: 'Player Hub Status' })
  const players = await statusSelect.locator('option').evaluateAll((options) =>
    options.slice(1).map((option) => ({
      id: (option as HTMLOptionElement).value,
      name: option.textContent?.replace(/\s+\([^)]*\)$/, '').trim() ?? '',
    }))
  )

  expect(players.length).toBeGreaterThanOrEqual(9)
  const finalists = players.slice(0, 2)
  const jurors = players.slice(2, 9)
  const preJury = players.slice(9)

  for (const juror of jurors) {
    await statusSelect.selectOption(juror.id)
    await page.getByRole('button', { name: 'Set Tribunal' }).click()
  }
  for (const evictee of preJury) {
    await statusSelect.selectOption(evictee.id)
    await page.getByRole('button', { name: 'Set Pre-jury Eliminated' }).click()
  }

  return { finalists, jurors, preJury }
}

async function waitForHome(page: Page): Promise<void> {
  const mainMenu = page.getByRole('navigation', { name: 'Main menu' })
  await expect(mainMenu).toBeVisible({ timeout: 30_000 })
  await closeDebugPanelIfOpen(page)

  await dismissPermissionPromptIfPresent(page)

  await expect(mainMenu.getByRole('button', { name: 'Play', exact: true })).toBeEnabled()
}

async function resumeClassicRun(page: Page): Promise<void> {
  await page
    .getByRole('navigation', { name: 'Main menu' })
    .getByRole('button', { name: 'Play', exact: true })
    .click()

  const playMenu = page.getByRole('navigation', { name: 'Play menu' })
  const continueLast = playMenu.getByRole('button', { name: 'Continue Last' })
  await expect(continueLast).toBeVisible()
  await continueLast.click()
}

function eventCount(state: Awaited<ReturnType<typeof readAppState>>, eventType: string): number {
  return (state.game.history ?? []).filter((event) => event.type === eventType).length
}

test.describe('Finale / Jury flow @release', () => {
  test.setTimeout(300_000)

  test('completes a valid finale, reward, recap, and archive exactly once @core-journey @persistence @economy', async ({
    page,
  }) => {
    await installDeterministicFinaleFixture(page)
    await page.goto('./?debug=1', { waitUntil: 'domcontentloaded' })
    await waitForHome(page)
    await page
      .getByRole('navigation', { name: 'Main menu' })
      .getByRole('button', { name: 'Play', exact: true })
      .click()
    await page
      .getByRole('navigation', { name: 'Play menu' })
      .getByRole('button', { name: 'Classic', exact: true })
      .click()
    await skipHouseWelcome(page)
    await expect(page.getByRole('region', { name: 'Game action zone' })).toBeVisible({
      timeout: 60_000,
    })
    await expect(page.getByRole('navigation', { name: 'Main navigation' })).toBeVisible()

    // Check the launch state before Skip tour advances the season and its RNG.
    const initialState = await readAppState(page)
    expect(initialState.game.seed).toBe(E2E_NEW_SEASON_FIXTURE.seasonSeed)
    expect(initialState.profiles).toMatchObject({ activeProfileId: PROFILE_ID, isGuest: false })
    expect(initialState.profiles.profiles).toContainEqual(
      expect.objectContaining({ id: PROFILE_ID, name: PROFILE_NAME })
    )

    await skipOpeningTour(page)
    await openDebugPanel(page)
    const roster = await configureValidFinaleRoster(page)
    const fixtureState = await readAppState(page)
    expect(
      fixtureState.game.players
        .filter((player) => player.status !== 'jury' && player.status !== 'evicted')
        .map((player) => player.id)
        .sort()
    ).toEqual(roster.finalists.map((player) => player.id).sort())
    expect(
      fixtureState.game.players
        .filter((player) => player.status === 'jury')
        .map((player) => player.id)
        .sort()
    ).toEqual(roster.jurors.map((player) => player.id).sort())
    expect(
      fixtureState.game.players
        .filter((player) => player.status === 'evicted')
        .map((player) => player.id)
        .sort()
    ).toEqual(roster.preJury.map((player) => player.id).sort())

    await page.getByRole('button', { name: '→ Force Tribunal' }).click()
    await closeDebugPanelIfOpen(page)

    const tribunal = page.getByRole('dialog', { name: 'Tribunal Finale' })
    await expect(tribunal).toBeVisible({ timeout: 10_000 })
    const beginTribunal = tribunal.getByRole('button', { name: /Begin Tribunal/ })
    await expect(beginTribunal).toBeEnabled()
    await beginTribunal.click()
    await expect(beginTribunal).toBeHidden()
    await expect
      .poll(async () => (await readAppState(page)).finale.revealedCount, { timeout: 30_000 })
      .toBeGreaterThan(0)
    await expect
      .poll(async () => {
        const state = await readAppState(page)
        return state.finale.jurorIds.filter((id) => id !== '__public__').sort()
      })
      .toEqual(expect.arrayContaining(roster.jurors.map((player) => player.id).sort()))
    const tribunalState = await readAppState(page)
    expect([...tribunalState.finale.finalistIds].sort()).toEqual(
      roster.finalists.map((player) => player.id).sort()
    )
    expect(
      tribunalState.finale.jurorIds
        .filter((id) => id !== '__public__')
        .every((id) => [...roster.jurors, ...roster.preJury].some((player) => player.id === id))
    ).toBe(true)

    const recap = page.getByRole('dialog', { name: 'Season recap archive' })
    await expect(recap).toBeVisible({ timeout: 10_000 })
    // The opening advances automatically; it may already be showing its slides
    // or the chapter hub after the tribunal assertions above.
    await recap
      .getByRole('button', { name: 'Skip opening', exact: true })
      .evaluateAll((buttons) => (buttons[0] as HTMLButtonElement | undefined)?.click())
    await expect(recap.getByRole('heading', { name: 'Choose the next chapter.' })).toBeVisible({
      timeout: 10_000,
    })
    await recap.getByRole('button', { name: 'Exit season recap', exact: true }).click()
    await expect(recap).toBeHidden()

    await expect(tribunal).toBeVisible({ timeout: 10_000 })
    await expect(tribunal.getByText(/The first finalist to reach \d+ votes wins/)).toBeVisible()
    await expect(tribunal.getByText(/^1 \/ \d+ votes revealed$/)).toBeVisible({ timeout: 12_000 })
    await tribunal
      .getByRole('button', { name: /Skip All/ })
      .evaluate((button) => (button as HTMLButtonElement).click())
    await expect(tribunal.getByText('Final tally')).toBeVisible()

    const resolvedFinale = await readAppState(page)
    const winnerId = resolvedFinale.finale.winnerId
    const runnerUpId = resolvedFinale.finale.runnerUpId
    expect(winnerId).not.toBeNull()
    expect(runnerUpId).not.toBeNull()
    expect(winnerId).not.toBe(runnerUpId)
    expect(roster.finalists.map((player) => player.id)).toContain(winnerId)
    expect(roster.finalists.map((player) => player.id)).toContain(runnerUpId)

    const winnerReveal = page.getByRole('dialog', { name: /Season \d+ champion coronation/ })
    await expect(winnerReveal).toBeVisible({ timeout: 10_000 })
    const persistedWinner = await readAppState(page)
    const winner = persistedWinner.game.players.find((player) => player.id === winnerId)
    const runnerUp = persistedWinner.game.players.find((player) => player.id === runnerUpId)
    if (!winner || !runnerUp) throw new Error('resolved finalists are absent from the game roster')

    expect(persistedWinner.game.players.filter((player) => player.isWinner)).toHaveLength(1)
    expect(persistedWinner.game.players.filter((player) => player.finalRank === 1)).toHaveLength(1)
    expect(persistedWinner.game.players.filter((player) => player.finalRank === 2)).toHaveLength(1)
    expect(winner.isWinner).toBe(true)
    expect(winner.finalRank).toBe(1)
    expect(runnerUp.finalRank).toBe(2)
    await expect(winnerReveal).toContainText(winner.name)

    await dismissPermissionPromptIfPresent(page)
    await winnerReveal.getByRole('button', { name: 'Continue to winner interview' }).click()
    const interview = page.getByRole('dialog', { name: 'Winner interview' })
    await expect(interview).toBeVisible()
    await interview.getByRole('button', { name: 'Skip to end' }).click()

    const favoriteSetup = page.getByRole('dialog', { name: 'Public favorite setup' })
    await expect(favoriteSetup).toBeVisible()
    await page.evaluate(() => {
      window.location.hash = '/game?debug=1'
    })
    await expect(page).toHaveURL(/#\/game\?debug=1$/)
    await expect(favoriteSetup).toBeVisible()
    await favoriteSetup.getByRole('button', { name: 'Skip to end' }).click()

    const favoriteVote = page.getByRole('dialog', {
      name: "Public's Favorite Player overlay",
    })
    await expect(favoriteVote).toBeVisible({ timeout: 15_000 })
    await favoriteVote.getByRole('button', { name: /Lock/ }).click()
    const favoriteFastForward = favoriteVote.getByRole('button', {
      name: 'Fast forward public favorite vote',
    })
    if (await favoriteFastForward.isVisible()) {
      await favoriteFastForward.click()
    }
    const favoriteVoteButtons = favoriteVote.getByRole('button', { name: /Vote for/ })
    if ((await favoriteVoteButtons.count()) > 0) {
      await favoriteVoteButtons.first().click()
    }
    const favoriteContinue = favoriteVote.getByRole('button', { name: /Continue/ })
    await expect(favoriteContinue).toBeVisible({ timeout: 30_000 })
    await favoriteContinue.click()

    const goodbye = page.getByRole('dialog', { name: 'Final goodbye sequence' })
    await expect(goodbye).toBeVisible({ timeout: 10_000 })
    const rewardedState = await readAppState(page)
    const favoriteWinnerId = rewardedState.game.favoritePlayer?.winnerId ?? null
    expect(favoriteWinnerId).not.toBeNull()
    expect(rewardedState.game.favoritePlayer?.active).toBe(false)
    expect(eventCount(rewardedState, 'favoritePlayer:start')).toBe(1)
    expect(eventCount(rewardedState, 'favoritePlayer:winner')).toBe(1)
    expect(eventCount(rewardedState, 'favoritePlayer:award')).toBe(1)

    const persistedBeforeReload = await readPersistedRun(page)
    expect(persistedBeforeReload).toEqual({
      awardEvents: [{ awardAmount: 25000, winnerId: favoriteWinnerId }],
      favoriteWinnerId,
      finaleRunnerUpId: runnerUpId,
      finaleWinnerId: winnerId,
      seasonFinalePhase: 'goodbyeSequence',
    })

    await page.reload()
    await waitForHome(page)
    expect(await readPersistedRun(page)).toEqual(persistedBeforeReload)

    await resumeClassicRun(page)
    const resumedGoodbye = page.getByRole('dialog', { name: 'Final goodbye sequence' })
    await expect(resumedGoodbye).toBeVisible({ timeout: 10_000 })
    const resumedState = await readAppState(page)
    expect(eventCount(resumedState, 'favoritePlayer:award')).toBe(1)
    expect(resumedState.game.favoritePlayer?.winnerId).toBe(favoriteWinnerId)
    await expect(page.getByRole('dialog', { name: 'Season recap cinematic' })).toBeHidden()
    await expect(favoriteVote).toBeHidden()

    await resumedGoodbye.getByRole('button', { name: 'Skip to end' }).click()
    await expect(page.getByLabel('Credits cinematic', { exact: true })).toBeVisible({
      timeout: 10_000,
    })
    await page.getByRole('button', { name: 'Skip credits' }).click()
    await expect(page).toHaveURL(/#\/game-over$/, { timeout: 5_000 })
    await expect(page.getByRole('heading', { name: 'Season Complete' })).toBeVisible()

    await expect(page.getByText('Season champion', { exact: true })).toBeVisible()
    await expect(page.getByText(winner.name, { exact: true }).first()).toBeVisible()
    await expect(page.getByText('Runner-up', { exact: true }).first()).toBeVisible()
    await expect(page.getByText(runnerUp.name, { exact: true }).first()).toBeVisible()

    const completedState = await readAppState(page)
    expect(completedState.game.seasonFinale?.phase).toBe('seasonComplete')
    expect(eventCount(completedState, 'favoritePlayer:award')).toBe(1)

    await page.getByRole('main').getByRole('button', { name: 'Home', exact: true }).click()
    await waitForHome(page)
    const archived = await readArchive(page)
    expect(archived.archiveCount).toBe(1)
    expect(archived.seasonId).toBeTruthy()
    expect(archived.classicRunPresent).toBe(false)
    expect(archived.legacySavePresent).toBe(false)
    expect(archived.summaries.filter((summary) => summary.finalPlacement === 1)).toEqual([
      expect.objectContaining({ playerId: winnerId }),
    ])
    expect(archived.summaries.filter((summary) => summary.finalPlacement === 2)).toEqual([
      expect.objectContaining({ playerId: runnerUpId }),
    ])
    expect(archived.summaries.filter((summary) => summary.wonPublicFavorite)).toEqual([
      expect.objectContaining({ playerId: favoriteWinnerId }),
    ])
    for (const juror of roster.jurors) {
      expect(archived.summaries).toContainEqual(
        expect.objectContaining({ madeJury: true, playerId: juror.id })
      )
    }
    for (const preJuror of roster.preJury) {
      expect(archived.summaries).toContainEqual(
        expect.objectContaining({ madeJury: false, playerId: preJuror.id })
      )
    }
  })
})

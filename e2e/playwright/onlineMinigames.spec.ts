import { readFile } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { test, expect, type Page } from '@playwright/test'
import type { OnlineMinigame } from '../../src/content/onlineMinigameCatalog'

const catalog = JSON.parse(readFileSync('content/online-minigames.json', 'utf8')) as {
  schemaVersion: number
  onlineChance: number
  games: Array<Omit<OnlineMinigame, 'revision' | 'bytes'> & { maxPlayers: number }>
}

const base = 'https://georgi-cole.github.io/bbmobilenew/content/'
const digest = (body: Buffer) => ({
  revision: createHash('sha256').update(body).digest('hex'),
  bytes: body.length,
})

async function servePublishedGames(page: Page, fixture?: Buffer) {
  const files = new Map<string, Buffer>()
  const games = await Promise.all(
    catalog.games.map(async (game) => {
      const body = fixture ?? (await readFile(`content/online-minigames/${game.id}/index.html`))
      const asset = digest(body)
      files.set(`online-minigames/games/${asset.revision}.txt`, body)
      return { ...game, ...asset }
    })
  )
  const body = Buffer.from(JSON.stringify({ ...catalog, games }))
  const asset = digest(body)
  files.set(`online-minigames/${asset.revision}.json`, body)
  files.set(
    'manifest.json',
    Buffer.from(JSON.stringify({ schemaVersion: 1, entries: { 'online-minigames': asset } }))
  )
  await page.route(`${base}**`, async (route) => {
    const file = files.get(route.request().url().slice(base.length))
    await route.fulfill({
      status: file ? 200 : 404,
      headers: { 'access-control-allow-origin': '*' },
      contentType: route.request().url().endsWith('.json') ? 'application/json' : 'text/plain',
      body: file ?? 'Not found',
    })
  })
}

async function openGame(page: Page, id: string, title: string, players: number) {
  await page.goto(
    `./#/minigame-lab?game=online:${id}&players=${players}&skipRules=1&skipCountdown=1&showLab=1`,
    { waitUntil: 'commit' }
  )
  await expect(page.getByTestId('minigame-lab-selected-title')).toHaveText(title, {
    timeout: 60000,
  })
  await page.addStyleTag({
    content:
      '.minigame-lab__panel,.dbg-fab{visibility:hidden!important;pointer-events:none!important}',
  })
  return page.getByRole('dialog', { name: `${title} minigame` })
}

test.describe('GitHub minigames through the real host', () => {
  test.describe.configure({ timeout: 120000 })
  for (const game of catalog.games) {
    test(`${game.title} loads the published bytes and exposes playable controls on a narrow handset`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: 320, height: 568 })
      const failures: string[] = []
      page.on('pageerror', (error) => failures.push(error.message))
      await servePublishedGames(page)
      const host = await openGame(page, game.id, game.title, game.maxPlayers)
      const frame = page.frameLocator(`iframe[title="${game.title}"]`)
      await expect(host.locator('iframe')).toBeVisible({ timeout: 30000 })
      const control =
        game.id === 'splashback'
          ? frame.getByRole('button', { name: 'Splash left' })
          : game.id === 'glass-bloom'
            ? frame.locator('#choices button').first()
            : frame.locator('#decision button').first()
      await expect(control).toBeVisible({ timeout: 20000 })
      const box = await control.boundingBox()
      expect(box?.width).toBeGreaterThanOrEqual(44)
      expect(box?.height).toBeGreaterThanOrEqual(44)
      await control.click()
      await page.getByRole('button', { name: 'Open minigame menu' }).click()
      await page.getByRole('menuitem', { name: /Leave competition/i }).click()
      await page.getByRole('button', { name: 'Exit with 0' }).click()
      await expect(host.locator('iframe')).toHaveCount(0)
      await expect(host.getByRole('heading', { name: 'Exited early' })).toBeVisible()
      await host.getByRole('button', { name: /Continue/ }).click()
      await expect(page.getByTestId('minigame-lab-completion-count')).toHaveText('1')
      expect(failures).toEqual([])
    })
  }

  test('the sandbox receipt drives score, winner, all places and a single continue', async ({
    page,
  }) => {
    const fixture = Buffer.from(`<!doctype html><script>
      addEventListener('message', e => {
        if(e.source!==parent || e.data.type!=='big-eye:minigame:start')return;
        const data=e.data;
        const results=data.participants.map((p,i)=>({id:p.id,score:i,tiebreaker:0,roundScores:[i,0,0,0,0,0,0,0,0]}));
        parent.postMessage({type:'big-eye:minigame:complete',results},'*');
        parent.postMessage({type:'big-eye:minigame:complete',results},'*');
      });
      parent.postMessage({type:'big-eye:minigame:ready'},'*');
    </script>`)
    await servePublishedGames(page, fixture)
    const host = await openGame(page, 'glass-bloom', 'Glass Bloom', 4)
    await expect(host.locator('.minigame-host-results-winner')).toContainText('AI 3 wins')
    await expect(host.locator('.minigame-host-leaderboard-entry')).toHaveCount(4)
    await expect(host.locator('.minigame-host-leaderboard-entry').first()).toContainText(
      'Points: 3'
    )
    await expect(host.locator('.minigame-host-leaderboard-entry').last()).toContainText('You')
    await host.getByRole('button', { name: /Continue/ }).evaluate((el) => {
      ;(el as HTMLButtonElement).click()
      ;(el as HTMLButtonElement).click()
    })
    await expect(page.getByTestId('minigame-lab-completion-count')).toHaveText('1')
    await expect(page.getByTestId('minigame-lab-last-result')).toContainText(
      'authoritative winner player-4 (0)'
    )
  })
})

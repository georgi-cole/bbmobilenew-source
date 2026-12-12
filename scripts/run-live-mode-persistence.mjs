import assert from 'node:assert/strict'
import { fork } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'vite'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
if (args.length && (args.length !== 2 || args[0] !== '--output' || !args[1])) {
  throw new Error('Usage: node scripts/run-live-mode-persistence.mjs [--output path.json]')
}
const temporaryDirectory = await mkdtemp(join(tmpdir(), 'big-eye-live-persistence-'))
const workers = []
let activeStore

function waitForMessage(worker, type) {
  return new Promise((resolveMessage, reject) => {
    const timer = setTimeout(
      () => finish(new Error(`LIVE worker timed out waiting for ${type}`)),
      15_000
    )
    const onMessage = (message) => {
      if (message?.type === 'error') finish(new Error(message.error))
      else if (message?.type === type) finish(null, message)
    }
    const onError = (error) => finish(error)
    const onExit = (code) => finish(new Error(`LIVE worker exited before ${type} (${code})`))
    function finish(error, message) {
      clearTimeout(timer)
      worker.off('message', onMessage)
      worker.off('error', onError)
      worker.off('exit', onExit)
      if (error) reject(error)
      else resolveMessage(message)
    }
    worker.on('message', onMessage)
    worker.once('error', onError)
    worker.once('exit', onExit)
  })
}

async function race(operations) {
  // Both independent processes have opened the same file and reached ready.
  const replies = workers.map((worker) => waitForMessage(worker, 'result'))
  workers.forEach((worker, index) => worker.send(operations[index]))
  return (await Promise.all(replies)).map((reply) => reply.result)
}

try {
  const bundleDirectory = join(temporaryDirectory, 'bundle')
  await build({
    root,
    configFile: false,
    envFile: false,
    publicDir: false,
    logLevel: 'error',
    ssr: { noExternal: true },
    build: {
      ssr: resolve(root, 'server/live/persistenceSpike.ts'),
      outDir: bundleDirectory,
      emptyOutDir: true,
      target: 'es2022',
      rollupOptions: { output: { entryFileNames: 'persistence.mjs' } },
    },
  })
  const bundleUrl = pathToFileURL(join(bundleDirectory, 'persistence.mjs')).href
  const api = await import(bundleUrl)
  const databasePath = join(temporaryDirectory, 'seasons.sqlite')
  activeStore = new api.SqliteLiveStore(databasePath)
  const authority = api.createLiveAuthorityFixture()
  const seasonId = authority.seasonId
  const ownerAccountId = authority.ownerAccountId
  const access = { authenticatedAccountId: ownerAccountId, enabledForAccount: true }
  assert.equal(
    activeStore.create(api.createLiveStoredSeason(authority, ['lia', 'rae', 'finn'])),
    true
  )
  activeStore.close()
  activeStore = undefined

  const workerPath = join(temporaryDirectory, 'worker.mjs')
  await writeFile(
    workerPath,
    `
import { SqliteLiveStore, LiveSeasonService } from ${JSON.stringify(bundleUrl)}
const store = new SqliteLiveStore(process.argv[2])
const service = new LiveSeasonService(store)
process.on('message', (message) => {
  try {
    const { seasonId, ownerAccountId, access, input } = message
    const result = message.type === 'act'
      ? service.act(seasonId, access, input)
      : message.type === 'close'
        ? service.closeWindow(seasonId, access, input)
        : service.reserveProviderWork(seasonId, ownerAccountId, input)
    process.send({ type: 'result', result })
  } catch (error) {
    process.send({ type: 'error', error: error.message })
  }
})
process.on('disconnect', () => { store.close(); process.exit(0) })
process.send({ type: 'ready' })
`
  )
  for (let index = 0; index < 2; index += 1) {
    workers.push(
      fork(workerPath, [databasePath], { stdio: ['ignore', 'ignore', 'inherit', 'ipc'] })
    )
  }
  await Promise.all(workers.map((worker) => waitForMessage(worker, 'ready')))
  const command = {
    requestId: 'promise-1',
    expectedRevision: 0,
    actionId: 'protect',
    targetId: 'lia',
  }
  const repeated = await race(
    workers.map(() => ({ type: 'act', seasonId, access, input: command }))
  )
  assert.deepEqual(repeated.map((result) => result.status).sort(), ['applied', 'replayed'])
  assert.deepEqual(repeated[0].receipt, repeated[1].receipt)

  const conflicts = await race(
    workers.map((_, index) => ({
      type: 'act',
      seasonId,
      access,
      input: {
        requestId: `competing-${index}`,
        expectedRevision: 1,
        actionId: 'compliment',
        targetId: index ? 'finn' : 'rae',
      },
    }))
  )
  assert.equal(conflicts.filter((result) => result.status === 'applied').length, 1)
  assert.equal(conflicts.filter((result) => result.reason === 'stale_revision').length, 1)

  const budgets = await race(
    workers.map((_, index) => ({
      type: 'reserve',
      seasonId,
      ownerAccountId,
      input: { requestId: `chat:${index}`, purpose: 'chat', maxCostMicroEur: 200_000 },
    }))
  )
  assert.equal(
    budgets.filter((result) => result.status === 'reserved' && result.canDispatch).length,
    1
  )
  assert.equal(
    budgets.filter((result) => result.reason === 'pool_limit' && !result.canDispatch).length,
    1
  )
  const admittedId = budgets.find((result) => result.status === 'reserved').reservation.request
    .requestId

  activeStore = new api.SqliteLiveStore(databasePath)
  const service = new api.LiveSeasonService(activeStore)
  const beforeClose = activeStore.readForOwner(seasonId, ownerAccountId)
  assert.equal(beforeClose.authority.revision, 2)
  assert.equal(Object.keys(beforeClose.authority.domain.promises).length, 1)
  assert.equal(api.summarizeLiveBudget(beforeClose.budget).total.committedMicroEur, 200_000)
  assert.equal(
    service.markProviderWorkUncertain(seasonId, ownerAccountId, admittedId).status,
    'updated'
  )

  const closeInput = { requestId: 'close-1', expectedRevision: 2 }
  const closures = await race(
    workers.map(() => ({ type: 'close', seasonId, access, input: closeInput }))
  )
  assert.deepEqual(closures.map((result) => result.status).sort(), ['applied', 'replayed'])
  activeStore.close()
  activeStore = undefined

  await Promise.all(
    workers.map(
      (worker) =>
        new Promise((resolveExit, reject) => {
          worker.once('exit', (code) =>
            code === 0 ? resolveExit() : reject(new Error(`Worker exit ${code}`))
          )
          worker.disconnect()
        })
    )
  )
  workers.length = 0
  activeStore = new api.SqliteLiveStore(databasePath)
  const restarted = new api.LiveSeasonService(activeStore)
  const restored = activeStore.readForOwner(seasonId, ownerAccountId)
  assert.equal(restored.socialWindow.status, 'CLOSED')
  assert.equal(restored.authority.context.phase, 'social_1')
  assert.deepEqual(restored.authority.domain, beforeClose.authority.domain)
  assert.deepEqual(restored.authority.simulation, beforeClose.authority.simulation)
  assert.equal(api.summarizeLiveBudget(restored.budget).total.uncertainMicroEur, 200_000)
  assert.equal(restarted.closeWindow(seasonId, access, closeInput).status, 'replayed')
  assert.equal(restarted.act(seasonId, access, command).status, 'replayed')
  assert.equal(
    restarted.act(seasonId, access, { ...command, requestId: 'too-late', expectedRevision: 3 })
      .reason,
    'closed_window'
  )
  assert.equal(
    restarted.reserveProviderWork(seasonId, ownerAccountId, {
      requestId: admittedId,
      purpose: 'chat',
      maxCostMicroEur: 200_000,
    }).canDispatch,
    false
  )
  assert.equal(
    restarted.settleProviderWork(seasonId, ownerAccountId, {
      requestId: admittedId,
      actualCostMicroEur: 150_000,
      outcome: 'failed',
    }).status,
    'updated'
  )

  const report = {
    scope: 'isolated SQLite social-window experiment; synthetic usage, no provider calls',
    runtime: process.version,
    independentProcesses: 2,
    repeatedAction: 'one applied, one replayed; one shared receipt',
    competingActions: 'one applied, one stale revision',
    competingBudgetReservations: 'one admitted, one denied; EUR 0.20 retained',
    closedWindow: 'one committed closure and replay; phase remains social_1',
    handoff: 'nominations requires the full game adapter',
    restart: 'promises, relationships, RNG, receipts, closure and uncertain costs preserved',
    reconciliationAfterClosure: 'synthetic EUR 0.15 failed-call charge recorded',
    gameplayRevision: restored.authority.revision,
    weekendsEnabled: false,
  }
  const text = `${JSON.stringify(report, null, 2)}\n`
  if (args.length) {
    const path = resolve(root, args[1])
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, text)
  }
  process.stdout.write(text)
} finally {
  for (const worker of workers) worker.kill()
  activeStore?.close()
  await rm(temporaryDirectory, { recursive: true, force: true })
}

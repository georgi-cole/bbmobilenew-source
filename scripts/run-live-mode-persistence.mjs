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

function appliedAndReplayed(results) {
  assert.deepEqual(results.map((result) => result.status).sort(), ['applied', 'replayed'])
  assert.deepEqual(results[0].receipt, results[1].receipt)
  assert.deepEqual(results[0].view, results[1].view)
  return results.find((result) => result.status === 'applied')
}

function appliedAndStale(results) {
  assert.equal(results.filter((result) => result.status === 'applied').length, 1)
  assert.equal(results.filter((result) => result.reason === 'stale_revision').length, 1)
  return results.findIndex((result) => result.status === 'applied')
}

function assertPrivateStateOmitted(response) {
  assert.doesNotMatch(
    JSON.stringify(response),
    /"(?:authority|gameplay|operations|domain|simulation|budget|seed|lohNominationPlan|decisionReasons|nominationWeights|initialNomineeIds|pawnIds|targetScore|relationships)"\s*:/
  )
}

function assertOfficialBlock(season, nomineeIds) {
  assert.equal(season.gameplay.phase, 'nomination_results')
  assert.equal(season.authority.context.phase, 'nomination_results')
  assert.equal(season.socialWindow.status, 'CLOSED')
  assert.equal(season.gameplay.awaitingNominations, false)
  assert.deepEqual(season.gameplay.nomineeIds, nomineeIds)
  assert.deepEqual(season.authority.context.atRiskActorIds, nomineeIds)
  assert.deepEqual(season.gameplay.currentWeekNominationRecord, {
    week: 1,
    lohId: season.gameplay.lohId,
    nomineeIds,
  })
  const ceremonies = season.authority.domain.events.filter(
    (event) => event.type === 'CEREMONY_NOMINATIONS_LOCKED'
  )
  assert.equal(ceremonies.length, 1)
  assert.equal(ceremonies[0].actorId, season.gameplay.lohId)
  assert.deepEqual(ceremonies[0].targetIds, nomineeIds)
  assert.equal(ceremonies[0].publicEligible, false)
  assert.equal(
    season.gameplay.broadcasts.filter((event) => event.templateId === 'nominations.locked').length,
    1
  )
  for (const player of season.gameplay.players) {
    assert.equal(player.stats.timesNominated, nomineeIds.includes(player.id) ? 1 : 0)
    assert.equal(player.status === 'nominated', nomineeIds.includes(player.id))
    assert.equal(
      season.authority.actors[player.id].roles.includes('nominated'),
      nomineeIds.includes(player.id)
    )
  }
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
  const aiFixture = api.createLiveNominationFixture({
    ownerAccountId,
    seasonId: 'live-persistence-ai',
  })
  const humanFixture = api.createLiveNominationFixture({
    ownerAccountId,
    seasonId: 'live-persistence-human',
    humanLoh: true,
  })
  const aiSeasonId = aiFixture.authority.seasonId
  const humanSeasonId = humanFixture.authority.seasonId
  for (const fixture of [aiFixture, humanFixture]) {
    assert.equal(fixture.authority.context.day, 1)
    assert.equal(fixture.gameplay.players.length, 8)
    assert.equal(fixture.gameplay.weekendsEnabledForSeason, false)
    assert.equal(
      activeStore.create(
        api.createLiveNominationSeason(
          fixture.authority,
          fixture.gameplay,
          fixture.gameplay.players.filter((player) => !player.isUser).map((player) => player.id)
        )
      ),
      true
    )
  }
  assert.ok(aiFixture.gameplay.lohNominationPlan)
  assert.equal(humanFixture.gameplay.lohNominationPlan, null)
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
    let result
    switch (message.type) {
      case 'act': result = service.act(seasonId, access, input); break
      case 'close': result = service.closeWindow(seasonId, access, input); break
      case 'advance': result = service.advance(seasonId, access, input); break
      case 'nominate': result = service.nominate(seasonId, access, input); break
      case 'reserve': result = service.reserveProviderWork(seasonId, ownerAccountId, input); break
      default: throw new Error('Unsupported LIVE worker operation')
    }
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

  const aiAction = {
    requestId: 'ai-social',
    expectedRevision: 0,
    actionId: 'compliment',
    targetId: 'rae',
  }
  const humanAction = {
    requestId: 'human-promise',
    expectedRevision: 0,
    actionId: 'protect',
    targetId: 'lia',
  }
  const [aiActionResult, humanActionResult] = await race([
    { type: 'act', seasonId: aiSeasonId, access, input: aiAction },
    { type: 'act', seasonId: humanSeasonId, access, input: humanAction },
  ])
  for (const result of [aiActionResult, humanActionResult]) {
    assert.equal(result.status, 'applied')
    assertPrivateStateOmitted(result)
  }
  const humanPromise = Object.values(
    activeStore.readForOwner(humanSeasonId, ownerAccountId).authority.domain.promises
  )[0]
  assert.equal(humanPromise.status, 'ACTIVE')
  const aiClose = { requestId: 'ai-close', expectedRevision: 1 }
  const humanClose = { requestId: 'human-close', expectedRevision: 1 }
  const [aiCloseResult, humanCloseResult] = await race([
    { type: 'close', seasonId: aiSeasonId, access, input: aiClose },
    { type: 'close', seasonId: humanSeasonId, access, input: humanClose },
  ])
  for (const result of [aiCloseResult, humanCloseResult]) {
    assert.equal(result.status, 'applied')
    assert.equal(result.view.phase, 'social_1')
    assert.equal(result.view.revision, 2)
  }
  const aiClosed = activeStore.readForOwner(aiSeasonId, ownerAccountId)
  const humanClosed = activeStore.readForOwner(humanSeasonId, ownerAccountId)

  const aiPrepare = { requestId: 'ai-prepare', expectedRevision: 2 }
  const aiPrepareResult = appliedAndReplayed(
    await race(
      workers.map(() => ({ type: 'advance', seasonId: aiSeasonId, access, input: aiPrepare }))
    )
  )
  assert.equal(aiPrepareResult.view.phase, 'nominations')
  assert.equal(aiPrepareResult.view.revision, 3)
  assert.deepEqual(aiPrepareResult.view.nominations.nomineeIds, [])
  assert.equal(aiPrepareResult.view.socialWindow.handoff, undefined)
  assertPrivateStateOmitted(aiPrepareResult)
  const aiPrepared = activeStore.readForOwner(aiSeasonId, ownerAccountId)
  assert.deepEqual(aiPrepared.gameplay.lohNominationPlan, aiFixture.gameplay.lohNominationPlan)
  assert.notEqual(aiPrepared.gameplay.seed, aiFixture.gameplay.seed)
  assert.deepEqual(aiPrepared.authority.simulation, aiClosed.authority.simulation)

  const aiResults = { requestId: 'ai-results', expectedRevision: 3 }
  const aiResultsResult = appliedAndReplayed(
    await race(
      workers.map(() => ({ type: 'advance', seasonId: aiSeasonId, access, input: aiResults }))
    )
  )
  const aiCompleted = activeStore.readForOwner(aiSeasonId, ownerAccountId)
  const aiNomineeIds = aiFixture.gameplay.lohNominationPlan.initialNomineeIds
  assertOfficialBlock(aiCompleted, aiNomineeIds)
  assert.deepEqual(aiResultsResult.view.nominations.nomineeIds, aiNomineeIds)
  assert.equal(aiCompleted.gameplay.lohNominationPlan.status, 'initial_block_set')
  assert.equal(aiCompleted.authority.revision, 4)
  assert.equal(aiCompleted.revision, 4)
  assert.notEqual(aiCompleted.gameplay.seed, aiPrepared.gameplay.seed)
  assert.deepEqual(aiCompleted.authority.simulation, aiClosed.authority.simulation)
  assertPrivateStateOmitted(aiResultsResult)

  // Distinct commands start at social_1: ignoring expectedRevision would incorrectly
  // apply both and skip straight through preparation to nomination_results.
  const humanPrepareCommands = workers.map((_, index) => ({
    requestId: `human-prepare-${index}`,
    expectedRevision: 2,
  }))
  const humanPreparations = await race(
    humanPrepareCommands.map((input) => ({
      type: 'advance',
      seasonId: humanSeasonId,
      access,
      input,
    }))
  )
  const humanPrepareWinner = appliedAndStale(humanPreparations)
  const humanPrepareResult = humanPreparations[humanPrepareWinner]
  assert.equal(humanPrepareResult.view.phase, 'nominations')
  assert.equal(humanPrepareResult.view.revision, 3)
  assert.equal(humanPrepareResult.view.nominations.awaitingYourNominations, false)
  assert.equal(
    activeStore.readForOwner(humanSeasonId, ownerAccountId).gameplay.phase,
    'nominations'
  )

  const humanDecision = { requestId: 'human-decision', expectedRevision: 3 }
  const humanDecisionResult = appliedAndReplayed(
    await race(
      workers.map(() => ({
        type: 'advance',
        seasonId: humanSeasonId,
        access,
        input: humanDecision,
      }))
    )
  )
  assert.equal(humanDecisionResult.view.phase, 'nomination_results')
  assert.equal(humanDecisionResult.view.nominations.awaitingYourNominations, true)
  assert.deepEqual(humanDecisionResult.view.nominations.nomineeIds, [])
  const humanAwaiting = activeStore.readForOwner(humanSeasonId, ownerAccountId)
  assert.equal(humanAwaiting.authority.revision, 4)
  assert.equal(
    humanAwaiting.authority.domain.events.filter(
      (event) => event.type === 'CEREMONY_NOMINATIONS_LOCKED'
    ).length,
    0
  )

  const humanNominateCommands = [
    { requestId: 'human-block-0', expectedRevision: 4, nomineeIds: ['rae', 'finn'] },
    { requestId: 'human-block-1', expectedRevision: 4, nomineeIds: ['mimi', 'aria'] },
  ]
  const humanCommits = await race(
    humanNominateCommands.map((input) => ({
      type: 'nominate',
      seasonId: humanSeasonId,
      access,
      input,
    }))
  )
  const humanCommitWinner = appliedAndStale(humanCommits)
  const humanCommitResult = humanCommits[humanCommitWinner]
  const humanNomineeIds = humanNominateCommands[humanCommitWinner].nomineeIds
  const humanCompleted = activeStore.readForOwner(humanSeasonId, ownerAccountId)
  assertOfficialBlock(humanCompleted, humanNomineeIds)
  assert.deepEqual(humanCommitResult.view.nominations.nomineeIds, humanNomineeIds)
  assert.equal(humanCompleted.authority.revision, 5)
  assert.equal(humanCompleted.revision, 5)
  assert.equal(humanCompleted.gameplay.seed, humanAwaiting.gameplay.seed)
  assert.deepEqual(humanCompleted.authority.simulation, humanClosed.authority.simulation)
  assert.equal(humanCompleted.authority.domain.promises[humanPromise.id].status, 'KEPT')
  assertPrivateStateOmitted(humanCommitResult)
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

  const nominationReplays = [
    {
      seasonId: aiSeasonId,
      snapshot: aiCompleted,
      commands: [
        ['act', aiAction, aiActionResult.receipt],
        ['closeWindow', aiClose, aiCloseResult.receipt],
        ['advance', aiPrepare, aiPrepareResult.receipt],
        ['advance', aiResults, aiResultsResult.receipt],
      ],
    },
    {
      seasonId: humanSeasonId,
      snapshot: humanCompleted,
      commands: [
        ['act', humanAction, humanActionResult.receipt],
        ['closeWindow', humanClose, humanCloseResult.receipt],
        ['advance', humanPrepareCommands[humanPrepareWinner], humanPrepareResult.receipt],
        ['advance', humanDecision, humanDecisionResult.receipt],
        ['nominate', humanNominateCommands[humanCommitWinner], humanCommitResult.receipt],
      ],
    },
  ]
  for (const scenario of nominationReplays) {
    assert.deepEqual(activeStore.readForOwner(scenario.seasonId, ownerAccountId), scenario.snapshot)
    const read = restarted.read(scenario.seasonId, access)
    assert.equal(read.status, 'ok')
    assert.equal(read.view.phase, 'nomination_results')
    assert.equal(read.view.socialWindow.handoff, undefined)
    assertPrivateStateOmitted(read)
    for (const [operation, input, receipt] of scenario.commands) {
      const replay = restarted[operation](scenario.seasonId, access, input)
      assert.equal(replay.status, 'replayed')
      assert.deepEqual(replay.receipt, receipt)
      assert.deepEqual(replay.view, read.view)
      assertPrivateStateOmitted(replay)
    }
    assert.deepEqual(activeStore.readForOwner(scenario.seasonId, ownerAccountId), scenario.snapshot)
    assert.equal(api.summarizeLiveBudget(scenario.snapshot.budget).total.committedMicroEur, 0)
  }
  assert.equal(
    restarted.advance(humanSeasonId, access, humanPrepareCommands[1 - humanPrepareWinner]).reason,
    'stale_revision'
  )
  assert.equal(
    restarted.nominate(humanSeasonId, access, humanNominateCommands[1 - humanCommitWinner]).reason,
    'stale_revision'
  )
  assert.deepEqual(activeStore.readForOwner(humanSeasonId, ownerAccountId), humanCompleted)

  const report = {
    scope:
      'isolated SQLite process/restart experiment; v1 social window and v2 canonical Day 1 nominations; no provider calls or complete gameplay route',
    runtime: process.version,
    independentProcesses: 2,
    repeatedAction: 'one applied, one replayed; one shared receipt',
    competingActions: 'one applied, one stale revision',
    competingBudgetReservations: 'one admitted, one denied; EUR 0.20 retained',
    closedWindow: 'v1: one committed closure and replay; phase remains social_1',
    handoff:
      'v1 retains adapter-required handoff; v2 runs the restricted canonical nomination adapter',
    restart: 'promises, relationships, RNG, receipts, closure and uncertain costs preserved',
    reconciliationAfterClosure: 'synthetic EUR 0.15 failed-call charge recorded',
    gameplayRevision: restored.authority.revision,
    weekendsEnabled: false,
    canonicalNominations: {
      scope:
        'fresh CLASSIC/REALITY, Day 1, eight actors per season, incoming/drama schedulers paused',
      repeatedAdvance: 'one applied, one replayed at preparation and result; one shared receipt',
      competingAdvance: 'distinct same-revision commands: one applied, one stale; no skipped phase',
      aiResult:
        'persisted opening plan honored; one official ceremony; nomination stats increment once',
      humanChoice: 'two competing legal blocks: one applied, one stale; no extra game RNG draw',
      humanPromise: 'real protection promise resolved as kept by the official ceremony',
      restart:
        'exact AI and human snapshots restored; old action, close, advance and nominee receipts replay',
      privacy:
        'current public projections omit private plans, scores, relationships, weights and RNG',
      gameplayRevisions: {
        ai: aiCompleted.authority.revision,
        human: humanCompleted.authority.revision,
      },
      providerCommittedMicroEur: 0,
    },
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

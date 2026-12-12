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
    /"(?:authority|gameplay|operations|domain|simulation|budget|seed|lohNominationPlan|lohSafetyAdvice|openingEnergySpend|closedWindows|tournament|decisionReasons|nominationWeights|initialNomineeIds|pawnIds|targetScore|relationships|votes|voteResults|ballots|safetyCheckpoint|votingCheckpoint|dayEndDomain|day1ActionEvidence|weekStartRelSnapshot|exitRecord)"\s*:/
  )
}

async function racedSafetyOperation(scenario, type, payload = {}, distinct = false) {
  const methods = {
    act: 'act',
    close: 'closeWindow',
    advance: 'advance',
    nominate: 'nominate',
    begin_safety: 'beginSafety',
    competition: 'competition',
    safety_decision: 'safetyDecision',
    begin_voting: 'beginVoting',
    vote: 'vote',
    confirm_eviction: 'confirmEviction',
    begin_day_cycle: 'beginDayCycle',
  }
  const different = distinct || Array.isArray(payload)
  const expectedRevision = scenario.view.revision
  const requestId = `${scenario.prefix}-${type}-${scenario.sequence++}`
  const commands = workers.map((_, index) => ({
    ...(Array.isArray(payload) ? payload[index] : payload),
    requestId: different ? `${requestId}-${index}` : requestId,
    expectedRevision,
  }))
  const results = await race(
    commands.map((input) => ({ type, seasonId: scenario.seasonId, access: scenario.access, input }))
  )
  const winner = different ? appliedAndStale(results) : 0
  const result = different ? results[winner] : appliedAndReplayed(results)
  assert.equal(result.view.revision, expectedRevision + 1)
  assertPrivateStateOmitted(result)
  scenario.view = result.view
  scenario.history.push({
    operation: methods[type],
    input: commands[winner],
    receipt: result.receipt,
  })
  if (different)
    scenario.staleCommands.push({ operation: methods[type], input: commands[1 - winner] })
  return result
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
  const safetyFixtures = [
    api.createLiveNominationFixture({
      ownerAccountId,
      seasonId: 'live-persistence-safety-holder',
      seed: 24,
    }),
    api.createLiveNominationFixture({
      ownerAccountId,
      seasonId: 'live-persistence-safety-loh',
      humanLoh: true,
      seed: 17,
    }),
  ]
  for (const fixture of [aiFixture, humanFixture, ...safetyFixtures]) {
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
      case 'begin_safety': result = service.beginSafety(seasonId, access, input); break
      case 'competition': result = service.competition(seasonId, access, input); break
      case 'safety_decision': result = service.safetyDecision(seasonId, access, input); break
      case 'begin_voting': result = service.beginVoting(seasonId, access, input); break
      case 'vote': result = service.vote(seasonId, access, input); break
      case 'confirm_eviction': result = service.confirmEviction(seasonId, access, input); break
      case 'begin_day_cycle': result = service.beginDayCycle(seasonId, access, input); break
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

  const safetyScenarios = []
  const competitionChoiceRaces = { identical: 0, distinct: 0 }
  for (const [index, fixture] of safetyFixtures.entries()) {
    const safetySeasonId = fixture.authority.seasonId
    const initialView = service.read(safetySeasonId, access)
    assert.equal(initialView.status, 'ok')
    const scenario = {
      prefix: index === 0 ? 'safety-holder' : 'safety-loh',
      seasonId: safetySeasonId,
      access,
      view: initialView.view,
      sequence: 0,
      history: [],
      staleCommands: [],
      competitionCommands: 0,
    }
    if (index === 0) {
      assert.equal(
        service.reserveProviderWork(safetySeasonId, ownerAccountId, {
          requestId: 'safety-late-chat',
          purpose: 'chat',
          maxCostMicroEur: 20_000,
        }).status,
        'reserved'
      )
      assert.equal(
        service.markProviderWorkUncertain(safetySeasonId, ownerAccountId, 'safety-late-chat')
          .status,
        'updated'
      )
    }
    await racedSafetyOperation(scenario, 'close')
    const originalWindowId = scenario.view.socialWindow.id
    await racedSafetyOperation(scenario, 'advance')
    await racedSafetyOperation(scenario, 'advance')
    if (scenario.view.nominations.awaitingYourNominations) {
      await racedSafetyOperation(scenario, 'nominate', { nomineeIds: ['rae', 'finn'] })
    }
    const beforePromotion = activeStore.readForOwner(safetySeasonId, ownerAccountId)
    const originalNomineeIds = [...scenario.view.nominations.nomineeIds]
    await racedSafetyOperation(scenario, 'begin_safety')
    const promoted = activeStore.readForOwner(safetySeasonId, ownerAccountId)
    assert.equal(promoted.schema, api.LIVE_SAFETY_SEASON_SCHEMA)
    assert.equal(scenario.view.phase, 'nomination_results')
    assert.equal(scenario.view.socialWindow.status, 'OPEN')
    assert.equal(promoted.closedWindows[originalWindowId].status, 'CLOSED')
    assert.equal(promoted.gameplay.seed, beforePromotion.gameplay.seed)
    assert.deepEqual(promoted.authority.domain, beforePromotion.authority.domain)
    assert.deepEqual(promoted.authority.simulation, beforePromotion.authority.simulation)
    for (const id of scenario.view.activeActorIds) {
      assert.equal(
        promoted.authority.actors[id].resources.energy,
        originalNomineeIds.includes(id) ? 23 : 20
      )
    }
    await racedSafetyOperation(scenario, 'close')
    await racedSafetyOperation(scenario, 'advance')
    await racedSafetyOperation(scenario, 'advance')
    assert.equal(scenario.view.phase, 'pos_comp')
    const beforeCompetition = activeStore.readForOwner(safetySeasonId, ownerAccountId)
    let humanChoices = 0
    while (scenario.view.phase === 'pos_comp') {
      assert.ok(
        ++scenario.competitionCommands <= 160,
        'RPS did not finish its finite scripted tournament'
      )
      // Only public eligibility and wager limits determine a human command.
      // Private tournament state and future NPC choices are never consulted.
      const competition = scenario.view.safety.competition
      const input = competition.awaitingYourChoice
        ? {
            challengeId: competition.id,
            kind: 'choose',
            hand: 'rock',
            ...(competition.wagerLimits ? { wager: competition.wagerLimits.min } : {}),
          }
        : { challengeId: competition.id, kind: 'advance' }
      const distinct = competition.awaitingYourChoice && ++humanChoices === 2
      if (competition.awaitingYourChoice) {
        competitionChoiceRaces[distinct ? 'distinct' : 'identical'] += 1
      } else assert.equal(competition.canAdvance, true)
      await racedSafetyOperation(scenario, 'competition', input, distinct)
    }
    assert.equal(scenario.view.phase, 'pos_results')
    assert.equal(scenario.view.socialWindow.status, 'OPEN')
    const winnerId = scenario.view.safety.posWinnerId
    assert.equal(winnerId, index === 0 ? 'human' : 'finn')
    const afterCompetition = activeStore.readForOwner(safetySeasonId, ownerAccountId)
    assert.equal(afterCompetition.gameplay.seed, beforeCompetition.gameplay.seed)
    const placements = scenario.view.safety.competition.standings.flat()
    assert.equal(placements[0], winnerId)
    assert.deepEqual([...placements].sort(), [...scenario.view.activeActorIds].sort())
    for (const player of afterCompetition.gameplay.players) {
      assert.equal(player.stats.posWins, player.id === winnerId ? 1 : 0)
      const placement = placements.indexOf(player.id)
      const bonus = placement === 0 ? 5 : placement === 1 ? 2 : placement === 2 ? 1 : 0
      assert.equal(
        afterCompetition.authority.actors[player.id].resources.influence,
        player.id === winnerId ? 112 : 100
      )
      assert.equal(
        afterCompetition.authority.actors[player.id].resources.energy,
        beforeCompetition.authority.actors[player.id].resources.energy + bonus
      )
    }
    assert.equal(
      afterCompetition.authority.domain.events.filter(
        (event) => event.type === 'CEREMONY_POWER_WON' && event.actorId === winnerId
      ).length,
      0
    )
    assert.equal(
      afterCompetition.gameplay.broadcasts.filter((event) => event.templateId === 'safety.won')
        .length,
      1
    )

    await racedSafetyOperation(scenario, 'act', { actionId: 'compliment', targetId: 'lia' })
    await racedSafetyOperation(scenario, 'close')
    await racedSafetyOperation(scenario, 'advance')
    await racedSafetyOperation(scenario, 'advance')
    assert.equal(scenario.view.phase, 'pos_ceremony_results')
    if (index === 0) {
      assert.equal(scenario.view.safety.awaitingYourSafetyDecision, true)
      await racedSafetyOperation(scenario, 'safety_decision', { kind: 'use', use: true })
      assert.equal(scenario.view.safety.awaitingYourSafetySave, true)
      const beforeSave = activeStore.readForOwner(safetySeasonId, ownerAccountId)
      const choices = scenario.view.safety.eligibleSaveTargetIds
      assert.equal(choices.length, 2)
      await racedSafetyOperation(
        scenario,
        'safety_decision',
        choices.map((targetId) => ({ kind: 'save', targetId }))
      )
      const savedId = scenario.view.safety.savedIds[0]
      const afterSave = activeStore.readForOwner(safetySeasonId, ownerAccountId)
      assert.equal(
        afterSave.authority.actors[savedId].resources.energy,
        beforeSave.authority.actors[savedId].resources.energy + 1
      )
      assert.equal(
        afterSave.authority.actors.human.resources.influence,
        beforeSave.authority.actors.human.resources.influence + 5
      )
    } else {
      assert.equal(scenario.view.safety.awaitingYourSafetyDecision, false)
      assert.equal(scenario.view.safety.awaitingYourReplacement, true)
      assert.deepEqual(scenario.view.safety.savedIds, ['finn'])
      // Preserve the browser's current auto-save resource behavior.
      assert.equal(
        activeStore.readForOwner(safetySeasonId, ownerAccountId).authority.actors.finn.resources
          .energy,
        afterCompetition.authority.actors.finn.resources.energy
      )
      const choices = scenario.view.safety.eligibleReplacementIds.slice(0, 2)
      assert.equal(choices.length, 2)
      await racedSafetyOperation(
        scenario,
        'safety_decision',
        choices.map((targetId) => ({ kind: 'replace', targetId }))
      )
    }
    for (let steps = 0; steps < 5 && scenario.view.phase !== 'social_2'; steps += 1) {
      await racedSafetyOperation(scenario, 'advance')
    }
    assert.equal(scenario.view.phase, 'social_2')
    assert.equal(scenario.view.socialWindow.status, 'OPEN')
    const completed = activeStore.readForOwner(safetySeasonId, ownerAccountId)
    assert.equal(completed.gameplay.nomineeIds.length, 2)
    const replacements = completed.gameplay.nomineeIds.filter(
      (id) => !completed.gameplay.currentWeekNominationRecord.nomineeIds.includes(id)
    )
    assert.equal(replacements.length, 1)
    const replacementId = replacements[0]
    assert.ok(![...originalNomineeIds, winnerId, completed.gameplay.lohId].includes(replacementId))
    assert.deepEqual(completed.gameplay.currentWeekNominationRecord.nomineeIds, originalNomineeIds)
    for (const player of completed.gameplay.players) {
      assert.equal(
        player.stats.timesNominated,
        originalNomineeIds.includes(player.id) || player.id === replacementId ? 1 : 0
      )
    }
    assert.equal(
      completed.authority.domain.events.filter((event) => event.type === 'CEREMONY_SAFETY_USED')
        .length,
      1
    )
    assert.equal(
      completed.authority.domain.events.filter(
        (event) => event.type === 'CEREMONY_NOMINATIONS_LOCKED'
      ).length,
      2
    )
    assert.equal(Object.keys(completed.closedWindows).length, 3)
    // Keep one final window open; the other proves replay of social_2's own close.
    if (index === 1) await racedSafetyOperation(scenario, 'close')
    scenario.snapshot = activeStore.readForOwner(safetySeasonId, ownerAccountId)
    safetyScenarios.push(scenario)
  }
  assert.ok(competitionChoiceRaces.identical > 0)
  assert.ok(competitionChoiceRaces.distinct > 0)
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

  for (const scenario of safetyScenarios) {
    assert.deepEqual(activeStore.readForOwner(scenario.seasonId, ownerAccountId), scenario.snapshot)
    const read = restarted.read(scenario.seasonId, access)
    assert.equal(read.status, 'ok')
    assert.equal(read.view.phase, 'social_2')
    assert.deepEqual(read.view, scenario.view)
    assertPrivateStateOmitted(read)
    for (const { operation, input, receipt } of scenario.history) {
      const replay = restarted[operation](scenario.seasonId, access, input)
      assert.equal(replay.status, 'replayed')
      assert.deepEqual(replay.receipt, receipt)
      assert.deepEqual(replay.view, read.view)
      assertPrivateStateOmitted(replay)
    }
    for (const { operation, input } of scenario.staleCommands) {
      assert.equal(restarted[operation](scenario.seasonId, access, input).reason, 'stale_revision')
    }
    // Historical social_1, post-nomination and POS closures must never mutate
    // the current social_2 window, nor replay competition/ceremony rewards.
    assert.deepEqual(activeStore.readForOwner(scenario.seasonId, ownerAccountId), scenario.snapshot)
  }
  const lateScenario = safetyScenarios[0]
  assert.equal(
    api.summarizeLiveBudget(lateScenario.snapshot.budget).total.uncertainMicroEur,
    20_000
  )
  assert.equal(
    restarted.settleProviderWork(lateScenario.seasonId, ownerAccountId, {
      requestId: 'safety-late-chat',
      actualCostMicroEur: 15_000,
      outcome: 'failed',
    }).status,
    'updated'
  )
  const lateSettled = activeStore.readForOwner(lateScenario.seasonId, ownerAccountId)
  assert.equal(lateSettled.revision, lateScenario.snapshot.revision + 1)
  assert.deepEqual(lateSettled.authority, lateScenario.snapshot.authority)
  assert.deepEqual(lateSettled.gameplay, lateScenario.snapshot.gameplay)
  assert.deepEqual(lateSettled.socialWindow, lateScenario.snapshot.socialWindow)
  assert.deepEqual(lateSettled.closedWindows, lateScenario.snapshot.closedWindows)
  assert.deepEqual(lateSettled.operations, lateScenario.snapshot.operations)
  assert.equal(api.summarizeLiveBudget(lateSettled.budget).total.uncertainMicroEur, 0)
  assert.equal(api.summarizeLiveBudget(lateSettled.budget).total.committedMicroEur, 15_000)
  assert.deepEqual(restarted.read(lateScenario.seasonId, access).view, lateScenario.view)

  // Extend the verified v3 states only after every earlier v1/v2/v3 assertion ran.
  // Each restart below closes all three connections and reopens two independent writers.
  async function restartVotingHost() {
    activeStore?.close()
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
    for (let index = 0; index < 2; index += 1) {
      workers.push(
        fork(workerPath, [databasePath], { stdio: ['ignore', 'ignore', 'inherit', 'ipc'] })
      )
    }
    await Promise.all(workers.map((worker) => waitForMessage(worker, 'ready')))
    return new api.LiveSeasonService(activeStore)
  }
  let votingService = await restartVotingHost()
  const votingScenarios = []
  for (const [index, previous] of safetyScenarios.entries()) {
    const scenario = {
      ...structuredClone(previous),
      prefix: `voting-${index}`,
      sequence: 0,
      view: votingService.read(previous.seasonId, access).view,
    }
    if (scenario.view.socialWindow.status === 'OPEN') await racedSafetyOperation(scenario, 'close')
    const before = activeStore.readForOwner(scenario.seasonId, ownerAccountId)
    await racedSafetyOperation(scenario, 'begin_voting')
    const promoted = activeStore.readForOwner(scenario.seasonId, ownerAccountId)
    assert.equal(promoted.schema, api.LIVE_VOTING_SEASON_SCHEMA)
    assert.equal(scenario.view.phase, 'social_2')
    assert.equal(scenario.view.socialWindow.status, 'CLOSED')
    assert.equal(promoted.gameplay.seed, before.gameplay.seed)
    assert.deepEqual(promoted.authority, {
      ...before.authority,
      revision: before.authority.revision + 1,
    })
    assert.deepEqual(promoted.socialWindow, before.socialWindow)
    assert.deepEqual(promoted.closedWindows, before.closedWindows)
    assert.deepEqual(promoted.budget, before.budget)
    await racedSafetyOperation(scenario, 'advance')
    assert.equal(scenario.view.phase, 'live_vote')
    assert.equal(scenario.view.voting.counts, null)
    if (scenario.view.voting.awaitingYourVote) {
      assert.equal(index, 0)
      const targets = scenario.view.voting.eligibleVoteTargetIds
      assert.equal(targets.length, 2)
      await racedSafetyOperation(
        scenario,
        'vote',
        targets.map((targetId) => ({ targetId }))
      )
      assert.equal(scenario.view.voting.counts, null)
      assert.ok(targets.includes(scenario.view.voting.yourVote))
    } else {
      assert.equal(index, 1)
      assert.deepEqual(scenario.view.voting.eligibleVoteTargetIds, [])
    }
    const beforeRestart = activeStore.readForOwner(scenario.seasonId, ownerAccountId)
    votingService = await restartVotingHost()
    assert.deepEqual(activeStore.readForOwner(scenario.seasonId, ownerAccountId), beforeRestart)
    assert.deepEqual(votingService.read(scenario.seasonId, access).view, scenario.view)
    const latest = scenario.history.at(-1)
    const replay = votingService[latest.operation](scenario.seasonId, access, latest.input)
    assert.equal(replay.status, 'replayed')
    assert.deepEqual(replay.receipt, latest.receipt)
    assert.deepEqual(activeStore.readForOwner(scenario.seasonId, ownerAccountId), beforeRestart)
    await racedSafetyOperation(scenario, 'advance')
    assert.equal(scenario.view.phase, 'eviction_results')
    assert.equal(
      Object.values(scenario.view.voting.counts).reduce((sum, count) => sum + count, 0),
      5
    )
    const evicteeId = scenario.view.voting.pendingEviction.evicteeId
    assert.ok(scenario.view.voting.nomineeIds.includes(evicteeId))
    assert.equal(
      votingService.advance(scenario.seasonId, access, {
        requestId: `${scenario.prefix}-unconfirmed`,
        expectedRevision: scenario.view.revision,
      }).reason,
      'pending_work'
    )
    await racedSafetyOperation(scenario, 'confirm_eviction', { evicteeId }, index === 1)
    assert.equal(scenario.view.phase, 'eviction_results')
    assert.equal(scenario.view.voting.pendingEviction, null)
    assert.equal(scenario.view.voting.evictedId, evicteeId)
    assert.equal(scenario.view.voting.complete, true)
    assert.equal(scenario.view.activeActorIds.length, 7)
    assert.ok(!scenario.view.activeActorIds.includes(evicteeId))
    assert.equal(
      votingService.advance(scenario.seasonId, access, {
        requestId: `${scenario.prefix}-complete`,
        expectedRevision: scenario.view.revision,
      }).reason,
      'closed_window'
    )
    assert.equal(
      votingService.reserveProviderWork(scenario.seasonId, ownerAccountId, {
        requestId: `${scenario.prefix}-closed-provider`,
        purpose: 'chat',
        maxCostMicroEur: 1,
      }).reason,
      'closed_window'
    )
    scenario.snapshot = activeStore.readForOwner(scenario.seasonId, ownerAccountId)
    assert.deepEqual(scenario.snapshot.socialWindow, before.socialWindow)
    assert.deepEqual(scenario.snapshot.closedWindows, before.closedWindows)
    assert.deepEqual(scenario.snapshot.budget, before.budget)
    votingScenarios.push(scenario)
  }
  votingService = await restartVotingHost()
  for (const scenario of votingScenarios) {
    assert.deepEqual(activeStore.readForOwner(scenario.seasonId, ownerAccountId), scenario.snapshot)
    const read = votingService.read(scenario.seasonId, access)
    assert.equal(read.status, 'ok')
    assert.deepEqual(read.view, scenario.view)
    assertPrivateStateOmitted(read)
    for (const { operation, input, receipt } of scenario.history) {
      const replay = votingService[operation](scenario.seasonId, access, input)
      assert.equal(replay.status, 'replayed')
      assert.deepEqual(replay.receipt, receipt)
      assert.deepEqual(replay.view, read.view)
      assertPrivateStateOmitted(replay)
    }
    for (const { operation, input } of scenario.staleCommands) {
      assert.equal(
        votingService[operation](scenario.seasonId, access, input).reason,
        'stale_revision'
      )
    }
    assert.deepEqual(activeStore.readForOwner(scenario.seasonId, ownerAccountId), scenario.snapshot)
  }

  // Preserve all v4 assertions above, then advance both surviving owners through the actual day boundary.
  const dayCycleScenarios = []
  for (const [index, previous] of votingScenarios.entries()) {
    const scenario = {
      ...structuredClone(previous),
      prefix: `day-cycle-${index}`,
      sequence: 0,
      view: votingService.read(previous.seasonId, access).view,
    }
    const before = activeStore.readForOwner(scenario.seasonId, ownerAccountId)
    await racedSafetyOperation(scenario, 'begin_day_cycle')
    const promoted = activeStore.readForOwner(scenario.seasonId, ownerAccountId)
    assert.equal(promoted.schema, api.LIVE_DAY_CYCLE_SEASON_SCHEMA)
    assert.equal(scenario.view.day, 1)
    assert.equal(scenario.view.phase, 'eviction_results')
    assert.deepEqual(promoted.authority, {
      ...before.authority,
      revision: before.authority.revision + 1,
    })
    assert.equal(promoted.gameplay.seed, before.gameplay.seed)
    assert.deepEqual(promoted.socialWindow, before.socialWindow)
    assert.deepEqual(promoted.closedWindows, before.closedWindows)
    assert.deepEqual(promoted.budget, before.budget)
    await racedSafetyOperation(scenario, 'advance', {}, index === 0)
    assert.equal(scenario.view.day, 1)
    assert.equal(scenario.view.phase, 'week_end')
    assert.equal(scenario.view.dayCycle.completedDay, 1)
    const ended = activeStore.readForOwner(scenario.seasonId, ownerAccountId)
    votingService = await restartVotingHost()
    assert.deepEqual(activeStore.readForOwner(scenario.seasonId, ownerAccountId), ended)
    assert.deepEqual(votingService.read(scenario.seasonId, access).view, scenario.view)
    await racedSafetyOperation(scenario, 'advance', {}, index === 1)
    assert.equal(scenario.view.day, 2)
    assert.equal(scenario.view.phase, 'week_start')
    assert.equal(scenario.view.dayCycle.canAdvance, false)
    assert.equal(scenario.view.dayCycle.complete, true)
    assert.equal(scenario.view.activeActorIds.length, 7)
    assert.equal(scenario.view.socialWindow.status, 'CLOSED')
    assert.equal(
      votingService.advance(scenario.seasonId, access, {
        requestId: `${scenario.prefix}-past-entry`,
        expectedRevision: scenario.view.revision,
      }).reason,
      'closed_window'
    )
    assert.equal(
      votingService.reserveProviderWork(scenario.seasonId, ownerAccountId, {
        requestId: `${scenario.prefix}-no-window`,
        purpose: 'chat',
        maxCostMicroEur: 1,
      }).reason,
      'closed_window'
    )
    scenario.snapshot = activeStore.readForOwner(scenario.seasonId, ownerAccountId)
    assert.equal(scenario.snapshot.socialWindow.day, 1)
    assert.deepEqual(scenario.snapshot.socialWindow, before.socialWindow)
    assert.deepEqual(scenario.snapshot.closedWindows, before.closedWindows)
    assert.deepEqual(scenario.snapshot.budget, before.budget)
    dayCycleScenarios.push(scenario)
  }
  votingService = await restartVotingHost()
  for (const scenario of dayCycleScenarios) {
    assert.deepEqual(activeStore.readForOwner(scenario.seasonId, ownerAccountId), scenario.snapshot)
    const read = votingService.read(scenario.seasonId, access)
    assert.equal(read.status, 'ok')
    assert.deepEqual(read.view, scenario.view)
    assertPrivateStateOmitted(read)
    for (const { operation, input, receipt } of scenario.history) {
      const replay = votingService[operation](scenario.seasonId, access, input)
      assert.equal(replay.status, 'replayed')
      assert.deepEqual(replay.receipt, receipt)
      assert.deepEqual(replay.view, read.view)
      assertPrivateStateOmitted(replay)
    }
    for (const { operation, input } of scenario.staleCommands) {
      assert.equal(
        votingService[operation](scenario.seasonId, access, input).reason,
        'stale_revision'
      )
    }
    assert.deepEqual(activeStore.readForOwner(scenario.seasonId, ownerAccountId), scenario.snapshot)
  }

  const report = {
    scope:
      'isolated SQLite process/restart experiment; v1 social window, v2 nominations, v3 Safety, v4 eviction and v5 day-end/Day 2 entry; no provider calls or full gameplay loop',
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
    canonicalSafety: {
      scope:
        'fresh CLASSIC/REALITY, Day 1, eight actors, actual RPS, paused incoming/drama/strategic checkpoints',
      promotion:
        'two processes apply one v2-to-v3 promotion and campaign reward; duplicate replays',
      competition:
        'rock/minimum-wager commands use only public views; identical choices replay and distinct same-revision choices become stale',
      competitionChoiceRaces,
      decisions:
        'human holder saves one nominee; nominated AI holder self-saves and human LOH commits one replacement',
      accounting:
        'pre-promotion uncertain EUR 0.02 reservation settles as a synthetic EUR 0.015 charge after social_2 restart; gameplay unchanged',
      restart:
        'exact snapshots, tournament, resources, RNG, private plans and archived windows preserved; every successful command replays with the current public view',
      historicalClosures:
        'social_1, post-nomination, POS and social_2 receipts replay without closing or reopening the current window',
      scenarios: safetyScenarios.map((scenario) => ({
        role: scenario.prefix,
        winnerId: scenario.view.safety.posWinnerId,
        savedIds: scenario.view.safety.savedIds,
        nomineeIds: scenario.view.safety.nomineeIds,
        phase: scenario.view.phase,
        finalWindowStatus: scenario.view.socialWindow.status,
        gameplayRevision: scenario.view.revision,
        competitionCommands: scenario.competitionCommands,
        replayedCommands: scenario.history.length,
      })),
    },
    canonicalVoting: {
      scope:
        'eight-to-seven Classic Day 1 eviction; five voters, no tie-break endpoint or day-end transition',
      promotion:
        'two processes commit one explicit v3-to-v4 promotion with closed windows and unchanged resources, RNG and budget',
      ballots:
        'competing legal human votes commit once; partial vote state survives all-writer restart; ballots stay private',
      confirmation:
        'public computed evictee acknowledgement races yield one effect; identical commands replay and distinct commands become stale',
      restart:
        'exact final snapshots restored; all earlier social, Safety and voting receipts replay with the latest public result',
      scenarios: votingScenarios.map((scenario) => ({
        role: scenario.prefix,
        phase: scenario.view.phase,
        evictedId: scenario.view.voting.evictedId,
        complete: scenario.view.voting.complete,
        activePlayers: scenario.view.activeActorIds.length,
        gameplayRevision: scenario.view.revision,
        replayedCommands: scenario.history.length,
      })),
    },
    canonicalDayCycle: {
      scope:
        'committed Day 1 eviction to Day 1 week_end and Day 2 week_start; no next competition or new social window',
      promotion:
        'two processes apply one v4-to-v5 upgrade without changing game RNG, resources or season budget',
      advancement:
        'separate canonical day-end/start commits; identical retries replay and distinct same-revision attempts become stale',
      restart:
        'all connections restart at day end and again on Day 2; every historical Day 1 receipt remains replayable with the current public view',
      windows:
        'original Day 1 closed window and archived receipts remain unchanged; no provider admission without a new supported window',
      scenarios: dayCycleScenarios.map((scenario) => ({
        role: scenario.prefix,
        day: scenario.view.day,
        phase: scenario.view.phase,
        completedDay: scenario.view.dayCycle.completedDay,
        complete: scenario.view.dayCycle.complete,
        gameplayRevision: scenario.view.revision,
        replayedCommands: scenario.history.length,
      })),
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

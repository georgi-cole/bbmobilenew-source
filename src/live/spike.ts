import {
  applyLiveSocialCommand,
  continueLiveSeasonWithSimulation,
  LIVE_SPIKE_RULES_REVISION,
} from './authority'
import { createLiveAuthorityFixture, LIVE_MODEL_SCENARIOS } from './fixtures'
import {
  createLiveBudget,
  reserveLiveBudget,
  settleLiveBudget,
  markLiveBudgetUncertain,
  summarizeLiveBudget,
  LIVE_BUDGET_POLICY,
} from './budget'

/** Runnable, network-free proof of one server-side social transition and financial admission. */
export function runLiveModeSpike() {
  if (
    typeof window !== 'undefined' ||
    typeof document !== 'undefined' ||
    typeof localStorage !== 'undefined'
  ) {
    throw new Error('Run the LIVE spike in a plain backend process, without browser shims')
  }
  const access = { authenticatedAccountId: 'fixture-owner', enabledForAccount: true }
  const command = {
    requestId: 'spike-protect-1',
    expectedRevision: 0,
    actionId: 'protect',
    targetId: 'lia',
  }
  const start = createLiveAuthorityFixture()
  const accepted = applyLiveSocialCommand(start, access, command)
  if (accepted.status !== 'applied')
    throw new Error('Shared engine did not accept the fixture action')
  const restored = JSON.parse(JSON.stringify(accepted.state)) as typeof accepted.state
  const replay = applyLiveSocialCommand(restored, access, command)
  if (replay.status !== 'replayed' || replay.state !== restored)
    throw new Error('Receipt replay changed the season')
  const simulated = continueLiveSeasonWithSimulation(restored, 'season_quota')
  const continued = applyLiveSocialCommand(simulated, access, {
    requestId: 'spike-simulation-2',
    expectedRevision: simulated.revision,
    actionId: 'compliment',
    targetId: 'finn',
  })
  if (continued.status !== 'applied')
    throw new Error('Simulated continuation did not accept a legal action')
  const promises = Object.keys(accepted.state.domain.promises)
  if (promises.length === 0 || !promises.every((id) => continued.state.domain.promises[id])) {
    throw new Error('Simulated continuation lost the existing promise')
  }

  // Synthetic ledger entries, not provider usage or a measured season cost.
  const npc = reserveLiveBudget(createLiveBudget(), {
    requestId: 'npc-example',
    purpose: 'npc',
    maxCostMicroEur: 70_000,
  })
  if (npc.status !== 'reserved') throw new Error('Fixture NPC reservation failed')
  const spent = settleLiveBudget(npc.state, {
    requestId: 'npc-example',
    actualCostMicroEur: 70_000,
    outcome: 'delivered',
  })
  const deniedNpc = reserveLiveBudget(spent.state, {
    requestId: 'npc-next',
    purpose: 'npc',
    maxCostMicroEur: 1,
  })
  if (deniedNpc.status !== 'denied' || deniedNpc.reason !== 'pool_limit')
    throw new Error('NPC cap was not enforced')
  const chat = reserveLiveBudget(spent.state, {
    requestId: 'chat-example',
    purpose: 'chat',
    maxCostMicroEur: 3_000,
  })
  if (chat.status !== 'reserved') throw new Error('NPC spending consumed the protected chat pool')
  const uncertain = markLiveBudgetUncertain(chat.state, 'chat-example')
  const budget = summarizeLiveBudget(uncertain.state)
  if (budget.pools.chat.uncertainMicroEur !== 3_000)
    throw new Error('A timeout freed an uncertain charge')

  return {
    kind: 'LIVE_D0_NETWORK_FREE_SPIKE',
    sourceRulesRevision: LIVE_SPIKE_RULES_REVISION,
    backend: 'Node; no DOM, storage shim, Redux store or external API',
    authority: {
      acceptedReceipt: accepted.receipt,
      replay: replay.status,
      modeAfterFallback: continued.state.controllerMode,
      promiseCountBeforeFallback: promises.length,
      promiseCountAfterFallback: Object.keys(continued.state.domain.promises).length,
      continuationEventId: continued.receipt.eventId,
    },
    budget: {
      policy: LIVE_BUDGET_POLICY,
      npcPoolExhaustion: deniedNpc.reason,
      protectedChat: chat.status,
      syntheticTotals: budget,
    },
    modelBenchmark: {
      status: 'not_run',
      preparedScenarios: LIVE_MODEL_SCENARIOS.length,
      providerCalls: 0,
      measuredSeasonCostMicroEur: null,
    },
    limitations: [
      'One social transition, not complete Classic authority',
      'Pure-transition report; durable/auth boundaries are exercised by the separate service tests',
      'No live model or usable-quota benchmark',
      'No local offline handoff yet',
    ],
  }
}

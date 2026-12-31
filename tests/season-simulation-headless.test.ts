import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'

import { expect, test, vi } from 'vitest'

import { competitionIdentityMultiplier } from '../src/ai/aiGameIdentity'
import {
  getCompetitionSeasonModifiers,
  getDefaultCompetitionSeasonState,
} from '../src/ai/competition'
import { finalizeFinale, startFinale } from '../src/store/finaleSlice'
import { SocialEngine } from '../src/social/SocialEngine'
import { socialAIDriver } from '../src/social/socialAIDriver'
import {
  advance,
  applyMinigameWinner,
  configureClassicLiveChat,
  configureLiveSeason,
  consumeBroadcastEvent,
  finalizeGame,
  finishCupidArrowVisualReturn,
  requestPublicModeChange,
  resetGame,
  revealCupidArrowVisuals,
  setLive,
  setWeekendsEnabledForSeason,
  simulateImmediateEliminationCycle,
} from '../src/store/gameSlice'
import { mulberry32 } from '../src/store/rng'
import { setGameUX, setSim } from '../src/store/settingsSlice'
import { store, type RootState } from '../src/store/store'
import { readPublicStandings } from '../src/publicOpinion/publicStandings'
import type { GameState, Player, TvEvent } from '../src/types'
import { withLiveSeasonLaunch } from '../src/modes/seasonLaunchIntent'
import { launchSeasonWithContestant } from '../src/modes/launchSeason'
import { applyLiveConversationReceipt } from '../src/live/season/coordinator'
import { houseStoryThreadIds, visibleHouseStories } from '../src/live/season/houseStoryCopy'
import { buildLiveSeasonContext, getLiveSeasonContextKey } from '../src/live/season/context'
import {
  executeLiveConversationCommand,
  getLiveConversationChoices,
  getLiveConversationMoves,
} from '../src/live/season/commands'
import { bindLiveConversationMove } from '../server/live/seasonChatMoves'
import {
  buildLiveSeasonChatInput,
  getGroundedLiveDialogueText,
  parseLiveSeasonChatRequest,
} from '../server/live/seasonChatContext'
import { readPublishedResults } from '../src/store/publishedResults'
import { selectRequiredIncomingDecision } from '../src/social/incomingDecisions'
import { respondToIncomingInteraction } from '../src/social/incomingInteractions'
import {
  getIncomingInteractionResponseOptions,
  getIncomingInteractionTone,
} from '../src/social/incomingInteractionPresentation'
import { getInteractionSocialMode } from '../src/social/socialMode'
import { isIncomingInteractionUrgent } from '../src/social/incomingInteractionDeadline'
import { seedsForRepeat } from '../e2e/playwright/season-sim/seeds'
import type {
  SimulationReport,
  SimulationRunConfig,
  SimulationSeeds,
  SimulationSeasonOutcome,
  TimelineEntry,
} from '../e2e/playwright/season-sim/types'

vi.mock('../src/live/season/runtime', () => ({ isLiveSeasonRuntime: true }))

/** Use the same offered choices as the inbox; never clear a required-decision flag. */
function resolveRequiredSimulationConversation(live = false): void {
  for (let remaining = 20; remaining > 0; remaining--) {
    const state = store.getState()
    const interaction = selectRequiredIncomingDecision(state)
    if (!interaction) return
    const dramaMode = getInteractionSocialMode(interaction, state) === 'drama'
    const tone = dramaMode
      ? getIncomingInteractionTone({
          interaction,
          relationships: state.social.relationships,
          socialMemory: state.social.socialMemory,
          humanId: state.game.players.find((player) => player.isUser)?.id ?? '',
          isUrgent: isIncomingInteractionUrgent(interaction, {
            day: state.game.week,
            phase: state.game.phase,
          }),
        })
      : undefined
    const choices = getIncomingInteractionResponseOptions(
      interaction.type,
      interaction,
      tone,
      dramaMode,
      state.game
    )
    const choice = choices.find((option) => option.responseType === 'decline') ?? choices[0]
    if (!choice) throw new Error(`No legal choice for required Incoming ${interaction.id}`)
    const liveChoice = live
      ? getLiveConversationChoices(state, interaction.fromId).find(
          (entry) =>
            !entry.disabled &&
            entry.intent.kind === 'incoming' &&
            entry.intent.interactionId === interaction.id &&
            entry.intent.choiceId === choice.id
        )
      : undefined
    if (liveChoice) {
      store.dispatch(
        executeLiveConversationCommand({
          requestId: crypto.randomUUID(),
          seasonId: state.game.gameId,
          day: state.game.week,
          phase: state.game.phase,
          targetId: interaction.fromId,
          source: 'guided',
          userText: liveChoice.label,
          intent: liveChoice.intent,
        })
      )
    } else {
      store.dispatch(
        respondToIncomingInteraction({ interactionId: interaction.id, choiceId: choice.id })
      )
    }
    if (selectRequiredIncomingDecision(store.getState())?.id === interaction.id)
      throw new Error(`Required Incoming ${interaction.id} rejected its offered choice`)
  }
  throw new Error('Required Incoming conversations did not settle')
}

const HUMAN_COMPETITION_SKILL = {
  competent: 0.72,
  mediocre: 0.52,
  thrower: 0.3,
} as const

function readSeed(name: string, fallback: number): number {
  const raw = process.env[name]
  if (!raw) return fallback
  const parsed = Number.parseInt(raw, 0)
  if (!Number.isFinite(parsed))
    throw new Error(`${name} must be an integer seed; received '${raw}'.`)
  return parsed >>> 0
}

function readPositiveInt(name: string, fallback: number): number {
  const raw = process.env[name]
  if (!raw) return fallback
  const parsed = Number.parseInt(raw, 10)
  if (!Number.isInteger(parsed) || parsed < 1) {
    throw new Error(`${name} must be a positive integer; received '${raw}'.`)
  }
  return parsed
}

function seededCompetitionScores(
  game: GameState,
  participants: Player[],
  seeds: SimulationSeeds,
  skill: keyof typeof HUMAN_COMPETITION_SKILL
): Record<string, number> {
  const competitionSeed = (game.seed ^ seeds.actor ^ Math.imul(game.week, 0x9e3779b9)) >>> 0
  return Object.fromEntries(
    participants.map((player, index) => {
      const playerSeed =
        (competitionSeed ^ Math.imul(index + 1, 0x85ebca6b) ^ hashId(player.id)) >>> 0
      const rng = mulberry32(playerSeed)
      const identityMultiplier = player.isUser
        ? 1
        : competitionIdentityMultiplier(
            player.aiGameIdentity,
            'classic',
            competitionSeed,
            player.id
          )
      const baseSkill = player.isUser
        ? HUMAN_COMPETITION_SKILL[skill]
        : (player.aiGameIdentity?.competitionDrive ?? 0.5)
      const seasonState =
        game.competitionSeasonStateByPlayerId?.[player.id] ?? getDefaultCompetitionSeasonState()
      const seasonAdjustment = getCompetitionSeasonModifiers(seasonState).totalAdjustment
      const seededVariation = (rng() + rng() - 1) * 0.2
      const normalizedScore = Math.max(
        0.01,
        Math.min(0.99, baseSkill * identityMultiplier + seasonAdjustment + seededVariation)
      )
      return [player.id, Math.round(normalizedScore * 100)]
    })
  )
}

function hashId(value: string): number {
  let hash = 2166136261
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return hash >>> 0
}

function aiSocialMetrics(
  state: ReturnType<typeof store.getState>,
  humanId: string,
  aiSocialActions: number
): Pick<
  SimulationSeasonOutcome,
  | 'aiSocialActions'
  | 'aiOnlyFactionCount'
  | 'aiOnlyPactCount'
  | 'aiStrategyMeetings'
  | 'aiCoordinatedTargetMoves'
  | 'aiAllianceDefections'
  | 'aiAllianceLeaks'
  | 'aiRomances'
> {
  const reality = state.social.reality
  const alliances = Object.values(reality.alliances)
  const requests = Object.values(reality.allianceManagement.requests)
  const events = [
    ...reality.events,
    ...alliances.flatMap((alliance) => alliance.history ?? []),
    ...requests.flatMap((request) => request.history ?? []),
  ]
  const uniqueEvents = [...new Map(events.map((event) => [event.id, event])).values()]
  const aiOnly = (participantIds: string[]) =>
    participantIds.length > 0 && participantIds.every((id) => id !== humanId)

  return {
    aiSocialActions,
    aiOnlyFactionCount: alliances.filter(
      (alliance) =>
        (alliance.kind ?? 'GROUP') !== 'PACT' &&
        alliance.status !== 'DISSOLVED' &&
        alliance.memberIds.length >= 2 &&
        aiOnly(alliance.memberIds)
    ).length,
    aiOnlyPactCount: alliances.filter(
      (alliance) =>
        alliance.kind === 'PACT' &&
        alliance.status !== 'DISSOLVED' &&
        alliance.memberIds.length >= 2 &&
        aiOnly(alliance.memberIds)
    ).length,
    aiStrategyMeetings: uniqueEvents.filter(
      (event) => event.type === 'ALLIANCE_STRATEGY_MEETING' && aiOnly(event.participantIds)
    ).length,
    aiCoordinatedTargetMoves: uniqueEvents.filter(
      (event) => event.type === 'ALLIANCE_TARGET_COORDINATED' && aiOnly(event.participantIds)
    ).length,
    aiAllianceDefections: uniqueEvents.filter(
      (event) =>
        (event.type === 'ALLIANCE_PLAN_DEFIED' || event.type === 'ALLIANCE_BETRAYAL') &&
        aiOnly(event.participantIds)
    ).length,
    aiAllianceLeaks: uniqueEvents.filter(
      (event) => event.type === 'ALLIANCE_LEAKED' && aiOnly(event.participantIds)
    ).length,
    aiRomances: Object.values(reality.romances).filter(
      (romance) => romance.status !== 'ENDED' && aiOnly(romance.participantIds)
    ).length,
  }
}

type LiveSimulation = 'chat' | 'stories' | 'autonomy'

function startSeededSeason(
  seeds: SimulationSeeds,
  live?: LiveSimulation,
  publicMode?: boolean
): void {
  window.__E2E__ = true
  window.__bbE2ENewSeason = { rosterSeed: seeds.roster, seasonSeed: seeds.season }
  SocialEngine.init(store)
  if (live === 'autonomy') {
    store.dispatch(
      setGameUX({ dramaMode: true, dramaModeAdminOverride: true, weekendsEnabled: false })
    )
    store.dispatch(resetGame([]))
    store.dispatch(configureClassicLiveChat())
  } else if (live) {
    withLiveSeasonLaunch(() => store.dispatch(resetGame([])))
    store.dispatch(configureLiveSeason(live === 'stories' ? { houseStories: true } : undefined))
  } else store.dispatch(resetGame([]))
  if (publicMode !== undefined) store.dispatch(requestPublicModeChange(publicMode))
  store.dispatch(setLive(true))
  // Weekends, confessionals, and minigame animations are presentation or
  // optional-play systems. This run measures the season's strategic decisions.
  store.dispatch(setWeekendsEnabledForSeason(false))
  store.dispatch(advance())
}

function runSeededLohCompetition(
  seeds: SimulationSeeds,
  skill: keyof typeof HUMAN_COMPETITION_SKILL
): string {
  let game = store.getState().game
  if (game.phase !== 'week_start') {
    throw new Error(
      `Expected week_start before LOH competition; found ${game.phase} on day ${game.week}.`
    )
  }

  store.dispatch(advance())
  store.dispatch(advance())
  game = store.getState().game
  if (game.phase !== 'loh_comp') {
    throw new Error(`Expected LOH competition phase; found ${game.phase} on day ${game.week}.`)
  }

  const participants = game.players.filter(
    (player) =>
      player.status !== 'evicted' && player.status !== 'jury' && player.id !== game.prevHohId
  )
  if (participants.length < 2) {
    throw new Error(`Only ${participants.length} contestants can compete on day ${game.week}.`)
  }
  const scores = seededCompetitionScores(game, participants, seeds, skill)
  const placements = [...participants]
    .sort((left, right) => scores[right.id]! - scores[left.id]! || left.id.localeCompare(right.id))
    .map((player) => player.id)
  const winnerId = placements[0]
  const lastPlaceId = placements.at(-1)
  if (!winnerId) throw new Error(`No LOH winner was selected on day ${game.week}.`)

  store.dispatch(
    applyMinigameWinner({
      winnerId,
      participants: participants.map((player) => player.id),
      scores,
      placements,
      includePlacementBonuses: true,
      lastPlaceId,
      lastPlaceType: 'scored',
      runId: `headless:${seeds.season}:${game.week}:loh`,
      gameKey: 'headless-seeded-loh',
    })
  )
  store.dispatch(advance())
  store.dispatch(advance())
  return winnerId
}

function resolveFinale(): void {
  const state = store.getState()
  const finalists = state.game.players.filter(
    (player) => player.status !== 'evicted' && player.status !== 'jury'
  )
  if (finalists.length !== 2) {
    throw new Error(`The Tribunal opened with ${finalists.length} finalists instead of two.`)
  }
  const jurorIds = state.game.players
    .filter((player) => player.status === 'jury' && player.tribunalEligible !== false)
    .map((player) => player.id)
  const hasPublicProfiles = Object.keys(state.publicOpinion.profiles).length > 0

  store.dispatch(
    startFinale({
      finalistIds: finalists.map((player) => player.id),
      jurorIds,
      // Every juror uses the same seeded decision model in this headless run.
      humanPlayerIds: [],
      seed: state.game.seed,
      cfg: {
        publicFinalVoteEnabled:
          state.game.cfg?.publicFinalVoteEnabled ?? state.game.cfg?.americasVoteEnabled,
      },
      publicApprovalProfiles: hasPublicProfiles ? state.publicOpinion.profiles : undefined,
      reality: state.social.reality,
    })
  )
  store.dispatch(finalizeFinale({ seed: state.game.seed }))
  const finale = store.getState().finale
  if (!finale.winnerId || !finale.runnerUpId) {
    throw new Error('The seeded Tribunal could not resolve a winner and runner-up.')
  }
  store.dispatch(finalizeGame({ winnerId: finale.winnerId, runnerUpId: finale.runnerUpId }))
}

test.each([
  { mode: 'voxPopuli', publicMode: false },
  { mode: 'voxPopuli', publicMode: true },
  { mode: 'cupidArrow', publicMode: false },
  { mode: 'cupidArrow', publicMode: true },
] as const)(
  'LIVE follows $mode from launch to winner with Public Mode $publicMode',
  ({ mode, publicMode }) => {
    const { gameUX: previousUX, sim: previousSim } = store.getState().settings
    const vox = mode === 'voxPopuli'
    const seeds = { roster: 0x7e02, season: 0x8330, actor: 0x3c73 }
    window.__E2E__ = true
    window.__bbE2ENewSeason = { rosterSeed: seeds.roster, seasonSeed: seeds.season }
    SocialEngine.init(store)
    store.dispatch(
      setGameUX({
        dramaMode: true,
        dramaModeAdminOverride: true,
        weekendsEnabled: false,
      })
    )
    store.dispatch(setSim({ publicMode, publicModeAdminOverride: true }))
    const observed = new Set<string>()
    const checkpoints = new Set<string>()
    function observe() {
      const state = store.getState()
      const { game } = state
      const actor = game.players.find((p) => !p.isUser && !['evicted', 'jury'].includes(p.status))
      if (!actor) return
      const raw = buildLiveSeasonContext(state, actor.id)
      if (!raw) return
      const moves = getLiveConversationMoves(state, raw)
      const rules = raw.expansionRules
      const latest = raw.publishedResults?.filter((result) => result.day === game.week) ?? []
      const key = [
        raw.day,
        raw.phase,
        rules?.format,
        raw.nomineeIds.join(),
        latest.at(-1)?.id,
        game.voxPopuli?.finaleStage,
      ].join(':')
      if (checkpoints.has(key)) return
      checkpoints.add(key)
      const ask = (text: string) => {
        const request = parseLiveSeasonChatRequest(
          JSON.parse(
            JSON.stringify({
              requestId: 'live-expansion-season',
              kind: 'chat',
              text,
              context: { ...raw, moves },
            })
          )
        )
        expect(request, key).not.toBeNull()
        return {
          answer: getGroundedLiveDialogueText(request!, []),
          rules: (
            JSON.parse(buildLiveSeasonChatInput(request!, []).input).gameRules as string[]
          ).join(' '),
        }
      }

      if (rules?.format === 'vox') {
        expect(raw.lohId).toBeNull()
        expect(raw.actor.ownNominationPlan).toBeUndefined()
        expect(moves.voteTargets).toEqual([])
        expect(moves.nominationLobbyContacts).toEqual([])
        expect(moves.social.ask_loh_target).toBeUndefined()
        if (rules.finaleStage === 'final_vote') {
          const answer = ask('Who decides the winner?')
          expect(answer.answer).toMatch(/audience.*winner/i)
          expect(answer.rules.includes('The Tribunal does not decide the winner')).toBe(true)
          observed.add('public finale')
        } else if (latest.some((item) => item.kind === 'immunity' && item.contestPart === 3)) {
          expect(rules.immunityId).toBeTruthy()
          expect(ask('Who decides the eviction?').answer).toMatch(/audience/)
          expect(ask('Who won round 3?').answer).toMatch(/final immunity/i)
          observed.add('final immunity')
        } else if (rules.finalFour && latest.some((item) => item.kind === 'competition')) {
          const answer = ask('Who won immunity?')
          expect(answer.answer).toMatch(/does not award immunity/)
          expect(answer.rules.includes('one secret nomination choice')).toBe(true)
          observed.add('final four')
        } else if (rules.automaticNomineeId && rules.immunityId && !observed.has('opening')) {
          expect(raw.humanActive).toBe(true)
          const answer = ask('Who is LOH?')
          expect(answer.answer).toMatch(/no LOH in Vox Populi/)
          expect(answer.rules.includes('housemates’ secret nomination ballots')).toBe(true)
          expect(ask('Who did you vote to nominate?').answer).toMatch(/ballots are secret/)
          expect(ask('Who chooses the replacement?').answer).toMatch(/nomination tally/)
          expect(ask('Who is on the block?').answer).toContain(
            raw.cast.find((p) => p.id === rules.automaticNomineeId)?.name
          )
          observed.add('opening')
        }
      } else if (rules?.format === 'cupid') {
        if (rules.pairs.length && !observed.has('pair rules')) {
          expect(raw.humanActive).toBe(true)
          expect(ask('How does Cupid work?').answer).toMatch(/both votes go to the same target/)
          expect(ask('Who is my partner?').answer).toMatch(/are a Cupid pair/)
          observed.add('pair rules')
        }
        if (
          !observed.has('shared leadership') &&
          latest.some(({ kind, holderIds }) => kind === 'loh' && holderIds?.length === 2)
        ) {
          expect(ask('Who won LOH?').answer).toMatch(/share the power/)
          observed.add('shared leadership')
        }
        if (
          !observed.has('shared safety') &&
          latest.some(({ kind, holderIds }) => kind === 'safety' && holderIds?.length === 2)
        ) {
          expect(ask('Who won Safety?').answer).toMatch(/shares the Safety protection/)
          observed.add('shared safety')
        }
        if (
          !observed.has('pair saved') &&
          latest.some(({ kind, targetIds }) => kind === 'public_save' && targetIds.length === 2)
        ) {
          expect(ask('Who did the public save?').answer).toMatch(/public saved .+ and .+/)
          observed.add('pair saved')
        }
        if (latest.some(({ kind, targetIds }) => kind === 'eviction' && targetIds.length === 2)) {
          expect(ask('Who was evicted?').answer).toMatch(/announced exit was .+ and .+/i)
          observed.add('pair eviction')
        }
      } else if (rules?.format === 'cupid_broken' && !observed.has('spell broke')) {
        expect(game.cupidArrow?.eliminatedPairCount).toBeGreaterThanOrEqual(4)
        expect(rules).toEqual({ format: 'cupid_broken' })
        const answer = ask('Can we vote separately now?')
        expect(answer.answer).toMatch(/playing individually/)
        expect(answer.rules).not.toContain('both votes go to the same target')
        expect(ask('Who votes in the finale?').answer).toMatch(/Tribunal/)
        observed.add('spell broke')
      }
      if (rules?.format === 'cupid_broken' && game.phase === 'final3_decision') {
        expect(
          ask('Who votes in the finale?').rules.includes('The Final LOH directly evicts')
        ).toBe(true)
        observed.add('individual finale')
      }
    }

    try {
      launchSeasonWithContestant(
        store.dispatch,
        mode,
        {
          version: 1,
          name: 'Tanya',
          avatar: '/assets/skins/You.png',
          bio: { age: '38', sex: 'Female', location: 'Sofia' },
        },
        []
      )
      expect(store.getState().game.expansionMode).toBe(mode)
      expect(store.getState().game.phase).toBe('season_start')
      store.dispatch(configureClassicLiveChat())
      expect(store.getState().game.liveSeason?.enabled).toBe(true)
      store.dispatch(requestPublicModeChange(publicMode))
      expect(store.getState().game.publicModeEnabled).toBe(publicMode)
      store.dispatch(setLive(true))
      store.dispatch(setWeekendsEnabledForSeason(false))
      if (!vox) {
        const dayOne = store.getState()
        const npc = dayOne.game.players.find((player) => !player.isUser)!
        expect(buildLiveSeasonContext(dayOne, npc.id)?.expansionRules).toEqual({
          format: 'cupid',
          pairs: [],
        })
        store.dispatch(revealCupidArrowVisuals())
      }
      let resolvingIncoming = false
      const unsubscribe = store.subscribeImmediate(() => {
        observe()
        if (resolvingIncoming) return
        resolvingIncoming = true
        try {
          resolveRequiredSimulationConversation(true)
        } finally {
          resolvingIncoming = false
        }
      })
      try {
        store.dispatch(advance())
        for (let cycle = 0; cycle < 30; cycle++) {
          const game = store.getState().game
          if (game.players.some((player) => player.isWinner)) break
          if (game.phase === 'jury') {
            expect(vox).toBe(false)
            resolveFinale()
            break
          }
          const spellBreak = game.tvFeed.find(
            (event) =>
              event.meta?.broadcastTemplateId === 'cupid.spell-broken' &&
              event.meta.broadcastConsumed !== true
          )
          if (spellBreak) {
            store.dispatch(consumeBroadcastEvent(spellBreak.id))
            store.dispatch(finishCupidArrowVisualReturn())
          }
          if (game.phase === 'week_start') runSeededLohCompetition(seeds, 'competent')
          store.dispatch(
            simulateImmediateEliminationCycle(() => resolveRequiredSimulationConversation(true))
          )
        }
      } finally {
        unsubscribe()
      }
      const { game } = store.getState()
      expect(
        game.players.filter((p) => p.isWinner),
        JSON.stringify({
          day: game.week,
          phase: game.phase,
          observed: [...observed],
          nominees: game.nomineeIds,
          pending: game.pendingEviction,
          audience: game.voxPopuli?.awaitingPublicVote,
          voteContext: game.voxPopuli?.publicVoteContext,
          required: selectRequiredIncomingDecision(store.getState())?.type,
          recent: game.tvFeed.slice(-4).map((event) => event.text),
        })
      ).toHaveLength(1)
      if (vox) {
        expect(game.voxPopuli?.status).toBe('complete')
        expect(game.voxPopuli?.finalistIds).toHaveLength(2)
        expect(game.voxPopuli?.winnerId).toBe(game.players.find((p) => p.isWinner)?.id)
        expect([...observed]).toEqual(
          expect.arrayContaining(['opening', 'final four', 'final immunity', 'public finale'])
        )
      } else {
        expect(game.cupidArrow?.status).toBe('broken')
        expect(store.getState().finale.isComplete).toBe(true)
        expect([...observed]).toEqual(
          expect.arrayContaining([
            'pair rules',
            'shared leadership',
            'shared safety',
            'pair eviction',
            'spell broke',
            'individual finale',
          ])
        )
        expect(observed.has('pair saved')).toBe(publicMode)
      }
    } finally {
      store.dispatch(setGameUX(previousUX))
      store.dispatch(setSim(previousSim))
      delete window.__bbE2ENewSeason
      delete window.__E2E__
    }
  },
  120_000
)

function buildOutcome(terminal: string, aiSocialActions: number): SimulationSeasonOutcome {
  const state = store.getState()
  const { game } = state
  const human = game.players.find((player) => player.isUser)
  const humanId = human?.id ?? ''
  const winner = game.players.find((player) => player.isWinner || player.finalRank === 1)
  const activePlayerCount = game.players.filter(
    (player) => player.status !== 'evicted' && player.status !== 'jury'
  ).length
  const humanPlacement = human?.finalRank ?? human?.seasonPlacement ?? null

  return {
    resolved: Boolean(
      winner || (human && ['evicted', 'jury'].includes(human.status) && humanPlacement)
    ),
    terminal,
    humanId: human?.id ?? null,
    humanName: human?.name ?? null,
    humanStatus: human?.status ?? null,
    humanPlacement,
    humanWon: Boolean(human && (human.isWinner || human.finalRank === 1)),
    humanMadeJury: human?.status === 'jury',
    humanReachedFinalThree:
      humanPlacement !== null && humanPlacement <= 3
        ? true
        : Boolean(
            human && human.status !== 'evicted' && human.status !== 'jury' && activePlayerCount <= 3
          ),
    winnerId: winner?.id ?? null,
    winnerName: winner?.name ?? null,
    humanLohWins: human?.stats?.lohWins ?? 0,
    humanPosWins: human?.stats?.posWins ?? 0,
    humanNominations: human?.stats?.timesNominated ?? 0,
    ...aiSocialMetrics(state, humanId, aiSocialActions),
    activePlayerCount,
    week: game.week,
  }
}

function makeReport(
  runIndex: number,
  batchId: string,
  batchRuns: number,
  seeds: SimulationSeeds,
  skill: keyof typeof HUMAN_COMPETITION_SKILL,
  startedAt: Date,
  durationMs: number,
  timeline: TimelineEntry[],
  aiSocialActions: number
): SimulationReport {
  const terminal = store.getState().game.phase === 'jury' ? 'tribunal-complete' : 'season-complete'
  const config: SimulationRunConfig = {
    id: `classic-headless-${batchId}-run-${String(runIndex).padStart(3, '0')}`,
    batchId,
    runIndex,
    batchRuns,
    mode: 'classic',
    entitlement: 'normal',
    personaId: 'headless-threat-targeting',
    seeds,
    viewport: 'compact-mobile',
    objectives: [],
    maxActions: 0,
    maxDays: 40,
    competitionSkill: skill,
    skipCompetitions: true,
    skipOptionalConfessionals: true,
    captureFinalScreenshot: false,
    compactEconomyReport: true,
  }
  const outcome = buildOutcome(terminal, aiSocialActions)
  const game = store.getState().game

  return {
    schemaVersion: 1,
    config,
    startedAt: startedAt.toISOString(),
    finishedAt: new Date().toISOString(),
    durationMs,
    actionCount: timeline.length,
    terminal,
    outcome,
    timeline,
    findings: [
      {
        category: 'observation',
        severity: 'observation',
        message:
          'Headless mode runs production AI social turns with seeded background social events, skill-weighted LOH results, and automatic strategic choices. It skips visible minigame play, optional confessionals, and discretionary human social-resource spending or inbox replies.',
        phase: game.phase,
        day: game.week,
      },
    ],
  }
}

async function runOneSeason(
  runIndex: number,
  batchId: string,
  batchRuns: number,
  seeds: SimulationSeeds,
  skill: keyof typeof HUMAN_COMPETITION_SKILL,
  live?: LiveSimulation,
  strategy?: { publicMode: boolean; observe: (state: RootState) => void }
): Promise<SimulationReport> {
  const originalRandom = Math.random
  const originalDateNow = Date.now
  const random = mulberry32(seeds.actor)
  let clock = 1_800_000_000_000 + (seeds.actor % 1_000_000)
  const startedAt = new Date()
  const startedAtMs = performance.now()
  const timeline: TimelineEntry[] = []
  let aiSocialActions = 0
  // Reality's stream includes gameId. Test-only identities must also replay.
  let identitySequence = 0
  const uuid = vi.spyOn(globalThis.crypto, 'randomUUID').mockImplementation(() => {
    const hex =
      seeds.actor.toString(16).padStart(8, '0') +
      (++identitySequence).toString(16).padStart(24, '0')
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20)}`
  })
  Math.random = random
  Date.now = () => clock++
  let resolvingIncoming = false
  const unsubscribeIncoming = store.subscribeImmediate(() => {
    if (resolvingIncoming) return
    resolvingIncoming = true
    try {
      resolveRequiredSimulationConversation(Boolean(live))
    } finally {
      resolvingIncoming = false
    }
  })
  const unsubscribeStrategy =
    strategy && store.subscribeImmediate(() => strategy.observe(store.getState()))

  try {
    startSeededSeason(seeds, live, strategy?.publicMode)
    const initialState = store.getState().game
    if (initialState.phase !== 'week_start') {
      throw new Error(`Could not start the seeded season; found ${initialState.phase}.`)
    }

    let resolved = false
    for (let cycle = 0; cycle < 24; cycle += 1) {
      const before = store.getState().game
      if (live) {
        expect(before.liveSeason?.enabled).toBe(true)
        expect(before.weekendsEnabledForSeason).toBe(false)
        expect(before.weekendInterlude?.active).not.toBe(true)
      }
      if (before.phase === 'jury') {
        resolveFinale()
        resolved = true
        break
      }
      if (before.seasonFinale?.phase === 'seasonComplete') {
        resolved = true
        break
      }
      if (before.phase !== 'week_start') {
        throw new Error(
          `Headless cycle began at unexpected phase '${before.phase}' on day ${before.week}.`
        )
      }

      const lohWinnerId = runSeededLohCompetition(seeds, skill)
      const lohWinner = store.getState().game.players.find((player) => player.id === lohWinnerId)
      if (!lohWinner)
        throw new Error(`The seeded LOH winner ${lohWinnerId} left the cast unexpectedly.`)
      const afterCompetition = store.getState().game
      store.dispatch(
        simulateImmediateEliminationCycle(() => {
          const currentPhase = store.getState().game.phase
          if (currentPhase === 'social_1' || currentPhase === 'social_2') {
            SocialEngine.startPhase(currentPhase)
            if (live === 'chat') {
              const game = store.getState().game
              const target = game.players.find(
                (player) =>
                  !player.isUser && player.status !== 'evicted' && player.status !== 'jury'
              )
              const human = game.players.find((player) => player.isUser)
              if (target && human && human.status !== 'evicted' && human.status !== 'jury') {
                const userText = 'How are you feeling after the competition?'
                const context = buildLiveSeasonContext(store.getState(), target.id, userText)
                expect(context).not.toBeNull()
                if (!context) throw new Error('An active LIVE social phase needs a context.')
                // A finite fake response exercises real receipt coordination and
                // relationships without a network request or provider budget.
                const receipt = applyLiveConversationReceipt(
                  store.dispatch,
                  store.getState,
                  {
                    requestId: `headless-live:${game.week}:${game.phase}:${target.id}`,
                    seasonId: context.seasonId,
                    day: context.day,
                    phase: context.phase,
                    targetId: context.actor.id,
                    contextKey: getLiveSeasonContextKey(context),
                    kind: 'chat',
                    text: 'I appreciate you checking in. Let’s keep talking.',
                    effect: { warmth: 1, trust: 1, respect: 0, suspicion: 0 },
                  },
                  userText
                )
                expect(receipt?.status).toBe('completed')
                const current = store.getState()
                const guided = getLiveConversationChoices(current, target.id).find(
                  (choice) =>
                    !choice.disabled &&
                    choice.intent.kind === 'social' &&
                    choice.intent.actionId === 'compliment'
                )
                if (guided) {
                  const intent = bindLiveConversationMove(
                    { ...context, moves: getLiveConversationMoves(current, context) },
                    guided.intent
                  )
                  expect(intent).toEqual(guided.intent)
                  if (!intent)
                    throw new Error('A valid Social action was missing from the LIVE moves.')
                  const result = store.dispatch(
                    executeLiveConversationCommand({
                      requestId: `headless-guided:${current.game.week}:${current.game.phase}:${target.id}`,
                      seasonId: current.game.gameId,
                      day: current.game.week,
                      phase: current.game.phase,
                      targetId: target.id,
                      source: 'guided',
                      userText: guided.label,
                      intent,
                    })
                  )
                  expect(['completed', 'declined']).toContain(result.status)
                }
              }
            }
          }
          aiSocialActions += socialAIDriver.runCurrentPhaseSynchronously()
          if (live === 'chat' && (currentPhase === 'social_1' || currentPhase === 'social_2')) {
            const state = store.getState()
            for (const actor of state.game.players.filter(
              (p) => !p.isUser && !['evicted', 'jury'].includes(p.status)
            )) {
              const text = 'Who are we going to eliminate today?'
              const context = buildLiveSeasonContext(state, actor.id, text)
              if (!context?.humanActive) continue
              const request = JSON.parse(
                JSON.stringify({
                  requestId: 'headless-chat-wire',
                  kind: 'chat',
                  text,
                  context: { ...context, moves: getLiveConversationMoves(state, context) },
                })
              )
              expect(
                parseLiveSeasonChatRequest(request),
                `LIVE chat wire contract on day ${state.game.week} ${currentPhase} for ${actor.id}`
              ).not.toBeNull()
            }
          }
        })
      )
      const after = store.getState().game
      timeline.push({
        atMs: Math.round(performance.now() - startedAtMs),
        action: `seeded LOH result: ${lohWinner.name}; ${before.week} to ${after.week}`,
        module: 'competition and strategy',
        phase: after.phase,
        day: after.week,
        note: `${after.players.filter((player) => player.status === 'evicted' || player.status === 'jury').length} contestants have exited.`,
      })

      if (after.phase === 'jury') {
        resolveFinale()
        resolved = true
        break
      }
      if (after.seasonFinale?.phase === 'seasonComplete') {
        resolved = true
        break
      }
      if (after.phase !== 'week_start' || after.week <= before.week) {
        const blockers = {
          pendingEviction: after.pendingEviction,
          voteResults: after.voteResults != null,
          evictionSplashId: after.evictionSplashId,
          evictionOverlayPlayerId: after.evictionOverlayPlayerId,
          awaitingHumanVote: after.awaitingHumanVote,
          awaitingTieBreak: after.awaitingTieBreak,
          weekendInterlude: after.weekendInterlude?.active,
          twinShock: after.twinShock,
          seasonFinale: after.seasonFinale?.phase,
        }
        throw new Error(
          `Seeded season stalled on day ${after.week} at '${after.phase}' after LOH winner ${lohWinner.name}; last LOH phase was '${afterCompetition.phase}'. Blockers: ${JSON.stringify(blockers)}`
        )
      }
    }

    if (!resolved) {
      const stalled = store.getState().game
      throw new Error(
        `Seeded season exceeded 24 cycles at day ${stalled.week}, phase '${stalled.phase}'.`
      )
    }

    const report = makeReport(
      runIndex,
      batchId,
      batchRuns,
      seeds,
      skill,
      startedAt,
      Math.round(performance.now() - startedAtMs),
      timeline,
      aiSocialActions
    )
    if (!report.outcome?.resolved) {
      throw new Error(`Seed ${seeds.season} ended without a resolved human outcome.`)
    }
    return report
  } finally {
    unsubscribeStrategy?.()
    unsubscribeIncoming()
    socialAIDriver.stop()
    uuid.mockRestore()
    Math.random = originalRandom
    Date.now = originalDateNow
  }
}

function requiredHeadlessMode(): void {
  const requestedMode = process.env.SEASON_SIM_MODE
  if (requestedMode && requestedMode !== 'classic') {
    throw new Error(
      `Headless seeded seasons currently support only Classic mode; received '${requestedMode}'.`
    )
  }
}

test(
  'runs seeded Classic seasons with production AI social turns',
  async () => {
    requiredHeadlessMode()
    const runs = readPositiveInt('SEASON_SIM_RUNS', 1)
    const offset = Number(process.env.SEASON_SIM_RUN_OFFSET ?? 0)
    const batchRuns = readPositiveInt('SEASON_SIM_BATCH_RUNS', runs)
    if (!Number.isInteger(offset) || offset < 0 || offset + runs > batchRuns)
      throw new Error('Invalid simulation run offset')
    const batchId = process.env.SEASON_SIM_BATCH_ID ?? `headless-${Date.now().toString(36)}`
    const skill =
      (process.env.SEASON_SIM_COMPETITION_SKILL as
        | keyof typeof HUMAN_COMPETITION_SKILL
        | undefined) ?? 'competent'
    if (!(skill in HUMAN_COMPETITION_SKILL)) {
      throw new Error(`Unsupported SEASON_SIM_COMPETITION_SKILL '${skill}'.`)
    }
    const baseSeeds = {
      roster: readSeed('SEASON_SIM_ROSTER_SEED', 0x4f1bbcdc),
      season: readSeed('SEASON_SIM_SEASON_SEED', 0x6d2b79f5),
      actor: readSeed('SEASON_SIM_ACTOR_SEED', 0x7a11ce42),
    }
    const outputDirectory = path.join('test-results', 'season-sim-headless', batchId)
    await mkdir(outputDirectory, { recursive: true })
    const summaries: string[] = []
    const originalConsoleLog = console.log
    const originalConsoleInfo = console.info
    const originalConsoleDebug = console.debug
    const originalConsoleTable = console.table
    const originalConsoleGroupCollapsed = console.groupCollapsed
    const originalConsoleGroupEnd = console.groupEnd
    console.log = (...args: unknown[]) => {
      const message = String(args[0] ?? '')
      if (
        message.startsWith('[SoundManager]') ||
        message.startsWith('[ads]') ||
        message.startsWith('[applyMinigameWinner]') ||
        message.startsWith('[applyLohWinner]') ||
        message.startsWith('[gameSlice]')
      ) {
        return
      }
      originalConsoleLog(...args)
    }
    console.info = () => undefined
    console.debug = () => undefined
    console.table = () => undefined
    console.groupCollapsed = () => undefined
    console.groupEnd = () => undefined

    try {
      for (let runIndex = 1; runIndex <= runs; runIndex += 1) {
        const seeds = seedsForRepeat(baseSeeds, offset + runIndex - 1)
        const report = await runOneSeason(offset + runIndex, batchId, batchRuns, seeds, skill)
        const reportPath = path.join(
          outputDirectory,
          `run-${String(offset + runIndex).padStart(3, '0')}.json`
        )
        await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8')
        const outcome = report.outcome!
        expect(outcome.aiSocialActions).toBeGreaterThan(0)
        summaries.push(
          `HEADLESS_SEASON ${offset + runIndex}/${batchRuns}: seed ${seeds.season} → ${outcome.humanWon ? 'human win' : `place ${outcome.humanPlacement ?? 'unknown'}`} in ${report.durationMs}ms`
        )
        if (runIndex % 10 === 0) originalConsoleLog(`Completed ${runIndex}/${runs} seeded seasons.`)
      }
    } finally {
      console.log = originalConsoleLog
      console.info = originalConsoleInfo
      console.debug = originalConsoleDebug
      console.table = originalConsoleTable
      console.groupCollapsed = originalConsoleGroupCollapsed
      console.groupEnd = originalConsoleGroupEnd
    }

    console.log(summaries.join('\n'))
    expect(summaries).toHaveLength(runs)
  },
  60 * 60_000
)

test('completes a full LIVE Classic season with real social effects, autonomous play and a finale', async () => {
  const muted = ['log', 'info', 'debug', 'table', 'groupCollapsed', 'groupEnd'].map((method) =>
    vi.spyOn(console, method as 'log').mockImplementation(() => undefined)
  )
  try {
    const report = await runOneSeason(
      1,
      'live-full-season-regression',
      1,
      { roster: 0x4f1bbcdc, season: 0x6d2b79f5, actor: 0x7a11ce42 },
      'competent',
      'chat'
    )
    const game = store.getState().game
    expect(game.liveSeason).toMatchObject({ version: 1, enabled: true, weekendsEnabled: false })
    expect(game.liveSeason?.appliedReplyIds.length).toBeGreaterThan(0)
    const conversations = game.liveSeason?.conversationEntries ?? []
    expect(
      conversations.some((entry) => entry.source === 'ai' && entry.status === 'completed')
    ).toBe(true)
    expect(
      conversations.some((entry) => entry.source === 'guided' && entry.intent?.kind === 'social')
    ).toBe(true)
    expect(
      conversations.some((entry) => entry.source === 'guided' && entry.intent?.kind === 'incoming')
    ).toBe(true)
    expect(game.week).toBeGreaterThan(1)
    expect(report.outcome?.winnerId).toBeTruthy()
    expect(report.outcome?.resolved).toBe(true)
    expect(report.outcome?.aiSocialActions).toBeGreaterThan(0)
    expect(report.outcome?.activePlayerCount).toBe(2)
    expect(game.players.some((player) => player.status === 'jury')).toBe(true)
    expect(game.weekendInterlude?.active).not.toBe(true)
  } finally {
    muted.forEach((spy) => spy.mockRestore())
  }
}, 120_000)

test.each([false, true])(
  'plays a full LIVE season with Public Mode %s and observes strategy at each result',
  async (publicMode) => {
    const muted = ['log', 'info', 'debug', 'table', 'groupCollapsed', 'groupEnd'].map((method) =>
      vi.spyOn(console, method as 'log').mockImplementation(() => undefined)
    )
    const observed = new Set<string>()
    const revealedDays = new Set<number>()
    const hiddenDays = new Set<number>()
    const safetyDays = new Set<number>()
    const ballotDays = new Set<number>()
    try {
      const report = await runOneSeason(
        1,
        'npc-strategy-full-season',
        1,
        { roster: 0x4f1bbcdc, season: 0x6d2b79f5, actor: 0x7a11ce42 },
        'competent',
        'chat',
        {
          publicMode,
          observe(state) {
            const { game, publicOpinion } = state
            const plan = game.npcPlanning
            if (
              !plan ||
              plan.gameId !== game.gameId ||
              plan.day !== game.week ||
              game.publicModeEnabled !== publicMode
            )
              return
            const newPlan = !observed.has(plan.checkpoint)
            if (newPlan) {
              observed.add(plan.checkpoint)
              for (const [id, decision] of Object.entries(plan.plans)) {
                expect(
                  game.players.find((player) => player.id === id && !player.isUser)
                ).toBeDefined()
                expect(decision.moves).toHaveLength(3)
                if (
                  plan.reason === 'public_save' ||
                  plan.reason === 'safety_result' ||
                  plan.reason === 'vote'
                ) {
                  const ballot = decision.moves.find((move) => move.decision === 'eviction')
                  if (ballot?.targetId && game.nomineeIds.length > 0) {
                    expect(game.nomineeIds).toContain(ballot.targetId)
                    if (
                      game.publicSavedNomineeId &&
                      !game.nomineeIds.includes(game.publicSavedNomineeId)
                    )
                      expect(ballot.targetId).not.toBe(game.publicSavedNomineeId)
                    if (game.povSavedId) expect(ballot.targetId).not.toBe(game.povSavedId)
                  }
                }
              }
              if (plan.reason === 'safety_result') safetyDays.add(game.week)
              if (plan.reason === 'vote') ballotDays.add(game.week)
            }
            if (!publicMode || !['week_start', 'pos_comp_announcement'].includes(game.phase)) return
            const ownId = game.players.find((player) => player.isUser)?.id
            const publication = publicOpinion.publishedStandings
            const profiles = publicOpinion.profiles
            if (Object.keys(profiles).length < 2) return
            if (game.phase === 'week_start' && !hiddenDays.has(game.week)) {
              hiddenDays.add(game.week)
              expect(
                readPublicStandings(game, profiles, ownId, publication).rows.every(
                  ({ standing }) => !standing || standing.playerId === ownId
                )
              ).toBe(true)
            }
            if (
              publication?.gameId === game.gameId &&
              publication.day === game.week &&
              !revealedDays.has(game.week)
            ) {
              revealedDays.add(game.week)
              expect(game.publicSavedNomineeId).toBeTruthy()
              expect(
                readPublicStandings(game, profiles, ownId, publication).rows.every(
                  ({ standing }) => standing !== null
                )
              ).toBe(true)
            }
          },
        }
      )
      expect(report.outcome?.winnerId).toBeTruthy()
      expect(report.outcome?.resolved).toBe(true)
      expect(report.outcome?.aiSocialActions).toBeGreaterThan(0)
      expect(safetyDays.size).toBeGreaterThan(2)
      expect(ballotDays.size).toBeGreaterThan(2)
      const saveReceipts = store
        .getState()
        .game.history.filter((event) => event.type === 'seasonReceipt:publicSave')
      if (publicMode) {
        expect(saveReceipts.length).toBeGreaterThan(2)
        expect(revealedDays.size).toBeGreaterThan(2)
        expect([...revealedDays].some((day) => hiddenDays.has(day + 1))).toBe(true)
      } else expect(saveReceipts).toHaveLength(0)
    } finally {
      muted.forEach((spy) => spy.mockRestore())
    }
  },
  120_000
)

test.each([false, true])(
  'completes full autonomous LIVE seasons with Public Mode %s',
  async (publicMode) => {
    const muted = ['log', 'info', 'debug', 'table', 'groupCollapsed', 'groupEnd'].map((method) =>
      vi.spyOn(console, method as 'log').mockImplementation(() => undefined)
    )
    const runs = Number(process.env.SEASON_AUTONOMY_RUNS ?? 1)
    const base = { roster: 0x4f1bbcdc, season: 0x6d2b79f5, actor: 0x7a11ce42 }
    const previousSettings = store.getState().settings.gameUX
    try {
      for (let index = 0; index < runs; index++) {
        const exchanges = new Set<string>()
        const awards = new Set<string>()
        const saves = new Set<string>()
        const grounded = new Set<string>()
        let lastReality: RootState['social']['reality'] | undefined
        let lastResults: GameState['publishedResults']
        const report = await runOneSeason(
          index + 1,
          'live-autonomy',
          runs,
          seedsForRepeat(base, index),
          'competent',
          'autonomy',
          {
            publicMode,
            observe(state) {
              const { game, social } = state
              if (lastReality !== social.reality) {
                lastReality = social.reality
                for (const event of lastReality.events) {
                  if (event.tags.includes('BACKGROUND_EXCHANGE')) exchanges.add(event.id)
                }
              }
              if (lastResults === game.publishedResults) return
              lastResults = game.publishedResults
              const latest = readPublishedResults(game).at(-1)
              if (!latest || latest.day !== game.week) return
              if (latest.kind === 'public_save') saves.add(latest.id)
              if (latest.kind !== 'loh' && latest.kind !== 'safety') return
              awards.add(latest.id)
              const winner = game.players.find(({ id }) => id === latest.actorIds[0])
              const actor = game.players.find(
                ({ id, isUser, status }) =>
                  id !== winner?.id && !isUser && status !== 'evicted' && status !== 'jury'
              )
              if (!actor || !winner || grounded.has(latest.id)) return
              const context = buildLiveSeasonContext(state, actor.id)
              if (!context?.humanActive || game.coLohIds?.length) return
              expect(context.publishedResults?.find(({ id }) => id === latest.id)).toBeDefined()
              const answer = getGroundedLiveDialogueText(
                { requestId: 'live-autonomy-result', kind: 'chat', text: 'Who just won?', context },
                []
              )
              expect(answer).toContain(winner.isUser ? 'You won' : winner.name)
              grounded.add(latest.id)
            },
          }
        )
        expect(report.outcome?.winnerId).toBeTruthy()
        expect(report.outcome?.resolved).toBe(true)
        expect(store.getState().game.liveSeason?.houseStoryVersion).toBe(2)
        expect(store.getState().game.liveSeason?.classicHybrid).toBe(true)
        expect(awards.size).toBeGreaterThan(2)
        expect(grounded.size).toBeGreaterThan(0)
        expect(exchanges.size).toBeGreaterThan(0)
        if (publicMode) expect(saves.size).toBeGreaterThan(0)
        else expect(saves.size).toBe(0)
      }
    } finally {
      store.dispatch(setGameUX(previousSettings))
      muted.forEach((spy) => spy.mockRestore())
    }
  },
  60 * 60_000
)

test('resolves two connected house stories in a full LIVE season without a model', async () => {
  const muted = ['log', 'info', 'debug', 'table', 'groupCollapsed', 'groupEnd'].map((method) =>
    vi.spyOn(console, method as 'log').mockImplementation(() => undefined)
  )
  const fetchAttempts = vi
    .spyOn(globalThis, 'fetch')
    .mockResolvedValue(new Response(null, { status: 503 }))
  const storyLog = new Map<string, TvEvent>()
  let latestFeed: TvEvent[] | undefined
  const unsubscribe = store.subscribeImmediate(() => {
    const { tvFeed } = store.getState().game
    if (tvFeed === latestFeed) return
    latestFeed = tvFeed
    for (const event of tvFeed) {
      if (event.id.startsWith('live-story:')) storyLog.set(event.id, event)
    }
  })
  try {
    const report = await runOneSeason(
      1,
      'live-house-stories-regression',
      1,
      { roster: 0x4f1bbcdc, season: 0x6d2b79f5, actor: 0x7a11ce42 },
      'competent',
      'stories'
    )
    const { game, social } = store.getState()
    const human = game.players.find((player) => player.isUser)!
    const ids = houseStoryThreadIds(game.gameId)
    const { threads, promises, grievances } = social.reality
    const confidence = threads[ids.confidence]
    const cooperation = threads[ids.cooperation]
    expect([confidence?.status, cooperation?.status]).toEqual(['RESOLVED', 'RESOLVED'])
    expect(promises[confidence.relatedPromiseIds[0]]?.status).toBe('BROKEN')
    expect(grievances[`${confidence.relatedPromiseIds[0]}:grievance`]).toBeDefined()
    expect([...confidence.participantIds, ...cooperation.participantIds]).not.toContain(human.id)
    expect(confidence.houseStoryBeats?.map(({ day }) => day)).toContain(3)
    const publicStories = visibleHouseStories(social.reality, game.gameId, human.id)
    expect(publicStories).toHaveLength(2)
    expect(publicStories.flatMap(({ beats }) => beats.map(({ kind }) => kind))).not.toContain(
      'leak'
    )
    const confrontation = publicStories[0].beats.find(({ kind }) => kind === 'confrontation')
    expect(confrontation?.day).toBe(2)
    expect(publicStories[1].beats.some(({ eventId }) => eventId === confrontation?.eventId)).toBe(
      true
    )
    expect(['WITHDRAWN', 'CONDITIONAL']).toContain(cooperation.stage)
    const loggedScenes = [...storyLog.values()]
    expect(loggedScenes).toHaveLength(4)
    expect(loggedScenes.every(({ channels }) => channels?.includes('mainLog'))).toBe(true)
    expect(loggedScenes.some(({ text }) => text.includes('When did I ever say that?'))).toBe(true)
    expect(loggedScenes.some(({ text }) => text.includes('round up votes against you'))).toBe(false)
    expect(report.outcome?.resolved).toBe(true)
    expect(report.outcome?.winnerId).toBeTruthy()
    expect(game.liveSeason?.appliedReplyIds).toEqual([])
    expect(fetchAttempts).not.toHaveBeenCalled()
  } finally {
    unsubscribe()
    fetchAttempts.mockRestore()
    muted.forEach((spy) => spy.mockRestore())
  }
}, 120_000)

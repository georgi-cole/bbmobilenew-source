import { describe, expect, it } from 'vitest'
import {
  advanceLiveNominations,
  createLiveNominationFixture,
} from '../../server/live/nominationAuthority'
import {
  advanceLiveSafety,
  applyLiveSafetyCompetition,
  applyLiveSafetyDecision,
  assertLiveSafetyState,
  beginLiveSafety,
  getLiveSafetyView,
  noteLiveSafetySocialCommandApplied,
  type LiveSafetyCompetitionInput,
} from '../../server/live/safetyAuthority'
import { applyLiveSocialCommand, continueLiveSeasonWithSimulation } from '../../src/live/authority'
import { buildRpsCompetitionResult } from '../../src/minigames/socialChallenges/rps/result'
import { advanceClassicGameSeed } from '../../src/store/classicNominationEntry'
import {
  appliedSafety,
  createSafetyFixture,
  finishSafetyCeremony,
  playSafetyCompetition,
} from './safetyFixture'

function competitionStart(seed = 17, humanLoh = false) {
  let state = createSafetyFixture({ seed, humanLoh })
  state = appliedSafety(advanceLiveSafety(state.gameplay, state.authority))
  return appliedSafety(advanceLiveSafety(state.gameplay, state.authority))
}

function ceremonyDecision(seed: number, humanLoh = false) {
  let state = playSafetyCompetition(createSafetyFixture({ seed, humanLoh }))
  state = appliedSafety(advanceLiveSafety(state.gameplay, state.authority))
  return appliedSafety(advanceLiveSafety(state.gameplay, state.authority))
}

describe('restricted server-authoritative ordinary Safety', () => {
  it('requires explicit completed-nomination promotion and leaves seed/domain untouched', () => {
    const opening = createLiveNominationFixture()
    expect(beginLiveSafety(opening.gameplay, opening.authority)).toEqual({
      status: 'rejected',
      reason: 'closed_window',
    })
    const first = advanceLiveNominations(opening.gameplay, opening.authority)
    if (first.status !== 'applied') throw new Error(first.reason)
    const nominations = advanceLiveNominations(first.gameplay, first.authority)
    if (nominations.status !== 'applied') throw new Error(nominations.reason)
    const original = structuredClone(nominations)
    const promoted = appliedSafety(beginLiveSafety(nominations.gameplay, nominations.authority))
    expect(nominations).toEqual(original)
    expect(promoted.gameplay.phase).toBe('nomination_results')
    expect(promoted.gameplay.seed).toBe(nominations.gameplay.seed)
    expect(promoted.authority.domain).toEqual(nominations.authority.domain)
    expect(promoted.authority.simulation).toEqual(nominations.authority.simulation)
    expect(promoted.authority.revision).toBe(nominations.authority.revision + 1)
    for (const id of nominations.gameplay.nomineeIds)
      expect(promoted.authority.actors[id].resources.energy).toBe(
        nominations.authority.actors[id].resources.energy + 3
      )
    expect(promoted.gameplay.weekendsEnabledForSeason).toBe(false)
  })

  it('starts the real eight-player RPS without accepting a random or uploaded winner', () => {
    const state = competitionStart()
    const before = structuredClone(state)
    expect(advanceLiveSafety(state.gameplay, state.authority)).toEqual({
      status: 'rejected',
      reason: 'pending_work',
    })
    const view = getLiveSafetyView(state.gameplay, state.authority)
    expect(view.competition?.pairs.flat()).toHaveLength(8)
    for (const input of [
      { challengeId: view.competition!.id, kind: 'choose', hand: 'rock', winnerId: 'human' },
      { challengeId: view.competition!.id, kind: 'choose', hand: 'rock', seed: 123 },
      { challengeId: view.competition!.id, kind: 'choose', hand: 'lizard' },
      { challengeId: view.competition!.id, kind: 'choose', hand: 'rock', wager: 101 },
      { challengeId: view.competition!.id, kind: 'choose', hand: 'rock', wager: 4 },
      { challengeId: view.competition!.id, kind: 'choose', hand: 'rock', wager: 5.1 },
      { challengeId: view.competition!.id, kind: 'choose', hand: 'rock', buyLife: true },
      { challengeId: 'different', kind: 'choose', hand: 'rock' },
      { challengeId: view.competition!.id, kind: 'advance' },
    ])
      expect(
        applyLiveSafetyCompetition(
          state.gameplay,
          state.authority,
          input as LiveSafetyCompetitionInput
        )
      ).toEqual({ status: 'rejected', reason: 'invalid_command' })
    expect(state).toEqual(before)
    expect(JSON.stringify(view)).not.toMatch(
      /"(?:seed|waves|openingEnergySpend|lohNominationPlan|decisionReasons|lohSafetyAdvice|domain|authority)"\s*:/
    )
  })

  it('refuses Ambush plans until the reveal and narration acknowledgement adapter exists', () => {
    const opening = createLiveNominationFixture()
    const prepared = advanceLiveNominations(opening.gameplay, opening.authority)
    if (prepared.status !== 'applied') throw new Error(prepared.reason)
    const locked = advanceLiveNominations(prepared.gameplay, prepared.authority)
    if (locked.status !== 'applied') throw new Error(locked.reason)
    const ambush = structuredClone(locked)
    ambush.gameplay.lohNominationPlan!.strategy = 'backdoor'
    expect(beginLiveSafety(ambush.gameplay, ambush.authority)).toEqual({
      status: 'rejected',
      reason: 'unsupported_snapshot',
    })
    const pendingReveal = structuredClone(locked)
    pendingReveal.gameplay.lohNominationPlan!.revealPending = true
    expect(beginLiveSafety(pendingReveal.gameplay, pendingReveal.authority)).toEqual({
      status: 'rejected',
      reason: 'unsupported_snapshot',
    })
    const promoted = createSafetyFixture()
    promoted.gameplay.lohNominationPlan!.strategy = 'backdoor'
    expect(() => assertLiveSafetyState(promoted.gameplay, promoted.authority)).toThrow(
      'Unsupported'
    )
  })

  it('persists each minigame step and projects only settled hands with an unchanged campaign seed', () => {
    const start = competitionStart(24)
    const view = getLiveSafetyView(start.gameplay, start.authority)
    expect(view.competition!.results).toEqual([])
    const round = appliedSafety(
      applyLiveSafetyCompetition(start.gameplay, start.authority, {
        challengeId: view.competition!.id,
        kind: 'choose',
        hand: 'rock',
      })
    )
    expect(round.gameplay.seed).toBe(start.gameplay.seed)
    expect(round.authority.revision).toBe(start.authority.revision + 1)
    expect(getLiveSafetyView(round.gameplay, round.authority).competition).toMatchObject({
      phase: 'duel-reveal',
      awaitingYourChoice: false,
      canAdvance: true,
    })
    expect(round.gameplay.competition!.tournament.results).toHaveLength(4)
    const restarted = JSON.parse(JSON.stringify(round)) as typeof round
    expect(playSafetyCompetition(restarted)).toEqual(playSafetyCompetition(round))
    const result = playSafetyCompetition(restarted)
    expect(result.gameplay.posWinnerId).toBe('human')
    expect(result.gameplay.seed).toBe(start.gameplay.seed)
    expect(result.gameplay.competition!.result).toEqual(
      buildRpsCompetitionResult(result.gameplay.competition!.tournament, 'human')
    )
    expect(result.gameplay.players.find((player) => player.id === 'human')?.stats.posWins).toBe(1)
    expect(
      result.authority.domain.events.filter((event) => event.type === 'CEREMONY_POWER_WON')
    ).toHaveLength(0)
    expect(
      applyLiveSafetyCompetition(result.gameplay, result.authority, {
        challengeId: view.competition!.id,
        kind: 'advance',
      })
    ).toEqual({ status: 'rejected', reason: 'closed_window' })
  })

  it('blocks phase advance for a human decision, records decline once and expires only the badge', () => {
    const decision = ceremonyDecision(24)
    expect(decision.gameplay.awaitingPovDecision).toBe(true)
    expect(advanceLiveSafety(decision.gameplay, decision.authority)).toEqual({
      status: 'rejected',
      reason: 'pending_work',
    })
    const held = appliedSafety(
      applyLiveSafetyDecision(decision.gameplay, decision.authority, { kind: 'use', use: false })
    )
    expect(held.gameplay.seed).toBe(decision.gameplay.seed)
    const finished = appliedSafety(advanceLiveSafety(held.gameplay, held.authority))
    expect(finished.gameplay.phase).toBe('social_2')
    expect(finished.gameplay.nomineeIds).toEqual(decision.gameplay.nomineeIds)
    expect(finished.gameplay.posWinnerId).toBe('human')
    expect(finished.gameplay.players.find((player) => player.id === 'human')?.status).toBe('active')
    expect(finished.authority.actors.human.roles).toEqual(['active', 'pos'])
    expect(
      finished.authority.domain.events.filter((event) => event.type === 'CEREMONY_SAFETY_DECLINED')
    ).toHaveLength(1)
    expect(advanceLiveSafety(finished.gameplay, finished.authority)).toEqual({
      status: 'rejected',
      reason: 'closed_window',
    })
  })

  it('uses explicit human save and two deterministic AI replacement checkpoints', () => {
    const decision = ceremonyDecision(24)
    const use = appliedSafety(
      applyLiveSafetyDecision(decision.gameplay, decision.authority, { kind: 'use', use: true })
    )
    expect(use.gameplay.awaitingPovSaveTarget).toBe(true)
    expect(
      applyLiveSafetyDecision(use.gameplay, use.authority, { kind: 'save', targetId: 'lia' })
    ).toEqual({ status: 'rejected', reason: 'invalid_target' })
    const saveId = use.gameplay.nomineeIds[0]
    const saved = appliedSafety(
      applyLiveSafetyDecision(use.gameplay, use.authority, { kind: 'save', targetId: saveId })
    )
    expect(saved.gameplay.seed).toBe(use.gameplay.seed)
    expect(saved.gameplay.aiReplacementStep).toBe(1)
    const beforeReplacement = structuredClone(saved)
    const announced = appliedSafety(advanceLiveSafety(saved.gameplay, saved.authority))
    expect(saved).toEqual(beforeReplacement)
    expect(announced.gameplay.aiReplacementStep).toBe(2)
    expect(announced.gameplay.seed).toBe(advanceClassicGameSeed(saved.gameplay.seed))
    expect(announced.gameplay.nomineeIds).toEqual(saved.gameplay.nomineeIds)
    const replaced = appliedSafety(advanceLiveSafety(announced.gameplay, announced.authority))
    expect(replaced.gameplay.seed).toBe(advanceClassicGameSeed(announced.gameplay.seed))
    expect(replaced.gameplay.nomineeIds).toHaveLength(2)
    expect(replaced.gameplay.nomineeIds).not.toContain(saveId)
    expect(replaced.gameplay.nomineeIds).not.toContain('lia')
    expect(replaced.gameplay.nomineeIds).not.toContain('human')
    expect(replaced.gameplay.currentWeekNominationRecord).toEqual(
      decision.gameplay.currentWeekNominationRecord
    )
    const finished = finishSafetyCeremony(replaced)
    expect(
      finished.authority.domain.events.filter((event) => event.type === 'CEREMONY_SAFETY_USED')
    ).toHaveLength(1)
    expect(
      finished.authority.domain.events.filter(
        (event) => event.type === 'CEREMONY_NOMINATIONS_LOCKED'
      )
    ).toHaveLength(2)
    expect(finished.authority.simulation).toEqual(decision.authority.simulation)
  })

  it('forces a nominated winner to self-save and validates a human LOH replacement', () => {
    const decision = ceremonyDecision(2, true)
    expect(decision.gameplay.posWinnerId).toBe('rae')
    expect(decision.gameplay.povProtectedIds).toEqual(['rae'])
    expect(decision.gameplay.safetySaveChoices).toEqual([
      { day: decision.gameplay.week, actorId: 'rae', targetId: 'rae', reason: 'self_preservation' },
    ])
    expect(getLiveSafetyView(decision.gameplay, decision.authority)).not.toHaveProperty(
      'safetySaveChoices'
    )
    expect(decision.gameplay.replacementNeeded).toBe(true)
    expect(decision.gameplay.awaitingPovDecision).toBe(false)
    for (const targetId of ['rae', 'human', 'finn', 'missing'])
      expect(
        applyLiveSafetyDecision(decision.gameplay, decision.authority, {
          kind: 'replace',
          targetId,
        })
      ).toEqual({ status: 'rejected', reason: 'invalid_target' })
    const replaced = appliedSafety(
      applyLiveSafetyDecision(decision.gameplay, decision.authority, {
        kind: 'replace',
        targetId: 'lia',
      })
    )
    expect(replaced.gameplay.seed).toBe(decision.gameplay.seed)
    expect(replaced.gameplay.povSavedId).toBe(null)
    expect(replaced.gameplay.povProtectedIds).toEqual(['rae'])
    expect(replaced.gameplay.nomineeIds).toEqual(['finn', 'lia'])
    const finished = finishSafetyCeremony(replaced)
    expect(
      finished.authority.domain.events.find((event) => event.type === 'CEREMONY_SAFETY_USED')
    ).toMatchObject({
      targetIds: ['rae'],
      safetySaveChoices: [{ targetId: 'rae', reason: 'self_preservation' }],
    })
    expect(
      finished.gameplay.players.find((player) => player.id === 'lia')?.stats.timesNominated
    ).toBe(1)
  })

  it('keeps canonical social effects and cooldowns when the season switches to simulation', () => {
    const start = createSafetyFixture()
    const access = {
      authenticatedAccountId: start.authority.ownerAccountId,
      enabledForAccount: true,
    }
    const command = {
      requestId: 'safety-social',
      expectedRevision: start.authority.revision,
      actionId: 'compliment' as const,
      targetId: 'rae',
    }
    const social = applyLiveSocialCommand(start.authority, access, command)
    if (social.status !== 'applied') throw new Error(social.status)
    const game = noteLiveSafetySocialCommandApplied(
      start.gameplay,
      start.authority,
      social.state,
      command
    )
    expect(game).toEqual(start.gameplay)
    const simulated = continueLiveSeasonWithSimulation(social.state, 'confirmed_total_budget')
    expect(simulated.domain).toEqual(social.state.domain)
    expect(simulated.receipts).toEqual(social.state.receipts)
    const advanced = appliedSafety(advanceLiveSafety(game, simulated))
    expect(advanced.authority.controllerMode).toBe('SIMULATED_ONLINE')
    expect(advanced.authority.domain.relationships).toEqual(simulated.domain.relationships)
  })

  it('fails closed on unsupported schedulers, saved state corruption and local controller', () => {
    const start = createSafetyFixture()
    expect(
      advanceLiveSafety(start.gameplay, { ...start.authority, controllerMode: 'SIMULATED_LOCAL' })
    ).toEqual({ status: 'rejected', reason: 'local_controller' })
    const pending = structuredClone(start)
    pending.gameplay.pendingNarration = true
    expect(advanceLiveSafety(pending.gameplay, pending.authority)).toEqual({
      status: 'rejected',
      reason: 'pending_work',
    })
    const corruptions = [
      { ...start.gameplay, weekendsEnabledForSeason: true },
      { ...start.gameplay, strategicCheckpoints: 'RUNNING' },
      { ...start.gameplay, publicModeEnabled: true },
      { ...start.gameplay, specialVeto: { activeType: 'diamond' } },
      { ...start.gameplay, povProtectedIds: ['missing'] },
      { ...start.gameplay, awaitingPovDecision: true },
      { ...start.gameplay, schedulers: { ...start.gameplay.schedulers, incomingQueue: [{}] } },
    ]
    for (const game of corruptions)
      expect(advanceLiveSafety(game as typeof start.gameplay, start.authority)).toEqual({
        status: 'rejected',
        reason: 'unsupported_snapshot',
      })
    const finished = playSafetyCompetition(start)
    finished.gameplay.competition!.result!.completion.authoritativeWinnerId = 'human'
    expect(() => assertLiveSafetyState(finished.gameplay, finished.authority)).toThrow(
      'Unsupported'
    )
  })
})

import { describe, expect, it } from 'vitest'
import {
  advanceClassicGameSeed,
  hasPendingGameAdvanceDecision,
  planClassicNominationEntry,
  type ClassicNominationEntryInput,
  type GameAdvanceDecisionState,
} from '../store/classicNominationEntry'

function entry(): ClassicNominationEntryInput {
  return {
    gameId: 'live-nomination-entry',
    week: 1,
    phase: 'social_1',
    seed: 42,
    lohId: 'lia',
    players: [
      { id: 'human', name: 'Georgi', status: 'active' },
      { id: 'lia', name: 'Lia', status: 'loh' },
      { id: 'rae', name: 'Rae', status: 'active' },
      { id: 'finn', name: 'Finn', status: 'active' },
    ],
    nomineeIds: [],
    pendingNarration: false,
    weekendsEnabledForSeason: false,
  }
}

describe('shared Classic nomination entry', () => {
  it('prepares the existing next phase, one game RNG draw and the catalogued introduction', () => {
    const state = entry()
    const before = structuredClone(state)
    expect(planClassicNominationEntry(state)).toEqual({
      status: 'ready',
      fromPhase: 'social_1',
      phase: 'nominations',
      seed: 2581720956,
      lohId: 'lia',
      broadcast: {
        text: 'Lia is preparing the nomination ceremony. 🎯',
        type: 'game',
        phase: 'nominations',
        templateId: 'nominations.preparing',
      },
    })
    expect(state).toEqual(before)
    expect(planClassicNominationEntry(state)).toEqual(planClassicNominationEntry(before))
    expect(advanceClassicGameSeed(42)).toBe(2581720956)
  })

  it('requires canonical narration and incoming decisions to finish before the phase changes', () => {
    expect(planClassicNominationEntry({ ...entry(), pendingNarration: true })).toEqual({
      status: 'rejected',
      reason: 'pending_narration',
    })
    expect(planClassicNominationEntry({ ...entry(), pendingIncomingDecision: true })).toEqual({
      status: 'rejected',
      reason: 'pending_decision',
    })
  })

  it.each([
    { tribunalInvitationTransition: 'exit' },
    { weekendInterlude: { active: true } },
    { missionPowers: { decision: {} } },
    { missionPowers: { safetyIntent: {} } },
    { replacementNeeded: true },
    { awaitingNominations: true },
    { awaitingPovDecision: true },
    { awaitingPovSaveTarget: true },
    { awaitingMissionImmunityOffer: true },
    { awaitingHumanVote: true },
    { awaitingTieBreak: true },
    { awaitingFinal3Eviction: true },
    { awaitingFinal3Plea: true },
    { dayStartShock: {} },
    { specialVeto: { awaitingHolderReplacement: true } },
    { specialVeto: { awaitingCoupReplacement1: true } },
    { specialVeto: { awaitingCoupReplacement2: true } },
    { specialVeto: { awaitingVipSecondUseDecision: true } },
    { specialVeto: { awaitingVipSecondSaveTarget: true } },
    { pendingEviction: {} },
    { battleBack: { active: true } },
    { favoritePlayer: { active: true } },
    { seasonFinale: { phase: 'voting' } },
    { spectatorActive: {} },
    { democracia: { awaitingHumanVote: true } },
    { democracia: { awaitingPublicBreaker: true } },
    { awaitingCoLohNomination: true },
    { awaitingPosTieBreak: true },
    { voxPopuli: { awaitingPublicVote: true } },
    { voxPopuli: { finaleStage: 'voting' } },
    { twinShock: { promptStage: 'day4' } },
    { twinShock: { pendingRevealAnimation: 'reveal' } },
  ] satisfies Partial<GameAdvanceDecisionState>[])(
    'retains the existing required-decision gate %#',
    (pending) => {
      const state = { ...entry(), ...pending }
      expect(hasPendingGameAdvanceDecision(state)).toBe(true)
      expect(planClassicNominationEntry(state)).toEqual({
        status: 'rejected',
        reason: 'pending_decision',
      })
    }
  )

  it('preserves the phase and pair-sensitive Public Save guard for existing Classic paths', () => {
    const base = { ...entry(), awaitingPublicSave: true }
    expect(hasPendingGameAdvanceDecision(base)).toBe(false)
    const publicSave = { ...base, phase: 'pre_veto_public_save', nomineeIds: ['a', 'b', 'c'] }
    expect(hasPendingGameAdvanceDecision(publicSave)).toBe(true)
    expect(hasPendingGameAdvanceDecision({ ...publicSave, nomineeIds: ['a', 'b'] })).toBe(false)
    const paired = { ...publicSave, cupidArrow: { status: 'active' } }
    expect(hasPendingGameAdvanceDecision(paired)).toBe(false)
    expect(
      hasPendingGameAdvanceDecision({ ...paired, nomineeIds: ['a', 'b', 'c', 'd', 'e', 'f'] })
    ).toBe(true)
    expect(
      hasPendingGameAdvanceDecision({ ...entry(), seasonFinale: { phase: 'seasonComplete' } })
    ).toBe(false)
  })

  it.each([
    { mode: 'survival' },
    { expansionMode: 'cupidArrow' },
    { publicModeEnabled: true },
    { weekendsEnabledForSeason: true },
    { weekendsEnabledForSeason: undefined },
    { weekendInterlude: { active: false } },
    { doubleEviction: { weekActive: true } },
    { doubleEviction: { pendingSecondEviction: {} } },
    { specialVeto: { activeType: 'diamond' } },
    { democracia: { active: true } },
    { coLohIds: ['lia', 'rae'] },
    { cupidArrow: { status: 'active' } },
    { cupidArrow: { status: 'scheduled' } },
    { voxPopuli: { status: 'active' } },
    { twinShock: { status: 'day4_pending' } },
    { depressionShock: { activeDay: 1 } },
    { bellaWill: { active: true } },
    { bellaWill: { inherited: true } },
    { pregnancyStory: { attempts: [{}], activePregnancies: {} } },
    { pregnancyStory: { attempts: [], activePregnancies: { lia: 'pregnancy-1' } } },
    { pendingMinigame: {} },
    { pendingForcedShock: {} },
    { twistActive: true },
    { twistActivatedThisWeek: true },
    { nomineeIds: ['rae', 'finn'] },
  ] satisfies Partial<ClassicNominationEntryInput>[])(
    'declines unsupported runtime state rather than silently dropping consequences %#',
    (unsupported) => {
      expect(planClassicNominationEntry({ ...entry(), ...unsupported })).toEqual({
        status: 'rejected',
        reason: 'unsupported_profile',
      })
    }
  )

  it.each([
    { seed: -1 },
    { seed: 0x100000000 },
    { seed: 0.5 },
    { week: 0 },
    { gameId: '' },
    { lohId: 'missing' },
    { players: [{ id: 'lia', name: 'Lia', status: 'loh' }] },
  ] satisfies Partial<ClassicNominationEntryInput>[])(
    'rejects invalid canonical state without creating an entry %#',
    (invalid) => {
      expect(planClassicNominationEntry({ ...entry(), ...invalid })).toEqual({
        status: 'rejected',
        reason: 'invalid_state',
      })
    }
  )

  it('does not re-enter nominations or admit an inactive or duplicate power holder', () => {
    expect(planClassicNominationEntry({ ...entry(), phase: 'nominations' })).toEqual({
      status: 'rejected',
      reason: 'closed_phase',
    })
    const state = entry()
    state.players = state.players.map((player) =>
      player.id === 'lia' ? { ...player, status: 'jury' } : player
    )
    expect(planClassicNominationEntry(state)).toEqual({
      status: 'rejected',
      reason: 'invalid_state',
    })
    const duplicate = entry()
    duplicate.players = [...duplicate.players, { id: 'lia', name: 'Second Lia', status: 'active' }]
    expect(planClassicNominationEntry(duplicate)).toEqual({
      status: 'rejected',
      reason: 'invalid_state',
    })
  })
})

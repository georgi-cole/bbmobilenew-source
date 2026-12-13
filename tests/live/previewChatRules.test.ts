import { describe, expect, it } from 'vitest'
import { createLiveNominationFixture } from '../../server/live/nominationAuthority'
import { buildLivePreviewChatRules } from '../../server/live/previewChatRules'
import { advanceLiveSafety, applyLiveSafetyDecision } from '../../server/live/safetyAuthority'
import {
  appliedSafety,
  createSafetyFixture,
  finishSafetyCeremony,
  playSafetyCompetition,
} from './safetyFixture'

function nominatedWinner() {
  return playSafetyCompetition(createSafetyFixture({ seed: 2, humanLoh: true }))
}

function ceremonyResult(start = nominatedWinner()) {
  const ceremony = appliedSafety(advanceLiveSafety(start.gameplay, start.authority))
  return appliedSafety(advanceLiveSafety(ceremony.gameplay, ceremony.authority))
}

describe('phase-aware LIVE chat rules', () => {
  it('grounds initial nomination power and excludes the LOH from candidates without mutating state', () => {
    const state = createLiveNominationFixture()
    const before = structuredClone(state)
    const rules = buildLivePreviewChatRules(state, 'lia')

    expect(rules.blockIsFinal).toBe(false)
    expect(rules.initialNomineeCandidates).toContain('ali')
    expect(rules.initialNomineeCandidates).not.toContain('lia')
    expect(rules.yourVoteRole).toContain('tie-breaker only')
    expect(rules.safety).toEqual({
      winnerId: null,
      savedIds: [],
      selfSaveAtCeremonyId: null,
      replacementPending: false,
      replacementCandidatesIfNeeded: [],
    })
    expect(state).toEqual(before)
    expect(Buffer.byteLength(JSON.stringify(rules), 'utf8')).toBeLessThan(2_000)
  })

  it('separates a known nominated Safety winner from a save that has not happened yet', () => {
    const state = nominatedWinner()
    expect(state.gameplay.phase).toBe('pos_results')
    expect(state.gameplay.posWinnerId).toBe('rae')
    expect(state.gameplay.nomineeIds).toEqual(['rae', 'finn'])

    const rules = buildLivePreviewChatRules(state, 'lia')

    expect(rules.phaseMeaning).toContain('save and replacement have not happened')
    expect(rules.blockIsFinal).toBe(false)
    expect(rules.safety).toMatchObject({
      winnerId: 'rae',
      savedIds: [],
      selfSaveAtCeremonyId: 'rae',
      replacementPending: false,
    })
    expect(rules.safety.replacementCandidatesIfNeeded).toContain('ali')
    expect(rules.safety.replacementCandidatesIfNeeded).not.toContain('rae')
    expect(rules.safety.replacementCandidatesIfNeeded).not.toContain('human')
    expect(rules.safety.replacementCandidatesIfNeeded).not.toContain('finn')
    expect(Buffer.byteLength(JSON.stringify(rules), 'utf8')).toBeLessThan(2_000)
  })

  it('requires replacement before votes once the nominated winner is actually saved', () => {
    const state = ceremonyResult()
    const rules = buildLivePreviewChatRules(state, 'human')

    expect(state.gameplay.nomineeIds).toEqual(['finn'])
    expect(rules.phaseMeaning).toContain('replacement before final pitches and votes')
    expect(rules.blockIsFinal).toBe(false)
    expect(rules.safety).toMatchObject({
      winnerId: 'rae',
      savedIds: ['rae'],
      selfSaveAtCeremonyId: null,
      replacementPending: true,
    })
    expect(rules.safety.replacementCandidatesIfNeeded).toEqual([
      'lia',
      'mimi',
      'aria',
      'ali',
      'nova',
    ])
  })

  it('recognizes a completed replacement and retains save protection after the transient saved ID clears', () => {
    const state = ceremonyResult()
    const replaced = appliedSafety(
      applyLiveSafetyDecision(state.gameplay, state.authority, { kind: 'replace', targetId: 'ali' })
    )
    expect(replaced.gameplay.povSavedId).toBe(null)
    const rules = buildLivePreviewChatRules(replaced, 'rae')

    expect(rules.blockIsFinal).toBe(true)
    expect(rules.phaseMeaning).toContain('campaign before the live vote')
    expect(rules.safety.savedIds).toEqual(['rae'])
    expect(rules.safety.replacementPending).toBe(false)
    expect(rules.safety.replacementCandidatesIfNeeded).toEqual([])
    expect(rules.yourVoteRole).toContain('Regular voter')
    expect(buildLivePreviewChatRules(replaced, 'ali').yourVoteRole).toContain('ineligible')
  })

  it('does not call the block final while a non-nominated Safety holder still has a decision', () => {
    const start = playSafetyCompetition(createSafetyFixture({ seed: 24 }))
    const state = ceremonyResult(start)
    expect(state.gameplay.awaitingPovDecision).toBe(true)
    const pending = buildLivePreviewChatRules(state, 'human')
    expect(pending.blockIsFinal).toBe(false)
    expect(pending.phaseMeaning).toContain('still deciding')
    expect(pending.safety.savedIds).toEqual([])
    expect(pending.safety.selfSaveAtCeremonyId).toBe(null)

    const declined = appliedSafety(
      applyLiveSafetyDecision(state.gameplay, state.authority, { kind: 'use', use: false })
    )
    const settled = buildLivePreviewChatRules(declined, 'human')
    expect(settled.blockIsFinal).toBe(true)
    expect(settled.safety.savedIds).toEqual([])
    expect(settled.safety.replacementPending).toBe(false)
  })

  it('keeps final campaigning distinct from votes, with no private decision or ballot data', () => {
    const state = finishSafetyCeremony(nominatedWinner())
    const rules = buildLivePreviewChatRules(state, 'lia')
    const json = JSON.stringify(rules)

    expect(rules.blockIsFinal).toBe(true)
    expect(rules.phaseMeaning).toContain('before the live vote')
    expect(rules.rules.join(' ')).toContain(
      'already-nominated player can still be the eviction target'
    )
    expect(rules.rules.join(' ')).toContain('Pawns can be evicted if votes turn')
    expect(json).not.toMatch(/"(?:lohNominationPlan|decisionReasons|votes|domain|seed|simulation)"/)
  })
})

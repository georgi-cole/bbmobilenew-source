import { createDraft, finishDraft } from 'immer'
import { describe, expect, it, vi } from 'vitest'
import { hydrateGame } from '../../store/gameSlice'
import { replaceRealityDomain } from '../../social/socialSlice'
import { createRealityAlliance } from '../../social/reality/relationshipForms'
import { appendRealityEvent, visibleRealityEvents } from '../../social/reality/events'
import { allianceManagementContext } from '../../social/allianceManagementActions'
import { evaluateAllianceStrategicFit } from '../../social/reality/allianceStrategicFit'
import { computeRealityJuryEvaluation } from '../../social/reality/ceremonies'
import { executeLiveConversationCommand } from './commands'
import { createConversationFixture } from './conversationTestFixtures'
import { reconcileLiveVotePromises } from './votePromises'

vi.mock('./runtime', () => ({ isLiveSeasonRuntime: true, isLocalLiveSeasonRuntime: true }))

function promisedVote() {
  const fixture = createConversationFixture()
  const { dispatch, state, command } = fixture
  const domain = createDraft(state().social.reality)
  const pact = createRealityAlliance(domain, {
    id: 'human-dex-pact',
    kind: 'PACT',
    founderIds: ['human', 'dex'],
    memberIds: [],
    purpose: 'Mutual protection',
    at: { day: 1, phase: 'social_1' },
  })
  pact.status = 'ACTIVE'
  dispatch(replaceRealityDomain(finishDraft(domain)))
  const result = dispatch(
    executeLiveConversationCommand(command({ kind: 'vote_commitment', subjectId: 'nico' }))
  )
  expect(result.status).toBe('completed')
  const promiseId = Object.keys(state().social.reality.promises)[0]
  return { ...fixture, promiseId }
}

describe('scoped LIVE vote promise lifecycle', () => {
  it.each([
    ['nico', 'KEPT'],
    ['blue', 'BROKEN'],
  ] as const)(
    'settles a private %s ballot as %s without teaching the beneficiary',
    (ballot, outcome) => {
      const { dispatch, state, promiseId } = promisedVote()
      const before = state()
      const pactBefore = before.social.reality.alliances['human-dex-pact']
      dispatch(
        hydrateGame({
          ...before.game,
          phase: 'live_vote',
          nomineeIds: ['nico', 'blue'],
          votes: { human: ballot },
        })
      )
      reconcileLiveVotePromises(before, state(), dispatch)
      const promise = state().social.reality.promises[promiseId]
      expect(promise).toMatchObject({
        status: outcome,
        scope: { privateBallot: true, resolutionRevealed: false },
      })
      const event = state().social.reality.events.find(
        (entry) => entry.id === promise.resolutionEventId
      )!
      expect(event).toMatchObject({
        visibility: 'PRIVATE',
        participantIds: ['human'],
        witnessIds: [],
        targetIds: [],
        publicEligible: false,
        juryEligible: false,
      })
      expect(
        visibleRealityEvents(state().social.reality, { actorId: 'dex' }).some(
          (entry) => entry.id === event.id
        )
      ).toBe(false)
      expect(
        visibleRealityEvents(state().social.reality, { actorId: 'human' }).some(
          (entry) => entry.id === event.id
        )
      ).toBe(true)
      const pactAfter = state().social.reality.alliances['human-dex-pact']
      expect(pactAfter.memberCommitment).toEqual(pactBefore.memberCommitment)
      expect(pactAfter.history).toEqual(pactBefore.history)
      expect(state().social.reality.relationships.dex.human).toEqual(
        before.social.reality.relationships.dex.human
      )
      const settled = state().social.reality
      reconcileLiveVotePromises(state(), state(), dispatch)
      expect(state().social.reality).toBe(settled)
    }
  )

  it('applies shared consequences once an individual ballot is actually revealed', () => {
    const { dispatch, state, promiseId } = promisedVote()
    const before = state()
    dispatch(
      hydrateGame({
        ...before.game,
        phase: 'live_vote',
        nomineeIds: ['nico', 'blue'],
        votes: { human: 'blue' },
      })
    )
    reconcileLiveVotePromises(before, state(), dispatch)
    const privateState = state()
    const commitment =
      privateState.social.reality.alliances['human-dex-pact'].memberCommitment.human
    const domain = createDraft(privateState.social.reality)
    appendRealityEvent(domain, {
      day: 2,
      phase: 'eviction_results',
      type: 'CEREMONY_VOTE_CAST',
      actorId: 'human',
      targetIds: ['blue'],
      participantIds: ['human', 'dex'],
      witnessIds: ['dex'],
      visibility: 'CEREMONY_PUBLIC',
      outcome: 'SYSTEM',
      reason: 'The individual ballot was revealed.',
      tags: [],
      relatedFactIds: [],
      relatedPromiseIds: [],
      relatedThreadIds: [],
      publicEligible: false,
      juryEligible: false,
    })
    dispatch(replaceRealityDomain(finishDraft(domain)))
    reconcileLiveVotePromises(privateState, state(), dispatch)
    expect(state().social.reality.promises[promiseId]).toMatchObject({
      status: 'BROKEN',
      scope: { resolutionRevealed: true },
    })
    expect(state().social.reality.alliances['human-dex-pact'].memberCommitment.human).toBeLessThan(
      commitment
    )
    const revealed = state().social.reality
    reconcileLiveVotePromises(state(), state(), dispatch)
    expect(state().social.reality).toBe(revealed)
  })

  it('does not feed hidden promise outcomes into NPC pact reliability or jury scoring', () => {
    const { dispatch, state, promiseId } = promisedVote()
    const before = state()
    dispatch(
      hydrateGame({
        ...before.game,
        phase: 'live_vote',
        nomineeIds: ['nico', 'blue'],
        votes: { human: 'blue' },
      })
    )
    reconcileLiveVotePromises(before, state(), dispatch)
    const context = allianceManagementContext(state())
    expect(
      evaluateAllianceStrategicFit(state().social.reality, context, 'dex', ['human']).factors
        .reliability
    ).toBe(0)
    const domain = structuredClone(state().social.reality)
    appendRealityEvent(domain, {
      day: 2,
      phase: 'eviction_results',
      type: 'CEREMONY_EVICTION',
      actorId: 'human',
      targetIds: ['dex'],
      participantIds: ['human', 'dex'],
      witnessIds: [],
      visibility: 'CEREMONY_PUBLIC',
      outcome: 'SYSTEM',
      reason: 'Dex left the Hub.',
      tags: [],
      relatedFactIds: [],
      relatedPromiseIds: [],
      relatedThreadIds: [],
      publicEligible: false,
      juryEligible: false,
    })
    const privateScore = computeRealityJuryEvaluation(domain, 'dex', 'human', false).goodbyeQuality
    domain.promises[promiseId].scope.resolutionRevealed = true
    expect(
      evaluateAllianceStrategicFit(domain, context, 'dex', ['human']).factors.reliability
    ).toBeLessThan(0)
    expect(computeRealityJuryEvaluation(domain, 'dex', 'human', false).goodbyeQuality).toBeLessThan(
      privateScore
    )
  })

  it('voids a conditional promise when the promised target is saved before the final ballot', () => {
    const { dispatch, state, promiseId } = promisedVote()
    const before = state()
    dispatch(
      hydrateGame({
        ...before.game,
        phase: 'eviction_results',
        nomineeIds: ['finn', 'blue'],
        votes: { human: 'blue' },
      })
    )
    reconcileLiveVotePromises(before, state(), dispatch)
    expect(state().social.reality.promises[promiseId].status).toBe('VOID')
    expect(state().social.reality.alliances['human-dex-pact'].memberCommitment).toEqual(
      before.social.reality.alliances['human-dex-pact'].memberCommitment
    )
  })

  it('settles from the closing day snapshot after the game clears ballots for the next day', () => {
    const { dispatch, state, promiseId } = promisedVote()
    dispatch(
      hydrateGame({
        ...state().game,
        phase: 'eviction_results',
        nomineeIds: ['nico', 'blue'],
        votes: { human: 'nico' },
      })
    )
    const before = state()
    dispatch(
      hydrateGame({ ...before.game, week: 3, phase: 'week_start', votes: {}, nomineeIds: [] })
    )
    reconcileLiveVotePromises(before, state(), dispatch)
    expect(state().social.reality.promises[promiseId]).toMatchObject({
      status: 'KEPT',
      resolvedAt: { day: 2 },
    })
  })

  it.each(['__dv2', '__storeExtraVote', '__bellaWill'])(
    'counts a legal extra ballot %s toward a vote-against pledge',
    (suffix) => {
      const { dispatch, state, promiseId } = promisedVote()
      const before = state()
      dispatch(
        hydrateGame({
          ...before.game,
          phase: 'live_vote',
          nomineeIds: ['nico', 'blue'],
          votes: { human: 'blue', [`human${suffix}`]: 'nico' },
        })
      )
      reconcileLiveVotePromises(before, state(), dispatch)
      expect(state().social.reality.promises[promiseId].status).toBe('KEPT')
    }
  )

  it('honors Cupid joint-target ballots without requiring the same partner ID', () => {
    const { dispatch, state, promiseId } = promisedVote()
    const before = state()
    dispatch(
      hydrateGame({
        ...before.game,
        phase: 'live_vote',
        nomineeIds: ['nico', 'kai', 'blue', 'lia'],
        votes: { human: 'kai' },
        cupidArrow: {
          scheduledSeason: null,
          status: 'active',
          activatedSeason: 1,
          activatedWeek: 2,
          pairs: [{ id: 'target-pair', memberIds: ['nico', 'kai'], color: 'pink' }],
          eliminatedPairCount: 0,
          pendingPartnerEvictionId: null,
          visualsRevealed: true,
        },
      })
    )
    reconcileLiveVotePromises(before, state(), dispatch)
    expect(state().social.reality.promises[promiseId].status).toBe('KEPT')
  })

  it('never reopens an already void promise or changes ordinary non-LIVE promises', () => {
    const { dispatch, state, promiseId } = promisedVote()
    const domain = createDraft(state().social.reality)
    domain.promises[promiseId].status = 'VOID'
    domain.promises.standard = {
      ...domain.promises[promiseId],
      id: 'standard',
      status: 'ACTIVE',
      scope: { targetId: 'nico', actionId: 'ordinary_campaign' },
    }
    dispatch(replaceRealityDomain(finishDraft(domain)))
    const before = state()
    dispatch(
      hydrateGame({
        ...before.game,
        phase: 'eviction_results',
        nomineeIds: ['nico', 'blue'],
        votes: { human: 'nico' },
      })
    )
    reconcileLiveVotePromises(before, state(), dispatch)
    expect(state().social.reality.promises[promiseId].status).toBe('VOID')
    expect(state().social.reality.promises.standard.status).toBe('ACTIVE')
  })
})

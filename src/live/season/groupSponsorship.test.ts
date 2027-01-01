import { describe, expect, it, vi } from 'vitest'
import {
  allianceManagementContext,
  executeAllianceManagementCommand,
} from '../../social/allianceManagementActions'
import { replaceRealityDomain } from '../../social/socialSlice'
import { createRealityAlliance } from '../../social/reality/relationshipForms'
import { getCurrentPact } from '../../social/reality/allianceIdentity'
import {
  advanceAllianceRequests,
  allianceRequestDecisionActors,
  canSeeAllianceRequest,
} from '../../social/reality/allianceManagement'
import { applyLiveConversationReceipt } from './coordinator'
import { getLiveConversationMoves } from './commands'
import { buildLiveSeasonContext, getLiveSeasonContextKey } from './context'
import { createConversationFixture } from './conversationTestFixtures'
import { resolveLiveGroupSponsorship } from './groupSponsorship'
import type { LiveSeasonChatRequest } from './protocol'

vi.mock('./runtime', () => ({
  isLiveSeasonRuntime: true,
  isLocalLiveSeasonRuntime: true,
}))

const expansion = 'Why not turn it into an alliance, you me and Finn?'
const proceed = 'i want in'
const direct = 'Ask Finn if he would form a group for the three of us.'

function prepareFixture(seed = 13, energy = 20) {
  const fixture = createConversationFixture({ seed }, energy)
  const { dispatch, state } = fixture
  const domain = structuredClone(state().social.reality)
  const pact = createRealityAlliance(domain, {
    id: 'existing-pact',
    kind: 'PACT',
    createdById: 'dex',
    founderIds: ['dex', 'finn'],
    memberIds: [],
    purpose: 'Mutual protection',
    at: { day: 1, phase: 'social_1' },
  })
  pact.status = 'ACTIVE'
  dispatch(replaceRealityDomain(domain))
  let sequence = 0
  const request = (text: string, actorId = 'dex'): LiveSeasonChatRequest => {
    const context = buildLiveSeasonContext(state(), actorId, text)!
    return {
      requestId: `sponsor-${++sequence}`,
      kind: 'chat',
      text,
      context: { ...context, moves: getLiveConversationMoves(state(), context) },
    }
  }
  const send = (
    turn: LiveSeasonChatRequest,
    reply: ReturnType<typeof resolveLiveGroupSponsorship>
  ) => {
    expect(reply).toBeTruthy()
    const { day, phase, actor, seasonId } = turn.context
    return applyLiveConversationReceipt(
      dispatch,
      state,
      {
        ...reply!,
        day,
        phase,
        seasonId,
        contextKey: getLiveSeasonContextKey(turn.context),
        requestId: turn.requestId,
        kind: 'chat',
        targetId: actor.id,
      },
      turn.text
    )
  }
  const requests = () => Object.values(state().social.reality.allianceManagement.requests)
  return { ...fixture, request, send, requests }
}

describe('LIVE chat asks both Hubmates before offering a three-person group', () => {
  it('uses the player’s short follow-up and waits for Incoming consent', () => {
    const fixture = prepareFixture()
    const first = fixture.request(expansion)
    const firstReply = resolveLiveGroupSponsorship(first.context, first.text)!
    expect(firstReply).toMatchObject({ text: expect.stringContaining('ask Finn') })
    expect(firstReply.intent).toBeUndefined()
    expect(fixture.send(first, firstReply)?.status).toBe('completed')
    expect(fixture.requests()).toHaveLength(0)

    const followup = fixture.request(proceed)
    const followupReply = resolveLiveGroupSponsorship(followup.context, followup.text, first.text)!
    expect(followupReply.intent).toMatchObject({
      kind: 'alliance',
      actionId: 'sponsor_group',
      subjectId: 'finn',
    })
    expect(fixture.send(followup, followupReply)).toMatchObject({
      status: 'pending',
      replySpeaker: 'housemate',
      reply: expect.stringContaining('The offer is in Incoming'),
    })
    expect(fixture.send(followup, followupReply)?.status).toBe('pending')
    const [offer] = fixture.requests()
    expect(offer).toMatchObject({
      kind: 'FOUND',
      status: 'CONSENT',
      proposerId: 'dex',
      memberIds: ['dex', 'human', 'finn'],
      consents: { dex: true, finn: true },
    })
    expect(allianceRequestDecisionActors(offer)).toEqual(['human'])
    expect(canSeeAllianceRequest(offer, 'human')).toBe(true)
    expect(canSeeAllianceRequest(offer, 'nico')).toBe(false)
    expect(fixture.state().social.energyBank).toMatchObject({ dex: 17, human: 20 })
    expect(fixture.state().social.reality.alliances).toHaveProperty('existing-pact')
    expect(Object.keys(fixture.state().social.reality.alliances)).toHaveLength(1)

    const waiting = fixture.request(proceed)
    expect(resolveLiveGroupSponsorship(waiting.context, waiting.text, proceed)).toMatchObject({
      text: 'The group offer is already in Incoming. You can accept or decline it there.',
    })

    const secondAsk = fixture.request(direct)
    expect(
      fixture.send(secondAsk, resolveLiveGroupSponsorship(secondAsk.context, secondAsk.text))
        ?.status
    ).toBe('pending')
    expect(fixture.requests()).toHaveLength(1)
    expect(fixture.state().social.energyBank.dex).toBe(17)

    const accepted = fixture.dispatch(
      executeAllianceManagementCommand({
        type: 'RESPOND',
        requestId: offer.id,
        actorId: 'human',
        accept: true,
      })
    )
    expect(accepted.status).toBe('APPLIED')
    expect(fixture.state().social.reality.alliances[accepted.allianceId!]).toMatchObject({
      kind: 'GROUP',
      memberIds: expect.arrayContaining(['dex', 'human', 'finn']),
      leaderId: 'dex',
    })
    expect(getCurrentPact(fixture.state().social.reality, 'dex', 'finn')?.id).toBe('existing-pact')
  })

  it('handles either Hubmate refusing before the player sees an offer', () => {
    const sponsorRefused = prepareFixture(3)
    const first = sponsorRefused.request(direct)
    expect(
      sponsorRefused.send(first, resolveLiveGroupSponsorship(first.context, first.text))
    ).toMatchObject({
      status: 'declined',
      replySpeaker: 'housemate',
      reply: expect.stringContaining("I'm not ready"),
    })
    expect(sponsorRefused.requests()).toHaveLength(0)
    expect(sponsorRefused.state().social.energyBank.dex).toBe(20)

    const inviteeRefused = prepareFixture(21)
    const second = inviteeRefused.request(direct)
    expect(
      inviteeRefused.send(second, resolveLiveGroupSponsorship(second.context, second.text))
    ).toMatchObject({
      status: 'declined',
      replySpeaker: 'housemate',
      reply: 'I asked Finn. They passed on the three-person group.',
    })
    expect(inviteeRefused.requests()).toEqual([
      expect.objectContaining({ status: 'DECLINED', consents: { dex: true, finn: false } }),
    ])
    expect(inviteeRefused.requests().flatMap(allianceRequestDecisionActors)).toEqual([])
    const repeated = inviteeRefused.request(direct)
    expect(
      inviteeRefused.send(repeated, resolveLiveGroupSponsorship(repeated.context, repeated.text))
        ?.status
    ).toBe('declined')
    expect(inviteeRefused.requests()).toHaveLength(1)
    expect(inviteeRefused.state().social.energyBank.dex).toBe(17)
  })

  it('expires the request through the regular clock and rejects an unaffordable sponsor', () => {
    const fixture = prepareFixture()
    const turn = fixture.request(direct)
    fixture.send(turn, resolveLiveGroupSponsorship(turn.context, turn.text))
    const domain = structuredClone(fixture.state().social.reality)
    advanceAllianceRequests(domain, {
      ...allianceManagementContext(fixture.state()),
      at: { day: 6, phase: 'social_1' },
    })
    expect(Object.values(domain.allianceManagement.requests)[0]).toMatchObject({
      status: 'EXPIRED',
    })

    const noEnergy = prepareFixture(13, 0)
    const unavailable = noEnergy.request(direct)
    expect(
      noEnergy.send(unavailable, resolveLiveGroupSponsorship(unavailable.context, unavailable.text))
    ).toMatchObject({
      status: 'unavailable',
      reply: expect.stringContaining('Social Energy'),
    })
    expect(noEnergy.requests()).toHaveLength(0)
  })

  it('lets the player decline the offer and keeps the existing personal pact', () => {
    const fixture = prepareFixture()
    const question = fixture.request('Could we make it a three-way pact?')
    expect(resolveLiveGroupSponsorship(question.context, question.text)?.text).toContain(
      'Who exactly'
    )
    const answer = fixture.request('Finn, please')
    const reply = resolveLiveGroupSponsorship(answer.context, answer.text, question.text)
    expect(fixture.send(answer, reply)?.status).toBe('pending')
    const [offer] = fixture.requests()
    fixture.dispatch(
      executeAllianceManagementCommand({
        type: 'RESPOND',
        requestId: offer.id,
        actorId: 'human',
        accept: false,
      })
    )
    expect(fixture.requests()[0].status).toBe('DECLINED')
    expect(Object.keys(fixture.state().social.reality.alliances)).toEqual(['existing-pact'])
  })

  it('asks which Hubmate if multiple people were named and leaves other requests alone', () => {
    const fixture = prepareFixture()
    const turn = fixture.request(proceed)
    const ambiguous = fixture.request('Why not form a group with Finn and Lia?')
    expect(resolveLiveGroupSponsorship(ambiguous.context, ambiguous.text)).toMatchObject({
      text: 'Who exactly do you want me to ask about being our third?',
    })
    expect(resolveLiveGroupSponsorship(turn.context, 'Ask Finn about the alliance')).toBeNull()
    expect(resolveLiveGroupSponsorship(turn.context, "Let's form an alliance")).toBeNull()
    expect(
      resolveLiveGroupSponsorship(turn.context, 'Ask Finn if he would join our existing group')
    ).toBeNull()
    expect(fixture.requests()).toHaveLength(0)
  })
})

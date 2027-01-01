import { describe, expect, it } from 'vitest'
import { groundOwnPactReply, pactAudienceKnowledge } from '../../../server/live/pactDialogue'
import { createRealityAlliance, leakRealityAlliance } from '../../social/reality/relationshipForms'
import { recordRealityAllianceDiscovery } from '../../social/reality/allianceKnowledge'
import { replaceRealityDomain } from '../../social/socialSlice'
import { parseLiveSeasonChatRequest } from './chatRequest'
import { buildLiveSeasonContext } from './context'
import { createConversationFixture } from './conversationTestFixtures'
import type { LiveSeasonChatRequest } from './protocol'

function setup() {
  const { dispatch, state } = createConversationFixture()
  const domain = structuredClone(state().social.reality)
  const at = { day: 2, phase: 'social_1' }
  for (const [id, kind, founderIds] of [
    ['other-pact', 'PACT', ['dex', 'finn']],
    ['shared-group', 'GROUP', ['human', 'dex', 'kai']],
  ] as const) {
    createRealityAlliance(domain, {
      id,
      kind,
      founderIds: [...founderIds],
      memberIds: [],
      at,
      purpose: 'Mutual protection',
    })
  }
  const refresh = () => dispatch(replaceRealityDomain(structuredClone(domain)))
  refresh()
  const request = (text: string, allianceId?: string): LiveSeasonChatRequest => ({
    requestId: 'pact-question',
    kind: 'chat',
    text,
    context: { ...buildLiveSeasonContext(state(), 'dex', text, allianceId)!, language: 'en' },
  })
  return { domain, refresh, request, at }
}

describe('LIVE knowledge of personal pacts', () => {
  it('distinguishes confirmed current partners from other members of the group', () => {
    const { domain, refresh, request } = setup()
    Object.assign(domain.relationships.dex.human, { trust: 65, warmth: 65, suspicion: 0 })
    refresh()
    const turn = request('r u in a pact with Finn?')
    expect(parseLiveSeasonChatRequest(turn)?.context.actor.ownPacts).toEqual([
      { partnerId: 'finn', knownToListener: false },
    ])
    expect(groundOwnPactReply(turn)).toBe('Yes, I have a personal pact with Finn.')
    expect(groundOwnPactReply(request('Do you have a pact with Kai?'))).toBe(
      'I don’t have a personal pact with Kai.'
    )
    expect(groundOwnPactReply(request('Would you like to form a pact with me?'))).toBeUndefined()
    expect(
      groundOwnPactReply(request('why not turn it into alliance you me and finn'))
    ).toBeUndefined()
  })

  it('keeps another pact private unless the listener knows it and never exports it to a group', () => {
    const { domain, refresh, request, at } = setup()
    Object.assign(domain.relationships.dex.human, { trust: -20, warmth: -10, suspicion: 70 })
    refresh()
    const text = 'r u in a pact with Finn?'
    const guarded = request(text)
    expect(groundOwnPactReply(guarded)).toBe(groundOwnPactReply(request('r u in a pact with Kai?')))
    expect(pactAudienceKnowledge(guarded.context, text)?.partnerNames).toEqual([])

    leakRealityAlliance(domain, 'other-pact', 'dex', ['human'], at)
    refresh()
    expect(groundOwnPactReply(request(text))).toBe(groundOwnPactReply(guarded))
    recordRealityAllianceDiscovery(domain, {
      allianceId: 'other-pact',
      observerId: 'human',
      revealedMemberIds: ['dex', 'finn'],
      fullMembershipKnown: true,
      confidence: 0.94,
      at,
      sourceId: 'dex',
      sourceEventId: 'confirmed-pact-disclosure',
      sourceType: 'DIRECT',
    })
    refresh()
    const confirmed = request(text)
    expect(groundOwnPactReply(confirmed)).toBe('Yes, I have a personal pact with Finn.')
    expect(pactAudienceKnowledge(confirmed.context, text)?.partnerNames).toEqual(['Finn'])

    const group = request(text, 'shared-group')
    expect(group.context.actor.ownPacts).toBeUndefined()
    expect(pactAudienceKnowledge(group.context, text)).toBeUndefined()
    expect(groundOwnPactReply(group)).not.toContain('Finn')
  })
})

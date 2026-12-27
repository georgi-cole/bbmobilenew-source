import { describe, expect, it } from 'vitest'
import { buildLiveSeasonContext } from '../../live/season/context'
import { createInitialGameState } from '../../store/gameSlice'
import { createInitialRealitySimulationState } from '../realitySimulation'
import {
  REALITY_ACTION_BY_ID,
  allianceEventText,
  appendRealityEvent,
  createInitialRealityDomainState,
  createRealityAlliance,
  ensureRealityActors,
  getRealityRelationship,
  manageAlliance,
  recordRealityCeremonyOutcome,
  runRealityOpportunity,
  type RealityActorSnapshot,
} from '../reality'
import { evaluateAllianceAutonomy } from '../reality/allianceAutonomy'
import {
  groundDialogueEvidence,
  liveDialogueFocus,
} from '../../../server/live/seasonDialogueEvidence'
import { parseLiveSeasonChatRequest } from '../../live/season/chatRequest'

const names: Record<string, string> = {
  human: 'Taylor',
  ivy: 'Ivy',
  dex: 'Dex',
  aria: 'Aria',
  rae: 'Rae',
  nova: 'Nova',
}
const name = (id: string) => names[id]
const ids = Object.keys(names)
const breachAt = { day: 4, phase: 'social_1' }
const reviewContext = {
  at: { day: 4, phase: 'social_2' },
  activeActorIds: ids,
  humanActorIds: ['human'],
  seed: 42,
}

function reproduce({ leaderId = 'dex', dissent = false } = {}) {
  const before = createInitialRealityDomainState()
  ensureRealityActors(before, ids)
  createRealityAlliance(before, {
    id: 'shield',
    kind: 'GROUP',
    founderIds: ['dex', 'aria', 'ivy', 'human', ...(dissent ? ['rae'] : [])],
    memberIds: [],
    leaderId,
    name: 'The Shield',
    purpose: 'Keep one another safe',
    at: { day: 2, phase: 'social_1' },
  })
  Object.assign(getRealityRelationship(before, 'aria', 'dex'), { trust: 55, loyalty: 55 })
  if (dissent) {
    Object.assign(getRealityRelationship(before, 'rae', 'ivy'), { trust: 65, loyalty: 65 })
    Object.assign(getRealityRelationship(before, 'rae', 'dex'), { trust: -20, loyalty: -20 })
  }
  const actors: Record<string, RealityActorSnapshot> = Object.fromEntries(
    ids.map((id) => [
      id,
      {
        id,
        isHuman: id === 'human',
        active: true,
        roles: ['active'],
        resources: { energy: 15, influence: 100, info: 100 },
      },
    ])
  )
  const result = runRealityOpportunity({
    domain: before,
    simulation: createInitialRealitySimulationState(41),
    opportunity: {
      actorId: 'ivy',
      direction: 'AI_TO_AI',
      actors,
      candidates: [{ action: REALITY_ACTION_BY_ID.get('betray')!, targetIds: ['dex'] }],
      context: {
        ...breachAt,
        gameMode: 'CLASSIC',
        socialIntensity: 'REALITY',
        audienceMode: 'OFF',
        feedPerspective: 'PLAYER_LIMITED',
        activeActorIds: ids,
        rolesByActor: Object.fromEntries(ids.map((id) => [id, ['active']])),
        atRiskActorIds: [],
        powerHolderIds: [],
      },
    },
  })
  expect(result.selectedActionId).toBe('betray')
  const domain = structuredClone(result.domain)
  recordRealityCeremonyOutcome(domain, {
    kind: 'NOMINATIONS_LOCKED',
    day: 4,
    phase: 'nomination_results',
    actorId: 'dex',
    targetIds: ['ivy', 'nova'],
    eligibleAlternativeIds: ['rae'],
    relationshipTagsByTarget: { ivy: ['alliance'] },
    witnessIds: ids,
    humanActorIds: ['human'],
    publicEligible: true,
  })
  recordRealityCeremonyOutcome(domain, {
    kind: 'SAFETY_USED',
    day: 4,
    phase: 'pos_ceremony_results',
    actorId: 'aria',
    targetIds: ['ivy'],
    safetySaveChoices: [{ targetId: 'ivy', reason: 'personal_connection' }],
    witnessIds: ids,
    humanActorIds: ['human'],
    publicEligible: true,
  })
  return domain
}

describe('Reality group disputes', () => {
  it('uses the real Day 4 incident, tells the confrontation on follow-up and explains the Safety choice in the holder’s voice', () => {
    const domain = reproduce()
    const game = createInitialGameState({ seed: 42 })
    game.gameId = 'retell-the-shield'
    game.week = 4
    game.phase = 'social_2'
    game.lohId = 'dex'
    game.posWinnerId = 'aria'
    game.povSavedId = 'ivy'
    game.nomineeIds = ['nova']
    game.liveSeason = { version: 1, enabled: true, weekendsEnabled: false, appliedReplyIds: [] }
    game.players = ids.map((id) => ({
      id,
      name: name(id),
      status: 'active',
      isUser: id === 'human',
      avatar: '',
    }))

    const state = { game, social: { reality: domain } }
    const reply = (actor: string, text: string, allianceId?: string) => {
      const context = buildLiveSeasonContext(state, actor, text, allianceId)!
      const request = parseLiveSeasonChatRequest({
        requestId: 'replay',
        kind: 'chat',
        text,
        context: { ...context, language: 'en' },
      })
      expect(request).not.toBeNull()
      return groundDialogueEvidence(request!, liveDialogueFocus(request!, []))
    }
    const question = 'Can u tell me what did Ivy do to betray you?'
    const first = reply('dex', question, 'shield')!
    expect(first).toContain('Ivy pulled their backing from me. Ivy stayed in The Shield.')
    expect(first).not.toContain('on the block')
    game.liveSeason.conversationEntries = [
      {
        id: 'betrayal-turn',
        requestId: 'betrayal-turn',
        day: 4,
        phase: 'social_2',
        createdAt: 1,
        source: 'ai',
        status: 'completed',
        targetId: 'dex',
        allianceId: 'shield',
        audienceIds: ['dex', 'aria', 'ivy', 'human'],
        userText: question,
        reply: first,
      },
    ]
    expect(reply('dex', 'but how exactly?', 'shield')).toContain('Ivy answered')
    expect(reply('dex', 'Why did you nominate Ivy?', 'shield')).toMatch(
      /I put Ivy on the block after our earlier falling-out.+Ivy pulled their backing from me/
    )
    expect(reply('dex', 'man please let me know what happened')).toContain(
      'Ivy pulled their backing from me'
    )
    expect(
      reply(
        'aria',
        'ivy broke your trust and then u even nominated her and now u save her?',
        'shield'
      )
    ).toBe(
      'I did use Safety on Ivy. I still cared what happened to them. We still have to settle what happened in our alliance.'
    )
    expect(
      buildLiveSeasonContext(state, 'dex', 'why did Aria save Ivy?', 'shield')?.actor.events.every(
        (event) => !event.safetySaveChoices
      )
    ).toBe(true)
  })

  it('connects support withdrawal, a reciprocal nomination, Safety, and removal through official gameplay rules', () => {
    const domain = reproduce()
    const breach = domain.events.find(
      (event) => event.type === 'ALLIANCE_BETRAYAL' && event.actorId === 'ivy'
    )!
    const confrontation = domain.events.find(
      (event) =>
        event.type === 'ALLIANCE_BREACH_CONFRONTATION' && event.allianceBreachEventId === breach.id
    )!
    const witness = domain.events.find(
      (event) =>
        event.type === 'ALLIANCE_BETRAYAL_REACTION' && event.allianceBreachEventId === breach.id
    )!
    const reprisal = domain.events.find(
      (event) => event.type === 'ALLIANCE_NOMINATION_FALLOUT' && event.actorId === 'dex'
    )!
    const rescue = domain.events.find((event) => event.type === 'ALLIANCE_SAFETY_FALLOUT')!
    expect(breach.allianceBetrayal?.socialMove).toBe('WITHDREW_SUPPORT')
    expect(confrontation.sequence).toBeLessThan(witness.sequence)
    expect(allianceEventText(domain, confrontation, 'human', name)).toMatch(
      /Dex asked.+What are the rest of us supposed to count on now.+Ivy answered.+I pulled my backing from you/
    )
    expect(witness).toMatchObject({
      actorId: 'aria',
      tags: expect.arrayContaining(['SUPPORTS_TARGET']),
    })
    expect(allianceEventText(domain, reprisal, 'human', name)).toMatch(
      /Dex put Ivy on the block.+Earlier.+Ivy withdrew strategic backing from Dex/
    )
    expect(allianceEventText(domain, rescue, 'human', name)).toMatch(
      /Aria took Ivy off the block.+Aria had already challenged Ivy's conduct/
    )
    expect(getRealityRelationship(domain, 'ivy', 'aria').gratitude).toBeGreaterThan(0)
    expect(domain.alliances.shield.memberIds).toContain('ivy')

    evaluateAllianceAutonomy(domain, reviewContext)
    const exit = domain.events.find((event) => event.type === 'ALLIANCE_MEMBER_EXPELLED')!
    expect(exit).toMatchObject({
      actorId: 'dex',
      targetIds: ['ivy'],
      allianceBreachEventId: breach.id,
    })
    expect(domain.alliances.shield.memberIds).not.toContain('ivy')
    expect(allianceEventText(domain, exit, 'human', name)).toMatch(
      /Dex removed Ivy.+Ivy withdrew strategic backing/
    )
    expect(evaluateAllianceAutonomy(domain, reviewContext)).toBe(false)
  })

  it('keeps the existing officer choice and allows witnesses to disagree', () => {
    const humanOfficer = reproduce({ leaderId: 'human' })
    evaluateAllianceAutonomy(humanOfficer, reviewContext)
    const request = Object.values(humanOfficer.allianceManagement.requests).find(
      (entry) => entry.kind === 'REMOVE_SUGGESTION'
    )!
    expect(request.status).toBe('CONSENT')
    expect(humanOfficer.alliances.shield.memberIds).toContain('ivy')
    manageAlliance(
      humanOfficer,
      {
        type: 'RESPOND',
        requestId: request.id,
        actorId: 'human',
        accept: false,
      },
      reviewContext
    )
    expect(request.status).toBe('DECLINED')
    expect(humanOfficer.alliances.shield.memberIds).toContain('ivy')

    const split = reproduce({ dissent: true })
    evaluateAllianceAutonomy(split, reviewContext)
    expect(split.events).toContainEqual(
      expect.objectContaining({
        type: 'ALLIANCE_BETRAYAL_REACTION',
        actorId: 'rae',
        tags: expect.arrayContaining(['BACKS_ACTOR']),
      })
    )
    expect(split.events).toContainEqual(
      expect.objectContaining({
        type: 'ALLIANCE_BREACH_REVIEW',
        tags: expect.arrayContaining(['KEPT_ROSTER']),
      })
    )
    expect(split.alliances.shield.memberIds).toContain('ivy')
  })

  it('keeps causal evidence after the rolling feed clears and limits it to the conversation audience', () => {
    const domain = reproduce()
    const game = createInitialGameState({ seed: 42 })
    game.gameId = 'test-alliance-dispute'
    game.week = 5
    game.phase = 'social_2'
    game.liveSeason = { version: 1, enabled: true, weekendsEnabled: false, appliedReplyIds: [] }
    game.players = ids.map((id) => ({
      id,
      name: name(id),
      status: 'active',
      isUser: id === 'human',
      avatar: '',
    }))
    for (let index = 0; index < 501; index += 1) {
      appendRealityEvent(domain, {
        ...reviewContext.at,
        type: 'UNRELATED_PUBLIC_EVENT',
        actorId: 'nova',
        targetIds: [],
        participantIds: [],
        witnessIds: [],
        visibility: 'CEREMONY_PUBLIC',
        outcome: 'SYSTEM',
        reason: '',
        tags: [],
        relatedFactIds: [],
        relatedPromiseIds: [],
        relatedThreadIds: [],
        publicEligible: true,
        juryEligible: true,
      })
    }
    const state = { game, social: { reality: domain } }
    const member = buildLiveSeasonContext(state, 'aria', 'What happened between Ivy and Dex?')!
    expect(member.actor.events).toContainEqual(
      expect.objectContaining({
        kind: 'ALLIANCE_SAFETY_FALLOUT',
        detail: expect.stringContaining('Ivy withdrew strategic backing from Dex'),
      })
    )
    const outsider = buildLiveSeasonContext(state, 'nova', 'What happened between Ivy and Dex?')!
    expect(outsider.actor.events.every((event) => !event.kind.startsWith('ALLIANCE_'))).toBe(true)
  })
})

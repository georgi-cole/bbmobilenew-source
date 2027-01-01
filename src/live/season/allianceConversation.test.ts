import { describe, expect, it, vi } from 'vitest'
import { advance, hydrateGame } from '../../store/gameSlice'
import { recordSocialInquiry, replaceRealityDomain } from '../../social/socialSlice'
import { createRealityAlliance } from '../../social/reality/relationshipForms'
import { executeAllianceManagementCommand } from '../../social/allianceManagementActions'
import { currentAllianceCounts } from '../../social/reality/allianceIdentity'
import { createConversationFixture } from './conversationTestFixtures'
import { executeLiveConversationCommand, getLiveConversationChoices } from './commands'
import { liveConversationMiddleware } from './liveConversationMiddleware'
import { getLiveAllianceScope } from './groupScope'
import { buildLiveSeasonContext } from './context'

vi.mock('./runtime', () => ({ isLiveSeasonRuntime: true, isLocalLiveSeasonRuntime: true }))

type Fixture = ReturnType<typeof createConversationFixture>

function seedAgreement(
  fixture: Fixture,
  options: {
    id?: string
    name?: string
    members?: string[]
    leader?: string
    coLeader?: string
    kind?: 'GROUP' | 'PACT'
    unresolved?: boolean
    initialNamePending?: boolean
  } = {}
) {
  const domain = structuredClone(fixture.state().social.reality)
  const id = options.id ?? 'watch'
  const members = options.members ?? ['human', 'finn', 'lia', 'kai']
  const leader = options.leader ?? 'human'
  const alliance = createRealityAlliance(domain, {
    id,
    kind: options.kind ?? 'GROUP',
    name: options.name ?? 'The Watch',
    createdById: leader,
    leaderId: leader,
    coLeaderId: options.coLeader,
    founderIds: members,
    memberIds: [],
    purpose: 'Mutual protection',
    at: { day: 2, phase: 'social_1' },
  })
  alliance.status = 'ACTIVE'
  if (options.unresolved) alliance.provenance = 'UNRESOLVED'
  if (options.initialNamePending) alliance.initialNamePending = true
  fixture.dispatch(replaceRealityDomain(domain))
  return id
}

describe('complete LIVE alliance management', () => {
  it('accepts a redundant private pair but refuses a different pact partner at the command boundary', () => {
    const fixture = createConversationFixture()
    const intent = {
      kind: 'alliance',
      actionId: 'pact',
      subjectId: 'lia',
      name: 'Our Pact',
    } as const
    const wrongPartner = fixture.dispatch(
      executeLiveConversationCommand(
        fixture.command({ ...intent, participantIds: ['human', 'finn'] }, 'lia')
      )
    )
    expect(wrongPartner).toMatchObject({
      status: 'unavailable',
      reply: 'A personal pact is between the two people in this private conversation.',
    })
    expect(fixture.state().social.energyBank.human).toBe(20)

    const scopedPair = fixture.dispatch(
      executeLiveConversationCommand(
        fixture.command({ ...intent, participantIds: ['human', 'lia'] }, 'lia')
      )
    )
    expect(scopedPair.replySpeaker).toBe('housemate')
    expect(Object.values(fixture.state().social.reality.allianceManagement.requests)).toEqual([
      expect.objectContaining({ kind: 'PACT', memberIds: ['human', 'lia'] }),
    ])
  })

  it('lets the human invite a named private chat partner without exposing other groups', () => {
    const fixture = createConversationFixture()
    seedAgreement(fixture, { id: 'clover', name: 'The Clover', members: ['human', 'finn', 'kai'] })
    seedAgreement(fixture, {
      id: 'hidden',
      name: 'The Hidden',
      members: ['human', 'finn', 'nico'],
    })
    const invited = buildLiveSeasonContext(fixture.state(), 'lia', 'Please join the Clover')!
    expect(invited.actor.namedInvitationGroups).toEqual([{ id: 'clover', name: 'The Clover' }])
    expect(invited.actor.sharedAlliances).toEqual([])
    expect(
      buildLiveSeasonContext(fixture.state(), 'lia', 'What is The Hidden?')?.actor
        .namedInvitationGroups
    ).toBeUndefined()

    const intent = {
      kind: 'alliance',
      actionId: 'admit',
      allianceId: 'clover',
      subjectId: 'lia',
    } as const
    const unauthorized = fixture.dispatch(
      executeLiveConversationCommand(fixture.command({ ...intent, subjectId: 'nico' }, 'lia'))
    )
    expect(unauthorized.status).toBe('unavailable')
    const result = fixture.dispatch(
      executeLiveConversationCommand(fixture.command(intent, 'lia', { source: 'ai' }))
    )
    expect(['pending', 'completed']).toContain(result.status)
    expect(
      Object.values(fixture.state().social.reality.allianceManagement.requests)[0]
    ).toMatchObject({
      kind: 'ADMIT',
      proposerId: 'human',
      allianceId: 'clover',
      candidateId: 'lia',
    })
  })

  it('offers the leader all native controls and enforces member permissions even for forged intents', () => {
    const leader = createConversationFixture()
    seedAgreement(leader, { coLeader: 'finn', initialNamePending: true })
    const actions = getLiveConversationChoices(leader.state(), 'finn')
      .filter((choice) => choice.intent.allianceId === 'watch')
      .map((choice) => choice.intent.actionId)
    expect(actions).toEqual(
      expect.arrayContaining([
        'rename',
        'keep_name',
        'clear_coleader',
        'dissolve',
        'appoint',
        'transfer',
        'remove',
        'admit',
        'leave',
      ])
    )
    const member = createConversationFixture()
    seedAgreement(member, { leader: 'finn' })
    const memberActions = getLiveConversationChoices(member.state(), 'finn')
      .filter((choice) => choice.intent.allianceId === 'watch')
      .map((choice) => choice.intent.actionId)
    expect(memberActions).toEqual(
      expect.arrayContaining(['suggest_rename', 'suggest_remove', 'admit', 'leave'])
    )
    expect(memberActions).not.toEqual(expect.arrayContaining(['dissolve']))
    for (const actionId of [
      'dissolve',
      'remove',
      'appoint',
      'transfer',
      'clear_coleader',
      'rename',
    ]) {
      const result = member.dispatch(
        executeLiveConversationCommand(
          member.command(
            { kind: 'alliance', actionId, allianceId: 'watch', subjectId: 'lia', name: 'Hijacked' },
            'finn'
          )
        )
      )
      expect(result.status, actionId).toBe('declined')
    }
    expect(member.state().social.reality.alliances.watch).toMatchObject({
      name: 'The Watch',
      leaderId: 'finn',
      status: 'ACTIVE',
      memberIds: ['human', 'finn', 'lia', 'kai'],
    })
    expect(member.state().social.energyBank.human).toBe(20)
  })

  it('creates a real officer offer and respects the NPC refusal instead of appointing them', () => {
    const fixture = createConversationFixture()
    seedAgreement(fixture)
    const domain = structuredClone(fixture.state().social.reality)
    for (const memberId of ['human', 'lia', 'kai']) domain.relationships.finn[memberId].trust = -100
    fixture.dispatch(replaceRealityDomain(domain))
    const command = fixture.command(
      { kind: 'alliance', actionId: 'appoint', allianceId: 'watch', subjectId: 'finn' },
      'lia'
    )
    const result = fixture.dispatch(executeLiveConversationCommand(command))
    const request = Object.values(fixture.state().social.reality.allianceManagement.requests)[0]
    expect(request).toMatchObject({
      kind: 'APPOINT',
      candidateId: 'finn',
      proposerId: 'human',
      status: 'DECLINED',
      consents: { finn: false },
    })
    expect(result.status).toBe('declined')
    expect(fixture.state().social.reality.alliances.watch.coLeaderId).toBeUndefined()
    expect(fixture.state().social.energyBank.human).toBe(20)
    expect(fixture.dispatch(executeLiveConversationCommand(command))).toEqual(result)
    expect(Object.values(fixture.state().social.reality.allianceManagement.requests)).toHaveLength(
      1
    )
  })

  it('accepts actual co-leader and leadership offers only through the human consent decision', () => {
    const fixture = createConversationFixture()
    seedAgreement(fixture, { leader: 'finn' })
    for (const kind of ['APPOINT', 'TRANSFER'] as const) {
      const offered = fixture.dispatch(
        executeAllianceManagementCommand({
          type: 'PROPOSE',
          kind,
          actorId: 'finn',
          allianceId: 'watch',
          candidateId: 'human',
          commandId: `npc-${kind}`,
        })
      )
      const before = fixture.state().social.reality.alliances.watch
      expect(before.leaderId).toBe('finn')
      expect(
        fixture.state().social.reality.allianceManagement.requests[offered.requestId!].status
      ).toBe('CONSENT')
      const choice = getLiveConversationChoices(fixture.state(), 'finn').find(
        (entry) =>
          entry.intent.actionId === 'accept' && entry.intent.interactionId === offered.requestId
      )!
      expect(choice).toBeDefined()
      const result = fixture.dispatch(
        executeLiveConversationCommand(fixture.command(choice.intent, 'finn'))
      )
      expect(result.status).toBe('completed')
      expect(
        fixture.state().social.reality.allianceManagement.requests[offered.requestId!]
      ).toMatchObject({ status: 'ACCEPTED', consents: { human: true } })
      expect(
        kind === 'APPOINT'
          ? fixture.state().social.reality.alliances.watch.coLeaderId
          : fixture.state().social.reality.alliances.watch.leaderId
      ).toBe('human')
    }
    expect(fixture.state().social.energyBank.human).toBe(20)
  })

  it('lets a leader confirm, rename, clear an officer, and remove a member through the same thread', () => {
    const fixture = createConversationFixture()
    seedAgreement(fixture, { coLeader: 'lia', initialNamePending: true })
    const perform = (actionId: string, extra = {}) =>
      fixture.dispatch(
        executeLiveConversationCommand(
          fixture.command({ kind: 'alliance', actionId, allianceId: 'watch', ...extra }, 'finn')
        )
      )
    expect(perform('keep_name').status).toBe('completed')
    expect(fixture.state().social.reality.alliances.watch.initialNamePending).toBe(false)
    expect(perform('rename', { name: '  The   Lantern  ' }).status).toBe('completed')
    expect(fixture.state().social.reality.alliances.watch.name).toBe('The Lantern')
    expect(perform('clear_coleader').status).toBe('completed')
    expect(fixture.state().social.reality.alliances.watch.coLeaderId).toBeUndefined()
    expect(perform('remove', { subjectId: 'lia' }).status).toBe('completed')
    expect(fixture.state().social.reality.alliances.watch.memberIds).not.toContain('lia')
    expect(
      perform('rename', { name: 'A deliberately much longer name than the core allows' }).status
    ).toBe('unavailable')
    expect(fixture.state().social.reality.alliances.watch.name).toBe('The Lantern')
  })

  it('routes a regular member’s rename and removal suggestions to officers rather than granting the requested changes', () => {
    const fixture = createConversationFixture()
    seedAgreement(fixture, { leader: 'finn' })
    const domain = structuredClone(fixture.state().social.reality)
    domain.relationships.finn.human.trust = -100
    fixture.dispatch(replaceRealityDomain(domain))
    const rename = fixture.dispatch(
      executeLiveConversationCommand(
        fixture.command(
          {
            kind: 'alliance',
            actionId: 'suggest_rename',
            allianceId: 'watch',
            name: 'Our New Name',
          },
          'finn'
        )
      )
    )
    expect(rename.status).toBe('declined')
    expect(fixture.state().social.reality.alliances.watch.name).toBe('The Watch')
    const remove = fixture.dispatch(
      executeLiveConversationCommand(
        fixture.command(
          { kind: 'alliance', actionId: 'suggest_remove', allianceId: 'watch', subjectId: 'lia' },
          'finn'
        )
      )
    )
    expect(remove.status).toBe('declined')
    expect(fixture.state().social.reality.alliances.watch.memberIds).toContain('lia')
    expect(
      Object.values(fixture.state().social.reality.allianceManagement.requests).map(
        (request) => request.kind
      )
    ).toEqual(['RENAME_SUGGESTION', 'REMOVE_SUGGESTION'])
  })

  it('lets the human withdraw their exact unresolved request without refunding or repeating its submission', () => {
    const fixture = createConversationFixture()
    // The native consent engine supports multiple human decision makers. Hold
    // one founder's consent to exercise withdrawal before the request settles.
    fixture.dispatch(
      hydrateGame({
        ...fixture.state().game,
        players: fixture
          .state()
          .game.players.map((player) =>
            player.id === 'kai' ? { ...player, isUser: true } : player
          ),
      })
    )
    const proposal = fixture.dispatch(
      executeLiveConversationCommand(
        fixture.command(
          {
            kind: 'alliance',
            actionId: 'found',
            name: 'Pending Watch',
            participantIds: ['finn', 'kai'],
          },
          'finn'
        )
      )
    )
    expect(proposal.status).toBe('pending')
    const request = Object.values(fixture.state().social.reality.allianceManagement.requests)[0]
    const withdrawal = getLiveConversationChoices(fixture.state(), 'finn').find(
      (choice) =>
        choice.intent.actionId === 'withdraw' && choice.intent.interactionId === request.id
    )!
    expect(withdrawal).toBeDefined()
    expect(
      fixture.dispatch(executeLiveConversationCommand(fixture.command(withdrawal.intent, 'dex')))
        .status
    ).toBe('unavailable')
    expect(
      fixture.dispatch(executeLiveConversationCommand(fixture.command(withdrawal.intent, 'finn')))
        .status
    ).toBe('completed')
    expect(fixture.state().social.reality.allianceManagement.requests[request.id].status).toBe(
      'WITHDRAWN'
    )
    expect(fixture.state().social.energyBank.human).toBe(17)
    expect(Object.values(fixture.state().social.reality.alliances)).toHaveLength(0)
  })

  it('renews an unresolved pact through a new consent request at the native renewal price', () => {
    const fixture = createConversationFixture()
    seedAgreement(fixture, {
      id: 'old-pact',
      kind: 'PACT',
      members: ['human', 'finn'],
      unresolved: true,
    })
    const choice = getLiveConversationChoices(fixture.state(), 'finn').find(
      (entry) => entry.intent.actionId === 'renew'
    )!
    expect(choice.costs?.energy).toBe(1)
    const result = fixture.dispatch(
      executeLiveConversationCommand(fixture.command(choice.intent, 'finn'))
    )
    const request = Object.values(fixture.state().social.reality.allianceManagement.requests)[0]
    expect(request).toMatchObject({ kind: 'PACT', basePactId: 'old-pact', candidateId: 'finn' })
    expect(fixture.state().social.energyBank.human).toBe(19)
    expect(result.status).toBe(request.status === 'ACCEPTED' ? 'completed' : 'declined')
    if (request.status === 'ACCEPTED') {
      expect(fixture.state().social.reality.alliances['old-pact'].status).toBe('DISSOLVED')
      expect(
        fixture.state().social.reality.alliances[request.resultAllianceId!].predecessorIds
      ).toContain('old-pact')
    }
  })

  it('requires an explicit departure when accepting an invitation at the group limit', () => {
    const fixture = createConversationFixture()
    seedAgreement(fixture, { id: 'old-one', name: 'Old One', members: ['human', 'finn', 'lia'] })
    seedAgreement(fixture, { id: 'old-two', name: 'Old Two', members: ['human', 'kai', 'blue'] })
    seedAgreement(fixture, {
      id: 'new-group',
      name: 'New Group',
      members: ['dex', 'nico', 'lia'],
      leader: 'dex',
    })
    const invitation = fixture.dispatch(
      executeAllianceManagementCommand({
        type: 'PROPOSE',
        kind: 'ADMIT',
        actorId: 'dex',
        allianceId: 'new-group',
        candidateId: 'human',
        commandId: 'invite-human',
      })
    )
    expect(
      fixture.state().social.reality.allianceManagement.requests[invitation.requestId!].status
    ).toBe('CONSENT')
    const choice = getLiveConversationChoices(fixture.state(), 'dex').find(
      (entry) => entry.intent.actionId === 'accept' && entry.intent.leaveAllianceId === 'old-one'
    )!
    expect(choice.label).toContain('New Group')
    expect(choice.label).toContain('Old One')
    expect(
      fixture.dispatch(
        executeLiveConversationCommand(
          fixture.command({ ...choice.intent, leaveAllianceId: undefined }, 'dex')
        )
      ).status
    ).toBe('declined')
    expect(fixture.state().social.reality.alliances['old-one'].memberIds).toContain('human')
    expect(
      fixture.dispatch(executeLiveConversationCommand(fixture.command(choice.intent, 'dex'))).status
    ).toBe('completed')
    expect(fixture.state().social.reality.alliances['old-one'].memberIds).not.toContain('human')
    expect(fixture.state().social.reality.alliances['old-two'].memberIds).toContain('human')
    expect(fixture.state().social.reality.alliances['new-group'].memberIds).toContain('human')
    expect(currentAllianceCounts(fixture.state().social.reality, 'human').groups).toBe(2)
    expect(fixture.state().social.energyBank.human).toBe(20)
  })
})

describe('group-scoped LIVE actions', () => {
  it('carries a target accepted in alliance chat into the actual nomination ceremony', () => {
    const fixture = createConversationFixture(
      { phase: 'nominations', publicModeEnabled: false },
      20,
      { planning: true }
    )
    seedAgreement(fixture, { members: ['human', 'dex', 'finn', 'lia'] })
    const domain = structuredClone(fixture.state().social.reality)
    domain.relationships.dex.human.trust = 100
    domain.relationships.dex.human.loyalty = 100
    domain.relationships.dex.kai.trust = -70
    domain.relationships.dex.kai.loyalty = -70
    fixture.dispatch(replaceRealityDomain(domain))
    const scope = getLiveAllianceScope(fixture.state(), 'watch', 'dex')!
    const pitch = getLiveConversationChoices(fixture.state(), 'dex', scope.id).find(
      (choice) => choice.intent.actionId === 'pitch_target' && choice.intent.subjectId === 'kai'
    )
    expect(pitch?.disabled).toBe(false)
    const result = fixture.dispatch(
      executeLiveConversationCommand(
        fixture.command(pitch!.intent, 'dex', {
          allianceId: scope.id,
          audienceIds: scope.memberIds,
        })
      )
    )
    expect(result.status, result.reply).toBe('completed')
    const revised = fixture.state().game.lohNominationPlan!
    expect(revised.targetId).toBe('kai')
    fixture.dispatch(advance())
    expect(fixture.state().game.nomineeIds).toEqual(revised.initialNomineeIds)
  })

  it('only exposes same-group management and consultations, and rejects private or cross-group commands', () => {
    const fixture = createConversationFixture()
    seedAgreement(fixture, { members: ['human', 'dex', 'finn', 'lia'] })
    const scope = getLiveAllianceScope(fixture.state(), 'watch', 'dex')!
    const choices = getLiveConversationChoices(fixture.state(), 'dex', 'watch')
    expect(choices.some((choice) => choice.intent.actionId === 'consult_alliance')).toBe(true)
    expect(choices.every((choice) => choice.intent.allianceId === 'watch')).toBe(true)
    expect(
      choices.some(
        (choice) =>
          ['found', 'protect'].includes(choice.intent.actionId ?? '') ||
          choice.intent.kind === 'vote_commitment'
      )
    ).toBe(false)
    for (const intent of [
      { kind: 'vote_commitment' as const, subjectId: 'nico' },
      { kind: 'social' as const, actionId: 'protect' },
      { kind: 'social' as const, actionId: 'ask_loh_target' },
      { kind: 'alliance' as const, actionId: 'dissolve', allianceId: 'another-group' },
    ])
      expect(
        fixture.dispatch(
          executeLiveConversationCommand(
            fixture.command(intent, 'dex', { allianceId: scope.id, audienceIds: scope.memberIds })
          )
        ).status
      ).toBe('unavailable')
    expect(fixture.state().social.energyBank.human).toBe(20)
    expect(Object.values(fixture.state().social.reality.promises)).toHaveLength(0)
    expect(
      fixture.dispatch(
        executeLiveConversationCommand(
          fixture.command(
            { kind: 'alliance', actionId: 'rename', allianceId: 'watch', name: 'New Watch' },
            'dex',
            { allianceId: 'watch', audienceIds: ['human', 'dex'] }
          )
        )
      ).status
    ).toBe('stale')
    expect(fixture.state().social.reality.alliances.watch.name).toBe('The Watch')
  })

  it('captures the original group audience before dissolution and preserves an independent pact', () => {
    const fixture = createConversationFixture({}, 20, { middleware: [liveConversationMiddleware] })
    seedAgreement(fixture)
    seedAgreement(fixture, { id: 'private-pact', kind: 'PACT', members: ['human', 'finn'] })
    const scope = getLiveAllianceScope(fixture.state(), 'watch', 'finn')!
    const result = fixture.dispatch(
      executeLiveConversationCommand(
        fixture.command({ kind: 'alliance', actionId: 'dissolve', allianceId: 'watch' }, 'finn', {
          allianceId: scope.id,
          audienceIds: scope.memberIds,
        })
      )
    )
    expect(result).toMatchObject({
      status: 'completed',
      allianceId: 'watch',
      audienceIds: scope.memberIds,
    })
    expect(fixture.state().social.reality.alliances.watch.status).toBe('DISSOLVED')
    expect(fixture.state().social.reality.alliances['private-pact'].status).toBe('ACTIVE')
    const heard = fixture
      .state()
      .social.reality.events.find((event) => event.type === 'LIVE_ALLIANCE_CONVERSATION')!
    expect(heard.participantIds).toEqual(scope.memberIds)
    expect(heard.actorId).toBe('human')
    expect(heard.reason).toBe(`The Big Eye: ${result.reply}`)
    expect(getLiveConversationChoices(fixture.state(), 'finn', 'watch')).toEqual([])
  })

  it('shares one strategy recap and reports an unchanged decision without charging again', () => {
    const fixture = createConversationFixture()
    seedAgreement(fixture, { members: ['human', 'dex', 'finn', 'lia'] })
    fixture.dispatch(
      recordSocialInquiry({
        id: 'private-nomination-advice',
        askerId: 'human',
        respondentId: 'dex',
        kind: 'NOMINATION_ADVICE',
        topicKey: 'nomination:2',
        day: 2,
        phase: 'social_1',
        answerTargetIds: ['nico'],
        answerText: 'I would name Nico. Keep this conversation between us.',
        tone: 'CANDID',
        hardRefused: false,
        infoAwarded: true,
      })
    )
    const scope = getLiveAllianceScope(fixture.state(), 'watch', 'dex')!
    const intent = { kind: 'social' as const, actionId: 'consult_alliance', allianceId: 'watch' }
    const first = fixture.dispatch(
      executeLiveConversationCommand(
        fixture.command(intent, 'dex', { allianceId: scope.id, audienceIds: scope.memberIds })
      )
    )
    expect(first.status, first.reply).toBe('completed')
    expect(first.audienceIds).toEqual(scope.memberIds)
    expect(first.replySpeaker).toBe('system')
    expect(first.reply).not.toContain('between us')
    const meeting = fixture
      .state()
      .social.reality.events.find((event) => event.type === 'ALLIANCE_STRATEGY_MEETING')!
    expect(meeting).toMatchObject({
      participantIds: expect.arrayContaining(scope.memberIds),
      allianceStrategy: {
        agenda: 'nominations',
        targetIds: expect.any(Array),
        fallbackTargetIds: expect.any(Array),
        recommendations: expect.arrayContaining([
          { advisorId: 'dex', targetIds: ['nico'] },
          { advisorId: 'finn', targetIds: expect.any(Array) },
          { advisorId: 'lia', targetIds: expect.any(Array) },
        ]),
      },
    })
    expect(meeting.allianceConsultationSummary).not.toContain('between us')
    expect(meeting.allianceStrategy?.targetIds).toHaveLength(2)
    const remaining = fixture.state().social.energyBank.human
    expect(remaining).toBeLessThan(20)
    const second = fixture.dispatch(
      executeLiveConversationCommand(
        fixture.command(intent, 'finn', { allianceId: scope.id, audienceIds: scope.memberIds })
      )
    )
    expect(second).toMatchObject({
      reply: 'The alliance has already discussed this decision. See the earlier discussion above.',
      replySpeaker: 'system',
      status: 'completed',
    })
    expect(second.reply).not.toBe(first.reply)
    expect(fixture.state().social.energyBank.human).toBe(remaining)
    expect(
      getLiveConversationChoices(fixture.state(), 'finn', 'watch').find(
        (entry) => entry.intent.actionId === 'consult_alliance'
      )?.costs?.energy
    ).toBe(0)
    expect(
      fixture
        .state()
        .social.reality.events.filter((event) => event.type === 'ALLIANCE_STRATEGY_MEETING')
    ).toHaveLength(1)
  })
})

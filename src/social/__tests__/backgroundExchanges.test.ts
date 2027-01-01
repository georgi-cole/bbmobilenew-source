import { describe, expect, it } from 'vitest'
import { chooseAiEvictionVoteFromRead } from '../../ai/evictionVoting'
import { visibleHouseStories } from '../../live/season/houseStoryCopy'
import { createInitialRealitySimulationState } from '../realitySimulation'
import {
  createInitialRealityDomainState,
  createRealityAlliance,
  getRealityActionContract,
  getRealityRelationship,
  normalizeRealityDomainState,
  runRealityOpportunity,
  visibleRealityEvents,
} from '../reality'
import type { RealityActorSnapshot, RealityContext, RealityDomainState } from '../reality'
import {
  BACKGROUND_EXCHANGE,
  findBackgroundSocialOpportunity,
  type BackgroundExchange,
} from '../reality/backgroundExchange'
import { collectCampaignVoteTargets } from '../reality/campaignVotePromises'

const week = 5
const participants = [
  { id: 'zed', status: 'active' },
  { id: 'lux', status: 'loh' },
  { id: 'kian', status: 'active' },
  { id: 'nova', status: 'active' },
  { id: 'mimi', status: 'active' },
  { id: 'human', status: 'active', isUser: true },
]
const actors: Record<string, RealityActorSnapshot> = Object.fromEntries(
  participants.map(({ id, status, isUser }) => [
    id,
    {
      id,
      isHuman: isUser === true,
      active: true,
      roles: [status],
      resources: { energy: 16, influence: 100, info: 100 },
    },
  ])
)

function context(phase: string, nominees: string[] = []): RealityContext {
  return {
    day: week,
    phase,
    gameMode: 'CLASSIC',
    socialIntensity: 'REALITY',
    audienceMode: 'OFF',
    feedPerspective: 'PLAYER_LIMITED',
    activeActorIds: participants.map(({ id }) => id),
    rolesByActor: Object.fromEntries(participants.map(({ id, status }) => [id, [status]])),
    atRiskActorIds: nominees,
    powerHolderIds: ['lux'],
  }
}

function exchange(input: {
  domain: RealityDomainState
  phase: string
  actorId: string
  recipientId: string
  subjectId?: string
  actionId: string
  backgroundExchange: BackgroundExchange
  accepted?: boolean
  nominees?: string[]
}) {
  const action = getRealityActionContract(input.actionId)
  if (!action) throw new Error(`Missing action ${input.actionId}`)
  return runRealityOpportunity({
    domain: input.domain,
    simulation: createInitialRealitySimulationState(41),
    opportunity: {
      actorId: input.actorId,
      direction: 'AI_TO_AI',
      context: context(input.phase, input.nominees),
      actors,
      candidates: [
        {
          action,
          targetIds: [input.recipientId],
          subjectId: input.subjectId,
          backgroundExchange: input.backgroundExchange,
          acceptanceChanceOverride:
            input.accepted === undefined ? undefined : input.accepted ? 1 : 0,
        },
      ],
    },
  })
}

function setupWarning() {
  const domain = createInitialRealityDomainState()
  createRealityAlliance(domain, {
    id: 'lux-kian',
    founderIds: ['lux', 'kian'],
    memberIds: ['lux', 'kian'],
    purpose: 'exchange observations',
    at: { day: week - 1, phase: 'social_2' },
  })
  getRealityRelationship(domain, 'lux', 'kian').trust = 64
  getRealityRelationship(domain, 'kian', 'lux').trust = 45
  getRealityRelationship(domain, 'kian', 'nova').loyalty = 42
  const pitch = exchange({
    domain,
    phase: 'social_1',
    actorId: 'zed',
    recipientId: 'lux',
    subjectId: 'nova',
    actionId: 'pitch_target',
    backgroundExchange: { kind: 'strategy_pitch', seasonId: 'season' },
    accepted: true,
  })
  expect(pitch.event?.tags).toContain(BACKGROUND_EXCHANGE)
  return pitch.domain
}

describe('background housemate exchanges', () => {
  it('lets a witnessed pitch lead to a private relay and a confirmed report after reload', () => {
    const original = setupWarning()
    const saved = normalizeRealityDomainState(JSON.parse(JSON.stringify(original)))
    const read = {
      seasonId: 'season',
      seed: 51,
      day: week,
      phase: 'social_2',
      players: participants,
      nomineeIds: ['nova', 'mimi'],
    }
    const ready = { ...saved, nextSequence: saved.nextSequence + 2 }
    const warning = findBackgroundSocialOpportunity({ ...read, actorId: 'lux', reality: ready })
    expect(warning).toMatchObject({
      actionId: 'warn_about_player',
      targetIds: ['kian'],
      subjectId: 'zed',
      backgroundExchange: { kind: 'warning_shared' },
    })
    expect(findBackgroundSocialOpportunity({ ...read, actorId: 'lux', reality: ready })).toEqual(
      warning
    )
    expect(
      findBackgroundSocialOpportunity({ ...read, actorId: 'mimi', reality: ready })
        ?.backgroundExchange.kind
    ).not.toBe('warning_shared')
    const relay = exchange({
      domain: ready,
      phase: 'social_2',
      actorId: 'lux',
      recipientId: 'kian',
      subjectId: 'zed',
      actionId: 'warn_about_player',
      backgroundExchange: warning!.backgroundExchange,
      accepted: true,
    })
    expect(relay.event?.tags).toContain(BACKGROUND_EXCHANGE)
    expect(
      Object.values(relay.domain.beliefsByOwner.kian).map(({ propositionType, sourceChain }) => ({
        propositionType,
        sourceChain,
      }))
    ).toEqual(
      expect.arrayContaining([{ propositionType: 'CAMPAIGN_REPORT', sourceChain: ['lux'] }])
    )
    expect(visibleHouseStories(relay.domain, 'season', 'human')).toEqual([])
    expect(relay.domain.relationships.kian.zed.perceivedThreat).toBe(3)
    expect(visibleHouseStories(relay.domain, 'season', 'nova')).toEqual([])
    expect(visibleRealityEvents(relay.domain, { actorId: 'mimi' })).not.toContainEqual(relay.event)
    expect(
      visibleHouseStories(relay.domain, 'season', 'kian')[0].beats.map(({ kind }) => kind)
    ).toEqual(['warning_shared'])

    const check = findBackgroundSocialOpportunity({
      ...read,
      actorId: 'kian',
      reality: { ...relay.domain, nextSequence: relay.domain.nextSequence + 2 },
    })
    expect(check).toMatchObject({
      actionId: 'ask_player_opinion',
      targetIds: ['zed'],
      subjectId: 'nova',
      backgroundExchange: { kind: 'claim_checked' },
    })
    const confirmed = exchange({
      domain: relay.domain,
      phase: 'social_2',
      actorId: 'kian',
      recipientId: 'zed',
      subjectId: 'nova',
      actionId: 'ask_player_opinion',
      backgroundExchange: check!.backgroundExchange,
      accepted: true,
    })
    const campaign = Object.values(confirmed.domain.beliefsByOwner.kian).find(
      ({ propositionType }) => propositionType === 'CAMPAIGN_REPORT'
    )
    expect(campaign?.sourceChain).toEqual(['lux', 'zed'])
    expect(campaign?.confidence).toBeGreaterThan(0.55)
    expect(visibleHouseStories(confirmed.domain, 'season', 'mimi')).toEqual([])
  })

  it('turns an accepted private vote ask into a real commitment, while a refusal leaves the ballot open', () => {
    const input = {
      domain: createInitialRealityDomainState(),
      phase: 'social_2',
      actorId: 'zed',
      recipientId: 'kian',
      subjectId: 'nova',
      nominees: ['nova', 'mimi'],
      actionId: 'rally_votes_against',
      backgroundExchange: { kind: 'strategy_pitch', seasonId: 'season' } as const,
    }
    const accepted = exchange({ ...input, accepted: true })
    expect(accepted.event?.outcome).toBe('SUCCESS')
    expect(collectCampaignVoteTargets(accepted.domain, week)).toEqual({ kian: ['nova'] })
    expect(collectCampaignVoteTargets(accepted.domain, week + 1)).toEqual({})
    const declined = exchange({ ...input, accepted: false })
    expect(declined.response?.accepted).toBe(false)
    expect(collectCampaignVoteTargets(declined.domain, week)).toEqual({})
    const vote = (domain: RealityDomainState) =>
      chooseAiEvictionVoteFromRead({
        week,
        voterId: 'kian',
        gameSeed: 12,
        activePlayerCount: 6,
        dramaSocialMode: true,
        hasStrategicAlliances: true,
        executedBackdoorTargetId: null,
        campaignTargets: collectCampaignVoteTargets(domain, week).kian,
        candidates: [
          { nomineeId: 'nova', threat: 2 },
          { nomineeId: 'mimi', threat: 3 },
        ].map((nominee) => ({
          ...nominee,
          allianceRead: {
            sharedProtection: 0,
            currentTargetPressure: 0,
            fallbackTargetPressure: 0,
            betrayalPressure: 0,
            sharedAllianceCount: 0,
            actorInfiltrator: false,
          },
          knownJealousy: {
            contribution: 0,
            partnerId: null,
            evidenceDay: null,
            confidence: 0,
            source: null,
          },
        })),
      }).selectedId
    expect(vote(accepted.domain)).toBe('nova')
    expect(vote(declined.domain)).toBe('mimi')
  })
})

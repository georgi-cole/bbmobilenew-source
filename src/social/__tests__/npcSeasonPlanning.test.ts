import { describe, expect, it } from 'vitest'
import { plannedNpcMove } from '../../ai/npcSeasonPlan'
import { buildLiveSeasonContext } from '../../live/season/context'
import { createConversationFixture } from '../../live/season/conversationTestFixtures'
import publicOpinionReducer, {
  initializeProfiles,
  setProfileApprovals,
} from '../../publicOpinion/publicOpinionSlice'
import {
  advance,
  commitPublicSave,
  getEligibleReplacementNominees,
  hydrateGame,
  setPhase,
  submitPovSaveTarget,
} from '../../store/gameSlice'
import { getLohDecisionStage } from '../lohReplacementWindow'
import { planNpcSeason, npcSeasonPlanningMiddleware } from '../npcSeasonPlanning'
import { getRealityRelationship } from '../reality/relationships'
import { recordSocialAction, replaceRealityDomain } from '../socialSlice'
import { createRealityAlliance } from '../reality/relationshipForms'
import { createInitialRealityDomainState } from '../reality/state'
import type { RealityPromise } from '../reality/types'

const publicOpinion = publicOpinionReducer(undefined, { type: 'test/init' })

describe('personal NPC season plans', () => {
  it('plans three decisions from the actor’s own ties and ignores any standings that have not been published', () => {
    const { state } = createConversationFixture({ publicModeEnabled: true })
    const root = structuredClone(state())
    const reality = root.social.reality
    getRealityRelationship(reality, 'dex', 'lia').loyalty = 90
    getRealityRelationship(reality, 'finn', 'kai').loyalty = 90
    const original = planNpcSeason({ ...root, publicOpinion })!
    expect(original.reason).toBe('opening')
    expect(original.plans.dex.coreIds[0]).toBe('lia')
    expect(original.plans.finn.coreIds[0]).toBe('kai')
    expect(original.plans.human).toBeUndefined()
    expect(original.plans.dex.moves).toEqual([
      expect.objectContaining({ decision: 'nominations', targetId: 'nico' }),
      expect.objectContaining({ decision: 'safety', targetId: 'dex', fallbackId: 'lia' }),
      expect.objectContaining({ decision: 'eviction' }),
    ])
    expect(
      planNpcSeason({
        ...root,
        publicOpinion: publicOpinionReducer(
          publicOpinionReducer(publicOpinion, initializeProfiles(['lia'])),
          setProfileApprovals({ lia: 99 })
        ),
      })
    ).toEqual(original)
    expect(
      planNpcSeason({ ...root, publicOpinion, game: { ...root.game, npcPlanning: original } })
    ).toBeNull()
  })

  it.each([
    ['dex', 'nico', 'finn'],
    ['lia', 'finn', 'nico'],
  ])(
    'updates %s’s shared agenda after official Public Save and Safety results',
    (lohId, primaryId, alternateId) => {
      const seed = createConversationFixture().state().game
      const fixture = createConversationFixture(
        {
          phase: 'pre_veto_public_save',
          lohId,
          publicModeEnabled: true,
          players: seed.players.map((player) => ({
            ...player,
            status:
              player.id === lohId
                ? 'loh'
                : ['finn', 'nico', 'blue'].includes(player.id)
                  ? 'nominated'
                  : 'active',
          })),
          nomineeIds: [primaryId, alternateId, 'blue'],
          awaitingPublicSave: true,
          nominationContext: {
            hohNomineeIds: [primaryId, alternateId],
            autoNomineeId: 'blue',
            publicSaveApplied: false,
          },
          lohNominationPlan: {
            ...seed.lohNominationPlan!,
            lohId,
            targetId: primaryId,
            initialNomineeIds: [primaryId, alternateId],
            status: 'initial_block_set',
          },
          lohSocialPlan: {
            ...seed.lohSocialPlan!,
            lohId,
            currentTargetId: primaryId,
            backupTargetId: 'kai',
            disclosedTargetByPlayerId: { human: primaryId },
          },
        },
        20,
        { planning: true, middleware: [npcSeasonPlanningMiddleware] }
      )
      const { state, dispatch } = fixture

      dispatch(commitPublicSave({ savedId: primaryId }))
      expect(state().game.npcPlanning?.reason).toBe('public_save')
      const currentTarget = state().game.lohSocialPlan?.currentTargetId
      expect([alternateId, 'blue']).toContain(currentTarget)
      expect(state().game.lohSocialPlan?.disclosedTargetByPlayerId?.human).toBe(primaryId)
      expect(getEligibleReplacementNominees(state().game).map(({ id }) => id)).not.toContain(
        primaryId
      )
      expect(buildLiveSeasonContext(state(), lohId)?.actor.ownNominationPlan?.targetId).toBe(
        currentTarget
      )

      dispatch(
        hydrateGame({
          ...state().game,
          phase: 'pos_ceremony_results',
          posWinnerId: 'human',
          awaitingPovSaveTarget: true,
        })
      )
      expect(getLohDecisionStage(state().game)).toBe('conditional_replacement')
      expect(state().game.npcPlanning?.reason).toBe('safety_holder')
      dispatch(submitPovSaveTarget(currentTarget!))
      expect(state().game.povSavedId).toBe(currentTarget)
      expect(state().game.npcPlanning?.reason).toBe('safety_result')
      expect(state().game.nomineeIds).toContain(state().game.lohSocialPlan?.currentTargetId)
      expect(state().game.lohSocialPlan?.currentTargetId).not.toBe(currentTarget)
      expect(getEligibleReplacementNominees(state().game).map(({ id }) => id)).not.toContain(
        currentTarget
      )
      expect(state().game.nomineeIds).toContain(
        plannedNpcMove(state().game, lohId, 'eviction')?.targetId
      )
    }
  )

  it('uses the LOH plan for the two discretionary seats and keeps the automatic Public Mode nominee', () => {
    const seed = createConversationFixture().state().game
    const { state, dispatch } = createConversationFixture(
      {
        phase: 'nominations',
        publicModeEnabled: true,
        lastHohCompFinisherId: 'blue',
        lohNominationPlan: {
          ...seed.lohNominationPlan!,
          strategy: 'backdoor',
          targetId: 'lia',
          initialNomineeIds: ['nico', 'finn'],
          pawnIds: ['nico', 'finn'],
        },
      },
      20,
      { planning: true, middleware: [npcSeasonPlanningMiddleware] }
    )
    dispatch(advance())
    expect(state().game.nomineeIds).toEqual(['nico', 'finn', 'blue'])
    expect(state().game.nominationContext).toMatchObject({
      hohNomineeIds: ['nico', 'finn'],
      autoNomineeId: 'blue',
    })
    expect(state().game.lohNominationPlan).toMatchObject({
      strategy: 'backdoor',
      targetId: 'lia',
      status: 'initial_block_set',
    })
  })

  it.each([false, true])(
    'weighs different housemates’ cases before locking nominations in Public Mode %s',
    (mode) => {
      const seed = createConversationFixture().state().game
      const fixture = createConversationFixture(
        {
          publicModeEnabled: mode,
          lastHohCompFinisherId: 'blue',
          liveSeason: undefined,
          lohNominationPlan: { ...seed.lohNominationPlan!, revision: 1 },
        },
        20,
        { planning: true, middleware: [npcSeasonPlanningMiddleware] }
      )
      const { state, dispatch } = fixture
      const reality = structuredClone(state().social.reality)
      getRealityRelationship(reality, 'dex', 'human').trust = 95
      getRealityRelationship(reality, 'dex', 'human').reliability = 80
      getRealityRelationship(reality, 'dex', 'lia').trust = 85
      getRealityRelationship(reality, 'dex', 'blue').trust = -75
      getRealityRelationship(reality, 'dex', 'blue').suspicion = 80
      dispatch(replaceRealityDomain(reality))
      const pitch = (actorId: string, subjectId: string, timestamp: number) =>
        dispatch(
          recordSocialAction({
            entry: {
              actionId: 'pitch_target',
              actorId,
              targetId: 'dex',
              subjectId,
              week: 2,
              phase: 'social_1',
              cost: 2,
              delta: 0,
              outcome: 'success',
              newEnergy: 18,
              timestamp,
              targetReactions: { dex: 'ACCEPT' },
            },
          })
        )

      pitch('human', 'kai', 1)
      pitch('lia', 'kai', 2)
      pitch('blue', 'finn', 3)
      pitch('blue', 'finn', 4)
      if (mode) pitch('lia', 'blue', 5)
      expect(state().game.lohNominationPlan).toMatchObject({ targetId: 'nico', revision: 1 })
      dispatch(setPhase('nominations'))
      dispatch(advance())
      expect(state().game.lohNominationPlan).toMatchObject({
        targetId: 'kai',
        revision: 2,
        status: 'initial_block_set',
        openingIntent: { targetId: 'nico', nomineeIds: ['nico', 'finn'] },
      })
      expect(state().game.nomineeIds).toContain('kai')
      if (mode) expect(state().game.nominationContext?.autoNomineeId).toBe('blue')
      pitch('human', 'lia', 6)
      expect(state().game.lohNominationPlan?.targetId).toBe('kai')
    }
  )

  it('can spare a pawn with a credible protection deal and keep the original ambush', () => {
    const seed = createConversationFixture().state().game
    const { state, dispatch } = createConversationFixture(
      {
        lohNominationPlan: {
          ...seed.lohNominationPlan!,
          strategy: 'backdoor',
          targetId: 'lia',
          initialNomineeIds: ['nico', 'finn'],
          pawnIds: ['nico', 'finn'],
        },
      },
      20,
      { planning: true, middleware: [npcSeasonPlanningMiddleware] }
    )
    const reality = structuredClone(state().social.reality)
    const relationship = getRealityRelationship(reality, 'dex', 'finn')
    relationship.trust = 96
    relationship.reliability = 77
    reality.promises.cover = {
      id: 'cover',
      kind: 'protect',
      promisorId: 'finn',
      beneficiaryIds: ['dex'],
      witnessIds: [],
      createdAt: { day: 2, phase: 'social_1' },
      stakes: 0.6,
      scope: {},
      status: 'ACTIVE',
    }
    dispatch(replaceRealityDomain(reality))
    dispatch(setPhase('nominations'))
    dispatch(advance())
    expect(state().game.lohNominationPlan).toMatchObject({ strategy: 'backdoor', targetId: 'lia' })
    expect(state().game.nomineeIds).not.toContain('finn')
    expect(state().game.nomineeIds).not.toContain('lia')
  })

  it('risks losing a formidable ally only with alternate cover and enough compatible votes', () => {
    const { state } = createConversationFixture({ phase: 'social_2', nomineeIds: ['blue', 'nico'] })
    const root = structuredClone(state())
    const { game, social } = root
    const reality = createInitialRealityDomainState()
    social.reality = reality
    social.relationships = {}
    const strength = { persuasion: 0, networkReach: 0, publicRespect: 0, juryAppeal: 0, score: 9 }
    game.strategicThreatReadsByActorId = { kai: { blue: strength } }
    game.players.find(({ id }) => id === 'blue')!.stats!.lohWins = 4
    createRealityAlliance(reality, {
      id: 'group',
      kind: 'GROUP',
      founderIds: ['kai', 'blue', 'lia'],
      memberIds: [],
      purpose: 'Trade cover',
      at: { day: 1, phase: 'social_1' },
    })
    getRealityRelationship(reality, 'kai', 'lia').trust = 73
    const read = () => planNpcSeason({ ...root, publicOpinion })!.plans.kai
    expect(read().opportunityTargetId).toBeUndefined()

    const pledge = (
      id: string,
      promisorId: string,
      targetId: string,
      audience: string
    ): RealityPromise => ({
      id,
      kind: 'campaign_vote',
      promisorId,
      beneficiaryIds: [audience],
      witnessIds: [],
      createdAt: { day: 2, phase: 'social_2' },
      deadline: { day: 2, phase: 'live_vote' },
      scope: { targetId },
      status: 'ACTIVE',
      stakes: 0.6,
    })
    reality.promises.one = pledge('one', 'finn', 'blue', 'kai')
    reality.promises.two = pledge('two', 'human', 'blue', 'kai')
    expect(read().opportunityTargetId).toBe('blue')
    expect(read().moves.find(({ decision }) => decision === 'eviction')?.targetId).toBe('blue')

    reality.promises.hidden = pledge('hidden', 'finn', 'nico', 'lia')
    expect(read().opportunityTargetId).toBe('blue')
    reality.promises.hidden.witnessIds.push('kai')
    expect(read().opportunityTargetId).toBeUndefined()
    delete reality.promises.hidden
    getRealityRelationship(reality, 'kai', 'lia').suspicion = 75
    expect(read().opportunityTargetId).toBeUndefined()
  })
})

import { describe, expect, it, vi } from 'vitest'
import {
  getGroundedLiveDialogueText,
  prepareLiveSeasonReply,
} from '../../server/live/seasonChatContext'
import {
  advance,
  applyMinigameWinner,
  commitNominees,
  commitPublicSave,
  getEligibleReplacementNominees,
  setPhase,
  setReplacementNominee,
} from '../../src/store/gameSlice'
import type { GameState } from '../../src/types'
import { createIncomingInteraction } from '../../src/social/incomingInteractionFactory'
import { captureLiveIncomingOrigin } from '../../src/live/season/incomingTopic'
import { parseLiveSeasonChatRequest } from '../../src/live/season/chatRequest'
import { buildLiveSeasonContext } from '../../src/live/season/context'
import {
  conversationTestPlayer as player,
  createConversationFixture,
} from '../../src/live/season/conversationTestFixtures'
import { readLiveNominationStatement } from '../../src/live/season/nominationStatement'
import type { LiveSeasonChatRequest, LiveSeasonMessage } from '../../src/live/season/protocol'

vi.mock('../../src/live/season/runtime', () => ({ isLiveSeasonRuntime: true }))

const wrongReply = {
  text: 'I thought your positioning was too slippery. Make a case for nominating Lux.',
  effect: { warmth: 0, trust: 0, respect: 0, suspicion: 0 },
  intent: { kind: 'social' as const, actionId: 'ask_player_opinion', subjectId: 'lux' },
}

function fixture(overrides: Partial<GameState> = {}, four = false) {
  return createConversationFixture(
    {
      week: four ? 12 : 11,
      mode: 'classic',
      phase: 'social_1',
      publicModeEnabled: true,
      lohId: four ? 'lux' : 'human',
      lastHohCompFinisherId: four ? 'kian' : 'nova',
      lohSocialPlan: null,
      lohNominationPlan: null,
      players: [
        player('human', 'Lia', four ? 'active' : 'loh'),
        player('lux', 'Lux', four ? 'loh' : 'active'),
        player('kian', 'Kian'),
        player('zed', 'Zed'),
        ...(four ? [] : [player('nova', 'Nova')]),
      ],
      ...overrides,
    },
    20,
    { planning: true }
  )
}

function request(
  f: ReturnType<typeof fixture>,
  speaker: string,
  text: string
): LiveSeasonChatRequest {
  const context = buildLiveSeasonContext(f.state(), speaker, text)!
  expect(context).toBeTruthy()
  context.language = 'en'
  return { requestId: 'current-turn', kind: 'chat', text, context }
}

function exchange(
  req: LiveSeasonChatRequest,
  userText: string,
  reply: string
): LiveSeasonMessage[] {
  return [userText, reply].map((text, index) => ({
    id: 'previous-' + index,
    requestId: 'previous-turn',
    targetId: req.context.actor.id,
    role: index ? 'assistant' : 'user',
    text,
    day: req.context.day,
    phase: req.context.phase,
    kind: 'chat',
  }))
}

describe('LIVE nomination facts and Public Save rules', () => {
  it('records and explains an unavoidable Final Four slate without blaming an ally', () => {
    const f = fixture({}, true)
    f.dispatch(advance())
    f.dispatch(advance())
    const game = f.state().game
    expect(game.nomineeIds).toEqual(expect.arrayContaining(['human', 'zed', 'kian']))
    expect(game.nominationDecisionReasons?.['12:lux:INITIAL:human']).toMatchObject({
      primaryReason: 'FORCED_BY_RULES',
      forcedChoice: true,
      eligibleAlternativeIds: [],
    })
    const req = request(f, 'lux', 'why did you nominate me')
    expect(req.context.nominationRules?.forcedOwnNomineeIds).toEqual(
      expect.arrayContaining(['human', 'zed'])
    )
    expect(prepareLiveSeasonReply(req, wrongReply).text).toMatch(/only eligible.*no alternative/iu)
    expect(
      getGroundedLiveDialogueText(request(f, 'lux', 'why did you nominate Kian?'), [])
    ).toMatch(/Kian went on the opening block automatically/u)
  })

  it('does not call an opening nomination forced when another eligible choice exists', () => {
    const f = fixture({ lohId: 'lux', publicModeEnabled: false }, true)
    const pre = request(f, 'lux', 'why would you nominate me?')
    expect(pre.context.nominationRules?.opening?.allChoicesRequired).toBe(false)
    f.dispatch(advance())
    f.dispatch(advance())
    const req = request(f, 'lux', 'why did you nominate me?')
    expect(req.context.nominationRules?.forcedOwnNomineeIds).toBeUndefined()
    expect(getGroundedLiveDialogueText(req, [])).toBeUndefined()
  })

  it('keeps Nova and Zed as proposed targets and Lux as the person being defended', () => {
    const f = fixture()
    const text = 'imma put nova and zed, lux has been loyal to me'
    const req = request(f, 'kian', text)
    const opener =
      'Several of us are uneasy about Lux. Will you hear the case before the slate is set?'
    const offer = createIncomingInteraction({
      id: 'test-offer',
      fromId: 'kian',
      type: 'deal_offer',
      text: opener,
      week: 11,
      phase: 'social_1',
      mode: 'drama',
      payload: {
        scenarioKey: 'direct_nomination_pitch',
        originActionId: 'pitch_target',
        subjectId: 'lux',
      },
    })
    const origin = captureLiveIncomingOrigin(
      f.state(),
      'kian',
      'human',
      { day: 11, phase: 'social_1' },
      opener,
      offer
    )
    expect(origin).toMatchObject({ purpose: 'strategy', subjectId: 'lux' })
    req.context.actor.incomingTopic = {
      ...origin,
      day: 11,
      phase: 'social_1',
      text: opener,
      requestId: 'incoming-turn',
      status: 'open',
    }
    expect(readLiveNominationStatement(text, req.context.cast)).toEqual({
      targetIds: ['nova', 'zed'],
      defendedIds: ['lux'],
    })
    expect(parseLiveSeasonChatRequest(req)).toMatchObject({
      context: { nominationRules: { automaticNomineeId: 'nova', opening: { slots: 2 } } },
    })
    expect(prepareLiveSeasonReply(req, wrongReply)).toEqual({
      text: expect.stringMatching(
        /Nova already has the automatic nomination.*considering Zed.*1 spot.*Lux safe/u
      ),
      effect: wrongReply.effect,
    })
    const followup = request(f, 'kian', 'what?')
    const messages = exchange(followup, text, 'I am keeping my thoughts to myself for now.')
    expect(getGroundedLiveDialogueText(followup, messages)).toMatch(/considering Zed.*Lux safe/u)
    expect(
      getGroundedLiveDialogueText(
        followup,
        messages.map((line) => ({ ...line, day: 10 }))
      )
    ).toBeUndefined()
  })

  it('reads other cast names and distinguishes an actual request or negation from a declaration', () => {
    const f = fixture({ publicModeEnabled: false })
    const req = request(f, 'zed', "I'll put Kian and Lux up because I trust Nova")
    expect(getGroundedLiveDialogueText(req, [])).toMatch(/Kian and Lux.*keep Nova safe/u)
    expect(
      getGroundedLiveDialogueText(
        request(f, 'zed', 'I am going to put up Lux and Kian. Nova has my back.'),
        []
      )
    ).toMatch(/Lux and Kian.*keep Nova safe/u)
    expect(
      readLiveNominationStatement('I am not going to nominate Lux', req.context.cast)
    ).toBeUndefined()
    expect(
      readLiveNominationStatement("I'll nominate Kian, can you vote him out?", req.context.cast)
    ).toBeUndefined()
    expect(
      readLiveNominationStatement('Ще номинирам Kian и Lux', req.context.cast)?.targetIds
    ).toEqual(['kian', 'lux'])
  })

  it('lets the LOH select the publicly saved player as a later Safety replacement', () => {
    const f = fixture({ phase: 'nomination_results', awaitingNominations: true })
    f.dispatch(commitNominees(['zed', 'kian']))
    expect(f.state().game.nomineeIds).toEqual(['zed', 'kian', 'nova'])
    f.dispatch(advance())
    f.dispatch(commitPublicSave({ savedId: 'kian' }))
    expect(f.state().game.nomineeIds).toEqual(['zed', 'nova'])
    f.dispatch(setPhase('pos_comp'))
    f.dispatch(
      applyMinigameWinner({
        winnerId: 'zed',
        participants: ['human', 'lux', 'kian', 'zed', 'nova'],
        skipSeasonUpdate: true,
      })
    )
    f.dispatch(setPhase('pos_ceremony'))
    f.dispatch(advance())
    const game = f.state().game
    expect(game.nomineeIds).toEqual(['nova'])
    expect(game.povSavedId).toBe('zed')
    expect(
      getEligibleReplacementNominees(game)
        .map(({ id }) => id)
        .sort()
    ).toEqual(['kian', 'lux'])
    f.dispatch(setReplacementNominee('kian'))
    expect(f.state().game.nomineeIds).toEqual(['nova', 'kian'])
    expect(f.state().game.publicSavedNomineeId).toBe('kian')
  })

  it.each([true, false])(
    'grounds Final Four strategy with Public Mode = %s',
    (publicModeEnabled) => {
      const f = fixture({ publicModeEnabled }, true)
      const text =
        'Kian and Zed are in an alliance and pact, if we dont stick together they will pick us off'
      const before = request(f, 'lux', text)
      const grounded = getGroundedLiveDialogueText(before, [])
      expect(grounded).toMatch(
        /If Kian and Zed are working together, you and I are their only other options/u
      )
      expect(grounded).toMatch(/Safety winner gets the sole eviction vote/u)
      if (publicModeEnabled) expect(grounded).toMatch(/automatic nominee.*audience/u)
      else expect(grounded).not.toMatch(/automatic nominee|audience/u)
      const clarification = request(
        f,
        'lux',
        'they are coming for you and me obviously there is no one left'
      )
      expect(
        getGroundedLiveDialogueText(clarification, exchange(before, text, 'I need more names.'))
      ).toBe(grounded)

      f.dispatch(advance())
      f.dispatch(advance())
      if (publicModeEnabled) {
        f.dispatch(advance())
        f.dispatch(commitPublicSave({ savedId: 'kian' }))
      }
      f.dispatch(setPhase('pos_comp'))
      f.dispatch(
        applyMinigameWinner({
          winnerId: 'zed',
          participants: ['human', 'lux', 'kian', 'zed'],
          skipSeasonUpdate: true,
        })
      )
      expect(f.state().game.phase).toBe('final4_eviction')
      expect(f.state().game.nomineeIds).toEqual(['human', 'kian'])
      const decision = request(f, 'lux', text)
      expect(getGroundedLiveDialogueText(decision, [])).toMatch(
        /sole vote belongs to Zed.*Lia and Kian/u
      )
    }
  )
})

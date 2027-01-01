import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { configureStore } from '@reduxjs/toolkit'
import { Provider } from 'react-redux'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import gameReducer, { createInitialGameState, setPhase } from '../../../store/gameSlice'
import settingsReducer, { setGameUX } from '../../../store/settingsSlice'
import socialReducer, {
  applyScheduledIncomingInteractionDelivery,
  hydrateSocial,
  closeIncomingInbox,
  openIncomingInbox,
  pushIncomingInteraction,
  replaceRealityDomain,
  updateRelationship,
  updateSocialMemory,
} from '../../../social/socialSlice'
import { socialMiddleware } from '../../../social/socialMiddleware'
import { hasAllianceBetween } from '../../../social/socialAlliance'
import {
  allianceRequestDecisionActors,
  manageAlliance,
} from '../../../social/reality/allianceManagement'
import { createInitialRealityDomainState, ensureRealityActors } from '../../../social/reality/state'
import { addRealityFact } from '../../../social/reality/knowledge'
import type { RealityFact } from '../../../social/reality/types'
import { createRealityAlliance } from '../../../social/reality/relationshipForms'
import IncomingInteractionsInbox from '../IncomingInteractionsInbox'
import { selectRequiredIncomingDecision } from '../../../social/incomingDecisions'
import { conversationTimeline } from '../../../live/season/conversationTimeline'
import { buildLiveSeasonContext } from '../../../live/season/context'
import { createIncomingInteraction } from '../../../social/incomingInteractionFactory'
import * as liveClient from '../../../live/season/client'
import { recordLiveConversationEntry } from '../../../live/season/conversationState'
import type { LiveSeasonMessage } from '../../../live/season/protocol'
import { liveConversationMiddleware } from '../../../live/season/liveConversationMiddleware'

const liveRuntime = vi.hoisted(() => ({ enabled: false }))
vi.mock('../../../live/season/runtime', () => ({
  get isLiveSeasonRuntime() {
    return liveRuntime.enabled
  },
}))
afterEach(() => {
  liveRuntime.enabled = false
  vi.restoreAllMocks()
})

function makeStore() {
  return configureStore({
    reducer: { game: gameReducer, social: socialReducer, settings: settingsReducer },
  })
}

function makeStoreWithSocialMiddleware() {
  return configureStore({
    reducer: { game: gameReducer, social: socialReducer, settings: settingsReducer },
    middleware: (getDefaultMiddleware) => getDefaultMiddleware().concat(socialMiddleware),
  })
}

function makeInboxStoreForGame(game: ReturnType<typeof createInitialGameState>) {
  return configureStore({
    reducer: { game: gameReducer, social: socialReducer, settings: settingsReducer },
    preloadedState: { game },
  })
}

function renderInbox(store: ReturnType<typeof makeStore>) {
  return render(
    <Provider store={store}>
      <MemoryRouter>
        <IncomingInteractionsInbox />
      </MemoryRouter>
    </Provider>
  )
}

function readyLiveClient(
  game: ReturnType<typeof createInitialGameState>,
  messages: LiveSeasonMessage[] = []
) {
  vi.spyOn(liveClient, 'useLiveSeasonClient').mockReturnValue({
    ...liveClient.liveSeasonClient.getSnapshot(),
    seasonId: game.gameId,
    day: game.week,
    session: {
      seasonId: game.gameId,
      csrfToken: 'test',
      available: true,
      configured: true,
      verified: true,
      provider: 'local',
      model: 'test',
      messages,
      limit: {
        dailyReplies: 30,
        deliveredReplies: 0,
        remainingReplies: 30,
        seasonRequests: 0,
        seasonRequestLimit: 200,
        committedMicroEur: 0,
        seasonLimitMicroEur: 400_000,
        globalCommittedMicroEur: 0,
        globalLimitMicroEur: 600_000,
      },
    },
  })
}

function getNonUserPlayer(store: ReturnType<typeof makeStore>) {
  const player = store.getState().game.players.find((candidate) => !candidate.isUser)
  if (!player) throw new Error('Expected a non-user player for test setup.')
  return player
}

describe('IncomingInteractionsInbox', () => {
  it('delivers an AI Safety huddle into its alliance thread before the player opens it', () => {
    liveRuntime.enabled = true
    const game = createInitialGameState({ seed: 33 })
    game.phase = 'pos_results'
    game.week = 7
    game.liveSeason = {
      enabled: true,
      version: 1,
      houseStoryVersion: 2,
      weekendsEnabled: false,
      appliedReplyIds: [],
    }
    const human = game.players.find(({ isUser }) => isUser)!
    const [holder, ally, nominee, alternative] = game.players.filter(({ isUser }) => !isUser)
    game.posWinnerId = holder.id
    game.nomineeIds = [nominee.id, alternative.id]
    const store = configureStore({
      reducer: { game: gameReducer, social: socialReducer, settings: settingsReducer },
      preloadedState: { game },
      middleware: (getDefaultMiddleware) =>
        getDefaultMiddleware().concat(liveConversationMiddleware),
    })
    const domain = createInitialRealityDomainState()
    const audience = [human.id, holder.id, ally.id]
    createRealityAlliance(domain, {
      id: 'real-group',
      kind: 'GROUP',
      founderIds: audience,
      memberIds: [],
      name: 'The Side Room',
      purpose: 'Compare strategic reads',
      at: { day: 4, phase: 'social_1' },
    })
    store.dispatch(replaceRealityDomain(domain))
    readyLiveClient(game)
    const interaction = createIncomingInteraction({
      id: 'new-safety-huddle',
      fromId: holder.id,
      type: 'deal_offer',
      text: `How do we feel about me saving ${nominee.name}?`,
      week: 7,
      phase: 'pos_results',
      mode: 'drama',
      payload: {
        scenarioKey: 'alliance_power_safety_huddle',
        allianceId: 'real-group',
        allianceStrategyKind: 'SAFETY',
        allianceGroupHuddle: true,
        allianceGroupMemberIds: audience,
        liveAllianceThread: true,
        liveAllianceAudienceIds: audience,
        subjectId: nominee.id,
        allianceMemberTargetPreferences: { [holder.id]: nominee.id, [ally.id]: alternative.id },
      },
    })
    store.dispatch(
      applyScheduledIncomingInteractionDelivery({
        deliveries: [{ interaction, priority: 'high', scheduledAt: 1 }],
        remainingScheduled: [],
        week: 7,
        phase: 'pos_results',
      })
    )
    const entries = store.getState().game.liveSeason?.conversationEntries ?? []
    expect(entries).toHaveLength(2)
    expect(entries).toEqual([
      expect.objectContaining({ allianceId: 'real-group', targetId: holder.id }),
      expect.objectContaining({
        allianceId: 'real-group',
        targetId: ally.id,
        reply: expect.stringContaining(alternative.name),
      }),
    ])
    expect(conversationTimeline([], entries, holder.id)).toHaveLength(0)
    store.dispatch(openIncomingInbox())
    renderInbox(store)
    fireEvent.click(screen.getByRole('button', { name: 'Open conversation' }))
    const chat = screen.getByRole('region', { name: 'LIVE conversation' })
    expect(within(chat).getByRole('heading', { name: 'The Side Room' })).toBeVisible()
    expect(within(chat).getByText(interaction.text)).toBeVisible()
    expect(
      within(chat).getByText(new RegExp(`My preference would be to save ${alternative.name}`))
    ).toBeVisible()
    expect(store.getState().game.liveSeason?.conversationEntries).toHaveLength(2)
  })

  it('opens and answers a required LIVE offer inside Incoming without accepting it', async () => {
    liveRuntime.enabled = true
    const game = createInitialGameState()
    game.phase = 'social_1'
    game.liveSeason = { enabled: true, version: 1, weekendsEnabled: false, appliedReplyIds: [] }
    const store = makeInboxStoreForGame(game)
    const actor = getNonUserPlayer(store)
    readyLiveClient(game)
    const send = vi
      .spyOn(liveClient.liveSeasonClient, 'send')
      .mockImplementation(async (context, text, _kind, requestId) => {
        store.dispatch(
          recordLiveConversationEntry({
            seasonId: context.seasonId,
            entry: {
              id: requestId!,
              requestId: requestId!,
              targetId: context.actor.id,
              day: context.day,
              phase: context.phase,
              createdAt: Date.now(),
              source: 'ai',
              userText: text,
              reply: 'We can talk through it first.',
              status: 'completed',
            },
          })
        )
      })
    store.dispatch(
      pushIncomingInteraction({
        id: 'live-current-offer',
        fromId: actor.id,
        type: 'deal_offer',
        text: 'Can we agree to protect each other?',
        createdAt: 1,
        createdWeek: game.week,
        expiresAtWeek: game.week,
        read: false,
        requiresResponse: true,
        resolved: false,
      })
    )
    store.dispatch(openIncomingInbox())
    const { container } = renderInbox(store)
    expect(selectRequiredIncomingDecision(store.getState())?.id).toBe('live-current-offer')
    expect(container.querySelector('button[data-response-type="accept"]')).toBeEnabled()
    fireEvent.click(screen.getByRole('button', { name: 'Open conversation' }))
    const inbox = within(screen.getByRole('dialog', { name: 'Incoming interactions' }))
    const chat = within(inbox.getByRole('region', { name: 'LIVE conversation' }))
    expect(store.getState().social.incomingInboxOpen).toBe(true)
    expect(store.getState().social.panelOpen).toBe(false)
    expect(chat.getByText('Can we agree to protect each other?')).toBeVisible()
    expect(inbox.queryByRole('button', { name: 'Open conversation' })).not.toBeInTheDocument()
    expect(
      store
        .getState()
        .social.incomingInteractions.find((entry) => entry.id === 'live-current-offer')
    ).toMatchObject({ read: true, resolved: false })
    expect(selectRequiredIncomingDecision(store.getState())).toBeNull()
    const lines = conversationTimeline(
      [],
      store.getState().game.liveSeason?.conversationEntries ?? [],
      actor.id
    )
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatchObject({
      role: 'assistant',
      targetId: actor.id,
      text: 'Can we agree to protect each other?',
    })
    fireEvent.change(chat.getByRole('textbox', { name: 'Your message' }), {
      target: { value: 'What did you have in mind?' },
    })
    fireEvent.click(chat.getByRole('button', { name: 'Send' }))
    expect(await chat.findByText('We can talk through it first.')).toBeVisible()
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({ actor: expect.objectContaining({ id: actor.id }) }),
      'What did you have in mind?',
      'chat',
      expect.any(String)
    )
    expect(send.mock.calls[0][0].alliance).toBeUndefined()
    fireEvent.click(inbox.getByRole('button', { name: 'Back to inbox' }))
    expect(inbox.queryByRole('region', { name: 'LIVE conversation' })).not.toBeInTheDocument()
    expect(inbox.getByRole('button', { name: 'Close inbox' })).toBeVisible()
    expect(store.getState().social.incomingInboxOpen).toBe(true)
    expect(store.getState().game.liveSeason?.conversationEntries).toHaveLength(2)
  })

  it('resolves Ignore and adds The Big Eye’s walk-away notice once', () => {
    liveRuntime.enabled = true
    const game = createInitialGameState()
    game.phase = 'social_1'
    game.liveSeason = { enabled: true, version: 1, weekendsEnabled: false, appliedReplyIds: [] }
    const store = makeInboxStoreForGame(game)
    const actor = getNonUserPlayer(store)
    const human = game.players.find((player) => player.isUser)!
    const affinity = () =>
      store.getState().social.relationships[actor.id]?.[human.id]?.affinity ?? 0
    const initial = affinity()
    store.dispatch(
      pushIncomingInteraction({
        id: 'walk-away',
        fromId: actor.id,
        type: 'check_in',
        text: 'Can we talk?',
        createdAt: 1,
        createdWeek: game.week,
        expiresAtWeek: game.week,
        read: false,
        resolved: false,
        requiresResponse: true,
      })
    )
    store.dispatch(openIncomingInbox())
    renderInbox(store)
    fireEvent.click(screen.getByRole('button', { name: 'Ignore' }))
    expect(store.getState().social.incomingInteractions[0]).toMatchObject({
      read: true,
      resolved: true,
      resolvedWith: 'ignore',
    })
    expect(affinity()).toBeLessThan(initial)
    expect(selectRequiredIncomingDecision(store.getState())).toBeNull()
    const timeline = conversationTimeline(
      [],
      store.getState().game.liveSeason?.conversationEntries ?? [],
      actor.id
    )
    expect(timeline.map(({ role, text }) => [role, text])).toEqual([
      ['assistant', 'Can we talk?'],
      ['system', `You walked away and left ${actor.name} without a response.`],
    ])
    expect(screen.queryByRole('button', { name: 'Ignore' })).not.toBeInTheDocument()
  })

  it('shows four distinct choices on an optional LIVE check-in and files it when opened', () => {
    liveRuntime.enabled = true
    const game = createInitialGameState()
    game.phase = 'social_1'
    game.liveSeason = { enabled: true, version: 1, weekendsEnabled: false, appliedReplyIds: [] }
    const store = makeInboxStoreForGame(game)
    store.dispatch(
      pushIncomingInteraction({
        id: 'optional-opener',
        fromId: getNonUserPlayer(store).id,
        type: 'check_in',
        text: 'You found your feet quickly in here.',
        createdAt: 1,
        createdWeek: game.week,
        expiresAtWeek: game.week,
        requiresResponse: false,
        read: false,
        resolved: false,
        payload: { scenarioKey: 'relationship_friendship_check_in', responsePolicy: 'optional' },
      })
    )
    store.dispatch(openIncomingInbox())
    renderInbox(store)
    const message = within(screen.getByRole('listitem'))
    expect(message.getAllByRole('button')).toHaveLength(4)
    expect(message.getByRole('button', { name: 'Ignore' })).toBeVisible()
    expect(message.queryByRole('button', { name: 'Leave it for now' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Open conversation' }))
    expect(screen.getByRole('region', { name: 'LIVE conversation' })).toHaveTextContent(
      'You found your feet quickly in here.'
    )
    fireEvent.click(screen.getByRole('button', { name: 'Back to inbox' }))
    expect(screen.queryByText('You found your feet quickly in here.')).not.toBeInTheDocument()
    expect(store.getState().game.liveSeason?.conversationEntries?.[0].reply).toBe(
      'You found your feet quickly in here.'
    )
  })

  it('keeps a proactive LIVE opener in Incoming and clears the selection when the inbox closes', () => {
    liveRuntime.enabled = true
    const game = createInitialGameState()
    game.phase = 'social_1'
    game.liveSeason = { enabled: true, version: 1, weekendsEnabled: false, appliedReplyIds: [] }
    const store = makeInboxStoreForGame(game)
    const actor = getNonUserPlayer(store)
    readyLiveClient(game, [
      {
        id: 'initiative-1',
        requestId: 'initiative-1',
        targetId: actor.id,
        role: 'assistant',
        text: 'I thought you should hear this from me.',
        day: game.week,
        phase: game.phase,
        kind: 'initiative',
      },
    ])
    store.dispatch(openIncomingInbox())
    renderInbox(store)
    fireEvent.click(screen.getByRole('button', { name: 'Open conversation' }))
    expect(screen.getByRole('region', { name: 'LIVE conversation' })).toHaveTextContent(
      'I thought you should hear this from me.'
    )
    expect(store.getState().social.panelOpen).toBe(false)
    act(() => store.dispatch(closeIncomingInbox()))
    act(() => store.dispatch(openIncomingInbox()))
    expect(screen.queryByRole('region', { name: 'LIVE conversation' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Open conversation' })).not.toBeInTheDocument()
  })

  it('opens a Safety thank-you after the earlier live conversation and remembers it for replies', () => {
    liveRuntime.enabled = true
    const game = createInitialGameState()
    game.phase = 'social_2'
    const actor =
      game.players.find(({ name }) => name === 'Quinn') ??
      game.players.find(({ isUser }) => !isUser)!
    const earlier = 'I will agree for now, but I need to see us follow through for each other.'
    game.liveSeason = {
      enabled: true,
      version: 1,
      weekendsEnabled: false,
      appliedReplyIds: [],
      conversationEntries: [
        {
          id: 'existing-pact',
          requestId: 'existing-pact',
          targetId: actor.id,
          day: game.week,
          phase: 'social_1',
          createdAt: Date.now() - 10_000,
          source: 'ai',
          userText: 'Can we make a pact?',
          reply: earlier,
          status: 'completed',
        },
      ],
    }
    const store = makeInboxStoreForGame(game)
    const text =
      'You took my name off the block. I will not forget that when life in the Hub gets difficult again.'
    store.dispatch(
      pushIncomingInteraction(
        createIncomingInteraction({
          id: 'safety-thanks',
          fromId: actor.id,
          type: 'compliment',
          text,
          week: game.week,
          phase: 'pos_ceremony_results',
          mode: 'drama',
          payload: { scenarioKey: 'post_veto_gratitude' },
        })
      )
    )
    store.dispatch(openIncomingInbox())
    renderInbox(store)
    fireEvent.click(screen.getByRole('button', { name: 'Open conversation' }))

    const state = store.getState()
    expect(
      conversationTimeline([], state.game.liveSeason!.conversationEntries!, actor.id).map(
        ({ text }) => text
      )
    ).toEqual(['Can we make a pact?', earlier, text])
    expect(
      buildLiveSeasonContext(state, actor.id)?.actor.canonicalConversation?.at(-1)
    ).toMatchObject({
      reply: text,
      speakerId: actor.id,
    })
    const [existing, incoming] = state.game.liveSeason!.conversationEntries!
    const oldSave = [
      existing,
      { ...incoming, createdAt: 1_234_567, phase: 'pos_ceremony_results' },
      {
        ...existing,
        id: 'later-answer',
        requestId: 'later-answer',
        phase: game.phase,
        createdAt: incoming.createdAt + 1,
        userText: 'Happy to have helped.',
        reply: 'I appreciate it.',
      },
    ]
    expect(conversationTimeline([], oldSave, actor.id).map((line) => line.text)).toEqual([
      'Can we make a pact?',
      earlier,
      text,
      'Happy to have helped.',
      'I appreciate it.',
    ])
  })

  it('keeps a quick reply, the original message, and the reaction in the same private thread', () => {
    liveRuntime.enabled = true
    const game = createInitialGameState()
    game.phase = 'social_2'
    game.dramaSocialMode = true
    game.liveSeason = { enabled: true, version: 1, weekendsEnabled: false, appliedReplyIds: [] }
    const store = makeInboxStoreForGame(game)
    const actor = getNonUserPlayer(store)
    const text = 'You took my name off the block. I will not forget that.'
    store.dispatch(
      pushIncomingInteraction(
        createIncomingInteraction({
          id: 'safety-thanks-quick-reply',
          fromId: actor.id,
          type: 'compliment',
          text,
          week: game.week,
          phase: game.phase,
          mode: 'drama',
          payload: { scenarioKey: 'post_veto_gratitude' },
        })
      )
    )
    store.dispatch(openIncomingInbox())
    renderInbox(store)
    const quickReply = screen.getByRole('button', { name: /share the relief|celebrate together/i })
    const label = quickReply.textContent
    fireEvent.click(quickReply)
    const state = store.getState()
    const entries = state.game.liveSeason!.conversationEntries!
    const lines = conversationTimeline([], entries, actor.id)
    expect(lines).toHaveLength(3)
    expect(lines[0]).toMatchObject({ role: 'assistant', text, initiative: true })
    expect(lines[1]).toMatchObject({ role: 'action', text: label })
    expect(lines[2]).toMatchObject({ role: 'assistant', initiative: false })
    expect(lines[2].text).not.toContain('replies:')
    expect(conversationTimeline([], entries, 'any-other-housemate')).toEqual([])
  })

  it('records an invitation to talk as an Incoming choice and follows up in character', () => {
    liveRuntime.enabled = true
    const game = createInitialGameState({ seed: 33 })
    game.phase = 'social_1'
    game.liveSeason = { enabled: true, version: 1, weekendsEnabled: false, appliedReplyIds: [] }
    const store = makeInboxStoreForGame(game)
    const actor = getNonUserPlayer(store)
    const opening = 'I’m still getting used to the Hub. Are you finding it easy to settle in?'
    store.dispatch(
      pushIncomingInteraction(
        createIncomingInteraction({
          id: 'friendship-quick-choice',
          fromId: actor.id,
          type: 'check_in',
          text: opening,
          week: game.week,
          phase: game.phase,
          mode: 'drama',
          payload: {
            scenarioKey: 'relationship_friendship_check_in',
            relationshipIntent: 'CONNECT',
          },
        })
      )
    )
    store.dispatch(openIncomingInbox())
    renderInbox(store)
    fireEvent.click(screen.getByRole('button', { name: 'Let them in' }))

    const state = store.getState()
    const entries = state.game.liveSeason!.conversationEntries!
    expect(entries[1]).toMatchObject({ incomingChoice: 'Let them in' })
    expect(entries[1].userText).toBeUndefined()
    expect(conversationTimeline([], entries, actor.id)).toMatchObject([
      { role: 'assistant', text: opening, initiative: true },
      { role: 'action', text: 'Let them in' },
      { role: 'assistant', initiative: false, text: expect.stringMatching(/\?$/) },
    ])
    expect(
      buildLiveSeasonContext(state, actor.id)?.actor.canonicalConversation?.at(-1)
    ).toMatchObject({
      userText: 'Incoming choice: Let them in',
      speakerId: actor.id,
    })
    expect(state.social.commitments).toHaveLength(0)
  })

  it('lets Kai answer a quick reassurance live while resolving the protection offer once', async () => {
    liveRuntime.enabled = true
    const game = createInitialGameState()
    game.phase = 'social_2'
    game.dramaSocialMode = true
    game.liveSeason = { enabled: true, version: 1, weekendsEnabled: false, appliedReplyIds: [] }
    const actor = game.players.find((player) => !player.isUser)!
    actor.name = 'Kai'
    const store = makeInboxStoreForGame(game)
    const opening =
      'I can put my vote or power behind you when it matters. I want to know if we are on the same side.'
    store.dispatch(
      pushIncomingInteraction({
        id: 'kai-protection',
        fromId: actor.id,
        type: 'deal_offer',
        text: opening,
        createdAt: 8,
        createdWeek: game.week,
        expiresAtWeek: game.week,
        read: false,
        requiresResponse: true,
        resolved: false,
        payload: { scenarioKey: 'alliance_reassurance', originActionId: 'protect' },
      })
    )
    let deliver!: (reply: string) => void
    const voice = vi.spyOn(liveClient.liveSeasonClient, 'voiceIncomingReply').mockImplementation(
      () =>
        new Promise((resolve) => {
          deliver = resolve
        })
    )
    store.dispatch(openIncomingInbox())
    const { container } = renderInbox(store)
    const quickReply = container.querySelector<HTMLButtonElement>(
      'button[data-response-type="positive"], button[data-response-type="accept"]'
    )!
    expect(quickReply).toBeEnabled()
    fireEvent.click(quickReply)
    const resolved = store.getState().social.incomingInteractions[0]
    expect(resolved).toMatchObject({ resolved: true, resolutionOrigin: 'player' })
    expect(voice).toHaveBeenCalledOnce()
    expect(voice).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'incoming_reply',
        text: 'Reassure them',
        context: expect.objectContaining({
          actorId: actor.id,
          opening,
          outcome: expect.stringMatching(/offer|acceptance/),
        }),
      })
    )
    const timeline = () =>
      conversationTimeline([], store.getState().game.liveSeason!.conversationEntries!, actor.id)
    expect(timeline()).toHaveLength(3)
    expect(timeline()[1]).toMatchObject({ role: 'action', text: 'Reassure them' })
    expect(timeline()[2]).toMatchObject({
      role: 'assistant',
      text: 'My offer still stands. Tell me what support you need.',
    })
    await act(async () => deliver('I’ll stand by my offer. Tell me where you need me.'))
    expect(timeline()).toHaveLength(3)
    expect(timeline()[1]).toMatchObject({ role: 'action', text: 'Reassure them' })
    expect(timeline()[2]).toMatchObject({
      role: 'assistant',
      text: 'I’ll stand by my offer. Tell me where you need me.',
    })
    expect(store.getState().social.incomingInteractions[0]).toBe(resolved)
  })

  it('shows an AI group invitation in Incoming after member approval and accepts it there', async () => {
    const store = makeStore()
    const game = store.getState().game
    const human = game.players.find((player) => player.isUser)!
    const activePlayers = game.players.filter(
      (player) => player.status !== 'evicted' && player.status !== 'jury'
    )
    const activeActorIds = activePlayers.map((player) => player.id)
    const founders = activePlayers.filter((player) => !player.isUser).slice(0, 3)
    expect(founders).toHaveLength(3)

    const at = { day: game.week, phase: game.phase }
    const reality = createInitialRealityDomainState()
    ensureRealityActors(reality, activeActorIds)
    const alliance = createRealityAlliance(reality, {
      id: 'ai-alliance-incoming-test',
      kind: 'GROUP',
      founderIds: founders.map((player) => player.id),
      memberIds: [],
      purpose: 'Mutual protection',
      name: 'Night Owls',
      at,
    })
    alliance.status = 'ACTIVE'

    const context = {
      at,
      activeActorIds,
      // Keep the test's AI votes explicit so it can model both sides of the gate.
      humanActorIds: activeActorIds,
      seed: game.seed ?? 1,
    }
    const proposed = manageAlliance(
      reality,
      {
        type: 'PROPOSE',
        kind: 'ADMIT',
        actorId: alliance.leaderId!,
        allianceId: alliance.id,
        candidateId: human.id,
      },
      context
    )
    expect(proposed.requestId).toBeTruthy()
    const request = reality.allianceManagement.requests[proposed.requestId!]
    expect(request.status).toBe('VOTING')

    store.dispatch(replaceRealityDomain(reality))
    store.dispatch(openIncomingInbox())
    renderInbox(store)
    expect(screen.queryByText('Alliance proposals and votes · 1')).not.toBeInTheDocument()

    for (const actorId of allianceRequestDecisionActors(request))
      manageAlliance(
        reality,
        { type: 'RESPOND', requestId: request.id, actorId, accept: true },
        context
      )
    expect(request.status).toBe('CONSENT')
    expect(request.candidateInvitedAt).toBeDefined()

    store.dispatch(replaceRealityDomain(reality))
    expect(await screen.findByText('Alliance proposals and votes · 1')).toBeInTheDocument()
    expect(
      screen.getByText(
        'The group approved your admission. Accept to join as a regular member. Current members: ' +
          founders.map((player) => player.name).join(' · ') +
          '.'
      )
    ).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Accept invitation' }))

    await waitFor(() => {
      expect(store.getState().social.reality.alliances[alliance.id].memberIds).toContain(human.id)
    })
    expect(screen.getByRole('status')).toHaveTextContent("You're in! Night Owls now has 4 members.")
  })

  it.each(['classic', 'live', 'outage'] as const)(
    'lets you choose a group-limit swap in Incoming (%s)',
    async (mode) => {
      const live = mode !== 'classic'
      const initial = createInitialGameState()
      if (live) {
        liveRuntime.enabled = true
        initial.phase = 'social_1'
        initial.liveSeason = {
          enabled: true,
          version: 1,
          weekendsEnabled: false,
          appliedReplyIds: [],
        }
      }
      const store = live ? makeInboxStoreForGame(initial) : makeStore()
      const game = store.getState().game
      if (mode === 'outage') {
        vi.spyOn(liveClient, 'useLiveSeasonClient').mockReturnValue({
          ...liveClient.liveSeasonClient.getSnapshot(),
          seasonId: game.gameId,
          day: game.week,
          error: 'server_unavailable',
        })
      }
      const human = game.players.find((player) => player.isUser)!
      const activePlayers = game.players.filter(
        (player) => player.status !== 'evicted' && player.status !== 'jury'
      )
      const nonHuman = activePlayers.filter((player) => !player.isUser)
      const inviteMembers = nonHuman.slice(0, 3)
      const firstOldMembers = nonHuman.slice(3, 5)
      const secondOldMembers = nonHuman.slice(5, 7)
      const at = { day: game.week, phase: game.phase }
      const reality = createInitialRealityDomainState()
      ensureRealityActors(
        reality,
        activePlayers.map((player) => player.id)
      )
      const invitedAlliance = createRealityAlliance(reality, {
        id: 'incoming-switch-target',
        kind: 'GROUP',
        founderIds: inviteMembers.map((player) => player.id),
        memberIds: [],
        purpose: 'Mutual protection',
        name: 'Night Owls',
        at,
      })
      invitedAlliance.status = 'ACTIVE'
      const currentAlliances = [
        createRealityAlliance(reality, {
          id: 'incoming-switch-old-one',
          kind: 'GROUP',
          founderIds: [human.id, firstOldMembers[0].id],
          memberIds: [firstOldMembers[1].id],
          purpose: 'Mutual protection',
          name: 'Old Circle',
          at,
        }),
        createRealityAlliance(reality, {
          id: 'incoming-switch-old-two',
          kind: 'GROUP',
          founderIds: [human.id, secondOldMembers[0].id],
          memberIds: [secondOldMembers[1].id],
          purpose: 'Mutual protection',
          name: 'Quiet Group',
          at,
        }),
      ]
      currentAlliances.forEach((entry) => (entry.status = 'ACTIVE'))
      const context = {
        at,
        activeActorIds: activePlayers.map((player) => player.id),
        humanActorIds: activePlayers.map((player) => player.id),
        seed: game.seed ?? 1,
      }
      const proposed = manageAlliance(
        reality,
        {
          type: 'PROPOSE',
          kind: 'ADMIT',
          actorId: invitedAlliance.leaderId!,
          allianceId: invitedAlliance.id,
          candidateId: human.id,
        },
        context
      )
      const request = reality.allianceManagement.requests[proposed.requestId!]
      for (const actorId of allianceRequestDecisionActors(request))
        manageAlliance(
          reality,
          { type: 'RESPOND', requestId: request.id, actorId, accept: true },
          context
        )
      expect(request.status).toBe('CONSENT')

      store.dispatch(replaceRealityDomain(reality))
      store.dispatch(openIncomingInbox())
      renderInbox(store)

      if (mode === 'live') {
        expect(
          screen.getByRole('combobox', { name: 'Alliance to leave for Night Owls' })
        ).toBeInTheDocument()
        fireEvent.click(screen.getByRole('button', { name: 'Open conversation' }))
        expect(screen.getByRole('region', { name: 'LIVE conversation' })).toHaveTextContent(
          `Talk to ${activePlayers.find(({ id }) => id === request.proposerId)?.name}`
        )
        expect(store.getState().social.panelOpen).toBe(false)
        expect(store.getState().social.reality.allianceManagement.requests[request.id].status).toBe(
          'CONSENT'
        )
        expect(
          store.getState().social.reality.alliances[currentAlliances[0].id].memberIds
        ).toContain(human.id)
        fireEvent.click(screen.getByRole('button', { name: 'Back to inbox' }))
      } else {
        expect(screen.queryByRole('button', { name: 'Open conversation' })).not.toBeInTheDocument()
      }

      const departurePicker = await screen.findByRole('combobox', {
        name: 'Alliance to leave for Night Owls',
      })
      const accept = screen.getByRole('button', { name: 'Accept and switch alliances' })
      expect(accept).toBeDisabled()
      fireEvent.change(departurePicker, { target: { value: currentAlliances[0].id } })
      expect(accept).toBeEnabled()
      fireEvent.click(accept)

      await waitFor(() => {
        expect(store.getState().social.reality.alliances[invitedAlliance.id].memberIds).toContain(
          human.id
        )
      })
      expect(
        store.getState().social.reality.alliances[currentAlliances[0].id].memberIds
      ).not.toContain(human.id)
      expect(store.getState().social.reality.alliances[currentAlliances[1].id].memberIds).toContain(
        human.id
      )
    }
  )

  it('lets the alliance leader accept a member rename suggestion in Incoming', async () => {
    const store = makeStore()
    const game = store.getState().game
    const human = game.players.find((player) => player.isUser)!
    const activePlayers = game.players.filter(
      (player) => player.status !== 'evicted' && player.status !== 'jury'
    )
    const otherMembers = activePlayers.filter((player) => !player.isUser).slice(0, 2)
    const at = { day: game.week, phase: game.phase }
    const reality = createInitialRealityDomainState()
    ensureRealityActors(
      reality,
      activePlayers.map((player) => player.id)
    )
    const alliance = createRealityAlliance(reality, {
      id: 'rename-suggestion-incoming-test',
      kind: 'GROUP',
      founderIds: [human.id, ...otherMembers.map((player) => player.id)],
      memberIds: [],
      purpose: 'Mutual protection',
      name: 'Night Owls',
      leaderId: human.id,
      at,
    })
    alliance.status = 'ACTIVE'

    const proposer = otherMembers[0]
    const context = {
      at,
      activeActorIds: activePlayers.map((player) => player.id),
      humanActorIds: [human.id],
      displayNames: Object.fromEntries(activePlayers.map((player) => [player.id, player.name])),
      viewerActorId: human.id,
      seed: game.seed ?? 1,
    }
    const suggestion = manageAlliance(
      reality,
      {
        type: 'SUGGEST_RENAME',
        allianceId: alliance.id,
        actorId: proposer.id,
        name: 'The Late Shift',
      },
      context
    )
    expect(suggestion.status).toBe('APPLIED')
    store.dispatch(replaceRealityDomain(reality))
    store.dispatch(openIncomingInbox())
    renderInbox(store)

    expect(await screen.findByText('Alliance proposals and votes · 1')).toBeInTheDocument()
    expect(
      screen.getByText(
        'Suggested name: The Late Shift. Accept to rename the group; decline to keep its current name.'
      )
    ).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Accept new name' }))
    await waitFor(() => {
      expect(store.getState().social.reality.alliances[alliance.id].name).toBe('The Late Shift')
    })
  })

  it('uses one chronological message stream and collapsed History', async () => {
    const store = makeStore()
    store.dispatch(openIncomingInbox())
    const otherId = getNonUserPlayer(store).id

    store.dispatch(
      pushIncomingInteraction({
        id: 'interaction-low-later',
        fromId: otherId,
        type: 'compliment',
        text: 'Low later.',
        createdAt: 120,
        createdWeek: 1,
        expiresAtWeek: 2,
        read: false,
        requiresResponse: false,
        resolved: false,
      })
    )
    store.dispatch(
      pushIncomingInteraction({
        id: 'interaction-medium-soon',
        fromId: otherId,
        type: 'gossip',
        text: 'Medium soon.',
        createdAt: 140,
        createdWeek: 1,
        expiresAtWeek: 1,
        read: false,
        requiresResponse: false,
        resolved: false,
      })
    )
    store.dispatch(
      pushIncomingInteraction({
        id: 'interaction-high-later',
        fromId: otherId,
        type: 'deal_offer',
        text: 'High later.',
        createdAt: 160,
        createdWeek: 1,
        expiresAtWeek: 2,
        read: false,
        requiresResponse: true,
        resolved: false,
      })
    )
    store.dispatch(
      pushIncomingInteraction({
        id: 'interaction-high-soon',
        fromId: otherId,
        type: 'nomination_plea',
        text: 'High soon.',
        createdAt: 180,
        createdWeek: 1,
        expiresAtWeek: 1,
        read: false,
        requiresResponse: true,
        resolved: false,
      })
    )
    store.dispatch(
      pushIncomingInteraction({
        id: 'interaction-readonly',
        fromId: otherId,
        type: 'compliment',
        text: 'House update.',
        payload: { responsePolicy: 'readOnly' },
        createdAt: 185,
        createdWeek: 1,
        expiresAtWeek: 1,
        read: false,
        requiresResponse: false,
        resolved: false,
      })
    )
    store.dispatch(
      pushIncomingInteraction({
        id: 'interaction-resolved',
        fromId: otherId,
        type: 'compliment',
        text: 'Resolved note.',
        createdAt: 190,
        createdWeek: 1,
        expiresAtWeek: 1,
        read: true,
        requiresResponse: true,
        resolved: true,
        resolvedAt: 190,
        resolvedWeek: 1,
        resolvedWith: 'positive',
      })
    )

    renderInbox(store)

    expect(screen.getByText('4 open conversations · 1 house update')).toBeInTheDocument()

    const messagesSection = screen.getByLabelText('Messages')
    const messageItems = within(messagesSection).getAllByRole('listitem')
    expect(messageItems).toHaveLength(5)
    expect(messageItems[0].textContent).toContain('Low later.')
    expect(messageItems[1].textContent).toContain('Medium soon.')
    expect(messageItems[2].textContent).toContain('High later.')
    expect(messageItems[3].textContent).toContain('High soon.')
    expect(messageItems[4].textContent).toContain('House update.')

    const readOnlyItem = screen.getByText('House update.').closest('[role="listitem"]')
    expect(readOnlyItem).not.toBeNull()
    expect(within(readOnlyItem as HTMLElement).queryByRole('button')).not.toBeInTheDocument()

    fireEvent.click(screen.getByText('History · 1'))
    expect(screen.getByText('Resolved note.')).toBeInTheDocument()

    await waitFor(() => {
      expect(store.getState().social.incomingInteractions.every((entry) => entry.read)).toBe(true)
    })
  })

  it('responds without parroting the selected button as a second explanation', () => {
    const store = makeStore()
    store.dispatch(setPhase('week_start'))
    store.dispatch(openIncomingInbox())
    const otherPlayer = getNonUserPlayer(store)
    store.dispatch(
      pushIncomingInteraction({
        id: 'interaction-3',
        fromId: otherPlayer.id,
        type: 'warning',
        text: 'Careful this week.',
        createdAt: 300,
        createdWeek: 1,
        expiresAtWeek: 1,
        read: false,
        requiresResponse: true,
        resolved: false,
      })
    )

    renderInbox(store)
    fireEvent.click(document.querySelector('[data-response-type="positive"]')!)

    const entry = store
      .getState()
      .social.incomingInteractions.find((interaction) => interaction.id === 'interaction-3')
    expect(entry?.resolved).toBe(true)
    expect(entry?.resolvedWith).toBe('positive')
    expect(entry?.outcomeText).toMatch(/unconfirmed|registered|changed how/i)
    expect(entry?.outcomeText).not.toMatch(/your choice/i)
  })

  it('prefers the authored reply over a second relationship summary', () => {
    const store = makeStore()
    store.dispatch(setPhase('week_start'))
    store.dispatch(openIncomingInbox())
    const otherPlayer = getNonUserPlayer(store)
    store.dispatch(
      pushIncomingInteraction({
        id: 'authored-reaction-check-in',
        fromId: otherPlayer.id,
        type: 'check_in',
        text: 'Can we talk about where we stand?',
        payload: { scenarioKey: 'generic_check_in', variantId: 'generic_check_in_direct:1' },
        createdAt: 301,
        createdWeek: 1,
        expiresAtWeek: 1,
        read: false,
        requiresResponse: true,
        resolved: false,
      })
    )

    renderInbox(store)
    fireEvent.click(screen.getByRole('button', { name: 'Be honest' }))

    const entry = store
      .getState()
      .social.incomingInteractions.find(
        (interaction) => interaction.id === 'authored-reaction-check-in'
      )
    expect(entry?.reactionText).toMatch(new RegExp(`^${otherPlayer.name} replies:`))
    expect(entry?.reactionText).toContain('"')
    expect(entry?.outcomeText).toContain('appreciate the direct answer')
    expect(screen.getByText(entry!.reactionText!)).toBeInTheDocument()
    expect(screen.queryByText(entry!.outcomeText!)).not.toBeInTheDocument()
    const responseCard = screen.getByText(entry!.reactionText!).closest('.inbox-item__feedback')
    expect(responseCard).not.toBeNull()
    expect(responseCard?.querySelectorAll('p')).toHaveLength(1)
    expect(
      screen
        .getByText(entry!.reactionText!)
        .closest('[role="listitem"]')
        ?.querySelectorAll('.inbox-item__feedback')
    ).toHaveLength(1)
  })

  it('hides a campaign paraphrase but keeps a concrete pact outcome beside the reply', () => {
    const store = makeStore()
    store.dispatch(openIncomingInbox())
    const otherPlayer = getNonUserPlayer(store)
    const campaignReply = `${otherPlayer.name} replies: "My case is that I am a number you can work with. If you keep me safe, I will show you that in the next decision."`
    const campaignSummary = `${otherPlayer.name} says they need one firm vote before they can pressure the fence-sitters.`
    const pactReply = `${otherPlayer.name} replies: "I will remember that you chose to work with me."`
    const pactOutcome = `The alliance with ${otherPlayer.name} is now active. Later votes and nominations will show whether it holds.`
    const resolvedBase = {
      fromId: otherPlayer.id,
      createdWeek: 1,
      expiresAtWeek: 1,
      read: true,
      requiresResponse: true,
      resolved: true,
      resolvedAt: 200,
      resolvedWeek: 1,
      resolvedWith: 'positive' as const,
    }

    store.dispatch(
      pushIncomingInteraction({
        ...resolvedBase,
        id: 'campaign-response-summary',
        type: 'check_in',
        text: 'Keep me over the other nominee and you will not regret it.',
        payload: { scenarioKey: 'nominee_campaign' },
        createdAt: 200,
        reactionText: campaignReply,
        outcomeText: campaignSummary,
      })
    )
    store.dispatch(
      pushIncomingInteraction({
        ...resolvedBase,
        id: 'pact-response-state-change',
        type: 'alliance_proposal',
        text: 'Want to make a pact?',
        createdAt: 201,
        reactionText: pactReply,
        outcomeText: pactOutcome,
      })
    )

    renderInbox(store)
    fireEvent.click(screen.getByText('History · 2'))

    expect(screen.getByText(campaignReply)).toBeInTheDocument()
    expect(screen.queryByText(campaignSummary)).not.toBeInTheDocument()
    expect(screen.getByText(pactReply)).toBeInTheDocument()
    expect(screen.getByText(pactOutcome)).toBeInTheDocument()
  })

  it('hides an emotional outcome that only repeats the spoken relationship reaction', () => {
    const store = makeStoreWithSocialMiddleware()
    store.dispatch(setPhase('week_start'))
    store.dispatch(openIncomingInbox())
    const otherPlayer = getNonUserPlayer(store)
    store.dispatch(
      pushIncomingInteraction({
        id: 'relationship-check-in-no-duplicate',
        fromId: otherPlayer.id,
        type: 'check_in',
        text: 'Can we talk about how close we have become?',
        payload: {
          scenarioKey: 'relationship_friendship_check_in',
          variantId: 'relationship_friendship_check_in:1',
        },
        createdAt: 302,
        createdWeek: 1,
        expiresAtWeek: 1,
        read: false,
        requiresResponse: true,
        resolved: false,
      })
    )

    renderInbox(store)
    fireEvent.click(screen.getByRole('button', { name: 'Let them in' }))

    const entry = store
      .getState()
      .social.incomingInteractions.find(
        (interaction) => interaction.id === 'relationship-check-in-no-duplicate'
      )
    expect(entry?.reactionText).toMatch(new RegExp(`^${otherPlayer.name} replies:`))
    expect(entry?.outcomeText).toContain('same closeness and trust')
    expect(screen.getByText(entry!.reactionText!)).toBeInTheDocument()
    expect(screen.queryByText(entry!.outcomeText!)).not.toBeInTheDocument()
    const responseCard = screen.getByText(entry!.reactionText!).closest('.inbox-item__feedback')
    expect(responseCard?.querySelectorAll('p')).toHaveLength(1)
  })

  it('shows an action-specific reaction once without repeating its relationship paraphrase', () => {
    const store = makeStoreWithSocialMiddleware()
    store.dispatch(setPhase('week_start'))
    store.dispatch(openIncomingInbox())
    const otherPlayer = getNonUserPlayer(store)
    store.dispatch(
      pushIncomingInteraction({
        id: 'action-specific-apology-reaction',
        fromId: otherPlayer.id,
        type: 'check_in',
        text: 'I owe you an apology. I handled that badly, and I want to own it.',
        payload: {
          originActionId: 'apologize',
          scenarioKey: 'relationship_repair_follow_up',
          variantId: 'apologize:repair:1',
        },
        createdAt: 304,
        createdWeek: 1,
        expiresAtWeek: 1,
        read: false,
        requiresResponse: true,
        resolved: false,
      })
    )

    renderInbox(store)
    fireEvent.click(screen.getByRole('button', { name: 'Accept their apology' }))

    const entry = store
      .getState()
      .social.incomingInteractions.find(
        (interaction) => interaction.id === 'action-specific-apology-reaction'
      )
    expect(entry?.reactionText).toMatch(new RegExp(`^${otherPlayer.name} reacts:`))
    expect(entry?.reactionText).not.toContain('"')
    expect(entry?.outcomeText).toMatch(/fixing this will take more than one good conversation/i)
    expect(screen.getByText(entry!.reactionText!)).toBeInTheDocument()
    expect(screen.queryByText(entry!.outcomeText!)).not.toBeInTheDocument()
    const responseCard = screen.getByText(entry!.reactionText!).closest('.inbox-item__feedback')
    expect(responseCard?.querySelectorAll('p')).toHaveLength(1)
  })

  it('hides a summary that restates uncertainty already expressed in the reply', () => {
    const store = makeStoreWithSocialMiddleware()
    store.dispatch(setPhase('week_start'))
    store.dispatch(openIncomingInbox())
    const otherPlayer = getNonUserPlayer(store)
    store.dispatch(
      pushIncomingInteraction({
        id: 'social-momentum-no-paraphrase',
        fromId: otherPlayer.id,
        type: 'warning',
        text: 'The Hub is paying attention to how much ground you are covering.',
        payload: { scenarioKey: 'social_momentum_notice', variantId: 'social-momentum:1' },
        createdAt: 303,
        createdWeek: 1,
        expiresAtWeek: 1,
        read: false,
        requiresResponse: true,
        resolved: false,
      })
    )

    renderInbox(store)
    fireEvent.click(screen.getByRole('button', { name: 'Compare what they saw' }))

    const entry = store
      .getState()
      .social.incomingInteractions.find(
        (interaction) => interaction.id === 'social-momentum-no-paraphrase'
      )
    expect(entry?.outcomeText).toContain('watching who approaches you')
    expect(screen.getByText(entry!.reactionText!)).toBeInTheDocument()
    expect(screen.queryByText(entry!.outcomeText!)).not.toBeInTheDocument()
  })

  it('keeps an answered check-in visible with a concrete outcome', () => {
    const store = makeStore()
    store.dispatch(openIncomingInbox())
    const other = getNonUserPlayer(store)
    store.dispatch(
      pushIncomingInteraction({
        id: 'public-save-check-in',
        fromId: other.id,
        type: 'check_in',
        text: 'That public save changed the temperature in the house. We should talk.',
        createdAt: 310,
        createdWeek: 1,
        expiresAtWeek: 2,
        read: false,
        requiresResponse: false,
        resolved: false,
      })
    )
    renderInbox(store)
    fireEvent.click(screen.getByRole('button', { name: /honest|open up|let them in/i }))
    expect(
      screen.getByText(/took your honesty seriously|appreciated the openness/i)
    ).toBeInTheDocument()
    expect(screen.getByText(/public save changed the temperature/i)).toBeInTheDocument()
  })

  it('forms a reciprocal alliance once without premium currency in Normal Mode', () => {
    const store = makeStoreWithSocialMiddleware()
    store.dispatch(setPhase('week_start'))
    store.dispatch(openIncomingInbox())
    const humanId = store.getState().game.players.find((player) => player.isUser)!.id
    const otherPlayer = getNonUserPlayer(store)
    store.dispatch(
      pushIncomingInteraction({
        id: 'alliance-proposal',
        fromId: otherPlayer.id,
        type: 'alliance_proposal',
        text: 'Want to lock this in?',
        createdAt: 320,
        createdWeek: 1,
        expiresAtWeek: 1,
        read: false,
        requiresResponse: true,
        resolved: false,
      })
    )

    renderInbox(store)
    fireEvent.click(document.querySelector('[data-response-type="accept"]')!)

    const socialState = store.getState().social
    expect(socialState.relationships[otherPlayer.id]?.[humanId]?.tags).toContain('alliance')
    expect(socialState.relationships[humanId]?.[otherPlayer.id]?.tags).toContain('alliance')
    expect(hasAllianceBetween(socialState.relationships, humanId, otherPlayer.id)).toBe(true)
    expect(socialState.energyBank[humanId] ?? 0).toBe(0)
    expect(socialState.energyBank[otherPlayer.id] ?? 0).toBe(0)
    expect(socialState.influenceBank[humanId] ?? 0).toBe(0)
    expect(socialState.influenceBank[otherPlayer.id] ?? 0).toBe(0)
  })

  it('lets the player ask about or delay a personal pact without rejecting it', async () => {
    const store = makeStoreWithSocialMiddleware()
    store.dispatch(setPhase('week_start'))
    store.dispatch(openIncomingInbox())
    const humanId = store.getState().game.players.find((player) => player.isUser)!.id
    const otherPlayer = getNonUserPlayer(store)
    const day = store.getState().game.week ?? 1
    store.dispatch(
      pushIncomingInteraction({
        id: 'pact-follow-up',
        fromId: otherPlayer.id,
        type: 'alliance_proposal',
        text: 'Would you make this official?',
        payload: {
          scenarioKey: 'week_start_alliance_lock',
          personalPactPlan: 'I want us to share reads before either of us commits to a target.',
        },
        createdAt: 321,
        createdWeek: day,
        createdDay: day,
        createdPhase: 'week_start',
        deadline: { day, phase: 'social_2', policy: 'AUTO_IGNORE' },
        expiresAtWeek: day,
        read: false,
        requiresResponse: true,
        resolved: false,
      })
    )

    renderInbox(store)

    expect(screen.getByText('personal pact offer')).toBeInTheDocument()
    expect(
      screen.getByText(`Offer closes Day ${day} · end of the final campaign window`)
    ).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Ask for their plan' }))

    let offer = store
      .getState()
      .social.incomingInteractions.find((interaction) => interaction.id === 'pact-follow-up')!
    expect(offer.resolved).toBe(false)
    expect(offer.outcomeText).toContain('I want us to share reads')
    expect(offer.outcomeText).toContain('No target or vote is agreed yet')
    expect(offer.payload?.pactPlanRequested).toBe(true)
    expect(hasAllianceBetween(store.getState().social.relationships, humanId, otherPlayer.id)).toBe(
      false
    )

    fireEvent.click(screen.getByRole('button', { name: 'Need time' }))
    offer = store
      .getState()
      .social.incomingInteractions.find((interaction) => interaction.id === 'pact-follow-up')!
    expect(offer.resolved).toBe(false)
    expect(offer.deadline).toMatchObject({ day: day + 1, phase: 'social_2' })
    expect(offer.outcomeText).toContain(`through Day ${day + 1}'s final campaign window`)
    expect(offer.outcomeText).toContain('No target or vote is agreed yet')
    expect(screen.queryByRole('button', { name: 'Need time' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Ask for their plan' })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Decline' }))
    offer = store
      .getState()
      .social.incomingInteractions.find((interaction) => interaction.id === 'pact-follow-up')!
    expect(offer.resolved).toBe(true)
    expect(offer.outcomeText).toBe('You declined the personal pact offer. No pact was formed.')
  })

  it('records the chosen Safety nominee ID and goodwill even when two names match', () => {
    const game = createInitialGameState()
    game.phase = 'pos_results'
    game.doubleEviction = { usedCount: 1, weekActive: true, pendingSecondEviction: null }
    const human = game.players.find((player) => player.isUser)!
    const [holder, first, second, third] = game.players.filter((player) => !player.isUser)
    game.lohId = human.id
    human.status = 'loh'
    game.posWinnerId = holder.id
    holder.status = 'pos'
    first.name = second.name = 'Alex'
    game.nomineeIds = [first.id, second.id, third.id]
    const store = makeInboxStoreForGame(game)
    store.dispatch(
      pushIncomingInteraction({
        id: 'three-nominee-consultation',
        fromId: holder.id,
        type: 'deal_offer',
        text: 'Who would you prefer I save?',
        payload: {
          scenarioKey: 'safety_holder_consults_loh',
          nomineeIds: game.nomineeIds,
        },
        createdWeek: game.week,
        createdAt: 1,
        expiresAtWeek: game.week + 1,
        read: false,
        requiresResponse: true,
        resolved: false,
      })
    )
    store.dispatch(openIncomingInbox())
    renderInbox(store)

    expect(screen.getByRole('button', { name: 'Save ' + third.name })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Save Alex (nominee 1)' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Save Alex (nominee 2)' }))

    const { game: settledGame, social } = store.getState()
    expect(settledGame.lohSafetyAdvice).toMatchObject({ advice: 'use', targetId: second.id })
    expect(social.socialMemory[holder.id][human.id].trustMomentum).toBeGreaterThan(0)
    expect(social.incomingInteractions[0]).toMatchObject({
      resolvedChoiceId: 'safety-save:' + second.id,
      receipt: { kind: 'gameplay' },
    })
    expect(screen.getByText(/now knows you prefer Safety used on Alex/i)).toBeInTheDocument()
  })

  it.each([
    {
      scenario: 'hoh_safety_request',
      phase: 'loh_results',
      terms: /keep me off the block at nominations/i,
      choice: 'Take the deal',
      outcome: 'accept',
    },
    {
      scenario: 'nominee_veto_pitch',
      phase: 'pos_results',
      terms: /use Safety to take me off the block/i,
      choice: 'Reject the deal',
      outcome: 'decline',
    },
  ] as const)('shows LIVE offer terms in Incoming for $scenario', (testCase) => {
    liveRuntime.enabled = true
    const game = createInitialGameState({ seed: 33 })
    game.phase = testCase.phase
    game.week = 5
    game.liveSeason = { enabled: true, version: 1, weekendsEnabled: false, appliedReplyIds: [] }
    const human = game.players.find(({ isUser }) => isUser)!
    const sender = game.players.find(({ isUser }) => !isUser)!
    if (game.phase === 'loh_results') {
      game.lohId = human.id
      human.status = 'loh'
    } else {
      game.posWinnerId = human.id
      human.status = 'pos'
      game.nomineeIds = [sender.id]
      sender.status = 'nominated'
    }
    const store = makeInboxStoreForGame(game)
    if (game.phase === 'loh_results') readyLiveClient(game)
    store.dispatch(
      pushIncomingInteraction(
        createIncomingInteraction({
          id: 'live-offer-terms',
          fromId: sender.id,
          type: 'deal_offer',
          text: 'Can we talk about what I can do for you?',
          week: game.week,
          phase: game.phase,
          mode: 'drama',
          payload: { scenarioKey: testCase.scenario },
        })
      )
    )
    store.dispatch(openIncomingInbox())
    renderInbox(store)
    const inbox = within(screen.getByRole('dialog', { name: 'Incoming interactions' }))

    fireEvent.click(inbox.getByRole('button', { name: 'Ask what they are offering' }))

    const pending = () => store.getState().social.incomingInteractions[0]
    expect(pending()).toMatchObject({ read: true, resolved: false })
    expect(store.getState().social.commitments).toHaveLength(0)
    expect(inbox.getByText(testCase.terms)).toBeVisible()
    expect(inbox.getByRole('button', { name: testCase.choice })).toBeVisible()

    fireEvent.click(inbox.getByRole('button', { name: 'Continue in LIVE Chat' }))
    const chat = within(inbox.getByRole('region', { name: 'LIVE conversation' }))
    expect(chat.getByText(testCase.terms)).toBeVisible()
    expect(store.getState().social.panelOpen).toBe(false)
    fireEvent.click(inbox.getByRole('button', { name: 'Back to inbox' }))
    fireEvent.click(inbox.getByRole('button', { name: 'Close inbox' }))
    act(() => store.dispatch(openIncomingInbox()))

    const reopened = within(screen.getByRole('dialog', { name: 'Incoming interactions' }))
    expect(reopened.getByText(testCase.terms)).toBeVisible()
    fireEvent.click(reopened.getByRole('button', { name: testCase.choice }))
    expect(pending()).toMatchObject({ resolved: true, resolvedWith: testCase.outcome })
    expect(store.getState().social.commitments).toHaveLength(testCase.outcome === 'accept' ? 1 : 0)
  })

  it.each([
    ['Take the deal', 'accept', true],
    ['Reject the deal', 'decline', false],
    ['Walk away', 'dismiss', false],
  ] as const)(
    'keeps a clarified deal open through a save and lets the player choose %s',
    (label, resolvedWith, makesPromise) => {
      const game = createInitialGameState()
      game.week = 4
      game.phase = 'loh_results'
      const human = game.players.find((player) => player.isUser)!
      const sender = game.players.find((player) => !player.isUser)!
      game.lohId = human.id
      human.status = 'loh'
      const store = makeInboxStoreForGame(game)
      store.dispatch(
        pushIncomingInteraction({
          id: 'clarified-deal',
          fromId: sender.id,
          type: 'deal_offer',
          text: 'I want to make a deal before nominations.',
          payload: { scenarioKey: 'hoh_safety_request', modeAtCreation: 'normal' },
          createdWeek: game.week,
          createdAt: 1,
          expiresAtWeek: game.week + 1,
          read: false,
          requiresResponse: true,
          resolved: false,
        })
      )
      store.dispatch(openIncomingInbox())
      const view = renderInbox(store)
      fireEvent.click(screen.getByRole('button', { name: 'Ask what they are offering' }))

      expect(screen.getByText(/keep me off the block at nominations/i)).toBeInTheDocument()
      expect(store.getState().social.incomingInteractions[0]).toMatchObject({
        resolved: false,
        dialogue: { question: 'ask_deal_terms' },
      })
      expect(store.getState().social.commitments).toHaveLength(0)

      view.unmount()
      const resumed = makeInboxStoreForGame(game)
      resumed.dispatch(hydrateSocial(JSON.parse(JSON.stringify(store.getState().social))))
      resumed.dispatch(openIncomingInbox())
      renderInbox(resumed)

      expect(screen.queryByRole('button', { name: 'Ask what they are offering' })).toBeNull()
      expect(screen.getByText(/keep me off the block at nominations/i)).toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: label }))
      expect(resumed.getState().social.incomingInteractions[0]).toMatchObject({
        resolved: true,
        resolvedWith,
        dialogue: { question: 'ask_deal_terms' },
      })
      expect(resumed.getState().social.commitments).toHaveLength(makesPromise ? 1 : 0)
    }
  )

  it('lets a LOH ask for a read and reply with a specific eligible hubmate', () => {
    const game = createInitialGameState()
    game.week = 4
    game.phase = 'loh_results'
    const human = game.players.find((player) => player.isUser)!
    const [sender, candidate] = game.players.filter((player) => !player.isUser)
    human.status = 'loh'
    game.lohId = human.id
    sender.name = 'Lia & Ali'
    candidate.name = 'Marlowe'
    const store = makeInboxStoreForGame(game)
    store.dispatch(
      pushIncomingInteraction({
        id: 'nomination-check-in',
        fromId: sender.id,
        type: 'check_in',
        text: 'Is there anyone you need me to keep clear?',
        payload: { scenarioKey: 'allied_loh_plan_check_in', modeAtCreation: 'normal' },
        createdWeek: game.week,
        createdAt: 1,
        expiresAtWeek: game.week + 1,
        read: false,
        requiresResponse: false,
        resolved: false,
      })
    )
    store.dispatch(openIncomingInbox())
    renderInbox(store)
    fireEvent.click(screen.getByRole('button', { name: /ask who they.re worried about/i }))

    expect(store.getState().social.incomingInteractions[0]?.resolved).toBe(false)
    const choices = within(screen.getByRole('group', { name: 'Hubmate to keep clear of' }))
    expect(choices.queryByRole('button', { name: sender.name })).toBeNull()
    const chip = choices.getByRole('button', { name: candidate.name })
    const share = screen.getByRole('button', { name: 'Share name' })
    expect(chip.querySelector('img')).toBeInTheDocument()
    expect(share).toBeDisabled()
    fireEvent.click(chip)
    expect(chip).toHaveAttribute('aria-pressed', 'true')
    expect(share).toBeEnabled()
    expect(store.getState().social.incomingInteractions[0]?.resolved).toBe(false)
    fireEvent.click(chip)
    expect(share).toBeDisabled()
    fireEvent.click(chip)
    fireEvent.click(share)

    expect(store.getState().social.incomingInteractions[0]).toMatchObject({
      resolved: true,
      resolvedChoiceId: `keep-clear:${candidate.id}`,
      dialogue: { question: 'ask_nomination_read' },
    })
    expect(screen.getByText(/I hear you about Marlowe/i)).toBeInTheDocument()
    expect(store.getState().game.nomineeIds).toEqual(game.nomineeIds)
    expect(store.getState().social.commitments).toHaveLength(0)
  })

  it('shows only the promise label and records it when chosen in Normal mode', () => {
    const game = createInitialGameState()
    game.phase = 'loh_results'
    const human = game.players.find((player) => player.isUser)!
    const sender = game.players.find((player) => !player.isUser)!
    game.lohId = human.id
    human.status = 'loh'
    const store = makeInboxStoreForGame(game)
    store.dispatch(
      pushIncomingInteraction({
        id: 'explicit-nomination-promise',
        fromId: sender.id,
        type: 'deal_offer',
        text: 'Will you keep me off the block?',
        payload: { scenarioKey: 'hoh_safety_request', modeAtCreation: 'normal' },
        createdWeek: game.week,
        createdAt: 1,
        expiresAtWeek: game.week + 1,
        read: false,
        requiresResponse: true,
        resolved: false,
      })
    )
    store.dispatch(openIncomingInbox())
    renderInbox(store)

    const promise = screen.getByRole('button', { name: /promise to keep|give my word/i })
    expect(promise.textContent).toMatch(
      /^(?:Promise to keep them off the block|Give my word they’ll stay off the block)$/
    )
    expect(promise).not.toHaveAccessibleDescription()
    fireEvent.click(promise)
    expect(store.getState().social.commitments).toEqual([
      expect.objectContaining({ kind: 'protect_from_nomination', beneficiaryId: sender.id }),
    ])
    expect(screen.getByText('Promise active')).toBeInTheDocument()
    expect(screen.getByText('Active promises · 1')).toBeInTheDocument()
  })

  it.each([false, true])(
    'shows one on-topic reply for a saved Dex tip (answered: %s)',
    (answered) => {
      const game = createInitialGameState()
      game.week = 4
      game.phase = 'social_2'
      const human = game.players.find((player) => player.isUser)!
      const [dex, blue, aria] = game.players.filter((player) => !player.isUser)
      dex.name = 'Dex'
      blue.name = 'Blue'
      aria.name = 'Aria'
      const store = makeInboxStoreForGame(game)
      const reality = createInitialRealityDomainState()
      const fact: RealityFact = {
        id: 'fact:dex-tip',
        sourceEventId: 'event:blue-and-aria',
        propositionType: 'SECRET_MEETING',
        subjectIds: [blue.id, aria.id],
        value: true,
        day: game.week,
        phase: game.phase,
        visibility: 'PAIR_ONLY',
        participantIds: [blue.id, aria.id],
        witnessIds: [dex.id],
        viewerVisible: false,
        publicVisible: false,
        juryVisible: false,
      }
      addRealityFact(reality, fact)
      store.dispatch(
        hydrateSocial({
          ...store.getState().social,
          reality,
          incomingInteractions: [
            {
              id: 'saved-dex-tip',
              fromId: dex.id,
              type: 'warning',
              text: 'I heard something you may want to know: Blue and Aria have been finding reasons to compare notes in private.',
              payload: {
                scenarioKey: 'relationship_frustration_follow_up',
                relationshipIntent: 'REPAIR',
                relationshipBeatId: 'unrelated-relationship-beat',
                modeAtCreation: 'drama',
                intelFactId: fact.id,
                subjectId: blue.id,
                subjectName: 'Blue',
              },
              createdWeek: game.week,
              createdAt: 11,
              expiresAtWeek: game.week + 1,
              read: answered,
              requiresResponse: false,
              resolved: answered,
              ...(answered
                ? {
                    resolvedWith: 'positive' as const,
                    resolvedLabel: 'Talk it through',
                    resolvedWeek: game.week,
                    reactionText: 'Dex replies: "I did not need a perfect apology."',
                    outcomeText: 'Dex says they are frustrated by mixed signals.',
                    receipt: {
                      kind: 'intel' as const,
                      text: 'Dex says they are frustrated by mixed signals.',
                    },
                  }
                : {}),
            },
          ],
        })
      )
      store.dispatch(openIncomingInbox())
      renderInbox(store)

      expect(screen.queryByText('Trying to repair things')).not.toBeInTheDocument()
      if (!answered) {
        expect(
          store.getState().social.incomingInteractions[0].payload?.relationshipBeatId
        ).toBeUndefined()
        expect(screen.queryByRole('button', { name: 'Talk it through' })).not.toBeInTheDocument()
        fireEvent.click(screen.getByRole('button', { name: 'Ask how they heard it' }))
        expect(
          store.getState().social.reality.beliefsByOwner[human.id]?.[
            `belief:${human.id}:${fact.id}`
          ]
        ).toBeDefined()
        expect(store.getState().social.intelligenceDeliveries).toHaveLength(1)
      } else {
        expect(store.getState().social.intelligenceDeliveries).toHaveLength(0)
      }
      const response = screen.getByLabelText('Response')
      expect(response.querySelectorAll('p')).toHaveLength(1)
      expect(response).toHaveTextContent(/Dex replies:.*Blue/)
      expect(response).not.toHaveTextContent(/apology|mixed signals/)
    }
  )

  it('shows a structured gameplay receipt beside an authored reaction', () => {
    const store = makeStore()
    const sender = getNonUserPlayer(store)
    store.dispatch(openIncomingInbox())
    store.dispatch(
      pushIncomingInteraction({
        id: 'structured-receipt',
        fromId: sender.id,
        type: 'deal_offer',
        text: 'Should we recommend Kai?',
        createdWeek: 1,
        createdAt: 1,
        expiresAtWeek: 2,
        read: true,
        requiresResponse: true,
        resolved: true,
        resolvedWeek: 1,
        reactionText: 'I will treat Kai as our recommendation.',
        outcomeText: 'You and Lia recorded Kai as an alliance recommendation.',
        receipt: {
          kind: 'gameplay',
          text: 'You and Lia recorded Kai as an alliance recommendation.',
        },
      })
    )
    renderInbox(store)
    fireEvent.click(screen.getByText('History · 1'))
    expect(screen.getByText('I will treat Kai as our recommendation.')).toBeInTheDocument()
    expect(
      screen.getByText('You and Lia recorded Kai as an alliance recommendation.')
    ).toBeInTheDocument()
  })

  it('keeps contextual choices compact with no permanent descriptions beneath them', () => {
    const store = makeStore()
    store.dispatch(setGameUX({ dramaMode: true, dramaModeAdminOverride: true }))
    store.dispatch(openIncomingInbox())
    const otherId = getNonUserPlayer(store).id
    store.dispatch(
      updateRelationship({
        source: otherId,
        target: 'user',
        delta: -60,
      })
    )
    store.dispatch(
      updateSocialMemory({
        actorId: otherId,
        targetId: 'user',
        deltas: { resentment: 8 },
      })
    )
    store.dispatch(
      pushIncomingInteraction({
        id: 'interaction-tone',
        fromId: otherId,
        type: 'snide_remark',
        text: 'Tone check.',
        createdAt: 420,
        createdWeek: 1,
        expiresAtWeek: 1,
        read: false,
        requiresResponse: false,
        resolved: false,
      })
    )

    renderInbox(store)

    const actions = [...document.querySelectorAll('.inbox-action')]
    expect(actions).toHaveLength(4)
    expect(new Set(actions.map((element) => element.className))).toHaveLength(4)
    expect(document.querySelector('.inbox-action small')).toBeNull()
    expect(screen.queryByText(/Sets a clear boundary and damages trust/i)).not.toBeInTheDocument()
  })

  it('stays available during eviction results so reactions are not stranded', () => {
    const store = makeStore()
    store.dispatch(openIncomingInbox())

    renderInbox(store)
    expect(screen.getByRole('dialog')).toBeInTheDocument()

    act(() => {
      store.dispatch(setPhase('eviction_results'))
    })

    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(store.getState().social.incomingInboxOpen).toBe(true)
  })
})

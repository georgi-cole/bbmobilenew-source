import { configureStore, type Middleware } from '@reduxjs/toolkit'
import gameReducer, { getNominationTargetScore } from '../../store/gameSlice'
import { withLohNominationPlanning } from '../../store/lohNominationPlanning'
import finaleReducer from '../../store/finaleSlice'
import settingsReducer from '../../store/settingsSlice'
import type { AppDispatch, RootState } from '../../store/store'
import type { GameState, Player } from '../../types'
import socialReducer from '../../social/socialSlice'
import { createInitialRealityDomainState } from '../../social/reality/state'
import { initManeuvers } from '../../social/SocialManeuvers'
import type { LiveConversationCommand, LiveConversationIntent } from './conversationTypes'

const init = { type: 'test/init' }
export const conversationTestPlayer = (
  id: string,
  name: string,
  status: Player['status'] = 'active'
): Player =>
  ({
    id,
    name,
    isUser: id === 'human',
    status,
    avatar: '',
    stats: { lohWins: 0, posWins: 0, timesNominated: 0 },
  }) as Player

export interface ConversationFixtureOptions {
  planning?: boolean
  middleware?: Middleware<object, RootState>[]
}

export function createConversationFixture(
  gameOverrides: Partial<GameState> = {},
  energy = 20,
  options: ConversationFixtureOptions = {}
) {
  const players = [
    conversationTestPlayer('human', 'You'),
    conversationTestPlayer('dex', 'Dex', 'loh'),
    conversationTestPlayer('finn', 'Finn'),
    conversationTestPlayer('nico', 'Nico'),
    conversationTestPlayer('blue', 'Blue'),
    conversationTestPlayer('kai', 'Kai'),
    conversationTestPlayer('lia', 'Lia'),
  ]
  const relationships = Object.fromEntries(
    players.map((from) => [
      from.id,
      Object.fromEntries(
        players.filter((to) => from.id !== to.id).map((to) => [to.id, { affinity: 90, tags: [] }])
      ),
    ])
  )
  const settings = settingsReducer(undefined, init)
  const game: GameState = {
    ...gameReducer(undefined, init),
    status: 'active',
    gameId: 'live-command-test',
    mode: 'classic',
    seed: 13,
    week: 2,
    phase: 'social_1',
    players,
    lohId: 'dex',
    posWinnerId: null,
    nomineeIds: [],
    tvFeed: [],
    broadcastQueue: [],
    votes: {},
    voteResults: null,
    liveSeason: { version: 1, enabled: true, weekendsEnabled: false, appliedReplyIds: [] },
    lohNominationPlan: {
      week: 2,
      lohId: 'dex',
      targetId: 'nico',
      backupTargetId: 'lia',
      strategy: 'direct',
      initialNomineeIds: ['nico', 'finn'],
      pawnIds: ['finn'],
      status: 'planned',
      selectionBasis: 'strategy',
      targetScore: 10,
      backdoorChance: 0,
    },
    lohSocialPlan: {
      week: 2,
      lohId: 'dex',
      currentTargetId: 'nico',
      backupTargetId: 'lia',
      askCountsByPlayerId: {},
      disclosedTargetByPlayerId: { human: 'nico' },
      disclosureOutcomeByPlayerId: { human: 'truthful' },
    },
    ...gameOverrides,
  }
  const store = configureStore({
    reducer: {
      game: options.planning
        ? withLohNominationPlanning(gameReducer, getNominationTargetScore)
        : gameReducer,
      social: socialReducer,
      settings: settingsReducer,
      finale: finaleReducer,
    },
    middleware: (getDefaultMiddleware) =>
      getDefaultMiddleware().concat(...((options.middleware ?? []) as Middleware[])),
    preloadedState: {
      game,
      social: {
        ...socialReducer(undefined, init),
        relationships,
        reality: createInitialRealityDomainState(relationships),
        energyBank: Object.fromEntries(players.map((p) => [p.id, energy])),
        influenceBank: Object.fromEntries(players.map((p) => [p.id, 100])),
        infoBank: Object.fromEntries(players.map((p) => [p.id, 1000])),
      },
      settings: {
        ...settings,
        gameUX: { ...settings.gameUX, dramaMode: true, dramaModeAdminOverride: true },
      },
    },
  })
  initManeuvers(store)
  const dispatch = store.dispatch as AppDispatch
  const state = () => store.getState() as RootState
  let sequence = 0
  const command = (
    intent: LiveConversationIntent,
    targetId = 'dex',
    overrides: Partial<LiveConversationCommand> = {}
  ): LiveConversationCommand => ({
    requestId: `request-${++sequence}`,
    seasonId: state().game.gameId,
    targetId,
    day: state().game.week,
    phase: state().game.phase,
    source: 'guided',
    intent,
    ...overrides,
  })
  return { store, dispatch, state, command }
}

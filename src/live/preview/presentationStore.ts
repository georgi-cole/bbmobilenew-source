import {
  configureStore,
  createAction,
  createReducer,
  Tuple,
  type Middleware,
} from '@reduxjs/toolkit'
import type { RootState } from '../../store/store'
import type { GameState, Phase, Player, TvEvent } from '../../types'
import type { PreviewSession } from './types'

/** Only the state read by the shared, controlled presentation components. */
export interface LivePreviewPresentationState extends Pick<RootState, 'game' | 'challenge'> {
  social: Pick<RootState['social'], 'energyBank' | 'influenceBank' | 'infoBank'>
  preview: { seasonId: string; revision: number }
}

const PHASES: readonly Phase[] = [
  'social_1',
  'nominations',
  'nomination_results',
  'pos_comp_announcement',
  'pos_comp',
  'pos_results',
  'pos_ceremony',
  'pos_ceremony_results',
  'social_2',
  'live_vote',
  'eviction_results',
  'week_end',
  'week_start',
]

export const replaceLivePreviewSession = createAction<PreviewSession>('livePreview/replaceSession')

function publicRoles(session: PreviewSession) {
  const { view } = session
  return {
    lohId: view.dayCycle
      ? view.dayCycle.lohId
      : (view.voting?.lohId ?? view.safety?.lohId ?? view.nominations?.lohId ?? null),
    nomineeIds: view.dayCycle
      ? []
      : (view.voting?.nomineeIds ?? view.safety?.nomineeIds ?? view.nominations?.nomineeIds ?? []),
    // The Safety badge expires at social_2; the server's view can retain its
    // historical holder while that social window is open.
    posWinnerId: view.safety && view.phase !== 'social_2' ? view.safety.posWinnerId : null,
  }
}

/** Never copy hidden identities, stats, account appearance or an entire player object. */
export function projectLivePreviewPlayers(session: PreviewSession): Player[] {
  const { view } = session
  const roles = publicRoles(session)
  const active = new Set(view.activeActorIds)
  return session.cast.map((entry) => {
    const nominated = roles.nomineeIds.includes(entry.id)
    const leader = entry.id === roles.lohId
    const safety = entry.id === roles.posWinnerId
    const status: Player['status'] = !active.has(entry.id)
      ? 'evicted'
      : leader
        ? safety
          ? 'loh+pos'
          : 'loh'
        : nominated
          ? safety
            ? 'nominated+pos'
            : 'nominated'
          : safety
            ? 'pos'
            : 'active'
    return {
      id: entry.id,
      name: entry.name,
      avatar: entry.portraitUrl ?? (entry.id === view.player.id ? '/assets/skins/You.png' : ''),
      isUser: entry.id === view.player.id,
      status,
    }
  })
}

function publicFeed(session: PreviewSession): TvEvent[] {
  const { view } = session
  const broadcasts =
    view.dayCycle?.broadcasts ??
    view.voting?.broadcasts ??
    view.safety?.broadcasts ??
    view.nominations?.broadcasts ??
    []
  const feed: TvEvent[] = broadcasts.map((event) => ({
    id: event.id,
    text: event.text,
    type: event.type,
    // The DTO has no wall-clock timestamp. Zero means unavailable; do not
    // invent a real event time or expose the server's internal event objects.
    timestamp: 0,
    source: 'system',
    channels: ['mainLog', 'tv'],
    meta: {
      phase: event.phase,
      week: 'day' in event && typeof event.day === 'number' ? event.day : 1,
      broadcastTemplateId: event.templateId,
    },
  }))
  const summary = view.voting?.voteSummary
  if (summary)
    feed.push({
      id: `${view.seasonId}:public-vote-summary:${view.day}`,
      text: summary.text,
      type: 'vote',
      timestamp: 0,
      source: 'system',
      channels: ['mainLog'],
      meta: { phase: summary.phase, week: view.day },
    })
  return feed
}

function projectSession(session: PreviewSession): LivePreviewPresentationState {
  const { view } = session
  const phase = PHASES.find((candidate) => candidate === view.phase)
  if (!phase) throw new Error('Unsupported LIVE preview presentation phase')
  const roles = publicRoles(session)
  const game: GameState = {
    gameId: view.seasonId,
    season: 1,
    week: view.day,
    phase,
    mode: 'classic',
    players: projectLivePreviewPlayers(session),
    tvFeed: publicFeed(session),
    isLive: true,
    // Required by the shared UI type. This inert value never enters a game
    // reducer or competition calculation and is not the canonical season seed.
    seed: 0,
    ...roles,
    nomineeIds: [...roles.nomineeIds],
    prevHohId: view.dayCycle?.previousLohId ?? null,
    weekendsEnabledForSeason: false,
    weekendInterlude: null,
    publicModeEnabled: false,
    hasSeenConfessionalSpotlight: true,
    broadcastQueue: [],
    activeBroadcastEventId: null,
    presentationEventClaims: [],
    lastPlainBroadcastEventId: null,
  }
  return {
    game,
    challenge: { pending: null, history: [], nextNonce: 0, debug: {} },
    social: {
      energyBank: { [view.player.id]: view.player.resources.energy },
      influenceBank: { [view.player.id]: view.player.resources.influence },
      infoBank: { [view.player.id]: view.player.resources.info },
    },
    preview: { seasonId: view.seasonId, revision: view.revision },
  }
}

/**
 * This store is a read-only projection of an acknowledged server envelope.
 * No ordinary game reducer, thunk, engine, persistence subscriber or service
 * middleware is installed. Shared components may dispatch legacy actions;
 * those actions are deliberately inert, including function/thunk actions.
 */
export function createLivePreviewPresentationStore(session: PreviewSession) {
  const reducer = createReducer(projectSession(session), (builder) => {
    builder.addCase(replaceLivePreviewSession, (state, action) => {
      const { view } = action.payload
      if (view.seasonId === state.preview.seasonId && view.revision < state.preview.revision)
        return state
      return projectSession(action.payload)
    })
  })
  const onlyServerProjection: Middleware<object, LivePreviewPresentationState> =
    () => (next) => (action) => (replaceLivePreviewSession.match(action) ? next(action) : action)
  return configureStore({
    reducer,
    middleware: () => new Tuple(onlyServerProjection),
    devTools: false,
  })
}

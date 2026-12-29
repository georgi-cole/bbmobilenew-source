import { socialStoryReceiptKey } from './socialConductEvidence'
import { getPublicRequestCompletedBroadcast } from './publicRequestBroadcast'
import type { Middleware, MiddlewareAPI, Dispatch, UnknownAction } from '@reduxjs/toolkit'
import type { Player } from '../types'
import {
  initializeProfiles,
  recordSocialStoryReceipt,
  updateApproval,
  addDirection,
  pruneExpiredDirections,
  updateMissionProgress,
  resolveDirection,
  resetDailyFeedBudget,
  addTemporaryApprovalBoost,
  publishAudienceStandings,
} from './publicOpinionSlice'
import { publicOpinionConfig } from './publicOpinionConfig'
import { rankAudienceStandings } from './publicStandings'
import { generateDirectionsForCycle } from './PublicDirectionService'
import { resolveEventMissionProgress, type MissionGameEvent } from './MissionActionMapper'
import {
  computeNominationReactions,
  computeEvictionReactions,
  computePovSaveReactions,
  computeBlockSurvivalReactions,
  type ReactionDelta,
} from './EventDrivenReactionService'
import type { PlayerPublicProfile, PublicDirection } from './types'
import { computeSocialAudienceStoryReactions } from './AudienceStoryService'
import type { SocialActionLogEntry } from '../social/types'
import { isDirectionStillValid } from './publicDirectionContracts'
import { addTvEvent } from '../store/gameSlice'
import { hasCanonicalLiveAlliance } from '../social/relationshipSemantics'

interface GameState {
  gameId?: string
  phase: string
  week: number
  lohId: string | null
  posWinnerId: string | null
  nomineeIds: string[]
  players: Player[]
  seed: number
  publicModeEnabled?: boolean
  dramaSocialMode?: boolean
  cupidArrow?: {
    status?: 'inactive' | 'scheduled' | 'active' | 'broken'
    pairs?: Array<{ memberIds: [string, string] }>
  }
  /** True when the human LOH has not yet submitted nominations. */
  awaitingNominations?: boolean
  /** Map of voterId → nomineeId set during live_vote. */
  votes?: Record<string, string>
  /** ID of the nominee saved by the POS holder (null if not used). */
  povSavedId?: string | null
  /** ID of the nominee saved by the public-save twist (null if not triggered). */
  publicSavedNomineeId?: string | null
  pregnancyStory?: {
    attempts: Array<{
      attemptId: string
      participantIds?: string[]
      carrierId: string
      status: string
      pregnancyPublicRevealed?: boolean
    }>
  }
  /** Vox Populi season-format state, when scheduled or active. */
  voxPopuli?: {
    status: 'inactive' | 'scheduled' | 'active' | 'complete'
    safetySaveCounts?: Record<string, number>
  }
}

/** Helper: build a current approval map from public opinion profiles. */
function buildApprovalMap(profiles: Record<string, unknown> | undefined): Record<string, number> {
  if (!profiles) return {}
  const map: Record<string, number> = {}
  for (const [id, profile] of Object.entries(profiles)) {
    const p = profile as { approval?: number }
    if (typeof p?.approval === 'number') {
      map[id] = p.approval
    }
  }
  return map
}

/** Dispatch all reaction deltas from the EventDrivenReactionService. */
function dispatchReactionDeltas(
  store: MiddlewareAPI<Dispatch<UnknownAction>>,
  reactions: ReactionDelta[],
  week: number
): void {
  for (const r of reactions) {
    store.dispatch(
      updateApproval({
        playerId: r.playerId,
        delta: r.delta,
        reason: r.reason,
        week,
        eventType: r.eventType,
        attributedToId: r.attributedToId,
      })
    )
  }
}

interface StateWithGame {
  game: GameState
  publicOpinion?: {
    profiles: Record<string, PlayerPublicProfile>
    directions: PublicDirection[]
    socialStoryReceipts?: Record<string, true>
  }
  social?: {
    relationships?: import('../social/types').RelationshipsMap
    reality?: import('../social/reality/types').RealityDomainState
    dramaNetwork?: import('../social/types').DramaSocialNetwork
    sessionLogs?: Array<{
      actorId?: string
      source?: 'manual' | 'system'
      week?: number
    }>
    actionHistory?: import('../social/types').SocialActionLogEntry[]
  }
}

function audienceMoodVariance(input: {
  seed: number
  playerId: string
  reason: string
  week: number
  delta: number
  updateCount: number
}): number {
  // Deterministic per season and event: the audience feels a little mercurial,
  // while replays and saved games remain stable. It can soften or amplify an
  // outcome, never reverse its intended direction.
  if (
    input.delta === 0 ||
    input.reason.startsWith('direction_') ||
    input.reason.startsWith('social_presence_') ||
    input.reason === 'audience_reconsideration'
  )
    return 0
  const key = `${input.seed}:${input.playerId}:${input.reason}:${input.week}:${input.updateCount}`
  let hash = 0x811c9dc5
  for (const char of key) {
    hash ^= char.charCodeAt(0)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  const normalized = (hash / 0xffffffff) * 2 - 1
  const range = Math.min(1.5, Math.max(0.35, Math.abs(input.delta) * 0.3))
  return Math.round(normalized * range * 10) / 10
}

function ensureProfiles(
  store: MiddlewareAPI<Dispatch<UnknownAction>>,
  game: GameState
): Record<string, unknown> {
  let profiles = (store.getState() as StateWithGame).publicOpinion?.profiles ?? {}
  const missingPlayerIds = (game.players ?? [])
    .map((player) => player.id)
    .filter((playerId) => !profiles[playerId])
  if (missingPlayerIds.length > 0) {
    store.dispatch(
      initializeProfiles(
        (game.players ?? []).filter((player) => missingPlayerIds.includes(player.id))
      )
    )
    profiles = (store.getState() as StateWithGame).publicOpinion?.profiles ?? {}
  }
  return profiles
}

function applyCompetitionResultPublicOpinion(
  store: MiddlewareAPI<Dispatch<UnknownAction>>,
  game: GameState,
  prevPhase: string | undefined,
  newPhase: string | undefined
): void {
  if (!game) return

  ensureProfiles(store, game)
  const week = game.week ?? 1

  if (prevPhase === 'loh_comp' && newPhase === 'loh_results') {
    if (game.lohId) {
      const voxPopuliActive = game.voxPopuli?.status === 'active'
      store.dispatch(
        updateApproval({
          playerId: game.lohId,
          delta: publicOpinionConfig.competitionImpact.hohWin,
          reason: voxPopuliActive ? 'immunity_win' : 'hoh_win',
          week,
          eventType: voxPopuliActive ? 'immunity_win' : 'hoh_win',
        })
      )
    }
  }

  if (prevPhase === 'pos_comp' && newPhase === 'pos_results' && game.posWinnerId) {
    store.dispatch(
      updateApproval({
        playerId: game.posWinnerId,
        delta: publicOpinionConfig.competitionImpact.povWin,
        reason: 'pov_win',
        week,
        eventType: 'pov_win',
      })
    )
  }
}

// ── Helper: dispatch mission-progress signals ─────────────────────────────────

function dispatchMissionProgress(
  store: MiddlewareAPI<Dispatch<UnknownAction>>,
  event: MissionGameEvent
) {
  const state = store.getState() as StateWithGame
  if (state.game.publicModeEnabled !== true) return
  const directions = state.publicOpinion?.directions ?? []
  const activeDirections = directions.filter(
    (d) => d.playerId === event.actorId && d.status === 'active'
  )
  if (activeDirections.length === 0) return

  const signals = resolveEventMissionProgress(event, activeDirections)
  for (const signal of signals) {
    const direction = activeDirections.find((entry) => entry.id === signal.directionId)
    if (
      signal.isComplete &&
      direction?.type === 'break_alliance' &&
      direction.relatedPlayerId &&
      hasCanonicalLiveAlliance(state.social?.reality, event.actorId, direction.relatedPlayerId)
    ) {
      signal.newProgress = Math.min(99, signal.newProgress)
      signal.isComplete = false
      signal.progressDelta = Math.max(0, signal.newProgress - (direction.progressPercent ?? 0))
    }
    if (signal.isCounter) {
      store.dispatch(
        resolveDirection({
          directionId: signal.directionId,
          status: 'failed',
          week: event.week,
          counter: true,
        })
      )
      continue
    }

    // updateMissionProgress handles progress accumulation AND auto-completion at 100%.
    // Do NOT also dispatch resolveDirection here — that would double-apply the success
    // reward (delta, counter, feed entry) for the same completion event.
    store.dispatch(
      updateMissionProgress({
        directionId: signal.directionId,
        progressPercent: signal.newProgress,
        week: event.week,
        progressDelta: signal.progressDelta,
        progressKey: signal.progressKey,
        eventType: signal.triggeredBy,
        actionId: signal.actionId,
        targetId: signal.targetId,
      })
    )
    if (
      signal.isComplete &&
      state.game.players.find((player) => player.id === event.actorId)?.isUser
    ) {
      const direction = directions.find((item) => item.id === signal.directionId)
      store.dispatch(
        addTvEvent({
          text: getPublicRequestCompletedBroadcast(direction, state.game.players),
          type: 'social',
          meta: { major: 'public_request_completed', week: event.week },
          channels: ['tv', 'mainLog', 'dr'],
          source: 'system',
        })
      )
    }
  }

  // Do this after progress so the action that deliberately broke an alliance
  // can still complete its request.
  expireInvalidDirections(store, event.week)
}

/** Expire requests that the current world has made impossible, without a penalty. */
function expireInvalidDirections(store: MiddlewareAPI<Dispatch<UnknownAction>>, week: number) {
  const refreshed = store.getState() as StateWithGame
  if (refreshed.game.publicModeEnabled !== true) return
  const cupidPartnersByPlayerId = Object.fromEntries(
    (refreshed.game.cupidArrow?.status === 'active'
      ? (refreshed.game.cupidArrow.pairs ?? [])
      : []
    ).flatMap((pair) => [
      [pair.memberIds[0], pair.memberIds[1]],
      [pair.memberIds[1], pair.memberIds[0]],
    ])
  )
  for (const direction of refreshed.publicOpinion?.directions ?? []) {
    if (direction.status !== 'active') continue
    if (
      !isDirectionStillValid(direction, {
        players: refreshed.game.players,
        relationships: refreshed.social?.relationships,
        realityAlliances: refreshed.social?.reality?.alliances,
        dramaAlliances: refreshed.social?.dramaNetwork?.alliances,
        cupidPairIds: cupidPartnersByPlayerId[direction.playerId]
          ? [cupidPartnersByPlayerId[direction.playerId]]
          : [],
        voxPopuliActive: refreshed.game.voxPopuli?.status === 'active',
        dramaMode: refreshed.game.dramaSocialMode === true,
      })
    ) {
      store.dispatch(resolveDirection({ directionId: direction.id, status: 'expired', week }))
    }
  }
}

export const publicOpinionMiddleware: Middleware = (store) => (next) => (action) => {
  const prevState = store.getState() as StateWithGame
  const prevPhase = prevState.game?.phase
  const originalAction = action as {
    type: string
    payload?: {
      playerId?: string
      delta?: number
      reason?: string
      week?: number
      audienceVariance?: number
    }
  }
  const isApprovalUpdate = originalAction.type === updateApproval.type
  const profile =
    isApprovalUpdate && originalAction.payload?.playerId
      ? (prevState.publicOpinion?.profiles?.[originalAction.payload.playerId] as
          | { audienceBreakdown?: { recentChanges?: unknown[] } }
          | undefined)
      : undefined
  const shouldAddMood =
    isApprovalUpdate &&
    prevState.game?.publicModeEnabled === true &&
    originalAction.payload?.audienceVariance === undefined &&
    typeof originalAction.payload?.delta === 'number' &&
    typeof originalAction.payload?.reason === 'string' &&
    typeof originalAction.payload?.playerId === 'string'
  const actionWithMood = shouldAddMood
    ? {
        ...originalAction,
        payload: {
          ...originalAction.payload,
          audienceVariance: audienceMoodVariance({
            seed: prevState.game?.seed ?? 0,
            playerId: originalAction.payload!.playerId!,
            reason: originalAction.payload!.reason!,
            week: originalAction.payload!.week ?? prevState.game?.week ?? 1,
            delta: originalAction.payload!.delta!,
            updateCount: profile?.audienceBreakdown?.recentChanges?.length ?? 0,
          }),
        },
      }
    : action

  const result = next(actionWithMood)

  const nextState = store.getState() as StateWithGame
  const newPhase = nextState.game?.phase
  const game = nextState.game

  if (!game) return result

  const actionType = (actionWithMood as { type: string }).type
  const actionPayload = (actionWithMood as { payload?: unknown }).payload
  ensureProfiles(store, game)

  // Pregnancy attention begins only once the pregnancy is public. The modifier
  // is stored separately from approval history and expires after three days.
  if (
    game.publicModeEnabled === true &&
    ['game/advance', 'game/revealPregnancyNewsLeak'].includes(actionType)
  ) {
    const previousAttempts = new Map(
      (prevState.game?.pregnancyStory?.attempts ?? []).map((attempt) => [
        attempt.attemptId,
        attempt,
      ])
    )
    for (const attempt of game.pregnancyStory?.attempts ?? []) {
      const wasPublic = previousAttempts.get(attempt.attemptId)?.pregnancyPublicRevealed === true
      if (wasPublic || !attempt.pregnancyPublicRevealed || attempt.status !== 'POSITIVE') continue
      const participantIds = attempt.participantIds ?? []
      for (const playerId of participantIds) {
        store.dispatch(
          addTemporaryApprovalBoost({
            playerId,
            id: `pregnancy:${attempt.attemptId}:${playerId}`,
            delta: playerId === attempt.carrierId ? 6 : 4,
            expiresWeek: (game.week ?? 1) + 3,
            reason: 'pregnancy_news',
          })
        )
      }
    }
  }

  // ── Game reset ─────────────────────────────────────────────────────────────
  if (actionType === 'game/resetGame') {
    return result
  }

  // ── Mission action mapping for explicit gameplay actions ───────────────────

  if (actionType === 'game/commitNominees') {
    // Vox ballots are private. They must not be attributed to the immunity
    // winner or create public backlash as though that player chose the block.
    if (game.voxPopuli?.status === 'active') return result
    // Human LOH nominated a set of players.
    // Payload is the array of nominee IDs committed by the human player.
    const nominees = (actionPayload as string[] | undefined) ?? []
    const week = game.week ?? 1
    const lohId = game.lohId
    if (lohId && nominees.length > 0) {
      // Event-driven approval reactions: LOH backlash + nominee sympathy.
      // Run against the updated game state so nomineeIds are current.
      const profiles = nextState.publicOpinion?.profiles ?? {}
      const approvals = buildApprovalMap(profiles)
      const reactions = computeNominationReactions({
        nomineeIds: nominees,
        lohId,
        approvals,
        nominationCounts: Object.fromEntries(
          (game.players ?? []).map((player) => [player.id, player.stats?.timesNominated ?? 0])
        ),
        week,
      })
      dispatchReactionDeltas(store, reactions, week)

      // Mission progress
      for (const targetId of nominees) {
        dispatchMissionProgress(store, {
          type: 'nominated_target',
          actorId: lohId,
          targetId,
          week,
        })
      }
      dispatchMissionProgress(store, {
        type: 'bold_move',
        actorId: lohId,
        week,
      })
    }
    return result
  }

  if (actionType === 'game/submitHumanVote') {
    // Payload is a plain string (the nomineeId the human voted to evict).
    const nomineeId = actionPayload as string | undefined
    const week = game.week ?? 1
    const humanPlayer = game.players?.find((p) => p.isUser)
    if (humanPlayer && nomineeId) {
      dispatchMissionProgress(store, {
        type: 'voted_to_evict',
        actorId: humanPlayer.id,
        targetId: nomineeId,
        week,
      })
    }
    return result
  }

  if (actionType === 'game/applyMinigameWinner') {
    // Payload shape: { winnerId, participants?, scores?, ... } — no competitionType field.
    // Derive competition type from prevPhase, which is 'loh_comp' or 'pos_comp' when
    // this action is dispatched.
    const payload = actionPayload as { winnerId?: string } | undefined
    const week = game.week ?? 1
    const winnerId = payload?.winnerId
    if (winnerId) {
      const eventType =
        prevPhase === 'pos_comp'
          ? 'pov_win'
          : prevPhase === 'loh_comp'
            ? 'hoh_win'
            : 'won_competition'
      dispatchMissionProgress(store, { type: eventType, actorId: winnerId, week })
    }
    applyCompetitionResultPublicOpinion(store, game, prevPhase, newPhase)
    return result
  }

  if (actionType === 'game/completeMinigame') {
    // Some reducers can finalize HoH/PoV results (e.g. transition loh_comp → loh_results
    // or pos_comp → pos_results) via this action. When a winner is present, we should
    // also advance public-opinion missions for competition wins, similar to
    // game/applyMinigameWinner.
    const payload = actionPayload as
      | {
          winnerId?: string
          competitionType?: string | null
        }
      | undefined
    const week = game.week ?? 1
    const winnerId = payload?.winnerId

    if (winnerId) {
      // Prefer an explicit competitionType from the payload if provided, otherwise
      // infer from prevPhase (loh_comp/pos_comp), falling back to a generic win event.
      let eventType: MissionGameEvent['type']
      const competitionType = (payload?.competitionType || '').toLowerCase()

      if (competitionType === 'pos') {
        eventType = 'pov_win'
      } else if (competitionType === 'loh') {
        eventType = 'hoh_win'
      } else if (prevPhase === 'pos_comp') {
        eventType = 'pov_win'
      } else if (prevPhase === 'loh_comp') {
        eventType = 'hoh_win'
      } else {
        eventType = 'won_competition'
      }

      dispatchMissionProgress(store, {
        type: eventType,
        actorId: winnerId,
        week,
      })
    }
    applyCompetitionResultPublicOpinion(store, game, prevPhase, newPhase)
    return result
  }

  if (actionType === 'challenge/recordRun') {
    const run = actionPayload as
      | {
          participants?: string[]
          canonicalScores?: Record<string, number>
          ranking?: string[]
          winnerId?: string
          partial?: boolean
        }
      | undefined
    if (!run?.participants?.length) return result
    ensureProfiles(store, game)

    const ranked =
      run.ranking?.filter((playerId) => run.participants?.includes(playerId)) ??
      [...run.participants].sort(
        (a, b) => (run.canonicalScores?.[b] ?? 0) - (run.canonicalScores?.[a] ?? 0)
      )
    const human = game.players?.find((player) => player.isUser)

    for (const participantId of ranked) {
      let delta = 0
      let reason = 'competition_performance'

      if (run.partial && participantId === human?.id) {
        delta = publicOpinionConfig.competitionImpact.quitEarly
        reason = 'challenge_quit_early'
      } else if (!run.partial) {
        const placement = ranked.indexOf(participantId) + 1
        if (placement === 1) {
          delta = publicOpinionConfig.competitionImpact.strongPerformance
          reason = 'strong_competition_performance'
        } else if (placement === ranked.length) {
          delta = publicOpinionConfig.competitionImpact.lastPlace
          reason = 'last_place_competition'
        } else if (placement > Math.ceil(ranked.length / 2)) {
          delta = publicOpinionConfig.competitionImpact.weakPerformance
          reason = 'weak_competition_performance'
        }
      }

      if (delta !== 0) {
        store.dispatch(
          updateApproval({
            playerId: participantId,
            delta,
            reason,
            week: game.week ?? 1,
            addToFeed: true,
          })
        )
      }
    }
    return result
  }

  if (actionType === 'social/recordSocialAction') {
    const payload = actionPayload as { entry?: SocialActionLogEntry } | undefined
    const entry = payload?.entry
    if (entry?.actorId) {
      const week = game.week ?? 1
      if (!prevState.publicOpinion?.socialStoryReceipts) {
        const priorKeys = (prevState.social?.actionHistory ?? []).flatMap((prior) => [
          socialStoryReceiptKey(prior),
          socialStoryReceiptKey({ ...prior, id: undefined }),
        ])
        store.dispatch(recordSocialStoryReceipt(priorKeys))
      }
      const receiptKey = socialStoryReceiptKey(entry)
      if ((store.getState() as StateWithGame).publicOpinion?.socialStoryReceipts?.[receiptKey])
        return result
      store.dispatch(recordSocialStoryReceipt(receiptKey))
      const storyReactions = computeSocialAudienceStoryReactions({
        entry,
        profiles: nextState.publicOpinion?.profiles ?? {},
        actionHistory: nextState.social?.actionHistory ?? [entry],
        relationships: nextState.social?.relationships,
        dramaArcs: nextState.social?.dramaNetwork?.arcs,
        realityEvents: nextState.social?.reality?.events,
        week,
      })
      dispatchReactionDeltas(store, storyReactions, week)

      const { actorId, targetId, actionId = '', outcome = '', delta = 0 } = entry
      let missionEventType: MissionGameEvent['type'] | null = null
      if (
        ['apologize', 'repair_bond', 'clear_the_air'].includes(actionId) &&
        outcome === 'success'
      ) {
        missionEventType = 'apologized_to'
      } else if (['break_alliance', 'break_bromance'].includes(actionId) && outcome === 'success') {
        missionEventType = 'broke_alliance'
      } else if (actionId === 'proposeAlliance' && outcome === 'success') {
        missionEventType = 'formed_alliance'
      } else if (actionId === 'betray' && outcome === 'success') {
        missionEventType = 'betrayal'
      } else if (['rumor', 'spread_rumor'].includes(actionId) && outcome === 'success') {
        missionEventType = 'spread_rumor'
      } else if (
        ['confront', 'startFight', 'public_callout'].includes(actionId) &&
        outcome === 'success'
      ) {
        missionEventType = 'confronted_player'
      } else if (['pitch_target', 'ask_loh_target'].includes(actionId) && outcome === 'success') {
        missionEventType = 'influenced_hoh'
      } else if (actionId === 'ally' || actionId === 'protect') {
        missionEventType = outcome === 'success' ? 'showed_loyalty' : null
      } else if (actionId === 'nominate') {
        missionEventType = outcome === 'success' ? 'negative_social' : null
      } else if (delta > 0) {
        missionEventType = 'positive_social'
      } else if (delta < 0) {
        missionEventType = 'negative_social'
      }

      if (missionEventType) {
        for (const affectedTargetId of entry.targetIds?.length ? entry.targetIds : [targetId]) {
          dispatchMissionProgress(store, {
            type: missionEventType,
            actorId,
            targetId: affectedTargetId,
            actionId,
            week,
          })
        }
      }
    }
    return result
  }

  // ── Phase-transition handling ──────────────────────────────────────────────
  if (
    actionType === 'game/advance' ||
    actionType === 'game/setPhase' ||
    actionType === 'game/forcePhase'
  ) {
    ensureProfiles(store, game)

    if (prevPhase !== newPhase) {
      const week = game.week ?? 1
      expireInvalidDirections(store, week)
      applyCompetitionResultPublicOpinion(store, game, prevPhase, newPhase)

      if (prevPhase === 'loh_comp' && newPhase === 'loh_results' && game.lohId) {
        // Mission progress: LOH win
        dispatchMissionProgress(store, {
          type: 'hoh_win',
          actorId: game.lohId,
          week,
        })
      }

      if (prevPhase === 'pos_comp' && newPhase === 'pos_results' && game.posWinnerId) {
        dispatchMissionProgress(store, {
          type: 'pov_win',
          actorId: game.posWinnerId,
          week,
        })
      }

      if (newPhase === 'eviction_results') {
        for (const nomineeId of game.nomineeIds ?? []) {
          store.dispatch(
            updateApproval({
              playerId: nomineeId,
              delta: publicOpinionConfig.competitionImpact.nominated,
              reason: 'nominated',
              week,
            })
          )
        }
        // Dispatch mission progress for AI votes cast during live_vote.
        // Human vote is already handled via submitHumanVote; to avoid double-counting,
        // we skip any votes cast by human players here.
        const humanVoterIds = (game.players ?? [])
          .filter((player) => player.isUser)
          .map((player) => player.id)

        for (const [voterId, nomineeId] of Object.entries(game.votes ?? {})) {
          if (humanVoterIds.includes(voterId)) {
            continue
          }
          dispatchMissionProgress(store, {
            type: 'voted_to_evict',
            actorId: voterId,
            targetId: nomineeId,
            week,
          })
        }
      }

      // nomination_results: dispatch approval reactions and mission progress for AI LOH nominations.
      // Human LOH reactions are handled earlier via `game/commitNominees`; firing them again here
      // would double-apply backlash/sympathy. Only run when awaitingNominations is false
      // (the AI LOH path: nominations were set automatically before this phase was entered).
      if (
        newPhase === 'nomination_results' &&
        !game.awaitingNominations &&
        game.lohId &&
        game.voxPopuli?.status !== 'active'
      ) {
        const profiles = nextState.publicOpinion?.profiles ?? {}
        const approvals = buildApprovalMap(profiles)
        const nomineeIds = game.nomineeIds ?? []

        if (nomineeIds.length > 0) {
          // Event-driven approval reactions: LOH backlash + nominee sympathy
          const reactions = computeNominationReactions({
            nomineeIds,
            lohId: game.lohId,
            approvals,
            nominationCounts: Object.fromEntries(
              (game.players ?? []).map((player) => [player.id, player.stats?.timesNominated ?? 0])
            ),
            week,
          })
          dispatchReactionDeltas(store, reactions, week)

          // Mission progress
          for (const nomineeId of nomineeIds) {
            dispatchMissionProgress(store, {
              type: 'nominated_target',
              actorId: game.lohId,
              targetId: nomineeId,
              week,
            })
          }
          dispatchMissionProgress(store, {
            type: 'bold_move',
            actorId: game.lohId,
            week,
          })
        }
      }

      // pos_ceremony_results: if POS was used, apply save reactions.
      if (newPhase === 'pos_ceremony_results' && game.povSavedId) {
        const profiles = nextState.publicOpinion?.profiles ?? {}
        const approvals = buildApprovalMap(profiles)
        const reactions = computePovSaveReactions({
          savedPlayerId: game.povSavedId,
          saviorId: game.posWinnerId ?? null,
          approvals,
          week,
          isPublicSave: false,
        })
        dispatchReactionDeltas(store, reactions, week)
        if (game.posWinnerId) {
          dispatchMissionProgress(store, {
            type: 'saved_from_block',
            actorId: game.posWinnerId,
            targetId: game.povSavedId,
            week,
          })
        }
        const voxSaveCount = game.voxPopuli?.safetySaveCounts?.[game.povSavedId] ?? 0
        if (game.voxPopuli?.status === 'active' && voxSaveCount >= 2) {
          store.dispatch(
            updateApproval({
              playerId: game.povSavedId,
              delta: 2,
              reason: 'repeat_safety_survival',
              week,
              eventType: 'pov_save',
            })
          )
        }
      }

      if (newPhase === 'week_start') {
        store.dispatch(resetDailyFeedBudget({ week }))

        // Approval now moves through recorded game events. At very low levels a
        // small, visible audience-reconsideration beat prevents a save from being
        // trapped at zero with no path back.
        const approvals = buildApprovalMap(nextState.publicOpinion?.profiles ?? {})
        const recovery = publicOpinionConfig.lowApprovalRecovery
        for (const player of game.players ?? []) {
          if (player.status === 'evicted' || player.status === 'jury') continue
          const approval = approvals[player.id] ?? publicOpinionConfig.DEFAULT_APPROVAL
          const delta =
            approval <= recovery.criticalThreshold
              ? recovery.criticalDelta
              : approval <= recovery.lowThreshold
                ? recovery.lowDelta
                : approval <= recovery.softThreshold
                  ? recovery.softDelta
                  : 0
          if (delta > 0) {
            store.dispatch(
              updateApproval({
                playerId: player.id,
                delta,
                reason: 'audience_reconsideration',
                week,
                addToFeed: true,
              })
            )
          }
        }
      }

      if (newPhase === 'week_end' && game.publicModeEnabled === true) {
        store.dispatch(pruneExpiredDirections({ week: week + 1 }))

        const activePlayers = (game.players ?? []).filter(
          (p) => p.status !== 'evicted' && p.status !== 'jury'
        )

        if (activePlayers.length > 0) {
          const newDirections = generateDirectionsForCycle({
            players: activePlayers,
            week: week + 1,
            seed: game.seed ?? 0,
            count: Math.min(
              publicOpinionConfig.directionCoverage.maxPerCycle,
              Math.max(
                publicOpinionConfig.directionCoverage.minPerCycle,
                Math.ceil(
                  activePlayers.length * publicOpinionConfig.directionCoverage.activeCastRatio
                )
              )
            ),
            relationships: nextState.social?.relationships,
            realityAlliances: nextState.social?.reality?.alliances,
            dramaAlliances: nextState.social?.dramaNetwork?.alliances,
            cupidPartnersByPlayerId: Object.fromEntries(
              (game.cupidArrow?.status === 'active' ? (game.cupidArrow.pairs ?? []) : []).flatMap(
                (pair) => [
                  [pair.memberIds[0], pair.memberIds[1]],
                  [pair.memberIds[1], pair.memberIds[0]],
                ]
              )
            ),
            voxPopuliActive: game.voxPopuli?.status === 'active',
            prioritizeHuman: false,
            dramaMode: game.dramaSocialMode === true,
            publicProfiles: nextState.publicOpinion?.profiles,
            excludePlayerIds: (nextState.publicOpinion?.directions ?? [])
              .filter((direction) => direction.status === 'active')
              .map((direction) => direction.playerId),
            existingDirections: nextState.publicOpinion?.directions ?? [],
          })
          for (const direction of newDirections) {
            store.dispatch(addDirection(direction))
          }
          const humanDirection = newDirections.find((direction) =>
            game.players.some((player) => player.id === direction.playerId && player.isUser)
          )
          if (humanDirection) {
            store.dispatch(
              addTvEvent({
                text: `Audience directive: ${humanDirection.description}.`,
                type: 'social',
                meta: { major: 'public_request_issued', week: week + 1 },
                channels: ['tv', 'mainLog', 'dr'],
                source: 'system',
              })
            )
          }
        }
      }
    }
  }

  // ── Eviction commit: apply eviction reactions when a player is evicted ────────
  // finalizePendingEviction commits the actual eviction (sets player status to
  // 'evicted'/'jury'). We hook here to apply immediate event-driven reactions
  // based on how liked/disliked the evicted player was at the time of eviction.
  if (actionType === 'game/finalizePendingEviction') {
    const evicteeId = actionPayload as string | undefined
    if (evicteeId) {
      const week = game.week ?? 1
      // At this point `next(action)` has already run (game state updated with
      // the evictee's new status), but publicOpinion profiles have not changed
      // yet — so nextState.publicOpinion.profiles holds the correct pre-reaction
      // approval standings.
      const approvals = buildApprovalMap(nextState.publicOpinion?.profiles ?? {})
      // Vox records its immunity winner in lohId for compatibility, but that
      // contestant does not control nominations or the audience's eviction.
      // Check the pre-action status too: the finale can complete on this action.
      const audienceControlledEviction =
        prevState.game?.voxPopuli?.status === 'active' || game.voxPopuli?.status === 'active'
      const reactions = computeEvictionReactions({
        evicteeId,
        lohId: audienceControlledEviction ? null : game.lohId,
        povHolderId: audienceControlledEviction
          ? null
          : game.povSavedId
            ? (game.posWinnerId ?? null)
            : null,
        approvals,
        week,
      })
      dispatchReactionDeltas(store, reactions, week)

      const survivalReactions = computeBlockSurvivalReactions({
        nomineeIds: prevState.game?.nomineeIds ?? [],
        evicteeId,
        approvals,
        nominationCounts: Object.fromEntries(
          (prevState.game?.players ?? []).map((player) => [
            player.id,
            player.stats?.timesNominated ?? 0,
          ])
        ),
      })
      dispatchReactionDeltas(store, survivalReactions, week)
    }
  }

  // Publish once the rules commit the save, after applying its audience reaction.
  if (
    actionType === 'game/commitPublicSave' &&
    prevPhase === 'pre_veto_public_save' &&
    newPhase !== prevPhase &&
    game.publicSavedNomineeId
  ) {
    const week = game.week ?? 1
    const reactions = computePovSaveReactions({
      savedPlayerId: game.publicSavedNomineeId,
      saviorId: null,
      approvals: buildApprovalMap(nextState.publicOpinion?.profiles),
      week,
      isPublicSave: true,
    })
    dispatchReactionDeltas(store, reactions, week)
    if (game.gameId && game.publicModeEnabled) {
      const profiles = (store.getState() as StateWithGame).publicOpinion?.profiles ?? {}
      store.dispatch(
        publishAudienceStandings({
          gameId: game.gameId,
          day: week,
          standings: rankAudienceStandings(profiles, week),
        })
      )
    }
  }

  return result
}

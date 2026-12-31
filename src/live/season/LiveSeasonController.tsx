import { useEffect, useRef } from 'react'
import { useStore } from 'react-redux'
import { canUseAdultServices } from '../../safety/playerSafety'
import { usePlayerSafety } from '../../safety/usePlayerSafety'
import { getStatus as getSocialDriverStatus } from '../../social/socialAIDriver'
import { isCurrentIncomingConversation } from '../../social/incomingDecisions'
import { getIncomingInteractionResponsePolicy } from '../../social/socialRuntimeConfig'
import { useAppSelector } from '../../store/hooks'
import { selectLiveChatConsent } from '../../store/profilesSlice'
import type { AppDispatch, RootState } from '../../store/store'
import { configureClassicLiveChat } from '../../store/gameSlice'
import { getEffectiveSocialMode } from '../../social/socialMode'
import { canEnableClassicLiveChat } from './classicHybrid'
import { liveSeasonClient, liveSeasonFallbackReason, useLiveSeasonClient } from './client'
import { buildLiveSeasonContext, getLiveSeasonContextKey } from './context'
import { applyLiveConversationReceipt } from './coordinator'
import { scheduleSettledLiveInitiative } from './initiativeScheduling'
import { buildLivePromises, livePromiseFollowUpPriority } from './agreements'
import { selectUnreadLiveIncoming } from './incoming'
import { isLiveSeasonRuntime } from './runtime'
import { isLiveConsentPreview, usesLiveChatConsent } from './chatConsentRuntime'
import { fetchLiveSeasonPilot, liveSeasonPilotOrigin, syncLiveSeasonVip } from './pilotTransport'
import { liveAccessScope, retryLiveAccess, setLiveAccessStatus, useLiveAccess } from './accessState'
import { subscribeBackendAuth } from '../../services/backend/supabaseTransport'
import { getLiveVipPurchaseProof } from '../../vip/vipPurchaseService'
import './LiveSeason.css'

/** Adds dialogue to the real season; AI latency never owns the phase transition. */
export default function LiveSeasonController({
  active = true,
  confessionalActive = false,
}: {
  active?: boolean
  confessionalActive?: boolean
}) {
  const appStore = useStore<RootState>()
  const configured = useAppSelector(
    (state) => isLiveSeasonRuntime && state.game.liveSeason?.enabled === true
  )
  const seasonId = useAppSelector((state) => state.game.gameId)
  const game = useAppSelector((state) => state.game)
  const houseStories = useAppSelector(
    (state) =>
      state.game.liveSeason?.houseStoryVersion !== undefined &&
      getEffectiveSocialMode(state) === 'drama'
  )
  const canEnableHybrid = isLiveSeasonRuntime && canEnableClassicLiveChat(game)
  const adultAgeConfirmed = usePlayerSafety()?.ageBand === 'adult'
  const profileId = useAppSelector((state) =>
    state.profiles?.isGuest ? null : state.profiles?.activeProfileId
  )
  const consent = useAppSelector(selectLiveChatConsent)
  const enabled =
    configured &&
    (!usesLiveChatConsent() ||
      (consent !== 'off' && (!liveSeasonPilotOrigin || Boolean(profileId && adultAgeConfirmed))))
  const sessionActive = active || confessionalActive
  const day = useAppSelector((state) => state.game.week)
  const phase = useAppSelector((state) => state.game.phase)
  const players = useAppSelector((state) => state.game.players)
  const activeHousemates = players.filter(
    ({ status }) => status !== 'evicted' && status !== 'jury'
  ).length
  const complete = useAppSelector((state) => state.finale?.isComplete === true)
  const client = useLiveSeasonClient()
  const ownsVip = useAppSelector((state) => state.vip?.isActive === true)
  const needsVipVerification = Boolean(
    liveSeasonPilotOrigin &&
    ownsVip &&
    client.session?.managedConnection &&
    !client.session.limit.socialEnergy
  )
  const { retry: accessRetry } = useLiveAccess()
  const incoming = useAppSelector((state) => selectUnreadLiveIncoming(state, client))
  const attemptedInitiatives = useRef(new Set<string>())
  const human = players.find((player) => player.isUser)
  const canParticipate = Boolean(
    human &&
    !['evicted', 'jury'].includes(human.status) &&
    !complete &&
    !players.some((player) => player.isWinner === true)
  )

  useEffect(() => {
    if (!active || !canParticipate || !canEnableHybrid) return
    if (!liveSeasonPilotOrigin) {
      appStore.dispatch(configureClassicLiveChat())
      return
    }
    if (!profileId || !adultAgeConfirmed) return

    const request = new AbortController()
    const scope = liveAccessScope(seasonId, profileId)
    setLiveAccessStatus(scope, 'checking')
    const timeout = window.setTimeout(() => {
      setLiveAccessStatus(scope, 'unavailable')
      request.abort()
    }, 15_000)
    void fetchLiveSeasonPilot('/live-season/access', { signal: request.signal, cache: 'no-store' })
      .then(async (response) => {
        if (request.signal.aborted) return
        if (!response.ok) {
          setLiveAccessStatus(scope, response.status === 401 ? 'sign-in-required' : 'unavailable')
          return
        }
        if ((await response.json()).available !== true) {
          if (!request.signal.aborted) setLiveAccessStatus(scope, 'unavailable')
          return
        }
        if (request.signal.aborted) return
        const state = appStore.getState()
        if (
          state.game.gameId === seasonId &&
          !state.profiles.isGuest &&
          state.profiles.activeProfileId === profileId &&
          canUseAdultServices()
        )
          appStore.dispatch(configureClassicLiveChat())
      })
      .catch(() => {
        if (!request.signal.aborted) setLiveAccessStatus(scope, 'unavailable')
      })
      .finally(() => window.clearTimeout(timeout))
    return () => {
      window.clearTimeout(timeout)
      request.abort()
    }
  }, [
    active,
    accessRetry,
    adultAgeConfirmed,
    appStore,
    canEnableHybrid,
    canParticipate,
    day,
    phase,
    profileId,
    seasonId,
  ])

  useEffect(() => {
    if (!liveSeasonPilotOrigin || !canEnableHybrid) return
    let previous: string | null | undefined
    return subscribeBackendAuth('player_account', (id) => {
      if (previous !== undefined && previous !== id) retryLiveAccess()
      previous = id
    })
  }, [canEnableHybrid])

  useEffect(() => {
    if (usesLiveChatConsent())
      liveSeasonClient.setScope(enabled ? seasonId : null, day, activeHousemates, {
        profileId: profileId ?? null,
        allowsSharing: () => {
          const current = appStore.getState()
          return (
            Boolean(profileId) &&
            current.profiles.activeProfileId === profileId &&
            selectLiveChatConsent(current) === 'allowed' &&
            (isLiveConsentPreview || canUseAdultServices())
          )
        },
      })
    else liveSeasonClient.setScope(enabled ? seasonId : null, day)
    if (enabled && sessionActive) void liveSeasonClient.refresh()
  }, [enabled, sessionActive, seasonId, day, phase, activeHousemates, profileId, appStore])

  useEffect(() => {
    if (!enabled || !sessionActive || !needsVipVerification) return
    const request = new AbortController()
    void getLiveVipPurchaseProof()
      .then(async (proof) => {
        if (!proof || request.signal.aborted) return
        const response = await syncLiveSeasonVip(proof, request.signal)
        if (response.ok && !request.signal.aborted)
          await liveSeasonClient.refresh({ afterVipVerification: true })
      })
      .catch(() => undefined)
    return () => request.abort()
  }, [day, enabled, needsVipVerification, profileId, seasonId, sessionActive])

  const reason = client.error ?? client.session?.reason
  const budgetResetsAt = client.session?.budgetResetsAt
  const cooldownUntil = client.session?.cooldownUntil
  const utcDayResetsAt = client.session?.limit?.vipReplies?.utcDayResetsAt
  useEffect(() => {
    if (!enabled || !sessionActive || client.loading || client.busy) return
    const recoveryAt =
      reason === 'server_unavailable'
        ? Date.now() + 2500
        : reason === 'global_budget_limit'
          ? budgetResetsAt
          : reason === 'vip_utc_day_limit'
            ? utcDayResetsAt
            : reason === 'rate_limited'
              ? cooldownUntil
              : undefined
    if (recoveryAt === undefined) return
    const retry = window.setTimeout(
      () => void liveSeasonClient.refresh(),
      Math.max(1000, recoveryAt - Date.now())
    )
    return () => window.clearTimeout(retry)
  }, [
    enabled,
    sessionActive,
    reason,
    budgetResetsAt,
    cooldownUntil,
    utcDayResetsAt,
    client.loading,
    client.busy,
  ])

  useEffect(
    () =>
      liveSeasonClient.onReceipt((receipt, request) => {
        const state = appStore.getState()
        if (!isLiveSeasonRuntime || state.game.liveSeason?.enabled !== true) return
        applyLiveConversationReceipt(
          appStore.dispatch as AppDispatch,
          () => appStore.getState(),
          receipt,
          request?.text,
          request?.context
        )
      }),
    [appStore]
  )

  useEffect(() => {
    if (
      !enabled ||
      (usesLiveChatConsent() && consent !== 'allowed') ||
      !active ||
      !canParticipate ||
      houseStories ||
      phase !== 'social_1' ||
      client.loading ||
      client.busy ||
      client.pending ||
      incoming ||
      client.seasonId !== seasonId ||
      client.day !== day ||
      client.session?.seasonId !== seasonId ||
      !client.session.configured ||
      !client.session.available ||
      liveSeasonFallbackReason(client, seasonId, day)
    )
      return
    const requestId = `initiative:${seasonId}:${day}`
    if (
      attemptedInitiatives.current.has(requestId) ||
      client.session.messages.some(
        (message) => message.kind === 'initiative' && message.day === day
      )
    )
      return
    return scheduleSettledLiveInitiative({
      subscribe: appStore.subscribe,
      driverRunning: () => getSocialDriverStatus().running,
      read: () => {
        const state = appStore.getState()
        const currentClient = liveSeasonClient.getSnapshot()
        if (
          !state.game.liveSeason?.enabled ||
          (usesLiveChatConsent() && selectLiveChatConsent(state) !== 'allowed') ||
          (state.game.liveSeason.houseStoryVersion !== undefined &&
            getEffectiveSocialMode(state) === 'drama') ||
          state.game.gameId !== seasonId ||
          state.game.week !== day ||
          state.game.phase !== 'social_1' ||
          currentClient.loading ||
          currentClient.busy ||
          currentClient.pending ||
          currentClient.seasonId !== seasonId ||
          currentClient.day !== day ||
          currentClient.session?.seasonId !== seasonId ||
          !currentClient.session.configured ||
          !currentClient.session.available ||
          liveSeasonFallbackReason(currentClient, seasonId, day) ||
          attemptedInitiatives.current.has(requestId) ||
          currentClient.session.messages.some(
            (message) => message.kind === 'initiative' && message.day === day
          )
        )
          return null
        // Existing, still-actionable offers already invite the player into this
        // conversation. Expired offers and legacy createdWeek fields are respected.
        if (
          state.social.incomingInteractions?.some(
            (interaction) =>
              !interaction.read &&
              getIncomingInteractionResponsePolicy(interaction) !== 'readOnly' &&
              isCurrentIncomingConversation(state, interaction)
          )
        )
          return null
        const available = state.game.players.filter(
          (player) => !player.isUser && player.status !== 'evicted' && player.status !== 'jury'
        )
        const human = state.game.players.find((player) => player.isUser)
        if (!human || available.length === 0) return null
        const offset = (day - 1) % available.length
        const rotation = [...available.slice(offset), ...available.slice(0, offset)]
        const promises = Object.values(state.social.reality?.promises ?? {})
        let actor = rotation[0]
        let highestPriority = 0
        for (const candidate of rotation) {
          const visible = buildLivePromises({
            promises,
            commitments: state.social.commitments,
            humanId: human.id,
            actorId: candidate.id,
            day,
          })
          for (const agreement of visible) {
            const involvesHuman =
              (agreement.promisorId === human.id &&
                agreement.beneficiaryIds.includes(candidate.id)) ||
              (agreement.promisorId === candidate.id && agreement.beneficiaryIds.includes(human.id))
            if (!involvesHuman) continue
            const priority = livePromiseFollowUpPriority(agreement, day)
            if (priority <= highestPriority) continue
            actor = candidate
            highestPriority = priority
          }
        }
        const context = buildLiveSeasonContext(state, actor.id)
        if (
          !context?.humanActive ||
          context.gameOver ||
          context.socialAvailable === false ||
          context.phase !== 'social_1'
        )
          return null
        return { key: getLiveSeasonContextKey(context), value: context }
      },
      start: (context) => {
        // Both this lifetime guard and the server's persistent day key prevent
        // repeated automatic requests on rendering, refresh or restored seasons.
        attemptedInitiatives.current.add(requestId)
        void liveSeasonClient.send(context, '', 'initiative', requestId).catch(() => undefined)
      },
    })
  }, [
    enabled,
    consent,
    active,
    canParticipate,
    houseStories,
    seasonId,
    day,
    phase,
    client,
    appStore,
    incoming,
  ])

  return null
}

import { useId, useLayoutEffect, useRef, useState, type Ref } from 'react'
import { useStore } from 'react-redux'
import PlayerAvatar from '../../components/PlayerAvatar/PlayerAvatar'
import { useI18n } from '../../i18n'
import { useAppSelector } from '../../store/hooks'
import { selectLiveChatConsent, setLiveChatConsent } from '../../store/profilesSlice'
import type { AppDispatch, RootState } from '../../store/store'
import type { Player } from '../../types'
import { allianceKind, isCurrentAlliance } from '../../social/reality/allianceIdentity'
import type { SocialPanelFocus } from '../../social/types'
import { getSocialModuleAvailability } from '../../social/socialModuleAvailability'
import {
  canRecheckLiveSeason,
  liveSeasonClient,
  liveSeasonFallbackReason,
  liveSeasonPlayerNotice,
  liveSeasonReason,
  useLiveSeasonClient,
} from './client'
import { buildLiveSeasonContext } from './context'
import { confirmLiveAllianceDeparture, getLiveConversationMoves } from './commands'
import { setLiveReplyLike } from './conversationState'
import { conversationTimeline } from './conversationTimeline'
import type { LiveConversationEntry } from './conversationTypes'
import { getLiveAllianceScope } from './groupScope'
import { getLiveSafetyHuddle, recordLiveSafetyPosition } from './allianceSafetyAdvice'
import { LivePowerMeter, LOW_LIVE_POWER } from './LivePowerMeter'
import { isLiveSeasonChatPhase, LIVE_SEASON_TEST_POLICY } from './protocol'
import { isLiveSeasonRuntime } from './runtime'
import { liveSeasonPilotOrigin, syncLiveSeasonVip } from './pilotTransport'
import { isLiveConsentPreview, usesLiveChatConsent } from './chatConsentRuntime'
import LiveVipGate from '../../vip/LiveVipGate'
import LiveChatRecharge from './LiveChatRecharge'
import { usePlayerSafety } from '../../safety/usePlayerSafety'
import { openSocialPanel } from '../../social/socialSlice'
import LiveSeasonActivation from './LiveSeasonActivation'
import {
  getLiveChatPower,
  getLiveSocialResources,
  liveChatNeedsSocialEnergy,
  liveChatSocialEnergyNotice,
  liveResourceShortfall,
} from './socialResources'
import LiveReplyReport from './LiveReplyReport'
import './LiveSeason.css'

function updateTranscriptEdges(element: HTMLDivElement) {
  const { scrollHeight, scrollTop, clientHeight } = element
  const untilLatest = scrollHeight - scrollTop - clientHeight
  element.toggleAttribute('data-earlier', scrollTop > 1)
  element.toggleAttribute('data-later', untilLatest > 1)
  return untilLatest
}

function canConverse(state: RootState, targetId?: string, allianceId?: string): boolean {
  const { game } = state
  const target = game.players.find((player) => player.id === targetId)
  return Boolean(
    isLiveSeasonRuntime &&
    game.liveSeason?.enabled &&
    target &&
    !target.isUser &&
    !['evicted', 'jury'].includes(target.status) &&
    getSocialModuleAvailability(game).canOpen &&
    isLiveSeasonChatPhase(game.phase) &&
    !state.finale?.isComplete &&
    !game.players.some((player) => player.isWinner === true) &&
    (!allianceId || Boolean(getLiveAllianceScope(state, allianceId, target.id)))
  )
}

export default function LiveSeasonConversation({
  target: privateTarget,
  preferredAllianceId,
  privateConversationRequest,
  privateOnly = false,
  ref,
}: {
  target?: Player | null
  preferredAllianceId?: string | null
  privateConversationRequest?: SocialPanelFocus
  privateOnly?: boolean
  ref?: Ref<HTMLElement>
}) {
  const appStore = useStore<RootState>()
  const game = useAppSelector((state) => state.game)
  const social = useAppSelector((state) => state.social)
  const complete = useAppSelector((state) => state.finale?.isComplete === true)
  const { language, t } = useI18n()
  const bg = language.startsWith('bg')
  const incomingChoiceLabel = bg
    ? 'Избор от входящите'
    : language.startsWith('fr')
      ? 'Choix dans les messages reçus'
      : 'Incoming choice'
  const id = useId()
  const client = useLiveSeasonClient()
  const safety = usePlayerSafety()
  const profileId = useAppSelector((state) =>
    state.profiles?.isGuest ? null : (state.profiles?.activeProfileId ?? null)
  )
  const consent = useAppSelector(selectLiveChatConsent)
  const liveOff = usesLiveChatConsent() && consent === 'off'
  const [consentPrompt, setConsentPrompt] = useState<string | null>(null)
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [threadSelections, setThreadSelections] = useState<Record<string, string>>({})
  const [speakerSelections, setSpeakerSelections] = useState<Record<string, string>>({})
  const [threadNotice, setThreadNotice] = useState<{
    key: string
    text: string
    requiredResources?: LiveConversationEntry['requiredResources']
  } | null>(null)
  const [pausePrompt, setPausePrompt] = useState<{ key: string; actor: string } | null>(null)
  const [checkingReply, setCheckingReply] = useState(false)
  const [folded, setFolded] = useState(false)
  const [presentingTurn, setPresentingTurn] = useState<{
    key: string
    requestId: string
    text: string
  } | null>(null)
  const log = useRef<HTMLDivElement>(null)
  const logPosition = useRef<{ key: string; incoming?: SocialPanelFocus; followLatest: boolean }>({
    key: '',
    followLatest: true,
  })
  const lastTouch = useRef<{
    thread: string
    messageId: string
    at: number
    x: number
    y: number
  } | null>(null)
  const human = game.players.find((player) => player.isUser)
  const activeGroups = privateOnly
    ? []
    : Object.values(social?.reality?.alliances ?? {}).filter(
        (alliance) =>
          human &&
          isCurrentAlliance(alliance) &&
          allianceKind(alliance) === 'GROUP' &&
          alliance.memberIds.includes(human.id) &&
          alliance.memberIds.some((memberId) =>
            Boolean(getLiveAllianceScope({ game, social }, alliance.id, memberId))
          )
      )
  const conversationScope = usesLiveChatConsent() ? `${profileId}:${game.gameId}` : game.gameId
  const privateKey = `${conversationScope}:${privateTarget?.id ?? ''}`
  const threadSelectionKey = `${privateKey}:${preferredAllianceId ?? ''}`
  const [handledPrivateRequest, setHandledPrivateRequest] = useState<SocialPanelFocus>()
  if (privateConversationRequest !== handledPrivateRequest) {
    setHandledPrivateRequest(privateConversationRequest)
    if (privateConversationRequest) {
      setFolded(false)
      setThreadSelections((previous) => ({
        ...previous,
        [threadSelectionKey]: '',
      }))
    }
  }
  const selectedAlliance = activeGroups.find(
    (alliance) => alliance.id === (threadSelections[threadSelectionKey] ?? preferredAllianceId)
  )
  const selectedGroupScope = selectedAlliance
    ? getLiveAllianceScope(
        { game, social },
        selectedAlliance.id,
        selectedAlliance.memberIds.find((memberId) =>
          game.players.some(
            (player) =>
              player.id === memberId &&
              !player.isUser &&
              !['evicted', 'jury'].includes(player.status)
          )
        ) ?? ''
      )
    : null
  const session =
    client.session?.seasonId === game.gameId && client.day === game.week ? client.session : null
  const limit = session?.limit
  const needsSocialEnergy = Boolean(
    human && liveChatNeedsSocialEnergy({ game, social }, human.id, limit)
  )
  const fallbackReason = liveSeasonFallbackReason(client, game.gameId, game.week)
  const liveVipRequired = fallbackReason === 'vip_required'
  const canRecheck = canRecheckLiveSeason(fallbackReason)
  const allowanceReached =
    fallbackReason === 'vip_game_day_limit' || fallbackReason === 'vip_utc_day_limit'
  const collapseHistory = Boolean(
    fallbackReason && !liveVipRequired && !canRecheck && !allowanceReached
  )
  const Thread = collapseHistory ? 'details' : 'div'
  const hostName = bg ? 'Голямото око' : 'The Big Eye'
  const settledRequestIds = [
    ...(game.liveSeason?.appliedReplyIds ?? []),
    ...(game.liveSeason?.commandIds ?? []),
  ]
  const groupMessages = selectedAlliance
    ? conversationTimeline(
        session?.messages ?? [],
        game.liveSeason?.conversationEntries ?? [],
        undefined,
        selectedAlliance.id,
        human?.id,
        settledRequestIds
      )
    : []
  const speakerKey = `${game.gameId}:${selectedAlliance?.id ?? ''}`
  const activeMembers = selectedGroupScope
    ? selectedGroupScope.memberIds.flatMap((memberId) => {
        const member = game.players.find(
          (player) =>
            player.id === memberId && !player.isUser && !['evicted', 'jury'].includes(player.status)
        )
        return member ? [member] : []
      })
    : []
  const lastSpeakerId = groupMessages
    .filter((message) => message.role === 'assistant' && !message.initiative)
    .at(-1)?.targetId
  const latestGroupTurn = groupMessages.at(-1)
  const initiatingSpeaker = latestGroupTurn?.initiative
    ? activeMembers.find(({ id }) => id === latestGroupTurn.targetId)
    : undefined
  const nextSpeaker =
    initiatingSpeaker ??
    activeMembers[
      (activeMembers.findIndex((member) => member.id === lastSpeakerId) + 1) %
        Math.max(1, activeMembers.length)
    ]
  const selectedSpeaker = activeMembers.find(
    (member) => member.id === speakerSelections[speakerKey]
  )
  const target = selectedAlliance ? (selectedSpeaker ?? nextSpeaker) : privateTarget
  const phaseOpen =
    getSocialModuleAvailability(game).canOpen &&
    isLiveSeasonChatPhase(game.phase) &&
    !complete &&
    !game.players.some((player) => player.isWinner === true)
  const targetActive = target && !target.isUser && !['evicted', 'jury'].includes(target.status)
  const messages = selectedAlliance
    ? groupMessages
    : conversationTimeline(
        session?.messages ?? [],
        game.liveSeason?.conversationEntries ?? [],
        target?.id,
        undefined,
        human?.id,
        settledRequestIds
      )
  const key = selectedAlliance ? `${conversationScope}:alliance:${selectedAlliance.id}` : privateKey
  const consentKey = `${key}:${target?.id}:${game.week}:${game.phase}`
  const askingConsent = Boolean(
    usesLiveChatConsent() && consent === undefined && consentPrompt === consentKey
  )
  const inThreadTurn = presentingTurn?.key === key ? presentingTurn : null
  const pending = client.pending
  const recoveringTurn =
    client.busy &&
    pending?.kind === 'chat' &&
    pending.context.seasonId === game.gameId &&
    (selectedAlliance
      ? pending.context.alliance?.id === selectedAlliance.id
      : !pending.context.alliance && pending.context.actor.id === target?.id)
      ? pending
      : null
  const thinking = inThreadTurn ?? recoveringTurn
  const pausedActor = pausePrompt?.key === key && !thinking ? pausePrompt.actor : null
  const visibleMessages = thinking
    ? messages.filter((message) => message.requestId !== thinking.requestId)
    : messages
  const draft = drafts[key] ?? ''
  const showReplyCheck = Boolean((pending && !client.busy) || checkingReply)
  const charactersLeft = LIVE_SEASON_TEST_POLICY.maxTextCharacters - draft.length
  const showCharacterLimit = charactersLeft <= LIVE_SEASON_TEST_POLICY.maxTextCharacters / 10
  const waiting = Boolean(presentingTurn) || client.busy || client.loading
  const canSend = Boolean(
    targetActive &&
    (!isLiveConsentPreview || profileId) &&
    !liveOff &&
    phaseOpen &&
    !fallbackReason &&
    !needsSocialEnergy &&
    !waiting &&
    !client.pending &&
    session?.available
  )
  const requiredResources = threadNotice?.key === key ? threadNotice.requiredResources : undefined
  const balances = getLiveSocialResources({ game, social }, human?.id ?? '')
  const resourceShortfall =
    requiredResources && liveResourceShortfall(appStore.getState(), balances, requiredResources)
  const canRechargeAction = Boolean(requiredResources && balances.energy < requiredResources.energy)
  const commitments = (() => {
    if (!human || !target) return []
    const records: Array<{ id: string; text: string }> = []
    for (const alliance of Object.values(social?.reality?.alliances ?? {})) {
      if (
        !isCurrentAlliance(alliance) ||
        !alliance.memberIds.includes(human.id) ||
        !alliance.memberIds.includes(target.id)
      )
        continue
      records.push({
        id: alliance.id,
        text:
          alliance.name ||
          (alliance.kind === 'PACT'
            ? bg
              ? 'Личен пакт'
              : 'Personal pact'
            : bg
              ? 'Съюз'
              : 'Alliance'),
      })
    }
    for (const promise of Object.values(social?.reality?.promises ?? {})) {
      if (!['PROPOSED', 'ACTIVE', 'KEPT', 'BROKEN'].includes(promise.status)) continue
      const pair =
        (promise.promisorId === human.id && promise.beneficiaryIds.includes(target.id)) ||
        (promise.promisorId === target.id && promise.beneficiaryIds.includes(human.id))
      if (!pair) continue
      const status = (
        {
          PROPOSED: bg ? 'предложено' : 'proposed',
          ACTIVE: bg ? 'действа' : 'active',
          KEPT: bg ? 'спазено' : 'kept',
          BROKEN: bg ? 'нарушено' : 'broken',
        } as Record<string, string>
      )[promise.status]
      const subject =
        typeof promise.scope?.targetId === 'string'
          ? game.players.find((player) => player.id === promise.scope.targetId)?.name
          : undefined
      const title = /vote/i.test(promise.kind)
        ? bg
          ? 'Обещание за вот'
          : 'Vote commitment'
        : bg
          ? 'Обещание'
          : 'Promise'
      records.push({
        id: promise.id,
        text: `${promise.promisorId === human.id ? (bg ? 'Ти' : 'You') : target.name}: ${title}${subject ? ` · ${subject}` : ''} · ${status}`,
      })
    }
    return records.slice(-8)
  })()
  const safetyHuddle =
    selectedGroupScope && target
      ? getLiveSafetyHuddle(appStore.getState(), selectedGroupScope.id, target.id)
      : undefined
  const safetyPosition = safetyHuddle?.advice.positions?.[safetyHuddle.human.id]
  const setSafetyPosition = (position: Parameters<typeof recordLiveSafetyPosition>[3]) => {
    if (safetyHuddle && target)
      (appStore.dispatch as AppDispatch)(
        recordLiveSafetyPosition(
          safetyHuddle.audience.id,
          target.id,
          safetyHuddle.event.id,
          position
        )
      )
  }
  const latestId = thinking?.requestId ?? visibleMessages.at(-1)?.id
  const latestText = thinking?.text ?? visibleMessages.at(-1)?.text
  const serviceReason =
    client.error === 'conversation_move_unavailable'
      ? null
      : (client.error ?? (session?.reason === 'chat_in_flight' ? session.reason : null))
  const checkLiveStatus = (canRecheck ||
    (allowanceReached && limit?.vipReplies?.canEarnAdReward) ||
    canRecheckLiveSeason(serviceReason)) &&
    !showReplyCheck && (
      <button
        type="button"
        className="live-season-chat__check-reply"
        disabled={waiting}
        onClick={() => void liveSeasonClient.refresh()}
      >
        {bg ? 'Провери чата на живо' : 'Check Live Chat'}
      </button>
    )

  useLayoutEffect(() => {
    if (
      logPosition.current.key !== key ||
      logPosition.current.incoming !== privateConversationRequest
    ) {
      logPosition.current = { key, incoming: privateConversationRequest, followLatest: true }
    }
    if (!folded && log.current) {
      if (logPosition.current.followLatest) log.current.scrollTop = log.current.scrollHeight
      updateTranscriptEdges(log.current)
    }
  }, [
    folded,
    key,
    latestId,
    latestText,
    thinking?.requestId,
    pausedActor,
    privateConversationRequest,
  ])

  async function send(allowSharing = false) {
    const state = appStore.getState()
    if (
      !canSend ||
      resourceShortfall ||
      !draft.trim() ||
      !target ||
      !canConverse(state, target.id, selectedAlliance?.id)
    )
      return
    if (usesLiveChatConsent()) {
      if (
        !profileId ||
        state.profiles.isGuest ||
        state.profiles.activeProfileId !== profileId ||
        state.game.gameId !== game.gameId ||
        state.game.week !== game.week ||
        state.game.phase !== game.phase
      )
        return
      const currentConsent = selectLiveChatConsent(state)
      if (currentConsent === 'off') return
      if (currentConsent !== 'allowed') {
        if (!allowSharing || !askingConsent) {
          setConsentPrompt(consentKey)
          return
        }
        appStore.dispatch(setLiveChatConsent({ profileId, choice: 'allowed' }))
        setConsentPrompt(null)
      }
    }
    const context = buildLiveSeasonContext(state, target.id, draft, selectedAlliance?.id)
    if (
      !context ||
      !isLiveSeasonChatPhase(context.phase) ||
      liveChatNeedsSocialEnergy(state, context.humanId, limit)
    )
      return
    const requestId = crypto.randomUUID()
    logPosition.current.followLatest = true
    setPresentingTurn({ key, requestId, text: draft.trim() })
    const minimumThinkingTime = new Promise<void>((resolve) => window.setTimeout(resolve, 420))
    try {
      await liveSeasonClient.send(
        { ...context, moves: getLiveConversationMoves(state, context) },
        draft,
        'chat',
        requestId
      )
      setThreadNotice(null)
      setPausePrompt((previous) => (previous?.key === key ? null : previous))
      const current = appStore.getState()
      const receipt = current.game.liveSeason?.conversationEntries?.find(
        (entry) => entry.requestId === requestId
      )
      if (receipt?.requiredResources) {
        setThreadNotice({ key, text: receipt.reply, requiredResources: receipt.requiredResources })
        return
      }
      if (receipt?.status === 'stale') return
      if (context.alliance && !getLiveAllianceScope(current, context.alliance.id, target.id)) {
        if (receipt) setThreadNotice({ key: privateKey, text: receipt.reply })
      }
      setDrafts((previous) => (previous[key] === draft ? { ...previous, [key]: '' } : previous))
    } catch (error) {
      if (error instanceof Error && error.message === 'provider_result_unknown')
        setPausePrompt({ key, actor: target.name })
      if (error instanceof Error && error.message === 'conversation_move_unavailable')
        setThreadNotice({ key, text: liveSeasonReason(error.message, bg) })
    } finally {
      await minimumThinkingTime
      setPresentingTurn((current) => (current?.requestId === requestId ? null : current))
    }
  }

  async function retryPending() {
    const pending = client.pending
    if (!pending || checkingReply) return
    const { seasonId, actor, alliance } = pending.context
    const pendingKey = alliance
      ? [seasonId, 'alliance', alliance.id].join(':')
      : [seasonId, actor.id].join(':')
    setCheckingReply(true)
    try {
      await liveSeasonClient.checkReply()
      if (pending.kind !== 'chat') return
      setPausePrompt((previous) => (previous?.key === pendingKey ? null : previous))
      const receipt = appStore
        .getState()
        .game.liveSeason?.conversationEntries?.find(
          (entry) => entry.requestId === pending.requestId
        )
      if (receipt?.requiredResources) {
        setThreadNotice({
          key: pendingKey,
          text: receipt.reply,
          requiredResources: receipt.requiredResources,
        })
        setDrafts((previous) =>
          previous[pendingKey] ? previous : { ...previous, [pendingKey]: pending.text }
        )
        return
      }
      if (receipt?.status === 'stale') {
        setDrafts((previous) =>
          previous[pendingKey] ? previous : { ...previous, [pendingKey]: pending.text }
        )
        return
      }
      setThreadNotice((previous) => (previous?.key === pendingKey ? null : previous))
      setDrafts((previous) =>
        previous[pendingKey]?.trim() === pending.text ? { ...previous, [pendingKey]: '' } : previous
      )
    } catch (error) {
      const speaker = game.players.find((player) => player.id === actor.id)
      if (
        speaker &&
        pending.kind === 'chat' &&
        error instanceof Error &&
        error.message === 'provider_result_unknown'
      )
        setPausePrompt({ key: pendingKey, actor: speaker.name })
      if (
        pending.kind === 'chat' &&
        error instanceof Error &&
        error.message === 'conversation_move_unavailable'
      )
        setThreadNotice({ key: pendingKey, text: liveSeasonReason(error.message, bg) })
      if (
        pending.kind === 'chat' &&
        error instanceof Error &&
        error.message === 'request_not_received'
      )
        setDrafts((previous) =>
          previous[pendingKey] ? previous : { ...previous, [pendingKey]: pending.text }
        )
    } finally {
      setCheckingReply(false)
    }
  }

  if (!isLiveSeasonRuntime || game.liveSeason?.enabled !== true) return null
  if (!targetActive && !selectedAlliance)
    return threadNotice?.key === privateKey ? (
      <p className="live-season-chat__notice" role="status">
        <strong>{hostName}</strong> {threadNotice.text}
      </p>
    ) : null

  if (liveOff)
    return (
      <section ref={ref} className="live-season-chat" aria-label="Live Chat">
        <p className="live-season-chat__notice">{t('liveChat.off')}</p>
        <button
          type="button"
          className="live-season-chat__send"
          onClick={() => {
            if (profileId) appStore.dispatch(setLiveChatConsent({ profileId }))
          }}
        >
          {t('liveChat.enable')}
        </button>
      </section>
    )

  if (
    liveSeasonPilotOrigin &&
    privateTarget &&
    (safety?.ageBand !== 'adult' || !profileId || client.error === 'tester_access_required')
  ) {
    return (
      <LiveSeasonActivation
        ref={ref}
        seasonId={game.gameId}
        profileId={profileId}
        targetName={privateTarget.name}
        requiresSignIn={client.error === 'tester_access_required'}
        onOpenAccount={
          privateOnly
            ? undefined
            : () =>
                appStore.dispatch(
                  openSocialPanel({ targetId: privateTarget.id, actionId: 'live_chat' })
                )
        }
        onRetry={() => void liveSeasonClient.refresh()}
      />
    )
  }

  const totalPower = limit
    ? (limit.seasonRequestLimit - limit.seasonRequests) / Math.max(1, limit.seasonRequestLimit)
    : 1

  return (
    <section
      ref={ref}
      className="live-season-chat"
      aria-label={bg ? 'LIVE разговор' : 'LIVE conversation'}
    >
      <header className="live-season-chat__heading">
        <div>
          <span className="live-season-chat__mode">
            {session?.provider === 'local'
              ? bg
                ? 'LIVE · Локален AI'
                : 'LIVE · Local AI'
              : 'LIVE'}
          </span>
          <h3 id={`${id}-title`}>
            {selectedAlliance
              ? selectedAlliance.name || (bg ? 'Разговор на съюза' : 'Alliance conversation')
              : target
                ? `${bg ? 'Разговор с' : 'Talk to'} ${target.name}`
                : bg
                  ? 'Избери съквартирант за разговор'
                  : 'Choose a housemate to talk to'}
          </h3>
        </div>

        {limit && (
          <div className="live-season-chat__power-meters">
            <LivePowerMeter
              label={bg ? 'Сила' : 'Power'}
              level={getLiveChatPower({ game, social }, human?.id ?? '', limit)}
              bg={bg}
            />
            {!limit.socialEnergy && totalPower < LOW_LIVE_POWER && (
              <LivePowerMeter label={bg ? 'Обща сила' : 'Total Power'} level={totalPower} bg={bg} />
            )}
          </div>
        )}
        <button
          type="button"
          className="live-season-chat__fold"
          aria-label={
            folded
              ? bg
                ? 'Разгъни чата'
                : 'Expand Live Chat'
              : bg
                ? 'Свий чата'
                : 'Fold Live Chat'
          }
          aria-controls={id + '-body'}
          aria-expanded={!folded}
          onClick={() => setFolded((previous) => !previous)}
        >
          <span aria-hidden="true" />
        </button>
      </header>
      <div id={id + '-body'} hidden={folded}>
        {((fallbackReason && !liveVipRequired) || showReplyCheck) && (
          <div className="live-season-chat__fallback">
            <div role="status">
              <strong>{hostName}</strong>
              <p className="live-season-chat__notice">
                {showReplyCheck
                  ? bg
                    ? 'Още няма потвърден отговор.'
                    : 'Reply not confirmed yet.'
                  : fallbackReason &&
                    liveSeasonPlayerNotice(fallbackReason, bg, session?.budgetResetsAt)}
              </p>
              <p className="live-season-chat__notice">
                {bg
                  ? 'Можеш да продължиш с действията в Social.'
                  : 'You can keep playing with the Social actions below.'}
              </p>
            </div>
            {showReplyCheck && (
              <button
                type="button"
                className="live-season-chat__check-reply"
                disabled={checkingReply || client.loading}
                onClick={() => void retryPending()}
              >
                {checkingReply
                  ? bg
                    ? 'Проверявам за отговор…'
                    : 'Checking for a reply…'
                  : bg
                    ? 'Провери за отговор'
                    : 'Check for a reply'}
              </button>
            )}
            {checkLiveStatus}
            {phaseOpen &&
              fallbackReason === 'vip_game_day_limit' &&
              limit?.vipReplies?.canEarnAdReward && <LiveChatRecharge bg={bg} replies />}
          </div>
        )}
        <Thread
          className="live-season-chat__history"
          hidden={Boolean(
            collapseHistory &&
            !visibleMessages.length &&
            !activeGroups.length &&
            !commitments.length
          )}
        >
          {collapseHistory && (
            <summary>{bg ? 'История на разговорите' : 'Conversation history'}</summary>
          )}
          {activeGroups.length > 0 && (
            <div className="live-season-chat__scope">
              {selectedAlliance && (
                <div className="live-season-chat__members">
                  <div className="live-season-chat__portraits" aria-hidden="true">
                    {activeMembers.map((member) => (
                      <PlayerAvatar
                        key={member.id}
                        player={member}
                        size="sm"
                        showRelationshipOutline={false}
                      />
                    ))}
                  </div>
                  <span>
                    {[...activeMembers.map((member) => member.name), bg ? 'Ти' : 'You'].join(' · ')}
                  </span>
                </div>
              )}
              {(activeGroups.length > 1 || privateTarget) && (
                <label className="live-season-chat__switch">
                  <span aria-hidden="true">{bg ? 'Чатове' : 'Chats'}</span>
                  <select
                    aria-label={bg ? 'Разговор' : 'Conversation'}
                    value={selectedAlliance?.id ?? ''}
                    onChange={(event) => {
                      const allianceId = event.target.value
                      setThreadNotice(null)
                      setThreadSelections((previous) => ({
                        ...previous,
                        [threadSelectionKey]: allianceId,
                      }))
                    }}
                  >
                    {privateTarget && (
                      <option value="">
                        {bg ? `Лично · ${privateTarget.name}` : `Private · ${privateTarget.name}`}
                      </option>
                    )}
                    {activeGroups.map((alliance) => (
                      <option key={alliance.id} value={alliance.id}>
                        {bg ? 'Съюз' : 'Alliance'} · {alliance.name || (bg ? 'Без име' : 'Unnamed')}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>
          )}
          {threadNotice?.key === key && !requiredResources && (
            <p className="live-season-chat__notice" role="status">
              <strong>{hostName}</strong> {threadNotice.text}
            </p>
          )}
          {selectedAlliance &&
            !fallbackReason &&
            !visibleMessages.length &&
            !thinking &&
            !pausedActor && (
              <p className="live-season-chat__empty">
                {bg ? 'Още няма съобщения.' : 'No messages yet.'}
              </p>
            )}
          <div
            className="live-season-chat__log"
            hidden={visibleMessages.length === 0 && !thinking && !pausedActor}
            ref={log}
            role="log"
            aria-label={bg ? 'История на разговора' : 'Conversation history'}
            aria-live="polite"
            aria-relevant="additions text"
            tabIndex={0}
            onScroll={(event) => {
              if (event.currentTarget.clientHeight) {
                logPosition.current.followLatest = updateTranscriptEdges(event.currentTarget) <= 24
              }
            }}
          >
            {visibleMessages.map((message) => {
              const actorName = game.players.find((player) => player.id === message.targetId)?.name
              const pendingDeparture =
                message.role === 'assistant'
                  ? game.liveSeason?.conversationEntries?.find(
                      (entry) => entry.requestId === message.requestId && entry.confirmAllianceLeave
                    )
                  : undefined
              const departureGroup = pendingDeparture?.intent?.allianceId
                ? social.reality.alliances[pendingDeparture.intent.allianceId]
                : undefined
              const decideDeparture = (confirm: boolean) => {
                const reply = (appStore.dispatch as AppDispatch)(
                  confirmLiveAllianceDeparture(message.requestId, confirm, bg)
                )
                if (reply && confirm) setThreadNotice({ key: privateKey, text: reply })
              }
              const canLike =
                message.role === 'assistant' &&
                message.source === 'ai' &&
                (!message.status || message.status === 'completed' || message.status === 'declined')
              const liked = game.liveSeason?.likedLiveReplies?.includes(message.requestId) ?? false
              const setLike = (liked: boolean) => {
                appStore.dispatch(
                  setLiveReplyLike({ seasonId: game.gameId, requestId: message.requestId, liked })
                )
              }
              return (
                <article
                  key={message.id}
                  className={
                    'live-season-chat__message live-season-chat__message--' +
                    message.role +
                    (canLike ? ' live-season-chat__message--reactable' : '')
                  }
                  onDoubleClick={canLike ? () => setLike(true) : undefined}
                  onPointerCancel={
                    canLike
                      ? () => {
                          lastTouch.current = null
                        }
                      : undefined
                  }
                  onPointerUp={
                    canLike
                      ? (event) => {
                          if (
                            event.pointerType !== 'touch' ||
                            !event.isPrimary ||
                            (event.target as Element).closest('button')
                          )
                            return
                          const now = Date.now()
                          const { clientX: x, clientY: y } = event
                          const previous = lastTouch.current
                          if (
                            previous?.thread === key &&
                            previous.messageId === message.id &&
                            now - previous.at <= 350 &&
                            Math.hypot(previous.x - x, previous.y - y) <= 32
                          ) {
                            lastTouch.current = null
                            setLike(true)
                          } else
                            lastTouch.current = {
                              thread: key,
                              messageId: message.id,
                              at: now,
                              x,
                              y,
                            }
                        }
                      : undefined
                  }
                >
                  <header>
                    <span>
                      {message.role === 'action'
                        ? incomingChoiceLabel
                        : message.role === 'user'
                          ? bg
                            ? 'Ти'
                            : 'You'
                          : message.role === 'system'
                            ? hostName
                            : actorName}
                    </span>
                    <small>
                      {bg ? 'Ден' : 'Day'} {message.day}
                      {message.initiative
                        ? bg
                          ? ' · започва разговор'
                          : ' · starts a conversation'
                        : message.source === 'guided'
                          ? bg
                            ? ' · действие'
                            : ' · action'
                          : message.source === 'task'
                            ? bg
                              ? ' · развитие'
                              : ' · update'
                            : ''}
                      {message.role !== 'user' && message.status === 'pending'
                        ? bg
                          ? ' · в изчакване'
                          : ' · pending'
                        : message.role !== 'user' && message.status === 'stale'
                          ? bg
                            ? ' · ситуацията е променена'
                            : ' · situation changed'
                          : ''}
                    </small>
                    {canLike && (
                      <button
                        type="button"
                        className="live-season-chat__like"
                        aria-label={bg ? 'Харесване на съобщението' : 'Like message'}
                        aria-pressed={liked}
                        onClick={() => setLike(!liked)}
                        onDoubleClick={(event) => event.stopPropagation()}
                      >
                        <span aria-hidden="true">{liked ? '♥' : '♡'}</span>
                      </button>
                    )}
                    {canLike && (
                      <LiveReplyReport
                        bg={bg}
                        messageId={message.id}
                        reply={message.text}
                        surface="social"
                      />
                    )}
                  </header>
                  {selectedGroupScope &&
                    message.audienceIds &&
                    [...message.audienceIds].sort().join('|') !==
                      selectedGroupScope.memberIds.join('|') && (
                      <p className="live-season-chat__audience">
                        {bg ? 'Участници тогава' : 'Participants then'}:{' '}
                        {message.audienceIds
                          .map((memberId) => {
                            const member = game.players.find((player) => player.id === memberId)
                            return member?.isUser ? (bg ? 'Ти' : 'You') : (member?.name ?? memberId)
                          })
                          .join(' · ')}
                      </p>
                    )}
                  <p>{message.text}</p>
                  {departureGroup && isCurrentAlliance(departureGroup) && (
                    <div className="live-season-chat__responders">
                      <button type="button" onClick={() => decideDeparture(true)}>
                        {bg ? 'Напусни ' : 'Leave '}
                        {departureGroup.name ?? (bg ? 'съюза' : 'alliance')}
                      </button>
                      <button type="button" onClick={() => decideDeparture(false)}>
                        {bg ? 'Отказ' : 'Cancel'}
                      </button>
                    </div>
                  )}
                  {message.role === 'user' && message.likedByHousemate && actorName && (
                    <small className="live-season-chat__liked-by">
                      <span aria-hidden="true">♥</span>
                      {actorName} {bg ? 'хареса съобщението ти' : 'liked your message'}
                    </small>
                  )}
                </article>
              )
            })}
            {pausedActor && (
              <article className="live-season-chat__message live-season-chat__message--assistant">
                <header>
                  <span>{pausedActor}</span>
                </header>
                <p>
                  {bg
                    ? 'Разсеях се за момент. Какво казваше?'
                    : 'I got distracted for a second. What were you saying?'}
                </p>
              </article>
            )}
            {thinking && !fallbackReason && (
              <>
                <article className="live-season-chat__message live-season-chat__message--user">
                  <header>
                    <span>{bg ? 'Ти' : 'You'}</span>
                  </header>
                  <p>{thinking.text}</p>
                </article>
                <div
                  className="live-season-chat__thinking"
                  role="status"
                  aria-label={bg ? 'Обмисля отговора си' : 'Thinking'}
                >
                  <span aria-hidden="true" />
                  <span aria-hidden="true" />
                  <span aria-hidden="true" />
                </div>
              </>
            )}
          </div>

          {!selectedAlliance && commitments.length > 0 && (
            <details className="live-season-chat__commitments">
              <summary>
                {bg ? 'Вашите договорки' : 'Your commitments'} · {commitments.length}
              </summary>
              <ul>
                {commitments.map((entry) => (
                  <li key={entry.id}>{entry.text}</li>
                ))}
              </ul>
            </details>
          )}
        </Thread>
        {liveVipRequired && (
          <LiveVipGate
            locale={bg ? 'bg' : 'en'}
            href="#/store?product=vip"
            sync={syncLiveSeasonVip}
            onVerified={() => void liveSeasonClient.refresh({ afterVipVerification: true })}
          />
        )}
        {!fallbackReason && !phaseOpen && (
          <p className="live-season-chat__notice" role="status">
            <strong>{hostName}</strong> {liveSeasonReason('closed_window', bg)}
          </p>
        )}
        {!fallbackReason && phaseOpen && (needsSocialEnergy || resourceShortfall) && (
          <div>
            <p className="live-season-chat__notice" role="status">
              {resourceShortfall
                ? `${resourceShortfall} ${bg ? 'Не са изразходвани социални ресурси.' : 'No Social resources were spent.'}`
                : liveChatSocialEnergyNotice(bg)}
            </p>
            {(needsSocialEnergy || canRechargeAction) && <LiveChatRecharge bg={bg} />}
          </div>
        )}
        {!fallbackReason && serviceReason && serviceReason !== 'provider_result_unknown' && (
          <p className="live-season-chat__notice live-season-chat__error" role="alert">
            <strong>{hostName}</strong> {liveSeasonPlayerNotice(serviceReason, bg)}
          </p>
        )}
        {safetyHuddle && phaseOpen && (
          <div className="live-season-chat__responders">
            {safetyHuddle.save.length > 0 && (
              <select
                aria-label={bg ? 'Твоето предложение за Силата' : 'Your Safety recommendation'}
                value={
                  safetyPosition?.saveTargetId === null
                    ? 'hold'
                    : (safetyPosition?.saveTargetId ?? '')
                }
                onChange={(event) =>
                  setSafetyPosition({
                    saveTargetId:
                      event.currentTarget.value === 'hold' ? null : event.currentTarget.value,
                  })
                }
              >
                <option value="" disabled>
                  {bg ? 'Предложи решение за Силата' : 'Recommend a Safety choice'}
                </option>
                <option value="hold">{bg ? 'Запази Силата' : 'Hold Safety'}</option>
                {safetyHuddle.save.map(({ id, name }) => (
                  <option key={id} value={id}>
                    {bg ? 'Спаси ' : 'Save '}
                    {name}
                  </option>
                ))}
              </select>
            )}
            {safetyHuddle.replacement.length > 0 && (
              <select
                aria-label={
                  bg
                    ? 'Твоето предложение за заместник'
                    : 'Your conditional replacement recommendation'
                }
                value={safetyPosition?.replacementTargetId ?? ''}
                onChange={(event) =>
                  setSafetyPosition({ replacementTargetId: event.currentTarget.value })
                }
              >
                <option value="" disabled>
                  {bg
                    ? 'Предложи заместник при свободно място'
                    : 'Suggest a backup if a seat opens'}
                </option>
                {safetyHuddle.replacement.map(({ id, name }) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>
            )}
          </div>
        )}
        {!fallbackReason && checkLiveStatus}
        {client.notice === 'reply_recovered' && !requiredResources && (
          <p className="live-season-chat__notice" role="status">
            {liveSeasonReason(client.notice, bg)}
          </p>
        )}
        {isLiveConsentPreview && !profileId && (
          <p className="live-season-chat__notice">
            {bg ? 'Избери профил, за да тестваш съгласието.' : 'Select a profile to test consent.'}
          </p>
        )}
        {(!fallbackReason || ((canRecheck || allowanceReached) && draft)) && (
          <form
            className="live-season-chat__form"
            onSubmit={(event) => {
              event.preventDefault()
              void send()
            }}
          >
            {askingConsent && (
              <div
                className="live-season-chat__consent"
                role="group"
                aria-labelledby={`${id}-consent`}
              >
                <p id={`${id}-consent`}>
                  {isLiveConsentPreview
                    ? bg
                      ? 'Този преглед използва локални тестови отговори.'
                      : 'This preview uses local test replies. Your messages stay on this device.'
                    : t('liveChat.disclosure')}
                </p>
                <button
                  type="button"
                  className="live-season-chat__send"
                  disabled={!canSend || Boolean(resourceShortfall) || !draft.trim()}
                  onClick={() => void send(true)}
                >
                  {t('liveChat.allowAndSend')}
                </button>
                <button
                  type="button"
                  className="live-season-chat__send"
                  onClick={() => setConsentPrompt(null)}
                >
                  {t('liveChat.notNow')}
                </button>
              </div>
            )}
            {selectedAlliance && activeMembers.length > 0 && (
              <div
                className="live-season-chat__responders"
                role="group"
                aria-label={bg ? 'Кой да отговори?' : 'Who should reply?'}
              >
                <span>{bg ? 'Отговор от' : 'Reply from'}</span>
                <button
                  type="button"
                  aria-label={
                    bg
                      ? `По ред · следва ${nextSpeaker?.name ?? ''}`
                      : `Take turns · next ${nextSpeaker?.name ?? ''}`
                  }
                  aria-pressed={!selectedSpeaker}
                  disabled={!canSend}
                  onClick={() =>
                    setSpeakerSelections((previous) => ({ ...previous, [speakerKey]: 'auto' }))
                  }
                >
                  {bg ? 'По ред' : 'Auto'}
                  {!selectedSpeaker && nextSpeaker && <span> · {nextSpeaker.name}</span>}
                </button>
                {activeMembers.map((member) => (
                  <button
                    type="button"
                    key={member.id}
                    aria-pressed={selectedSpeaker?.id === member.id}
                    disabled={!canSend}
                    onClick={() =>
                      setSpeakerSelections((previous) => ({ ...previous, [speakerKey]: member.id }))
                    }
                  >
                    {member.name}
                  </button>
                ))}
              </div>
            )}
            <textarea
              aria-label={bg ? 'Твоето съобщение' : 'Your message'}
              value={draft}
              rows={1}
              maxLength={LIVE_SEASON_TEST_POLICY.maxTextCharacters}
              disabled={!canSend}
              aria-describedby={showCharacterLimit ? `${id}-count` : undefined}
              placeholder={bg ? 'Напиши съобщение…' : 'Write a message…'}
              onChange={(event) => {
                if (requiredResources) setThreadNotice(null)
                setDrafts((previous) => ({ ...previous, [key]: event.target.value }))
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault()
                  void send()
                }
              }}
            />
            <button
              className="live-season-chat__send"
              type="submit"
              disabled={!canSend || Boolean(resourceShortfall) || !draft.trim()}
              aria-busy={client.busy}
            >
              {client.busy ? (bg ? 'Изчакване…' : 'Waiting…') : bg ? 'Изпрати' : 'Send'}
            </button>
            {showCharacterLimit && (
              <small className="live-season-chat__count" id={`${id}-count`}>
                {bg ? `Остават ${charactersLeft} знака` : `${charactersLeft} characters left`}
              </small>
            )}
          </form>
        )}
      </div>
    </section>
  )
}

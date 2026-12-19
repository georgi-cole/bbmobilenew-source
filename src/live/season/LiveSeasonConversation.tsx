import { useEffect, useId, useRef, useState, type Ref } from 'react'
import { useStore } from 'react-redux'
import { useI18n } from '../../i18n'
import { useAppSelector } from '../../store/hooks'
import type { RootState } from '../../store/store'
import type { Player } from '../../types'
import { allianceKind, isCurrentAlliance } from '../../social/reality/allianceIdentity'
import { getSocialModuleAvailability } from '../../social/socialModuleAvailability'
import {
  liveSeasonClient,
  liveSeasonFallbackReason,
  liveSeasonPlayerNotice,
  liveSeasonReason,
  useLiveSeasonClient,
} from './client'
import { buildLiveSeasonContext } from './context'
import { getLiveConversationMoves } from './commands'
import { setLiveReplyLike } from './conversationState'
import { conversationTimeline } from './conversationTimeline'
import { getLiveAllianceScope } from './groupScope'
import { LivePowerMeter, LOW_LIVE_POWER } from './LivePowerMeter'
import { isLiveSeasonChatPhase, LIVE_SEASON_TEST_POLICY } from './protocol'
import { isLiveSeasonRuntime } from './runtime'
import { fetchLiveSeasonPilot, liveSeasonPilotOrigin } from './pilotTransport'
import LiveVipGate from '../../vip/LiveVipGate'
import { usePlayerSafety } from '../../safety/usePlayerSafety'
import { openSocialPanel } from '../../social/socialSlice'
import LiveSeasonActivation from './LiveSeasonActivation'
import LiveReplyReport from './LiveReplyReport'
import './LiveSeason.css'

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
  ref,
}: {
  target?: Player | null
  preferredAllianceId?: string | null
  ref?: Ref<HTMLElement>
}) {
  const appStore = useStore<RootState>()
  const game = useAppSelector((state) => state.game)
  const social = useAppSelector((state) => state.social)
  const complete = useAppSelector((state) => state.finale?.isComplete === true)
  const { language } = useI18n()
  const bg = language.startsWith('bg')
  const id = useId()
  const client = useLiveSeasonClient()
  const safety = usePlayerSafety()
  const profileId = useAppSelector((state) =>
    state.profiles?.isGuest ? null : (state.profiles?.activeProfileId ?? null)
  )
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [threadSelections, setThreadSelections] = useState<Record<string, string>>({})
  const [speakerSelections, setSpeakerSelections] = useState<Record<string, string>>({})
  const [threadNotice, setThreadNotice] = useState<{ key: string; text: string } | null>(null)
  const [pausePrompt, setPausePrompt] = useState<{ key: string; actor: string } | null>(null)
  const [checkingReply, setCheckingReply] = useState(false)
  const [folded, setFolded] = useState(false)
  const [presentingTurn, setPresentingTurn] = useState<{
    key: string
    requestId: string
    text: string
  } | null>(null)
  const log = useRef<HTMLDivElement>(null)
  const lastTouch = useRef<{
    thread: string
    messageId: string
    at: number
    x: number
    y: number
  } | null>(null)
  const human = game.players.find((player) => player.isUser)
  const activeGroups = Object.values(social?.reality?.alliances ?? {}).filter(
    (alliance) =>
      human &&
      isCurrentAlliance(alliance) &&
      allianceKind(alliance) === 'GROUP' &&
      alliance.memberIds.includes(human.id) &&
      alliance.memberIds.some((memberId) =>
        Boolean(getLiveAllianceScope({ game, social }, alliance.id, memberId))
      )
  )
  const privateKey = `${game.gameId}:${privateTarget?.id ?? ''}`
  const threadSelectionKey = `${privateKey}:${preferredAllianceId ?? ''}`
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
  const session = client.session?.seasonId === game.gameId ? client.session : null
  const fallbackReason = liveSeasonFallbackReason(client, game.gameId, game.week)
  const liveVipRequired = fallbackReason === 'vip_required'
  const collapseHistory = Boolean(fallbackReason && !liveVipRequired)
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
    .filter((message) => message.role === 'assistant' && message.source === 'ai')
    .at(-1)?.targetId
  const nextSpeaker =
    activeMembers[
      (activeMembers.findIndex((member) => member.id === lastSpeakerId) + 1) %
        Math.max(1, activeMembers.length)
    ]
  const target = selectedAlliance
    ? (activeMembers.find((member) => member.id === speakerSelections[speakerKey]) ?? nextSpeaker)
    : privateTarget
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
  const key = selectedAlliance ? `${game.gameId}:alliance:${selectedAlliance.id}` : privateKey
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
    phaseOpen &&
    !fallbackReason &&
    !waiting &&
    !client.pending &&
    session?.available
  )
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
  const latestId = thinking?.requestId ?? visibleMessages.at(-1)?.id
  const latestText = thinking?.text ?? visibleMessages.at(-1)?.text
  const serviceReason =
    client.error === 'conversation_move_unavailable'
      ? null
      : (client.error ?? (session?.reason === 'chat_in_flight' ? session.reason : null))

  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight
  }, [
    folded,
    latestId,
    latestText,
    target?.id,
    selectedAlliance?.id,
    thinking?.requestId,
    pausedActor,
  ])

  async function send() {
    if (
      !canSend ||
      !draft.trim() ||
      !target ||
      !canConverse(appStore.getState(), target.id, selectedAlliance?.id)
    )
      return
    const state = appStore.getState()
    const context = buildLiveSeasonContext(state, target.id, draft, selectedAlliance?.id)
    if (!context || !isLiveSeasonChatPhase(context.phase)) return
    const requestId = crypto.randomUUID()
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
      if (
        context.alliance &&
        !getLiveAllianceScope(appStore.getState(), context.alliance.id, target.id)
      ) {
        const receipt = appStore
          .getState()
          .game.liveSeason?.conversationEntries?.find((entry) => entry.requestId === requestId)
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
        onOpenAccount={() =>
          appStore.dispatch(openSocialPanel({ targetId: privateTarget.id, actionId: 'live_chat' }))
        }
        onRetry={() => void liveSeasonClient.refresh()}
      />
    )
  }

  const limit = session?.limit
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
          <span className="live-season-chat__mode">LIVE</span>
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
              level={limit.remainingReplies / Math.max(1, limit.dailyReplies)}
              bg={bg}
            />
            {totalPower < LOW_LIVE_POWER && (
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
                  : fallbackReason && liveSeasonPlayerNotice(fallbackReason, bg)}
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
              <label htmlFor={`${id}-thread`}>{bg ? 'Разговор' : 'Conversation'}</label>
              <select
                id={`${id}-thread`}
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
            </div>
          )}
          {threadNotice?.key === key && (
            <p className="live-season-chat__notice" role="status">
              <strong>{hostName}</strong> {threadNotice.text}
            </p>
          )}
          {selectedAlliance && (
            <div className="live-season-chat__group-context">
              <p className="live-season-chat__notice">
                {bg ? 'Участници' : 'Members'}:{' '}
                {(selectedGroupScope?.memberIds ?? [])
                  .map((memberId) => {
                    const member = game.players.find((player) => player.id === memberId)
                    return member?.isUser ? (bg ? 'Ти' : 'You') : (member?.name ?? memberId)
                  })
                  .join(' · ')}
              </p>
              <label htmlFor={`${id}-speaker`}>
                {bg ? 'Кой да отговори?' : 'Who should reply?'}
              </label>
              <select
                id={`${id}-speaker`}
                value={
                  activeMembers.some((member) => member.id === speakerSelections[speakerKey])
                    ? speakerSelections[speakerKey]
                    : 'auto'
                }
                disabled={waiting || Boolean(client.pending)}
                onChange={(event) =>
                  setSpeakerSelections((previous) => ({
                    ...previous,
                    [speakerKey]: event.target.value,
                  }))
                }
              >
                <option value="auto">
                  {bg
                    ? `По ред · следва ${nextSpeaker?.name ?? ''}`
                    : `Take turns · next ${nextSpeaker?.name ?? ''}`}
                </option>
                {activeMembers.map((member) => (
                  <option key={member.id} value={member.id}>
                    {member.name}
                  </option>
                ))}
              </select>
            </div>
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
          >
            {visibleMessages.map((message) => {
              const actorName = game.players.find((player) => player.id === message.targetId)?.name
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
                      {message.role === 'user'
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
            sync={(proof, signal) =>
              fetchLiveSeasonPilot('/live-season/vip', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(proof),
                signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
              })
            }
            onVerified={() => void liveSeasonClient.refresh()}
          />
        )}
        {!fallbackReason && !phaseOpen && (
          <p className="live-season-chat__notice" role="status">
            <strong>{hostName}</strong> {liveSeasonReason('closed_window', bg)}
          </p>
        )}
        {!fallbackReason && serviceReason && serviceReason !== 'provider_result_unknown' && (
          <p className="live-season-chat__notice live-season-chat__error" role="alert">
            <strong>{hostName}</strong> {liveSeasonPlayerNotice(serviceReason, bg)}
          </p>
        )}
        {client.notice === 'reply_recovered' && (
          <p className="live-season-chat__notice" role="status">
            {liveSeasonReason(client.notice, bg)}
          </p>
        )}
        {!fallbackReason && (
          <form
            className="live-season-chat__form"
            onSubmit={(event) => {
              event.preventDefault()
              void send()
            }}
          >
            <textarea
              aria-label={bg ? 'Твоето съобщение' : 'Your message'}
              value={draft}
              rows={1}
              maxLength={LIVE_SEASON_TEST_POLICY.maxTextCharacters}
              disabled={!canSend}
              aria-describedby={showCharacterLimit ? `${id}-count` : undefined}
              placeholder={bg ? 'Напиши съобщение…' : 'Write a message…'}
              onChange={(event) =>
                setDrafts((previous) => ({ ...previous, [key]: event.target.value }))
              }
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
              disabled={!canSend || !draft.trim()}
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

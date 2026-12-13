import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { useStore } from 'react-redux'
import { useI18n } from '../../i18n'
import { useAppDispatch, useAppSelector } from '../../store/hooks'
import type { RootState } from '../../store/store'
import type { Player } from '../../types'
import { allianceProposalPrice } from '../../social/allianceManagementActions'
import {
  ALLIANCE_LIMITS,
  allianceKind,
  isCurrentAlliance,
} from '../../social/reality/allianceIdentity'
import { getSocialModuleAvailability } from '../../social/socialModuleAvailability'
import { liveSeasonClient, liveSeasonReason, useLiveSeasonClient } from './client'
import { buildLiveSeasonContext } from './context'
import { executeLiveConversationCommand, getLiveConversationChoices } from './commands'
import type { LiveConversationChoice } from './conversationTypes'
import { conversationTimeline } from './conversationTimeline'
import { getLiveAllianceScope } from './groupScope'
import { isLiveSeasonChatPhase, LIVE_SEASON_TEST_POLICY } from './protocol'
import { isLiveSeasonRuntime } from './runtime'
import LiveSeasonSettings from './LiveSeasonSettings'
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

function costLabel(cost: LiveConversationChoice['costs'], bg: boolean): string {
  if (!cost) return ''
  return (
    [
      cost.energy ? `${cost.energy} ${bg ? 'енергия' : 'energy'}` : '',
      cost.influence ? `${cost.influence} ${bg ? 'влияние' : 'influence'}` : '',
      cost.info ? `${cost.info} ${bg ? 'информация' : 'info'}` : '',
    ]
      .filter(Boolean)
      .join(' · ') || (bg ? 'Без разход' : 'No cost')
  )
}

const BULGARIAN_ACTIONS: Record<string, string> = {
  compliment: 'Направи комплимент',
  reassure: 'Дай увереност',
  whisper: 'Прошепни',
  share_personal_story: 'Сподели лична история',
  build_quiet_bond: 'Сближи се',
  apologize: 'Извини се',
  repair_bond: 'Поправи отношенията',
  ask_loh_target: 'Попитай за плана за номинации',
  ask_safety_plan: 'Попитай за плана за Safety',
  ask_why_nominated: 'Попитай защо те номинира',
  ask_nomination_advice: 'Поискай съвет за номинациите',
  ask_player_opinion: 'Попитай за мнение',
  pitch_target: 'Предложи мишена',
  suggest_replacement: 'Предложи заместваща номинация',
  ask_use_safety: 'Поискай използване на Safety',
  ask_hold_safety: 'Поискай да запази Safety',
  rally_votes_against: 'Потърси подкрепа срещу',
  warn_about_danger: 'Предупреди за опасност',
  warn_about_player: 'Предупреди за съквартирант',
  protect: 'Предложи защита',
  proposeAlliance: 'Предложи пакт',
  consult_alliance: 'Обсъди съюза',
  ride_or_die: 'Предложи близък съюз',
  share_intel: 'Сподели информация',
  trade_secrets: 'Размени тайни',
  break_alliance: 'Прекрати съюза',
}

export default function LiveSeasonConversation({
  target: privateTarget,
  advancedActionsOpen = false,
  onToggleAdvancedActions,
}: {
  target?: Player | null
  advancedActionsOpen?: boolean
  onToggleAdvancedActions?: () => void
}) {
  const appStore = useStore<RootState>()
  const dispatch = useAppDispatch()
  const game = useAppSelector((state) => state.game)
  const social = useAppSelector((state) => state.social)
  const complete = useAppSelector((state) => state.finale?.isComplete === true)
  const { language } = useI18n()
  const bg = language.startsWith('bg')
  const id = useId()
  const client = useLiveSeasonClient()
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [groupDrafts, setGroupDrafts] = useState<
    Record<string, { name: string; members: string[] }>
  >({})
  const [allianceNameDrafts, setAllianceNameDrafts] = useState<Record<string, string>>({})
  const [threadSelections, setThreadSelections] = useState<Record<string, string>>({})
  const [speakerSelections, setSpeakerSelections] = useState<Record<string, string>>({})
  const [commandBusy, setCommandBusy] = useState(false)
  const [selectedChoices, setSelectedChoices] = useState<Record<string, string>>({})
  const commandLock = useRef(false)
  const lastCommand = useRef({ key: '', at: 0 })
  const [actionError, setActionError] = useState<{ key: string; text: string } | null>(null)
  const [threadNotice, setThreadNotice] = useState<{ key: string; text: string } | null>(null)
  const log = useRef<HTMLDivElement>(null)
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
  const selectedAlliance = activeGroups.find(
    (alliance) => alliance.id === threadSelections[privateKey]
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
  const draft = drafts[key] ?? ''
  const groupDraft = groupDrafts[key] ?? { name: '', members: [] }
  const waiting = client.busy || client.loading || commandBusy
  const canAct = Boolean(targetActive && phaseOpen && !waiting && !client.pending)
  const canSend = canAct && Boolean(session?.available)
  const choices = useMemo(
    () =>
      target
        ? getLiveConversationChoices(
            { ...appStore.getState(), game, social },
            target.id,
            selectedAlliance?.id
          ).filter((choice) => {
            if (!selectedAlliance) return true
            const request = choice.intent.interactionId
              ? social.reality.allianceManagement.requests[choice.intent.interactionId]
              : undefined
            return (
              (choice.intent.kind === 'alliance' &&
                (choice.intent.allianceId === selectedAlliance.id ||
                  request?.allianceId === selectedAlliance.id)) ||
              (choice.intent.kind === 'social' &&
                choice.intent.actionId === 'consult_alliance' &&
                choice.intent.allianceId === selectedAlliance.id)
            )
          })
        : [],
    // The choices read both slices; a relationship, offer or resource update can change them.
    [appStore, target, game, social, selectedAlliance]
  )
  const foundChoice = choices.find(
    (choice) => choice.intent.kind === 'alliance' && choice.intent.actionId === 'found'
  )
  const offerChoices = choices.filter((choice) => Boolean(choice.intent.interactionId))
  const regularChoices = choices.filter(
    (choice) => !choice.intent.interactionId && choice !== foundChoice
  )
  const managementChoices = regularChoices.filter((choice) => choice.intent.kind === 'alliance')
  const actionGroups = [
    ...regularChoices
      .filter((choice) => choice.intent.kind !== 'alliance')
      .reduce((groups, choice) => {
        const groupId = `${choice.intent.kind}:${choice.intent.actionId ?? ''}`
        groups.set(groupId, [...(groups.get(groupId) ?? []), choice])
        return groups
      }, new Map<string, LiveConversationChoice[]>())
      .entries(),
  ]
  const managedAllianceIds = [
    ...new Set(managementChoices.map((choice) => choice.intent.allianceId)),
  ]
  const offerIds = [...new Set(offerChoices.map((choice) => choice.intent.interactionId!))]
  const groupCandidates = game.players.filter(
    (player) =>
      !player.isUser && player.id !== target?.id && !['evicted', 'jury'].includes(player.status)
  )
  const groupMembers = [
    target?.id,
    ...groupDraft.members.filter((member) =>
      groupCandidates.some((player) => player.id === member)
    ),
  ].filter((member): member is string => Boolean(member))
  const groupCosts = human
    ? allianceProposalPrice({
        type: 'PROPOSE',
        kind: 'FOUND',
        actorId: human.id,
        memberIds: [human.id, ...groupMembers],
      })
    : null
  const groupBalances = game.weekendInterlude?.active
    ? game.weekendInterlude.wallet
    : {
        energy: social?.energyBank?.[human?.id ?? ''] ?? 0,
        influence: social?.influenceBank?.[human?.id ?? ''] ?? 0,
        info: social?.infoBank?.[human?.id ?? ''] ?? 0,
      }
  const canAffordGroup = Boolean(
    groupCosts &&
    groupBalances.energy >= groupCosts.energy &&
    groupBalances.influence >= groupCosts.influence &&
    groupBalances.info >= groupCosts.info
  )
  const commitments = useMemo(() => {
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
  }, [human, target, social, game.players, bg])
  const latestId = messages.at(-1)?.id
  const latestText = messages.at(-1)?.text

  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight
  }, [latestId, latestText, target?.id, selectedAlliance?.id])

  useEffect(() => {
    // Explicit advanced actions always refer to the selected private recipient.
    if (selectedAlliance && advancedActionsOpen)
      setThreadSelections((previous) => ({ ...previous, [privateKey]: '' }))
  }, [selectedAlliance, advancedActionsOpen, privateKey])

  async function send() {
    if (
      !canSend ||
      !draft.trim() ||
      !target ||
      !canConverse(appStore.getState(), target.id, selectedAlliance?.id)
    )
      return
    const context = buildLiveSeasonContext(
      appStore.getState(),
      target.id,
      draft,
      selectedAlliance?.id
    )
    if (!context || !isLiveSeasonChatPhase(context.phase)) return
    try {
      await liveSeasonClient.send(context, draft)
      setDrafts((previous) => (previous[key] === draft ? { ...previous, [key]: '' } : previous))
    } catch {
      // Unknown requests keep their exact identity and the player's draft.
    }
  }

  async function choose(
    choice: LiveConversationChoice,
    intent = choice.intent,
    userText = choiceText(choice)
  ) {
    if (
      !canAct ||
      commandLock.current ||
      !target ||
      !canConverse(appStore.getState(), target.id, selectedAlliance?.id)
    )
      return
    const latest = getLiveConversationChoices(
      appStore.getState(),
      target.id,
      selectedAlliance?.id
    ).find((candidate) => candidate.id === choice.id)
    if (!latest || latest.disabled) {
      setActionError({
        key,
        text:
          latest?.reason ||
          (bg ? 'Това действие вече не е достъпно.' : 'This action is no longer available.'),
      })
      return
    }
    const clickKey = `${key}:${choice.id}:${JSON.stringify(intent)}`
    if (lastCommand.current.key === clickKey && Date.now() - lastCommand.current.at < 350) return
    lastCommand.current = { key: clickKey, at: Date.now() }
    commandLock.current = true
    setCommandBusy(true)
    setActionError(null)
    setThreadNotice(null)
    try {
      const state = appStore.getState()
      const current = state.game
      const groupContext = selectedAlliance
        ? buildLiveSeasonContext(state, target.id, userText, selectedAlliance.id)?.alliance
        : undefined
      if (selectedAlliance && !groupContext) return
      const result = await dispatch(
        executeLiveConversationCommand({
          requestId: crypto.randomUUID(),
          seasonId: current.gameId,
          targetId: target.id,
          day: current.week,
          phase: current.phase,
          source: 'guided',
          userText,
          intent,
          ...(groupContext
            ? { allianceId: groupContext.id, audienceIds: groupContext.memberIds }
            : {}),
        })
      )
      if (groupContext) {
        const latestState = appStore.getState()
        const currentAlliance = latestState.social.reality.alliances[groupContext.id]
        const playerId = latestState.game.players.find((player) => player.isUser)?.id
        if (
          !isCurrentAlliance(currentAlliance) ||
          !playerId ||
          !currentAlliance.memberIds.includes(playerId)
        )
          setThreadNotice({ key: privateKey, text: result.reply })
      }
    } catch {
      setActionError({
        key,
        text: bg
          ? 'Действието не се изпълни. Провери разговора и опитай отново.'
          : 'The action could not complete. Check the conversation and try again.',
      })
    } finally {
      commandLock.current = false
      setCommandBusy(false)
    }
  }

  function choiceText(choice: LiveConversationChoice): string {
    if (!bg) return choice.label
    const intent = choice.intent
    const subject = game.players.find((player) => player.id === intent.subjectId)?.name
    if (intent.kind === 'social') {
      const title = BULGARIAN_ACTIONS[intent.actionId ?? '']
      if (title) return `${title}${subject ? `: ${subject}` : ''}`
    }
    if (intent.kind === 'vote_commitment') return `Обещай вот срещу ${subject ?? ''}`
    if (intent.kind === 'investigate')
      return intent.actionId === 'check_report'
        ? 'Попитай за резултата'
        : `Помоли за разговор с ${subject ?? ''}`
    if (intent.kind === 'alliance') {
      const alliance = intent.allianceId
        ? social?.reality?.alliances?.[intent.allianceId]
        : undefined
      const allianceName = alliance?.name ?? 'съюза'
      const departure = intent.leaveAllianceId
        ? (social?.reality?.alliances?.[intent.leaveAllianceId]?.name ?? 'текущия съюз')
        : undefined
      const labels: Record<string, string> = {
        accept: departure ? `Приеми и напусни ${departure}` : 'Приеми предложението',
        decline: 'Откажи предложението',
        withdraw: 'Оттегли предложението',
        admit: `Покани ${subject ?? ''} в ${allianceName}`,
        leave: alliance?.kind === 'PACT' ? 'Прекрати личния пакт' : `Напусни ${allianceName}`,
        renew: `Поднови личния пакт с ${target?.name ?? ''}`,
        rename: `Преименувай ${allianceName}`,
        suggest_rename: `Предложи ново име за ${allianceName}`,
        keep_name: `Запази името ${allianceName}`,
        appoint: `Предложи ${subject ?? ''} за сълидер на ${allianceName}`,
        transfer: `Предай лидерството на ${subject ?? ''} в ${allianceName}`,
        clear_coleader: `Освободи сълидера на ${allianceName}`,
        remove: `Изключи ${subject ?? ''} от ${allianceName}`,
        suggest_remove: `Предложи изключване на ${subject ?? ''} от ${allianceName}`,
        dissolve: `Разпусни ${allianceName}`,
      }
      if (labels[intent.actionId ?? '']) return labels[intent.actionId!]
    }
    return (
      (
        {
          'Compare your plans': 'Сравнете плановете си',
          'Reassure them': 'Дай увереност',
          'End the check-in': 'Приключи разговора',
          'Set a boundary': 'Постави граница',
          'Ask what changed': 'Попитай какво се промени',
          Accept: 'Приеми',
          Decline: 'Откажи',
        } as Record<string, string>
      )[choice.label] ?? choice.label
    )
  }

  function renderChoice(choice: LiveConversationChoice) {
    const cost = costLabel(choice.costs, bg)
    if (
      choice.intent.kind === 'alliance' &&
      ['rename', 'suggest_rename'].includes(choice.intent.actionId ?? '')
    ) {
      const draftKey = `${key}:${choice.id}`
      const name =
        allianceNameDrafts[draftKey] ??
        social?.reality?.alliances?.[choice.intent.allianceId ?? '']?.name ??
        ''
      return (
        <div key={choice.id} className="live-season-chat__named-action">
          <label htmlFor={`${id}-${choice.id}-name`}>{choiceText(choice)}</label>
          <input
            id={`${id}-${choice.id}-name`}
            value={name}
            maxLength={28}
            disabled={!canAct || choice.disabled}
            onChange={(event) =>
              setAllianceNameDrafts((previous) => ({
                ...previous,
                [draftKey]: event.target.value,
              }))
            }
          />
          <button
            type="button"
            className="live-season-chat__choice"
            disabled={!canAct || choice.disabled || name.trim().length < 2}
            title={choice.reason}
            onClick={() =>
              void choose(
                choice,
                { ...choice.intent, name: name.trim() },
                `${choiceText(choice)}: “${name.trim()}”`
              )
            }
          >
            <span>{bg ? 'Изпрати името' : 'Submit name'}</span>
            {cost && <small>{cost}</small>}
            {choice.disabled && choice.reason && <small>{choice.reason}</small>}
          </button>
        </div>
      )
    }
    return (
      <button
        key={choice.id}
        type="button"
        className="live-season-chat__choice"
        disabled={!canAct || choice.disabled}
        onClick={() => void choose(choice)}
        title={choice.reason}
      >
        <span>{choiceText(choice)}</span>
        {cost && <small>{cost}</small>}
        {choice.disabled && choice.reason && <small>{choice.reason}</small>}
      </button>
    )
  }

  function renderActionGroup([groupId, group]: [string, LiveConversationChoice[]]) {
    if (group.length === 1) return renderChoice(group[0])
    const selected =
      group.find((choice) => choice.id === selectedChoices[`${key}:${groupId}`]) ??
      group.find((choice) => !choice.disabled) ??
      group[0]
    const groupLabel =
      selected.intent.kind === 'vote_commitment'
        ? bg
          ? 'Обещай вот срещу…'
          : 'Promise a vote against…'
        : selected.intent.kind === 'investigate'
          ? bg
            ? 'Помоли за разговор с…'
            : 'Ask them to speak to…'
          : choiceText(selected).split(':')[0]
    return (
      <div key={groupId} className="live-season-chat__subject-action">
        <label htmlFor={`${id}-${groupId}`}>{groupLabel}</label>
        <select
          id={`${id}-${groupId}`}
          value={selected.id}
          disabled={!canAct}
          onChange={(event) =>
            setSelectedChoices((previous) => ({
              ...previous,
              [`${key}:${groupId}`]: event.target.value,
            }))
          }
        >
          {group.map((choice) => (
            <option key={choice.id} value={choice.id}>
              {choice.intent.kind === 'alliance'
                ? choiceText(choice)
                : (game.players.find((player) => player.id === choice.intent.subjectId)?.name ??
                  choice.label)}
            </option>
          ))}
        </select>
        {renderChoice(selected)}
      </div>
    )
  }

  if (!isLiveSeasonRuntime || game.liveSeason?.enabled !== true) return null

  return (
    <section className="live-season-chat" aria-labelledby={`${id}-title`}>
      {activeGroups.length > 0 && (
        <div className="live-season-chat__scope">
          <label htmlFor={`${id}-thread`}>{bg ? 'Разговор' : 'Conversation'}</label>
          <select
            id={`${id}-thread`}
            value={selectedAlliance?.id ?? ''}
            onChange={(event) => {
              const allianceId = event.target.value
              if (allianceId && advancedActionsOpen) onToggleAdvancedActions?.()
              setThreadNotice(null)
              setThreadSelections((previous) => ({ ...previous, [privateKey]: allianceId }))
            }}
          >
            <option value="">
              {privateTarget
                ? bg
                  ? `Лично · ${privateTarget.name}`
                  : `Private · ${privateTarget.name}`
                : bg
                  ? 'Личен разговор'
                  : 'Private conversation'}
            </option>
            {activeGroups.map((alliance) => (
              <option key={alliance.id} value={alliance.id}>
                {bg ? 'Съюз' : 'Alliance'} · {alliance.name || (bg ? 'Без име' : 'Unnamed')}
              </option>
            ))}
          </select>
        </div>
      )}
      <header className="live-season-chat__heading">
        <div>
          <span className="live-season-chat__mode">
            LIVE{session?.available ? '' : ` · ${bg ? 'С избори' : 'Guided'}`}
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
        {session && (
          <div className="live-season-chat__quota" aria-live="polite">
            <span>{bg ? 'Оставащи AI отговори за деня' : 'AI replies left today'}</span>
            <span>
              {session.limit.remainingReplies}/{session.limit.dailyReplies}{' '}
              {bg ? `за Ден ${game.week}` : `for Day ${game.week}`}
            </span>
            <span>
              {Math.max(0, session.limit.seasonRequestLimit - session.limit.seasonRequests)}{' '}
              {bg ? 'AI заявки остават за сезона' : 'AI requests left this season'}
            </span>
          </div>
        )}
      </header>
      {threadNotice?.key === privateKey && (
        <p className="live-season-chat__notice" role="status">
          {threadNotice.text}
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
          <label htmlFor={`${id}-speaker`}>{bg ? 'Кой да отговори?' : 'Who should reply?'}</label>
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
          <p className="live-season-chat__notice">
            {bg
              ? 'Един съквартирант отговаря на съобщение. Разговорът използва същите дневни и сезонни AI лимити.'
              : 'One housemate replies per message. This conversation uses the same daily and season AI limits.'}
          </p>
        </div>
      )}
      <div
        className="live-season-chat__log"
        ref={log}
        role="log"
        aria-label={bg ? 'История на разговора' : 'Conversation history'}
        aria-live="polite"
        aria-relevant="additions text"
        tabIndex={0}
      >
        {messages.length === 0 && (
          <p className="live-season-chat__empty">
            {target
              ? bg
                ? `Какво искаш да кажеш на ${selectedAlliance?.name || target.name}?`
                : `What would you like to say to ${selectedAlliance?.name || target.name}?`
              : bg
                ? 'Избери портрет от списъка по-горе.'
                : 'Choose a portrait from the roster above.'}
          </p>
        )}
        {messages.map((message) => (
          <article
            key={message.id}
            className={`live-season-chat__message live-season-chat__message--${message.role}`}
          >
            <header>
              <span>
                {message.role === 'user'
                  ? bg
                    ? 'Ти'
                    : 'You'
                  : (game.players.find((player) => player.id === message.targetId)?.name ??
                    target?.name)}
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
                {message.role === 'assistant' && message.status === 'pending'
                  ? bg
                    ? ' · в изчакване'
                    : ' · pending'
                  : message.role === 'assistant' && message.status === 'stale'
                    ? bg
                      ? ' · ситуацията е променена'
                      : ' · situation changed'
                    : ''}
              </small>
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
          </article>
        ))}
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

      {!phaseOpen ? (
        <p className="live-season-chat__notice" role="status">
          {liveSeasonReason('closed_window', bg)}
        </p>
      ) : !session?.available && !waiting ? (
        <div className="live-season-chat__fallback" role="status">
          <p className="live-season-chat__notice">
            <strong>
              {bg
                ? 'Продължи разговора с изборите по-долу.'
                : 'Continue with the conversation choices below.'}
            </strong>
          </p>
          <p className="live-season-chat__notice">
            {liveSeasonReason(client.error ?? session?.reason ?? 'server_unavailable', bg)}
          </p>
          <button type="button" onClick={() => void liveSeasonClient.refresh()}>
            {bg ? 'Провери AI отново' : 'Check AI again'}
          </button>
        </div>
      ) : null}
      {client.error && session?.available && (
        <p className="live-season-chat__notice live-season-chat__error" role="alert">
          {liveSeasonReason(client.error, bg)}
        </p>
      )}
      {client.pending && !client.busy && (
        <button
          type="button"
          disabled={!session || client.loading}
          onClick={() => void liveSeasonClient.retry().catch(() => undefined)}
        >
          {bg ? 'Провери същата заявка' : 'Check the same request'}
        </button>
      )}
      <form
        className="live-season-chat__form"
        onSubmit={(event) => {
          event.preventDefault()
          void send()
        }}
      >
        <label htmlFor={`${id}-message`}>{bg ? 'Твоето съобщение' : 'Your message'}</label>
        <textarea
          id={`${id}-message`}
          value={draft}
          rows={2}
          maxLength={LIVE_SEASON_TEST_POLICY.maxTextCharacters}
          disabled={!canSend}
          aria-describedby={`${id}-count`}
          placeholder={bg ? 'Пиши свободно…' : 'Say what is on your mind…'}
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
        <div className="live-season-chat__controls">
          <span className="live-season-chat__count" id={`${id}-count`}>
            {draft.length}/{LIVE_SEASON_TEST_POLICY.maxTextCharacters}
          </span>
          <button type="submit" disabled={!canSend || !draft.trim()} aria-busy={client.busy}>
            {client.busy ? (bg ? 'Изчакване…' : 'Waiting…') : bg ? 'Изпрати' : 'Send'}
          </button>
        </div>
      </form>
      <p className="live-season-chat__notice">
        {bg
          ? 'Договорките и действията се записват тук. Обещанието може да бъде спазено или нарушено по-късно.'
          : 'Agreements and actions are recorded here. A promise can be kept or broken later.'}
      </p>

      {target && (
        <section
          className="live-season-chat__actions"
          aria-label={bg ? 'Действия в разговора' : 'Conversation actions'}
        >
          {offerIds.map((offerId) => {
            const incoming = social?.incomingInteractions?.find(
              (interaction) =>
                interaction.id === offerId &&
                interaction.fromId === target.id &&
                !interaction.resolved
            )
            const allianceOffer = social?.reality?.allianceManagement?.requests?.[offerId]
            const offerText =
              incoming?.text ??
              (allianceOffer
                ? `${allianceOffer.kind === 'PACT' ? (bg ? 'Личен пакт' : 'Personal pact') : allianceOffer.name || (bg ? 'Предложение за съюз' : 'Alliance proposal')}: ${allianceOffer.memberIds.map((member) => game.players.find((player) => player.id === member)?.name ?? member).join(', ')}`
                : undefined)
            return (
              <div key={offerId} className="live-season-chat__offer">
                {offerText && <p>{offerText}</p>}
                <div
                  className="live-season-chat__choices"
                  role="group"
                  aria-label={offerText || (bg ? 'Отговор на предложение' : 'Respond to offer')}
                >
                  {offerChoices
                    .filter((choice) => choice.intent.interactionId === offerId)
                    .map(renderChoice)}
                </div>
              </div>
            )
          })}
          {actionGroups.length > 0 && (
            <details className="live-season-chat__guided" open={!session?.available}>
              <summary>
                {bg ? 'Избери действие в разговора' : 'Choose a conversation action'}
              </summary>
              <div
                className="live-season-chat__choices"
                role="group"
                aria-label={bg ? 'Какво искаш да направиш?' : 'What would you like to do?'}
              >
                {actionGroups.map(renderActionGroup)}
              </div>
            </details>
          )}
          {managementChoices.length > 0 && (
            <details className="live-season-chat__management" open={!session?.available}>
              <summary>{bg ? 'Управление на съюзите' : 'Manage alliances'}</summary>
              {managedAllianceIds.map((allianceId) => {
                const alliance = allianceId ? social?.reality?.alliances?.[allianceId] : undefined
                const allianceChoices = managementChoices.filter(
                  (choice) => choice.intent.allianceId === allianceId
                )
                const groups = [
                  ...allianceChoices
                    .reduce((result, choice) => {
                      const groupId = `alliance:${allianceId ?? 'pending'}:${choice.intent.actionId ?? ''}`
                      result.set(groupId, [...(result.get(groupId) ?? []), choice])
                      return result
                    }, new Map<string, LiveConversationChoice[]>())
                    .entries(),
                ]
                return (
                  <section key={allianceId ?? 'pending'} className="live-season-chat__alliance">
                    <h4>
                      {alliance?.name ||
                        (alliance?.kind === 'PACT'
                          ? bg
                            ? 'Личен пакт'
                            : 'Personal pact'
                          : bg
                            ? 'Съюз'
                            : 'Alliance')}
                    </h4>
                    {alliance && (
                      <p className="live-season-chat__notice">
                        {alliance.memberIds
                          .map((memberId) => {
                            const member = game.players.find((player) => player.id === memberId)
                            const role =
                              memberId === alliance.leaderId
                                ? bg
                                  ? 'лидер'
                                  : 'leader'
                                : memberId === alliance.coLeaderId
                                  ? bg
                                    ? 'сълидер'
                                    : 'co-leader'
                                  : ''
                            return `${member?.isUser ? (bg ? 'Ти' : 'You') : (member?.name ?? memberId)}${role ? ` (${role})` : ''}`
                          })
                          .join(' · ')}
                      </p>
                    )}
                    <div
                      className="live-season-chat__choices"
                      role="group"
                      aria-label={
                        alliance?.name || (bg ? 'Управление на съюза' : 'Alliance management')
                      }
                    >
                      {groups.map(renderActionGroup)}
                    </div>
                  </section>
                )
              })}
            </details>
          )}
          {foundChoice && (
            <details className="live-season-chat__group">
              <summary>{bg ? 'Предложи групов съюз' : 'Propose a group alliance'}</summary>
              <label htmlFor={`${id}-group-name`}>{bg ? 'Име на съюза' : 'Alliance name'}</label>
              <input
                id={`${id}-group-name`}
                value={groupDraft.name}
                maxLength={28}
                disabled={!canAct || foundChoice.disabled}
                onChange={(event) =>
                  setGroupDrafts((previous) => ({
                    ...previous,
                    [key]: { ...groupDraft, name: event.target.value },
                  }))
                }
              />
              <fieldset disabled={!canAct || foundChoice.disabled}>
                <legend>
                  {bg ? `Заедно с теб и ${target.name}` : `Alongside you and ${target.name}`}
                </legend>
                <div className="live-season-chat__members">
                  {groupCandidates.map((player) => (
                    <label key={player.id}>
                      <input
                        type="checkbox"
                        checked={groupMembers.includes(player.id)}
                        disabled={
                          !groupMembers.includes(player.id) &&
                          groupMembers.length >= ALLIANCE_LIMITS.groupMembers - 1
                        }
                        onChange={(event) =>
                          setGroupDrafts((previous) => ({
                            ...previous,
                            [key]: {
                              ...groupDraft,
                              members: event.target.checked
                                ? [...groupDraft.members, player.id]
                                : groupDraft.members.filter((member) => member !== player.id),
                            },
                          }))
                        }
                      />
                      <span>{player.name}</span>
                    </label>
                  ))}
                </div>
              </fieldset>
              <p className="live-season-chat__notice">
                {bg
                  ? 'Избери поне още един съквартирант. Всеки трябва да приеме.'
                  : 'Choose at least one more housemate. Each member must agree.'}
              </p>
              <button
                type="button"
                disabled={
                  !canAct ||
                  foundChoice.disabled ||
                  groupMembers.length < 2 ||
                  groupDraft.name.trim().length < 2 ||
                  !canAffordGroup
                }
                onClick={() =>
                  void choose(
                    foundChoice,
                    {
                      kind: 'alliance',
                      actionId: 'found',
                      participantIds: groupMembers,
                      ...(groupDraft.name.trim() ? { name: groupDraft.name.trim() } : {}),
                    },
                    `${bg ? 'Предложи съюз' : 'Propose alliance'} “${groupDraft.name.trim()}”: ${groupMembers.map((member) => game.players.find((player) => player.id === member)?.name ?? member).join(', ')}`
                  )
                }
              >
                {bg ? 'Изпрати предложението' : 'Send proposal'}
                {groupCosts && <small>{costLabel(groupCosts, bg)}</small>}
              </button>
              {foundChoice.disabled && foundChoice.reason && (
                <p className="live-season-chat__notice">{foundChoice.reason}</p>
              )}
              {!canAffordGroup && !foundChoice.disabled && (
                <p className="live-season-chat__notice">
                  {bg
                    ? 'Нямаш достатъчно социални ресурси за това предложение.'
                    : 'You do not have enough social resources for this proposal.'}
                </p>
              )}
            </details>
          )}
          {actionError?.key === key && (
            <p className="live-season-chat__error" role="alert">
              {actionError.text}
            </p>
          )}
          {commandBusy && (
            <p className="live-season-chat__notice" role="status">
              {bg ? 'Изпълнява се…' : 'Resolving…'}
            </p>
          )}
        </section>
      )}
      {onToggleAdvancedActions && !selectedAlliance && (
        <button
          type="button"
          className="live-season-chat__quiet"
          aria-expanded={advancedActionsOpen}
          onClick={onToggleAdvancedActions}
        >
          {advancedActionsOpen
            ? bg
              ? 'Скрий допълнителните действия'
              : 'Hide advanced game actions'
            : bg
              ? 'Допълнителни игрови действия'
              : 'Advanced game actions'}
        </button>
      )}
      <details className="live-season-chat__settings">
        <summary>{bg ? 'Настройки за AI и лимити' : 'AI settings and limits'}</summary>
        <LiveSeasonSettings />
      </details>
    </section>
  )
}

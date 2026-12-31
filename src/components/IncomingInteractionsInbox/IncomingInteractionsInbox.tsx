import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useAppDispatch, useAppSelector } from '../../store/hooks'
import { selectLiveChatConsent } from '../../store/profilesSlice'
import {
  closeIncomingInbox,
  markIncomingInteractionRead,
  selectDramaNetwork,
  selectIncomingInboxOpen,
  selectIncomingInteractions,
  selectSocialCommitments,
} from '../../social/socialSlice'
import { getIncomingInteractionPriority } from '../../social/incomingInteractionScheduler'
import { getIncomingInteractionTypeLabel } from '../../social/incomingInteractions'
import { useI18n } from '../../i18n/I18nContext'
import { houseWelcomeCopy } from '../../screens/GameScreen/houseWelcomeScript'
import { answerHouseWelcomePact } from '../../social/houseWelcomePact'
import { executeAllianceManagementCommand } from '../../social/allianceManagementActions'
import {
  allianceRequestDecisionActors,
  canSeeAllianceRequest,
  isPendingAllianceRequest,
} from '../../social/reality/allianceManagement'
import {
  ALLIANCE_LIMITS,
  allianceKind,
  currentAllianceCounts,
  isCurrentAlliance,
} from '../../social/reality/allianceIdentity'
import type { RealityAllianceRequest } from '../../social/reality/types'
import {
  getIncomingInteractionResponseLabel,
  getIncomingInteractionResponseOptions,
  getIncomingInteractionTone,
  orderIncomingInteractionResponseOptions,
} from '../../social/incomingInteractionPresentation'
import GameBackButton from '../ui/GameBackButton/GameBackButton'
import {
  getIncomingSocialModuleAvailability,
  logBlockedSocialModuleOpen,
} from '../../social/socialModuleAvailability'
import {
  getSocialCommitmentDueCopy,
  getSocialCommitmentLabel,
  getSocialCredibility,
} from '../../social/socialCommitments'
import { getEffectiveSocialMode, getInteractionSocialMode } from '../../social/socialMode'
import { getSafetyConsultationScenario } from '../../social/incomingSafetyConsultationChoice'
import { getIncomingReactionForDisplay, isIncomingIntelLead } from '../../social/incomingIntelLead'
import {
  getIncomingInteractionResponsePolicy,
  type IncomingInteractionResponsePolicy,
} from '../../social/socialRuntimeConfig'
import {
  isCurrentIncomingConversation,
  isPendingLiveInboxInteraction,
  isRequiredIncomingDecision,
  selectRequiredIncomingDecision,
} from '../../social/incomingDecisions'
import type {
  DramaBelief,
  IncomingInteraction,
  IncomingInteractionPriority,
  IncomingInteractionResponseAction,
  RelationshipsMap,
  SocialCommitment,
  SocialMemoryMap,
} from '../../social/types'
import type { GameState, Player } from '../../types'
import {
  formatIncomingDeadline,
  formatIncomingDecisionDeadline,
  isIncomingInteractionUrgent,
} from '../../social/incomingInteractionDeadline'
import PlayerAvatar from '../PlayerAvatar/PlayerAvatar'
import HubmateChoiceChip from '../SocialPanelV2/HubmateChoiceChip'
import ContextualGuidePrompt from '../../onboarding/ContextualGuidePrompt'
import {
  hasSeenContextualGuide,
  markContextualGuideSeen,
} from '../../onboarding/contextualGuidePreference'
import IncomingInteractionIcon from './IncomingInteractionIcon'
import { isLiveSeasonRuntime } from '../../live/season/runtime'
import { isLiveSeasonChatPhase } from '../../live/season/protocol'
import { liveIncomingEntryId } from '../../live/season/conversationState'
import {
  finishLiveIncoming,
  finishLiveInitiative,
  incomingConversationText,
  recordLiveIncomingOpener,
  replyToLiveIncoming,
  selectLiveInitiative,
  type LiveIncomingThread,
} from '../../live/season/incoming'
import { liveSeasonFallbackReason, useLiveSeasonClient } from '../../live/season/client'
import LiveSeasonConversation from '../../live/season/LiveSeasonConversation'
import { usesLiveChatConsent } from '../../live/season/chatConsentRuntime'
import { getLiveAllianceScope } from '../../live/season/groupScope'
import './IncomingInteractionsInbox.css'

function formatResponseLabel(interaction: IncomingInteraction): string {
  if (interaction.resolvedLabel) return `Resolved · ${interaction.resolvedLabel}`
  if (!interaction.resolvedWith) return 'Resolved'
  return `Resolved · ${getIncomingInteractionResponseLabel(
    interaction.type,
    interaction.resolvedWith
  )}`
}

function getVisibleOutcomeText(interaction: IncomingInteraction): string | undefined {
  if (interaction.receipt) return interaction.receipt.text
  const outcomeText = interaction.outcomeText?.trim()
  if (!outcomeText) return undefined
  if (!interaction.reactionText) return outcomeText

  // When authored dialogue is present, only keep a second line for a concrete
  // game-state consequence. Keywords like "vote" or "plan" also appear in
  // paraphrases of what the houseguest just said, which creates a long double
  // response without adding useful information.
  return /\b(?:is now active|is now live|was formed|was recorded|remains open|stays open|made a promise|unconfirmed lead|remains unconfirmed|no (?:shared|alliance) plan was locked|target was not agreed|alliance remains intact|offer closes? day|will close on day)\b/i.test(
    outcomeText
  )
    ? outcomeText
    : undefined
}

function relationshipContextLabel(interaction: IncomingInteraction): string | null {
  const intent = interaction.payload?.relationshipIntent
  if (typeof intent !== 'string') return null
  return (
    {
      CONNECT: 'Getting to know you',
      DEEPEN_BOND: 'Following up',
      RECRUIT: 'Looking for a real partnership',
      MAINTAIN_COMMITMENT: 'Checking your commitment',
      CONFIDE: 'A personal conversation',
      EXPLORE_ROMANCE: 'A personal conversation',
      MAINTAIN_ROMANCE: 'A relationship moment',
      SEEK_REASSURANCE: 'Following up',
      REPAIR: 'Trying to repair things',
      CONFRONT: 'An unresolved moment',
    }[intent] ?? 'Following up'
  )
}

function getExpiryLabel(
  interaction: IncomingInteraction,
  currentWeek: number,
  currentPhase: string,
  policy: IncomingInteractionResponsePolicy
): string | null {
  if (interaction.resolved || policy !== 'required') return null
  if (interaction.type === 'alliance_proposal') return formatIncomingDecisionDeadline(interaction)
  if (!isIncomingInteractionUrgent(interaction, { day: currentWeek, phase: currentPhase }))
    return null
  return formatIncomingDeadline(interaction)
}

function getHouseRead(
  beliefs: readonly DramaBelief[],
  humanId: string
): { label: string; explanation: string } {
  const relevant = beliefs.filter(
    (belief) => belief.subjectId === humanId && belief.holderId !== humanId
  )
  if (relevant.length === 0) {
    return {
      label: 'Still forming',
      explanation: 'The Hub has not settled on a clear read of you yet.',
    }
  }
  const weight = relevant.reduce((sum, belief) => sum + belief.confidence, 0) || 1
  const sentiment =
    relevant.reduce((sum, belief) => sum + belief.sentiment * belief.confidence, 0) / weight

  if (sentiment >= 0.28) {
    return {
      label: 'Mostly positive',
      explanation: 'The strongest current beliefs about you lean loyal or dependable.',
    }
  }
  if (sentiment <= -0.28) {
    return {
      label: 'Under suspicion',
      explanation:
        'Recent choices, rumours or broken expectations are making the Hub more cautious around you.',
    }
  }
  return {
    label: 'Mixed',
    explanation: 'Different hubmates currently read your game in different ways.',
  }
}

function formatResolutionReason(reason?: string): string {
  switch (reason) {
    case 'protected_at_nominations':
      return 'You kept them off the block.'
    case 'nominated_after_promise':
      return 'They were nominated after you promised protection.'
    case 'saved_with_safety':
    case 'protected_by_multi_save':
      return 'You used Safety to protect them.'
    case 'declined_to_use_safety':
      return 'You chose not to use Safety.'
    case 'saved_someone_else':
      return 'You used Safety on somebody else.'
    case 'voted_to_keep':
    case 'double_vote_kept_them_safe':
      return 'Your vote matched the promise.'
    case 'voted_against_promise':
    case 'double_vote_targeted_them':
      return 'Your vote went against the promise.'
    case 'decision_window_passed':
      return 'The decision window closed without a valid test.'
    default:
      return reason
        ? reason.replaceAll('_', ' ')
        : 'The promise was judged by a later game decision.'
  }
}

function allianceDecisionTitle(
  request: RealityAllianceRequest,
  allianceName: string,
  proposerName: string,
  candidateName: string
): string {
  switch (request.kind) {
    case 'ADMIT':
      return request.status === 'VOTING'
        ? `Vote on inviting ${candidateName} to ${allianceName}`
        : `${proposerName} invited you to join ${allianceName}`
    case 'FOUND':
      return `${proposerName} proposed a new group`
    case 'PACT':
      return `${proposerName} proposed a personal pact`
    case 'APPOINT':
      return `${proposerName} offered you co-leader in ${allianceName}`
    case 'TRANSFER':
      return `${proposerName} offered you leadership of ${allianceName}`
    case 'REMOVE_SUGGESTION':
      return `Vote on removing ${candidateName} from ${allianceName}`
    case 'RENAME_SUGGESTION':
      return `${proposerName} suggested renaming ${allianceName}`
  }
}

function allianceDecisionCopy(
  request: RealityAllianceRequest,
  allianceName: string,
  roster: string,
  candidateName: string
): string {
  switch (request.kind) {
    case 'ADMIT':
      return request.status === 'VOTING'
        ? `The group is voting on admitting ${candidateName}. A member majority approves; the leader breaks a tie. If approved, ${candidateName} will get a separate invitation to accept.`
        : `The group approved your admission. Accept to join as a regular member. Current members: ${roster}.`
    case 'FOUND':
      return `Review the proposed founding roster: ${roster}. Every founder must agree before the group is formed.`
    case 'PACT':
      return 'Accept to create a one-to-one personal pact. This does not form a group.'
    case 'APPOINT':
      return `Accept to become co-leader of ${allianceName}.`
    case 'TRANSFER':
      return `Accept to take leadership of ${allianceName}; the current leader becomes a regular member.`
    case 'REMOVE_SUGGESTION':
      return `The officers are considering a request to remove ${candidateName} from ${allianceName}.`
    case 'RENAME_SUGGESTION':
      return `Suggested name: ${request.proposedName ?? 'Unnamed'}. Accept to rename the group; decline to keep its current name.`
  }
}

function allianceDecisionActionLabels(request: RealityAllianceRequest): [string, string] {
  if (request.status === 'VOTING') return ['Approve vote', 'Vote no']
  switch (request.kind) {
    case 'ADMIT':
      return ['Accept invitation', 'Decline invitation']
    case 'FOUND':
      return ['Agree to group', 'Decline proposal']
    case 'PACT':
      return ['Accept pact', 'Decline pact']
    case 'APPOINT':
      return ['Accept role', 'Decline role']
    case 'TRANSFER':
      return ['Accept leadership', 'Decline transfer']
    case 'REMOVE_SUGGESTION':
      return ['Approve removal', 'Decline suggestion']
    case 'RENAME_SUGGESTION':
      return ['Accept new name', 'Keep current name']
  }
}

interface InteractionItemProps {
  interaction: IncomingInteraction
  priority: IncomingInteractionPriority
  policy: IncomingInteractionResponsePolicy
  showActions: boolean
  needsAnswer: boolean
  focused: boolean
  playerById: Map<string, Player>
  currentWeek: number
  currentPhase: string
  onRead: (interactionId: string) => void
  onRespond: (
    interactionId: string,
    choiceId: string,
    label: string,
    action?: IncomingInteractionResponseAction
  ) => void
  game: GameState
  relationships: RelationshipsMap
  socialMemory: SocialMemoryMap
  humanId: string
  commitment?: SocialCommitment
  interactionDramaMode: boolean
  openConversation?: ReactNode
  ignoreConversation?: ReactNode
  keepUnreadUntilResponse?: boolean
}

function InteractionItem({
  interaction,
  priority,
  policy,
  showActions,
  needsAnswer,
  focused,
  playerById,
  currentWeek,
  currentPhase,
  onRead,
  onRespond,
  game,
  relationships,
  socialMemory,
  humanId,
  commitment,
  interactionDramaMode,
  openConversation,
  ignoreConversation,
  keepUnreadUntilResponse,
}: InteractionItemProps) {
  const itemRef = useRef<HTMLDivElement>(null)
  const [nominationChoiceId, setNominationChoiceId] = useState('')
  useEffect(() => {
    if (!focused) return
    const frame = window.requestAnimationFrame(() => {
      itemRef.current?.scrollIntoView?.({ block: 'nearest' })
      itemRef.current?.focus({ preventScroll: true })
    })
    return () => window.cancelAnimationFrame(frame)
  }, [focused])
  const fromPlayer = playerById.get(interaction.fromId)
  const fromName = fromPlayer?.name ?? interaction.fromId
  const safetyConsultation = getSafetyConsultationScenario(interaction)
  const typeLabel = safetyConsultation
    ? 'Safety consultation'
    : getIncomingInteractionTypeLabel(interaction.type)
  const safetyContextText =
    safetyConsultation === 'safety_holder_consults_loh'
      ? 'They are asking for your recommendation. The Safety decision is theirs.'
      : safetyConsultation === 'loh_consults_safety_holder'
        ? 'The LOH wants your plan. You make the Safety decision at the ceremony.'
        : undefined
  const privateIntel = isIncomingIntelLead(interaction)
  const relationshipContext = privateIntel ? null : relationshipContextLabel(interaction)
  const isUnread = !interaction.read && !interaction.resolved
  const markReadWhenVisible = isUnread && !keepUnreadUntilResponse
  const isUrgent =
    policy === 'required' &&
    isIncomingInteractionUrgent(interaction, { day: currentWeek, phase: currentPhase })
  const expiryLabel = getExpiryLabel(interaction, currentWeek, currentPhase, policy)
  const shouldShowActions = showActions && policy !== 'readOnly' && !interaction.resolved
  const reactionText = getIncomingReactionForDisplay(interaction, fromName)
  const outcomeText = reactionText && privateIntel ? undefined : getVisibleOutcomeText(interaction)

  useEffect(() => {
    // LIVE entries are marked read by an explicit open or reply.
    if (!markReadWhenVisible || !itemRef.current) return
    const element = itemRef.current
    if (typeof IntersectionObserver === 'undefined') {
      onRead(interaction.id)
      return
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting && entry.intersectionRatio >= 0.55)) {
          onRead(interaction.id)
          observer.disconnect()
        }
      },
      { threshold: [0.55] }
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [interaction.id, markReadWhenVisible, onRead])

  const tone = useMemo(
    () =>
      interactionDramaMode
        ? getIncomingInteractionTone({
            interaction,
            relationships,
            socialMemory,
            humanId,
            isUrgent,
          })
        : undefined,
    [interactionDramaMode, interaction, relationships, socialMemory, humanId, isUrgent]
  )

  const responseOptions = useMemo(
    () =>
      shouldShowActions
        ? orderIncomingInteractionResponseOptions(
            interaction,
            getIncomingInteractionResponseOptions(
              interaction.type,
              interaction,
              tone,
              interactionDramaMode,
              game
            )
          )
        : [],
    [shouldShowActions, interaction, tone, interactionDramaMode, game]
  )
  const nominationChoices = responseOptions.flatMap((option) => {
    if (!option.nominationTargetId) return []
    const player = playerById.get(option.nominationTargetId)
    return player ? [{ id: option.id, player }] : []
  })
  const selectedNominationChoice = nominationChoices.find(
    (option) => option.id === nominationChoiceId
  )
  const buttons = responseOptions.filter((option) => !option.nominationTargetId)
  const distinctReplies = ignoreConversation
    ? buttons.filter(
        (option) => option.action || !['dismiss', 'ignore'].includes(option.responseType)
      )
    : buttons
  const showAllReplies =
    !openConversation ||
    policy === 'required' ||
    nominationChoices.length > 0 ||
    distinctReplies.some((option) => option.createsCommitment || option.action)
  const quickReplies = showAllReplies
    ? distinctReplies
    : [...distinctReplies]
        .sort(
          (left, right) =>
            Number(left.responseType === 'negative') - Number(right.responseType === 'negative')
        )
        .slice(0, 2)

  const resolvedLabel = interaction.resolved
    ? formatResponseLabel(interaction)
    : isUnread
      ? openConversation
        ? null
        : 'New'
      : policy === 'readOnly'
        ? 'Update'
        : null

  return (
    <div
      ref={itemRef}
      tabIndex={focused ? -1 : undefined}
      data-interaction-id={interaction.id}
      data-reply-required={needsAnswer || undefined}
      className={`inbox-item inbox-item--priority-${priority} inbox-item--policy-${policy}${
        isUnread ? ' inbox-item--unread' : ''
      }${interaction.resolved ? ' inbox-item--resolved' : ''}${
        openConversation ? ' inbox-item--live' : ''
      }`}
      role="listitem"
    >
      <div className="inbox-item__header">
        {fromPlayer ? (
          <PlayerAvatar
            player={fromPlayer}
            size="sm"
            showRelationshipOutline={false}
            showEvictedStyle={false}
          />
        ) : (
          <span className="inbox-item__avatar-fallback" aria-label="Unknown hubmate">
            <IncomingInteractionIcon name="person" />
          </span>
        )}

        <div className="inbox-item__title">
          <div className="inbox-item__from-row">
            <span className="inbox-item__from">{fromName}</span>
            {needsAnswer && (
              <span className="inbox-item__priority inbox-item__priority--high">Important</span>
            )}
          </div>
          <div className="inbox-item__type-row">
            <span className="inbox-item__type-icon">
              <IncomingInteractionIcon name={interaction.type} />
            </span>
            <span className="inbox-item__type">{typeLabel}</span>
            {!openConversation && relationshipContext && (
              <span className="inbox-item__tone">{relationshipContext}</span>
            )}
            {interactionDramaMode && policy === 'required' && tone && (
              <span className="inbox-item__tone">{tone}</span>
            )}
            {expiryLabel && (
              <span
                className={`inbox-item__expiry${isUrgent ? ' inbox-item__expiry--urgent' : ''}`}
              >
                {expiryLabel}
              </span>
            )}
          </div>
        </div>

        {resolvedLabel && (
          <span className={`inbox-item__status${isUnread ? ' inbox-item__status--new' : ''}`}>
            {resolvedLabel}
          </span>
        )}
      </div>

      <p className="inbox-item__text">{interaction.text}</p>
      {shouldShowActions && safetyContextText && (
        <p className="inbox-item__choice-context">{safetyContextText}</p>
      )}

      {interaction.dialogue && (
        <div
          className="inbox-item__feedback"
          aria-label="Follow-up conversation"
          aria-live="polite"
        >
          <p className="inbox-item__question">You · {interaction.dialogue.label}</p>
          <p className="inbox-item__reaction">
            {fromName} replies: “{interaction.dialogue.reply}”
          </p>
        </div>
      )}

      {(reactionText || outcomeText) && (
        <div className="inbox-item__feedback" aria-label="Response">
          {reactionText && <p className="inbox-item__reaction">{reactionText}</p>}
          {outcomeText && <p className="inbox-item__outcome">{outcomeText}</p>}
        </div>
      )}

      {commitment && (
        <div className={`inbox-item__promise inbox-item__promise--${commitment.status}`}>
          <strong>
            {commitment.status === 'pending' ? 'Promise active' : `Promise ${commitment.status}`}
          </strong>
          <span>{getSocialCommitmentLabel(commitment.kind)}</span>
        </div>
      )}

      {shouldShowActions && (
        <>
          {nominationChoices.length > 0 && (
            <div className="inbox-item__nomination-choice">
              <div
                className="inbox-item__nomination-chips"
                role="group"
                aria-label="Hubmate to keep clear of"
              >
                {nominationChoices.map(({ id, player }, index) => {
                  const duplicateName = nominationChoices.some(
                    (choice) => choice.id !== id && choice.player.name === player.name
                  )
                  return (
                    <HubmateChoiceChip
                      key={id}
                      player={player}
                      selected={selectedNominationChoice?.id === id}
                      label={duplicateName ? `${player.name} (hubmate ${index + 1})` : undefined}
                      onClick={() =>
                        setNominationChoiceId((previous) => (previous === id ? '' : id))
                      }
                    />
                  )
                })}
              </div>
              <button
                type="button"
                className="inbox-action inbox-item__share-name"
                disabled={!selectedNominationChoice}
                onClick={() => {
                  if (selectedNominationChoice)
                    onRespond(
                      interaction.id,
                      selectedNominationChoice.id,
                      selectedNominationChoice.player.name
                    )
                }}
              >
                Share name
              </button>
            </div>
          )}
          <div
            className={
              openConversation
                ? 'inbox-item__actions inbox-item__actions--live'
                : safetyConsultation ||
                    buttons.length > 4 ||
                    buttons.some((option) => option.createsCommitment || option.label.length > 26)
                  ? 'inbox-item__actions inbox-item__actions--stacked'
                  : 'inbox-item__actions'
            }
          >
            {openConversation}
            {quickReplies.map((option) => (
              <button
                key={option.id}
                type="button"
                data-response-type={option.responseType}
                data-response-action={option.action}
                className={`inbox-action inbox-action--${option.style}`}
                onClick={() => onRespond(interaction.id, option.id, option.label, option.action)}
              >
                {option.label}
              </button>
            ))}
            {ignoreConversation}
          </div>
        </>
      )}
    </div>
  )
}

export default function IncomingInteractionsInbox() {
  const dispatch = useAppDispatch()
  const { language } = useI18n()
  const openingCopy =
    houseWelcomeCopy[language === 'bg-BG' ? 'bg' : language === 'fr-FR' ? 'fr' : 'en']
  const open = useAppSelector(selectIncomingInboxOpen)
  const focusId = useAppSelector((state) => state.social.incomingInboxFocusId)
  const required = useAppSelector((state) => (open ? selectRequiredIncomingDecision(state) : null))
  const compareWhileOpen = useCallback(
    (previous: unknown, next: unknown) => !open || previous === next,
    [open]
  )
  // Preserve the inbox and its resolved-conversation state while closed without
  // rerendering it for every background relationship or season update.
  const game = useAppSelector((state) => state.game, compareWhileOpen)
  const interactions = useAppSelector(selectIncomingInteractions)
  const allianceRequests = useAppSelector(
    (state) => state.social.reality.allianceManagement?.requests ?? {},
    compareWhileOpen
  )
  const reality = useAppSelector((state) => state.social.reality, compareWhileOpen)
  const relationships = useAppSelector(
    (state) => state.social?.relationships ?? {},
    compareWhileOpen
  )
  const socialMemory = useAppSelector((state) => state.social?.socialMemory ?? {}, compareWhileOpen)
  const commitments = useAppSelector(selectSocialCommitments)
  const dramaNetwork = useAppSelector(selectDramaNetwork, compareWhileOpen)
  const settings = useAppSelector((state) => state.settings, compareWhileOpen)
  const vip = useAppSelector((state) => state.vip, compareWhileOpen)
  const activeProfileId = useAppSelector((state) => state.profiles?.activeProfileId ?? null)
  const isGuest = useAppSelector((state) => state.profiles?.isGuest ?? false)
  const globalDramaMode = getEffectiveSocialMode({ game, settings, vip }) === 'drama'
  const [recentlyResolvedIds, setRecentlyResolvedIds] = useState<Set<string>>(() => new Set())
  const [selectedThread, setSelectedThread] = useState<
    (LiveIncomingThread & { seasonId: string }) | null
  >(null)
  const conversationRef = useRef<HTMLDivElement>(null)
  const [allianceDecisionFeedback, setAllianceDecisionFeedback] = useState<string | null>(null)
  const [allianceDepartureChoices, setAllianceDepartureChoices] = useState<Record<string, string>>(
    {}
  )
  const [, refreshContextualGuides] = useState(0)

  const players = game.players
  const liveSeason = isLiveSeasonRuntime && game.liveSeason?.enabled === true
  const liveClient = useLiveSeasonClient()
  const initiative = open ? selectLiveInitiative(game, liveClient) : undefined
  const consent = useAppSelector(selectLiveChatConsent)
  const liveThreadsAvailable =
    liveSeason &&
    ((usesLiveChatConsent() && consent === 'off') ||
      !liveSeasonFallbackReason(liveClient, game.gameId, game.week))
  const openedLiveEntries = useMemo(
    () =>
      new Set(
        game.liveSeason?.conversationEntries
          ?.filter((entry) => entry.source === 'incoming')
          .map((entry) => entry.requestId)
      ),
    [game.liveSeason?.conversationEntries]
  )
  const currentWeek = game.week ?? 1
  const humanPlayer = players.find((player) => player.isUser)
  const socialModuleAvailability = useMemo(() => getIncomingSocialModuleAvailability(game), [game])
  const playerById = useMemo(() => new Map(players.map((player) => [player.id, player])), [players])
  const selectedActor = selectedThread && playerById.get(selectedThread.targetId)
  const conversation =
    open &&
    liveSeason &&
    selectedThread?.seasonId === game.gameId &&
    selectedActor &&
    (!selectedThread.allianceId ||
      getLiveAllianceScope(
        { game, social: { reality } },
        selectedThread.allianceId,
        selectedActor.id
      )) &&
    !['evicted', 'jury'].includes(selectedActor.status)
      ? { thread: selectedThread, actor: selectedActor }
      : null
  if (selectedThread && !conversation) setSelectedThread(null)
  const conversationId = conversation?.thread.requestId
  useEffect(() => {
    if (conversationId) conversationRef.current?.focus({ preventScroll: true })
  }, [conversationId])
  const actionableAllianceRequests = useMemo(() => {
    if (!humanPlayer) return []
    return Object.values(allianceRequests).filter(
      (request) =>
        isPendingAllianceRequest(request) &&
        canSeeAllianceRequest(request, humanPlayer.id) &&
        allianceRequestDecisionActors(request).includes(humanPlayer.id)
    )
  }, [allianceRequests, humanPlayer])

  const interactionEntries = useMemo(
    () =>
      interactions.map((interaction) => ({
        interaction,
        priority: getIncomingInteractionPriority(
          interaction.type,
          typeof interaction.payload?.scenarioKey === 'string'
            ? interaction.payload.scenarioKey
            : undefined
        ),
        policy: getIncomingInteractionResponsePolicy(interaction),
        needsAnswer:
          required !== null &&
          isRequiredIncomingDecision({ game, social: { reality } }, interaction),
      })),
    [game, interactions, reality, required]
  )

  const sortedInteractions = useMemo(
    () =>
      [...interactionEntries].sort(
        (left, right) =>
          Number(right.needsAnswer) - Number(left.needsAnswer) ||
          left.interaction.createdAt - right.interaction.createdAt ||
          left.interaction.id.localeCompare(right.interaction.id)
      ),
    [interactionEntries]
  )
  const openInteractions = useMemo(
    () => sortedInteractions.filter((entry) => !entry.interaction.resolved),
    [sortedInteractions]
  )
  const visibleConversationInteractions = useMemo(
    () =>
      sortedInteractions.filter(({ interaction, policy }) =>
        interaction.resolved
          ? recentlyResolvedIds.has(interaction.id)
          : !liveSeason ||
            policy === 'readOnly' ||
            isPendingLiveInboxInteraction({ game, social: { reality } }, interaction)
      ),
    [sortedInteractions, recentlyResolvedIds, liveSeason, game, reality]
  )
  const resolvedInteractions = useMemo(
    () =>
      sortedInteractions.filter(
        (entry) =>
          entry.interaction.resolved &&
          !recentlyResolvedIds.has(entry.interaction.id) &&
          entry.interaction.resolvedWeek === currentWeek
      ),
    [sortedInteractions, currentWeek, recentlyResolvedIds]
  )
  const humanCommitments = useMemo(
    () => commitments.filter((commitment) => commitment.promisorId === humanPlayer?.id),
    [commitments, humanPlayer?.id]
  )
  const pendingCommitments = useMemo(
    () => humanCommitments.filter((commitment) => commitment.status === 'pending'),
    [humanCommitments]
  )
  const judgedCommitments = useMemo(
    () =>
      humanCommitments
        .filter((commitment) => commitment.status === 'kept' || commitment.status === 'broken')
        .sort(
          (left, right) =>
            (right.resolvedWeek ?? right.createdWeek) - (left.resolvedWeek ?? left.createdWeek)
        ),
    [humanCommitments]
  )
  const credibility = useMemo(() => getSocialCredibility(humanCommitments), [humanCommitments])
  const houseRead = useMemo(
    () => (humanPlayer ? getHouseRead(dramaNetwork.beliefs, humanPlayer.id) : null),
    [dramaNetwork.beliefs, humanPlayer]
  )

  const visibleOpenInteractions = liveSeason
    ? visibleConversationInteractions.filter(({ interaction }) => !interaction.resolved)
    : openInteractions
  const openConversationCount =
    visibleOpenInteractions.filter(({ policy }) => policy !== 'readOnly').length +
    Number(Boolean(initiative))
  const houseUpdateCount = visibleOpenInteractions.filter(
    ({ policy }) => policy === 'readOnly'
  ).length
  const headerSummary =
    [
      required ? 'Reply required' : null,
      actionableAllianceRequests.length > 0
        ? `${actionableAllianceRequests.length} alliance decision${actionableAllianceRequests.length === 1 ? '' : 's'}`
        : null,
      openConversationCount > 0
        ? `${openConversationCount} open conversation${openConversationCount === 1 ? '' : 's'}`
        : null,
      houseUpdateCount > 0
        ? `${houseUpdateCount} house update${houseUpdateCount === 1 ? '' : 's'}`
        : null,
    ]
      .filter((entry): entry is string => entry !== null)
      .join(' · ') || 'All caught up'

  const hasSeenIncomingGuide = hasSeenContextualGuide('incoming', activeProfileId, isGuest)
  const hasSeenPromiseGuide = hasSeenContextualGuide('promise', activeProfileId, isGuest)
  const hasMeaningfulIncoming =
    globalDramaMode && openInteractions.some(({ policy }) => policy === 'required')
  const hasHumanPromise = pendingCommitments.length > 0
  const showIncomingContextGuide =
    open &&
    !conversation &&
    hasMeaningfulIncoming &&
    !hasSeenIncomingGuide &&
    game.houseWelcome?.guideStep !== 'incoming'
  const showPromiseContextGuide =
    open && !conversation && hasHumanPromise && !showIncomingContextGuide && !hasSeenPromiseGuide

  const dismissContextualGuide = (guide: 'incoming' | 'promise') => {
    markContextualGuideSeen(guide, activeProfileId, isGuest)
    refreshContextualGuides((revision) => revision + 1)
  }

  useEffect(() => {
    if (!open || socialModuleAvailability.canOpen) return
    logBlockedSocialModuleOpen(
      'Incoming social module',
      socialModuleAvailability,
      'IncomingInteractionsInbox visibility guard'
    )
    dispatch(closeIncomingInbox())
  }, [dispatch, open, socialModuleAvailability])

  if (!open || !socialModuleAvailability.canOpen || !humanPlayer) return null

  const canOpenLiveThread = (actorId: string, hasLocalThread = false) => {
    const actor = playerById.get(actorId)
    return Boolean(
      (liveThreadsAvailable || (hasLocalThread && liveSeason)) &&
      isLiveSeasonChatPhase(game.phase) &&
      actor &&
      !actor.isUser &&
      !['evicted', 'jury'].includes(actor.status)
    )
  }
  const bg = language.startsWith('bg')
  const fr = language.startsWith('fr')
  const showThread = (thread: LiveIncomingThread | undefined) => {
    if (thread) setSelectedThread({ ...thread, seasonId: game.gameId })
  }
  const renderOpenConversation = (onClick: () => void, continuing = false) => {
    const label = continuing
      ? bg
        ? 'Продължи в LIVE чат'
        : fr
          ? 'Continuer dans le chat LIVE'
          : 'Continue in LIVE Chat'
      : bg
        ? 'Отвори разговора'
        : fr
          ? 'Ouvrir la conversation'
          : 'Open conversation'
    return (
      <button type="button" className="inbox-action inbox-action--open-live" onClick={onClick}>
        {label}
      </button>
    )
  }
  const renderIgnoreConversation = (onClick: () => void) => (
    <button type="button" className="inbox-action inbox-action--ignore-live" onClick={onClick}>
      {bg ? 'Игнорирай' : fr ? 'Ignorer' : 'Ignore'}
    </button>
  )
  const initiativeActor = initiative && playerById.get(initiative.targetId)

  const renderInteraction = (
    interaction: IncomingInteraction,
    priority: IncomingInteractionPriority,
    policy: IncomingInteractionResponsePolicy,
    showActions: boolean
  ) => {
    const message = incomingConversationText(game, interaction)
    const canDiscuss =
      showActions &&
      policy !== 'readOnly' &&
      canOpenLiveThread(
        interaction.fromId,
        interaction.read || interaction.payload?.liveAllianceThread === true
      ) &&
      isCurrentIncomingConversation({ game, social: { reality } }, interaction)
    const interactionDramaMode =
      getInteractionSocialMode(interaction, { game, settings, vip }) === 'drama'
    return (
      <InteractionItem
        key={interaction.id}
        interaction={message === interaction.text ? interaction : { ...interaction, text: message }}
        priority={priority}
        policy={policy}
        showActions={showActions}
        needsAnswer={
          required !== null &&
          isRequiredIncomingDecision({ game, social: { reality } }, interaction)
        }
        focused={focusId === interaction.id}
        playerById={playerById}
        currentWeek={currentWeek}
        currentPhase={game.phase ?? 'week_start'}
        onRead={(interactionId) => dispatch(markIncomingInteractionRead(interactionId))}
        game={game}
        onRespond={(interactionId, choiceId, label, responseAction) => {
          if (!responseAction) {
            setRecentlyResolvedIds((current) => {
              const nextIds = new Set(current)
              nextIds.add(interactionId)
              return nextIds
            })
          }
          dispatch(replyToLiveIncoming(interactionId, choiceId, label, bg))
        }}
        relationships={relationships}
        socialMemory={socialMemory}
        humanId={humanPlayer.id}
        commitment={humanCommitments.find((entry) => entry.interactionId === interaction.id)}
        interactionDramaMode={interactionDramaMode}
        keepUnreadUntilResponse={liveSeason && policy !== 'readOnly'}
        openConversation={
          canDiscuss
            ? renderOpenConversation(
                () => showThread(dispatch(finishLiveIncoming(interaction.id, 'open', bg))),
                interaction.read
              )
            : undefined
        }
        ignoreConversation={
          canDiscuss
            ? renderIgnoreConversation(() =>
                dispatch(finishLiveIncoming(interaction.id, 'ignore', bg))
              )
            : undefined
        }
      />
    )
  }

  return (
    <div
      className="inbox-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Incoming interactions"
      onKeyDown={(event) => {
        if (event.key === 'Escape' && conversation && !event.defaultPrevented) {
          event.preventDefault()
          event.stopPropagation()
          setSelectedThread(null)
        }
      }}
    >
      <div className={`inbox-panel${globalDramaMode ? ' inbox-panel--drama' : ''}`}>
        <header className="inbox-header">
          <div className="inbox-header__top">
            <div className="inbox-header__title">
              <IncomingInteractionIcon name="inbox" className="inbox-header__title-icon" />
              <span className="inbox-header__title-text">Incoming Interactions</span>
              {globalDramaMode && <span className="inbox-header__mode">Reality</span>}
            </div>
            <GameBackButton
              className="inbox-header__close"
              label={
                conversation
                  ? bg
                    ? 'Обратно към входящите'
                    : fr
                      ? 'Retour aux messages'
                      : 'Back to inbox'
                  : 'Close inbox'
              }
              onClick={() => {
                if (conversation) {
                  setSelectedThread(null)
                  return
                }
                setRecentlyResolvedIds(new Set())
                dispatch(closeIncomingInbox())
              }}
            />
          </div>

          <div className="inbox-header__meta" hidden={Boolean(conversation)}>
            {(globalDramaMode || humanCommitments.length > 0) && (
              <details className="inbox-header__reputation">
                <summary>
                  {credibility.kept + credibility.broken === 0
                    ? 'Promise reliability · unproven'
                    : `Promise reliability ${credibility.score}% · ${credibility.label}`}
                </summary>
                <div className="inbox-header__reputation-body">
                  <p>
                    <strong>{credibility.kept}</strong> kept · <strong>{credibility.broken}</strong>{' '}
                    broken
                  </p>
                  <p>
                    Reliability changes only when a promise reaches the decision it referred to. It
                    improves by making fewer promises and keeping the next ones you do make.
                  </p>
                  {globalDramaMode && houseRead && (
                    <p>
                      <strong>Hub read: {houseRead.label}.</strong> {houseRead.explanation}
                    </p>
                  )}
                  {judgedCommitments.slice(0, 3).map((commitment) => (
                    <p key={commitment.id} className="inbox-header__reputation-event">
                      {commitment.status === 'kept' ? '✓' : '✕'}{' '}
                      {getSocialCommitmentLabel(commitment.kind)} ·{' '}
                      {formatResolutionReason(commitment.resolutionReason)}
                    </p>
                  ))}
                </div>
              </details>
            )}
            <span className="inbox-header__summary">{headerSummary}</span>
          </div>
        </header>

        {conversation && (
          <div className="inbox-list" ref={conversationRef} tabIndex={-1}>
            <LiveSeasonConversation
              key={conversation.thread.requestId}
              target={conversation.actor}
              preferredAllianceId={conversation.thread.allianceId}
              privateOnly={!conversation.thread.allianceId}
            />
          </div>
        )}
        <div className="inbox-list" hidden={Boolean(conversation)}>
          {allianceDecisionFeedback && (
            <p className="inbox-alliance-feedback" role="status" aria-live="polite">
              {allianceDecisionFeedback}
            </p>
          )}
          {!initiative &&
          visibleConversationInteractions.length === 0 &&
          resolvedInteractions.length === 0 &&
          pendingCommitments.length === 0 &&
          actionableAllianceRequests.length === 0 ? (
            <div className="inbox-empty">No incoming interactions or alliance decisions.</div>
          ) : (
            <div className="inbox-sections">
              {actionableAllianceRequests.length > 0 && (
                <section className="inbox-section" aria-label="Alliance proposals and decisions">
                  <h3 className="inbox-section__title">
                    Alliance proposals and votes · {actionableAllianceRequests.length}
                  </h3>
                  <div className="inbox-section__list" role="list">
                    {actionableAllianceRequests.map((request) => {
                      const openingOffer = request.id === game.houseWelcome?.pactRequestId
                      const canDiscuss = !openingOffer && canOpenLiveThread(request.proposerId)
                      const proposer = playerById.get(request.proposerId)
                      const proposerName = proposer?.name ?? request.proposerId
                      const candidateName = request.candidateId
                        ? (playerById.get(request.candidateId)?.name ?? request.candidateId)
                        : 'the candidate'
                      const alliance = request.allianceId
                        ? reality.alliances[request.allianceId]
                        : undefined
                      const allianceName = alliance?.name ?? request.name ?? 'the group'
                      const rosterIds =
                        request.kind === 'FOUND'
                          ? request.memberIds
                          : (alliance?.memberIds ?? request.memberIds)
                      const roster = rosterIds
                        .map((id) => playerById.get(id)?.name ?? id)
                        .join(' · ')
                      const [defaultAcceptLabel, declineLabel] =
                        allianceDecisionActionLabels(request)
                      const inviteeAtGroupLimit =
                        request.kind === 'ADMIT' &&
                        request.status === 'CONSENT' &&
                        request.candidateId === humanPlayer.id &&
                        currentAllianceCounts(reality, humanPlayer.id).groups >=
                          ALLIANCE_LIMITS.groupsPerMember
                      const departureOptions = inviteeAtGroupLimit
                        ? Object.values(reality.alliances).filter(
                            (entry) =>
                              isCurrentAlliance(entry) &&
                              allianceKind(entry) === 'GROUP' &&
                              entry.memberIds.includes(humanPlayer.id) &&
                              entry.id !== request.allianceId
                          )
                        : []
                      const acceptLabel = inviteeAtGroupLimit
                        ? 'Accept and switch alliances'
                        : defaultAcceptLabel
                      const departureChoice = allianceDepartureChoices[request.id] ?? ''
                      const decisionText = openingOffer
                        ? openingCopy.pact
                        : allianceDecisionCopy(request, allianceName, roster, candidateName)
                      const wasDiscussed = openedLiveEntries.has(liveIncomingEntryId(request.id))
                      return (
                        <article
                          className={`inbox-item inbox-item--alliance${wasDiscussed ? '' : ' inbox-item--unread'}`}
                          key={request.id}
                          data-interaction-id={request.id}
                          data-house-welcome-pact={openingOffer || undefined}
                          role="listitem"
                        >
                          <div className="inbox-item__header">
                            {proposer && (openingOffer || canDiscuss) && (
                              <PlayerAvatar
                                player={proposer}
                                size="sm"
                                showRelationshipOutline={false}
                              />
                            )}
                            <div className="inbox-item__title">
                              <div className="inbox-item__from-row">
                                <span className="inbox-item__from">
                                  {allianceDecisionTitle(
                                    request,
                                    allianceName,
                                    proposerName,
                                    candidateName
                                  )}
                                </span>
                                <span className="inbox-item__priority inbox-item__priority--alliance">
                                  Alliance
                                </span>
                              </div>
                              <div className="inbox-item__type-row">
                                <span className="inbox-item__type">
                                  {request.status === 'VOTING' ? 'Member vote' : 'Your decision'}
                                </span>
                              </div>
                            </div>
                          </div>
                          <p className="inbox-item__text">{decisionText}</p>
                          {inviteeAtGroupLimit && (
                            <label className="inbox-alliance-switch">
                              <span>
                                Joining means leaving one current alliance. Choose which one;
                                declining leaves your existing groups unchanged.
                              </span>
                              <select
                                aria-label={`Alliance to leave for ${allianceName}`}
                                value={departureChoice}
                                onChange={(event) =>
                                  setAllianceDepartureChoices((current) => ({
                                    ...current,
                                    [request.id]: event.target.value,
                                  }))
                                }
                              >
                                <option value="">Choose an alliance to leave</option>
                                {departureOptions.map((entry) => (
                                  <option key={entry.id} value={entry.id}>
                                    {entry.name ?? 'Unnamed alliance'}
                                  </option>
                                ))}
                              </select>
                            </label>
                          )}
                          <div className="inbox-item__actions">
                            <button
                              type="button"
                              aria-label={openingOffer ? openingCopy.accept : acceptLabel}
                              className="inbox-action inbox-action--positive"
                              disabled={inviteeAtGroupLimit && !departureChoice}
                              onClick={() => {
                                if (openingOffer) {
                                  dispatch(answerHouseWelcomePact(game.gameId, true))
                                  return
                                }
                                const result = dispatch(
                                  executeAllianceManagementCommand({
                                    type: 'RESPOND',
                                    requestId: request.id,
                                    actorId: humanPlayer.id,
                                    accept: true,
                                    ...(inviteeAtGroupLimit
                                      ? { leaveAllianceId: departureChoice }
                                      : {}),
                                  })
                                )
                                setAllianceDecisionFeedback(result.reason)
                              }}
                            >
                              {openingOffer ? openingCopy.accept : acceptLabel}
                            </button>
                            <button
                              type="button"
                              aria-label={openingOffer ? openingCopy.decline : declineLabel}
                              className="inbox-action inbox-action--negative"
                              onClick={() => {
                                if (openingOffer) {
                                  dispatch(answerHouseWelcomePact(game.gameId, false))
                                  return
                                }
                                const result = dispatch(
                                  executeAllianceManagementCommand({
                                    type: 'RESPOND',
                                    requestId: request.id,
                                    actorId: humanPlayer.id,
                                    accept: false,
                                  })
                                )
                                setAllianceDecisionFeedback(result.reason)
                                setAllianceDepartureChoices((current) => {
                                  const next = { ...current }
                                  delete next[request.id]
                                  return next
                                })
                              }}
                            >
                              {openingOffer ? openingCopy.decline : declineLabel}
                            </button>
                          </div>
                          {canDiscuss &&
                            renderOpenConversation(() => {
                              if (!wasDiscussed)
                                dispatch(
                                  recordLiveIncomingOpener(
                                    game,
                                    request.id,
                                    request.proposerId,
                                    decisionText
                                  )
                                )
                              showThread({
                                targetId: request.proposerId,
                                requestId: liveIncomingEntryId(request.id),
                              })
                            })}
                        </article>
                      )
                    })}
                  </div>
                </section>
              )}
              {pendingCommitments.length > 0 && (
                <details className="inbox-section inbox-section--promises">
                  <summary className="inbox-section__title inbox-section__title--promises">
                    Active promises · {pendingCommitments.length}
                  </summary>
                  <div className="inbox-promises">
                    {pendingCommitments.map((commitment) => (
                      <div className="inbox-promise" key={commitment.id}>
                        <strong>{getSocialCommitmentLabel(commitment.kind)}</strong>
                        <span>
                          {playerById.get(commitment.beneficiaryId)?.name ??
                            commitment.beneficiaryId}
                          {' · '}
                          {getSocialCommitmentDueCopy(commitment.kind)}
                        </span>
                      </div>
                    ))}
                  </div>
                </details>
              )}

              {(visibleConversationInteractions.length > 0 || initiative) && (
                <section className="inbox-section" aria-label="Messages">
                  <h3 className="inbox-section__title">Messages</h3>
                  <div className="inbox-section__list" role="list">
                    {visibleConversationInteractions.map(({ interaction, priority, policy }) =>
                      renderInteraction(interaction, priority, policy, !interaction.resolved)
                    )}
                    {initiative && initiativeActor && (
                      <article className="inbox-item inbox-item--live" role="listitem">
                        <div className="inbox-item__header">
                          <PlayerAvatar
                            player={initiativeActor}
                            size="sm"
                            showRelationshipOutline={false}
                            showEvictedStyle={false}
                          />
                          <div className="inbox-item__title">
                            <span className="inbox-item__from">{initiativeActor.name}</span>
                            <span className="inbox-item__type">LIVE</span>
                          </div>
                        </div>
                        <p className="inbox-item__text">{initiative.text}</p>
                        <div className="inbox-item__actions inbox-item__actions--live">
                          {renderOpenConversation(() =>
                            showThread(dispatch(finishLiveInitiative(initiative, 'open', bg)))
                          )}
                          {renderIgnoreConversation(() =>
                            dispatch(finishLiveInitiative(initiative, 'ignore', bg))
                          )}
                        </div>
                      </article>
                    )}
                  </div>
                </section>
              )}

              {resolvedInteractions.length > 0 && (
                <details className="inbox-section inbox-section--history">
                  <summary className="inbox-section__title inbox-section__title--resolved">
                    History · {resolvedInteractions.length}
                  </summary>
                  <div className="inbox-section__list" role="list">
                    {resolvedInteractions.map(({ interaction, priority, policy }) =>
                      renderInteraction(interaction, priority, policy, false)
                    )}
                  </div>
                </details>
              )}
            </div>
          )}
        </div>
      </div>
      {showIncomingContextGuide && (
        <ContextualGuidePrompt
          eyebrow="INCOMING"
          title="They came to you"
          body="Incoming is driven by the other players. Your response can change the relationship — and some conversations can create commitments that matter later."
          onComplete={() => dismissContextualGuide('incoming')}
        />
      )}
      {showPromiseContextGuide && (
        <ContextualGuidePrompt
          eyebrow="PROMISE"
          title="You made a promise"
          body="This commitment will be judged when the relevant game decision happens. Keeping or breaking it can affect trust and your reputation. You can review active promises here in Incoming."
          onComplete={() => dismissContextualGuide('promise')}
        />
      )}
    </div>
  )
}

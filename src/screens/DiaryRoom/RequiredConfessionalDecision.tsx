import { isMissionOpeningProtected, getMissionLeaderIds } from '../../bb/missionPowers'
import { answerMissionPowerDecision, selectMissionBackup } from '../../store/missionPowerActions'
import { useState, type CSSProperties } from 'react'
import { useStore } from 'react-redux'
import {
  getEligibleReplacementNominees,
  activateDoubleVoteReward,
  activateMissionImmunityReward,
  commitNominees,
  declineDoubleVoteReward,
  declineMissionImmunityReward,
  selectAlivePlayers,
  setReplacementNominee,
  submitCoupReplacement,
  submitDiamondReplacement,
  submitDoubleEvictionTieBreak,
  submitHumanDoubleVote,
  submitHumanVote,
  submitPosTieBreak,
  submitPovDecision,
  submitPovSaveTarget,
  submitTieBreak,
  submitVipSecondSaveTarget,
  submitVipSecondUseDecision,
} from '../../store/gameSlice'
import type { ActiveConfessionalDecision } from '../../store/confessionalDecisionSelectors'
import { useAppDispatch, useAppSelector } from '../../store/hooks'
import type { RootState } from '../../store/store'
import { calculateRequiredDoubleEvictionSlots } from '../../features/twists/doubleEvictionTieUtils'
import PlayerAvatar from '../../components/PlayerAvatar/PlayerAvatar'
import type { Player } from '../../types'
import type { RequiredConfessionalPresentation } from './requiredConfessionalPresentation'
import { expandCupidIds, isCupidArrowActive } from '../../features/twists/cupidArrow'
import { isBellaHeirImmune } from '../../features/twists/bellasWill'
import { hasHouseWelcomeSafety } from '../../features/houseWelcome'
import { buildConfessionalDecisionUnits, type ConfessionalDecisionUnit } from './cupidDecisionUnits'
import { buildVoxFirstImpressions, type VoxFirstImpression } from './voxFirstImpression'
import {
  getTieBreakerAllianceAdvice,
  getTieBreakerRecommendation,
} from '../../social/tieBreakerStrategy'
import ConfessionalDecisionBriefing from './ConfessionalDecisionBriefing'

interface Props {
  decision: ActiveConfessionalDecision
  presentation: RequiredConfessionalPresentation
  onDecisionCommitted: (summary: string, playerIds?: readonly string[]) => void
}

interface PlayerCardProps {
  player: Player
  selected: boolean
  onSelect: () => void
  danger?: boolean
  disabled?: boolean
  tag?: string
  impression?: VoxFirstImpression
}

function PlayerCard({
  player,
  selected,
  onSelect,
  danger = false,
  disabled = false,
  tag,
  impression,
}: PlayerCardProps) {
  return (
    <button
      className={`rcd-player${selected ? ' rcd-player--selected' : ''}${danger ? ' rcd-player--danger' : ''}`}
      type="button"
      onClick={onSelect}
      aria-label={tag ? `${player.name}, ${tag}` : player.name}
      aria-pressed={selected}
      disabled={disabled}
    >
      <span
        className={`rcd-player__avatar${impression ? ` rcd-player__avatar--${impression.tone}` : ''}`}
        aria-label={impression?.label}
        title={impression?.label}
      >
        <PlayerAvatar player={player} size="md" showRelationshipOutline={false} />
      </span>
      <span className="rcd-player__copy">
        <strong title={player.name}>{player.name}</strong>
        {tag && <small>{tag}</small>}
      </span>
      <span className="rcd-player__check" aria-hidden="true">
        {selected ? '✓' : ''}
      </span>
    </button>
  )
}

interface DecisionUnitCardProps {
  unit: ConfessionalDecisionUnit
  selected: boolean
  onSelect: () => void
  danger?: boolean
  disabled?: boolean
  tag?: string
  impressionsByPlayerId?: Record<string, VoxFirstImpression>
}

function DecisionUnitCard({
  unit,
  selected,
  onSelect,
  danger = false,
  disabled = false,
  tag,
  impressionsByPlayerId,
}: DecisionUnitCardProps) {
  if (unit.players.length === 1) {
    return (
      <PlayerCard
        player={unit.players[0]}
        selected={selected}
        onSelect={onSelect}
        danger={danger}
        disabled={disabled}
        tag={tag}
        impression={impressionsByPlayerId?.[unit.players[0].id]}
      />
    )
  }

  return (
    <button
      className={`rcd-player rcd-player--pair${selected ? ' rcd-player--selected' : ''}${danger ? ' rcd-player--danger' : ''}`}
      type="button"
      onClick={onSelect}
      aria-label={`${unit.label}, Pair ${unit.pairNumber}`}
      aria-pressed={selected}
      disabled={disabled}
      style={{ '--rcd-pair-color': unit.pairColor } as CSSProperties}
    >
      <span className="rcd-player__pair-avatars" aria-hidden="true">
        {unit.players.map((player) => (
          <PlayerAvatar key={player.id} player={player} size="md" showRelationshipOutline={false} />
        ))}
      </span>
      <span className="rcd-player__copy">
        <strong className="rcd-player__names">
          {unit.players.map((player) => (
            <span key={player.id} title={player.name}>
              {player.name}
            </span>
          ))}
        </strong>
        {tag && <small>{tag}</small>}
      </span>
      <span className="rcd-player__pair-dot" aria-hidden="true">
        {unit.pairNumber}
      </span>
      <span className="rcd-player__check" aria-hidden="true">
        {selected ? '✓' : ''}
      </span>
    </button>
  )
}

interface ConfirmTrayProps {
  review: string
  consequence: string
  confirmLabel: string
  disabled: boolean
  danger?: boolean
  committing: boolean
  onConfirm: () => void
}

function ConfirmTray({
  review,
  consequence,
  confirmLabel,
  disabled,
  danger = false,
  committing,
  onConfirm,
}: ConfirmTrayProps) {
  return (
    <div className={`rcd-confirm${danger ? ' rcd-confirm--danger' : ''}`}>
      <div className="rcd-confirm__copy" aria-live="polite">
        <span>Review</span>
        <strong>{review}</strong>
        <small>{consequence}</small>
      </div>
      <button
        className="rcd-confirm__button"
        data-press-feedback="accent"
        aria-busy={committing || undefined}
        type="button"
        disabled={disabled || committing}
        onClick={onConfirm}
      >
        {committing ? 'Sealing…' : confirmLabel}
      </button>
    </div>
  )
}

function formatNameList(names: string[]): string {
  if (names.length <= 1) return names[0] ?? ''
  if (names.length === 2) return `${names[0]} and ${names[1]}`
  return `${names.slice(0, -1).join(', ')}, and ${names[names.length - 1]}`
}

function NominationsDecision({ presentation, onDecisionCommitted }: Omit<Props, 'decision'>) {
  const dispatch = useAppDispatch()
  const store = useStore<RootState>()
  const game = useAppSelector((state) => state.game)
  const alivePlayers = useAppSelector(selectAlivePlayers)
  const isDoubleEviction = game.doubleEviction?.weekActive === true
  const isVoxPopuli = game.voxPopuli?.status === 'active'
  const isVoxFinalFour = isVoxPopuli && alivePlayers.length === 4
  const relationships = useAppSelector((state) => state.social.relationships)
  const lohIds = new Set(expandCupidIds(game, getMissionLeaderIds(game)))
  const humanId = alivePlayers.find((player) => player.isUser)?.id
  const voxAutoNomineeId = isVoxPopuli
    ? (game.voxPopuli?.autoNomineeId ?? game.lastHohCompFinisherId)
    : null
  const forcedAutoNomineeId = isVoxPopuli
    ? voxAutoNomineeId
    : game.publicModeEnabled && !isDoubleEviction
      ? game.lastHohCompFinisherId
      : null
  const voxImmunityWinnerId =
    isVoxPopuli && !isVoxFinalFour ? (game.voxPopuli?.immunityWinnerId ?? game.lohId) : null
  const options = alivePlayers.filter(
    (player) =>
      (!isVoxPopuli || !voxImmunityWinnerId || player.id !== voxImmunityWinnerId) &&
      (isVoxPopuli || !lohIds.has(player.id)) &&
      !isMissionOpeningProtected(game, player.id) &&
      !hasHouseWelcomeSafety(game, player.id) &&
      !isBellaHeirImmune(game, player.id) &&
      !(
        game.storeNominationProtections?.some(
          (protection) => protection.week === game.week && protection.targetId === player.id
        ) && player.id !== forcedAutoNomineeId
      ) &&
      (!isVoxPopuli || (player.id !== humanId && player.id !== voxAutoNomineeId))
  )
  const optionUnits = buildConfessionalDecisionUnits(game, options)
  const showFirstImpressions = isVoxPopuli && game.week <= 2 && Boolean(humanId)
  const impressionsByPlayerId =
    showFirstImpressions && humanId
      ? buildVoxFirstImpressions({
          seed: game.seed,
          week: game.week,
          humanId,
          candidates: options.map((player) => ({
            id: player.id,
            affinity: relationships[humanId]?.[player.id]?.affinity ?? 0,
          })),
        })
      : {}
  const required = isVoxPopuli
    ? Math.min(
        (isVoxFinalFour ? 1 : 2) + (game.storeVoxExtraNominationChoiceActive ? 1 : 0),
        optionUnits.length
      )
    : isDoubleEviction
      ? 3
      : 2
  const autoNomineeId =
    !isVoxPopuli &&
    game.publicModeEnabled === true &&
    !isDoubleEviction &&
    game.lastHohCompFinisherId &&
    !isBellaHeirImmune(game, game.lastHohCompFinisherId) &&
    !hasHouseWelcomeSafety(game, game.lastHohCompFinisherId)
      ? game.lastHohCompFinisherId
      : null
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [committing, setCommitting] = useState(false)

  const selectedUnits = selectedIds.flatMap((id) => optionUnits.filter((unit) => unit.id === id))
  const selectedNames = selectedUnits.map((unit) => unit.label)
  const autoNomineeName = autoNomineeId
    ? (optionUnits.find((unit) => unit.memberIds.includes(autoNomineeId))?.label ?? null)
    : null
  const autoNomineeUnit = autoNomineeId
    ? (optionUnits.find((unit) => unit.memberIds.includes(autoNomineeId)) ?? null)
    : null
  const selectableUnits = autoNomineeUnit
    ? optionUnits.filter((unit) => unit.id !== autoNomineeUnit.id)
    : optionUnits
  const ready = selectedIds.length === required
  const review = ready
    ? autoNomineeName
      ? `${formatNameList(selectedNames)} · ${autoNomineeName} ${game.missionPowers?.automaticNomineeToId === autoNomineeId ? 'inherits the automatic nomination' : 'finished last'}`
      : formatNameList(selectedNames)
    : `Choose ${required - selectedIds.length} more`

  function togglePlayer(id: string) {
    const unitIsAutomatic = autoNomineeId
      ? optionUnits.find((unit) => unit.id === id)?.memberIds.includes(autoNomineeId)
      : false
    if (committing || unitIsAutomatic) return
    setSelectedIds((current) => {
      if (current.includes(id)) return current.filter((selectedId) => selectedId !== id)
      if (current.length < required) return [...current, id]
      return [...current.slice(1), id]
    })
  }

  function confirm() {
    if (!ready || committing) return
    setCommitting(true)
    dispatch(commitNominees(selectedIds))
    const committedGame = store.getState().game
    const ballotCommitted = isVoxPopuli
      ? committedGame.voxPopuli?.nominationBallots[humanId ?? '']?.length === selectedIds.length &&
        committedGame.awaitingNominations === false
      : committedGame.awaitingNominations === false
    if (!ballotCommitted) {
      setCommitting(false)
      return
    }
    onDecisionCommitted(
      isVoxPopuli
        ? `Secret votes cast for ${formatNameList(selectedNames)}.`
        : autoNomineeName
          ? `Nominated ${formatNameList(selectedNames)}; ${autoNomineeName} is the last-place nominee.`
          : `Nominated ${formatNameList(selectedNames)}.`,
      [
        ...selectedUnits.flatMap((unit) => unit.memberIds),
        ...(autoNomineeId ? [autoNomineeId] : []),
      ]
    )
  }

  return (
    <div
      className={`rcd-layout${isVoxPopuli ? ' rcd-layout--vox' : ''}`}
      data-testid="required-confessional-decision"
    >
      {showFirstImpressions && (
        <div className="rcd-first-impression" role="note">
          <strong>Your first impression</strong>
          <span>Green feels close · gold is mixed · red signals tension</span>
          <small>This private guide disappears after Day 2.</small>
        </div>
      )}
      {autoNomineeUnit && (
        <div
          className="rcd-auto-nominee"
          aria-label={`Last-place nominee: ${autoNomineeUnit.label}`}
        >
          <span className="rcd-auto-nominee__avatars" aria-hidden="true">
            {autoNomineeUnit.players.map((player) => (
              <PlayerAvatar key={player.id} player={player} size="md" />
            ))}
          </span>
          <span className="rcd-auto-nominee__copy">
            <small>Last-place nominee</small>
            <strong>{autoNomineeUnit.label}</strong>
            <em>Already on the block after finishing last.</em>
          </span>
          <span
            className="rcd-auto-nominee__pair-dot"
            aria-hidden="true"
            style={{ '--rcd-pair-color': autoNomineeUnit.pairColor } as CSSProperties}
          >
            {autoNomineeUnit.pairNumber}
          </span>
        </div>
      )}
      <ConfessionalDecisionBriefing
        playerIds={optionUnits.flatMap((unit) => unit.memberIds)}
        selectedPlayerIds={selectedIds.flatMap(
          (id) => optionUnits.find((unit) => unit.id === id)?.memberIds ?? []
        )}
      />
      <div className="rcd-grid" role="group" aria-label="Nomination choices">
        {selectableUnits.map((unit) => {
          return (
            <DecisionUnitCard
              key={unit.id}
              unit={unit}
              selected={selectedIds.includes(unit.id)}
              onSelect={() => togglePlayer(unit.id)}
              disabled={committing}
              danger
              impressionsByPlayerId={impressionsByPlayerId}
            />
          )
        })}
      </div>
      <ConfirmTray
        review={review}
        consequence={presentation.consequence}
        confirmLabel={presentation.confirmLabel}
        disabled={!ready}
        danger
        committing={committing}
        onConfirm={confirm}
      />
    </div>
  )
}

interface SingleUnitDecisionProps {
  socialAccess?: boolean
  units: ConfessionalDecisionUnit[]
  presentation: RequiredConfessionalPresentation
  reviewPrefix: string
  emptyReview?: string
  danger?: boolean
  tagForUnit?: (unit: ConfessionalDecisionUnit) => string | undefined
  onCommit: (unit: ConfessionalDecisionUnit) => void
}

function SingleUnitDecision({
  units,
  presentation,
  reviewPrefix,
  emptyReview = 'Select a hubmate',
  danger = false,
  tagForUnit,
  onCommit,
  socialAccess,
}: SingleUnitDecisionProps) {
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [committing, setCommitting] = useState(false)
  const selectedUnit = units.find((unit) => unit.id === selectedId) ?? null

  function confirm() {
    if (!selectedUnit || committing) return
    setCommitting(true)
    onCommit(selectedUnit)
  }

  return (
    <div className="rcd-layout" data-testid="required-confessional-decision">
      <ConfessionalDecisionBriefing
        playerIds={units.flatMap((unit) => unit.memberIds)}
        selectedPlayerIds={selectedUnit?.memberIds ?? []}
        socialAccess={socialAccess}
      />
      <div className="rcd-grid" role="group" aria-label={presentation.title}>
        {units.map((unit) => (
          <DecisionUnitCard
            key={unit.id}
            unit={unit}
            selected={selectedId === unit.id}
            onSelect={() => setSelectedId(unit.id)}
            disabled={committing}
            danger={danger}
            tag={tagForUnit?.(unit)}
          />
        ))}
      </div>
      <ConfirmTray
        review={selectedUnit ? `${reviewPrefix} ${selectedUnit.label}` : emptyReview}
        consequence={presentation.consequence}
        confirmLabel={presentation.confirmLabel}
        disabled={!selectedUnit}
        danger={danger}
        committing={committing}
        onConfirm={confirm}
      />
    </div>
  )
}

interface BinaryDecisionProps {
  presentation: RequiredConfessionalPresentation
  yesLabel: string
  noLabel: string
  yesReview: string
  noReview: string
  onCommit: (choice: boolean) => void
}

function BinaryDecision({
  presentation,
  yesLabel,
  noLabel,
  yesReview,
  noReview,
  onCommit,
}: BinaryDecisionProps) {
  const [choice, setChoice] = useState<boolean | null>(null)
  const [committing, setCommitting] = useState(false)

  function confirm() {
    if (choice === null || committing) return
    setCommitting(true)
    onCommit(choice)
  }

  return (
    <div className="rcd-layout" data-testid="required-confessional-decision">
      <div className="rcd-binary" role="group" aria-label={presentation.title}>
        <button
          type="button"
          className={`rcd-binary__option${choice === true ? ' rcd-binary__option--selected' : ''}`}
          aria-pressed={choice === true}
          disabled={committing}
          onClick={() => setChoice(true)}
        >
          <span className="rcd-binary__mark" aria-hidden="true">
            ✓
          </span>
          <strong>{yesLabel}</strong>
        </button>
        <button
          type="button"
          className={`rcd-binary__option${choice === false ? ' rcd-binary__option--selected' : ''}`}
          aria-pressed={choice === false}
          disabled={committing}
          onClick={() => setChoice(false)}
        >
          <span className="rcd-binary__mark" aria-hidden="true">
            —
          </span>
          <strong>{noLabel}</strong>
        </button>
      </div>
      <ConfirmTray
        review={choice === null ? 'Choose one option' : choice ? yesReview : noReview}
        consequence={presentation.consequence}
        confirmLabel={presentation.confirmLabel}
        disabled={choice === null}
        committing={committing}
        onConfirm={confirm}
      />
    </div>
  )
}

function EvictionVoteDecision({ presentation, onDecisionCommitted }: Omit<Props, 'decision'>) {
  const dispatch = useAppDispatch()
  const game = useAppSelector((state) => state.game)
  const alivePlayers = useAppSelector(selectAlivePlayers)
  const options = alivePlayers.filter((player) => game.nomineeIds.includes(player.id))
  const units = buildConfessionalDecisionUnits(game, options)

  return (
    <SingleUnitDecision
      key={presentation.key}
      units={units}
      presentation={presentation}
      reviewPrefix="Vote to eliminate"
      emptyReview={isCupidArrowActive(game) ? 'Select a pair' : 'Select a nominee'}
      danger
      onCommit={(unit) => {
        dispatch(submitHumanVote(unit.id))
        onDecisionCommitted(
          isCupidArrowActive(game)
            ? `Our pair cast both votes to eliminate ${unit.label}.`
            : `Voted to eliminate ${unit.label}.`,
          unit.memberIds
        )
      }}
    />
  )
}

function DoubleVoteOfferDecision({ presentation, onDecisionCommitted }: Omit<Props, 'decision'>) {
  const dispatch = useAppDispatch()
  return (
    <BinaryDecision
      presentation={presentation}
      yesLabel="Use Double Vote"
      noLabel="Keep the normal vote"
      yesReview="Activate the stored Double Vote"
      noReview="Do not use the stored Double Vote"
      onCommit={(choice) => {
        dispatch(choice ? activateDoubleVoteReward() : declineDoubleVoteReward())
        onDecisionCommitted(choice ? 'Activated Double Vote.' : 'Kept the normal vote.')
      }}
    />
  )
}

function MissionPowerDecision({ presentation, onDecisionCommitted }: Omit<Props, 'decision'>) {
  const dispatch = useAppDispatch()
  const game = useAppSelector((state) => state.game)
  const store = useStore<RootState>()
  const pending = game.missionPowers?.decision
  if (!pending) return null
  if (pending.kind === 'backupTarget') {
    const units = buildConfessionalDecisionUnits(
      game,
      getEligibleReplacementNominees(game).filter((p) => !p.isUser)
    )
    return (
      <SingleUnitDecision
        units={units}
        presentation={presentation}
        reviewPrefix="Name as backup"
        emptyReview="Choose an eligible backup"
        danger
        onCommit={(unit) => {
          dispatch(selectMissionBackup({ id: pending.id, targetId: unit.id }))
          if (store.getState().game.missionPowers?.decision?.id !== pending.id)
            onDecisionCommitted(`Named ${unit.label} as the backup.`, unit.memberIds)
        }}
      />
    )
  }
  const isStore = pending.kind === 'storeConflict'
  return (
    <BinaryDecision
      presentation={presentation}
      yesLabel={isStore ? 'Switch to mission power' : 'Use mission power'}
      noLabel={
        isStore
          ? 'Keep Store power'
          : pending.kind === 'noAmbush' || pending.kind === 'overthrowLoh'
            ? 'Decline and spend power'
            : 'Save power'
      }
      yesReview={isStore ? 'Return unused Store powers and switch' : 'Activate this mission power'}
      noReview={isStore ? 'Keep Store priority today' : 'Decline this opportunity'}
      onCommit={(accept) => {
        dispatch(answerMissionPowerDecision({ id: pending.id, accept }))
        if (store.getState().game.missionPowers?.decision?.id !== pending.id)
          onDecisionCommitted(
            accept ? 'Mission power decision confirmed.' : 'Declined this opportunity.'
          )
      }}
    />
  )
}

function MissionImmunityDecision({ presentation, onDecisionCommitted }: Omit<Props, 'decision'>) {
  const dispatch = useAppDispatch()
  return (
    <BinaryDecision
      presentation={presentation}
      yesLabel="Use immunity now"
      noLabel="Save immunity"
      yesReview="Activate secret immunity"
      noReview="Hold secret immunity for later"
      onCommit={(choice) => {
        dispatch(choice ? activateMissionImmunityReward() : declineMissionImmunityReward())
        onDecisionCommitted(
          choice ? 'Activated secret immunity.' : 'Saved secret immunity for later.'
        )
      }}
    />
  )
}

function PosDecision({ presentation, onDecisionCommitted }: Omit<Props, 'decision'>) {
  const dispatch = useAppDispatch()
  const game = useAppSelector((state) => state.game)
  const powerName =
    game.specialVeto?.activeType === 'vip'
      ? 'Double Trouble'
      : game.specialVeto?.activeType === 'diamond'
        ? 'Halo Exchange'
        : game.specialVeto?.activeType === 'coup'
          ? 'Detox'
          : game.specialVeto?.activeType === 'spotlight'
            ? 'Force Majeure'
            : 'Power of Safety'

  return (
    <BinaryDecision
      presentation={presentation}
      yesLabel={`Use ${powerName}`}
      noLabel="Leave nominations unchanged"
      yesReview={`Activate ${powerName}`}
      noReview={`Do not use ${powerName}`}
      onCommit={(choice) => {
        dispatch(submitPovDecision(choice))
        onDecisionCommitted(choice ? `Activated ${powerName}.` : `Did not use ${powerName}.`)
      }}
    />
  )
}

function VipSecondUseDecision({ presentation, onDecisionCommitted }: Omit<Props, 'decision'>) {
  const dispatch = useAppDispatch()
  return (
    <BinaryDecision
      presentation={presentation}
      yesLabel="Use Double Trouble again"
      noLabel="End the power sequence"
      yesReview="Activate the second use"
      noReview="Do not use the power again"
      onCommit={(choice) => {
        dispatch(submitVipSecondUseDecision(choice))
        onDecisionCommitted(
          choice ? 'Activated Double Trouble again.' : 'Ended the Double Trouble sequence.'
        )
      }}
    />
  )
}

function SaveTargetDecision({ presentation, onDecisionCommitted }: Omit<Props, 'decision'>) {
  const dispatch = useAppDispatch()
  const game = useAppSelector((state) => state.game)
  const alivePlayers = useAppSelector(selectAlivePlayers)
  const secondSave = game.specialVeto?.awaitingVipSecondSaveTarget === true
  const options = alivePlayers.filter((player) => game.nomineeIds.includes(player.id))
  const units = buildConfessionalDecisionUnits(game, options)

  return (
    <SingleUnitDecision
      units={units}
      presentation={presentation}
      reviewPrefix="Save"
      emptyReview="Select a nominee"
      onCommit={(unit) => {
        dispatch(secondSave ? submitVipSecondSaveTarget(unit.id) : submitPovSaveTarget(unit.id))
        onDecisionCommitted(
          !game.specialVeto?.activeType ? `Intends to save ${unit.label}.` : `Saved ${unit.label}.`,
          unit.memberIds
        )
      }}
    />
  )
}

function ReplacementDecision({ presentation, onDecisionCommitted }: Omit<Props, 'decision'>) {
  const dispatch = useAppDispatch()
  const game = useAppSelector((state) => state.game)
  const isDiamond = game.specialVeto?.awaitingHolderReplacement === true
  const isCoup1 = game.specialVeto?.awaitingCoupReplacement1 === true
  const isCoup2 = game.specialVeto?.awaitingCoupReplacement2 === true
  const options = getEligibleReplacementNominees(
    game,
    isDiamond || isCoup1 || isCoup2
      ? game.posWinnerId
      : (game.coLohReplacementOwnerId ?? game.lohId),
    { neededCount: isCoup1 ? 2 : 1, allowLoh: isCoup1 || isCoup2 }
  ).filter((player) => player.id !== game.specialVeto?.coupReplacement1Id)
  const units = buildConfessionalDecisionUnits(game, options)

  return (
    <SingleUnitDecision
      socialAccess={!isDiamond && !isCoup1 && !isCoup2}
      units={units}
      presentation={presentation}
      reviewPrefix="Name as backup nominee:"
      emptyReview="Select a hubmate"
      danger
      onCommit={(unit) => {
        if (isDiamond) dispatch(submitDiamondReplacement(unit.id))
        else if (isCoup1 || isCoup2) dispatch(submitCoupReplacement(unit.id))
        else dispatch(setReplacementNominee(unit.id))
        onDecisionCommitted(`Named ${unit.label} as the backup nominee.`, unit.memberIds)
      }}
    />
  )
}

function DoubleVoteDecision({ presentation, onDecisionCommitted }: Omit<Props, 'decision'>) {
  const dispatch = useAppDispatch()
  const game = useAppSelector((state) => state.game)
  const alivePlayers = useAppSelector(selectAlivePlayers)
  const options = alivePlayers.filter((player) => game.nomineeIds.includes(player.id))
  const isBellaExtraVote = game.bellaWill?.extraVoteChoiceActive === true
  const [vote1, setVote1] = useState<string | null>(null)
  const [vote2, setVote2] = useState<string | null>(null)
  const [committing, setCommitting] = useState(false)
  const first = options.find((player) => player.id === vote1) ?? null
  const second = options.find((player) => player.id === vote2) ?? null
  const ready = first !== null && second !== null

  function confirm() {
    if (!first || !second || committing) return
    setCommitting(true)
    dispatch(submitHumanDoubleVote([first.id, second.id]))
    onDecisionCommitted(
      first.id === second.id
        ? `Cast both votes against ${first.name}.`
        : `Cast votes against ${first.name} and ${second.name}.`,
      [first.id, second.id]
    )
  }

  return (
    <div className="rcd-layout" data-testid="required-confessional-decision">
      <ConfessionalDecisionBriefing
        playerIds={options.map((player) => player.id)}
        selectedPlayerIds={[vote1, vote2].filter((id): id is string => id !== null)}
      />
      <section className="rcd-vote-step" aria-labelledby="double-vote-one">
        <h3 id="double-vote-one">{isBellaExtraVote ? 'Normal vote' : 'Vote 1'}</h3>
        <div className="rcd-grid" role="group" aria-label="First elimination vote">
          {options.map((player) => (
            <PlayerCard
              key={`first-${player.id}`}
              player={player}
              selected={vote1 === player.id}
              onSelect={() => setVote1(player.id)}
              danger
              disabled={committing}
            />
          ))}
        </div>
      </section>
      <section className="rcd-vote-step" aria-labelledby="double-vote-two">
        <h3 id="double-vote-two">{isBellaExtraVote ? "Bella's Will vote" : 'Vote 2'}</h3>
        <div className="rcd-grid" role="group" aria-label="Second elimination vote">
          {options.map((player) => (
            <PlayerCard
              key={`second-${player.id}`}
              player={player}
              selected={vote2 === player.id}
              onSelect={() => setVote2(player.id)}
              danger
              disabled={committing}
            />
          ))}
        </div>
      </section>
      <ConfirmTray
        review={
          ready ? `${first.name} · ${second.name}` : !first ? 'Choose Vote 1' : 'Choose Vote 2'
        }
        consequence={presentation.consequence}
        confirmLabel={presentation.confirmLabel}
        disabled={!ready}
        danger
        committing={committing}
        onConfirm={confirm}
      />
    </div>
  )
}

function TieBreakDecision({ presentation, onDecisionCommitted }: Omit<Props, 'decision'>) {
  const dispatch = useAppDispatch()
  const game = useAppSelector((state) => state.game)
  const social = useAppSelector((state) => state.social)
  const alivePlayers = useAppSelector(selectAlivePlayers)
  const tiedIds = game.tiedNomineeIds ?? game.nomineeIds
  const options = alivePlayers.filter((player) => tiedIds.includes(player.id))
  const units = buildConfessionalDecisionUnits(game, options)
  const required =
    game.doubleEviction?.weekActive && !isCupidArrowActive(game)
      ? calculateRequiredDoubleEvictionSlots(tiedIds.length, Boolean(game.pendingEviction))
      : 1
  const isMulti = required > 1
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [committing, setCommitting] = useState(false)
  const selectedUnits = selectedIds
    .map((id) => units.find((unit) => unit.id === id))
    .filter((unit): unit is ConfessionalDecisionUnit => Boolean(unit))
  const ready = selectedUnits.length === required
  const decisionMakerId = game.players.find((player) => player.isUser)?.id
  const strategyInput = {
    decisionMakerId: decisionMakerId ?? '',
    tiedNominees: options,
    players: alivePlayers,
    relationships: social.relationships,
    reality: social.reality,
    week: game.week,
  }
  const recommendation = decisionMakerId ? getTieBreakerRecommendation(strategyInput) : null
  const allianceAdvice = decisionMakerId ? getTieBreakerAllianceAdvice(strategyInput) : []

  function selectNominee(nomineeId: string) {
    const unit = units.find((entry) => entry.memberIds.includes(nomineeId))
    if (!unit || committing) return
    setSelectedIds((current) =>
      current.includes(unit.id)
        ? current
        : required === 1
          ? [unit.id]
          : [...current.filter((id) => id !== unit.id), unit.id].slice(-required)
    )
  }

  function toggle(id: string) {
    if (committing) return
    setSelectedIds((current) => {
      if (current.includes(id)) return current.filter((selectedId) => selectedId !== id)
      if (current.length < required) return [...current, id]
      return [...current.slice(1), id]
    })
  }

  function confirm() {
    if (!ready || committing) return
    setCommitting(true)
    if (isMulti) dispatch(submitDoubleEvictionTieBreak(selectedIds))
    else if (game.awaitingPosTieBreak) dispatch(submitPosTieBreak(selectedIds[0]))
    else dispatch(submitTieBreak(selectedIds[0]))
    onDecisionCommitted(
      `Chose to eliminate ${formatNameList(selectedUnits.map((unit) => unit.label))}.`,
      selectedUnits.flatMap((unit) => unit.memberIds)
    )
  }

  return (
    <div className="rcd-layout" data-testid="required-confessional-decision">
      <ConfessionalDecisionBriefing
        playerIds={units.flatMap((unit) => unit.memberIds)}
        selectedPlayerIds={selectedUnits.flatMap((unit) => unit.memberIds)}
        recommendation={recommendation}
        allianceAdvice={allianceAdvice}
        onUseAdvice={selectNominee}
      />
      <div className="rcd-grid" role="group" aria-label="Tie-break choices">
        {units.map((unit) => (
          <DecisionUnitCard
            key={unit.id}
            unit={unit}
            selected={selectedIds.includes(unit.id)}
            onSelect={() => toggle(unit.id)}
            danger
            disabled={committing}
          />
        ))}
      </div>
      <ConfirmTray
        review={
          ready
            ? formatNameList(selectedUnits.map((unit) => unit.label))
            : `Choose ${required - selectedUnits.length} more`
        }
        consequence={presentation.consequence}
        confirmLabel={presentation.confirmLabel}
        disabled={!ready}
        danger
        committing={committing}
        onConfirm={confirm}
      />
    </div>
  )
}

export default function RequiredConfessionalDecision({
  decision,
  presentation,
  onDecisionCommitted,
}: Props) {
  switch (decision.type) {
    case 'nominations':
      return (
        <NominationsDecision
          presentation={presentation}
          onDecisionCommitted={onDecisionCommitted}
        />
      )
    case 'eviction_vote':
      return (
        <EvictionVoteDecision
          presentation={presentation}
          onDecisionCommitted={onDecisionCommitted}
        />
      )
    case 'double_vote_offer':
      return (
        <DoubleVoteOfferDecision
          presentation={presentation}
          onDecisionCommitted={onDecisionCommitted}
        />
      )
    case 'double_vote':
      return (
        <DoubleVoteDecision presentation={presentation} onDecisionCommitted={onDecisionCommitted} />
      )
    case 'mission_power':
      return (
        <MissionPowerDecision
          key={presentation.key}
          presentation={presentation}
          onDecisionCommitted={onDecisionCommitted}
        />
      )
    case 'mission_immunity_offer':
      return (
        <MissionImmunityDecision
          presentation={presentation}
          onDecisionCommitted={onDecisionCommitted}
        />
      )
    case 'pos_decision':
      return <PosDecision presentation={presentation} onDecisionCommitted={onDecisionCommitted} />
    case 'vip_second_use':
      return (
        <VipSecondUseDecision
          presentation={presentation}
          onDecisionCommitted={onDecisionCommitted}
        />
      )
    case 'pos_save_target':
      return (
        <SaveTargetDecision presentation={presentation} onDecisionCommitted={onDecisionCommitted} />
      )
    case 'replacement_nominee':
      return (
        <ReplacementDecision
          presentation={presentation}
          onDecisionCommitted={onDecisionCommitted}
        />
      )
    case 'tie_break':
      return (
        <TieBreakDecision presentation={presentation} onDecisionCommitted={onDecisionCommitted} />
      )
    default:
      return null
  }
}

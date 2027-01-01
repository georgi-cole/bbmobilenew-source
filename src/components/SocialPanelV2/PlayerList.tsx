import { useState, useRef, useCallback } from 'react'
import type { Player } from '../../types'
import type { RelationshipsMap } from '../../social/types'
import type { RealityDomainState } from '../../social/reality/types'
import {
  isNemesisDisclosedTo,
  selectCanonicalRelationshipView,
} from '../../social/relationshipSemantics'
import { projectRealityAffinity } from '../../social/reality/relationships'
import { isBetrayalBetween } from '../../social/relationshipSemantics'
import { canReadAllianceEvent } from '../../social/reality/allianceHistory'
import { hasRealityRomanticBond } from '../../social/reality/relationshipFacts'
import { getRealityRelationshipLabel, type RelationshipLabel } from './relationshipUtils'
import {
  allianceDisplayLabel,
  getCurrentAlliancesBetween,
  getCurrentPact,
} from '../../social/reality/allianceIdentity'
import PlayerCard from './PlayerCard'

interface PlayerListProps {
  players: Player[]
  /** Hide relationship presentation when the caller has no authoritative read. */
  showRelationshipRead?: boolean
  /** Human player's ID – used to derive affinity values from the relationships map. */
  humanPlayerId?: string
  /** Full social relationships map. Used to extract affinity toward the human. */
  relationships?: RelationshipsMap
  /** IDs that should be rendered as disabled (non-selectable). */
  disabledIds?: ReadonlyArray<string>
  /** Called whenever the selection changes. */
  onSelectionChange?: (
    selectedIds: Set<string>,
    details: { primaryTargetId: string | null }
  ) => void
  /**
   * External controlled selection. When provided, overrides internal selection
   * state for display purposes (controlled mode). If omitted, the component
   * manages selection internally (uncontrolled mode — backwards-compatible).
   */
  selectedIds?: ReadonlySet<string>
  /**
   * Per-target relationship deltas accumulated this session (actorId → sum of
   * delta values from sessionLogs). Used to render the delta arrow in the
   * expanded PlayerCard view.
   */
  /** Plain taps add/remove players while a multi-target action is active. */
  multiSelectEnabled?: boolean
  deltasByTargetId?: ReadonlyMap<string, number>
  /** Fresh relationship shifts caused by the most recently completed action. */
  relationshipPulseDeltas?: ReadonlyMap<string, number>
  /** Multi-target actions use tap-to-toggle selection on touch devices. */
  multiSelect?: boolean
  /** Active Cupid's Arrow partner information, keyed by roster player ID. */
  cupidPartners?: Record<string, { name: string; color: string; isYourPartner: boolean }>
  /** Reality Mode hides the reverse housemate→human edge as private information. */
  playerLimitedRead?: boolean
  reality?: RealityDomainState
  /** Current game day, used to move unknown reads past the opening impression window. */
  currentDay?: number
  rosterDetails?: { competitionPlacements?: readonly string[] }
  onOpenBetrayalEvent?: (eventId: string) => void
}

/**
 * PlayerList — scrollable roster of selectable PlayerCard tiles.
 *
 * Selection semantics:
 *  - Single click → toggles selection (selects when unselected; deselects when selected).
 *    Selecting a player also expands an ExpandedPlayerView beneath their card.
 *  - Ctrl/Cmd + click → toggles the clicked player in/out of multi-select.
 *  - Shift + click → range-selects from the last-focused index to the clicked index
 *    (disabled players in the range are skipped).
 *  - Arrow Up/Down → moves keyboard focus between cards.
 *  - Enter / Space → toggles selection and expands/collapses.
 */
export default function PlayerList({
  players,
  showRelationshipRead = true,
  humanPlayerId,
  relationships,
  disabledIds = [],
  onSelectionChange,
  multiSelectEnabled = false,
  selectedIds: controlledSelectedIds,
  deltasByTargetId,
  relationshipPulseDeltas,
  multiSelect = false,
  cupidPartners,
  playerLimitedRead = false,
  reality,
  currentDay,
  rosterDetails,
  onOpenBetrayalEvent,
}: PlayerListProps) {
  const [internalSelectedIds, setInternalSelectedIds] = useState<Set<string>>(new Set())
  const lastFocusedIndexRef = useRef<number>(-1)
  const containerRef = useRef<HTMLDivElement>(null)

  // When selectedIds prop is provided use it for display; otherwise fall back to internal state.
  const displaySelectedIds = controlledSelectedIds ?? internalSelectedIds

  const updateSelection = useCallback(
    (next: Set<string>, primaryTargetId: string | null) => {
      setInternalSelectedIds(next)
      onSelectionChange?.(next, { primaryTargetId })
    },
    [onSelectionChange]
  )

  function handleSelect(playerId: string, additive: boolean) {
    // Use the authoritative current selection (controlled or internal) for toggle logic.
    const effectiveSelectedIds = controlledSelectedIds ?? internalSelectedIds
    let next: Set<string>
    if (additive || multiSelectEnabled || multiSelect) {
      // Ctrl/Cmd: toggle individual player in/out of multi-select.
      const s = new Set(effectiveSelectedIds)
      if (s.has(playerId)) {
        s.delete(playerId)
      } else {
        s.add(playerId)
      }
      next = s
    } else {
      // Plain tap: select if unselected, deselect (collapse) if already selected.
      next = effectiveSelectedIds.has(playerId) ? new Set<string>() : new Set([playerId])
    }
    updateSelection(next, next.has(playerId) ? playerId : (Array.from(next).at(-1) ?? null))
  }

  function handleShiftSelect(clickedIndex: number) {
    const disabledSet = new Set(disabledIds)
    const clickedPlayer = players[clickedIndex]
    if (clickedPlayer && disabledSet.has(clickedPlayer.id)) return

    const anchor = lastFocusedIndexRef.current < 0 ? 0 : lastFocusedIndexRef.current
    const lo = Math.min(anchor, clickedIndex)
    const hi = Math.max(anchor, clickedIndex)
    const rangeIds = players
      .slice(lo, hi + 1)
      .filter((p) => !disabledSet.has(p.id))
      .map((p) => p.id)
    if (rangeIds.length === 0) return
    updateSelection(new Set(rangeIds), clickedPlayer?.id ?? rangeIds.at(-1) ?? null)
  }

  function handleContainerKeyDown(e: React.KeyboardEvent<HTMLDivElement>) {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    e.preventDefault()
    const buttons = Array.from(
      containerRef.current?.querySelectorAll<HTMLElement>('[role="button"], button.pc') ?? []
    )
    if (buttons.length === 0) return
    const idx = buttons.indexOf(document.activeElement as HTMLElement)
    const next =
      idx === -1
        ? e.key === 'ArrowDown'
          ? 0
          : buttons.length - 1
        : e.key === 'ArrowDown'
          ? Math.min(idx + 1, buttons.length - 1)
          : Math.max(idx - 1, 0)
    buttons[next]?.focus()
    lastFocusedIndexRef.current = next
  }

  return (
    <div ref={containerRef} className="player-list" onKeyDown={handleContainerKeyDown}>
      {players.map((player, index) => {
        const competitionIndex = rosterDetails?.competitionPlacements?.indexOf(player.id) ?? -1
        const disabled = disabledIds.includes(player.id)
        const isSelected = displaySelectedIds.has(player.id)
        const betrayalEvent =
          humanPlayerId && reality
            ? reality.events
                .filter(
                  (event) =>
                    canReadAllianceEvent(event, humanPlayerId) &&
                    isBetrayalBetween(event, humanPlayerId, player.id)
                )
                .sort((left, right) => right.sequence - left.sequence)[0]
            : undefined

        let affinity: number | undefined
        let relationshipLabel: RelationshipLabel | undefined
        let relationshipTags: string[] = []
        let relationshipBondLabels: string[] | undefined
        if (humanPlayerId) {
          const outward = relationships?.[humanPlayerId]?.[player.id]
          const inward = relationships?.[player.id]?.[humanPlayerId]
          if (playerLimitedRead && reality) {
            const edge = reality.relationships[humanPlayerId]?.[player.id]
            const view = selectCanonicalRelationshipView({
              relationships,
              reality,
              actorId: humanPlayerId,
              targetId: player.id,
            })
            const hasRelationshipEvidence =
              edge &&
              (edge.perceivedLabel !== 'UNKNOWN' ||
                edge.familiarity > 0 ||
                edge.lastMeaningfulInteraction !== undefined)
            affinity = hasRelationshipEvidence ? projectRealityAffinity(edge) : undefined
            relationshipLabel = getRealityRelationshipLabel(
              edge,
              view.alliance?.operational,
              currentDay,
              view.isNemesis,
              Boolean(getCurrentPact(reality, humanPlayerId, player.id)),
              hasRealityRomanticBond(reality, humanPlayerId, player.id, false)
            )
            relationshipTags = [...view.visibleTags]
          } else if (playerLimitedRead) {
            // Reality Social is a player-limited read. The reverse
            // housemate → human edge is private state and must not leak into
            // the visible score, ring, label or directional tags.
            affinity = outward?.affinity
            relationshipTags = [...(outward?.tags ?? [])]
          } else {
            // Preserve Normal Social's established mutual-summary presentation.
            if (outward?.affinity !== undefined || inward?.affinity !== undefined) {
              affinity = Math.round(((outward?.affinity ?? 0) + (inward?.affinity ?? 0)) / 2)
            }
            relationshipTags = Array.from(
              new Set([...(outward?.tags ?? []), ...(inward?.tags ?? [])])
            )
          }
          if (!playerLimitedRead && reality) {
            const view = selectCanonicalRelationshipView({
              relationships,
              reality,
              actorId: humanPlayerId,
              targetId: player.id,
            })
            affinity = view.affinity
            relationshipTags = [...view.visibleTags]
          }
          if (reality) {
            relationshipBondLabels = Array.from(
              new Set(
                getCurrentAlliancesBetween(reality, humanPlayerId, player.id).map((alliance) =>
                  allianceDisplayLabel(
                    alliance,
                    isNemesisDisclosedTo(reality, humanPlayerId, player.id) ||
                      ['RIVAL', 'ENEMY', 'ESTRANGED'].includes(
                        reality.relationships[humanPlayerId]?.[player.id]?.perceivedLabel ?? ''
                      )
                  )
                )
              )
            )
          }
        }

        return (
          <div key={player.id}>
            <PlayerCard
              player={player}
              showRelationshipRead={showRelationshipRead}
              selected={isSelected}
              disabled={disabled}
              onSelect={(id, additive, shiftKey) => {
                if (shiftKey) {
                  handleShiftSelect(index)
                } else {
                  lastFocusedIndexRef.current = index
                  handleSelect(id, additive)
                }
              }}
              affinity={affinity}
              relationshipLabel={relationshipLabel}
              affinityDelta={deltasByTargetId?.get(player.id)}
              relationshipPulseDelta={relationshipPulseDeltas?.get(player.id)}
              relationshipTags={relationshipTags}
              relationshipBondLabels={relationshipBondLabels}
              rosterDetails={
                rosterDetails && {
                  competitionPlace: competitionIndex >= 0 ? competitionIndex + 1 : undefined,
                }
              }
              onOpenBetrayalEvent={
                betrayalEvent && onOpenBetrayalEvent
                  ? () => onOpenBetrayalEvent(betrayalEvent.id)
                  : undefined
              }
              cupidPartner={cupidPartners?.[player.id]}
            />
          </div>
        )
      })}
    </div>
  )
}

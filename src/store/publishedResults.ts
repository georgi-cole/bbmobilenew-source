import type { GameState, Phase } from '../types'
import { expandCupidIds } from '../features/twists/cupidArrow'
import { isVoxPopuliActive } from '../features/twists/voxPopuli'
import { compareSocialClock } from '../social/reality/clock'
import type { PublishedResult } from '../types/publishedResult'
export type { PublishedResult, PublishedResultKind } from '../types/publishedResult'

type ResultInput = Omit<PublishedResult, 'id' | 'day'>
type CompetitionPhase = 'loh_comp' | 'pos_comp'

export interface CompetitionPublication {
  gameId: string
  day: number
  phase: CompetitionPhase
  winnerIds: string[]
  lastPlaceId?: string
}

const RESULT_LIMIT = 40

function resultId(day: number, input: ResultInput): string {
  const identity =
    input.contestPart !== undefined
      ? 'part-' + input.contestPart
      : ['safety_used', 'replacement', 'eviction'].includes(input.kind)
        ? JSON.stringify([...input.targetIds].sort())
        : ''
  // Custom contestant IDs need not be wire-safe. Hash only the ID suffix.
  const key = identity
    ? '-' +
      [...identity]
        .reduce(
          (hash, character) => Math.imul(hash ^ character.charCodeAt(0), 16777619),
          2166136261
        )
        .toString(36)
        .replace('-', 'n')
    : ''
  return `result:${day}:${input.kind}${key}`
}

/** Public facts are scoped to this save. Pending challenge, ballot and TV data are private. */
export function recordPublishedResult(game: GameState, input: ResultInput): void {
  if (game.mode === 'survival') return
  const result = { ...input, day: game.week, id: resultId(game.week, input) }
  const retained = game.publishedResults ?? []
  if (retained.some(({ id }) => id === result.id)) return
  game.publishedResults = [...retained, result].slice(-RESULT_LIMIT)
}

export function recordCompetitionPublication(
  game: GameState,
  phase: CompetitionPhase,
  winnerIds: readonly string[],
  lastPlaceId?: string
): void {
  const active = new Set(
    game.players
      .filter(({ status }) => status !== 'evicted' && status !== 'jury')
      .map(({ id }) => id)
  )
  const actorIds = [...new Set(winnerIds)].filter((id) => active.has(id))
  if (!actorIds.length || actorIds[0] !== winnerIds[0]) return
  const vox = phase === 'loh_comp' && isVoxPopuliActive(game)
  const kind = vox
    ? active.size === 4
      ? 'competition'
      : 'immunity'
    : phase === 'loh_comp'
      ? 'loh'
      : 'safety'
  const holderIds = vox && active.size === 4 ? [] : expandCupidIds(game, actorIds)
  recordPublishedResult(game, {
    kind,
    phase: phase === 'loh_comp' ? 'loh_results' : 'pos_results',
    actorIds,
    targetIds: [],
    ...(holderIds.length ? { holderIds } : {}),
    ...(vox &&
    lastPlaceId &&
    active.has(lastPlaceId) &&
    !holderIds.includes(lastPlaceId) &&
    !actorIds.includes(lastPlaceId)
      ? { lastPlaceId }
      : {}),
  })
}

const lohAnnounced = new Set<Phase>([
  'loh_results',
  'democracia_results',
  'social_1',
  'nominations',
  'nomination_results',
  'pre_veto_public_save',
  'pos_comp_announcement',
  'pos_comp',
  'pos_results',
  'pos_ceremony',
  'pos_ceremony_results',
  'social_2',
  'live_vote',
  'eviction_results',
  'week_end',
  'final4_eviction',
])

const safetyAnnounced = new Set<Phase>([
  'pos_results',
  'pos_ceremony',
  'pos_ceremony_results',
  'social_2',
  'live_vote',
  'eviction_results',
  'week_end',
  'final4_eviction',
])

const safetyResolved = new Set<Phase>([
  'pos_ceremony_results',
  'social_2',
  'live_vote',
  'eviction_results',
  'week_end',
])

const nomineesAnnounced = new Set<Phase>([
  'nomination_results',
  'pre_veto_public_save',
  'pos_comp_announcement',
  'pos_comp',
  'pos_results',
  'pos_ceremony',
  'pos_ceremony_results',
  'social_2',
  'live_vote',
  'eviction_results',
  'week_end',
  'final4_eviction',
])

export function recordFinalThreePublication(
  game: GameState,
  part: 1 | 2 | 3,
  winnerId: string
): void {
  recordPublishedResult(game, {
    kind: part === 3 ? (isVoxPopuliActive(game) ? 'immunity' : 'loh') : 'competition',
    phase: part === 1 ? 'final3_comp2' : part === 2 ? 'final3_comp3' : 'final3_decision',
    actorIds: [winnerId],
    targetIds: [],
    ...(part === 3 ? { holderIds: [winnerId] } : {}),
    contestPart: part,
  })
}

export function readPublishedResults(game: GameState): PublishedResult[] {
  if (game.mode === 'survival') return []
  const { phase, week } = game
  const results = [...(game.publishedResults ?? [])].filter(({ day }) => day <= week)
  const knownIds = new Set(results.map(({ id }) => id))
  function recover(day: number, input: ResultInput) {
    const id = resultId(day, input)
    if (knownIds.has(id)) return
    results.push({ ...input, id, day })
    knownIds.add(id)
  }

  // Old saves only recover results for which the engine has committed the
  // public state. The accepted challenge and pending evictee are never read.
  const vox = isVoxPopuliActive(game)
  const hasOpeningResult = results.some(
    (result) =>
      result.day === week &&
      result.contestPart === undefined &&
      (result.kind === 'loh' || result.kind === 'immunity' || result.kind === 'competition')
  )
  if (lohAnnounced.has(phase) && game.lohId && !hasOpeningResult) {
    const actorIds = [...new Set([game.lohId, ...(game.coLohIds ?? [])])]
    const hasImmunity = Boolean(game.voxPopuli?.immunityWinnerId)
    recover(week, {
      kind: vox ? (hasImmunity ? 'immunity' : 'competition') : 'loh',
      phase: phase === 'democracia_results' ? phase : 'loh_results',
      actorIds,
      targetIds: [],
      holderIds: vox && !hasImmunity ? [] : expandCupidIds(game, actorIds),
      ...(vox && game.voxPopuli?.autoNomineeId
        ? { lastPlaceId: game.voxPopuli.autoNomineeId }
        : {}),
    })
  }
  if (safetyAnnounced.has(phase) && game.posWinnerId) {
    recover(week, {
      kind: 'safety',
      phase: 'pos_results',
      actorIds: [game.posWinnerId],
      holderIds: expandCupidIds(game, [game.posWinnerId]),
      targetIds: [],
    })
  }
  const nominations = game.currentWeekNominationRecord
  if (nomineesAnnounced.has(phase) && nominations?.week === week && nominations.nomineeIds.length) {
    recover(week, {
      kind: 'nominations',
      phase: 'nomination_results',
      actorIds: vox ? [] : [...new Set([nominations.lohId, ...(game.coLohIds ?? [])])],
      targetIds: nominations.nomineeIds,
    })
  }
  if (game.publicSavedNomineeId && game.publicModeEnabled) {
    recover(week, {
      kind: 'public_save',
      phase: 'pre_veto_public_save',
      actorIds: [],
      targetIds: expandCupidIds(game, [game.publicSavedNomineeId]),
    })
  }
  for (const history of game.history ?? []) {
    if (
      history.type === 'seasonReceipt:publicSave' &&
      history.week < week &&
      history.week >= week - 2 &&
      typeof history.data.playerId === 'string'
    ) {
      recover(history.week, {
        kind: 'public_save',
        phase: 'pre_veto_public_save',
        actorIds: [],
        targetIds: [history.data.playerId],
      })
    }
  }
  if (safetyResolved.has(phase) && game.povSavedId && game.posWinnerId) {
    const targetIds = expandCupidIds(game, [game.povSavedId])
    if (
      !results.some(
        (result) =>
          result.day === week &&
          result.kind === 'safety_used' &&
          targetIds.every((id) => result.targetIds.includes(id))
      )
    ) {
      recover(week, {
        kind: 'safety_used',
        phase: 'pos_ceremony_results',
        actorIds: [game.posWinnerId],
        targetIds,
      })
    }
  }
  const replacementIds = vox
    ? game.voxPopuli?.lastReplacementNomineeIds
    : game.replacementNomineeIds
  if (
    safetyResolved.has(phase) &&
    replacementIds?.length &&
    !results.some(({ kind, day }) => kind === 'replacement' && day === week)
  ) {
    recover(week, {
      kind: 'replacement',
      phase: 'pos_ceremony_results',
      actorIds: [],
      targetIds: replacementIds,
    })
  }
  for (const part of [1, 2, 3] as const) {
    if (!phase?.startsWith('final3') && !phase?.startsWith('jury')) break
    const outcome =
      part === 1
        ? game.finalThree?.part1
        : part === 2
          ? game.finalThree?.part2
          : game.finalThree?.part3
    if (outcome?.winnerId != null) {
      recover(week, {
        kind: part === 3 ? (vox ? 'immunity' : 'loh') : 'competition',
        phase: part === 1 ? 'final3_comp2' : part === 2 ? 'final3_comp3' : 'final3_decision',
        actorIds: [outcome.winnerId],
        targetIds: [],
        contestPart: part,
      })
    }
  }

  return results.sort(compareSocialClock).slice(-RESULT_LIMIT)
}

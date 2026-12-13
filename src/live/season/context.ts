import type { GameState } from '../../types'
import type { SocialState } from '../../social/types'
import type { FinaleState } from '../../store/finaleSlice'
import type { LanguagePreference } from '../../i18n/languages'
import { resolveLanguagePreference } from '../../i18n/languages'
import { visibleRealityEvents } from '../../social/reality/events'
import { retrieveMemories } from '../../social/reality/memory'
import { hasHouseWelcomeSafety } from '../../features/houseWelcome'
import { isBellaHeirImmune } from '../../features/twists/bellasWill'
import type { LiveSeasonContext } from './protocol'
export { getLiveSeasonContextKey } from './protocol'

export interface LiveSeasonContextState {
  game: GameState
  social: Pick<SocialState, 'reality'>
  finale?: Pick<FinaleState, 'isComplete' | 'finalistIds'>
  settings?: { localization?: { language?: LanguagePreference } }
}

const clean = (value: string, length = 120) => value.slice(0, length)
const number = (value: number) => (Number.isFinite(value) ? Math.round(value * 100) / 100 : 0)

/**
 * This is a local-development projection, not an authenticated production state.
 * Only the selected contestant's knowledge crosses the provider boundary. Future
 * ballots, nomination plans, raw TV queues and other actors' secrets never do.
 */
export function buildLiveSeasonContext(
  state: LiveSeasonContextState,
  targetId: string
): LiveSeasonContext | null {
  const { game } = state
  const human = game.players.find((player) => player.isUser)
  const target = game.players.find((player) => player.id === targetId && !player.isUser)
  if (!human || !target || !game.liveSeason?.enabled) return null
  const active = game.players.filter((player) => !['evicted', 'jury'].includes(player.status))
  const activeIds = active.map((player) => player.id)
  const domain = state.social.reality
  const visibleEvents = visibleRealityEvents(domain, { actorId: targetId })
  const eventsById = new Map(visibleEvents.map((event) => [event.id, event]))
  const knownCast = new Set(game.players.map((player) => player.id))
  const ownEdges = domain.relationships[targetId] ?? {}
  const relationshipIds = [
    human.id,
    ...activeIds.filter((id) => id !== human.id && id !== targetId),
  ]
  const twinPresent = ['lia', 'ali'].every((id) => knownCast.has(id))
  const twinsPublic =
    game.twinShockDiscoveredByUser === true ||
    game.players.some((player) => player.twinMode === 'combined') ||
    (twinPresent &&
      (!game.twinShock || game.twinShock.status === 'inactive' || game.twinShockConsumed === true))
  const immuneIds = active
    .filter(
      (player) =>
        player.id === game.lohId ||
        game.coLohIds?.includes(player.id) ||
        player.id === game.povSavedId ||
        game.povProtectedIds?.includes(player.id) ||
        hasHouseWelcomeSafety(game, player.id) ||
        isBellaHeirImmune(game, player.id) ||
        game.storeNominationProtections?.some(
          (entry) => entry.week === game.week && entry.targetId === player.id
        )
    )
    .map((player) => player.id)
  const allies = [
    ...new Set(
      Object.values(domain.alliances)
        .filter(
          (alliance) =>
            alliance.memberIds.includes(targetId) &&
            ['ACTIVE', 'PROBATIONARY', 'FRACTURED'].includes(alliance.status)
        )
        .flatMap(
          (alliance) => alliance.rosterKnowledgeByActor?.[targetId]?.memberIds ?? alliance.memberIds
        )
    ),
  ].filter((id) => id !== targetId && knownCast.has(id))

  return {
    seasonId: game.gameId,
    day: game.week,
    phase: game.phase,
    language: resolveLanguagePreference(
      state.settings?.localization?.language ?? 'system'
    ).startsWith('bg')
      ? 'bg'
      : 'en',
    humanId: human.id,
    humanActive: activeIds.includes(human.id),
    gameOver:
      state.finale?.isComplete === true || game.players.some((player) => player.isWinner === true),
    cast: game.players.map((player) => ({
      id: player.id,
      name: clean(player.name, 80),
      status: player.status,
      isHuman: Boolean(player.isUser),
      ...(player.sex ? { sex: clean(player.sex, 40) } : {}),
      ...(player.twinMode === 'combined' ? { combinedTwins: true } : {}),
    })),
    activeIds,
    lohId: game.lohId,
    nomineeIds: [...game.nomineeIds],
    safetyWinnerId: game.posWinnerId ?? null,
    safetySavedId: game.povSavedId ?? null,
    immuneIds,
    juryIds: game.players
      .filter((player) => player.status === 'jury' && player.tribunalEligible !== false)
      .map((player) => player.id),
    finalistIds: state.finale?.finalistIds.length
      ? [...state.finale.finalistIds]
      : activeIds.length <= 3
        ? [...activeIds]
        : [],
    twinsPublic,
    publicVote: game.publicModeEnabled === true,
    coLohIds: [...(game.coLohIds ?? [])],
    specialSafety: game.specialVeto?.activeType ?? null,
    doubleEviction: game.doubleEviction?.weekActive === true,
    actor: {
      id: targetId,
      allies,
      relationships: relationshipIds
        .filter((id) => ownEdges[id])
        .slice(0, 8)
        .map((id) => {
          const edge = ownEdges[id]
          return {
            targetId: id,
            label: edge.perceivedLabel,
            warmth: number(edge.warmth),
            trust: number(edge.trust),
            loyalty: number(edge.loyalty),
            respect: number(edge.respect),
            suspicion: number(edge.suspicion),
            resentment: number(edge.resentment),
            familiarity: number(edge.familiarity),
          }
        }),
      beliefs: Object.values(domain.beliefsByOwner[targetId] ?? {})
        .filter(
          (belief) => belief.ownerId === targetId && ['ACTIVE', 'DOUBTED'].includes(belief.status)
        )
        .sort((a, b) => b.lastUpdatedDay - a.lastUpdatedDay || b.confidence - a.confidence)
        .slice(0, 6)
        .map((belief) => ({
          kind: clean(belief.propositionType),
          about: belief.subjectIds.filter((id) => knownCast.has(id)).slice(0, 8),
          value: typeof belief.value === 'string' ? clean(belief.value, 240) : belief.value,
          confidence: number(belief.confidence),
          status: belief.status,
        })),
      promises: Object.values(domain.promises)
        .filter(
          (promise) =>
            promise.promisorId === targetId ||
            promise.beneficiaryIds.includes(targetId) ||
            promise.witnessIds.includes(targetId)
        )
        .slice(-8)
        .map((promise) => ({
          kind: clean(promise.kind),
          promisorId: promise.promisorId,
          beneficiaryIds: promise.beneficiaryIds.slice(0, 8),
          status: promise.status,
        })),
      events: visibleEvents.slice(-8).map((event) => ({
        day: event.day,
        phase: clean(event.phase, 64),
        kind: clean(event.type),
        actorId: event.actorId ?? '',
        targetIds: event.targetIds.slice(0, 8),
        outcome: event.outcome,
      })),
      memories: retrieveMemories(domain, targetId, {
        day: game.week,
        participantIds: [human.id],
        limit: 6,
      })
        .filter((memory) => memory.ownerId === targetId && eventsById.has(memory.eventId))
        .map((memory) => {
          const event = eventsById.get(memory.eventId)!
          return {
            day: memory.day,
            kind: clean(event.type),
            actorId: event.actorId ?? '',
            targetIds: event.targetIds.slice(0, 8),
            source: memory.sourceType,
            confidence: number(memory.confidence),
          }
        }),
    },
  }
}

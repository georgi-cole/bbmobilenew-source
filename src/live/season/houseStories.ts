import { createDraft, finishDraft } from 'immer'
import {
  resolveRealityPromise,
  upsertRealityPromise,
  upsertRealityThread,
} from '../../social/reality/commitments'
import { appendRealityEvent } from '../../social/reality/events'
import { addRealityFact, learnRealityFact } from '../../social/reality/knowledge'
import { remember } from '../../social/reality/memory'
import { createRealityGrievance } from '../../social/reality/relationshipForms'
import { applyRealityRelationshipChange } from '../../social/reality/relationships'
import type {
  RealityDomainState,
  RealityHouseStoryBeat,
  RealityMemory,
  RealitySocialEvent,
  RelationshipDimension,
} from '../../social/reality/types'
import { getSocialPersonality } from '../../social/socialPersonalityBank'
import { seededUnit } from '../../social/socialStrategyShared'
import type { GameState } from '../../types'
import { houseStoryBeatText, houseStoryThreadIds } from './houseStoryCopy'

type StoryGame = Pick<GameState, 'gameId' | 'liveSeason' | 'phase' | 'players' | 'seed' | 'week'>
type Scene = Pick<RealityHouseStoryBeat, 'kind' | 'actorId' | 'targetId' | 'subjectId'>
type RelationshipPair = { sourceId: string; targetId: string }

const isPresent = (player: StoryGame['players'][number]) =>
  player.status !== 'evicted' && player.status !== 'jury'

function chooseCast(game: StoryGame, domain: RealityDomainState) {
  const remaining = game.players.filter((player) => !player.isUser && isPresent(player))
  if (remaining.length < 3) return null
  function pick(role: string, score: (id: string) => number) {
    const ranked = remaining
      .map((player) => ({
        player,
        score: score(player.id) + seededUnit(game.seed, `house-story:${role}:${player.id}`) * 0.3,
      }))
      .sort((a, b) => b.score - a.score || a.player.id.localeCompare(b.player.id))
    const { player } = ranked[0]
    remaining.splice(remaining.indexOf(player), 1)
    return player.id
  }
  const keeper = pick('keeper', (id) => {
    const { deceptionComfort, strategicCalculation } = getSocialPersonality(id)
    return deceptionComfort * 0.65 + strategicCalculation * 0.35
  })
  const confidant = pick('confidant', (id) => {
    const { warmth, loyalty } = getSocialPersonality(id)
    return warmth * 0.45 + loyalty * 0.35 + (domain.relationships[id]?.[keeper]?.trust ?? 0) / 150
  })
  const partner = pick('partner', (id) => {
    const { strategicCalculation, socialEnergy } = getSocialPersonality(id)
    return strategicCalculation * 0.6 + socialEnergy * 0.4
  })
  return { keeper, confidant, partner }
}

function sceneMemory(event: RealitySocialEvent, ownerId: string): RealityMemory {
  return {
    id: `memory:${ownerId}:${event.id}`,
    ownerId,
    eventId: event.id,
    day: event.day,
    phase: event.phase,
    participantIds: [...event.participantIds],
    sourceType: event.participantIds.includes(ownerId) ? 'DIRECT' : 'WITNESSED',
    sourceChain: event.actorId ? [event.actorId] : [],
    confidence: 1,
    importance: 0.72,
    surprise: 0.45,
    emotionalValence: 0,
    emotionalIntensity: 0.58,
    secrecy: event.visibility === 'PAIR_ONLY' ? 0.9 : 0,
    strategicRelevance: 0.7,
    visibility: event.visibility,
    tags: [...event.tags],
    relatedPromiseIds: [...event.relatedPromiseIds],
    relatedSecretIds: [],
    recallStrength: 1,
  }
}

/** Advance the authored social scenes once at a game-clock boundary. Model and UI
 * availability do not participate. Ceremonies and votes keep their normal authority. */
export function advanceLiveHouseStories(game: StoryGame, reality: RealityDomainState) {
  const { week: day, phase } = game
  if (game.liveSeason?.houseStoryVersion !== 1 || (phase !== 'social_1' && phase !== 'social_2'))
    return null

  const ids = houseStoryThreadIds(game.gameId)
  const confidence = reality.threads[ids.confidence]
  const cooperation = reality.threads[ids.cooperation]
  if (cooperation && (cooperation.status !== 'OPEN' || !confidence)) return null

  const at = { day, phase }
  const present = new Set(game.players.filter(isPresent).map((player) => player.id))
  const names = new Map(game.players.map(({ id, name }) => [id, name]))
  const domain = createDraft(reality)
  const changedRelationshipPairs: RelationshipPair[] = []
  const publicBeats: RealityHouseStoryBeat[] = []
  const finish = () => ({ domain: finishDraft(domain), changedRelationshipPairs, publicBeats })
  const promiseId = `${ids.confidence}:promise`

  function record(
    scene: Scene,
    visibility: RealityHouseStoryBeat['visibility'],
    threadIds: string[]
  ) {
    const beat = { ...at, ...scene, visibility }
    const participantIds = [scene.actorId, scene.targetId]
    const witnessIds =
      visibility === 'HOUSE_PUBLIC' ? [...present].filter((id) => !participantIds.includes(id)) : []
    const event = appendRealityEvent(domain, {
      ...at,
      type: `LIVE_STORY_${scene.kind.toUpperCase()}`,
      ...(scene.kind !== 'departure' ? { actorId: scene.actorId } : {}),
      targetIds: [scene.targetId],
      participantIds,
      witnessIds,
      visibility,
      outcome: scene.kind === 'departure' ? 'SYSTEM' : 'SUCCESS',
      reason: houseStoryBeatText(beat, (id) => names.get(id) ?? id, false),
      tags: ['LIVE_HOUSE_STORY', scene.kind],
      relatedFactIds: [],
      relatedPromiseIds: threadIds.includes(ids.confidence) ? [promiseId] : [],
      relatedThreadIds: [...threadIds],
      publicEligible: false,
      juryEligible: false,
    })
    if (visibility === 'HOUSE_PUBLIC') publicBeats.push({ ...beat, eventId: event.id })
    for (const id of threadIds) {
      const thread = domain.threads[id]
      if (thread) (thread.houseStoryBeats ??= []).push({ ...beat, eventId: event.id })
    }
    for (const id of participantIds) {
      if (present.has(id)) remember(domain, sceneMemory(event, id))
    }
    return event
  }

  function change(
    event: RealitySocialEvent,
    sourceId: string,
    targetId: string,
    deltas: Partial<Record<RelationshipDimension, number>>,
    anchor?: 'positive' | 'negative'
  ) {
    applyRealityRelationshipChange(domain, {
      ...at,
      sourceId,
      targetId,
      deltas,
      eventId: event.id,
      anchor,
    })
    const bySource = (event.relationshipDeltas ??= {})
    bySource[sourceId] ??= {}
    bySource[sourceId][targetId] = { ...deltas }
    changedRelationshipPairs.push({ sourceId, targetId })
  }

  if (!confidence || !cooperation) {
    if (confidence || cooperation || day !== 1 || phase !== 'social_1') return null
    const cast = chooseCast(game, reality)
    if (!cast) return null
    const { keeper, confidant, partner } = cast
    const promise = record(
      { kind: 'confidence', actorId: keeper, targetId: confidant },
      'PAIR_ONLY',
      [ids.confidence]
    )
    upsertRealityPromise(domain, {
      id: promiseId,
      kind: 'keep_confidence',
      promisorId: keeper,
      beneficiaryIds: [confidant],
      witnessIds: [],
      createdAt: at,
      stakes: 0.65,
      scope: { sourceEventId: promise.id },
      status: 'ACTIVE',
      visibility: 'PAIR_ONLY',
    })
    change(promise, confidant, keeper, { trust: 5, warmth: 3 }, 'positive')
    const offer = record({ kind: 'offer', actorId: partner, targetId: keeper }, 'HOUSE_PUBLIC', [
      ids.cooperation,
    ])
    change(offer, partner, keeper, { trust: 3, strategicValue: 5 })
    for (const [id, type, event, stage, relatedPromiseIds] of [
      [ids.confidence, 'LIVE_CONFIDENCE', promise, 'PROMISED', [promiseId]],
      [ids.cooperation, 'LIVE_COOPERATION', offer, 'OFFERED', []],
    ] as const) {
      upsertRealityThread(domain, {
        id,
        type,
        participantIds: [...event.participantIds],
        observerIds: [],
        triggerEventId: event.id,
        stage,
        importance: 0.78,
        urgency: 0.65,
        continuationActionIds: [],
        relatedPromiseIds: [...relatedPromiseIds],
        relatedSecretIds: [],
        status: 'OPEN',
        houseStoryBeats: [
          {
            ...at,
            eventId: event.id,
            kind: stage === 'PROMISED' ? 'confidence' : 'offer',
            actorId: event.participantIds[0],
            targetId: event.participantIds[1],
            visibility: stage === 'PROMISED' ? 'PAIR_ONLY' : 'HOUSE_PUBLIC',
          },
        ],
      })
    }
    return finish()
  }

  const [keeper, confidant] = confidence.participantIds
  const [partner] = cooperation.participantIds
  if (!keeper || !confidant || !partner) return null
  const sharedThreads = [ids.confidence, ids.cooperation]
  const departed = [keeper, confidant, partner].find((id) => !present.has(id))
  const words = domain.threads[ids.confidence]
  const deal = domain.threads[ids.cooperation]

  if (departed) {
    const event = record(
      { kind: 'departure', actorId: partner, targetId: keeper, subjectId: departed },
      'HOUSE_PUBLIC',
      [ids.cooperation]
    )
    resolveRealityPromise(domain, promiseId, 'VOID', at, event.id)
    words.status = 'EXPIRED'
    deal.status = 'EXPIRED'
    return finish()
  }

  if (confidence.stage === 'PROMISED' && (phase === 'social_2' || day > 1)) {
    // Sharing the original confidence breaches the promise. The claim about a
    // named target is an embellishment, separate from the actual disclosure.
    const leak = record(
      { kind: 'leak', actorId: keeper, targetId: partner, subjectId: confidant },
      'PAIR_ONLY',
      sharedThreads
    )
    const factId = `fact:claim:${leak.id}`
    addRealityFact(domain, {
      id: factId,
      propositionType: 'RUMOUR_CLAIM',
      subjectIds: [confidant, partner],
      objectId: keeper,
      value: leak.reason,
      ...at,
      visibility: 'PAIR_ONLY',
      participantIds: [...leak.participantIds],
      witnessIds: [],
      viewerVisible: false,
      publicVisible: false,
      juryVisible: false,
      sourceEventId: leak.id,
    })
    leak.relatedFactIds.push(factId)
    learnRealityFact(domain, {
      ownerId: partner,
      factId,
      memory: sceneMemory(leak, partner),
      confidence: 0.5,
    })
    change(leak, partner, confidant, { suspicion: 6 })

    // The beneficiary learns about the breach directly from the recipient.
    // Both disclosures are committed together before surfacing the outcome.
    const report = record(
      { kind: 'report', actorId: partner, targetId: confidant, subjectId: keeper },
      'PAIR_ONLY',
      sharedThreads
    )
    resolveRealityPromise(domain, promiseId, 'BROKEN', { ...at }, leak.id)
    createRealityGrievance(domain, {
      id: `${promiseId}:grievance`,
      holderId: confidant,
      againstId: keeper,
      causeEventId: report.id,
      severity: 46,
      at,
    })
    change(report, confidant, keeper, { trust: -10, resentment: 12, suspicion: 6 }, 'negative')
    words.stage = 'LEAKED'
    deal.stage = 'TESTED'
    return finish()
  }

  const latest = confidence.houseStoryBeats?.at(-1)
  if (!latest || day <= latest.day) return null
  if (confidence.stage === 'LEAKED') {
    const confrontation = record(
      { kind: 'confrontation', actorId: confidant, targetId: keeper, subjectId: partner },
      'HOUSE_PUBLIC',
      sharedThreads
    )
    const personality = getSocialPersonality(keeper)
    const admits =
      personality.loyalty + seededUnit(game.seed, `house-story:admission:${keeper}`) * 0.35 >=
      personality.deceptionComfort
    const response = record(
      { kind: admits ? 'admission' : 'deflection', actorId: keeper, targetId: confidant },
      'HOUSE_PUBLIC',
      sharedThreads
    )
    const leakId = confidence.houseStoryBeats?.find((beat) => beat.kind === 'leak')?.eventId
    const belief = leakId
      ? domain.beliefsByOwner[partner]?.[`belief:${partner}:fact:claim:${leakId}`]
      : undefined
    if (belief) {
      belief.status = admits ? 'DISPROVEN' : 'DOUBTED'
      belief.confidence = admits ? 0 : Math.min(belief.confidence, 0.25)
      belief.lastUpdatedDay = day
    }
    change(confrontation, partner, keeper, { trust: -8, suspicion: 10 }, 'negative')
    change(response, partner, confidant, { suspicion: -4 })
    words.stage = 'CONFRONTED'
    deal.stage = 'RECONSIDERING'
    return finish()
  }

  if (confidence.stage === 'CONFRONTED') {
    const trust = reality.relationships[partner]?.[keeper]?.trust ?? 0
    const { forgiveness } = getSocialPersonality(partner)
    const withdraws = trust < 5 || forgiveness < 0.5
    const event = record(
      { kind: withdraws ? 'withdrawal' : 'conditions', actorId: partner, targetId: keeper },
      'HOUSE_PUBLIC',
      sharedThreads
    )
    change(
      event,
      partner,
      keeper,
      {
        trust: withdraws ? -8 : -3,
        strategicValue: withdraws ? -12 : -5,
        suspicion: withdraws ? 5 : 2,
      },
      'negative'
    )
    words.stage = 'CONSEQUENCES'
    words.status = 'RESOLVED'
    deal.stage = withdraws ? 'WITHDRAWN' : 'CONDITIONAL'
    deal.status = 'RESOLVED'
    return finish()
  }
  return null
}

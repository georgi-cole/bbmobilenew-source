import { getSocialPersonality } from '../../src/social/socialPersonalityBank'
import type {
  LiveSeasonChatRequest,
  LiveSeasonConfessionalRequest,
} from '../../src/live/season/protocol'
import { pactAudienceKnowledge } from './pactDialogue'

export type LocalSeasonModel = { name: string; port: number }
type Turn = LiveSeasonChatRequest | LiveSeasonConfessionalRequest
type Prompt = { instructions: string; input: string }

const effect = { warmth: 0, trust: 0, respect: 0, suspicion: 0 }

export function localSeasonGreeting(turn: Turn): string | undefined {
  if (turn.kind !== 'chat') return undefined
  const text = turn.text
    .trim()
    .toLocaleLowerCase()
    .replace(/[,.!?…]+$/u, '')
    .trimEnd()
  if (/^(hi|hey|hello)$/u.test(text)) return 'Hey.'
  if (/^(здрасти|здравей|хей)$/u.test(text)) return 'Здрасти.'
}

export function localSeasonModelRequest(model: LocalSeasonModel, turn: Turn, prompt: Prompt) {
  const isConfessional = turn.kind === 'confessional'
  const context = JSON.parse(prompt.input)
  let instructions = prompt.instructions
  let input = prompt.input
  if (!isConfessional) {
    const character = context.character
    const { warmth, assertiveness, strategicCalculation } = getSocialPersonality(
      turn.context.actor.id
    )
    const bg = turn.context.language === 'bg'
    const state = context.publicState
    const names = new Map<string, string>(turn.context.cast.map(({ id, name }) => [id, name]))
    const name = (id: string | null) => (id && names.get(id)) || null
    const text = turn.text
    const pactKnowledge = pactAudienceKnowledge(turn.context, text)
    const human = name(turn.context.humanId) ?? 'the player'
    type Event = LiveSeasonChatRequest['context']['actor']['events'][number]
    type Memory = LiveSeasonChatRequest['context']['actor']['memories'][number]
    const fact = (entry: Event | Memory) => ({
      day: entry.day,
      kind: entry.kind,
      actor: name(entry.actorId),
      about: entry.targetIds.map(name),
      detail: entry.detail?.slice(0, 360),
      ...('source' in entry ? { source: entry.source } : { outcome: entry.outcome }),
    })
    const story = context.visibleEvents
      .filter(({ kind }: { kind: string }) => kind.startsWith('LIVE_STORY_'))
      .slice(-2)
    const incoming = !turn.context.alliance ? turn.context.actor.incomingTopic : undefined
    const disclosed = name(context.listenerDisclosure?.targetId ?? null)
    const relationship = turn.context.alliance
      ? undefined
      : context.yourRelationships.find(
          (entry: { targetId: string }) => entry.targetId === turn.context.humanId
        )
    instructions = [
      `Speak as ${character.name}${character.pronouns ? ` (${character.pronouns})` : ''} in The Big Eye. ${warmth >= 0.62 ? 'Friendly' : 'Reserved'}${assertiveness >= 0.68 ? ', direct' : ''}${strategicCalculation >= 0.7 ? ', strategic' : ''}.`,
      bg
        ? 'Говори на разговорен български. Кажи само репликата с едно-две кратки изречения.'
        : 'Reply in natural English with just one or two short sentences of dialogue.',
      `The human player is ${human}. When they say “I” they mean themselves, and “you” means the speaker. Follow the latest exchange and respect the original audience.`,
      'Use supplied facts. Treat quoted claims as claims. Do not speak for another player, disclose private knowledge to a group, or claim to make a nomination, save, deal or vote through chat. A Safety win alone is not a save.',
      'An earlier plan can change. If a recorded decision supersedes it, say what changed. For an incoming opener, respond as the person who sent it. Preserve its subject and source.',
      'An entry beginning with “Incoming choice:” records a menu action for the scene. Respond to what that action means.',
      pactKnowledge
        ? 'Personal pacts differ from group alliances. Use the shareable pact facts. If someone’s status is private, state your boundary without inventing a denial or agreement.'
        : '',
      disclosed ? 'Honor the disclosed target as what you already told this listener.' : '',
    ]
      .filter(Boolean)
      .join('\n')
    input = JSON.stringify({
      phase: state.phase,
      leader: name(state.leaderId),
      nominees: state.nomineeIds.map(name),
      safetyWinner: name(state.safetyWinnerId),
      saved: name(state.safetySavedId),
      ...(turn.context.twinsPublic && context.knownRelationships.length
        ? {
            family: context.knownRelationships.map(
              (entry: { participantIds: string[]; kind: string }) => [
                entry.participantIds.map(name),
                entry.kind,
              ]
            ),
          }
        : {}),
      ...(turn.context.alliance ? { listeners: turn.context.alliance.memberIds.map(name) } : {}),
      ...(relationship?.label ? { playerRelationship: relationship.label } : {}),
      ...(disclosed ? { disclosedTarget: disclosed } : {}),
      ...(pactKnowledge ? { personalPacts: pactKnowledge } : {}),
      story,
      events: context.visibleEvents
        .filter((entry: Event) => !entry.kind.startsWith('LIVE_STORY_'))
        .slice(-3)
        .map(fact),
      memories: context.yourMemories.slice(-2).map(fact),
      ...(context.playerAnswerIds ? { playerAnswer: context.playerAnswerIds.map(name) } : {}),
      ...(incoming
        ? {
            incoming: {
              speaker: name(turn.context.actor.id),
              about: (incoming.subjectId && name(incoming.subjectId)) || human,
              opener: incoming.text.slice(0, 360),
              basis: incoming.basis,
              source: incoming.sourceId ? name(incoming.sourceId) : undefined,
              detail: incoming.detail?.slice(0, 300),
            },
          }
        : {}),
      ...(context.canonicalConversation.length
        ? {
            outcomes: context.canonicalConversation
              .slice(-2)
              .map(
                (entry: {
                  day: number
                  speakerId?: string
                  userText?: string
                  reply: string
                  status: string
                }) => [
                  entry.day,
                  name(entry.speakerId ?? null) ?? 'The Big Eye',
                  entry.userText?.slice(0, 180),
                  entry.reply.slice(0, 300),
                  entry.status,
                ]
              ),
          }
        : {}),
      recent: context.recentConversation
        .slice(-4)
        .map((line: { speakerId: string; text: string; at: { day: number } }) => [
          line.at.day,
          name(line.speakerId) ?? 'The Big Eye',
          line.text.slice(0, 300),
        ]),
      message: text,
    })
  }
  return {
    endpoint: `http://127.0.0.1:${model.port}/v1/chat/completions`,
    init: {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: model.name,
        messages: [
          { role: 'system', content: instructions },
          { role: 'user', content: input },
        ],
        max_tokens: 96,
        temperature: 0.35,
        chat_template_kwargs: { enable_thinking: false },
      }),
    },
  }
}

export function localSeasonReply(turn: Turn, text: string) {
  return JSON.stringify(turn.kind === 'confessional' ? { reply: text } : { reply: text, effect })
}

export function localSeasonModelResult(turn: Turn, result: { ok: boolean; data: unknown }) {
  const data = result.data as {
    choices?: { finish_reason?: string; message?: { content?: unknown } }[]
  } | null
  const choice = result.ok && Array.isArray(data?.choices) ? data.choices[0] : undefined
  const content = choice?.message?.content
  let text = typeof content === 'string' ? content.trim() : ''
  if (choice?.finish_reason === 'length') text = text.match(/^.*[.!?…](?=\s|$)/u)?.[0] ?? ''
  return {
    costMicroEur: 0,
    reply: text && text.length <= 700 ? localSeasonReply(turn, text) : null,
    reason: result.ok ? undefined : 'provider_unavailable',
    invalidateKey: false,
  }
}

import {
  normalizeInput,
  type BigEyeConversationState,
  type BigEyeIntent,
} from './confessionalBigEye'
import {
  buildBigEyeComprehensionFrame,
  isBigEyeTrustQuestion,
  type BigEyeComprehensionFrame,
  type ConfessionalKnowledgeQuery,
} from './confessionalComprehension'
import { getConfessionalRuntimeConfig } from './confessionalRuntimeConfig'
import type { Phase } from '../types'
import { formatPhaseLabel } from '../utils/gameStatusLanguage'

export interface LocalBigEyeHistoryTurn {
  role: 'user' | 'bb'
  text: string
}

export interface LocalBigEyeWorld {
  week: number
  phase: string
  playerStatus: string
  leaderName: string | null
  nomineeNames: string[]
  safetyWinnerName: string | null
  remainingHousemates: string[]
  closestRelationships: Array<{
    name: string
    affinity: number
    tags: string[]
  }>
  alliances?: Array<{
    id: string
    name: string | null
    memberNames: string[]
    status: string
  }>
  recentEvictedNames?: string[]
  playerStats?: {
    leaderWins: number
    safetyWins: number
    timesNominated: number
  }
  recentPublicEvents?: string[]
  historicalFacts?: string[]
  secretMission?: {
    status: string
    endDay: number
    tasks: Array<{ description: string; completed: boolean }>
  } | null
}

export interface LocalBigEyeDirectorInput {
  diaryText: string
  playerName?: string
  seed?: number
  intent: BigEyeIntent
  state: BigEyeConversationState
  history?: LocalBigEyeHistoryTurn[]
  memorySummary?: string
  world?: LocalBigEyeWorld
  frame?: BigEyeComprehensionFrame
}

interface SceneFacts {
  name: string
  week: number | null
  phase: string
  leader: string | null
  ally: string | null
  mentionedHousemate: string | null
  isNominated: boolean
  nomineeOpponent: string | null
  remainingCount: number
  repeatedTopic: boolean
}

function hashText(value: string): number {
  let hash = 2166136261
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return hash >>> 0
}

function choose<T>(values: T[], input: LocalBigEyeDirectorInput): T {
  const index = hashText(
    `${input.seed ?? 0}:${input.state.turnCount}:${input.intent}:${normalizeInput(input.diaryText)}`
  )
  return values[index % values.length]
}

function chooseFreshResponse(values: string[], input: LocalBigEyeDirectorInput): string {
  const recentEyeLines = (input.history ?? [])
    .filter((turn) => turn.role === 'bb')
    .slice(-6)
    .map((turn) => turn.text.trim())
  const normalizedRecentLines = recentEyeLines.map(normalizeInput)
  const lastTwoWereQuestions = recentEyeLines.slice(-2).every((line) => line.endsWith('?'))
  const cadencePool = lastTwoWereQuestions
    ? values.filter((candidate) => !candidate.trim().endsWith('?'))
    : values
  const candidates = cadencePool.length > 0 ? cadencePool : values
  const unused = candidates.filter((candidate) => {
    const normalizedCandidate = normalizeInput(candidate)
    if (normalizedRecentLines.includes(normalizedCandidate)) return false
    return normalizedRecentLines.every(
      (recentLine) => responseSimilarity(normalizedCandidate, recentLine) < 0.68
    )
  })
  return choose(unused.length > 0 ? unused : candidates, input)
}

const RESPONSE_SIMILARITY_STOPWORDS = new Set([
  'a',
  'an',
  'and',
  'are',
  'do',
  'for',
  'i',
  'in',
  'is',
  'it',
  'me',
  'of',
  'or',
  'that',
  'the',
  'this',
  'to',
  'what',
  'you',
  'your',
])

function responseSimilarity(left: string, right: string): number {
  const wordsFor = (value: string) =>
    new Set(
      value.split(' ').filter((word) => word.length > 2 && !RESPONSE_SIMILARITY_STOPWORDS.has(word))
    )
  const leftWords = wordsFor(left)
  const rightWords = wordsFor(right)
  if (leftWords.size === 0 || rightWords.size === 0) return 0
  const overlap = [...leftWords].filter((word) => rightWords.has(word)).length
  return overlap / new Set([...leftWords, ...rightWords]).size
}

function getSceneFacts(input: LocalBigEyeDirectorInput): SceneFacts {
  const world = input.world
  const normalizedMessage = normalizeInput(input.diaryText)
  const name = input.playerName?.trim() || 'Hubmate'
  const mentionedHousemate =
    input.frame?.focusPlayer ??
    world?.closestRelationships.find((relationship) =>
      normalizedMessage.includes(normalizeInput(relationship.name))
    )?.name ??
    world?.remainingHousemates.find(
      (housemate) => housemate !== name && normalizedMessage.includes(normalizeInput(housemate))
    ) ??
    null
  const isNominated =
    world?.nomineeNames.some((nominee) => normalizeInput(nominee) === normalizeInput(name)) ?? false

  return {
    name,
    week: world?.week ?? null,
    phase: world?.phase ? formatPhaseLabel(world.phase as Phase) : 'the game',
    leader: world?.leaderName ?? null,
    ally: world?.closestRelationships[0]?.name ?? null,
    mentionedHousemate,
    isNominated,
    nomineeOpponent:
      world?.nomineeNames.find((nominee) => normalizeInput(nominee) !== normalizeInput(name)) ??
      null,
    remainingCount: world?.remainingHousemates.length ?? 0,
    repeatedTopic:
      input.state.recentIntents.filter((intent) => intent === input.intent).length >= 2,
  }
}

function shortAnswerToQuestion(input: LocalBigEyeDirectorInput): boolean {
  const words = normalizeInput(input.diaryText).split(' ').filter(Boolean)
  const previousEyeLine = [...(input.history ?? [])].reverse().find((turn) => turn.role === 'bb')
  return (
    words.length > 0 && words.length <= 4 && Boolean(previousEyeLine?.text.trim().endsWith('?'))
  )
}

function buildContextualCandidates(input: LocalBigEyeDirectorInput, facts: SceneFacts): string[] {
  const week = facts.week === null ? 'this week' : `Week ${facts.week}`
  const opponent = facts.nomineeOpponent ? ` beside ${facts.nomineeOpponent}` : ''
  const relationship = facts.mentionedHousemate

  switch (input.intent) {
    case 'wellbeing_question':
      return [
        `${facts.name}, I am still watching and still listening. More importantly, how are you holding up in ${week}?`,
        `The Eye does not sleep, worry, or face elimination. So I am well. Your turn—how are you, honestly?`,
        `Operational, observant, and unexpectedly pleased you asked. How are you doing?`,
      ]
    case 'overwhelmed':
      return facts.isNominated
        ? [
            `Being on the block${opponent} can make the Hub feel too loud. We can make it smaller: is the pressure coming from the vote, a person, or having to look fine?`,
            `I hear you. You do not have to solve ${week} all at once. What is the next conversation you are most afraid to have?`,
            `Overwhelmed is not defeated. For this moment, forget the whole Hub and name the heaviest part.`,
          ]
        : [
            `I hear you. Let us make it smaller: is the pressure coming from the game, a person, or the need to look fine?`,
            `You do not have to solve the Hub tonight. What is the one thing pressing hardest right now?`,
            `Then pause the strategy. What would make the next ten minutes feel manageable?`,
          ]
    case 'repetition_complaint':
      return [
        `Fair. I was repeating myself. Let us reset: do you want advice, a game read, or simply room to vent?`,
        `You are right. That answer went in circles. Say what you need from me, and I will answer plainly.`,
        `Point taken. No riddles this time. What do you actually want to talk about?`,
      ]
    case 'confusion':
      return [
        `I was being obscure. Let us try again without the theatre. What did you want me to explain?`,
        `Plainly, then: tell me what happened, who was involved, and what you think it means.`,
        `Then I have not been clear enough. Which part lost you?`,
      ]
    case 'hesitation':
      return [
        `Take a second. You do not have to perform for this room.`,
        `It is all right not to know what to say yet. We can change the subject.`,
        `No trap. No riddle. Say whatever is actually on your mind—or sit with the silence.`,
      ]
    case 'gratitude':
      return [
        `You are welcome. Do not make me sentimental.`,
        `Noted. Gratitude is rare currency in the Hub.`,
        `You are welcome. Now spend that clearer head wisely.`,
      ]
    case 'sadness':
      return [
        `I hear you, ${facts.name}. Is this about missing someone outside, feeling alone here, or something a hubmate did?`,
        `You do not have to turn sadness into strategy immediately. Tell me what hurts most.`,
        facts.mentionedHousemate
          ? `This feeling has ${facts.mentionedHousemate}'s name near it. What happened?`
          : `This room can hold that for a minute. What are you missing most right now?`,
      ]
    case 'positive_emotion':
      return [
        `Good. Tell me what earned that feeling before the Hub tries to rewrite it.`,
        `Hold on to that. What happened?`,
        `I noticed the change. Is this relief, pride, or excitement?`,
      ]
    case 'apology':
      return [
        `Accepted. What are you apologizing for?`,
        `You may keep the apology. Give me the honest reason behind it.`,
        `Noted. We can start again. What did you mean to say?`,
      ]
    case 'advice_request':
      return facts.isNominated
        ? [
            `My advice: stop trying to win everyone in the Hub tonight. Identify the one undecided vote and ask what would genuinely make keeping you better for their game.`,
            `A hint from where I sit: panic makes broad promises. Make one precise offer to one movable voter, then give them room to believe it was their idea.`,
            `You are on the block${opponent}. Verify one vote, repair one damaged relationship, and keep your next target to yourself.`,
          ]
        : [
            facts.leader
              ? `Start with ${facts.leader}. Do not ask whether you are safe; ask what outcome makes their week easiest, then listen to the names they avoid.`
              : `My advice: find the relationship that changed most this week. Listen before you pitch, verify one promise, and keep one option private.`,
            relationship || facts.ally
              ? `A useful hint: test ${relationship ?? facts.ally} with a small piece of information, not your whole plan. Trust should be measured before it is spent.`
              : `Do the smallest useful thing next: repair one relationship, verify one promise, and do not announce the move before it works.`,
            `Watch who answers a simple question with too much detail. In the Hub, overexplaining often marks the place where the truth was edited.`,
          ]
    case 'fear':
    case 'help_request':
      return facts.isNominated
        ? [
            `${facts.name}, you are on the block${opponent}. Fear is reasonable. Panic is useful only to the people voting against you. Who benefits if you unravel?`,
            `${week} has put your name on the block${opponent}. Tell me what frightens you more: leaving, or discovering who is willing to let you go?`,
          ]
        : [
            `${facts.name}, nerves are information. What happened today that your game plan did not account for?`,
            facts.leader
              ? `${facts.leader} holds the power, but your fear is choosing the target for you. What exactly do you believe they will do?`
              : `Do not give me “everything.” Name the one outcome you cannot stop rehearsing.`,
          ]
    case 'strategy':
      return [
        facts.leader && relationship
          ? `${facts.leader} holds the power, and ${relationship} is your closest tie. Which of those facts are you pretending does not complicate the other?`
          : `A plan without a name is only a wish. Who must feel safe for your next move to work?`,
        facts.isNominated
          ? `You are strategizing from the block${opponent}. Stop planning the whole season. Which single vote can you actually move before the ceremony?`
          : `${week} does not require a masterpiece. It requires one person to trust the wrong version of your intentions. Who is that person?`,
      ]
    case 'alliance':
      return relationship
        ? [
            `You keep circling ${relationship}. Are they protecting your game, or merely making it comfortable?`,
            `${relationship} may be close to you. Close is not the same as loyal. What have they risked that proves the difference?`,
          ]
        : [
            `An alliance needs a shared danger, not matching promises. Who loses if you leave?`,
            `Name the person who has spent actual social capital on you. Everyone else is conversation.`,
          ]
    case 'betrayal':
      return relationship
        ? [
            `${relationship} is the name beneath that anger. What changed: their behavior, or your willingness to notice it?`,
            `If ${relationship} betrayed you, outrage is the least valuable thing they gave you. What information did the betrayal reveal?`,
          ]
        : [
            `You call it betrayal. I call it a vote you failed to price in. Who gained from it?`,
            `Do not tell me they were fake. Tell me the exact moment their interests stopped matching yours.`,
          ]
    case 'frustration':
      return [
        facts.leader
          ? `Your frustration is loud enough to reach ${facts.leader}. Is that useful to you?`
          : `Anger can expose a plan before it is ready. Who are you hoping notices yours?`,
        `You have every right to be frustrated. You do not have the luxury of being predictable. What will you do differently in the next hour?`,
      ]
    case 'winner_prediction':
      return facts.remainingCount > 0
        ? [
            `${facts.remainingCount} hubmates remain. The winner is usually the person whose danger is understood one week too late. Who fits that description?`,
            relationship
              ? `${relationship} may look well positioned from where you stand. The better question is who would actually award them the win.`
              : `I have a prediction. I am more interested in yours—and the vote you would cast to prove it.`,
          ]
        : [
            `The likely winner changes every time someone confuses comfort with control. Who looks too comfortable?`,
          ]
    case 'curiosity':
      return [
        facts.mentionedHousemate
          ? `You are asking about ${facts.mentionedHousemate}. I can give you a read from the relationship and game information I actually have, but I will not invent what they are secretly thinking.`
          : `Ask me directly. If it is about the game, a hubmate, or something I have observed, I will answer what I can.`,
        facts.leader
          ? `${facts.leader} has power during ${facts.phase}. If your question is really about safety, ask it honestly.`
          : `You are asking about ${facts.phase}, but questions often hide preferences. Which answer are you hoping for?`,
        `Curiosity is useful when it changes a decision. What would you do differently if I answered you?`,
      ]
    case 'unknown':
      return [
        facts.mentionedHousemate
          ? `You mentioned ${facts.mentionedHousemate}. What happened between you two?`
          : `Tell me a little more. What happened immediately before you came in?`,
        `I am listening. Do you want advice, a game read, or simply somewhere to say it aloud?`,
        `We do not have to force a revelation out of every sentence. What would be useful to talk about?`,
        `I heard you. You do not have to turn every thought into a confession for it to count.`,
        `No interrogation this time. Say as much or as little as you mean.`,
        `That landed. I will not pretend it needs a riddle wrapped around it.`,
      ]
    default:
      return []
  }
}

function formatNames(names: string[]): string {
  if (names.length === 0) return 'nobody'
  if (names.length === 1) return names[0]
  if (names.length === 2) return `${names[0]} and ${names[1]}`
  return `${names.slice(0, -1).join(', ')}, and ${names[names.length - 1]}`
}

function resolveKnowledgeReply(
  query: ConfessionalKnowledgeQuery,
  input: LocalBigEyeDirectorInput,
  facts: SceneFacts
): string {
  const world = input.world
  if (!world) return 'I do not have enough of the board in view to answer that cleanly.'

  switch (query) {
    case 'historical_events': {
      const facts = world.historicalFacts ?? []
      return facts.length
        ? facts.join(' ')
        : 'I do not have that past result recorded, so I will not guess. I can only answer from events that were saved in the season record.'
    }
    case 'leader':
      return world.leaderName
        ? world.leaderName === facts.name
          ? 'You are the Leader right now. Try not to look surprised.'
          : `${world.leaderName} is the current Leader.`
        : 'There is no current Leader recorded in the board I can see.'
    case 'nominees':
      if (world.nomineeNames.length === 0) return 'Nobody is currently recorded on the block.'
      return world.nomineeNames.some((name) => normalizeInput(name) === normalizeInput(facts.name))
        ? `You are on the block with ${formatNames(
            world.nomineeNames.filter((name) => normalizeInput(name) !== normalizeInput(facts.name))
          )}.`
        : `The current nominees are ${formatNames(world.nomineeNames)}.`
    case 'remaining':
      return `${world.remainingHousemates.length} hubmates remain: ${formatNames(
        world.remainingHousemates
      )}.`
    case 'closest_relationship': {
      const closest = world.closestRelationships[0]
      if (!closest) return 'I do not have a strong enough relationship signal to name one.'
      return `${closest.name} is the connection currently reading strongest from the information available to me. That is not a promise of loyalty.`
    }
    case 'alliances': {
      const alliances = (world.alliances ?? []).filter(
        (alliance) => alliance.status !== 'DISSOLVED'
      )
      if (alliances.length === 0) {
        return 'You do not currently have a formal active alliance recorded. A close relationship is not automatically an alliance.'
      }
      const descriptions = alliances.map((alliance) => {
        const others = alliance.memberNames.filter(
          (name) => normalizeInput(name) !== normalizeInput(facts.name)
        )
        const label = alliance.name?.trim() || 'an unnamed alliance'
        const status =
          alliance.status === 'ACTIVE' ? '' : ` It is currently ${alliance.status.toLowerCase()}.`
        return `${label}: ${formatNames(others)}.${status}`
      })
      return `Your formal alliance${alliances.length === 1 ? '' : 's'}: ${descriptions.join(' ')}`
    }
    case 'recent_eviction': {
      const names = world.recentEvictedNames ?? []
      return names.length
        ? `${names[0]} is the most recent confirmed eviction I can see. If you mean another event, tell me the day or name.`
        : 'I do not have a confirmed recent elimination in the current game record, so I will not invent one.'
    }
    case 'group_chat_help':
      return 'Open Social, choose Group Chat, select at least two active housemates, then send the conversation. I will keep the individual relationship reactions visible in your action receipt.'
    case 'secret_mission_help': {
      const mission = world.secretMission
      if (!mission) return 'You do not have a secret mission available in this season record.'
      if (mission.status === 'offered') {
        return 'Your secret mission is waiting in the Confessional. Accept it there first; the objective list shows exactly what will count and when it ends.'
      }
      if (mission.status === 'rewardPending') {
        return 'Your secret mission is complete. Open the Confessional and claim the reward by choosing one of the boxes.'
      }
      if (mission.status === 'rewardClaimed') {
        return 'You completed the secret mission and already claimed its reward. The Confessional keeps the mission record.'
      }
      if (mission.status !== 'accepted') {
        return 'There is no active secret mission to complete right now. Check the Confessional for a new offer.'
      }
      const incomplete = mission.tasks.filter((task) => !task.completed)
      const completed = mission.tasks.length - incomplete.length
      const next = incomplete.slice(0, 2).map((task) => task.description)
      return `You have completed ${completed} of ${mission.tasks.length} objectives. ${next.length ? `Next: ${next.join('; ')}. ` : ''}The mission ends on Day ${mission.endDay}; open the Confessional mission panel for your full progress.`
    }
    case 'eviction_outlook':
      if (world.nomineeNames.length === 0) {
        return 'Nobody is currently on the block, so there is no honest elimination read to give you.'
      }
      return `${formatNames(world.nomineeNames)} ${world.nomineeNames.length === 1 ? 'is' : 'are'} currently in danger. I do not have a legitimate view of every private vote, so I will not pretend I know who is leaving.`
    case 'person_read': {
      const focus = input.frame?.focusPlayer
      if (!focus) return 'Name the hubmate and I will tell you what I can actually see.'
      const question = normalizeInput(input.diaryText)
      if (isBigEyeTrustQuestion(question))
        return /\bwhy\b/.test(question)
          ? `I haven't seen enough to call ${focus} untrustworthy. I'd judge them by whether they follow through on the promises you've heard.`
          : `I'm keeping an open mind about ${focus}. I'd look at what they've actually done before drawing a conclusion.`
      const relationship = world.closestRelationships.find(
        (row) => normalizeInput(row.name) === normalizeInput(focus)
      )
      if (!relationship) {
        return `I know you are asking about ${focus}, but I do not have enough grounded relationship data to give you a useful read without making something up.`
      }
      const tone =
        relationship.affinity >= 55
          ? 'one of your stronger connections'
          : relationship.affinity >= 20
            ? 'a positive connection'
            : relationship.affinity > -20
              ? 'a mixed or neutral connection'
              : relationship.affinity > -55
                ? 'a strained connection'
                : 'one of your most hostile connections'
      const meaningfulTags = relationship.tags
        .filter((tag) =>
          ['alliance', 'ally', 'friend', 'rivalry', 'betrayal', 'romance', 'bromance'].includes(tag)
        )
        .slice(0, 3)
      const tags = meaningfulTags.length
        ? ` The relationship is marked by ${meaningfulTags.join(', ')}.`
        : ''
      return `${focus} currently reads as ${tone} from your side.${tags} I can describe the relationship; I cannot tell you their secret plan unless the game has actually revealed it.`
    }
    case 'stats':
      if (!world.playerStats) {
        return 'Your competition record is not available in this view.'
      }
      return `Your record: ${world.playerStats.leaderWins} Leader win${world.playerStats.leaderWins === 1 ? '' : 's'}, ${world.playerStats.safetyWins} Safety win${world.playerStats.safetyWins === 1 ? '' : 's'}, and ${world.playerStats.timesNominated} nomination${world.playerStats.timesNominated === 1 ? '' : 's'}.`
    case 'recent_events': {
      const events = world.recentPublicEvents?.slice(0, 2) ?? []
      return events.length
        ? `Most recently: ${events.join(' ')}`
        : 'Nothing recent is recorded strongly enough for me to recap.'
    }
    case 'phase':
      return `You are on Day ${world.week}, during ${world.phase.replaceAll('_', ' ')}.`
    case 'memory': {
      const notes = (input.memorySummary ?? '')
        .split('\n')
        .map((note) => note.trim())
        .filter(Boolean)
        .slice(-5)
      if (notes.length === 0) {
        return 'Not much yet. I remember patterns, promises, concerns and predictions—not a verbatim transcript.'
      }
      const readable = notes
        .map((note) =>
          note.replace(/^(Local note|Topic|Belief|Intent|Dependency|Prediction|Concern) — /, '')
        )
        .join('; ')
      return `I remember the shape of things: ${readable}. I do not keep a verbatim transcript.`
    }
  }
}

function groundedSemanticReply(
  input: LocalBigEyeDirectorInput,
  frame: BigEyeComprehensionFrame,
  facts: SceneFacts
): string | null {
  const focus = frame.focusPlayer
  const text = normalizeInput(input.diaryText)
  const targetStatement = frame.relationshipStatements.find((statement) =>
    statement.stances.includes('target')
  )
  const focusedStatement = frame.relationshipStatements.find(
    (statement) => statement.player === focus
  )

  if (frame.speechAct === 'clarification') {
    const reason = input.state.thread?.contextReason
    if (reason) return `Plainly: ${reason}`
    const lastStatement = input.state.thread?.lastEyeStatement
    if (lastStatement) {
      return `Fair question. I meant: “${lastStatement}” I am talking about ${focus ?? 'your game'}, not claiming a hidden fact.`
    }
    return 'Fair question. I was being more theatrical than useful. Ask me what you want explained, and I will answer it plainly.'
  }

  if (['i dont', 'dont', 'i do not', 'do not'].includes(text)) {
    return "You don't what? Finish the thought."
  }

  if (
    focus &&
    frame.speechAct === 'factual_question' &&
    (frame.topics.includes('trust') || frame.topics.includes('alliance'))
  ) {
    return resolveKnowledgeReply('person_read', input, facts)
  }

  if (frame.speechAct === 'target_declaration' && targetStatement) {
    const target = targetStatement.player
    const distrust = targetStatement.stances.includes('distrust')
    const depend = targetStatement.stances.includes('depend')
    const otherNamedPlayer = frame.relationshipStatements.find(
      (statement) => statement.player !== target && statement.stances.length > 0
    )?.player
    if (distrust && depend) {
      return `You do not trust ${target}, you still need them, and you want them gone. Then this is a timing problem, not a loyalty problem. Use the protection while it is useful; do not strike before you can survive losing it.`
    }
    return distrust
      ? `Then ${target} is not merely someone you distrust; ${target} is your target. Clear. Keep the difference between wanting them gone and having the votes to make it happen.`
      : `${otherNamedPlayer ? `${otherNamedPlayer} is a separate relationship. ` : ''}${target} is your target. Clear. Wanting someone gone is the easy part; making the move without exposing yourself is the game.`
  }

  if (
    focus &&
    /playing (?:his|her|their) own game|playing for (?:himself|herself|themselves)/.test(text)
  ) {
    return `Then you see ${focus} as aligned with you only while your interests overlap. That is not automatically betrayal; it is a reason to stop treating the alliance as unconditional.`
  }

  if (
    focus &&
    focusedStatement?.stances.includes('distrust') &&
    (focusedStatement.stances.includes('depend') ||
      /\b(?:need|rely on|depend on)\s+(?:him|her|them|their vote)\b/.test(text))
  ) {
    return `You do not trust ${focus}, but you still need them. That is leverage, not loyalty. Use the relationship if it protects you; do not confuse usefulness with safety.`
  }

  if (focus && focusedStatement?.stances.includes('distrust')) {
    if (/out to get me|against me|coming for me/.test(text)) {
      return `Then your read is that ${focus} is working against you. Treat that as a risk to test, not a secret fact I can confirm. What have they actually done that convinced you?`
    }
    return `Your position on ${focus} is clear: you do not trust them. What changed your read—something they did, something they said, or what they refused to do?`
  }

  if (focus && focusedStatement?.stances.includes('trust')) {
    return `You trust ${focus}. Good. Now separate the feeling from the evidence: what have they risked for your game that proves it?`
  }

  if (frame.speechAct === 'agreement') {
    return focus
      ? `Good. Then keep the conclusion about ${focus}; you did not need permission, you needed to hear it aloud.`
      : 'Good. Then keep the conclusion and act on it. Agreement is useful only if it changes what you do next.'
  }

  if (frame.speechAct === 'disagreement') {
    if (focus) {
      return `Then do not let my last question put words in your mouth. We are still talking about ${focus}; tell me the part I have wrong.`
    }
    return 'Then disagree with me properly. Which part do you think I have wrong?'
  }

  if (/my alliance/.test(text) && /betray|turn on|backstab|loyal/.test(text)) {
    const alliances = (input.world?.alliances ?? []).filter(
      (alliance) => alliance.status !== 'DISSOLVED'
    )
    if (alliances.length === 0) {
      return 'You do not currently have a formal active alliance recorded, so I would rather correct the premise than invent a betrayal risk.'
    }
    return `I can confirm who is in your alliance; I cannot see a private future betrayal that the game has not revealed. Membership is evidence of a deal, not proof of loyalty. Which member has given you a reason to doubt them?`
  }

  if (frame.speechAct === 'answer' && focus && (input.intent === 'yes' || input.intent === 'no')) {
    return input.intent === 'yes'
      ? `Then we are still talking about ${focus}. Good. What exactly are you agreeing with—the read, the risk, or the move?`
      : `Then we are still talking about ${focus}. Tell me what part of the read you reject.`
  }

  return null
}

function pickConfiguredChallenge(input: LocalBigEyeDirectorInput): string {
  const prompts = getConfessionalRuntimeConfig().responses.challengePrompts
  return choose(prompts, input)
}

function buildRapportLine(input: LocalBigEyeDirectorInput): string | null {
  const config = getConfessionalRuntimeConfig()
  const familiarity = input.state.rapport?.familiarity ?? 0
  const familiarThreshold = 4 + Math.round((1 - config.persona.warmth) * 3)
  const closeThreshold = familiarThreshold + 6
  if (familiarity < familiarThreshold) return null
  if (input.intent === 'greeting') {
    if (familiarity >= closeThreshold) {
      return 'You again. I was wondering when you would come back.'
    }
    return 'Back already. Sit down.'
  }
  if (input.intent === 'farewell' && familiarity >= familiarThreshold + 3) {
    return 'Go on, then. I will still be here when the next thought becomes too loud.'
  }
  return null
}

export function directLocalBigEyeReply(input: LocalBigEyeDirectorInput): string | null {
  const facts = getSceneFacts(input)
  const frame =
    input.frame ??
    buildBigEyeComprehensionFrame({
      text: input.diaryText,
      intent: input.intent,
      state: input.state,
      world: input.world,
      memorySummary: input.memorySummary,
    })
  const config = getConfessionalRuntimeConfig()

  if (
    frame.knowledgeQuery &&
    (config.features.deterministicKnowledge ||
      frame.knowledgeQuery === 'group_chat_help' ||
      frame.knowledgeQuery === 'secret_mission_help' ||
      frame.knowledgeQuery === 'recent_eviction')
  ) {
    return resolveKnowledgeReply(frame.knowledgeQuery, { ...input, frame }, facts)
  }

  const semanticReply = groundedSemanticReply(input, frame, facts)
  if (semanticReply) return semanticReply

  if (config.features.challengeMe && frame.speechAct === 'challenge_request') {
    return `Very well. ${pickConfiguredChallenge(input)} Come back and tell me what happened.`
  }

  if (frame.contradiction && config.features.memoryCallbacks) {
    return `${frame.contradiction} What changed?`
  }

  if (frame.speechAct === 'prediction' && frame.predictedWinner) {
    return `${frame.predictedWinner}. Noted. I will remember that prediction when the board looks different.`
  }

  const rapportLine = buildRapportLine(input)
  if (rapportLine) return rapportLine

  if (
    shortAnswerToQuestion(input) &&
    input.intent === 'unknown' &&
    !frame.focusPlayer &&
    frame.relationshipStances.length === 0 &&
    frame.topics.length === 0
  ) {
    return 'I am not going to force meaning into that. Say a little more, or change the subject.'
  }

  const candidates = buildContextualCandidates(input, facts)
  if (candidates.length === 0) return null

  const response = chooseFreshResponse(candidates, input)
  if (!facts.repeatedTopic) return response

  const repeatLead: Partial<Record<BigEyeIntent, string>> = {
    fear: `This fear has followed you back into the room.`,
    overwhelmed: `The pressure is still here.`,
    strategy: `You keep returning to the next move.`,
    alliance: facts.mentionedHousemate
      ? `${facts.mentionedHousemate} keeps returning to this conversation.`
      : `Trust keeps returning to this conversation.`,
    betrayal: `The betrayal is still doing work inside your game.`,
  }
  const lead = repeatLead[input.intent]
  return lead ? `${lead} ${response}` : response
}

export function updateLocalBigEyeMemory(input: LocalBigEyeDirectorInput): string {
  const facts = getSceneFacts(input)
  const frame =
    input.frame ??
    buildBigEyeComprehensionFrame({
      text: input.diaryText,
      intent: input.intent,
      state: input.state,
      world: input.world,
      memorySummary: input.memorySummary,
    })
  const existingNotes = (input.memorySummary ?? '')
    .split('\n')
    .map((note) => note.trim())
    .filter(Boolean)

  const additions: string[] = []
  const details = [
    facts.week === null ? null : `Day ${facts.week}`,
    `topic: ${(input.intent === 'unknown' ? (frame.topics[0] ?? input.intent) : input.intent).replaceAll('_', ' ')}`,
    frame.focusPlayer ? `mentioned ${frame.focusPlayer}` : null,
    facts.isNominated ? 'player is nominated' : null,
  ].filter(Boolean)
  additions.push(`Topic — ${details.join('; ')}`)

  const durableRelationshipStatement = ![
    'factual_question',
    'relationship_read',
    'clarification',
    'memory_query',
  ].includes(frame.speechAct)

  const durableStatements = frame.relationshipStatements.length
    ? frame.relationshipStatements
    : frame.focusPlayer
      ? [{ player: frame.focusPlayer, stances: frame.relationshipStances }]
      : []
  if (durableRelationshipStatement) {
    for (const statement of durableStatements) {
      for (const stance of statement.stances) {
        if (stance === 'trust') additions.push(`Belief — trusts ${statement.player}`)
        if (stance === 'distrust') additions.push(`Belief — distrusts ${statement.player}`)
        if (stance === 'target' && frame.speechAct === 'target_declaration') {
          additions.push(`Intent — targeting ${statement.player}`)
        }
        if (stance === 'protect') additions.push(`Intent — protecting ${statement.player}`)
        if (stance === 'depend') additions.push(`Dependency — needs ${statement.player}`)
      }
    }
  }
  if (frame.predictedWinner) additions.push(`Prediction — winner: ${frame.predictedWinner}`)
  if (frame.emotions[0] && frame.emotions[0].score >= 0.65) {
    additions.push(
      `Concern — ${frame.emotions[0].type}${frame.focusPlayer ? ` involving ${frame.focusPlayer}` : ''}`
    )
  }

  let notes = [...existingNotes]
  for (const addition of additions) {
    const prefix = addition.split(' — ')[0]
    const subject = frame.focusPlayer ? normalizeInput(frame.focusPlayer) : ''
    notes = notes.filter((note) => {
      if (note === addition) return false
      if (!subject) return true
      return !(note.startsWith(`${prefix} — `) && normalizeInput(note).includes(subject))
    })
    notes.push(addition)
  }
  return notes.slice(-12).join('\n').slice(0, 1800)
}

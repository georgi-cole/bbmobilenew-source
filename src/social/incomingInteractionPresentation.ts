import { normalizeAffinity } from './affinityUtils'
import { getDramaResponseBlueprint } from './incomingResponseBank'
import { getContextualIncomingChoices } from './incomingInteractionResolution'
import { getIncomingDialogueChoices } from './incomingInteractionDialogue'
import type { GameState } from '../types'
import {
  getSafetyConsultationNominees,
  getSafetyConsultationScenario,
  type IncomingSafetyChoice,
} from './incomingSafetyConsultationChoice'
import { socialConfig } from './socialConfig'
import { getStoryBibleResponseSet } from './socialStoryBible'
import {
  getCommitmentKindForInteraction,
  getSocialCommitmentDueCopy,
  getSocialCommitmentLabel,
} from './socialCommitments'
import type {
  IncomingInteraction,
  IncomingInteractionResponseType,
  IncomingInteractionResponseAction,
  IncomingInteractionType,
  RelationshipsMap,
  SocialMemoryMap,
} from './types'

/** Live threads show the speaker separately from the original reaction copy. */
export function getIncomingHousemateReply(interaction: IncomingInteraction): string | undefined {
  if (!interaction.resolved) return interaction.dialogue?.reply
  const reaction = interaction.reactionText?.replace(/^.+? (?:replies|reacts):\s*/u, '').trim()
  return reaction?.replace(/^["“](.*)["”]$/su, '$1') || undefined
}

export type IncomingInteractionResponseStyle = 'positive' | 'neutral' | 'negative' | 'dismiss'
export type IncomingInteractionTone =
  | 'Warm'
  | 'Trusting'
  | 'Guarded'
  | 'Bitter'
  | 'Tense'
  | 'Strategic'
  | 'Desperate'
  | 'Feels ignored'
  | 'Curious'

export interface IncomingInteractionResponseOption {
  id: string
  safetyChoice?: IncomingSafetyChoice
  nominationTargetId?: string
  label: string
  responseType: IncomingInteractionResponseType
  style: IncomingInteractionResponseStyle
  description: string
  createsCommitment?: boolean
  /** A question that leaves the conversation open. */
  action?: IncomingInteractionResponseAction
}

const RESPONSE_OPTIONS_BY_TYPE: Record<
  IncomingInteractionType,
  Array<{
    label: string
    responseType: IncomingInteractionResponseType
    action?: IncomingInteractionResponseAction
  }>
> = {
  warning: [
    { label: 'Thank', responseType: 'positive' },
    { label: 'Note it', responseType: 'neutral' },
    { label: 'Reject', responseType: 'negative' },
    { label: 'Dismiss', responseType: 'dismiss' },
  ],
  snide_remark: [
    { label: 'Defuse', responseType: 'positive' },
    { label: 'Stay cool', responseType: 'neutral' },
    { label: 'Fire back', responseType: 'negative' },
    { label: 'Dismiss', responseType: 'dismiss' },
  ],
  deal_offer: [
    { label: 'Accept', responseType: 'accept' },
    { label: 'Stall', responseType: 'neutral' },
    { label: 'Decline', responseType: 'decline' },
    { label: 'Dismiss', responseType: 'dismiss' },
  ],
  alliance_proposal: [
    { label: 'Accept', responseType: 'accept' },
    { label: 'Decline', responseType: 'decline' },
    { label: 'Need time', responseType: 'neutral', action: 'need_time' },
    { label: 'Ask for their plan', responseType: 'neutral', action: 'ask_plan' },
  ],
  nomination_plea: [
    { label: 'Reassure', responseType: 'positive' },
    { label: 'Stay vague', responseType: 'neutral' },
    { label: 'Shut down', responseType: 'negative' },
    { label: 'Dismiss', responseType: 'dismiss' },
  ],
  compliment: [
    { label: 'Appreciate it', responseType: 'positive' },
    { label: 'Nod', responseType: 'neutral' },
    { label: 'Brush off', responseType: 'negative' },
    { label: 'Dismiss', responseType: 'dismiss' },
  ],
  gossip: [
    { label: 'Lean in', responseType: 'positive' },
    { label: 'Listen', responseType: 'neutral' },
    { label: 'Push back', responseType: 'negative' },
    { label: 'Dismiss', responseType: 'dismiss' },
  ],
  check_in: [
    { label: 'Open up', responseType: 'positive' },
    { label: 'Keep it light', responseType: 'neutral' },
    { label: 'Brush off', responseType: 'negative' },
    { label: 'Dismiss', responseType: 'dismiss' },
  ],
  other: [
    { label: 'Respond', responseType: 'positive' },
    { label: 'Acknowledge', responseType: 'neutral' },
    { label: 'Push back', responseType: 'negative' },
    { label: 'Dismiss', responseType: 'dismiss' },
  ],
}

type ResponseBlueprint = Array<{
  id?: string
  safetyChoice?: IncomingSafetyChoice
  nominationTargetId?: string
  label: string
  responseType: IncomingInteractionResponseType
  style?: IncomingInteractionResponseStyle
  action?: IncomingInteractionResponseAction
}>

// The social engine still receives stable response intents, but the words the
// player sees vary so different people do not feel like copies of one form.
const RESPONSE_OPTION_VARIANTS_BY_TYPE: Partial<
  Record<IncomingInteractionType, ResponseBlueprint[]>
> = {
  warning: [
    [
      { label: 'Take seriously', responseType: 'positive' },
      { label: 'Ask more', responseType: 'neutral' },
      { label: 'Doubt it', responseType: 'negative' },
      { label: 'Ignore it', responseType: 'dismiss' },
    ],
  ],
  snide_remark: [
    [
      { label: 'Defuse', responseType: 'positive' },
      { label: 'Stay cool', responseType: 'neutral' },
      { label: 'Call it out', responseType: 'negative' },
      { label: 'Walk away', responseType: 'dismiss' },
    ],
  ],
  deal_offer: [
    [
      { label: 'Shake on it', responseType: 'accept' },
      { label: 'Ask time', responseType: 'neutral' },
      { label: 'Counter', responseType: 'decline' },
      { label: 'End pitch', responseType: 'dismiss' },
    ],
  ],
  nomination_plea: [
    [
      { label: 'Comfort', responseType: 'positive' },
      { label: 'Hear out', responseType: 'neutral' },
      { label: 'Hold ground', responseType: 'negative' },
      { label: 'End talk', responseType: 'dismiss' },
    ],
  ],
  compliment: [
    [
      { label: 'Return it', responseType: 'positive' },
      { label: 'Play it cool', responseType: 'neutral' },
      { label: 'Deflect it', responseType: 'negative' },
      { label: 'Move on', responseType: 'dismiss' },
    ],
  ],
  gossip: [
    [
      { label: 'Ask details', responseType: 'positive' },
      { label: 'Listen', responseType: 'neutral' },
      { label: 'Challenge', responseType: 'negative' },
      { label: 'Stop rumor', responseType: 'dismiss' },
    ],
  ],
  check_in: [
    [
      { label: 'Be honest', responseType: 'positive' },
      { label: 'Ask them back', responseType: 'neutral' },
      { label: 'Keep distance', responseType: 'negative' },
      { label: 'Leave it', responseType: 'dismiss' },
    ],
    [
      { label: 'Let them in', responseType: 'positive' },
      { label: 'Joke it off', responseType: 'neutral' },
      { label: 'Set boundary', responseType: 'negative' },
      { label: 'End the chat', responseType: 'dismiss' },
    ],
  ],
  other: [
    [
      { label: 'Engage', responseType: 'positive' },
      { label: 'Stay neutral', responseType: 'neutral' },
      { label: 'Push back', responseType: 'negative' },
      { label: 'Move along', responseType: 'dismiss' },
    ],
  ],
}

const SCENARIO_RESPONSE_OPTIONS: Record<string, ResponseBlueprint> = {
  background_group_chat: [
    { label: 'Join the talk', responseType: 'accept' },
    { label: 'Observe quietly', responseType: 'neutral' },
    { label: 'Intervene', responseType: 'negative' },
    { label: 'Lay low', responseType: 'dismiss' },
  ],
  generic_gossip: [
    { label: 'Ask source', responseType: 'positive' },
    { label: 'Listen', responseType: 'neutral' },
    { label: 'Defend them', responseType: 'negative' },
    { label: 'Kill rumor', responseType: 'dismiss' },
  ],
  betrayal_warning: [
    { label: 'Trust warning', responseType: 'positive' },
    { label: 'Ask for proof', responseType: 'neutral' },
    { label: 'Question motive', responseType: 'negative' },
    { label: 'Drop it', responseType: 'dismiss' },
  ],
  survivor_gratitude: [
    { label: 'Share moment', responseType: 'positive' },
    { label: 'Accept thanks', responseType: 'neutral' },
    { label: 'Downplay it', responseType: 'negative' },
    { label: 'Move on', responseType: 'dismiss' },
  ],
  post_veto_gratitude: [
    { label: 'Celebrate', responseType: 'positive' },
    { label: 'Stay modest', responseType: 'neutral' },
    { label: 'Call in favor', responseType: 'negative' },
    { label: 'Change subject', responseType: 'dismiss' },
  ],
  nomination_aftershock: [
    { label: 'Reassure them', responseType: 'positive' },
    { label: 'Stay vague', responseType: 'neutral' },
    { label: 'Stand firm', responseType: 'negative' },
    { label: 'End talk', responseType: 'dismiss' },
  ],
  tie_break_campaign: [
    { label: 'Promise your deciding vote', responseType: 'accept' },
    { label: 'Hear their case', responseType: 'neutral' },
    { label: 'Choose the other nominee', responseType: 'decline' },
    { label: 'End the conversation', responseType: 'dismiss' },
  ],
}

const CHECK_IN_OPTIONS_BY_TONE: Partial<Record<IncomingInteractionTone, ResponseBlueprint>> = {
  Warm: [
    { label: 'Open up', responseType: 'positive' },
    { label: 'Keep it easy', responseType: 'neutral' },
    { label: 'Hold back', responseType: 'negative' },
    { label: 'Wrap it up', responseType: 'dismiss' },
  ],
  Trusting: [
    { label: 'Confide in them', responseType: 'positive' },
    { label: 'Stay casual', responseType: 'neutral' },
    { label: 'Keep your guard', responseType: 'negative' },
    { label: 'Move on', responseType: 'dismiss' },
  ],
  Guarded: [
    { label: 'Meet halfway', responseType: 'positive' },
    { label: 'Stay measured', responseType: 'neutral' },
    { label: 'Set boundary', responseType: 'negative' },
    { label: 'End the chat', responseType: 'dismiss' },
  ],
  Bitter: [
    { label: 'Acknowledge hurt', responseType: 'positive' },
    { label: 'Keep your cool', responseType: 'neutral' },
    { label: 'Push back', responseType: 'negative' },
    { label: 'Walk away', responseType: 'dismiss' },
  ],
  'Feels ignored': [
    { label: 'Give time', responseType: 'positive' },
    { label: 'Check briefly', responseType: 'neutral' },
    { label: 'Stay distant', responseType: 'negative' },
    { label: 'Put it off', responseType: 'dismiss' },
  ],
}

function getStableVariantIndex(
  interaction: IncomingInteraction,
  tone: IncomingInteractionTone | undefined,
  count: number
): number {
  const source = `${interaction.fromId}|${interaction.id}|${interaction.payload?.scenarioKey ?? ''}|${tone ?? ''}`
  let hash = 0
  for (let index = 0; index < source.length; index += 1) {
    hash = (Math.imul(31, hash) + source.charCodeAt(index)) | 0
  }
  return Math.abs(hash) % count
}

function getSafetyPlanBlueprint(
  interaction: IncomingInteraction,
  safetyContext?: SafetyNomineeContext
): ResponseBlueprint | null {
  const scenario = getSafetyConsultationScenario(interaction)
  if (!scenario) return null
  const nominees = getSafetyConsultationNominees(interaction, safetyContext)

  return [
    ...nominees.map(({ id, name }, index) => ({
      id: `safety-save:${id ?? index}`,
      label:
        nominees.filter((nominee) => nominee.name === name).length > 1
          ? `Save ${name} (nominee ${index + 1})`
          : `Save ${name}`,
      responseType: 'neutral' as const,
      safetyChoice: { kind: 'save' as const, targetId: id, targetName: name },
    })),
    {
      id: 'safety-hold',
      label: 'Save nobody',
      responseType: 'neutral',
      safetyChoice: { kind: 'hold' },
    },
    {
      id: scenario === 'loh_consults_safety_holder' ? 'safety-ask' : 'safety-delegate',
      label: scenario === 'loh_consults_safety_holder' ? 'Your advice?' : 'Your call',
      responseType: 'neutral',
      safetyChoice:
        scenario === 'loh_consults_safety_holder' ? { kind: 'ask_advice' } : { kind: 'delegate' },
    },
  ]
}

type SafetyNomineeContext = Parameters<typeof getSafetyConsultationNominees>[1]
type IncomingResponseContext = SafetyNomineeContext | GameState

function getResponseBlueprints(
  type: IncomingInteractionType,
  interaction?: IncomingInteraction,
  tone?: IncomingInteractionTone,
  dramaMode = false,
  context?: IncomingResponseContext
): ResponseBlueprint {
  if (!interaction) return RESPONSE_OPTIONS_BY_TYPE[type]

  const safetyPlan = getSafetyPlanBlueprint(interaction, context)
  if (safetyPlan) return safetyPlan

  const dialogueChoices = getIncomingDialogueChoices(
    interaction,
    context && 'week' in context ? context : undefined
  )
  if (dialogueChoices) return dialogueChoices

  // The scenario bank is the primary source for player choices in both modes.
  // It keeps a Safety pitch, nomination fallout, or relationship repair from
  // collapsing into the same four buttons simply because they share a type.
  const contextualChoices = getContextualIncomingChoices(interaction)
  if (contextualChoices) return contextualChoices

  const scenarioKey = interaction.payload?.scenarioKey
  const configuredResponses = getStoryBibleResponseSet(
    typeof scenarioKey === 'string' ? scenarioKey : undefined
  )
  if (configuredResponses) return configuredResponses
  if (typeof scenarioKey === 'string' && SCENARIO_RESPONSE_OPTIONS[scenarioKey]) {
    return SCENARIO_RESPONSE_OPTIONS[scenarioKey]
  }
  if (dramaMode) {
    const dramaBlueprint = getDramaResponseBlueprint(type, interaction, tone)
    if (dramaBlueprint) return dramaBlueprint
  }

  if (type === 'check_in' && tone && CHECK_IN_OPTIONS_BY_TONE[tone]) {
    return CHECK_IN_OPTIONS_BY_TONE[tone]
  }

  const variants = [
    RESPONSE_OPTIONS_BY_TYPE[type],
    ...(RESPONSE_OPTION_VARIANTS_BY_TYPE[type] ?? []),
  ]
  return variants[getStableVariantIndex(interaction, tone, variants.length)]
}

const DEFAULT_TONES_BY_TYPE: Partial<Record<IncomingInteractionType, IncomingInteractionTone>> = {
  compliment: 'Warm',
  gossip: 'Curious',
  warning: 'Guarded',
  alliance_proposal: 'Strategic',
  deal_offer: 'Strategic',
  nomination_plea: 'Desperate',
  snide_remark: 'Tense',
  check_in: 'Curious',
  other: 'Curious',
}

const DEFAULT_TONE_FALLBACK: IncomingInteractionTone = 'Curious'

// Social memory thresholds expressed as fractions of configured caps.
const HIGH_GRATITUDE_THRESHOLD = 0.55 // Gratitude peaks sooner to surface warmth.
const HIGH_RESENTMENT_THRESHOLD = 0.5 // Resentment triggers at a moderate level.
const HIGH_NEGLECT_THRESHOLD = 0.6 // Neglect requires sustained neglect to surface.
const TRUST_HIGH_THRESHOLD = 0.45 // Trust momentum must be strongly positive.
const TRUST_LOW_THRESHOLD = 0.3 // Trust momentum dips below this when negative.

// Affinity thresholds use the normalized [-1, 1] scale.
const AFFINITY_TENSE_THRESHOLD = -0.3
const AFFINITY_GUARDED_THRESHOLD = -0.2
const AFFINITY_BITTER_THRESHOLD = -0.15
const AFFINITY_NEUTRAL_THRESHOLD = 0
const AFFINITY_TRUSTING_THRESHOLD = 0.45

const DEFAULT_RESOLVED_LABEL = 'Resolved'

function formatResponseType(responseType: IncomingInteractionResponseType): string {
  const cleaned = responseType.replace(/_/g, ' ')
  return cleaned
    .split(' ')
    .map((word) => `${word.charAt(0).toUpperCase()}${word.slice(1)}`)
    .join(' ')
}

function hasNegativeRelationshipIndicators(
  affinity: number,
  trustLow: boolean,
  threshold: number
): boolean {
  return affinity <= threshold || trustLow
}

function detectBitterTone(highResentment: boolean, affinity: number): boolean {
  return highResentment && affinity <= AFFINITY_BITTER_THRESHOLD
}

function detectTenseTone(isSnideOrWarning: boolean, affinity: number, trustLow: boolean): boolean {
  return (
    isSnideOrWarning &&
    hasNegativeRelationshipIndicators(affinity, trustLow, AFFINITY_TENSE_THRESHOLD)
  )
}

function detectGuardedTone(
  isGuardedEligible: boolean,
  affinity: number,
  trustLow: boolean
): boolean {
  return (
    isGuardedEligible &&
    hasNegativeRelationshipIndicators(affinity, trustLow, AFFINITY_GUARDED_THRESHOLD)
  )
}

function detectWarmTone(highGratitude: boolean, trustHigh: boolean, affinity: number): boolean {
  return highGratitude && trustHigh && affinity >= AFFINITY_NEUTRAL_THRESHOLD
}

function detectTrustingTone(trustHigh: boolean, affinity: number): boolean {
  return (
    (trustHigh && affinity >= AFFINITY_NEUTRAL_THRESHOLD) || affinity >= AFFINITY_TRUSTING_THRESHOLD
  )
}

export function getIncomingInteractionResponseOptions(
  type: IncomingInteractionType,
  interaction?: IncomingInteraction,
  tone?: IncomingInteractionTone,
  dramaMode = false,
  context?: IncomingResponseContext
): IncomingInteractionResponseOption[] {
  if (interaction?.payload?.scenarioKey === 'social_engagement_check_in') {
    return [
      {
        id: 'engagement:talk',
        label: 'Compare where we stand',
        responseType: 'positive',
        style: 'positive',
        description: 'Have a real conversation without promising a vote.',
      },
      {
        id: 'engagement:neutral',
        label: 'Talk without making a deal',
        responseType: 'neutral',
        style: 'neutral',
        description: 'Stay noncommittal while keeping communication open.',
      },
      {
        id: 'engagement:quiet',
        label: 'Explain my quiet strategy',
        responseType: 'neutral',
        style: 'neutral',
        description: 'Be clear about your approach. Quiet play does not require a promise.',
      },
      {
        id: 'engagement:later',
        label: 'Leave it for now',
        responseType: 'dismiss',
        style: 'dismiss',
        description: 'This invitation closes quietly if you leave it unanswered.',
      },
    ]
  }
  if (interaction?.payload?.scenarioKey === 'facade_nomination_request') {
    return [
      {
        id: 'facade:accept',
        label: 'Agree to be a façade nominee',
        responseType: 'accept',
        style: 'positive',
        description:
          'Consent to this nomination only. Safety and the eviction vote remain uncertain.',
      },
      {
        id: 'facade:neutral',
        label: 'Make no agreement',
        responseType: 'neutral',
        style: 'neutral',
        description: 'Keep your options open without consenting to a pawn role.',
      },
      {
        id: 'facade:decline',
        label: 'Refuse the façade role',
        responseType: 'decline',
        style: 'negative',
        description: 'Decline clearly. The LOH can still choose to nominate you.',
      },
      {
        id: 'facade:dismiss',
        label: 'End the discussion',
        responseType: 'dismiss',
        style: 'dismiss',
        description: 'Close the offer without giving consent.',
      },
    ]
  }
  const options = getResponseBlueprints(type, interaction, tone, dramaMode, context)
  const commitmentKind = interaction ? getCommitmentKindForInteraction(interaction) : null
  const isHoldSafetyRequest =
    interaction?.payload?.originActionId === 'ask_hold_safety' &&
    typeof interaction.payload.realityInteractionId === 'string'
  return options.map((option, index) => ({
    ...option,
    id: option.id ?? option.action ?? `reply:${index}:${option.responseType}`,
    style: option.style ?? getResponseStyle(option.responseType),
    ...(commitmentKind
      ? {
          ...getCommitmentResponsePresentation(commitmentKind, option.responseType),
          // Keep the promise in the language of the specific conversation.
          label: option.label,
        }
      : isHoldSafetyRequest && option.responseType === 'accept'
        ? {
            description: 'Promise to leave Safety unused. Checked when the Safety decision locks.',
            createsCommitment: true,
          }
        : {
            description: option.safetyChoice
              ? 'Shares a preference without using Safety.'
              : option.action
                ? 'Asks a question before you decide.'
                : getDefaultResponseDescription(option.responseType),
          }),
  }))
}

function getResponseStyle(
  responseType: IncomingInteractionResponseType
): IncomingInteractionResponseStyle {
  if (responseType === 'positive' || responseType === 'accept') return 'positive'
  if (responseType === 'negative' || responseType === 'decline') return 'negative'
  if (responseType === 'dismiss' || responseType === 'ignore') return 'dismiss'
  return 'neutral'
}

function responseOrderHash(source: string): number {
  let hash = 0
  for (let index = 0; index < source.length; index += 1) {
    hash = (Math.imul(hash, 31) + source.charCodeAt(index)) | 0
  }
  return Math.abs(hash)
}

/**
 * The order of player actions is intentionally independent from their social
 * valence. A card should read like a live conversation, not a multiple-choice
 * scale where the first action is always kindest and the last is always harsh.
 */
export function orderIncomingInteractionResponseOptions(
  interaction: IncomingInteraction,
  options: IncomingInteractionResponseOption[]
): IncomingInteractionResponseOption[] {
  if (options.length < 2) return options
  const ordered = [...options].sort(
    (left, right) =>
      responseOrderHash(`${interaction.id}:${left.id}`) -
      responseOrderHash(`${interaction.id}:${right.id}`)
  )
  const first = ordered[0]?.responseType
  const last = ordered[ordered.length - 1]?.responseType
  const startsWarm = first === 'positive' || first === 'accept'
  const endsDismissive = last === 'dismiss' || last === 'ignore'
  return startsWarm && endsDismissive ? [...ordered.slice(1), ordered[0]!] : ordered
}

function getDefaultResponseDescription(responseType: IncomingInteractionResponseType): string {
  if (responseType === 'positive' || responseType === 'accept') return 'Builds trust and goodwill.'
  if (responseType === 'neutral') return 'Avoids a commitment, with a smaller relationship gain.'
  if (responseType === 'negative' || responseType === 'decline')
    return 'Sets a clear boundary and damages trust.'
  return 'Ends the conversation without engaging.'
}

function getCommitmentResponsePresentation(
  kind: NonNullable<ReturnType<typeof getCommitmentKindForInteraction>>,
  responseType: IncomingInteractionResponseType
): { label?: string; description: string; createsCommitment?: boolean } {
  const makesPromise = responseType === 'positive' || responseType === 'accept'
  if (makesPromise) {
    const label =
      kind === 'protect_from_nomination'
        ? 'Promise safety'
        : kind === 'use_safety_on_player'
          ? 'Promise the power'
          : kind === 'tie_break_keep'
            ? 'Promise your deciding vote'
            : 'Promise your vote'
    return {
      label,
      description: `Promise to ${getSocialCommitmentLabel(kind).toLowerCase()}. ${getSocialCommitmentDueCopy(kind)}.`,
      createsCommitment: true,
    }
  }
  if (responseType === 'neutral') {
    return {
      label: 'Give no guarantees',
      description: 'Keeps your options open without making a promise.',
    }
  }
  if (responseType === 'negative' || responseType === 'decline') {
    return {
      label: 'Refuse clearly',
      description: 'No promise is made, but they will remember the rejection.',
    }
  }
  return { label: 'End the talk', description: 'Dismisses them and closes the conversation.' }
}

export function getIncomingInteractionResponseLabel(
  type: IncomingInteractionType,
  responseType?: IncomingInteractionResponseType
): string {
  if (!responseType) return DEFAULT_RESOLVED_LABEL
  const options = RESPONSE_OPTIONS_BY_TYPE[type]
  const match = options.find((option) => option.responseType === responseType)
  return match?.label ?? formatResponseType(responseType)
}

export function getIncomingInteractionTone({
  interaction,
  relationships,
  socialMemory,
  humanId,
  isUrgent = false,
}: {
  interaction: IncomingInteraction
  relationships: RelationshipsMap
  socialMemory: SocialMemoryMap
  humanId: string
  isUrgent?: boolean
}): IncomingInteractionTone {
  const relEntry = relationships[interaction.fromId]?.[humanId]
  const affinity = normalizeAffinity(relEntry?.affinity ?? 0)
  const memoryEntry = socialMemory[interaction.fromId]?.[humanId]
  const { caps } = socialConfig.socialMemoryConfig

  const gratitude = memoryEntry?.gratitude ?? 0
  const resentment = memoryEntry?.resentment ?? 0
  const neglect = memoryEntry?.neglect ?? 0
  const trustMomentum = memoryEntry?.trustMomentum ?? 0

  const highGratitude = gratitude >= caps.gratitude * HIGH_GRATITUDE_THRESHOLD
  const highResentment = resentment >= caps.resentment * HIGH_RESENTMENT_THRESHOLD
  const highNeglect = neglect >= caps.neglect * HIGH_NEGLECT_THRESHOLD
  const trustHigh = trustMomentum >= caps.trustMomentum * TRUST_HIGH_THRESHOLD
  const trustLow = trustMomentum <= -caps.trustMomentum * TRUST_LOW_THRESHOLD

  if (highNeglect) return 'Feels ignored'
  if (detectBitterTone(highResentment, affinity)) return 'Bitter'
  const isSnideOrWarning = interaction.type === 'snide_remark' || interaction.type === 'warning'
  if (detectTenseTone(isSnideOrWarning, affinity, trustLow)) return 'Tense'
  const isGuardedEligible = !isSnideOrWarning
  if (detectGuardedTone(isGuardedEligible, affinity, trustLow)) return 'Guarded'
  if (interaction.type === 'nomination_plea' && isUrgent) return 'Desperate'
  if (detectWarmTone(highGratitude, trustHigh, affinity)) return 'Warm'
  if (detectTrustingTone(trustHigh, affinity)) return 'Trusting'

  return DEFAULT_TONES_BY_TYPE[interaction.type] ?? DEFAULT_TONE_FALLBACK
}

import type { AppDispatch, RootState } from '../../store/store'
import { executeAction, getActionById } from '../../social/SocialManeuvers'
import { validateSocialExecution } from '../../social/socialExecutionGuard'
import { getSocialModuleAvailability } from '../../social/socialModuleAvailability'
import { buildLohConsultationSummary } from '../../social/reality/humanFlow'
import { applyEnergyDelta, recordSocialAction } from '../../social/socialSlice'
import { seededUnit } from '../../social/socialStrategyShared'
import { recordLiveConversationEntry, upsertLiveConversationTask } from './conversationState'
import type { LiveConversationCommand, LiveConversationTask } from './conversationTypes'

const active = (status: string) => !['evicted', 'jury'].includes(status)

function decisionKey(
  game: RootState['game'],
  topic: LiveConversationTask['topic'],
  contactId: string
): string {
  return JSON.stringify([
    game.week,
    topic,
    contactId,
    topic === 'nomination_plan'
      ? [
          game.lohId,
          game.lohNominationPlan?.revision ?? 1,
          game.lohNominationPlan?.initialNomineeIds ?? [],
          game.lohNominationPlan?.targetId ?? null,
        ]
      : [game.posWinnerId, game.povSavedId ?? null],
    [...game.nomineeIds].sort(),
  ])
}

function finishTask(
  task: LiveConversationTask,
  dispatch: AppDispatch,
  getState: () => RootState,
  recordReport = true
) {
  const { game } = getState()
  const actor = game.players.find((player) => player.id === task.actorId)
  const contact = game.players.find((player) => player.id === task.contactId)
  let status: LiveConversationTask['status'] = 'failed'
  let reply = 'I could not complete that conversation before the situation changed.'
  if (game.week !== task.day) {
    status = 'expired'
    reply = 'That request belonged to the previous day. I did not get an answer in time.'
  } else if (actor && contact && active(actor.status) && active(contact.status)) {
    const actionId = task.topic === 'nomination_plan' ? 'ask_loh_target' : 'ask_safety_plan'
    const stillHoldsRole =
      task.topic === 'nomination_plan' ? game.lohId === contact.id : game.posWinnerId === contact.id
    const action = getActionById(actionId)
    const eligibility =
      action &&
      validateSocialExecution(getState(), {
        action,
        actorId: actor.id,
        targetIds: [contact.id],
        requireCompleteSelection: true,
      })
    if (stillHoldsRole && eligibility?.eligible) {
      const result = executeAction(actor.id, contact.id, actionId, { source: 'system' })
      if (result.success) {
        const answer =
          actionId === 'ask_loh_target'
            ? buildLohConsultationSummary(
                getState(),
                {
                  actorId: actor.id,
                  targetId: contact.id,
                  actionId,
                },
                result.summary
              )
            : result.summary
        status = 'reported'
        reply = `${contact.name} told me: “${answer}”`
      } else reply = `I could not get a clear answer from ${contact.name}. ${result.summary}`
    } else reply = `${contact.name}'s decision is no longer open for that conversation.`
  }
  const updated = {
    ...task,
    status,
    result: reply,
    ...(status === 'reported'
      ? { decisionKey: decisionKey(getState().game, task.topic, task.contactId) }
      : {}),
  }
  dispatch(upsertLiveConversationTask({ seasonId: game.gameId, task: updated }))
  if (recordReport)
    dispatch(
      recordLiveConversationEntry({
        seasonId: game.gameId,
        entry: {
          id: `${task.id}:report`,
          requestId: `${task.id}:report`,
          targetId: task.actorId,
          day: game.week,
          phase: game.phase,
          createdAt: Date.now(),
          source: 'task',
          reply,
          status: status === 'reported' ? 'completed' : 'unavailable',
          intent: { kind: 'investigate', subjectId: task.contactId, actionId: 'check_report' },
        },
      })
    )
  return updated
}

/** Attempts happen at the next game step, before a pending ceremony locks its decision. */
export function processLiveConversationTasks(dispatch: AppDispatch, getState: () => RootState) {
  if (!getState().game.liveSeason?.enabled) return
  for (const task of [...(getState().game.liveSeason?.tasks ?? [])]) {
    if (task.status === 'scheduled') finishTask(task, dispatch, getState)
  }
}

export function scheduleLiveConversationInvestigation(command: LiveConversationCommand) {
  return (dispatch: AppDispatch, getState: () => RootState) => {
    const state = getState()
    const { game, social } = state
    const unavailable = (reply: string) => ({ status: 'unavailable' as const, reply })
    const actor = game.players.find((player) => player.id === command.targetId && !player.isUser)
    const human = game.players.find((player) => player.isUser)
    if (
      !game.liveSeason?.enabled ||
      game.gameId !== command.seasonId ||
      game.week !== command.day ||
      game.phase !== command.phase ||
      !getSocialModuleAvailability(game).canOpen ||
      !actor ||
      !human ||
      !active(actor.status)
    )
      return unavailable('That conversation is no longer available.')
    const tasks = game.liveSeason.tasks ?? []
    if (command.intent.actionId === 'check_report') {
      const task = [...tasks]
        .reverse()
        .find(
          (entry) =>
            entry.actorId === actor.id &&
            (!command.intent.subjectId || entry.contactId === command.intent.subjectId)
        )
      if (!task) return unavailable('I do not have an information request from you to report on.')
      const outcome =
        task.status === 'scheduled' ? finishTask(task, dispatch, getState, false) : task
      return {
        status: outcome.status === 'reported' ? ('completed' as const) : ('unavailable' as const),
        reply: outcome.result ?? 'I could not complete that request.',
        replySpeaker: 'housemate' as const,
      }
    }
    const contact = game.players.find((player) => player.id === command.intent.subjectId)
    if (!contact || contact.isUser || contact.id === actor.id || !active(contact.status))
      return unavailable('Choose another active housemate who currently holds the relevant power.')
    const topic =
      game.posWinnerId === contact.id && ['pos_results', 'pos_ceremony'].includes(game.phase)
        ? ('safety_plan' as const)
        : game.lohId === contact.id &&
            ['loh_results', 'social_1', 'nominations'].includes(game.phase)
          ? ('nomination_plan' as const)
          : null
    if (!topic)
      return unavailable(
        'That housemate does not have an open nomination or Safety decision to ask about.'
      )
    const currentDecision = decisionKey(game, topic, contact.id)
    const prior = tasks.find(
      (task) =>
        task.day === game.week &&
        task.actorId === actor.id &&
        task.contactId === contact.id &&
        task.topic === topic &&
        (task.status === 'scheduled' || task.decisionKey === currentDecision)
    )
    if (prior)
      return {
        status:
          prior.status === 'scheduled'
            ? ('pending' as const)
            : prior.status === 'reported'
              ? ('completed' as const)
              : ('unavailable' as const),
        reply:
          prior.result ??
          `I already agreed to speak to ${contact.name}. I will report at the next game step.`,
        replySpeaker: 'housemate' as const,
      }
    if (tasks.filter((task) => task.day === game.week).length >= 2)
      return unavailable('You have already delegated two information requests today.')
    if ((social.energyBank[human.id] ?? 0) < 1) return unavailable('This request needs 1 energy.')
    const edge = social.reality.relationships[actor.id]?.[human.id]
    const trust = edge?.trust ?? social.relationships[actor.id]?.[human.id]?.affinity ?? 0
    const willingness = Math.max(
      0.1,
      Math.min(0.95, 0.6 + trust / 180 + (edge?.loyalty ?? 0) / 300 - (edge?.suspicion ?? 0) / 250)
    )
    dispatch(applyEnergyDelta({ playerId: human.id, delta: -1 }))
    const accepted =
      seededUnit(game.seed, `live-task:${game.week}:${actor.id}:${contact.id}`) < willingness
    const reply = accepted
      ? `I will ask ${contact.name} and report at the next game step. They may keep their plan private.`
      : `I am not willing to approach ${contact.name} for you right now.`
    dispatch(
      recordSocialAction({
        entry: {
          id: `live-task-request:${command.requestId}`,
          actionId: 'live_investigate',
          actorId: human.id,
          targetId: actor.id,
          subjectId: contact.id,
          cost: 1,
          costs: { energy: 1, influence: 0, info: 0 },
          delta: 0,
          outcome: accepted ? 'success' : 'failure',
          newEnergy: getState().social.energyBank[human.id] ?? 0,
          timestamp: Date.now(),
          week: game.week,
          phase: game.phase,
          source: 'manual',
          narrative: reply,
        },
      })
    )
    if (!accepted) return { status: 'declined' as const, reply }
    dispatch(
      upsertLiveConversationTask({
        seasonId: game.gameId,
        task: {
          id: `live-task:${crypto.randomUUID()}`,
          requesterId: human.id,
          actorId: actor.id,
          contactId: contact.id,
          topic,
          day: game.week,
          phase: game.phase,
          status: 'scheduled',
          decisionKey: currentDecision,
        },
      })
    )
    return { status: 'pending' as const, reply }
  }
}

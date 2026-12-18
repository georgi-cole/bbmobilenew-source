import { describe, expect, it, vi } from 'vitest'
import { advance, hydrateGame } from '../../store/gameSlice'
import { participationForDay } from '../../social/socialParticipation'
import { executeLiveConversationCommand } from './commands'
import { createConversationFixture } from './conversationTestFixtures'
import { liveConversationMiddleware } from './liveConversationMiddleware'
import { processLiveConversationTasks } from './tasks'

vi.mock('./runtime', () => ({ isLiveSeasonRuntime: true, isLocalLiveSeasonRuntime: true }))

describe('delegated LIVE conversations', () => {
  it('schedules a real NPC inquiry and produces an attributed report before the next game step', () => {
    const { state, dispatch, command } = createConversationFixture({}, 20, {
      planning: true,
      middleware: [liveConversationMiddleware],
    })
    const ask = command({ kind: 'investigate', subjectId: 'dex' }, 'finn')
    const scheduled = dispatch(executeLiveConversationCommand(ask))
    expect(scheduled.status, scheduled.reply).toBe('pending')
    expect(state().social.energyBank.human).toBe(19)
    expect(state().game.liveSeason?.tasks).toHaveLength(1)
    expect(participationForDay(state(), 'human', 2).credits).toBe(2)
    dispatch(
      executeLiveConversationCommand(command({ kind: 'investigate', subjectId: 'dex' }, 'finn'))
    )
    expect(state().social.energyBank.human).toBe(19)
    expect(state().game.liveSeason?.tasks).toHaveLength(1)
    dispatch(advance())
    expect(state().game.liveSeason?.tasks?.[0].status).toBe('reported')
    const history =
      state().social.actionHistory?.filter(
        (entry) => entry.actorId === 'finn' && entry.actionId === 'ask_loh_target'
      ) ?? []
    expect(history).toHaveLength(1)
    expect(state().social.energyBank.finn).toBeLessThan(20)
    const reports = state().game.liveSeason?.conversationEntries?.filter(
      (entry) => entry.source === 'task'
    )
    expect(reports).toHaveLength(1)
    expect(reports?.[0].reply).toMatch(/^Dex told me: “/)
    processLiveConversationTasks(dispatch, state)
    expect(
      state().social.actionHistory?.filter(
        (entry) => entry.actorId === 'finn' && entry.actionId === 'ask_loh_target'
      )
    ).toHaveLength(1)
  })

  it('a manual report check completes the same task and creates one answer instead of duplicate replies', () => {
    const { state, dispatch, command } = createConversationFixture()
    dispatch(
      executeLiveConversationCommand(command({ kind: 'investigate', subjectId: 'dex' }, 'finn'))
    )
    const response = dispatch(
      executeLiveConversationCommand(
        command({ kind: 'investigate', actionId: 'check_report' }, 'finn')
      )
    )
    expect(response.status, response.reply).toBe('completed')
    expect(response.reply).toMatch(/^Dex told me: “/)
    expect(
      state().game.liveSeason?.conversationEntries?.filter((entry) =>
        entry.reply.startsWith('Dex told me')
      )
    ).toHaveLength(1)
    expect(state().social.energyBank.human).toBe(19)
  })

  it('expires an unfinished request after a day change without inventing an offscreen conversation', () => {
    const { state, dispatch, command } = createConversationFixture()
    dispatch(
      executeLiveConversationCommand(command({ kind: 'investigate', subjectId: 'dex' }, 'finn'))
    )
    dispatch(hydrateGame({ ...state().game, week: 3 }))
    processLiveConversationTasks(dispatch, state)
    expect(state().game.liveSeason?.tasks?.[0].status).toBe('expired')
    expect(state().game.liveSeason?.tasks?.[0].result).toContain('previous day')
    expect(
      state().social.actionHistory?.some(
        (entry) => entry.actorId === 'finn' && entry.actionId === 'ask_loh_target'
      )
    ).toBe(false)
  })

  it('allows a new enquiry after the contact genuinely revises their plan, within the daily delegation limit', () => {
    const { state, dispatch, command } = createConversationFixture()
    dispatch(
      executeLiveConversationCommand(command({ kind: 'investigate', subjectId: 'dex' }, 'finn'))
    )
    processLiveConversationTasks(dispatch, state)
    dispatch(
      hydrateGame({
        ...state().game,
        lohNominationPlan: {
          ...state().game.lohNominationPlan!,
          revision: 2,
          targetId: 'blue',
          initialNomineeIds: ['blue', 'nico'],
        },
      })
    )
    const refreshed = dispatch(
      executeLiveConversationCommand(command({ kind: 'investigate', subjectId: 'dex' }, 'finn'))
    )
    expect(refreshed.status).toBe('pending')
    expect(state().game.liveSeason?.tasks).toHaveLength(2)
    expect(state().social.energyBank.human).toBe(18)
  })

  it('rejects invalid contacts, unavailable phases and unaffordable tasks without spending energy', () => {
    const { state, dispatch, command } = createConversationFixture({}, 0)
    for (const subjectId of ['finn', 'human', 'missing', 'dex']) {
      expect(
        dispatch(
          executeLiveConversationCommand(command({ kind: 'investigate', subjectId }, 'finn'))
        ).status
      ).toBe('unavailable')
    }
    expect(state().social.energyBank.human).toBe(0)
    expect(state().game.liveSeason?.tasks ?? []).toHaveLength(0)
  })
})

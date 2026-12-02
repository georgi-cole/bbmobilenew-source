import { describe, expect, it } from 'vitest'
import gameReducer, {
  activateDepressionShock,
  addTvEvent,
  claimActiveBroadcastEvent,
  consumeBroadcastEvent,
  setPhase,
  syncPhaseBroadcasts,
} from '../gameSlice'

describe('Depression Shock broadcast recovery', () => {
  it('does not replay an existing consumed comfort-card broadcast', () => {
    const text = 'The Big Eye has left chocolates for everyone.'
    let state = gameReducer(undefined, { type: '@@INIT' })

    state = gameReducer(
      state,
      addTvEvent({
        text,
        type: 'social',
        channels: ['mainLog'],
        source: 'system',
        meta: { week: state.week },
      })
    )
    const existing = state.tvFeed.find((event) => event.text === text)
    expect(existing).toBeDefined()

    state = gameReducer(state, consumeBroadcastEvent(existing!.id))
    state = gameReducer(
      state,
      addTvEvent({
        text,
        type: 'social',
        channels: ['tv', 'mainLog'],
        source: 'system',
        meta: {
          week: state.week,
          broadcastTemplateId: 'depression-shock.chocolates',
          broadcastLevel: 'major',
          major: 'depression_shock_chocolates',
          forceOnTv: true,
          depressionShockQueued: true,
        },
      })
    )

    expect(state.broadcastQueue).not.toContain(existing!.id)
    expect(state.tvFeed.filter((event) => event.text === text)).toHaveLength(1)
    expect(state.tvFeed.find((event) => event.id === existing!.id)?.meta?.broadcastConsumed).toBe(
      true
    )
  })

  it('keeps the day-two card on its registered major key for one-shot queue detection', () => {
    let state = gameReducer(undefined, { type: '@@INIT' })
    state = gameReducer(state, activateDepressionShock({ source: 'debug' }))
    state = { ...state, week: state.week + 1 }
    state = gameReducer(state, activateDepressionShock({ source: 'debug' }))

    const dayTwoEvents = state.tvFeed.filter((event) =>
      event.text.includes('Colour drains from the rooms')
    )
    expect(dayTwoEvents).toHaveLength(1)
    expect(dayTwoEvents[0].major).toBe('depression_shock_day_2')
    expect(dayTwoEvents[0].meta?.major).toBe('depression_shock_day_2')
  })

  it('keeps the claimed opening when a legacy save has two unread copies', () => {
    const major = 'depression_shock_start'
    let state = gameReducer(undefined, setPhase('week_start'))
    state = gameReducer(state, activateDepressionShock({ source: 'debug' }))
    const opening = state.tvFeed.find((event) => event.major === major)!
    state = gameReducer(state, claimActiveBroadcastEvent(opening.id))
    const duplicate = { ...opening, id: `${opening.id}:legacy-duplicate` }
    state = {
      ...state,
      tvFeed: [duplicate, ...state.tvFeed],
      broadcastQueue: [...(state.broadcastQueue ?? []), duplicate.id],
    }

    state = gameReducer(state, syncPhaseBroadcasts({ phase: 'week_start', cardMajor: null }))

    expect(state.tvFeed.find((event) => event.id === duplicate.id)?.meta?.broadcastConsumed).toBe(
      true
    )
    expect(state.tvFeed.find((event) => event.id === opening.id)?.meta?.broadcastConsumed).not.toBe(
      true
    )
    expect(state.broadcastQueue).toContain(opening.id)
    expect(state.broadcastQueue).not.toContain(duplicate.id)
    expect(state.activeBroadcastEventId).toBe(opening.id)
  })
})

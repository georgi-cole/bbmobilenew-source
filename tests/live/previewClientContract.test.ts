import { describe, expectTypeOf, it } from 'vitest'
import type { LiveSeasonView } from '../../server/live/seasonService'
import type { PreviewSession } from '../../src/live/preview/types'

describe('browser preview wire contract', () => {
  it('matches the complete public server view in both directions', () => {
    expectTypeOf<LiveSeasonView>().toExtend<PreviewSession['view']>()
    expectTypeOf<PreviewSession['view']>().toExtend<LiveSeasonView>()
    expectTypeOf<PreviewSession['view']>().not.toHaveProperty('domain')
    expectTypeOf<PreviewSession['view']>().not.toHaveProperty('budget')
    expectTypeOf<PreviewSession['view']>().not.toHaveProperty('gameplay')
  })
})

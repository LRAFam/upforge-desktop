import { afterEach, describe, expect, it } from 'vitest'
import { LANDING_MAX_AGE_MS, landingRoute, landingState, setLanding, takeLanding } from './whats-new-landing'

afterEach(() => { landingState.pending = null })

describe("What's new landing", () => {
  it('routes: rounds and the focus picker on Coach, a drill on Practice', () => {
    expect(landingRoute({ kind: 'focus_rounds' })).toEqual({ path: '/dashboard' })
    expect(landingRoute({ kind: 'focus_choose', metric: 'clutch_win_rate' })).toEqual({ path: '/dashboard' })
    expect(landingRoute({ kind: 'drill', scenario: 'stay_tradable' })).toEqual({ path: '/training' })
  })

  it('is taken once, by the screen that owns that kind', () => {
    setLanding({ kind: 'focus_rounds' }, 1000)
    expect(takeLanding('drill', () => true, 1500)).toBeNull()
    expect(landingState.pending).not.toBeNull()
    expect(takeLanding('focus_rounds', () => true, 1500)).toEqual({ kind: 'focus_rounds' })
    expect(takeLanding('focus_rounds', () => true, 1600)).toBeNull()
  })

  it('waits while the target is not there yet (match false), then lands', () => {
    setLanding({ kind: 'drill', scenario: 'stay_tradable' }, 0)
    expect(takeLanding('drill', d => d.scenario === 'trade_window', 10)).toBeNull()
    expect(takeLanding('drill', d => d.scenario === 'stay_tradable', 20)).toEqual({ kind: 'drill', scenario: 'stay_tradable' })
  })

  it('expires, so it never fires on a later unrelated visit', () => {
    setLanding({ kind: 'focus_choose', metric: 'clutch_win_rate' }, 0)
    expect(takeLanding('focus_choose', () => true, LANDING_MAX_AGE_MS + 1)).toBeNull()
    expect(landingState.pending).toBeNull()
  })
})

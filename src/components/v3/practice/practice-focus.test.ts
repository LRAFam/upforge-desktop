import { describe, expect, it } from 'vitest'
import { practiceFocusMetric, practiceHeroKind } from './practice-focus'

const base = { reportDrill: false, focusPlan: false, focusDrills: 0, challenge: false, matchDrill: false, session: false }

describe('practiceFocusMetric', () => {
  it('uses the shared active focus over the server’s newest one', () => {
    expect(practiceFocusMetric('traded_death_rate', 'opening_death_rate')).toBe('traded_death_rate')
    expect(practiceFocusMetric(null, 'opening_death_rate')).toBe('opening_death_rate')
    expect(practiceFocusMetric(undefined, undefined)).toBeNull()
  })
})

describe('practiceHeroKind', () => {
  it('leads with the focus drill over another habit’s coach drill and the session', () => {
    expect(practiceHeroKind({ ...base, focusPlan: true, focusDrills: 1, matchDrill: true, session: true })).toBe('focus')
  })
  it('leaves the Rank Up step (a paid schedule) ahead of the focus', () => {
    expect(practiceHeroKind({ ...base, focusPlan: true, focusDrills: 2, challenge: true })).toBe('challenge')
  })
  it('keeps a drill the player opened from a match report first', () => {
    expect(practiceHeroKind({ ...base, reportDrill: true, focusPlan: true, focusDrills: 1 })).toBe('report')
  })
  it('a focus without a trainer drill still leads over other habits’ drills', () => {
    expect(practiceHeroKind({ ...base, focusPlan: true, matchDrill: true, session: true })).toBe('focus')
    expect(practiceHeroKind({ ...base, focusPlan: true, challenge: true })).toBe('challenge')
  })
  it('falls back to the coach drill, the session, then nothing', () => {
    expect(practiceHeroKind({ ...base, matchDrill: true, session: true })).toBe('match')
    expect(practiceHeroKind({ ...base, session: true })).toBe('session')
    expect(practiceHeroKind(base)).toBe('empty')
  })
})

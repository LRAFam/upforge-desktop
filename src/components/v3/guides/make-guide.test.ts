import { describe, expect, it } from 'vitest'
import { canMakeGuides, guideConfirmLine, guideFocus, guideTypeFor, guidesLeftLine, guidesUsedUp } from './make-guide'

describe('make a guide (UXQ1225-D05)', () => {
  it('shows only to plans that include personal guides', () => {
    expect(canMakeGuides('premium')).toBe(true)
    expect(canMakeGuides('pro')).toBe(true)
    expect(canMakeGuides('admin')).toBe(true)
    expect(canMakeGuides('free')).toBe(false)
    expect(canMakeGuides(null)).toBe(false)
  })
  it('picks the aim guide for aim numbers, game sense otherwise', () => {
    expect(guideTypeFor('headshot_hit_rate')).toBe('mechanics')
    expect(guideTypeFor('adr')).toBe('mechanics')
    expect(guideTypeFor('traded_death_rate')).toBe('game_sense')
    expect(guideTypeFor(undefined)).toBe('game_sense')
  })
  it('says how many are left and what a guide uses', () => {
    expect(guidesLeftLine({ used: 1, limit: 4, remaining: 3 })).toBe('3 of 4 left this month')
    expect(guidesLeftLine({ used: 1, limit: null, remaining: null })).toBe('')
    expect(guideConfirmLine({ used: 1, limit: 4, remaining: 3 })).toBe('This uses 1 of your 3 guides left this month.')
    expect(guideConfirmLine({ used: 3, limit: 4, remaining: 1 })).toBe("This uses your last guide this month.")
    expect(guideConfirmLine(null)).toBe("This uses one of this month's guides.")
    expect(guidesUsedUp({ used: 4, limit: 4, remaining: 0 })).toBe(true)
    expect(guidesUsedUp({ used: 1, limit: 4, remaining: 3 })).toBe(false)
  })
  it('writes about the focus missed this match first', () => {
    const a = { label: 'Opening deaths', hit: true, metric: 'opening_death_rate' }
    const b = { label: 'Traded deaths', hit: false, metric: 'traded_death_rate' }
    expect(guideFocus([a, b])).toBe(b)
    expect(guideFocus([a])).toBe(a)
    expect(guideFocus([])).toBeNull()
  })
})

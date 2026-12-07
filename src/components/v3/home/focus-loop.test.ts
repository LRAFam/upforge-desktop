import { describe, expect, it } from 'vitest'
import { afterSlots, matchesLeftLine, planFocusLine, rankLine, trendBars, warmupFor } from './focus-loop'
import { habitDef } from '../../../lib/active-focus'

const habit = habitDef('traded_death_rate')!

describe('trendBars', () => {
  it('scales bars and the target line to the same box, newest marked', () => {
    const r = trendBars({
      habit, target: 0.36,
      trend: [{ matchId: 'a', share: 0.6, count: 6, hit: false }, { matchId: 'b', share: 0.3, count: 3, hit: true }],
    })
    expect(r.bars.map(b => b.height)).toEqual([87, 43])
    expect(r.bars[1]).toMatchObject({ now: true, label: '3 untraded deaths, on target' })
    expect(r.targetAt).toBe(52)
  })
})

describe('afterSlots', () => {
  it('shows the matches on target so far, then the ones still to play', () => {
    expect(afterSlots({ streak: 0 }).map(s => s.label)).toEqual(['Next match', 'Match after', 'Third match'])
    expect(afterSlots({ streak: 2 })).toEqual([
      { label: 'Match 1 in a row', state: 'hit' }, { label: 'Match 2 in a row', state: 'hit' }, { label: 'Next match', state: 'waiting' },
    ])
    expect(matchesLeftLine(1)).toBe('1 match left')
    expect(matchesLeftLine(3)).toBe('3 matches left')
  })
})

describe('rankLine', () => {
  it('says now and peak from the rank history', () => {
    const rows = [
      { date: '2026-11-01', rank: 'Diamond 2', rr: 10, elo: 1910 },
      { date: '2026-12-01', rank: 'Platinum 3', rr: 50, elo: 1750 },
    ]
    expect(rankLine(rows)).toBe('Now Platinum 3 · Peak Diamond 2')
    expect(rankLine([rows[0]])).toBe('Now Diamond 2 · at your peak')
    expect(rankLine([])).toBe('')
  })
})

describe('Warm-up and Plan read the same focus', () => {
  it('Warm-up offers the focus drill, or says plainly there is none', () => {
    expect(warmupFor({ habit: habitDef('headshot_hit_rate')! }, 'Head Height')).toEqual({
      title: 'Head Height · a short run before you queue', sub: 'For your focus: hits on the head.',
    })
    expect(warmupFor({ habit }, null)?.sub).toContain('No trainer drill for it yet')
    expect(warmupFor(null, 'Head Height')).toBeNull()
  })
  it('Plan names the focus and the matches left', () => {
    expect(planFocusLine({ habit, matchesLeft: 2 })).toBe('Your focus: untraded deaths · 2 matches left')
    expect(planFocusLine(null)).toBe('')
  })
})

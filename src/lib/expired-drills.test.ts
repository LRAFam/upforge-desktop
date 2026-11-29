import { describe, expect, it } from 'vitest'
import { expiredDrillRows, expiredReasonText, splitDrillLists } from './expired-drills'

const drill = (id: number, over: Record<string, unknown> = {}) => ({ id, category: 'mechanics', title: `Drill ${id}`, instructions: null, success_metric: null, practice_mode: null, baseline_score: 0, target_score: 70, status: 'active', ...over })

describe('expired coaching drills (#836)', () => {
  it('GET /api/drills: expired rows are listed apart and never counted as active', () => {
    const lists = splitDrillLists({
      active: [drill(1), drill(2, { status: 'expired' })],
      completed: [drill(3, { status: 'completed' })],
      paused: [],
      expired: [drill(4, { status: 'expired', expired_at: '2026-11-20T10:00:00Z', expired_reason: 'no_attempt' }), drill(2, { status: 'expired' })],
    })
    expect(lists.active.map(d => d.id)).toEqual([1])
    expect(lists.expired.map(d => d.id)).toEqual([2, 4])
  })

  it('older APIs: a plain array is all active; no expired list', () => {
    expect(splitDrillLists([drill(1)])).toEqual({ active: [drill(1)], expired: [] })
    expect(splitDrillLists(null)).toEqual({ active: [], expired: [] })
  })

  it('rows say "Expired", when, and why in plain words', () => {
    const now = new Date('2026-11-29T12:00:00Z')
    const rows = expiredDrillRows([
      drill(4, { status: 'expired', expired_at: '2026-11-20T10:00:00Z', expired_reason: 'no_attempt' }),
      drill(5, { status: 'expired', expired_at: null, expired_reason: 'replaced' }),
      drill(6),
    ] as never, t => t.toUpperCase(), 5, now)
    expect(rows).toEqual([
      { id: 4, title: 'DRILL 4', when: 'Expired 20 Nov', reason: 'Not tried for 30 days, so it no longer takes a drill slot.' },
      { id: 5, title: 'DRILL 5', when: 'Expired', reason: 'Replaced by a newer drill from your matches.' },
    ])
    expect(expiredReasonText('other')).toBe('No longer active.')
  })
})

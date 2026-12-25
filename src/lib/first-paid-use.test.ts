import { describe, expect, it } from 'vitest'
import { hardestRecentMatch } from './first-paid-use'

const now = new Date('2026-12-20T12:00:00Z')

describe('hardestRecentMatch', () => {
  it('picks the lowest-scored recent ranked match', () => {
    const m = hardestRecentMatch([
      { match_id: 'a', played_at: '2026-12-19T00:00:00Z', upforge_score: 60, queue: 'ranked' },
      { match_id: 'b', played_at: '2026-12-18T00:00:00Z', map: 'Haven', upforge_score: 38.6, queue: 'ranked' },
      { match_id: 'c', played_at: '2026-12-18T00:00:00Z', upforge_score: 10, queue: 'unrated' },
      { match_id: 'd', played_at: '2026-10-01T00:00:00Z', upforge_score: 5, queue: 'ranked' },
      { match_id: 'e', played_at: '2026-12-19T00:00:00Z', upforge_score: null },
    ], now)
    expect(m).toEqual({ matchId: 'b', line: 'Haven · 18 Dec', to: '/report/b?from=checkout' })
  })

  it('null when nothing qualifies or ids look wrong', () => {
    expect(hardestRecentMatch([], now)).toBeNull()
    expect(hardestRecentMatch(null, now)).toBeNull()
    expect(hardestRecentMatch([{ match_id: '../x', upforge_score: 1 }], now)).toBeNull()
  })
})

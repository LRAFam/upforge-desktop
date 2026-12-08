import { describe, expect, it } from 'vitest'
import { parseFocusMoments, type FocusMoment, type FocusMomentsHabit } from '../../electron/main/ipc/focus-moments-ipc'
import { habitDef } from './active-focus'
import { deepLinkQuery, groupByMatch, mapTarget, missingLine, momentMatchLine, momentsHeading, reportTarget, statsTarget } from './focus-moments'

const A = '11111111-2222-3333-4444-555555555555'
const B = '66666666-7777-8888-9999-000000000000'

/** A made-up GET /api/focus/moments body (MOMENTS-CONTRACT shape). */
const body = {
  success: true,
  game: 'valorant',
  window: { matches: 3 },
  habits: {
    opening_death_rate: {
      label: 'Opening deaths', per_moment: true, reason: null, kind: 'opening_death', count: 3, matches_counted: 2,
      moments: [
        { match_id: A, played_at: '2026-12-07T19:00:00+00:00', map: 'Ascent', round: 4, round_t_ms: 23000, t_ms: 800000, kind: 'opening_death',
          label: 'Round 4: died first, 0:23 into the round',
          opens: { report: { match_id: A, round: 4 }, map: { match_id: A, round: 4, duel_id: 9 }, replay_stats: { match_id: A }, rerun: { duel_id: 9 } } },
        { match_id: A, played_at: '2026-12-07T19:00:00+00:00', map: 'Ascent', round: 11, round_t_ms: null, t_ms: null, kind: 'opening_death',
          label: 'Round 11: died first',
          opens: { report: { match_id: A, round: 11 }, map: { match_id: A, round: 11, duel_id: null }, replay_stats: null, rerun: null } },
        { match_id: B, played_at: null, map: null, round: 2, round_t_ms: null, t_ms: null, kind: 'opening_death', label: 'Round 2: died first',
          opens: { report: { match_id: B, round: 2 }, map: null, replay_stats: null, rerun: null } },
        { match_id: B, round: 0, label: 'bad' },
      ],
      missing: [{ match_id: 'older', played_at: null, reason: 'no_round_data' }],
    },
    leg_hit_rate: { label: 'Hits on the legs', per_moment: false, reason: 'no_per_round_count', count: null, moments: [], missing: [] },
  },
}

function parsed(): Record<string, FocusMomentsHabit> {
  const r = parseFocusMoments(body)
  if (!r.ok) throw new Error('parse failed')
  return r.habits
}

describe('parseFocusMoments', () => {
  it('keeps valid rows, drops bad ones and counts only what is listed', () => {
    const h = parsed().opening_death_rate
    expect(h.moments.map(m => m.round)).toEqual([4, 11, 2])
    expect(h.count).toBe(3)
    expect(h.missing).toEqual([{ matchId: 'older', playedAt: null }])
    expect(h.moments[0].opens.rerun).toEqual({ duelId: 9 })
    expect(h.moments[1].opens.map).toEqual({ matchId: A, round: 11, duelId: null })
    expect(parsed().leg_hit_rate).toMatchObject({ perMoment: false, count: null, moments: [] })
  })

  it('refuses a body without success', () => {
    expect(parseFocusMoments({ success: false })).toEqual({ ok: false, error: 'Could not load your rounds.' })
  })
})

describe('focus moment links', () => {
  const [withAll, noDuel, bare] = parsed().opening_death_rate.moments as [FocusMoment, FocusMoment, FocusMoment]

  it('opens the report at the round, Your map at the death, stats for the match', () => {
    expect(reportTarget(withAll)).toEqual({ path: `/report/${A}`, query: { round: '4' } })
    expect(mapTarget(withAll)).toEqual({ path: '/stats/map', query: { match_id: A, round: '4', duel_id: '9' } })
    expect(mapTarget(noDuel)).toEqual({ path: '/stats/map', query: { match_id: A, round: '11' } })
    expect(statsTarget(withAll)).toEqual({ path: '/stats/shooting', query: { match_id: A } })
    expect(mapTarget(bare)).toBeNull()
    expect(statsTarget(bare)).toBeNull()
  })

  it('reads deep-link queries strictly', () => {
    expect(deepLinkQuery({ match_id: A, round: '4', duel_id: '9' })).toEqual({ matchId: A, round: 4, duelId: 9 })
    expect(deepLinkQuery({ match_id: 'nope', round: '-1', duel_id: 'x' })).toEqual({ matchId: null, round: null, duelId: null })
    expect(deepLinkQuery({})).toEqual({ matchId: null, round: null, duelId: null })
  })

  it('groups rows by match, newest first', () => {
    expect(groupByMatch([withAll, noDuel, bare]).map(g => [g.matchId, g.rows.length])).toEqual([[A, 2], [B, 1]])
  })

  it('names the match without inventing a map or day', () => {
    expect(momentMatchLine(bare)).toBe('')
    expect(momentMatchLine(withAll, m => m.toUpperCase())).toMatch(/^ASCENT · /)
  })
})

describe('focus moment wording', () => {
  const habit = habitDef('opening_death_rate')!

  it('says the listed count over the matches that had data', () => {
    const h = parsed().opening_death_rate
    expect(momentsHeading(habit, h)).toBe('Your 3 opening deaths over your last 2 matches')
    expect(missingLine(h)).toBe('1 match has no round data, so it is not in this list.')
    expect(momentsHeading(habit, { ...h, count: 0, moments: [], matchesCounted: 1 })).toBe('No opening deaths over your last 1 match.')
    expect(momentsHeading(habitDef('traded_death_rate')!, { ...h, count: 1 })).toBe('Your 1 untraded death over your last 2 matches')
    // Clutch rows are every clutch, won or lost: never "clutches won".
    expect(momentsHeading(habitDef('clutch_win_rate')!, { ...h, count: 10 })).toBe('Your 10 clutches over your last 2 matches')
    expect(momentsHeading(habitDef('clutch_win_rate')!, { ...h, count: 0, moments: [] })).toBe('No clutches over your last 2 matches.')
  })
})

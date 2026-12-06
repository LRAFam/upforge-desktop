import { describe, expect, it } from 'vitest'
import type { AnalysisItem } from '../../../env.d.ts'
import type { MatchReportRow } from '../matches/report-rows'
import { REPORT_ROW_ID, heroInsightMatch, heroRow, recentRows } from './synced-home'

function analysis(over: Partial<AnalysisItem> = {}): AnalysisItem {
  return {
    id: 7, match_id: 'old', played_at: '2026-11-24T18:00:00Z', created_at: '2026-11-24T19:00:00Z', job_id: null, status: 'completed',
    map: 'Abyss', agent: 'Jett', game_mode: 'competitive', won: false, kills: 20, deaths: 15, assists: 3, kda: 1.5, combat_score: 250,
    overall_score: 60, rounds_won: 11, rounds_lost: 13, hs_pct: 25, rank: null, ...over,
  }
}
function report(over: Partial<MatchReportRow> = {}): MatchReportRow {
  return { match_id: 'new', played_at: '2026-12-06T18:00:00Z', map: 'Bind', agent: 'Jett', won: true, score: { ally: 13, enemy: 9 }, headline: null, notes_source: null, ...over }
}
const label = (m: string) => m

describe('Coach page hero follows the newest synced match', () => {
  it('uses a newer synced match over an older analysed one', () => {
    const hero = heroRow([analysis()], [report()])!
    expect(hero).toMatchObject({ id: REPORT_ROW_ID, match_id: 'new', map: 'Bind', rounds_won: 13, rounds_lost: 9, won: true })
    expect(heroInsightMatch(hero, label)).toMatchObject({ key: 'm:new', analysed: false })
    expect(heroInsightMatch(hero, label)!.label).toContain('not analysed yet')
  })

  it('keeps the analysed row when it is the newest match or the same match', () => {
    expect(heroRow([analysis()], [report({ played_at: '2026-11-01T00:00:00Z' })])!.id).toBe(7)
    expect(heroRow([analysis({ match_id: 'new' })], [report()])!.id).toBe(7)
    expect(heroRow([analysis({ id: 1, match_id: 'x', played_at: '2026-11-01T00:00:00Z' }), analysis({ id: 2, match_id: 'new' })], [report()])!.id).toBe(2)
  })

  it('falls back to the analysed list (or nothing) with no reports', () => {
    expect(heroRow([analysis()], [])!.id).toBe(7)
    expect(heroRow([], [])).toBeNull()
  })
})

describe('Recent lists synced matches too', () => {
  it('merges analysed and report-only matches, newest first, one row per match', () => {
    const rows = recentRows([analysis()], [report(), report({ match_id: 'old', played_at: '2026-11-24T18:00:00Z' })])
    expect(rows.map(r => [r.key, r.analysed])).toEqual([['m:new', false], ['m:old', true]])
    expect(rows[0]).toMatchObject({ score: { won: 13, lost: 9 }, analysis: null, matchId: 'new' })
  })

  it('caps the list', () => {
    const many = Array.from({ length: 6 }, (_, i) => report({ match_id: `r${i}`, played_at: `2026-12-0${i + 1}T10:00:00Z` }))
    expect(recentRows([], many, 4).map(r => r.matchId)).toEqual(['r5', 'r4', 'r3', 'r2'])
  })
})

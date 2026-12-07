import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'
import type { AnalysisItem } from '../../../env.d.ts'
import { ANALYSIS_ROW_STATUS, analysisOnlyRows, analysisRowView, showAnalysisRows, type AnalysisOnlyRow } from './analysis-rows'
import { matchListCount, matchListGroups } from './report-rows'

const analysis = (over: Partial<AnalysisItem> = {}): AnalysisItem => ({
  id: 1, job_id: null, status: 'completed', map: 'Abyss', agent: 'Jett', game_mode: 'COMPETITIVE', won: true,
  kills: 20, deaths: 12, assists: 4, kda: 2, combat_score: 250, overall_score: 70, rounds_won: 13, rounds_lost: 9,
  hs_pct: 22, rank: null, created_at: '2026-11-24T20:00:00Z', played_at: '2026-11-24T19:20:00Z', match_id: 'm1', ...over,
})
const row = (over: Partial<AnalysisItem> = {}, game: AnalysisOnlyRow['game'] = 'valorant'): AnalysisOnlyRow => ({ game, analysis: analysis(over) })

describe('Analysed lists AI-analysed matches with no video on this PC', () => {
  it('adds one row per finished analysis the library has no recording for', () => {
    const loaded = [
      row({ id: 1, match_id: 'm1' }),
      row({ id: 2, match_id: 'm2' }),                      // has a recording (by analysis id)
      row({ id: 3, match_id: 'm3' }),                      // has a recording (by match id)
      row({ id: 4, match_id: 'm4', status: 'processing' }), // not analysed yet
      row({ id: 5, match_id: 'm5', status: 'failed' }),
      row({ id: 6, match_id: 'm1', overall_score: null, created_at: '2026-11-25T00:00:00Z' }), // re-run of m1
      row({ id: 7, match_id: null }, 'cs2'),
    ]
    const recordings = [{ analysisId: 2 }, { matchId: 'm3' }]
    expect(analysisOnlyRows(loaded, recordings).map(r => r.analysis.id)).toEqual([1, 7])
  })

  it('counts every analysed match: recordings with video plus rows without', () => {
    const recs = [{ id: 'r1', analysisId: 2, matchId: 'm2', recordedAt: Date.parse('2026-11-30T12:00:00Z') }]
    const rows = analysisOnlyRows([row({ id: 1 }), row({ id: 2, match_id: 'm2' }), row({ id: 3, match_id: 'm3' })], recs)
    const groups = matchListGroups(recs as never, [], r => r.recordedAt ?? 0, Date.parse('2026-12-07T12:00:00Z'), rows)
    expect(matchListCount(groups)).toBe(3)
    expect(groups.flatMap(g => g.items.map(i => i.kind))).toEqual(['recording', 'analysis', 'analysis'])
  })

  it('only under Analysed, not for alts-only or select-to-delete', () => {
    expect(showAnalysisRows({ status: 'analysed', account: 'all', selecting: false })).toBe(true)
    expect(showAnalysisRows({ status: 'all', account: 'all', selecting: false })).toBe(false)
    expect(showAnalysisRows({ status: 'analysed', account: 'alt', selecting: false })).toBe(false)
    expect(showAnalysisRows({ status: 'analysed', account: 'all', selecting: true })).toBe(false)
  })

  it('reads like a match row: result, map, AI rating', () => {
    const v = analysisRowView(row(), Date.parse('2026-12-07T12:00:00Z'))
    expect(v).toMatchObject({ tone: 'win', resultWord: 'Victory', score: '13–9', mapLabel: 'Abyss' })
    expect(v.rating).toMatchObject({ kind: 'coach', text: '7/10', caption: 'AI rating' })
    expect(ANALYSIS_ROW_STATUS).toBe('No video on this PC')
  })

  it('MatchesV3 draws the rows and opens the review', () => {
    const page = readFileSync(new URL('../../../views/v3/MatchesV3.vue', import.meta.url), 'utf8')
    expect(page).toMatch(/<AnalysisRowV3 v-if="item\.kind === 'analysis'" :row="item\.analysis" @open="openAnalysisRow\(item\.analysis\)"/)
    expect(page).toMatch(/openGameAnalysis\(row\.game, row\.analysis, router\)/)
    expect(page).toMatch(/loadGameAnalyses\(game, 100\)/)
  })
})

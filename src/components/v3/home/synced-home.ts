/**
 * Valorant Home with synced Riot matches, not only analysed ones (pure, testable).
 *
 * Every synced Valorant match has a free match report, and the coach line / rounds strip already
 * describe the newest synced match. The hero and "Recent" used analysed matches only, so the hero
 * could show a match from weeks ago under advice about today's game, and "Recent" skipped every
 * match that was never analysed.
 */
import type { AnalysisItem } from '../../../env.d.ts'
import type { MatchReportRow } from '../matches/report-rows'
import { analysedMatch, matchTime, shortDate, type InsightMatch } from './home-v3'

/** Marks a hero row built from a match report (no analysis behind it): opens the report, not an analysis. */
export const REPORT_ROW_ID = -1

function playedMs(iso: string | null | undefined): number {
  const t = iso ? Date.parse(iso) : NaN
  return Number.isFinite(t) ? t : 0
}

/** A match report shaped like an analysis row, so the hero can draw it (score, map, agent, result). */
export function reportAsHeroRow(r: MatchReportRow): AnalysisItem {
  return {
    id: REPORT_ROW_ID, match_id: r.match_id, played_at: r.played_at, created_at: r.played_at ?? '',
    job_id: null, status: 'report', map: r.map, agent: r.agent, game_mode: r.game_mode ?? r.queue ?? null,
    won: r.won, kills: null, deaths: null, assists: null, kda: null, combat_score: null, overall_score: null,
    upforge_score: r.upforge_score ?? null, rounds_won: r.score?.ally ?? null, rounds_lost: r.score?.enemy ?? null,
    hs_pct: null, rank: null,
  }
}

/**
 * The hero match: the newest synced match when it was played after the newest analysed one
 * (and isn't that same match), else the newest analysed match.
 */
export function heroRow(analyses: readonly AnalysisItem[], reports: readonly MatchReportRow[]): AnalysisItem | null {
  const analysed = analyses[0] ?? null
  const newestReport = [...reports].sort((a, b) => playedMs(b.played_at) - playedMs(a.played_at))[0]
  if (!newestReport) return analysed
  if (analysed?.match_id && analysed.match_id === newestReport.match_id) return analysed
  if (analysed && playedMs(matchTime(analysed)) >= playedMs(newestReport.played_at)) return analysed
  // An analysis of the same match further down the list keeps its richer row.
  return analyses.find(a => a.match_id === newestReport.match_id) ?? reportAsHeroRow(newestReport)
}

export interface RecentRow {
  key: string
  map: string | null
  agent: string | null
  playedAt: string | null
  won: boolean | null
  score: { won: number; lost: number } | null
  analysed: boolean
  /** Set for analysed rows (opens the analysis); report rows open /report/{matchId}. */
  analysis: AnalysisItem | null
  matchId: string | null
}

/** Newest played first: analysed matches plus synced matches never analysed (one row per match). */
export function recentRows(analyses: readonly AnalysisItem[], reports: readonly MatchReportRow[], n = 4): RecentRow[] {
  const rows: RecentRow[] = analyses.map(a => ({
    key: a.match_id ? `m:${a.match_id}` : `a:${a.id}`, map: a.map, agent: a.agent, playedAt: matchTime(a), won: a.won,
    score: a.rounds_won != null && a.rounds_lost != null ? { won: a.rounds_won, lost: a.rounds_lost } : null,
    analysed: true, analysis: a, matchId: a.match_id ?? null,
  }))
  const seen = new Set(rows.map(r => r.key))
  for (const r of reports) {
    const key = `m:${r.match_id}`
    if (!r.match_id || seen.has(key)) continue
    seen.add(key)
    rows.push({
      key, map: r.map, agent: r.agent, playedAt: r.played_at, won: r.won,
      score: r.score ? { won: r.score.ally, lost: r.score.enemy } : null, analysed: false, analysis: null, matchId: r.match_id,
    })
  }
  return rows.sort((a, b) => playedMs(b.playedAt) - playedMs(a.playedAt)).slice(0, n)
}

/** The hero's "which match" tag: analysed rows as before, a report hero as "… · not analysed yet". */
export function heroInsightMatch(
  row: AnalysisItem | null | undefined,
  mapLabel: (m: string) => string,
): InsightMatch | null {
  if (!row) return null
  if (row.id !== REPORT_ROW_ID) return analysedMatch(row, mapLabel)
  const label = [row.map ? mapLabel(row.map) : 'Match', shortDate(matchTime(row)) || null, 'not analysed yet'].filter(Boolean).join(' · ')
  return { key: `m:${row.match_id}`, label, analysed: false }
}

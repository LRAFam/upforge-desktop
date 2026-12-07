/**
 * AI-analysed matches with no footage on this PC (or in the cloud list). "Analysed" used to list only
 * recordings, so it showed far fewer matches than Progress and Coaching reviews. These rules add one
 * plain row per such analysis under Analysed; it opens the review (no video).
 */
import type { AnalysisItem } from '../../../env.d.ts'
import type { PrimaryGame } from '../../../lib/games'
import type { LibraryRecording } from '../../../lib/footage-library'
import { isAnalysisProcessing } from '../../../lib/dashboard-match-row'
import { modeQueueLabel } from '../../../lib/game-queue'
import { matchScore, type MatchScoreDisplay } from '../../../lib/upforge-score'
import { dedupeAnalysesByMatch, formatMatchDate, matchMapLabel } from './match-meta'
import { reviewPlayedAt, scoreLine, resultTone } from '../reviews/reviews-v3'

export const ANALYSIS_ROW_STATUS = 'No video on this PC'

/** One server analysis and the game it was loaded for (AnalysisItem has no game field). */
export interface AnalysisOnlyRow {
  game: PrimaryGame
  analysis: AnalysisItem
}

/** Finished analyses only: queued, running and failed sessions stay in Coaching reviews. */
function isAnalysed(a: AnalysisItem): boolean {
  return a.status === 'completed' && !isAnalysisProcessing(a)
}

/**
 * Analyses the library has no row for, one per match (re-runs collapse like Coaching reviews).
 * A recording with the analysis id, or with the same match id, keeps its own row.
 */
export function analysisOnlyRows(
  loaded: ReadonlyArray<AnalysisOnlyRow>,
  recordings: ReadonlyArray<Pick<LibraryRecording, 'analysisId' | 'matchId'>>,
): AnalysisOnlyRow[] {
  const shownIds = new Set(recordings.map(r => r.analysisId).filter((id): id is number => typeof id === 'number'))
  const shownMatches = new Set(recordings.map(r => r.matchId).filter((id): id is string => typeof id === 'string' && id !== ''))
  const out: AnalysisOnlyRow[] = []
  const seen = new Set<number>()
  for (const game of [...new Set(loaded.map(r => r.game))]) {
    const items = dedupeAnalysesByMatch(loaded.filter(r => r.game === game).map(r => r.analysis))
    for (const a of items) {
      if (!a || typeof a.id !== 'number' || seen.has(a.id) || !isAnalysed(a)) continue
      if (shownIds.has(a.id) || (a.match_id && shownMatches.has(a.match_id))) continue
      seen.add(a.id)
      out.push({ game, analysis: a })
    }
  }
  return out
}

/** Analysis rows belong to the Analysed view only (not alts-only, not select-to-delete: nothing to delete). */
export function showAnalysisRows(view: { status: string; account: string; selecting: boolean }): boolean {
  return !view.selecting && view.status === 'analysed' && view.account !== 'alt'
}

export function analysisRowPlayedAt(row: AnalysisOnlyRow): number {
  return reviewPlayedAt(row.analysis)
}

export interface AnalysisRowView {
  tone: 'win' | 'loss' | 'none'
  resultWord: string
  score: string
  mapLabel: string
  /** "Jett · 2d ago · Competitive" */
  meta: string
  rating: MatchScoreDisplay | null
}

export function analysisRowView(row: AnalysisOnlyRow, now = Date.now()): AnalysisRowView {
  const a = row.analysis
  const tone = resultTone(a)
  const score = scoreLine(a)
  return {
    tone,
    resultWord: tone === 'win' ? 'Victory' : tone === 'loss' ? 'Defeat' : score ? 'Draw' : '',
    score,
    mapLabel: matchMapLabel(row.game, a.map),
    meta: [a.agent, formatMatchDate(analysisRowPlayedAt(row), now), modeQueueLabel(row.game, a.game_mode)].filter(Boolean).join(' · '),
    rating: matchScore(a),
  }
}

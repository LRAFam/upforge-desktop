/**
 * Matches without a recording. The free match report exists for every synced Valorant match, but
 * Matches only listed recordings, so a match that was not recorded could not be found again.
 * These rules add one plain row per such match (it opens the report) to the same dated list.
 */
import type { LibraryRecording } from '../../../lib/footage-library'
import { modeQueueLabel } from '../../../lib/game-queue'
import { matchScore, type MatchScoreDisplay } from '../../../lib/upforge-score'
import { formatMatchDate, groupByMatchDate, matchMapLabel, type MatchDateGroup } from './match-meta'
import { analysisRowPlayedAt, type AnalysisOnlyRow } from './analysis-rows'
import { getRecordedModesForGame, isModeFilteredOut, VALORANT_RECORDABLE_MODES } from '../../../../electron/main/recorded-modes-filter'

/** One stored match report as GET /api/match-reports lists it. */
export interface MatchReportRow {
  match_id: string
  played_at: string | null
  map: string | null
  agent: string | null
  won: boolean | null
  score: { ally: number; enemy: number } | null
  headline: string | null
  notes_source: string | null
  game_mode?: string | null
  queue?: string | null
  upforge_score?: number | null
}

export type MatchListItem =
  | { kind: 'recording'; key: string; rec: LibraryRecording }
  | { kind: 'report'; key: string; report: MatchReportRow }
  | { kind: 'analysis'; key: string; analysis: AnalysisOnlyRow }

const MATCH_ID = /^[A-Za-z0-9_-]{1,64}$/

/** Reports of matches the library has no recording for (a recorded match keeps its recording row). */
export function reportOnlyRows(
  reports: readonly MatchReportRow[],
  recordings: ReadonlyArray<Pick<LibraryRecording, 'matchId'>>,
): MatchReportRow[] {
  const recorded = new Set(recordings.map(r => r.matchId).filter((id): id is string => typeof id === 'string' && id !== ''))
  const seen = new Set<string>()
  return reports.filter((r) => {
    if (typeof r?.match_id !== 'string' || !MATCH_ID.test(r.match_id)) return false
    if (recorded.has(r.match_id) || seen.has(r.match_id)) return false
    seen.add(r.match_id)
    return true
  })
}

/**
 * Report rows are Valorant matches on the main account with no footage, so they only belong in the
 * unfiltered view: a footage status ("On this PC", "In cloud"…), another game, the alts-only
 * filter or select-to-delete mode never shows them.
 */
export function showReportRows(view: { game: string; status: string; account: string; selecting: boolean }): boolean {
  return !view.selecting && view.status === 'all' && view.account !== 'alt' && (view.game === 'all' || view.game === 'valorant')
}

/**
 * Matches opened on "Action required" with nothing waiting, while the player does have other matches
 * (recordings or report-only rows): show All instead of an empty list.
 */
export function fallBackFromActionRequired(view: { status: string; loading: boolean; waiting: number; recordings: number; reportOnly: number }): boolean {
  return view.status === 'action_required' && !view.loading && view.waiting === 0 && (view.recordings > 0 || view.reportOnly > 0)
}

export function reportPlayedAt(report: Pick<MatchReportRow, 'played_at'>): number {
  const ms = report.played_at ? Date.parse(report.played_at) : NaN
  return Number.isFinite(ms) ? ms : 0
}

/** Recordings, report-only and analysis-only matches in one list, newest first, grouped by match date. */
export function matchListGroups(
  recordings: readonly LibraryRecording[],
  reports: readonly MatchReportRow[],
  recordingDate: (rec: LibraryRecording) => number,
  now = Date.now(),
  analyses: readonly AnalysisOnlyRow[] = [],
): MatchDateGroup<MatchListItem>[] {
  // One row per key: a recording listed twice (e.g. while an upload state reloads) made Vue's keyed list
  // render stale rows, so a group's count and its rows disagreed ("This week 2" above 3 rows).
  const seen = new Set<string>()
  const items: MatchListItem[] = [
    ...recordings.map((rec): MatchListItem => ({ kind: 'recording', key: `rec:${rec.id}`, rec })),
    ...reports.map((report): MatchListItem => ({ kind: 'report', key: `report:${report.match_id}`, report })),
    ...analyses.map((analysis): MatchListItem => ({ kind: 'analysis', key: `analysis:${analysis.analysis.id}`, analysis })),
  ].filter((item) => { if (seen.has(item.key)) return false; seen.add(item.key); return true })
  return groupByMatchDate(items, item => (item.kind === 'recording' ? recordingDate(item.rec) : item.kind === 'report' ? reportPlayedAt(item.report) : analysisRowPlayedAt(item.analysis)), now)
}

/** Older report pages appended to the list, once per match. */
export function mergeReportPages(existing: readonly MatchReportRow[], page: readonly MatchReportRow[]): MatchReportRow[] {
  const seen = new Set(existing.map(r => r.match_id))
  return [...existing, ...page.filter(r => typeof r?.match_id === 'string' && !seen.has(r.match_id) && (seen.add(r.match_id), true))]
}

/** played_at of the oldest report, for the next (older) page; null when none has a date. */
export function oldestPlayedAt(reports: readonly MatchReportRow[]): string | null {
  let oldest: { at: string; ms: number } | null = null
  for (const r of reports) {
    const ms = r.played_at ? Date.parse(r.played_at) : NaN
    if (Number.isFinite(ms) && (!oldest || ms < oldest.ms)) oldest = { at: r.played_at!, ms }
  }
  return oldest?.at ?? null
}

/** Rows the list will draw: the header count is this number, never a separate tally. */
export function matchListCount(groups: ReadonlyArray<{ items: readonly unknown[] }>): number {
  return groups.reduce((n, g) => n + g.items.length, 0)
}

/** The coach's one-line headline for a recorded match (its free report), shown as the row's insight line. */
export function insightByMatchId(reports: readonly MatchReportRow[]): Map<string, string> {
  const out = new Map<string, string>()
  for (const r of reports) {
    const line = typeof r?.headline === 'string' ? r.headline.trim() : ''
    if (line && typeof r.match_id === 'string' && !out.has(r.match_id)) out.set(r.match_id, line)
  }
  return out
}

export interface ReportRowView {
  tone: 'win' | 'loss' | 'none'
  resultWord: string
  score: string
  mapLabel: string
  /** "Jett · 2d ago · Unrated" */
  meta: string
  score1000: MatchScoreDisplay | null
  /** The coach's headline, or a plain line when the report has facts only. */
  line: string
}

export function reportRowView(report: MatchReportRow, now = Date.now()): ReportRowView {
  const score = report.score && Number.isFinite(report.score.ally) && Number.isFinite(report.score.enemy)
    ? `${report.score.ally}–${report.score.enemy}` : ''
  const tone = report.won === true ? 'win' : report.won === false ? 'loss' : 'none'
  const date = formatMatchDate(reportPlayedAt(report), now)
  return {
    tone,
    resultWord: tone === 'win' ? 'Victory' : tone === 'loss' ? 'Defeat' : score ? 'Draw' : '',
    score,
    mapLabel: matchMapLabel('valorant', report.map),
    meta: [report.agent, date, modeQueueLabel('valorant', report.game_mode)].filter(Boolean).join(' · '),
    score1000: matchScore({ upforge_score: report.upforge_score }),
    line: report.headline?.trim() || 'Match facts',
  }
}

/** Why a synced match has no recording, and where to change it. Only says what we can see today. */
export interface NotRecordedReason {
  text: string
  fix: { label: string; path: string }
}

export interface RecordingSettingsLike {
  recordedModes?: string[]
  recordedModesByGame?: { valorant?: string[] } | null
}

export function notRecordedReason(gameMode: string | null | undefined, settings: RecordingSettingsLike | null | undefined): NotRecordedReason {
  const fix = { label: 'Recording settings', path: '/settings?tab=recording' }
  const key = gameMode?.trim().toUpperCase().replace(/[\s-]+/g, '_') || null
  if (settings && key) {
    const modes = getRecordedModesForGame(settings.recordedModesByGame as Parameters<typeof getRecordedModesForGame>[0], 'valorant', settings.recordedModes)
    if (isModeFilteredOut(modes, key, VALORANT_RECORDABLE_MODES)) {
      const name = modeQueueLabel('valorant', key).split(' · ')[0] || key
      return { text: `${name} isn't in your recorded modes`, fix: { label: 'Change recorded modes', path: fix.path } }
    }
  }
  // We can't see what happened at match time, so this stays a "may".
  return { text: 'UpForge or OBS may not have been running', fix }
}

import { sanitizeHabitHistory } from '../components/analysis/habit-history'
import type { DuelMoment } from './duel-moments'
import { normalizeDuelMoment, normalizeDuelMoments, parseVideoEvidence, type VideoEvidence } from './duel-moments'
import { parseMatchHighlightsFromApi, type MatchHighlight } from './match-highlights'
import type { SkillProfileSnapshot } from './skill-profile'
import type { MatchSpatialSummary } from './spatial-types'
import { sanitizeUnsupportedRankClaimsForDisplay } from './coaching-copy-safety'
import { sanitizeUpforgeScore, sanitizeUpforgeScoreBreakdown, type UpforgeScoreBreakdown } from './upforge-score-breakdown'

export interface TimingComparisonRow {
  id: string
  type: string
  round: number | null
  label: string
  player_label: string
  reference_label: string
  reference_scope: string
  difference_seconds: number
  result: string
  video_offset_ms?: number | null
}

export interface AnalysisDetailEnriched {
  summary: string | null
  coaching_diagnosis: string | null
  verdict: string | null
  top_issue: string | null
  key_strengths: string[]
  priority_improvements: string[]
  coaching_tags: string[]
  category_scores: Array<{ category: string; score: number; reasoning?: string }>
  drill_recommendations: Array<{
    title?: string
    category?: string
    practice_mode?: string
    instructions?: string
    why_this_drill?: string
    success_metric?: string
  }>
  pattern_insights: string[]
  /** Habits this match flagged again + its drill (API ≥ 2026-11-07). */
  habit_history?: import('../components/analysis/habit-history').HabitHistory | null
  behaviours: Array<{
    behaviour_id: string
    title?: string
    occurrences?: number
    confidence?: string
    evidence: string[]
  }>
  insights: Array<{
    behaviour_id: string
    verdict?: string
    text?: string
  }>
  confidence: Record<string, string> | null
  observation_confidence: string | null
  ally_score: number | null
  enemy_score: number | null
  duel_moments: DuelMoment[] | null
  /** N of M duels reviewed from video (AI ≥ 2026-11-15); null/absent when the API does not pass it. */
  video_evidence?: VideoEvidence | null
  match_highlights: MatchHighlight[] | null
  timing_comparisons: TimingComparisonRow[]
  spatial_summary: MatchSpatialSummary | null
  skill_profile: SkillProfileSnapshot | null
  pipeline: string | null
  /** Stats-only report flags (video couldn't be reviewed); credit_returned only when the API refunded it. */
  report_type: string | null
  coaching_source: string | null
  limitations: string[]
  is_degraded: boolean
  credit_returned: boolean
  heatmap_insight: string | null
  /** Stats-based UpForge score 0–1000 (API); null until scored. */
  upforge_score: number | null
  /** "Why 612?" inputs and baseline; null when not scored. */
  upforge_score_breakdown: UpforgeScoreBreakdown | null
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' ? value as Record<string, unknown> : null
}

/** Pull spatial intel from poll payloads or full analysis objects (nested under match_data). */
export function extractSpatialFromAnalysisPayload(
  payload: Record<string, unknown> | null | undefined,
): MatchSpatialSummary | null {
  if (!payload) return null

  const direct = asRecord(payload.spatial_summary)
  if (direct?.events && Array.isArray(direct.events) && direct.events.length > 0) {
    return direct as unknown as MatchSpatialSummary
  }

  const md = asRecord(payload.match_data)
  const nested = asRecord(md?.spatialSummary) ?? asRecord(md?.spatial_summary)
  if (nested?.events && Array.isArray(nested.events) && nested.events.length > 0) {
    return nested as unknown as MatchSpatialSummary
  }

  if (direct) return direct as unknown as MatchSpatialSummary
  if (nested) return nested as unknown as MatchSpatialSummary
  return null
}

/** "1:05" → 65; anything else → null. */
function clockSeconds(label: unknown): number | null {
  if (typeof label !== 'string') return null
  const m = label.trim().match(/^(\d{1,2}):(\d{2})$/)
  return m ? Number(m[1]) * 60 + Number(m[2]) : null
}

/** No plant lands this early in a round (barriers + walking to site): such a value is missing data, not tempo. */
const MIN_PLANT_SECONDS = 10

/**
 * The player's own time for a comparison, or null when it is missing or impossible. A missing value used to
 * read as "You 0:00 … Fast plant, good tempo": praise built from no data.
 */
function playerSecondsOf(row: Record<string, unknown>): number | null {
  const sec = typeof row.player_seconds === 'number' && Number.isFinite(row.player_seconds)
    ? row.player_seconds
    : clockSeconds(row.player_label)
  if (sec == null || sec <= 0) return null
  if (row.type === 'plant' && sec < MIN_PLANT_SECONDS) return null
  return sec
}

export function parseTimingComparisons(raw: unknown): TimingComparisonRow[] {
  if (!Array.isArray(raw)) return []
  const out: TimingComparisonRow[] = []
  for (const item of raw) {
    const row = asRecord(item)
    if (!row || typeof row.label !== 'string') continue
    if (playerSecondsOf(row) == null || typeof row.difference_seconds !== 'number') continue
    out.push({
      id: typeof row.id === 'string' ? row.id : `timing-${out.length}`,
      type: typeof row.type === 'string' ? row.type : 'timing',
      round: typeof row.round === 'number' ? row.round : null,
      label: row.label,
      player_label: typeof row.player_label === 'string'
        ? row.player_label
        : (typeof row.player_seconds === 'number' ? `${row.player_seconds}s` : '—'),
      reference_label: typeof row.reference_label === 'string'
        ? row.reference_label
        : (typeof row.reference_seconds === 'number' ? `${row.reference_seconds}s` : '—'),
      reference_scope: typeof row.reference_scope === 'string' ? row.reference_scope : 'Rank avg',
      difference_seconds: typeof row.difference_seconds === 'number' ? row.difference_seconds : 0,
      result: typeof row.result === 'string' ? row.result : '',
      video_offset_ms: typeof row.video_offset_ms === 'number' ? row.video_offset_ms : null,
    })
  }
  return out
}

function parseSkillProfile(raw: unknown): SkillProfileSnapshot | null {
  const row = asRecord(raw)
  if (!row?.skills || typeof row.skills !== 'object') return null
  return row as unknown as SkillProfileSnapshot
}

function stringList(raw: unknown): string[] {
  return Array.isArray(raw) ? raw.filter((item): item is string => typeof item === 'string') : []
}

function recordList(raw: unknown): Record<string, unknown>[] {
  return Array.isArray(raw)
    ? raw.filter((item): item is Record<string, unknown> => Boolean(asRecord(item)))
    : []
}

function stringRecord(raw: unknown): Record<string, string> | null {
  const row = asRecord(raw)
  if (!row) return null
  const entries = Object.entries(row).filter((entry): entry is [string, string] => (
    typeof entry[1] === 'string'
  ))
  return entries.length ? Object.fromEntries(entries) : null
}

/** Normalize GET /api/analysis/{id} or poll result into desktop coaching detail. */
export function enrichAnalysisDetail(analysis: Record<string, unknown>): AnalysisDetailEnriched {
  const md = asRecord(analysis.match_data) ?? {}
  const priorityImprovements = stringList(analysis.priority_improvements)
  const coachingTags = stringList(analysis.coaching_tags)

  const spatial = extractSpatialFromAnalysisPayload(analysis)
  const matchHighlights = parseMatchHighlightsFromApi(analysis.match_highlights)

  return {
    summary: sanitizeUnsupportedRankClaimsForDisplay(
      typeof analysis.summary === 'string' ? analysis.summary : null,
    ),
    coaching_diagnosis: sanitizeUnsupportedRankClaimsForDisplay(
      typeof analysis.coaching_diagnosis === 'string' ? analysis.coaching_diagnosis : null,
    ),
    verdict: sanitizeUnsupportedRankClaimsForDisplay(
      typeof analysis.verdict === 'string' ? analysis.verdict : null,
    ),
    top_issue: sanitizeUnsupportedRankClaimsForDisplay(
      typeof analysis.top_issue === 'string' ? analysis.top_issue : null,
    ),
    key_strengths: stringList(analysis.key_strengths)
      .map(item => sanitizeUnsupportedRankClaimsForDisplay(item) ?? ''),
    priority_improvements: priorityImprovements
      .map(item => sanitizeUnsupportedRankClaimsForDisplay(item) ?? ''),
    coaching_tags: coachingTags,
    category_scores: recordList(analysis.category_scores)
      .filter(row => typeof row.category === 'string' && typeof row.score === 'number')
      .map(row => ({
        category: row.category as string,
        score: row.score as number,
        reasoning: typeof row.reasoning === 'string' ? row.reasoning : undefined,
      })),
    drill_recommendations: recordList(analysis.drill_recommendations).map(row => ({
      title: typeof row.title === 'string' ? row.title : undefined,
      category: typeof row.category === 'string' ? row.category : undefined,
      practice_mode: typeof row.practice_mode === 'string' ? row.practice_mode : undefined,
      instructions: typeof row.instructions === 'string' ? row.instructions : undefined,
      why_this_drill: typeof row.why_this_drill === 'string' ? row.why_this_drill : undefined,
      success_metric: typeof row.success_metric === 'string' ? row.success_metric : undefined,
    })),
    pattern_insights: stringList(analysis.pattern_insights)
      .map(item => sanitizeUnsupportedRankClaimsForDisplay(item) ?? ''),
    habit_history: sanitizeHabitHistory(analysis.habit_history),
    behaviours: recordList(analysis.behaviours)
      .filter(row => typeof row.behaviour_id === 'string')
      .map(row => ({
        behaviour_id: row.behaviour_id as string,
        title: typeof row.title === 'string' ? row.title : undefined,
        occurrences: typeof row.occurrences === 'number' ? row.occurrences : undefined,
        confidence: typeof row.confidence === 'string' ? row.confidence : undefined,
        evidence: stringList(row.evidence),
      })),
    insights: recordList(analysis.insights)
      .filter(row => typeof row.behaviour_id === 'string')
      .map(row => ({
        behaviour_id: row.behaviour_id as string,
        verdict: typeof row.verdict === 'string' ? row.verdict : undefined,
        text: typeof row.text === 'string' ? row.text : undefined,
      })),
    confidence: stringRecord(analysis.confidence),
    observation_confidence: typeof analysis.observation_confidence === 'string'
      ? analysis.observation_confidence
      : null,
    ally_score: typeof md.finalScore === 'object' && md.finalScore
      ? (md.finalScore as { allyScore?: number }).allyScore ?? null
      : (typeof analysis.ally_score === 'number' ? analysis.ally_score : null),
    enemy_score: typeof md.finalScore === 'object' && md.finalScore
      ? (md.finalScore as { enemyScore?: number }).enemyScore ?? null
      : (typeof analysis.enemy_score === 'number' ? analysis.enemy_score : null),
    duel_moments: Array.isArray(analysis.duel_moments)
      ? normalizeDuelMoments(analysis.duel_moments as DuelMoment[])
      : null,
    video_evidence: parseVideoEvidence(analysis),
    match_highlights: matchHighlights,
    timing_comparisons: parseTimingComparisons(analysis.timing_comparisons),
    spatial_summary: spatial,
    skill_profile: parseSkillProfile(md.skillProfile ?? analysis.skill_profile),
    pipeline: typeof analysis.pipeline === 'string'
      ? analysis.pipeline
      : (typeof analysis.pipeline_type === 'string' ? analysis.pipeline_type : null),
    heatmap_insight: spatial?.heatmapInsight ?? spatial?.patterns?.[0] ?? null,
    report_type: typeof analysis.report_type === 'string' ? analysis.report_type : null,
    coaching_source: typeof analysis.coaching_source === 'string' ? analysis.coaching_source : null,
    limitations: stringList(analysis.limitations),
    is_degraded: analysis.is_degraded === true,
    credit_returned: analysis.credit_returned === true,
    upforge_score: sanitizeUpforgeScore(analysis.upforge_score),
    upforge_score_breakdown: sanitizeUpforgeScoreBreakdown(analysis.upforge_score_breakdown),
  }
}

export function hasMomentHybridContent(detail: AnalysisDetailEnriched | null | undefined): boolean {
  if (!detail) return false
  return Boolean(
    detail.match_highlights?.length
    || detail.timing_comparisons.length
    || detail.duel_moments?.length
    || detail.spatial_summary?.events?.length
    || detail.heatmap_insight
    || detail.priority_improvements.length
    || detail.verdict
    || detail.top_issue,
  )
}

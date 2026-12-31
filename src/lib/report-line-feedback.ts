/**
 * "Helpful" / "Wrong fact" on each coaching line of a Valorant match report (the player's own).
 * Line keys are the API's: headline, subline, evidence.0 …, positive, next_action, enemy_read, drill.
 * The API sends `line_feedback: { enabled, verdicts }` with GET /api/match-report/{id}; enabled false
 * (or absent, older APIs) hides the controls.
 */
import type { MatchReportResponse } from './match-report'

export type LineVerdict = 'wrong' | 'helpful'

export const NOTE_MAX = 280

export const SINGLE_LINE_KEYS = ['headline', 'subline', 'positive', 'next_action', 'enemy_read', 'drill'] as const

export interface LineFeedbackState {
  enabled: boolean
  verdicts: Record<string, LineVerdict>
}

/** A key the API accepts: one of the single slots or evidence.N (N 0–9). */
export function isLineKey(key: unknown): key is string {
  return typeof key === 'string' && ((SINGLE_LINE_KEYS as readonly string[]).includes(key) || /^evidence\.\d$/.test(key))
}

function cleanVerdicts(raw: unknown): Record<string, LineVerdict> {
  const out: Record<string, LineVerdict> = {}
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (isLineKey(k) && (v === 'wrong' || v === 'helpful')) out[k] = v
  }
  return out
}

/** The report payload's line_feedback block, or null when the switch is off / the API doesn't send it. */
export function lineFeedbackState(res: unknown): LineFeedbackState | null {
  const block = (res as { line_feedback?: { enabled?: unknown; verdicts?: unknown } | null } | null | undefined)?.line_feedback
  if (!block || block.enabled !== true) return null
  return { enabled: true, verdicts: cleanVerdicts(block.verdicts) }
}

/** Verdicts from the POST answer (the API returns the whole line_feedback block). */
export function verdictsFromAnswer(res: unknown): Record<string, LineVerdict> {
  return cleanVerdicts((res as { line_feedback?: { verdicts?: unknown } } | null | undefined)?.line_feedback?.verdicts)
}

/**
 * The key for each evidence line the report shows, in the same order as the view's evidence list:
 * the index in the stored notes, counted before blank lines are dropped (as the API counts them).
 */
export function evidenceLineKeys(res: Pick<MatchReportResponse, 'report'> | null | undefined): string[] {
  return (res?.report?.notes?.evidence ?? [])
    .map((e, i) => ({ text: e?.text?.trim() ?? '', key: `evidence.${i}` }))
    .filter(e => e.text)
    .slice(0, 3)
    .map(e => e.key)
}

/** Tapping the verdict already chosen clears it ("none"); tapping the other one switches. */
export function nextVerdict(current: LineVerdict | null | undefined, tapped: LineVerdict): LineVerdict | 'none' {
  return current === tapped ? 'none' : tapped
}

/**
 * After a plan lands in the app, point the player at one real thing to use it on (UXQ1225-D02):
 * their hardest recent ranked match, i.e. the lowest UpForge score among the matches
 * GET /api/match-reports returns (newest first, ranked, main account). Same rule as the
 * website's checkout return page (WEB1127-H12). Null when no recent match has a score.
 */
export interface FirstPaidUseRow {
  match_id: string
  played_at?: string | null
  map?: string | null
  agent?: string | null
  score?: { ally?: number | null; enemy?: number | null } | null
  upforge_score?: number | null
  queue?: string | null
}

export interface HardestMatch {
  matchId: string
  /** "Bind · Jett · 12–13 · 22 Nov" (parts that exist) */
  line: string
  /** In-app report page for the match. */
  to: string
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const MATCH_ID = /^[A-Za-z0-9_-]{1,64}$/

/** Matches older than this are not "recent" enough to be the first thing to review. */
export const HARDEST_MATCH_MAX_AGE_DAYS = 30

/** `from` tags where the player came from on the report page (checkout, sidebar). */
export function hardestRecentMatch(rows: readonly FirstPaidUseRow[] | null | undefined, now: Date = new Date(), from: 'checkout' | 'sidebar' = 'checkout'): HardestMatch | null {
  const cutoff = now.getTime() - HARDEST_MATCH_MAX_AGE_DAYS * 86_400_000
  let best: FirstPaidUseRow | null = null
  for (const r of rows ?? []) {
    if (typeof r?.match_id !== 'string' || !MATCH_ID.test(r.match_id) || !isNum(r.upforge_score)) continue
    if (r.queue && r.queue !== 'ranked') continue
    const t = r.played_at ? Date.parse(r.played_at) : NaN
    if (Number.isFinite(t) && t < cutoff) continue
    if (!best || (r.upforge_score as number) < (best.upforge_score as number)) best = r
  }
  if (!best) return null
  const score = best.score && isNum(best.score.ally) && isNum(best.score.enemy) ? `${best.score.ally}–${best.score.enemy}` : null
  const t = best.played_at ? new Date(best.played_at) : null
  const date = t && Number.isFinite(t.getTime())
    ? t.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })
    : null
  return {
    matchId: best.match_id,
    line: [best.map, best.agent, score, date].filter(Boolean).join(' · '),
    to: `/report/${encodeURIComponent(best.match_id)}?from=${from}`,
  }
}

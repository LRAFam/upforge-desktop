/**
 * Pure helpers for the v3 Coaching reviews screen. Everything here formats data the
 * coaching-history composable already loads — nothing is invented.
 */
import type { ComputedRef, InjectionKey } from 'vue'
import type { MatchRowStats } from '../../../lib/dashboard-match-row'
import type { PendingMatchLifecycleState } from '../../../lib/match-lifecycle'
import { matchDateMs } from '../matches/match-meta'

/**
 * Provided by MatchesV3: analysis id → when that match's recording was uploaded (epoch ms).
 * An analysis can be re-run weeks after the match, so its own created_at is not the match date.
 */
export const ARCHIVE_DATES_KEY: InjectionKey<ComputedRef<Map<number, number>>> = Symbol('uf-archive-dates')

/** The match date for a coached session: the earliest of its analysis time and its recording's upload time. */
export function reviewPlayedAt(a: { id: number; created_at: string; played_at?: string | null }, archiveDates?: Map<number, number> | null): number {
  // The API's played_at is the real match date; without it, the earliest timestamp we know.
  if (a.played_at && Number.isFinite(Date.parse(a.played_at))) return Date.parse(a.played_at)
  return matchDateMs(a.created_at, archiveDates?.get(a.id))
}

export type ResultTone = 'win' | 'loss' | 'none'

interface ResultLike {
  won: boolean | number | null | undefined
  rounds_won: number | null | undefined
  rounds_lost: number | null | undefined
}

export function resultTone(r: ResultLike): ResultTone {
  if (r.won === true || r.won === 1) return 'win'
  if (r.won === false || r.won === 0) return 'loss'
  return 'none'
}

/** "13–9" when both sides are known, else '' (never a guessed score). */
export function scoreLine(r: ResultLike): string {
  return r.rounds_won != null && r.rounds_lost != null ? `${r.rounds_won}–${r.rounds_lost}` : ''
}

/** Result word for the D4 slot: WIN / LOSS, or '' when unknown. */
export function resultWord(r: ResultLike): string {
  const t = resultTone(r)
  return t === 'win' ? 'WIN' : t === 'loss' ? 'LOSS' : ''
}

export function kdaLine(r: { kills: number | null | undefined; deaths: number | null | undefined; assists: number | null | undefined }): string {
  if (r.kills == null) return ''
  return `${r.kills}/${r.deaths ?? 0}/${r.assists ?? 0}`
}

/** Status of a coached session in the list: what the player can expect when opening it. */
export function sessionStatusLabel(status: string, coachReviewStatus?: string | null): string {
  if (['queued', 'processing', 'pending'].includes(status)) return 'Coaching in progress'
  if (status === 'failed') return 'Coaching failed'
  if (coachReviewStatus === 'completed') return 'Coach notes ready'
  if (coachReviewStatus === 'in_progress') return 'With your coach'
  return 'Reviewed'
}

/** Dot colour for a match waiting for coaching. Red = needs you (the one action), live = moving, faint = waiting. */
export function pendingDot(state: PendingMatchLifecycleState): { color: string; live: boolean } {
  if (state === 'action_required') return { color: 'var(--uf-red)', live: false }
  if (state === 'uploading' || state === 'analysing') return { color: 'var(--uf-bone)', live: true }
  return { color: 'var(--uf-faint)', live: false }
}

/** Inline stat items for a header line (only the ones that exist). */
export function statItems(s: Pick<MatchRowStats, 'kills' | 'deaths' | 'assists' | 'combat_score' | 'hs_pct'> & { acs?: number | null }): Array<{ value: string; label: string }> {
  const out: Array<{ value: string; label: string }> = []
  const kda = kdaLine(s)
  if (kda) out.push({ value: kda, label: 'K/D/A' })
  const acs = s.acs ?? s.combat_score
  if (acs != null) out.push({ value: String(acs), label: 'ACS' })
  if (s.hs_pct != null) out.push({ value: `${s.hs_pct}%`, label: 'headshots' })
  return out
}

/** GET /api/analysis/recent returns at most this many reviews (newest first). */
export const REVIEW_LIST_LIMIT = 50

export type ReviewQueue = 'reviewed' | 'waiting'

/**
 * The one line that explains the Reviewed list's numbers. The API sends the latest 50, so a full
 * list says "latest 50" instead of implying that's every review; a filter says how many match.
 */
export function reviewCountLine(o: { shown: number; loaded: number; limit?: number }): string {
  const limit = o.limit ?? REVIEW_LIST_LIMIT
  const base = o.loaded >= limit ? `your latest ${o.loaded} reviews` : `${o.loaded} ${o.loaded === 1 ? 'review' : 'reviews'}`
  if (o.shown !== o.loaded) return `${o.shown} of ${base} match this filter`
  return o.loaded >= limit ? `Showing ${base}` : base.charAt(0).toUpperCase() + base.slice(1)
}

/**
 * Which queue to show. A tab the player picked wins (the list follows each new selection by setting
 * `current`, so it still holds the open item); with no pick yet, the queue holding the selected item,
 * else Reviewed when there are any reviews. The selection used to win over the pick, so with a review
 * open (always, on a wide window) the "Waiting for coaching" tab did nothing.
 */
export function queueFor(o: { selectedReview: boolean; selectedWaiting: boolean; reviewed: number; waiting: number; current?: ReviewQueue | null }): ReviewQueue {
  if (o.current) return o.current
  if (o.selectedWaiting) return 'waiting'
  if (o.selectedReview) return 'reviewed'
  return o.reviewed > 0 || o.waiting === 0 ? 'reviewed' : 'waiting'
}

/**
 * The waiting match a `?recording=` link asks for, once per link. It wins over a review that opened
 * by itself (the review list can load first), but a later list refresh doesn't pull the player back.
 */
/**
 * "Analyse now" on the Match recorded toast links `?recording=…&analyse=1`: start the analysis once,
 * only when the match's own next step is Analyse (or retrying one), never another action.
 */
export function analyseFromLink(analyse: unknown, action: string | null): boolean {
  return analyse === '1' && (action === 'analyse' || action === 'retry_analysis')
}

export function requestedRecordingToOpen<T extends { id: string }>(o: { requestedId: string | null; handledId: string | null; recordings: T[] }): T | null {
  if (!o.requestedId || o.requestedId === o.handledId) return null
  return o.recordings.find(rec => rec.id === o.requestedId) ?? null
}

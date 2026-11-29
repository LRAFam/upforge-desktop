/**
 * Expired coaching drills (API card #836): an active drill with no attempt for 30 days, or one replaced at
 * the per-game cap by a newer match-stat drill, becomes `status: 'expired'`. GET /api/drills lists them in
 * `expired` with `expired_at` / `expired_reason`. They are shown as "Expired" and never count as active.
 * Pure helpers, no Vue / IPC.
 */
import type { CoachingDrill } from '../env'

export const EXPIRED_STATUS = 'expired'

const rows = (v: unknown): CoachingDrill[] =>
  Array.isArray(v) ? v.filter((d): d is CoachingDrill => !!d && typeof d === 'object' && typeof (d as { id?: unknown }).id === 'number') : []

export function isExpiredDrill(d: { status?: string | null } | null | undefined): boolean {
  return d?.status === EXPIRED_STATUS
}

/**
 * GET /api/drills → active and expired lists. Older APIs answer a plain array (all active). A row marked
 * expired in the active list (should not happen) moves to expired, so it is never counted as active.
 */
export function splitDrillLists(data: unknown): { active: CoachingDrill[]; expired: CoachingDrill[] } {
  const o = data && typeof data === 'object' && !Array.isArray(data) ? data as Record<string, unknown> : null
  const listed = Array.isArray(data) ? rows(data) : rows(o?.active)
  const expired = [...listed.filter(isExpiredDrill), ...rows(o?.expired).map(d => ({ ...d, status: EXPIRED_STATUS }))]
  const seen = new Set<number>()
  return {
    active: listed.filter(d => !isExpiredDrill(d)),
    expired: expired.filter(d => (seen.has(d.id) ? false : (seen.add(d.id), true))),
  }
}

/** Why it expired, in plain words. */
export function expiredReasonText(reason: string | null | undefined): string {
  if (reason === 'no_attempt') return 'Not tried for 30 days, so it no longer takes a drill slot.'
  if (reason === 'replaced') return 'Replaced by a newer drill from your matches.'
  return 'No longer active.'
}

/** "Expired 12 Nov", or "Expired" when the date is missing. */
export function expiredWhenText(expiredAt: string | null | undefined, now: Date = new Date()): string {
  const t = expiredAt ? Date.parse(expiredAt) : NaN
  if (!Number.isFinite(t)) return 'Expired'
  const d = new Date(t)
  const sameYear = d.getFullYear() === now.getFullYear()
  return `Expired ${d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(sameYear ? {} : { year: 'numeric' }) })}`
}

export interface ExpiredDrillRow {
  id: number
  title: string
  when: string
  reason: string
}

/** Rows for the "Expired" list, newest first as the API sends them. */
export function expiredDrillRows(
  drills: ReadonlyArray<CoachingDrill & { expired_at?: string | null; expired_reason?: string | null }> | null | undefined,
  cleanTitle: (t: string) => string = t => t,
  limit = 5,
  now: Date = new Date(),
): ExpiredDrillRow[] {
  return (drills ?? []).filter(isExpiredDrill).slice(0, limit).map(d => ({
    id: d.id,
    title: cleanTitle(d.title),
    when: expiredWhenText(d.expired_at, now),
    reason: expiredReasonText(d.expired_reason),
  }))
}

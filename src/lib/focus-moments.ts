/**
 * "Your N rounds" (focus moments): what the list says and where each row opens. Pure: no Vue, no network.
 * Rows come from GET /api/focus/moments (electron/main/ipc/focus-moments-ipc.ts), which lists only rounds the
 * stored match facts show; a match without them is counted as missing, never as zero.
 */
import type { FocusMoment, FocusMomentsHabit } from '../../electron/main/ipc/focus-moments-ipc'
import type { HabitDef } from './active-focus'

export interface RouteTarget { path: string; query: Record<string, string> }

/** The match report at that round. */
export function reportTarget(m: FocusMoment): RouteTarget {
  return { path: `/report/${m.opens.report.matchId}`, query: { round: String(m.opens.report.round) } }
}

/** Your map filtered to that match, with that death selected when there is one. Null without fight rows. */
export function mapTarget(m: FocusMoment): RouteTarget | null {
  const o = m.opens.map
  if (!o) return null
  const query: Record<string, string> = { match_id: o.matchId, round: String(o.round) }
  if (o.duelId != null) query.duel_id = String(o.duelId)
  return { path: '/stats/map', query }
}

/** Shooting, movement and utility for that one match. Null without a parsed replay. */
export function statsTarget(m: FocusMoment): RouteTarget | null {
  return m.opens.replayStats ? { path: '/stats/shooting', query: { match_id: m.opens.replayStats.matchId } } : null
}

/** "Your 7 opening deaths over your last 10 matches" — the count is the listed rows, nothing estimated. */
export function momentsHeading(habit: HabitDef, h: FocusMomentsHabit): string {
  const n = h.count ?? 0
  // Pooled habits (clutches) list every event, won or lost, so name the event, not the outcome.
  const unit = habit.pooled ?? habit
  const what = n === 1 ? unit.one : unit.many
  const over = `over your last ${h.matchesCounted} ${h.matchesCounted === 1 ? 'match' : 'matches'}`
  if (!n) return `No ${unit.many} ${over}.`
  return `Your ${n} ${what} ${over}`
}

/** "2 matches have no round data, so they are not in this list." Empty when every match has it. */
export function missingLine(h: FocusMomentsHabit): string {
  const n = h.missing.length
  if (!n) return ''
  return `${n} ${n === 1 ? 'match has' : 'matches have'} no round data, so ${n === 1 ? 'it is' : 'they are'} not in this list.`
}

/** "Ascent · 7 Dec" for a row's match. */
export function momentMatchLine(m: FocusMoment, mapLabel: (m: string) => string = s => s): string {
  const at = m.playedAt ? new Date(m.playedAt) : null
  const day = at && !Number.isNaN(at.getTime()) ? at.toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : null
  return [m.map ? mapLabel(m.map) : null, day].filter(Boolean).join(' · ')
}

/** Rows grouped by match, newest match first (the API already sorts them). */
export function groupByMatch(moments: readonly FocusMoment[]): Array<{ matchId: string; rows: FocusMoment[] }> {
  const out: Array<{ matchId: string; rows: FocusMoment[] }> = []
  for (const m of moments) {
    const last = out[out.length - 1]
    if (last && last.matchId === m.matchId) last.rows.push(m)
    else out.push({ matchId: m.matchId, rows: [m] })
  }
  return out
}

/** Desktop deep-link query values: a 36-char match id, a positive round / duel id. */
export function deepLinkQuery(q: Record<string, unknown>): { matchId: string | null; round: number | null; duelId: number | null } {
  const one = (v: unknown) => (Array.isArray(v) ? v[0] : v)
  const id = one(q.match_id)
  const n = (v: unknown) => { const x = Number(one(v)); return Number.isInteger(x) && x > 0 ? x : null }
  return {
    matchId: typeof id === 'string' && /^[0-9a-fA-F-]{36}$/.test(id) ? id : null,
    round: n(q.round),
    duelId: n(q.duel_id),
  }
}

/**
 * Squad team review (Valorant, one match): executes, trades, spacing and a per-player table for the team a Squad
 * member played on, built from that member's match replay. GET /api/teams/{team}/replay-review?match_id=
 * 200 review · 202 still building (poll) · 403 not in that Squad · 404 no member's replay / no review.
 * Read-only. Squad = the paid team plan (API `Team`), not coach rosters. Players are named only when the API names
 * them (Squad members); everyone else is shown by agent. Every field is checked here so the screen never trusts the wire.
 */
import type { IpcMain, IpcMainInvokeEvent } from 'electron'
import type { AuthManager } from '../auth-manager'
import { isTrustedRendererUrl } from '../renderer-trust'

type Api = { get: (url: string, config?: { params?: Record<string, string | number> }) => Promise<{ status?: number; data?: unknown }> }
type Refusal = { ok: false; error: string }

export interface SquadExecute {
  round: number
  site: string | null
  /** Seconds from the team's execute utility to the plant; null = planted with no utility in the 15 s before. */
  util_to_plant_s: number | null
  won: boolean | null
  /** The team's quickest / slowest timed execute this match (only when two or more are timed). */
  mark: 'fastest' | 'slowest' | null
}
export interface SquadTrades { deaths: number; traded: number; median_nearest_teammate_m: number | null; window_s: number }
export interface SquadSpacing {
  isolated_first_contacts: number
  first_contacts: number | null
  rounds: number
  rounds_with_isolated: number | null
  median_nearest_teammate_m: number | null
  isolated_m: number
}
export interface SquadReviewPlayer {
  agent: string | null
  /** UpForge name of a Squad member; null for everyone else. */
  name: string | null
  deaths: number
  traded: number
  isolated: number
  first_contacts: number | null
  median_nearest_teammate_m: number | null
}
export interface SquadReview {
  match_id: string | null
  lines: string[]
  executes: SquadExecute[]
  trades: SquadTrades | null
  spacing: SquadSpacing | null
  players: SquadReviewPlayer[]
}

export type SquadReviewResult =
  | { ok: true; state: 'ready'; review: SquadReview }
  | { ok: true; state: 'pending'; retryAfterMs: number }
  /** 403 / 404: nothing to show for this match (hide the block). */
  | { ok: true; state: 'none' }
  | Refusal

/** The contract caps a match at three lines. */
export const MAX_REVIEW_LINES = 3
/** Poll interval bounds for 202 answers. */
export const MIN_RETRY_MS = 1000
export const MAX_RETRY_MS = 10_000

const rec = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {})
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null)
const count = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.round(v)) : 0)
const countOrNull = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.round(v)) : null)
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null)
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
const bool = (v: unknown): boolean | null => (typeof v === 'boolean' ? v : null)

function parseExecutes(v: unknown): SquadExecute[] {
  const rows = list(v).map((x) => {
    const e = rec(x)
    const round = countOrNull(e.round)
    if (round == null || round < 1) return null
    return { round, site: str(e.site), util_to_plant_s: num(e.util_to_plant_s), won: bool(e.won), mark: null } as SquadExecute
  }).filter((e): e is SquadExecute => e != null).sort((a, b) => a.round - b.round)
  const timed = rows.filter(e => e.util_to_plant_s != null)
  if (timed.length >= 2) {
    const fastest = timed.reduce((a, b) => (b.util_to_plant_s! < a.util_to_plant_s! ? b : a))
    const slowest = timed.reduce((a, b) => (b.util_to_plant_s! > a.util_to_plant_s! ? b : a))
    if (fastest !== slowest) { fastest.mark = 'fastest'; slowest.mark = 'slowest' }
  }
  return rows
}

function parseTrades(v: unknown): SquadTrades | null {
  const t = rec(v)
  const deaths = count(t.deaths)
  if (!deaths) return null
  return { deaths, traded: Math.min(deaths, count(t.traded)), median_nearest_teammate_m: num(t.median_nearest_teammate_m), window_s: num(t.window_s) ?? 3 }
}

function parseSpacing(v: unknown): SquadSpacing | null {
  const s = rec(v)
  if (!Object.keys(s).length) return null
  const first = countOrNull(s.first_contacts)
  const iso = count(s.isolated_first_contacts)
  return {
    isolated_first_contacts: first != null ? Math.min(first, iso) : iso,
    first_contacts: first,
    rounds: count(s.rounds),
    rounds_with_isolated: countOrNull(s.rounds_with_isolated),
    median_nearest_teammate_m: num(s.median_nearest_teammate_m),
    isolated_m: num(s.isolated_m) ?? 25,
  }
}

function parsePlayer(v: unknown): SquadReviewPlayer | null {
  const p = rec(v)
  const agent = str(p.agent)
  const name = str(p.name)
  if (!agent && !name) return null
  const deaths = count(p.deaths)
  const first = countOrNull(p.first_contacts)
  return {
    agent,
    name,
    deaths,
    traded: Math.min(deaths, count(p.traded)),
    isolated: first != null ? Math.min(first, count(p.isolated)) : count(p.isolated),
    first_contacts: first,
    median_nearest_teammate_m: num(p.median_nearest_teammate_m),
  }
}

/** Null when there is nothing to show. Accepts a `{ data }` wrapper. */
export function parseSquadReview(body: unknown): SquadReview | null {
  const b = rec(rec(body).data ?? body)
  const lines = list(b.lines).map(str).filter((t): t is string => t != null).slice(0, MAX_REVIEW_LINES)
  const review: SquadReview = {
    match_id: str(b.match_id),
    lines,
    executes: parseExecutes(b.executes),
    trades: parseTrades(b.trades),
    spacing: parseSpacing(b.spacing),
    players: list(b.players).map(parsePlayer).filter((p): p is SquadReviewPlayer => p != null),
  }
  if (!lines.length && !review.executes.length && !review.trades && !review.players.length) return null
  return review
}

export function retryDelay(v: unknown): number {
  const ms = typeof v === 'number' && Number.isFinite(v) ? v : 1500
  return Math.min(MAX_RETRY_MS, Math.max(MIN_RETRY_MS, Math.round(ms)))
}

export async function fetchSquadReview(api: Api, teamId: number, matchId: string): Promise<SquadReviewResult> {
  try {
    const res = await api.get(`/api/teams/${teamId}/replay-review`, { params: { match_id: matchId } })
    const body = rec(res.data)
    if (res.status === 202 || body.status === 'pending') return { ok: true, state: 'pending', retryAfterMs: retryDelay(body.retry_after_ms) }
    const review = parseSquadReview(res.data)
    return review ? { ok: true, state: 'ready', review } : { ok: true, state: 'none' }
  } catch (e) {
    const status = (e as { response?: { status?: number } })?.response?.status
    if (status === 403 || status === 404) return { ok: true, state: 'none' }
    return { ok: false, error: 'Could not load the team review.' }
  }
}

const safeId = (v: unknown): string | null => (typeof v === 'string' && v.length > 0 && v.length <= 64 && /^[\w\-.:]+$/.test(v) ? v : null)
const safeTeam = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : null)

export function setupSquadReviewHandlers(ipcMain: IpcMain, auth: AuthManager): void {
  const refusal = (event: IpcMainInvokeEvent): Refusal | null => {
    if (!event.senderFrame || !isTrustedRendererUrl(event.senderFrame.url)) return { ok: false, error: 'Untrusted request' }
    if (!auth.isAuthenticated()) return { ok: false, error: 'Not signed in' }
    return null
  }
  ipcMain.handle('squad:replay-review', (event, q: unknown) => {
    const r = refusal(event)
    if (r) return r
    const teamId = safeTeam(rec(q).teamId)
    const matchId = safeId(rec(q).matchId)
    if (!teamId || !matchId) return { ok: false, error: 'Invalid request' }
    return fetchSquadReview(auth.getApi(), teamId, matchId)
  })
}

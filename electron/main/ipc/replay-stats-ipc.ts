/**
 * Shooting, movement and utility (Valorant): numbers from the player's own parsed match replays.
 * GET /api/valorant/insights/replay-stats (optional days / match_id). Read-only.
 * Every field is checked here so the screen never trusts the wire shape; thin sections come back null.
 */
import type { IpcMain, IpcMainInvokeEvent } from 'electron'
import type { AuthManager } from '../auth-manager'
import { isTrustedRendererUrl } from '../renderer-trust'

type Api = { get: (url: string, config?: { params?: Record<string, string | number> }) => Promise<{ data?: unknown }> }
type Refusal = { ok: false; error: string }

export const BULLET_BUCKETS = ['1', '2-3', '4-8', '9+'] as const
export type BulletBucket = typeof BULLET_BUCKETS[number]

export interface ReplayMovement {
  ran_near_enemy: number
  died_within_5s: number
  first_shot_still_pct: number | null
  fights: number
}
export interface ReplayWeapon {
  weapon: string
  shots: number
  first_shot_still_hit_pct: number | null
  first_shot_moving_hit_pct: number | null
  hit_pct_by_bullet: Record<BulletBucket, number | null>
  headshot_pct: number | null
  shots_per_kill: number | null
}
export interface ReplayUtility {
  slot: string
  name: string | null
  casts: number
  touched_enemy: number | null
  led_to_kill: number | null
}
export interface ReplayStats {
  sample: { matches: number; rounds: number }
  lines: string[]
  movement: ReplayMovement | null
  weapons: ReplayWeapon[]
  utility: ReplayUtility[]
  unused_ability_deaths: number | null
}

export type ReplayStatsResult = { ok: true; stats: ReplayStats | null } | Refusal
export interface ReplayStatsQuery { days?: number; matchId?: string }

const rec = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {})
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null)
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const count = (v: unknown): number => Math.max(0, Math.round(num(v) ?? 0))
const countOrNull = (v: unknown): number | null => (num(v) == null ? null : count(v))
const pct = (v: unknown): number | null => (num(v) == null ? null : Math.round(Math.min(100, Math.max(0, num(v) as number))))
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])

function parseMovement(v: unknown): ReplayMovement | null {
  if (v == null) return null
  const m = rec(v)
  const ran = count(m.ran_near_enemy)
  return {
    ran_near_enemy: ran,
    died_within_5s: Math.min(ran, count(m.died_within_5s)),
    first_shot_still_pct: pct(m.first_shot_still_pct),
    fights: count(m.fights),
  }
}

function parseWeapon(v: unknown): ReplayWeapon | null {
  const w = rec(v)
  const weapon = str(w.weapon)
  if (!weapon) return null
  const b = rec(w.hit_pct_by_bullet)
  const spk = num(w.shots_per_kill)
  return {
    weapon,
    shots: count(w.shots),
    first_shot_still_hit_pct: pct(w.first_shot_still_hit_pct),
    first_shot_moving_hit_pct: pct(w.first_shot_moving_hit_pct),
    hit_pct_by_bullet: Object.fromEntries(BULLET_BUCKETS.map(k => [k, pct(b[k])])) as Record<BulletBucket, number | null>,
    headshot_pct: pct(w.headshot_pct),
    shots_per_kill: spk == null || spk <= 0 ? null : Math.round(spk * 10) / 10,
  }
}

function parseUtility(v: unknown): ReplayUtility | null {
  const u = rec(v)
  const slot = str(u.slot)
  if (!slot) return null
  const casts = count(u.casts)
  const cap = (n: number | null) => (n == null ? null : Math.min(casts, n))
  return { slot, name: str(u.name), casts, touched_enemy: cap(countOrNull(u.touched_enemy)), led_to_kill: cap(countOrNull(u.led_to_kill)) }
}

/** The replay stats body; null when there is nothing usable (no sample). Accepts a `{ data }` wrapper. */
export function parseReplayStats(body: unknown): ReplayStats | null {
  const root = rec(body)
  const b = rec(root.data ?? body)
  if (!Object.keys(b).length) return null
  const s = rec(b.sample)
  return {
    sample: { matches: count(s.matches), rounds: count(s.rounds) },
    lines: list(b.lines).map(str).filter((l): l is string => l != null).slice(0, 3),
    movement: parseMovement(b.movement),
    weapons: list(b.weapons).map(parseWeapon).filter((w): w is ReplayWeapon => w != null),
    utility: list(b.utility).map(parseUtility).filter((u): u is ReplayUtility => u != null),
    unused_ability_deaths: countOrNull(b.unused_ability_deaths),
  }
}

/** Query params; bad values are dropped, not sent. */
export function replayStatsParams(q: ReplayStatsQuery): Record<string, string | number> {
  const out: Record<string, string | number> = {}
  if (typeof q.days === 'number' && Number.isFinite(q.days) && q.days > 0) out.days = Math.min(365, Math.round(q.days))
  if (q.matchId) out.match_id = q.matchId
  return out
}

export async function fetchReplayStats(api: Api, q: ReplayStatsQuery): Promise<ReplayStatsResult> {
  try {
    const res = await api.get('/api/valorant/insights/replay-stats', { params: replayStatsParams(q) })
    return { ok: true, stats: parseReplayStats(res.data) }
  } catch (e) {
    // No parsed replays yet is the empty state, not an error.
    if ((e as { response?: { status?: number } })?.response?.status === 404) return { ok: true, stats: null }
    return { ok: false, error: 'Could not load your replay stats.' }
  }
}

const safeId = (v: unknown, max = 128): string | null => (typeof v === 'string' && v.length > 0 && v.length <= max && /^[\w\-./:]+$/.test(v) ? v : null)

export function setupReplayStatsHandlers(ipcMain: IpcMain, auth: AuthManager): void {
  const refusal = (event: IpcMainInvokeEvent): Refusal | null => {
    if (!event.senderFrame || !isTrustedRendererUrl(event.senderFrame.url)) return { ok: false, error: 'Untrusted request' }
    if (!auth.isAuthenticated()) return { ok: false, error: 'Not signed in' }
    return null
  }
  ipcMain.handle('insights:replay-stats', (event, q: unknown) => {
    const r = refusal(event)
    if (r) return r
    const o = rec(q)
    return fetchReplayStats(auth.getApi(), { days: num(o.days) ?? undefined, matchId: safeId(o.matchId) ?? undefined })
  })
}

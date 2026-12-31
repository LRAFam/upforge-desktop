/**
 * "Your map" (Valorant): where the player wins and loses fights on one map, from their own matches.
 * GET /api/valorant/insights/map (one map, optional side / days / match_id) and /insights/maps (maps played).
 * Read-only. Every field is checked here so the screen never trusts the wire shape.
 */
import type { IpcMain, IpcMainInvokeEvent } from 'electron'
import type { AuthManager } from '../auth-manager'
import { isTrustedRendererUrl } from '../renderer-trust'
import { isFocusRerunMetric, parseRerunSpec, type FocusRerunMetric, type RerunSpec } from '../../../src/lib/rerun-pack'

export type { FocusRerunMetric }

type Api = { get: (url: string, config?: { params?: Record<string, string | number> }) => Promise<{ data?: unknown; status?: number }> }
type Refusal = { ok: false; error: string }

export type MapSide = 'all' | 'attack' | 'defense'
export type ZoneVerdict = 'keep' | 'stop' | 'neutral' | 'few'
export type FacingFrom = 'front' | 'side' | 'behind'

export interface MapInsightsMap {
  uuid: string
  name: string
  minimap_url: string | null
  x_multiplier: number
  y_multiplier: number
  x_scalar: number
  y_scalar: number
}
export interface MapInsightsZone {
  callout: string
  super_region: string | null
  /** 0..1 on the minimap. */
  x: number
  y: number
  kills: number
  deaths: number
  verdict: ZoneVerdict
}
export interface MapInsightsPoint {
  kind: 'kill' | 'death'
  x: number
  y: number
  enemy_x: number | null
  enemy_y: number | null
  from: FacingFrom | null
  look_off_deg: number | null
  round: number | null
  match_id: string | null
  weapon: string | null
  enemy_agent: string | null
  /** The duel row behind this point (GET /insights/rerun?duel_id=); null when the API does not send it. */
  duel_id: number | null
  /** "replay" when the point comes from a parsed replay (only those can be rerun). */
  source: string | null
  /** Ms into the round (buy phase included), and on the clock of `source`; null when not known. */
  round_t_ms: number | null
  game_t_ms: number | null
  /** What probably shows this point; only a hint, ask for the moment before opening anything. */
  footage: 'recording' | 'clip' | 'replay' | null
}
export interface MapInsightsAngle {
  held_from: string
  watching: string
  fights: number
  won: number
  verdict: ZoneVerdict
  off_angle: boolean
}
export interface MapInsights {
  map: MapInsightsMap
  sample: { matches: number; rounds: number; kills: number; deaths: number; replay_matches: number }
  headline: string | null
  zones: MapInsightsZone[]
  points: MapInsightsPoint[]
  looking: { deaths_with_facing: number; front: number; side: number; behind: number; line: string | null } | null
  angles: MapInsightsAngle[]
}
export interface MapPlayed { uuid: string; name: string; matches: number; minimap_url: string | null }

export type MapInsightsResult = { ok: true; insights: MapInsights | null } | Refusal
export type MapsPlayedResult = { ok: true; maps: MapPlayed[] } | Refusal
/** `unavailable`: the API answered 404 (no replay / not rerunnable): the screen hides the action for that death. */
export type RerunSpecResult = { ok: true; spec: RerunSpec } | (Refusal & { unavailable?: true })
/** "Rematch: the peeks that beat you": the recent deaths with the real enemy path, newest first (may be empty). */
export type RematchResult = { ok: true; specs: RerunSpec[] } | Refusal
/** `map` may be empty with `matchId`: the API then shows that match's map. */
export interface MapInsightsQuery { map: string; side?: MapSide; days?: number; matchId?: string }

const rec = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {})
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null)
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const count = (v: unknown): number => Math.max(0, Math.round(num(v) ?? 0))
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
const VERDICTS: readonly ZoneVerdict[] = ['keep', 'stop', 'neutral', 'few']
const verdict = (v: unknown): ZoneVerdict => (VERDICTS.includes(v as ZoneVerdict) ? v as ZoneVerdict : 'few')
const FROM: readonly FacingFrom[] = ['front', 'side', 'behind']

function parseMap(v: unknown): MapInsightsMap | null {
  const m = rec(v)
  const uuid = str(m.uuid)
  const name = str(m.name)
  if (!uuid && !name) return null
  return {
    uuid: uuid ?? '',
    name: name ?? '',
    minimap_url: str(m.minimap_url),
    x_multiplier: num(m.x_multiplier) ?? 0,
    y_multiplier: num(m.y_multiplier) ?? 0,
    x_scalar: num(m.x_scalar) ?? 0,
    y_scalar: num(m.y_scalar) ?? 0,
  }
}

function parseZone(v: unknown): MapInsightsZone | null {
  const z = rec(v)
  const callout = str(z.callout)
  const x = num(z.x)
  const y = num(z.y)
  if (!callout || x == null || y == null) return null
  return { callout, super_region: str(z.super_region), x, y, kills: count(z.kills), deaths: count(z.deaths), verdict: verdict(z.verdict) }
}

function parsePoint(v: unknown): MapInsightsPoint | null {
  const p = rec(v)
  const x = num(p.x)
  const y = num(p.y)
  if ((p.kind !== 'kill' && p.kind !== 'death') || x == null || y == null) return null
  const look = num(p.look_off_deg)
  return {
    kind: p.kind,
    x,
    y,
    enemy_x: num(p.enemy_x),
    enemy_y: num(p.enemy_y),
    from: FROM.includes(p.from as FacingFrom) ? p.from as FacingFrom : null,
    look_off_deg: look == null ? null : Math.round(Math.min(180, Math.max(0, look))),
    round: num(p.round) == null ? null : Math.round(num(p.round) as number),
    match_id: str(p.match_id),
    weapon: str(p.weapon),
    enemy_agent: str(p.enemy_agent),
    duel_id: num(p.duel_id) != null && Number.isInteger(p.duel_id) && (p.duel_id as number) > 0 ? p.duel_id as number : null,
    source: str(p.source),
    round_t_ms: num(p.round_t_ms),
    game_t_ms: num(p.game_t_ms),
    footage: p.footage === 'recording' || p.footage === 'clip' || p.footage === 'replay' ? p.footage : null,
  }
}

function parseAngle(v: unknown): MapInsightsAngle | null {
  const a = rec(v)
  const held = str(a.held_from)
  const watching = str(a.watching)
  if (!held || !watching) return null
  const fights = count(a.fights)
  return { held_from: held, watching, fights, won: Math.min(fights, count(a.won)), verdict: verdict(a.verdict), off_angle: a.off_angle === true }
}

/** One map's insights; null when the body has no map at all. */
export function parseMapInsights(body: unknown): MapInsights | null {
  const b = rec(rec(body).data ?? body)
  const map = parseMap(b.map)
  if (!map) return null
  const s = rec(b.sample)
  const l = b.looking == null ? null : rec(b.looking)
  return {
    map,
    sample: { matches: count(s.matches), rounds: count(s.rounds), kills: count(s.kills), deaths: count(s.deaths), replay_matches: count(s.replay_matches) },
    headline: str(b.headline),
    zones: list(b.zones).map(parseZone).filter((z): z is MapInsightsZone => z != null),
    points: list(b.points).map(parsePoint).filter((p): p is MapInsightsPoint => p != null),
    looking: l
      ? { deaths_with_facing: count(l.deaths_with_facing), front: count(l.front), side: count(l.side), behind: count(l.behind), line: str(l.line) }
      : null,
    angles: list(b.angles).map(parseAngle).filter((a): a is MapInsightsAngle => a != null),
  }
}

/** Maps the player has data on. Accepts `{ maps: [...] }`, `{ data: [...] }` or a bare array; counts may sit under `sample`. */
export function parseMapsPlayed(body: unknown): MapPlayed[] {
  const b = rec(body)
  const rows = Array.isArray(body) ? body : list(b.maps ?? b.data)
  return rows.map((v): MapPlayed | null => {
    const m = rec(v)
    const inner = rec(m.map)
    const uuid = str(m.uuid) ?? str(inner.uuid)
    const name = str(m.name) ?? str(inner.name)
    if (!uuid || !name) return null
    return { uuid, name, matches: count(m.matches ?? rec(m.sample).matches), minimap_url: str(m.minimap_url) ?? str(inner.minimap_url) }
  }).filter((m): m is MapPlayed => m != null)
}

const SIDES: readonly MapSide[] = ['all', 'attack', 'defense']

/** Query params for /insights/map; bad values are dropped, not sent. */
export function insightsParams(q: MapInsightsQuery): Record<string, string | number> {
  const out: Record<string, string | number> = q.map ? { map: q.map } : {}
  out.side = SIDES.includes(q.side as MapSide) ? q.side as MapSide : 'all'
  if (typeof q.days === 'number' && Number.isFinite(q.days) && q.days > 0) out.days = Math.min(365, Math.round(q.days))
  if (q.matchId) out.match_id = q.matchId
  return out
}

export async function fetchMapInsights(api: Api, q: MapInsightsQuery): Promise<MapInsightsResult> {
  try {
    const res = await api.get('/api/valorant/insights/map', { params: insightsParams(q) })
    return { ok: true, insights: parseMapInsights(res.data) }
  } catch (e) {
    // No data for this map yet is the empty state, not an error.
    if ((e as { response?: { status?: number } })?.response?.status === 404) return { ok: true, insights: null }
    return { ok: false, error: 'Could not load your map.' }
  }
}

export async function fetchMapsPlayed(api: Api): Promise<MapsPlayedResult> {
  try {
    const res = await api.get('/api/valorant/insights/maps')
    return { ok: true, maps: parseMapsPlayed(res.data) }
  } catch {
    return { ok: false, error: 'Could not load your maps.' }
  }
}

export const RERUN_NOT_AVAILABLE = 'This death has no replay to rerun.'
export const RERUN_NOT_BUILT = 'Couldn’t build this one. Try again later.'
/** The first open queues a job: 202 {status: "pending", retry_after_ms}. Ask again at most this many times. */
export const RERUN_MAX_TRIES = 20
const RERUN_WAIT_MS = { min: 500, max: 5000, default: 1500 }

/**
 * GET /api/valorant/insights/rerun?duel_id= → the rerun spec (own replay deaths only). 202 = still building: wait
 * `retry_after_ms` and ask again, up to RERUN_MAX_TRIES. 404 = no rerun for this death (`unavailable`).
 */
export async function fetchRerunSpec(
  api: Api,
  duelId: number,
  wait: (ms: number) => Promise<void> = ms => new Promise(r => setTimeout(r, ms)),
): Promise<RerunSpecResult> {
  for (let tries = 1; tries <= RERUN_MAX_TRIES; tries++) {
    let res: { data?: unknown; status?: number }
    try {
      res = await api.get('/api/valorant/insights/rerun', { params: { duel_id: duelId } })
    } catch (e) {
      if ((e as { response?: { status?: number } })?.response?.status === 404) return { ok: false, error: RERUN_NOT_AVAILABLE, unavailable: true }
      return { ok: false, error: 'Could not load this death. Try again.' }
    }
    const body = rec(res.data)
    if (res.status === 202 || body.status === 'pending') {
      if (tries === RERUN_MAX_TRIES) break
      const ms = num(body.retry_after_ms) ?? RERUN_WAIT_MS.default
      await wait(Math.min(RERUN_WAIT_MS.max, Math.max(RERUN_WAIT_MS.min, ms)))
      continue
    }
    const spec = parseRerunSpec(res.data)
    return spec ? { ok: true, spec } : { ok: false, error: RERUN_NOT_BUILT }
  }
  return { ok: false, error: RERUN_NOT_BUILT }
}

export const REMATCH_NONE = 'No replay deaths to rematch yet. Play a match with replays on, then try again.'
/** Rematch builds up to 5 specs on the first open: ask again while the API says some are still building. */
export const REMATCH_MAX_TRIES = 12

/**
 * GET /api/valorant/insights/rematch → the specs of up to 5 recent replay deaths where the enemy peeked with a real
 * path. `pending` > 0 = more are still building: wait and ask again (up to REMATCH_MAX_TRIES), then play what is ready.
 */
export async function fetchRematch(
  api: Api,
  wait: (ms: number) => Promise<void> = ms => new Promise(r => setTimeout(r, ms)),
  focus?: FocusRerunMetric,
): Promise<RematchResult> {
  let specs: RerunSpec[] = []
  for (let tries = 1; tries <= REMATCH_MAX_TRIES; tries++) {
    let body: Record<string, unknown>
    try {
      body = rec((await (focus
        ? api.get('/api/valorant/insights/rematch', { params: { focus } })
        : api.get('/api/valorant/insights/rematch'))).data)
    } catch {
      return specs.length ? { ok: true, specs } : { ok: false, error: 'Could not load your deaths. Try again.' }
    }
    specs = (Array.isArray(body.moments) ? body.moments : []).map(m => parseRerunSpec(m)).filter((s): s is RerunSpec => s !== null)
    const pending = num(body.pending) ?? 0
    if (pending <= 0 || tries === REMATCH_MAX_TRIES) break
    const ms = num(body.retry_after_ms) ?? RERUN_WAIT_MS.default
    await wait(Math.min(RERUN_WAIT_MS.max, Math.max(RERUN_WAIT_MS.min, ms)))
  }
  return specs.length ? { ok: true, specs } : { ok: false, error: focus ? FOCUS_RERUN_NONE : REMATCH_NONE }
}

export const FOCUS_RERUN_NONE = 'None of these deaths has a replay to rerun yet. Deaths from matches with a parsed replay show up here.'

const safeId = (v: unknown, max = 128): string | null => (typeof v === 'string' && v.length > 0 && v.length <= max && /^[\w\-./:]+$/.test(v) ? v : null)

export function setupMapInsightsHandlers(ipcMain: IpcMain, auth: AuthManager): void {
  const refusal = (event: IpcMainInvokeEvent): Refusal | null => {
    if (!event.senderFrame || !isTrustedRendererUrl(event.senderFrame.url)) return { ok: false, error: 'Untrusted request' }
    if (!auth.isAuthenticated()) return { ok: false, error: 'Not signed in' }
    return null
  }
  ipcMain.handle('insights:map', (event, q: unknown) => {
    const r = refusal(event)
    if (r) return r
    const o = rec(q)
    const map = safeId(o.map, 300)
    const matchId = safeId(o.matchId) ?? undefined
    if (!map && !matchId) return { ok: false, error: 'Invalid request' }
    return fetchMapInsights(auth.getApi(), {
      map: map ?? '',
      side: o.side as MapSide,
      days: num(o.days) ?? undefined,
      matchId,
    })
  })
  ipcMain.handle('insights:maps', event => refusal(event) ?? fetchMapsPlayed(auth.getApi()))
  ipcMain.handle('insights:rerun', (event, duelId: unknown) => {
    const r = refusal(event)
    if (r) return r
    if (typeof duelId !== 'number' || !Number.isInteger(duelId) || duelId <= 0) return { ok: false, error: 'Invalid request' }
    return fetchRerunSpec(auth.getApi(), duelId)
  })
  ipcMain.handle('insights:rematch', (event, focus: unknown) => {
    const r = refusal(event)
    if (r) return r
    if (focus != null && !isFocusRerunMetric(focus)) return { ok: false, error: 'Invalid request' }
    return fetchRematch(auth.getApi(), undefined, focus ?? undefined)
  })
}

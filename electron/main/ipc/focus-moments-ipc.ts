/**
 * "Your N rounds": the rounds behind a Valorant focus count (GET /api/focus/moments), each with what can be
 * opened at that moment (match report round, Your map, replay stats, Rerun this death). The API builds them
 * from the same stored report facts the focus number is counted from; nothing here fills in missing data.
 */
import type { IpcMain, IpcMainInvokeEvent } from 'electron'
import type { AuthManager } from '../auth-manager'
import { isTrustedRendererUrl } from '../renderer-trust'

type Api = { get: (url: string, config?: { params?: Record<string, string | number> }) => Promise<{ data?: unknown }> }
type Refusal = { ok: false; error: string }

export interface FocusMoment {
  matchId: string
  playedAt: string | null
  map: string | null
  round: number
  roundTms: number | null
  kind: string
  label: string
  opens: {
    report: { matchId: string; round: number }
    map: { matchId: string; round: number; duelId: number | null } | null
    replayStats: { matchId: string } | null
    rerun: { duelId: number } | null
  }
}

export interface FocusMomentsHabit {
  label: string
  /** False: the habit has no honest per-round moment (head / leg hits). */
  perMoment: boolean
  count: number | null
  matchesCounted: number
  moments: FocusMoment[]
  /** Matches in the window without the round data (listed, never counted as zero). */
  missing: Array<{ matchId: string; playedAt: string | null }>
}

export type FocusMomentsResult = { ok: true; window: number; habits: Record<string, FocusMomentsHabit> } | Refusal

const rec = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {})
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null)
const int = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) ? v : null)
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])

function parseMoment(v: unknown): FocusMoment | null {
  const m = rec(v)
  const matchId = str(m.match_id)
  const round = int(m.round)
  const label = str(m.label)
  if (!matchId || round == null || round < 1 || !label) return null
  const o = rec(m.opens)
  const map = o.map ? rec(o.map) : null
  const rerunId = int(rec(o.rerun).duel_id)
  return {
    matchId,
    playedAt: str(m.played_at),
    map: str(m.map),
    round,
    roundTms: int(m.round_t_ms),
    kind: str(m.kind) ?? '',
    label,
    opens: {
      report: { matchId, round },
      map: map ? { matchId, round, duelId: int(map.duel_id) } : null,
      replayStats: o.replay_stats ? { matchId } : null,
      rerun: rerunId != null && rerunId > 0 ? { duelId: rerunId } : null,
    },
  }
}

export function parseFocusMoments(body: unknown): FocusMomentsResult {
  const b = rec(body)
  if (b.success !== true) return { ok: false, error: 'Could not load your rounds.' }
  const habits: Record<string, FocusMomentsHabit> = {}
  for (const [key, raw] of Object.entries(rec(b.habits))) {
    const h = rec(raw)
    const moments = list(h.moments).map(parseMoment).filter((m): m is FocusMoment => m != null)
    habits[key] = {
      label: str(h.label) ?? key,
      perMoment: h.per_moment === true,
      count: h.per_moment === true ? moments.length : null,
      matchesCounted: Math.max(0, int(h.matches_counted) ?? 0),
      moments,
      missing: list(h.missing).map(rec).map(x => ({ matchId: str(x.match_id) ?? '', playedAt: str(x.played_at) })).filter(x => x.matchId),
    }
  }
  return { ok: true, window: Math.max(0, int(rec(b.window).matches) ?? 0), habits }
}

const METRIC = /^[a-z_]{1,48}$/

export async function fetchFocusMoments(api: Api, metric?: string): Promise<FocusMomentsResult> {
  try {
    const params: Record<string, string> = { game: 'valorant' }
    if (metric && METRIC.test(metric)) params.metric = metric
    const res = await api.get('/api/focus/moments', { params })
    return parseFocusMoments(res.data)
  } catch {
    return { ok: false, error: 'Could not load your rounds.' }
  }
}

export function setupFocusMomentsHandlers(ipcMain: IpcMain, auth: AuthManager): void {
  ipcMain.handle('insights:focus-moments', (event: IpcMainInvokeEvent, metric: unknown) => {
    if (!event.senderFrame || !isTrustedRendererUrl(event.senderFrame.url)) return { ok: false, error: 'Untrusted request' }
    if (!auth.isAuthenticated()) return { ok: false, error: 'Not signed in' }
    return fetchFocusMoments(auth.getApi(), typeof metric === 'string' ? metric : undefined)
  })
}

/**
 * Focus loop sync: send the player's recent Valorant matches (Riot match history, no
 * recording) to POST /api/match-report so every game is checked against their focus.
 *
 * First run: the newest match gets coach notes + the first focus; older matches are sent as
 * history (trend data only). Afterwards, every match newer than the last sync counts.
 */
import type { RecentMatchFetchResult } from './recent-match-export'
import { serializeRecentMatch } from './recent-match-export'
import type { FocusSyncResult, FocusUpdate } from '../../src/lib/focus'
import { deriveRoundFacts } from '../../src/lib/focus'
import { sanitizeUpforgeScore, sanitizeUpforgeScoreBreakdown } from '../../src/lib/upforge-score-breakdown'

export interface SyncState {
  /** Match IDs already sent (or permanently skipped). */
  synced: string[]
  /** Start time (ms) of the newest match synced; null before the first sync. */
  newestSyncedStartMs: number | null
  /** Last live report, retained across route changes, empty syncs and restarts. */
  latest?: FocusSyncPayload | null
  /**
   * When the one-time match history backfill finished (ms). Older API versions stored match
   * reports but not the match history rows behind stats and win rates, so matches synced before
   * then are sent once more (as history; the API dedupes them and makes no AI call).
   */
  matchesBackfilledAt?: number | null
}

export const EMPTY_SYNC_STATE: SyncState = { synced: [], newestSyncedStartMs: null }
const MAX_REMEMBERED = 200
/** One-time backfill window and cap (see SyncState.matchesBackfilledAt). */
export const MATCHES_BACKFILL_DAYS = 30
export const MATCHES_BACKFILL_MAX = 30

/** Already-synced matches from the last 30 days to send once more, oldest first, capped. */
export function planMatchesBackfill(
  matches: Array<{ matchId: string; gameStartTimeMs: number | null; ok: boolean }>,
  state: SyncState,
  now: number,
): PlannedUpload[] {
  if (state.matchesBackfilledAt != null) return []
  const done = new Set(state.synced)
  const since = now - MATCHES_BACKFILL_DAYS * 24 * 60 * 60 * 1000
  return matches
    .filter(m => m.ok && done.has(m.matchId) && m.gameStartTimeMs != null && m.gameStartTimeMs >= since)
    .sort((a, b) => (b.gameStartTimeMs ?? 0) - (a.gameStartTimeMs ?? 0))
    .slice(0, MATCHES_BACKFILL_MAX)
    .reverse()
    .map(m => ({ matchId: m.matchId, startMs: m.gameStartTimeMs, history: true }))
}

export interface PlannedUpload {
  matchId: string
  startMs: number | null
  history: boolean
}

export function planUploads(
  matches: Array<{ matchId: string; gameStartTimeMs: number | null; ok: boolean }>,
  state: SyncState,
): PlannedUpload[] {
  const done = new Set(state.synced)
  const fresh = matches
    .filter(m => m.ok && !done.has(m.matchId))
    .sort((a, b) => (a.gameStartTimeMs ?? 0) - (b.gameStartTimeMs ?? 0))
  if (!fresh.length) return []
  if (state.newestSyncedStartMs == null) {
    // First sync: only the newest match is "now"; the rest is history.
    return fresh.map((m, i) => ({ matchId: m.matchId, startMs: m.gameStartTimeMs, history: i < fresh.length - 1 }))
  }
  const cutoff = state.newestSyncedStartMs
  return fresh.map(m => ({
    matchId: m.matchId,
    startMs: m.gameStartTimeMs,
    history: m.gameStartTimeMs == null || m.gameStartTimeMs <= cutoff,
  }))
}

export type FocusSyncPayload = FocusUpdate

export interface SyncDeps {
  fetchRecent: (limit: number) => Promise<RecentMatchFetchResult>
  post: (body: Record<string, unknown>) => Promise<{ status: number; data: any }>
  loadState: () => Promise<SyncState>
  saveState: (state: SyncState) => Promise<void>
  onReport?: (update: FocusSyncPayload) => void
  serialize?: (timeline: NonNullable<RecentMatchFetchResult['matches'][number]['timeline']>, warnings: string[]) => string
  now?: () => number
}

export type SyncResult = FocusSyncResult

export async function syncMatchReports(deps: SyncDeps, limit = 20): Promise<SyncResult> {
  const fetched = await deps.fetchRecent(limit)
  // One match Riot can't serve yet must not hold back the rest (it stays unsynced and is retried).
  const partial = !fetched.ok && fetched.reason === 'some_matches_failed' && fetched.matches.some(m => !!m.timeline)
  if (!fetched.ok && !partial) {
    const reason = fetched.reason?.startsWith('riot_auth_missing') ? 'riot_client_unavailable' : fetched.reason ?? 'fetch_failed'
    return { ok: false, reason, uploaded: 0, skipped: 0, latest: null }
  }

  const state = await deps.loadState()
  const serialize = deps.serialize ?? serializeRecentMatch
  const byId = new Map(fetched.matches.map(m => [m.matchId, m]))
  const listed = fetched.matches.map(m => ({ matchId: m.matchId, gameStartTimeMs: m.gameStartTimeMs, ok: !!m.timeline }))
  const plan = planUploads(listed, state)
  // New matches first; the one-time backfill after them, never ahead of a live report.
  const backfill = planMatchesBackfill(listed, state, (deps.now ?? Date.now)())
  const backfillIds = new Set(backfill.map(p => p.matchId))
  plan.push(...backfill)
  let aborted = false
  /** The API answered without matches_row: it predates match history rows, so keep the backfill for later. */
  let apiLacksRows = false

  let uploaded = 0
  let skipped = 0
  let latest: FocusSyncPayload | null = null
  let cachedLatest = state.latest ?? null
  let reason: string | undefined = partial ? 'some_matches_failed' : undefined
  const synced = [...state.synced]
  let newest = state.newestSyncedStartMs
  const markDone = (p: PlannedUpload) => {
    synced.push(p.matchId)
    if (p.startMs != null && (newest == null || p.startMs > newest)) newest = p.startMs
  }

  for (const p of plan) {
    const entry = byId.get(p.matchId)!
    const isBackfill = backfillIds.has(p.matchId)
    let matchData: unknown
    try {
      matchData = JSON.parse(serialize(entry.timeline!, entry.warnings ?? [])).match_data
    } catch {
      if (isBackfill) continue
      skipped++
      reason ??= 'invalid_match'
      markDone(p) // fails the data-quality gate: never retry this match
      continue
    }
    let res: { status: number; data: any }
    try {
      // notes_async: the API answers with the facts at once and writes the AI notes in the background
      // (notes_status "pending"); the match report page reads them from GET /api/match-report/{id}.
      res = await deps.post({ match_id: p.matchId, played_at_ms: p.startMs, history: p.history, notes_async: true, match_data: matchData })
    } catch {
      reason = 'network_error'
      aborted = true
      break // network: retry next sync
    }
    if (isBackfill) {
      // Already counted when first synced: only stop on server / sign-in errors so the backfill is retried later.
      if (res.status === 200 && res.data?.success && res.data.matches_row === undefined) {
        apiLacksRows = true
        break // older API: one request per sync is enough to notice it was updated
      }
      if (res.status === 200 || res.status === 422) continue
      reason = res.status === 401 || res.status === 403 ? 'sign_in_required' : `http_${res.status}`
      aborted = true
      break
    }
    if (res.status === 200 && res.data?.success) {
      uploaded++
      markDone(p)
      if (!p.history) {
        const focus = res.data.focus ?? null
        latest = {
          focus,
          focus_event: res.data.focus_event ?? null,
          account: typeof res.data.account?.is_main === 'boolean' ? { is_main: res.data.account.is_main } : null,
          rounds: deriveRoundFacts(matchData),
          report: res.data.report ? { notes: res.data.report.notes ?? null, notes_source: res.data.report.notes_source, notes_status: res.data.notes_status ?? res.data.report.notes_status ?? null } : null,
          upforge_score: sanitizeUpforgeScore(res.data.upforge_score),
          upforge_score_breakdown: sanitizeUpforgeScoreBreakdown(res.data.upforge_score_breakdown),
          match_id: p.matchId,
          // The API names the focus this match finished; older APIs leave it to the cached one.
          previous_focus: res.data.previous_focus
            ?? (cachedLatest?.focus && focus
              ? cachedLatest.focus.id !== focus.id ? cachedLatest.focus : cachedLatest.previous_focus ?? null
              : null),
        }
        cachedLatest = latest
        deps.onReport?.(latest)
      }
    } else if (res.status === 422) {
      skipped++
      // Only retain known codes, never raw API error bodies or authorization data.
      reason = res.data?.error === 'not_your_match' ? 'not_your_match' : reason ?? 'invalid_match'
      markDone(p) // not this player's match / invalid: never retry
    } else {
      reason = res.status === 401 || res.status === 403 ? 'sign_in_required' : `http_${res.status}`
      aborted = true
      break // server or AI unavailable: retry next sync
    }
  }

  const backfilledAt = state.matchesBackfilledAt ?? (aborted || apiLacksRows ? null : (deps.now ?? Date.now)())
  await deps.saveState({
    synced: synced.slice(-MAX_REMEMBERED), newestSyncedStartMs: newest, latest: cachedLatest,
    ...(backfilledAt != null ? { matchesBackfilledAt: backfilledAt } : {}),
  })
  return { ok: !reason, ...(reason ? { reason } : {}), uploaded, skipped, latest }
}

/**
 * After a match, should the focus sync try again later? Riot can be slow to publish a match,
 * and a sync can be busy or throttled; without a retry the focus would not move until the next app start.
 */
export function shouldRetryFocusSync(res: SyncResult | null): boolean {
  if (res == null) return true // throttled or signed out mid-way: cheap to try again
  // ok with nothing new: Riot hasn't listed the match that just ended yet.
  if (res.ok) return res.uploaded === 0
  const r = res.reason ?? ''
  return r === 'some_matches_failed' || r === 'sync_in_progress' || r === 'network_error' || r === 'sync_failed'
    || r === 'match_history_unavailable' || r === 'no_recent_matches' || /^http_5\d\d$/.test(r)
}

/** `before` for GET /api/match-reports: an ISO date from a row the list already shows, else null (ignored). */
export function matchReportsBefore(value: unknown): string | null {
  if (typeof value !== 'string' || value.length === 0 || value.length > 40) return null
  return Number.isFinite(Date.parse(value)) ? value : null
}

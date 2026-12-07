/**
 * One in-app notice when Valorant replay sync has been failing for a while (Settings → Recording shows the
 * detail). Pure: main-startup persists the memory and shows the notice.
 *
 * Counts as failing: summary health 'failing', or 'waiting' because Riot refused sign-in. Not failing:
 * the replay-limit pause, Riot Client / VALORANT closed, a match with no replay, sync switched off.
 * Fires once per failing spell (3+ failed matches, or 24 h failing); a new successful upload or switching
 * sync off resets it. Closing VALORANT in between does not, so the player is not told again every session.
 */
import type { ReplaySyncState, ReplaySyncSummary } from './valorant-replay-sync'

export const REPLAY_ALERT_MIN_FAILED_MATCHES = 3
export const REPLAY_ALERT_AFTER_MS = 24 * 3600_000

export interface ReplaySyncAlertMemory {
  /** Epoch ms the current failing spell was first seen, or null when sync is healthy. */
  badSinceMs: number | null
  /** The notice for this spell was already shown. */
  notified: boolean
}

export const EMPTY_REPLAY_ALERT_MEMORY: ReplaySyncAlertMemory = { badSinceMs: null, notified: false }

export const REPLAY_ALERT_TITLE = 'UpForge — Replays not syncing'
export const REPLAY_ALERT_ROUTE = '/settings?tab=recording'

/** Riot refused the signed-in request (not just "client closed"). */
export function isRiotAuthProblem(code: string | null | undefined): boolean {
  const c = code ?? ''
  return c === 'riot_signed_out' || c === 'missing_auth' || /^(config|summary|replay)_http_(401|403)$/.test(c)
}

/** Final failures newer than the last upload that say sync is broken (no-replay and the limit pause don't). */
export function failedMatchesSinceUpload(state: ReplaySyncState, lastUploadMs: number | null): number {
  return Object.values(state).filter(e =>
    e.status === 'failed'
    && e.error !== 'no_replay'
    && e.error !== 'replay_limit'
    && (lastUploadMs == null || e.lastTryMs > lastUploadMs),
  ).length
}

export function checkReplaySyncAlert(
  summary: ReplaySyncSummary,
  state: ReplaySyncState,
  now: number,
  memory: ReplaySyncAlertMemory | null | undefined,
): { memory: ReplaySyncAlertMemory; notify: { title: string; body: string; route: string } | null } {
  const mem = memory ?? EMPTY_REPLAY_ALERT_MEMORY
  // Recovered (a replay uploaded after the spell began) or switched off: start over.
  if (summary.health === 'off'
    || (summary.health === 'ok' && mem.badSinceMs != null && summary.lastUploadMs != null && summary.lastUploadMs >= mem.badSinceMs)) {
    return { memory: EMPTY_REPLAY_ALERT_MEMORY, notify: null }
  }
  const bad = summary.health === 'failing' || (summary.health === 'waiting' && isRiotAuthProblem(summary.lastError))
  // Paused, waiting for VALORANT, idle: not failing, but not proof it's fixed either. Keep the spell as is.
  if (!bad) return { memory: mem, notify: null }
  const badSinceMs = mem.badSinceMs ?? now
  if (mem.notified) return { memory: { badSinceMs, notified: true }, notify: null }
  const due = failedMatchesSinceUpload(state, summary.lastUploadMs) >= REPLAY_ALERT_MIN_FAILED_MATCHES
    || now - badSinceMs >= REPLAY_ALERT_AFTER_MS
  if (!due) return { memory: { badSinceMs, notified: false }, notify: null }
  return {
    memory: { badSinceMs, notified: true },
    notify: { title: REPLAY_ALERT_TITLE, body: `${summary.message} Open Settings → Recording to see replay sync.`, route: REPLAY_ALERT_ROUTE },
  }
}

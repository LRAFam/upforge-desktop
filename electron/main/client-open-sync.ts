/**
 * First match sync when Valorant opens. The startup sync runs once, 45 s after launch, and only
 * works while the Riot client is open. A new player usually installs with Valorant closed, so
 * without this they waited a whole match for a report their recent matches could give at once.
 * Pure rules; main-startup.ts owns the timers and runFocusSync.
 */

/** Wait after the client opens: Riot's local API needs a moment before it can list matches. */
export const CLIENT_OPEN_SYNC_DELAYS_MS = [30_000, 90_000] as const

export interface ClientOpenSyncInput {
  /** The Valorant client just opened (false = it closed). */
  open: boolean
  /** Newest synced match for this account on this PC; null = no sync has ever worked here. */
  newestSyncedStartMs: number | null
  /** Reason the last sync this session failed, if it failed (e.g. riot_client_unavailable). */
  lastFailReason: string | null
}

/** Sync on client open only until the first report exists, or when the last sync couldn't reach Riot. */
export function shouldSyncOnClientOpen(input: ClientOpenSyncInput): boolean {
  if (!input.open) return false
  return input.newestSyncedStartMs == null || input.lastFailReason === 'riot_client_unavailable'
}

/** Retry the client-open sync once more when Riot still wasn't ready. */
export function shouldRetryClientOpenSync(reason: string | null | undefined): boolean {
  return reason === 'riot_client_unavailable' || reason === 'match_history_unavailable'
    || reason === 'no_recent_matches' || reason === 'sync_in_progress'
}

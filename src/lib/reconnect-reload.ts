/**
 * Re-run a screen's own load by itself while it shows a "couldn't refresh / load" line (UXQ1225-B05).
 * Triggers: connection back (browser `online` or main `app:connection-restored` on wake), window focus
 * (at most once per 30 s), and a light re-try every 60 s while the last load failed (at most 10, then stop).
 */

export const RECONNECT_POLL_MS = 60_000
export const RECONNECT_MAX_POLLS = 10
export const FOCUS_RETRY_GAP_MS = 30_000

export interface ReconnectReloaderDeps {
  failed: () => boolean
  reload: () => unknown
  isOnline?: () => boolean
  now?: () => number
}

export interface ReconnectReloader {
  /** The connection came back: try now and allow the 60 s re-tries again. */
  onReconnect(): void
  /** The window regained focus: try if the last load failed, at most once per 30 s. */
  onFocus(): void
  /** Every 60 s: try while the last load failed, up to 10 times. */
  onTick(): void
}

export function createReconnectReloader(deps: ReconnectReloaderDeps): ReconnectReloader {
  const now = deps.now ?? Date.now
  let polls = 0
  let lastAttempt = Number.NEGATIVE_INFINITY
  let running = false

  async function attempt(): Promise<void> {
    if (running || !deps.failed()) return
    if (deps.isOnline && !deps.isOnline()) return
    running = true
    lastAttempt = now()
    try {
      await deps.reload()
    } catch {
      // The screen keeps its own "couldn't refresh" line.
    } finally {
      running = false
    }
  }

  return {
    onReconnect() {
      polls = 0
      void attempt()
    },
    onFocus() {
      if (now() - lastAttempt >= FOCUS_RETRY_GAP_MS) void attempt()
    },
    onTick() {
      if (!deps.failed()) {
        polls = 0
        return
      }
      if (polls >= RECONNECT_MAX_POLLS) return
      polls++
      void attempt()
    },
  }
}

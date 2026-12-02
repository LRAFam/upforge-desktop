/**
 * A mid-match OBS WebSocket drop is not yet a lost recording: OBS usually keeps writing,
 * and the reconnect loop reclaims the output. If the player closed OBS, the process exit
 * path takes over (and that is the player's action, not a fault). Report only a recording
 * that is still lost once those paths had time to run.
 */

/** Covers several reconnect-loop ticks (every 15 s) and OBS taking a while to exit. */
export const OBS_DISCONNECT_REPORT_GRACE_MS = 60_000

/** `lost`: OBS is still running and UpForge has not got the recording back. */
export type ObsDisconnectOutcome = 'lost' | 'recovered' | 'obs_closed'

export interface ObsDisconnectReporter {
  /** A match-owned recording lost its WebSocket. Repeats while one is pending are ignored. */
  disconnected(diagnostics: Record<string, unknown>): void
  /** The match stop owns the outcome now (its own failures are reported separately). */
  resolved(): void
}

export function createObsDisconnectReporter(opts: {
  outcome: () => ObsDisconnectOutcome
  report: (diagnostics: Record<string, unknown>, extra: { unresolved_after_ms: number }) => void
  graceMs?: number
}): ObsDisconnectReporter {
  const graceMs = opts.graceMs ?? OBS_DISCONNECT_REPORT_GRACE_MS
  let timer: ReturnType<typeof setTimeout> | null = null
  return {
    disconnected(diagnostics) {
      if (timer) return
      const snapshot = { ...diagnostics }
      timer = setTimeout(() => {
        timer = null
        if (opts.outcome() !== 'lost') return
        opts.report(snapshot, { unresolved_after_ms: graceMs })
      }, graceMs)
    },
    resolved() {
      if (timer) clearTimeout(timer)
      timer = null
    },
  }
}

/**
 * Background sync of the player's own VALORANT replays to UpForge.
 *
 * Whenever the player is in the menus, look at their recent match history and, for each match with a replay
 * we haven't handled yet, download the .vrf from Riot and upload it for replay-based coaching. Runs from a
 * timer rather than the match-end hook, so it also catches matches played while UpForge was closed (replays
 * stay available until the next patch).
 *
 * Every outcome is recorded locally, and every final failure is reported to the API, so a broken download or
 * a Riot change shows up in monitoring instead of silently falling back.
 */
import type { ReplayDownloadResult } from './valorant-replay-download'

/** Queues that record replays (custom games and the range don't). */
export const REPLAY_QUEUES = new Set(['competitive', 'unrated', 'swiftplay', 'premier'])
export const MAX_MATCH_AGE_MS = 7 * 24 * 3600_000
export const MATCHES_PER_RUN = 2
/** Riot can take a few minutes to make the replay available after the match. */
export const RETRY_AFTER_MS = 10 * 60_000
const MAX_ATTEMPTS: Record<string, number> = { no_replay: 6, default: 4 }

export interface ReplayMatch {
  matchId: string
  gameStartTimeMs: number | null
  queueId?: string
}

export interface ReplaySyncEntry {
  status: 'uploaded' | 'pending' | 'failed'
  attempts: number
  lastTryMs: number
  error?: string
  gameVersion?: string
  sizeBytes?: number
}

export type ReplaySyncState = Record<string, ReplaySyncEntry>

export type UploadResult = { ok: true } | { ok: false; error: string }

export interface ReplaySyncDeps {
  enabled: () => boolean
  isMatchActive: () => Promise<boolean>
  listRecentMatches: (limit: number) => Promise<ReplayMatch[] | null>
  download: (matchId: string) => Promise<ReplayDownloadResult>
  upload: (matchId: string, bytes: Buffer, meta: { gameVersion: string; checksum: string; queueId?: string }) => Promise<UploadResult>
  /** Tell the API about a final failure (monitoring). Must not throw. */
  report: (matchId: string, error: string, meta: { gameVersion?: string; attempts: number; queueId?: string }) => Promise<void>
  loadState: () => ReplaySyncState
  saveState: (state: ReplaySyncState) => void
  now?: () => number
  log?: (msg: string) => void
  /** Why the Riot client can't be used (riot_client_closed, riot_signed_out…), null when auth worked. */
  authProblem?: () => string | null
}

export interface ReplaySyncRun {
  ran: boolean
  reason?: string
  uploaded: string[]
  failed: string[]
  pending: string[]
}

export class ValorantReplaySync {
  private running = false
  private lastRun: { at: number; result: ReplaySyncRun } | null = null

  constructor(private deps: ReplaySyncDeps) {}

  status(): ReplaySyncState {
    return this.deps.loadState()
  }

  /** User-facing summary: is sync working, when did it last upload, and why not if it isn't. */
  summary(): ReplaySyncSummary {
    const now = (this.deps.now ?? Date.now)()
    return summarizeReplaySync({ enabled: this.deps.enabled(), state: this.deps.loadState(), lastRun: this.lastRun, now })
  }

  async run(): Promise<ReplaySyncRun> {
    const result = await this.runOnce()
    if (result.reason !== 'already_running') this.lastRun = { at: (this.deps.now ?? Date.now)(), result }
    return result
  }

  private async runOnce(): Promise<ReplaySyncRun> {
    const out: ReplaySyncRun = { ran: false, uploaded: [], failed: [], pending: [] }
    if (!this.deps.enabled()) return { ...out, reason: 'disabled' }
    if (this.running) return { ...out, reason: 'already_running' }
    this.running = true
    const now = this.deps.now ?? Date.now
    const log = this.deps.log ?? (() => {})
    try {
      if (await this.deps.isMatchActive()) return { ...out, reason: 'match_in_progress' }
      const history = await this.deps.listRecentMatches(10)
      if (!history) {
        const reason = this.deps.authProblem ? (this.deps.authProblem() ?? 'match_history_unavailable') : 'riot_client_not_ready'
        return { ...out, reason }
      }
      const state = this.deps.loadState()
      const due = history.filter((m) => this.isDue(m, state[m.matchId.toLowerCase()], now())).slice(0, MATCHES_PER_RUN)
      out.ran = true
      for (const m of due) {
        const id = m.matchId.toLowerCase()
        const prev = state[id]
        const attempts = (prev?.attempts ?? 0) + 1
        const dl = await this.deps.download(m.matchId)
        let entry: ReplaySyncEntry
        if (dl.ok) {
          const up = await this.deps.upload(id, dl.bytes, { gameVersion: dl.gameVersion, checksum: dl.checksum, queueId: m.queueId })
          entry = up.ok
            ? { status: 'uploaded', attempts, lastTryMs: now(), gameVersion: dl.gameVersion, sizeBytes: dl.bytes.length }
            : { status: 'pending', attempts, lastTryMs: now(), error: `upload:${up.error}`, gameVersion: dl.gameVersion }
        } else {
          entry = { status: 'pending', attempts, lastTryMs: now(), error: dl.error }
        }
        if (entry.status === 'pending' && attempts >= (MAX_ATTEMPTS[entry.error ?? ''] ?? MAX_ATTEMPTS.default)) {
          entry.status = 'failed'
          await this.deps.report(id, entry.error ?? 'unknown', { gameVersion: entry.gameVersion, attempts, queueId: m.queueId })
            .catch(() => {})
        }
        state[id] = entry
        this.deps.saveState(state)
        out[entry.status === 'uploaded' ? 'uploaded' : entry.status === 'failed' ? 'failed' : 'pending'].push(id)
        log(`[ReplaySync] ${id} ${entry.status}${entry.error ? ` (${entry.error})` : ''} attempt ${attempts}`)
      }
      return out
    } finally {
      this.running = false
    }
  }

  private isDue(m: ReplayMatch, prev: ReplaySyncEntry | undefined, now: number): boolean {
    if (!REPLAY_QUEUES.has((m.queueId ?? '').toLowerCase())) return false
    if (m.gameStartTimeMs != null && now - m.gameStartTimeMs > MAX_MATCH_AGE_MS) return false
    if (!prev) return true
    if (prev.status !== 'pending') return false
    return now - prev.lastTryMs >= RETRY_AFTER_MS
  }
}

export type ReplaySyncHealth = 'off' | 'ok' | 'waiting' | 'failing' | 'idle'

export interface ReplaySyncSummary {
  health: ReplaySyncHealth
  /** One short line for the user. */
  message: string
  lastUploadMs: number | null
  lastRunMs: number | null
  uploadedThisWeek: number
  failedThisWeek: number
  pending: number
  /** Raw code of the most recent problem (for support), if any. */
  lastError: string | null
}

const WEEK_MS = 7 * 24 * 3600_000

/** Plain-language reason for a sync / download / upload error code. */
export function describeReplaySyncError(code: string | null | undefined): string {
  const c = code ?? ''
  if (c === 'riot_client_not_ready' || c === 'riot_client_closed') return 'Waiting for VALORANT. Replays sync while VALORANT or the Riot Client is open.'
  if (c === 'match_history_unavailable') return 'Riot match history did not load. UpForge tries again every few minutes.'
  if (c === 'riot_signed_out') return 'Sign in to the Riot Client so UpForge can reach your match history.'
  if (c.startsWith('riot_client_timeout') || c.startsWith('riot_local_http_')) return 'The Riot Client did not answer. Restart it, then try again.'
  if (c === 'no_replay') return 'Riot had no replay for that match.'
  if (c === 'missing_region') return 'Your VALORANT region was not detected yet. Play or open a match, then try again.'
  if (/^(config|summary|replay)_http_(400|401|403)$/.test(c) || c === 'missing_auth') return 'Riot refused the request. Restart VALORANT, then try again.'
  if (c === 'upload:presign_http_429') return 'UpForge is pacing replay uploads. It will try again later.'
  if (c === 'upload:not_signed_in') return 'Sign in to UpForge to save replays.'
  if (c.startsWith('upload:')) return 'Uploading the replay to UpForge failed. It will try again.'
  if (c === 'checksum_mismatch' || c === 'replay_too_large') return 'The replay download was damaged. It will try again.'
  return 'Downloading the replay failed. It will try again.'
}

export function summarizeReplaySync(input: {
  enabled: boolean
  state: ReplaySyncState
  lastRun: { at: number; result: ReplaySyncRun } | null
  now: number
}): ReplaySyncSummary {
  const entries = Object.values(input.state)
  const recent = entries.filter((e) => input.now - e.lastTryMs <= WEEK_MS)
  const uploads = entries.filter((e) => e.status === 'uploaded').map((e) => e.lastTryMs)
  const lastUploadMs = uploads.length ? Math.max(...uploads) : null
  const failedEntries = recent.filter((e) => e.status === 'failed')
  const pending = entries.filter((e) => e.status === 'pending').length
  const newestProblem = [...entries].filter((e) => e.status !== 'uploaded' && e.error).sort((a, b) => b.lastTryMs - a.lastTryMs)[0]
  const base = {
    lastUploadMs,
    lastRunMs: input.lastRun?.at ?? null,
    uploadedThisWeek: recent.filter((e) => e.status === 'uploaded').length,
    failedThisWeek: failedEntries.length,
    pending,
  }
  if (!input.enabled) return { ...base, health: 'off', message: 'Replay sync is off.', lastError: null }

  const runReason = input.lastRun?.result.reason
  // A run that could not reach Riot at all is the most common silent stop: say so first.
  if (runReason && (runReason.startsWith('riot_') || runReason === 'match_history_unavailable')) {
    return { ...base, health: 'waiting', message: describeReplaySyncError(runReason), lastError: runReason }
  }
  // Failures newer than the last upload mean sync is stuck, not just one missing replay.
  const newestFailure = failedEntries.sort((a, b) => b.lastTryMs - a.lastTryMs)[0]
  const realFailure = newestFailure && newestFailure.error !== 'no_replay' && (lastUploadMs == null || newestFailure.lastTryMs > lastUploadMs)
  if (realFailure) {
    return { ...base, health: 'failing', message: describeReplaySyncError(newestFailure.error), lastError: newestFailure.error ?? null }
  }
  if (pending > 0 && newestProblem) {
    return { ...base, health: 'waiting', message: describeReplaySyncError(newestProblem.error), lastError: newestProblem.error ?? null }
  }
  if (lastUploadMs != null) return { ...base, health: 'ok', message: 'Replays are syncing.', lastError: null }
  return { ...base, health: 'idle', message: 'No replays synced yet. They sync after Competitive, Unrated, Swiftplay and Premier matches.', lastError: null }
}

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
 *
 * Only Competitive and Premier sync by default; Unrated and Swiftplay only when the player opts in (they count
 * toward the plan's replay limit too). Hitting the limit (API 429 `replay_limit`) is a pause, not a failure:
 * nothing is reported, and sync waits until the API's `paused_until`.
 */
import type { ReplayDownloadResult } from './valorant-replay-download'

/** Queues that record replays (custom games and the range don't). */
export const REPLAY_QUEUES = new Set(['competitive', 'unrated', 'swiftplay', 'premier'])
/** Synced by default: the games that matter for coaching. The others need the opt-in setting. */
export const DEFAULT_REPLAY_QUEUES = new Set(['competitive', 'premier'])
/** If the API gives no pause date, look again after this long. */
export const PAUSE_FALLBACK_MS = 6 * 3600_000
/** How often to refresh the limit numbers shown in Settings. */
export const USAGE_REFRESH_MS = 15 * 60_000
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

/** The plan's replay limit as the API reports it (GET /api/valorant/replays/usage, or a 429 replay_limit body). */
export interface ReplayUsage {
  unlimited: boolean
  limit: number | null
  used: number
  paused: boolean
  /** ISO time a slot frees up while paused (oldest counted upload leaves the 30-day window). */
  pausedUntil: string | null
  /** ISO time the oldest counted upload leaves the window. */
  resetsAt: string | null
  /** Plan names and limit for the upgrade line, from the API so the app never hard-codes them. */
  planName: string | null
  nextPlan: string | null
  nextPlanTier: string | null
  nextPlanLimit: number | null
}

export type UploadResult = { ok: true } | { ok: false; error: string; usage?: ReplayUsage }

export interface ReplaySyncDeps {
  enabled: () => boolean
  /** The player opted in to also syncing Unrated and Swiftplay. */
  includeOtherModes?: () => boolean
  isMatchActive: () => Promise<boolean>
  listRecentMatches: (limit: number) => Promise<ReplayMatch[] | null>
  download: (matchId: string) => Promise<ReplayDownloadResult>
  upload: (matchId: string, bytes: Buffer, meta: { gameVersion: string; checksum: string; queueId?: string; includeOtherModes?: boolean }) => Promise<UploadResult>
  /** Tell the API about a final failure (monitoring). Must not throw. */
  report: (matchId: string, error: string, meta: { gameVersion?: string; attempts: number; queueId?: string }) => Promise<void>
  loadState: () => ReplaySyncState
  saveState: (state: ReplaySyncState) => void
  now?: () => number
  log?: (msg: string) => void
  /** Why the Riot client can't be used (riot_client_closed, riot_signed_out…), null when auth worked. */
  authProblem?: () => string | null
  /** The plan's replay limit right now, or null when the API could not be reached. */
  fetchUsage?: (includeOtherModes: boolean) => Promise<ReplayUsage | null>
  /** Persisted pause (survives restarts): epoch ms sync may resume, or null. */
  loadPause?: () => number | null
  savePause?: (untilMs: number | null) => void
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
  private usage: { at: number; value: ReplayUsage } | null = null

  constructor(private deps: ReplaySyncDeps) {}

  status(): ReplaySyncState {
    return this.deps.loadState()
  }

  /** User-facing summary: is sync working, when did it last upload, and why not if it isn't. */
  summary(): ReplaySyncSummary {
    const now = (this.deps.now ?? Date.now)()
    return summarizeReplaySync({
      enabled: this.deps.enabled(), state: this.deps.loadState(), lastRun: this.lastRun, now,
      includeOtherModes: this.otherModes(), usage: this.usage?.value ?? null, pausedUntilMs: this.pausedUntil(now),
    })
  }

  async run(): Promise<ReplaySyncRun> {
    const result = await this.runOnce()
    if (result.reason !== 'already_running') this.lastRun = { at: (this.deps.now ?? Date.now)(), result }
    if (this.deps.enabled() && result.reason !== 'already_running') await this.refreshUsage(result.uploaded.length > 0)
    return result
  }

  private otherModes(): boolean {
    return this.deps.includeOtherModes?.() === true
  }

  /** Epoch ms sync is paused until (replay limit), or null when not paused. */
  private pausedUntil(now: number): number | null {
    const until = this.deps.loadPause?.() ?? null
    return until != null && until > now ? until : null
  }

  private setPause(usage: ReplayUsage | undefined, now: number): void {
    const parsed = usage?.pausedUntil ? Date.parse(usage.pausedUntil) : NaN
    const until = Number.isFinite(parsed) && parsed > now ? parsed : now + PAUSE_FALLBACK_MS
    this.deps.savePause?.(until)
    if (usage) this.usage = { at: now, value: usage }
  }

  private async refreshUsage(force: boolean): Promise<void> {
    if (!this.deps.fetchUsage) return
    const now = (this.deps.now ?? Date.now)()
    if (!force && this.usage && now - this.usage.at < USAGE_REFRESH_MS) return
    const value = await this.deps.fetchUsage(this.otherModes()).catch(() => null)
    if (!value) return
    this.usage = { at: now, value }
    // The API is the source of truth: an upgrade (or the window rolling) lifts the pause early.
    if (value.paused) this.setPause(value, now)
    else if (this.pausedUntil(now) != null) this.deps.savePause?.(null)
  }

  private async runOnce(): Promise<ReplaySyncRun> {
    const out: ReplaySyncRun = { ran: false, uploaded: [], failed: [], pending: [] }
    if (!this.deps.enabled()) return { ...out, reason: 'disabled' }
    if (this.running) return { ...out, reason: 'already_running' }
    this.running = true
    const now = this.deps.now ?? Date.now
    const log = this.deps.log ?? (() => {})
    try {
      // Replay limit reached: wait for the date the API gave instead of downloading replays it will refuse.
      if (this.pausedUntil(now()) != null) return { ...out, reason: 'replay_limit' }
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
          const up = await this.deps.upload(id, dl.bytes, { gameVersion: dl.gameVersion, checksum: dl.checksum, queueId: m.queueId, includeOtherModes: this.otherModes() })
          if (!up.ok && up.error === 'replay_limit') {
            // A pause, not a failure: keep the match waiting without using up an attempt, and report nothing.
            state[id] = { status: 'pending', attempts: prev?.attempts ?? 0, lastTryMs: now(), error: 'replay_limit', gameVersion: dl.gameVersion }
            this.deps.saveState(state)
            this.setPause(up.usage, now())
            out.pending.push(id)
            log(`[ReplaySync] ${id} paused (replay limit)`)
            return { ...out, reason: 'replay_limit' }
          }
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
    const queue = (m.queueId ?? '').toLowerCase()
    if (!REPLAY_QUEUES.has(queue)) return false
    if (!DEFAULT_REPLAY_QUEUES.has(queue) && !this.otherModes()) return false
    if (m.gameStartTimeMs != null && now - m.gameStartTimeMs > MAX_MATCH_AGE_MS) return false
    if (!prev) return true
    if (prev.status !== 'pending') return false
    return now - prev.lastTryMs >= RETRY_AFTER_MS
  }
}

export type ReplaySyncHealth = 'off' | 'ok' | 'waiting' | 'failing' | 'idle' | 'paused'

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
  /** The plan's replay limit (null until the API answered). */
  usage: ReplayUsage | null
  /** Replay limit reached: epoch ms sync resumes. */
  pausedUntilMs: number | null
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
  includeOtherModes?: boolean
  usage?: ReplayUsage | null
  pausedUntilMs?: number | null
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
    usage: input.usage ?? null,
    pausedUntilMs: input.pausedUntilMs ?? null,
  }
  if (!input.enabled) return { ...base, health: 'off', message: 'Replay sync is off.', lastError: null }
  // The renderer words the pause line (date + used of limit); the message is a plain fallback.
  if (base.pausedUntilMs != null) return { ...base, health: 'paused', message: 'Replays paused: replay limit reached.', lastError: 'replay_limit' }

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
  if (pending > 0 && newestProblem && newestProblem.error !== 'replay_limit') {
    return { ...base, health: 'waiting', message: describeReplaySyncError(newestProblem.error), lastError: newestProblem.error ?? null }
  }
  if (lastUploadMs != null) return { ...base, health: 'ok', message: 'Replays are syncing.', lastError: null }
  const modes = input.includeOtherModes ? 'Competitive, Premier, Unrated and Swiftplay' : 'Competitive and Premier'
  return { ...base, health: 'idle', message: `No replays synced yet. They sync after ${modes} matches.`, lastError: null }
}

/**
 * Follows a requested round review from the main process, so the player hears it's ready even after
 * leaving the match page or closing the window to the tray (UXQ1225-B06).
 * Caps: one poll per pending review every 10 s, stop after 15 min, at most 3 pending at once.
 */
import { validJobId, validRound, type RoundReview } from './round-review'

export const WATCH_INTERVAL_MS = 10_000
export const WATCH_MAX_MS = 15 * 60_000
export const WATCH_MAX_PENDING = 3

/** How to reopen the match page: `id` (recording) or `timelineId` (analysis), as the page was opened. */
export type MatchPageQuery = { id: string } | { timelineId: string }

export interface WatchedRoundReview { jobId: string; round: number; open: MatchPageQuery }

const SAFE_ID = /^[A-Za-z0-9_-]{1,100}$/

export function validMatchPageQuery(q: unknown): MatchPageQuery | null {
  if (!q || typeof q !== 'object') return null
  const { id, timelineId } = q as { id?: unknown; timelineId?: unknown }
  if (typeof id === 'string' && SAFE_ID.test(id)) return { id }
  if (typeof timelineId === 'string' && SAFE_ID.test(timelineId)) return { timelineId }
  return null
}

/** Route query for the toast click: the match page on that round, with the review open. */
export function readyRouteQuery(w: WatchedRoundReview): Record<string, string> {
  return { ...w.open, round: String(w.round), review: '1' }
}

export interface RoundReviewWatcherDeps {
  get: (jobId: string, round: number) => Promise<RoundReview | null>
  onReady: (w: WatchedRoundReview) => void
  /** False when signed out or the account changed: the watch is dropped. */
  canContinue?: () => boolean
  /** Signed-in account; a watch started by another account is dropped. */
  owner?: () => unknown
  now?: () => number
}

interface Entry { w: WatchedRoundReview; startedAt: number; owner: unknown; timer: ReturnType<typeof setTimeout> | null }

export class RoundReviewWatcher {
  private readonly entries = new Map<string, Entry>()

  constructor(private readonly deps: RoundReviewWatcherDeps) {}

  private now(): number { return this.deps.now?.() ?? Date.now() }

  pendingCount(): number { return this.entries.size }

  /** Start following one review. False when invalid or 3 are already pending. */
  watch(jobId: unknown, round: unknown, open: unknown): boolean {
    const q = validMatchPageQuery(open)
    if (!validJobId(jobId) || !validRound(round) || !q) return false
    const key = `${jobId}:${round}`
    if (this.entries.has(key)) return true
    if (this.entries.size >= WATCH_MAX_PENDING) return false
    const entry: Entry = { w: { jobId, round, open: q }, startedAt: this.now(), owner: this.deps.owner?.(), timer: null }
    this.entries.set(key, entry)
    this.schedule(key, entry)
    return true
  }

  /** The player saw the finished review on the match page: no toast needed. */
  seen(jobId: unknown, round: unknown): void {
    this.drop(`${String(jobId)}:${String(round)}`)
  }

  clear(): void {
    for (const key of [...this.entries.keys()]) this.drop(key)
  }

  private drop(key: string): void {
    const e = this.entries.get(key)
    if (!e) return
    if (e.timer) clearTimeout(e.timer)
    this.entries.delete(key)
  }

  private schedule(key: string, entry: Entry): void {
    entry.timer = setTimeout(() => { void this.tick(key) }, WATCH_INTERVAL_MS)
    entry.timer.unref?.()
  }

  private async tick(key: string): Promise<void> {
    const entry = this.entries.get(key)
    if (!entry) return
    entry.timer = null
    if ((this.deps.canContinue && !this.deps.canContinue()) || (this.deps.owner && this.deps.owner() !== entry.owner)) {
      this.drop(key)
      return
    }
    const review = await this.deps.get(entry.w.jobId, entry.w.round).catch(() => null)
    if (this.entries.get(key) !== entry) return // seen or cleared while waiting
    if (review?.status === 'completed') {
      this.drop(key)
      this.deps.onReady(entry.w)
      return
    }
    // A failed review is returned to the allowance and the page says so; no toast.
    if (review?.status === 'failed' || this.now() - entry.startedAt >= WATCH_MAX_MS) { this.drop(key); return }
    this.schedule(key, entry)
  }
}

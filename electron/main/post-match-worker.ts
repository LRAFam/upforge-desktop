/**
 * Single-flight post-match worker — one job at a time from the durable store.
 */

import type { PostMatchJob, PostMatchJobStore } from './post-match-job-store'
import { nextAutoRetryAt, OFFLINE_RECHECK_MS } from './post-match-auto-retry'

/** An explicit pause until match capture releases background work. */
export class PostMatchDeferredError extends Error {}

export interface PostMatchWorkerDeps {
  store: PostMatchJobStore
  isRecording: () => boolean
  /** Canonical readiness gate. Missing match data keeps the job queued locally. */
  isJobReady: (job: PostMatchJob) => boolean
  /** Whether this persisted job is owned by and allowed for the active user. */
  canRunJob?: (job: PostMatchJob) => boolean
  runJob: (job: PostMatchJob) => Promise<void>
  /** True when this failure should retry by itself later (connection-type errors only). */
  shouldAutoRetry?: (job: PostMatchJob, err: unknown) => boolean
  /**
   * A waiting retry is due. 'run' queues it (the caller clears the recording's failure first),
   * 'wait' looks again shortly without using up a try (e.g. still offline), 'drop' leaves it failed.
   */
  prepareRetry?: (job: PostMatchJob) => 'run' | 'wait' | 'drop'
  log?: (msg: string) => void
}

export class PostMatchWorker {
  private busy = false
  private retryTimer: ReturnType<typeof setTimeout> | null = null
  private disposed = false
  private readonly deps: PostMatchWorkerDeps

  constructor(deps: PostMatchWorkerDeps) {
    this.deps = deps
  }

  isBusy(): boolean {
    return this.busy
  }

  enqueue(job: PostMatchJob): void {
    this.deps.store.upsert({ ...job, stage: job.stage === 'done' ? 'queued' : (job.stage || 'queued') })
    this.kick()
  }

  kick(): void {
    if (this.busy || this.disposed) return
    void this.pump()
  }

  /** Stop the retry timer (account switch / sign-out). */
  dispose(): void {
    this.disposed = true
    if (this.retryTimer) clearTimeout(this.retryTimer)
    this.retryTimer = null
  }

  /** Move due `retry_wait` jobs back into the queue. Never while a match is recording. */
  private wakeDueRetries(): void {
    const now = Date.now()
    for (const waiting of this.deps.store.listRetryWaiting()) {
      if ((waiting.retryAt ?? 0) > now) break
      if (this.deps.isRecording()) break
      const decision = this.deps.prepareRetry?.(waiting) ?? 'run'
      if (decision === 'wait') {
        this.deps.store.update(waiting.id, { retryAt: now + OFFLINE_RECHECK_MS })
      } else if (decision === 'drop') {
        this.deps.store.update(waiting.id, { stage: 'failed', retryAt: null })
      } else {
        this.deps.store.update(waiting.id, { stage: 'queued', retryAt: null })
        this.deps.log?.(`Post-match worker auto-retry ${waiting.autoRetries ?? 0} for ${waiting.id}`)
      }
    }
    this.scheduleRetryTimer()
  }

  /** One timer for the soonest waiting retry; an overdue one (match running / offline) re-checks each minute. */
  private scheduleRetryTimer(): void {
    if (this.retryTimer) clearTimeout(this.retryTimer)
    this.retryTimer = null
    if (this.disposed) return
    const next = this.deps.store.listRetryWaiting()[0]
    if (!next) return
    const delay = Math.max(0, (next.retryAt ?? 0) - Date.now())
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null
      this.kick()
    }, delay > 0 ? delay : OFFLINE_RECHECK_MS)
    this.retryTimer.unref?.()
  }

  private async pump(): Promise<void> {
    if (this.busy) return
    this.wakeDueRetries()
    const job = this.deps.store.claimNextRunnable({
      deferIfRecording: true,
      isRecording: this.deps.isRecording,
      isEligible: (candidate) => (
        this.deps.isJobReady(candidate)
        && (this.deps.canRunJob?.(candidate) ?? true)
      ),
    })
    if (!job) return

    this.busy = true
    let deferred = false
    this.deps.log?.(`Post-match worker starting ${job.id} (${job.game})`)
    try {
      this.deps.store.update(job.id, { stage: 'upload', attempts: job.attempts + 1, lastError: null })
      await this.deps.runJob(job)
      this.deps.store.update(job.id, { stage: 'done', lastError: null })
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      deferred = err instanceof PostMatchDeferredError
      const autoRetries = job.autoRetries ?? 0
      const retryAt = !deferred && this.deps.shouldAutoRetry?.(job, err) === true
        ? nextAutoRetryAt(autoRetries, Date.now())
        : null
      const stage = deferred ? 'deferred' : retryAt != null ? 'retry_wait' : 'failed'
      this.deps.store.update(job.id, {
        stage,
        lastError: msg.slice(0, 500),
        retryAt,
        ...(retryAt != null ? { autoRetries: autoRetries + 1 } : {}),
      })
      this.deps.log?.(`Post-match worker ${stage} ${job.id}: ${msg}`)
      if (retryAt != null) this.scheduleRetryTimer()
    } finally {
      this.busy = false
      // Capture resumption calls kick(). Do not immediately reclaim a deferred job.
      if (!deferred) this.kick()
    }
  }
}

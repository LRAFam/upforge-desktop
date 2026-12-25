import { describe, expect, it, vi } from 'vitest'
import { mkdtemp, rm } from 'fs/promises'
import { join } from 'path'
import { tmpdir } from 'os'
import { PostMatchJobStore, type PostMatchJob } from './post-match-job-store'
import { PostMatchWorker } from './post-match-worker'
import { AUTO_RETRY_DELAYS_MS, isAutoRetryableFailure, MAX_AUTO_RETRIES, nextAutoRetryAt, OFFLINE_RECHECK_MS } from './post-match-auto-retry'

function job(id: string): PostMatchJob {
  return {
    id, ownerUserId: 7, requestKind: 'automatic', recordingId: id, videoPath: `/tmp/${id}.mp4`, game: 'valorant',
    matchCorrelationId: null, stage: 'queued', attempts: 0, lastError: null, createdAt: 1, updatedAt: 1,
    riotName: 'P', riotTag: 'T', map: null, agent: null,
  }
}

describe('auto-retry policy', () => {
  it('retries connection-type upload failures only', () => {
    expect(isAutoRetryableFailure('upload_network_interrupted', '')).toBe(true)
    expect(isAutoRetryableFailure('upload_stalled', '')).toBe(true)
    expect(isAutoRetryableFailure('upload_api_timeout', '')).toBe(true)
    expect(isAutoRetryableFailure('upload_url_expired', '')).toBe(true)
    for (const code of ['quota_required', 'upload_authentication_expired', 'upload_integrity_failed', 'upload_aborted_by_user',
      'recording_file_missing', 'upload_completion_unconfirmed', 'obs_not_running', 'analysis_permanently_failed']) {
      expect(isAutoRetryableFailure(code, 'network')).toBe(false)
    }
    expect(isAutoRetryableFailure('unknown', 'getaddrinfo ENOTFOUND api.example')).toBe(true)
    expect(isAutoRetryableFailure(null, 'Something odd happened')).toBe(false)
  })

  it('caps at 3 tries, 5 min / 30 min / 2 h apart', () => {
    expect(MAX_AUTO_RETRIES).toBe(3)
    expect(nextAutoRetryAt(0, 1000)).toBe(1000 + 5 * 60_000)
    expect(nextAutoRetryAt(1, 1000)).toBe(1000 + 30 * 60_000)
    expect(nextAutoRetryAt(2, 1000)).toBe(1000 + 2 * 60 * 60_000)
    expect(nextAutoRetryAt(3, 1000)).toBeNull()
  })
})

describe('PostMatchWorker auto-retry', () => {
  it('waits, retries by itself, and stays failed after 3 automatic tries', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'upforge-retry-'))
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    try {
      const store = new PostMatchJobStore(join(dir, 'jobs.json'))
      const runJob = vi.fn(async () => { throw new Error('socket hang up') })
      const prepareRetry = vi.fn(() => 'run' as const)
      const worker = new PostMatchWorker({
        store, isRecording: () => false, isJobReady: () => true, runJob,
        shouldAutoRetry: () => true, prepareRetry,
      })
      worker.enqueue(job('a'))
      await vi.waitFor(() => expect(store.get('a')?.stage).toBe('retry_wait'))
      expect(runJob).toHaveBeenCalledTimes(1)
      expect(store.get('a')?.autoRetries).toBe(1)

      // Not before the 5 min gap.
      await vi.advanceTimersByTimeAsync(AUTO_RETRY_DELAYS_MS[0] - 1000)
      expect(runJob).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(1000)
      await vi.waitFor(() => expect(runJob).toHaveBeenCalledTimes(2))
      await vi.waitFor(() => expect(store.get('a')?.stage).toBe('retry_wait'))

      await vi.advanceTimersByTimeAsync(AUTO_RETRY_DELAYS_MS[1])
      await vi.waitFor(() => expect(runJob).toHaveBeenCalledTimes(3))
      await vi.advanceTimersByTimeAsync(AUTO_RETRY_DELAYS_MS[2])
      await vi.waitFor(() => expect(runJob).toHaveBeenCalledTimes(4))
      await vi.waitFor(() => expect(store.get('a')?.stage).toBe('failed'))
      expect(store.get('a')?.autoRetries).toBe(3)
      expect(prepareRetry).toHaveBeenCalledTimes(3)

      await vi.advanceTimersByTimeAsync(AUTO_RETRY_DELAYS_MS[2] * 2)
      expect(runJob).toHaveBeenCalledTimes(4)
      worker.dispose()
    } finally {
      vi.useRealTimers()
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('does not retry by itself for non-network failures, and offline waits do not use up a try', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'upforge-retry-'))
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    try {
      const store = new PostMatchJobStore(join(dir, 'jobs.json'))
      let online = false
      const runJob = vi.fn(async (j: PostMatchJob) => {
        if (j.id === 'quota') throw new Error('analysis_limit_reached')
        if (runJob.mock.calls.length === 2) throw new Error('network')
      })
      const worker = new PostMatchWorker({
        store, isRecording: () => false, isJobReady: () => true, runJob,
        shouldAutoRetry: (_j, err) => (err as Error).message === 'network',
        prepareRetry: () => (online ? 'run' : 'wait'),
      })
      worker.enqueue(job('quota'))
      await vi.waitFor(() => expect(store.get('quota')?.stage).toBe('failed'))

      worker.enqueue(job('net'))
      await vi.waitFor(() => expect(store.get('net')?.stage).toBe('retry_wait'))
      await vi.advanceTimersByTimeAsync(AUTO_RETRY_DELAYS_MS[0] + OFFLINE_RECHECK_MS * 3)
      expect(runJob).toHaveBeenCalledTimes(2)
      expect(store.get('net')?.autoRetries).toBe(1)

      online = true
      await vi.advanceTimersByTimeAsync(OFFLINE_RECHECK_MS)
      await vi.waitFor(() => expect(store.get('net')?.stage).toBe('done'))
      worker.dispose()
    } finally {
      vi.useRealTimers()
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('never wakes a retry while a match is recording', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'upforge-retry-'))
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    try {
      const store = new PostMatchJobStore(join(dir, 'jobs.json'))
      store.upsert({ ...job('r'), stage: 'retry_wait', autoRetries: 1, retryAt: Date.now() - 1 })
      let recording = true
      const runJob = vi.fn(async () => {})
      const worker = new PostMatchWorker({ store, isRecording: () => recording, isJobReady: () => true, runJob, prepareRetry: () => 'run' })
      worker.kick()
      await vi.advanceTimersByTimeAsync(OFFLINE_RECHECK_MS * 2)
      expect(runJob).not.toHaveBeenCalled()
      recording = false
      await vi.advanceTimersByTimeAsync(OFFLINE_RECHECK_MS)
      await vi.waitFor(() => expect(store.get('r')?.stage).toBe('done'))
      worker.dispose()
    } finally {
      vi.useRealTimers()
      await rm(dir, { recursive: true, force: true })
    }
  })
})

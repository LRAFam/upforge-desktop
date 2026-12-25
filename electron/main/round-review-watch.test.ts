import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readyRouteQuery, RoundReviewWatcher, validMatchPageQuery, WATCH_INTERVAL_MS, WATCH_MAX_MS, WATCH_MAX_PENDING } from './round-review-watch'
import type { RoundReview } from './round-review'

const review = (status: RoundReview['status']): RoundReview => ({
  id: 1, round_number: 4, status, credit_returned: false, story: null, fixes: [], error: null, created_at: null,
})

describe('RoundReviewWatcher', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it('polls every 10 s and reports once when the review completes', async () => {
    let status: RoundReview['status'] = 'processing'
    const get = vi.fn(async () => review(status))
    const onReady = vi.fn()
    const w = new RoundReviewWatcher({ get, onReady })
    expect(w.watch('job-1', 4, { id: 'rec-1' })).toBe(true)
    await vi.advanceTimersByTimeAsync(WATCH_INTERVAL_MS - 1)
    expect(get).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(get).toHaveBeenCalledTimes(1)
    status = 'completed'
    await vi.advanceTimersByTimeAsync(WATCH_INTERVAL_MS)
    expect(onReady).toHaveBeenCalledExactlyOnceWith({ jobId: 'job-1', round: 4, open: { id: 'rec-1' } })
    await vi.advanceTimersByTimeAsync(WATCH_INTERVAL_MS * 5)
    expect(get).toHaveBeenCalledTimes(2)
    expect(w.pendingCount()).toBe(0)
  })

  it('stops after 15 min, on failure, when seen, and when signed out', async () => {
    const get = vi.fn(async (_j: string, round: number) => review(round === 2 ? 'failed' : 'processing'))
    const onReady = vi.fn()
    let signedIn = true
    const w = new RoundReviewWatcher({ get, onReady, canContinue: () => signedIn })
    w.watch('job', 1, { id: 'r' })
    w.watch('job', 2, { id: 'r' })
    w.watch('job', 3, { timelineId: '42' })
    await vi.advanceTimersByTimeAsync(WATCH_INTERVAL_MS)
    expect(w.pendingCount()).toBe(2) // round 2 failed
    w.seen('job', 3)
    expect(w.pendingCount()).toBe(1)
    await vi.advanceTimersByTimeAsync(WATCH_MAX_MS)
    expect(w.pendingCount()).toBe(0)
    const calls = get.mock.calls.length
    expect(calls).toBeLessThanOrEqual(2 + WATCH_MAX_MS / WATCH_INTERVAL_MS + 1)

    w.watch('job', 5, { id: 'r' })
    signedIn = false
    await vi.advanceTimersByTimeAsync(WATCH_INTERVAL_MS)
    expect(w.pendingCount()).toBe(0)
    expect(onReady).not.toHaveBeenCalled()
  })

  it('follows at most 3 at once and refuses bad input', () => {
    const w = new RoundReviewWatcher({ get: async () => null, onReady: () => {} })
    for (let r = 1; r <= WATCH_MAX_PENDING; r++) expect(w.watch('job', r, { id: 'x' })).toBe(true)
    expect(w.watch('job', 9, { id: 'x' })).toBe(false)
    expect(w.watch('job', 1, { id: 'x' })).toBe(true) // already followed
    w.clear()
    expect(w.watch('../job', 1, { id: 'x' })).toBe(false)
    expect(w.watch('job', 0, { id: 'x' })).toBe(false)
    expect(w.watch('job', 1, { id: 'a/b' })).toBe(false)
    expect(validMatchPageQuery({ timelineId: '12' })).toEqual({ timelineId: '12' })
    expect(readyRouteQuery({ jobId: 'j', round: 7, open: { timelineId: '12' } })).toEqual({ timelineId: '12', round: '7', review: '1' })
  })
})

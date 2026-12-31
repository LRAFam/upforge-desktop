import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  CHECKOUT_PAID_MAX_MS,
  CHECKOUT_PAID_POLL_MS,
  createCheckoutPaidWatch,
  planBecamePaid,
  planName,
} from './checkout-paid-watch'

describe('createCheckoutPaidWatch', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-25T12:00:00Z')) })
  afterEach(() => { vi.useRealTimers() })

  it('checks every 5 s for at most 15 minutes', () => {
    expect(CHECKOUT_PAID_POLL_MS).toBe(5_000)
    expect(CHECKOUT_PAID_MAX_MS).toBe(15 * 60 * 1000)
  })

  it('does nothing until started', async () => {
    const checkPaid = vi.fn().mockResolvedValue(false)
    const w = createCheckoutPaidWatch({ checkPaid, onPaid: vi.fn() })
    w.checkNow()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(checkPaid).not.toHaveBeenCalled()
  })

  it('calls onPaid once and stops when the plan lands', async () => {
    const checkPaid = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true)
    const onPaid = vi.fn()
    const w = createCheckoutPaidWatch({ checkPaid, onPaid })
    w.start()
    await vi.advanceTimersByTimeAsync(CHECKOUT_PAID_POLL_MS * 5)
    expect(checkPaid).toHaveBeenCalledTimes(2)
    expect(onPaid).toHaveBeenCalledTimes(1)
    expect(w.isWatching()).toBe(false)
  })

  it('gives up after 15 minutes', async () => {
    const checkPaid = vi.fn().mockResolvedValue(false)
    const onPaid = vi.fn()
    const w = createCheckoutPaidWatch({ checkPaid, onPaid })
    w.start()
    await vi.advanceTimersByTimeAsync(CHECKOUT_PAID_MAX_MS + 60_000)
    const calls = checkPaid.mock.calls.length
    expect(calls).toBeLessThanOrEqual(CHECKOUT_PAID_MAX_MS / CHECKOUT_PAID_POLL_MS)
    expect(w.isWatching()).toBe(false)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(checkPaid.mock.calls.length).toBe(calls)
    expect(onPaid).not.toHaveBeenCalled()
  })

  it('stops on sign-out (null) and keeps going after an error', async () => {
    const checkPaid = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(null)
    const w = createCheckoutPaidWatch({ checkPaid, onPaid: vi.fn() })
    w.start()
    await vi.advanceTimersByTimeAsync(CHECKOUT_PAID_POLL_MS * 4)
    expect(checkPaid).toHaveBeenCalledTimes(2)
    expect(w.isWatching()).toBe(false)
  })

  it('checkNow checks straight away and stop() ends it', async () => {
    const checkPaid = vi.fn().mockResolvedValue(false)
    const w = createCheckoutPaidWatch({ checkPaid, onPaid: vi.fn() })
    w.start()
    w.checkNow()
    await vi.advanceTimersByTimeAsync(0)
    expect(checkPaid).toHaveBeenCalledTimes(1)
    w.stop()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(checkPaid).toHaveBeenCalledTimes(1)
  })
})

describe('planBecamePaid / planName', () => {
  it('is paid only when the tier moved to a paid plan', () => {
    expect(planBecamePaid('free', 'premium')).toBe(true)
    expect(planBecamePaid(null, 'pro')).toBe(true)
    expect(planBecamePaid('premium', 'pro')).toBe(true)
    expect(planBecamePaid('free', 'free')).toBe(false)
    expect(planBecamePaid('premium', 'premium')).toBe(false)
    expect(planBecamePaid('free', null)).toBe(false)
  })
  it('names the plan in player words', () => {
    expect(planName('premium')).toBe('Plus')
    expect(planName('pro')).toBe('Pro')
  })
})

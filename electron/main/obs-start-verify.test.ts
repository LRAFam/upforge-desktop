import { describe, expect, it, vi } from 'vitest'
import { resolveObsRecordVerifyMs, waitForObsRecordArmed } from './obs-start-verify'

describe('waitForObsRecordArmed', () => {
  it('keeps waiting when one status reply is lost, but not when OBS refuses', async () => {
    let calls = 0
    const sleep = async (): Promise<void> => {}
    await expect(waitForObsRecordArmed({
      getOutputActive: async () => { if (++calls === 1) throw new Error('OBS recording status timed out'); return true },
      timeoutMs: 1000, sleep,
    })).resolves.toEqual({ armed: true })
    await expect(waitForObsRecordArmed({ getOutputActive: async () => { throw new Error('Socket closed') }, timeoutMs: 1000, sleep }))
      .rejects.toThrow('Socket closed')
  })

  it('honours the deadline when the status request never settles', async () => {
    vi.useFakeTimers()
    try {
      const result = waitForObsRecordArmed({ getOutputActive: () => new Promise(() => {}), timeoutMs: 1000 })
      const settled = vi.fn()
      void result.then(settled)
      await vi.advanceTimersByTimeAsync(1000)
      expect(settled).toHaveBeenCalledWith({ armed: false, timedOut: true })
    } finally { vi.useRealTimers() }
  })

  it('returns armed when output becomes active', async () => {
    let n = 0
    const result = await waitForObsRecordArmed({
      getOutputActive: async () => (++n) >= 2,
      timeoutMs: 1000,
      intervalMs: 10,
      sleep: async () => {},
    })
    expect(result).toEqual({ armed: true })
  })

  it('defaults to 15000ms: a busy PC can take longer than 5s to arm the output', () => {
    // Error reports: OBS became active a few seconds after a 5s budget, so the start was
    // abandoned and the just-starting output was stopped (and could then hang in OBS).
    expect(resolveObsRecordVerifyMs({ envValue: '' })).toBe(15_000)
  })

  it('reads env override and clamps to 15000ms max', () => {
    expect(resolveObsRecordVerifyMs({ envValue: '12000' })).toBe(12000)
    expect(resolveObsRecordVerifyMs({ envValue: '99999' })).toBe(15000)
    expect(resolveObsRecordVerifyMs({ envValue: '100' })).toBe(1000)
  })

  it('falls back to settings when env is unset', () => {
    expect(resolveObsRecordVerifyMs({ envValue: '', settingsMs: 8000 })).toBe(8000)
    expect(resolveObsRecordVerifyMs({ settingsMs: 20000 })).toBe(15000)
  })

  it('prefers env over settings', () => {
    expect(resolveObsRecordVerifyMs({ envValue: '6000', settingsMs: 9000 })).toBe(6000)
  })

  it('times out when never active', async () => {
    let now = 0
    const result = await waitForObsRecordArmed({
      getOutputActive: async () => false,
      timeoutMs: 100,
      intervalMs: 50,
      now: () => now,
      sleep: async (ms) => { now += ms },
    })
    expect(result).toEqual({ armed: false, timedOut: true })
  })
})

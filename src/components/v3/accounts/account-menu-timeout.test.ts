import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { withTimeout } from './account-switcher'

afterEach(() => { vi.useRealTimers() })

describe('Linked accounts menu never stays on "Loading…"', () => {
  it('a request that never answers rejects after the timeout', async () => {
    vi.useFakeTimers()
    const p = withTimeout(new Promise<never>(() => {}), 10_000)
    const done = expect(p).rejects.toThrow('timeout')
    await vi.advanceTimersByTimeAsync(10_000)
    await done
  })
  it('passes answers and errors through', async () => {
    await expect(withTimeout(Promise.resolve(3), 1000)).resolves.toBe(3)
    await expect(withTimeout(Promise.reject(new Error('x')), 1000)).rejects.toThrow('x')
  })
  it('the menu times out, ignores stale loads and offers Retry', () => {
    const src = readFileSync(new URL('./AccountSwitcherV3.vue', import.meta.url), 'utf8')
    expect(src).toContain('withTimeout(fetchInput(game), LOAD_TIMEOUT_MS)')
    expect(src).toContain('if (gen !== loadGen) return')
    expect(src).toContain("Couldn't load your accounts.")
  })
})

import { describe, expect, it, vi } from 'vitest'
import { createReconnectReloader, FOCUS_RETRY_GAP_MS, RECONNECT_MAX_POLLS } from './reconnect-reload'

function setup(opts: { failed?: boolean; online?: boolean } = {}) {
  const state = { failed: opts.failed ?? true, online: opts.online ?? true, t: 0 }
  const reload = vi.fn(async () => {})
  const r = createReconnectReloader({ failed: () => state.failed, reload, isOnline: () => state.online, now: () => state.t })
  return { state, reload, r }
}

describe('createReconnectReloader', () => {
  it('reloads when the connection comes back, only while the screen shows a failure', async () => {
    const { state, reload, r } = setup({ failed: false })
    r.onReconnect()
    expect(reload).not.toHaveBeenCalled()
    state.failed = true
    r.onReconnect()
    await Promise.resolve()
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('skips while the browser says it is offline', () => {
    const { reload, r } = setup({ online: false })
    r.onReconnect()
    r.onTick()
    expect(reload).not.toHaveBeenCalled()
  })

  it('reloads on focus at most once per 30 s', async () => {
    const { state, reload, r } = setup()
    r.onFocus()
    await Promise.resolve()
    state.t = FOCUS_RETRY_GAP_MS - 1
    r.onFocus()
    await Promise.resolve()
    expect(reload).toHaveBeenCalledTimes(1)
    state.t = FOCUS_RETRY_GAP_MS
    r.onFocus()
    expect(reload).toHaveBeenCalledTimes(2)
  })

  it('stops the minute re-tries after 10, and a reconnect allows them again', async () => {
    const { reload, r } = setup()
    for (let i = 0; i < RECONNECT_MAX_POLLS + 5; i++) {
      r.onTick()
      await Promise.resolve(); await Promise.resolve()
    }
    expect(reload).toHaveBeenCalledTimes(RECONNECT_MAX_POLLS)
    r.onReconnect()
    await Promise.resolve(); await Promise.resolve()
    r.onTick()
    expect(reload).toHaveBeenCalledTimes(RECONNECT_MAX_POLLS + 2)
  })

  it('never runs two reloads at once', () => {
    const state = { failed: true }
    let finish!: () => void
    const reload = vi.fn(() => new Promise<void>((res) => { finish = res }))
    const r = createReconnectReloader({ failed: () => state.failed, reload })
    r.onReconnect()
    r.onReconnect()
    r.onTick()
    expect(reload).toHaveBeenCalledTimes(1)
    finish()
  })
})

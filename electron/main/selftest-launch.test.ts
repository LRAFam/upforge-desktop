import { describe, expect, it } from 'vitest'
import { parseSelftestRequest } from './selftest-request'
import {
  LAUNCH_SELFTEST_TIMEOUT_MS,
  evaluateLaunchSelftest,
  initialLaunchSelftestState,
  launchSelftestDone,
  type LaunchSelftestState,
} from './selftest-launch'

const state = (patch: Partial<LaunchSelftestState> = {}): LaunchSelftestState => ({ ...initialLaunchSelftestState(), ...patch })

describe('launch self-test switch', () => {
  it('needs both UPFORGE_SELFTEST=1 and --selftest=launch, so normal use can never trigger it', () => {
    expect(parseSelftestRequest(['UpForge.exe', '--selftest=launch'], { UPFORGE_SELFTEST: '1' })).toBe('launch')
    expect(parseSelftestRequest(['UpForge.exe', '--selftest=launch'], {})).toBeNull()
    expect(parseSelftestRequest(['UpForge.exe', '--selftest=launch'], { UPFORGE_SELFTEST: 'true' })).toBeNull()
    expect(parseSelftestRequest(['UpForge.exe', '--smoke-test'], { UPFORGE_SELFTEST: '1' })).toBeNull()
    expect(parseSelftestRequest(['UpForge.exe', '--hidden'], {})).toBeNull()
    expect(parseSelftestRequest(['UpForge.exe', 'upforge://selftest=launch'], { UPFORGE_SELFTEST: '1' })).toBeNull()
  })
})

describe('evaluateLaunchSelftest', () => {
  it('passes (exit 0) once the window loaded with no crash; console errors are only reported', () => {
    const r = evaluateLaunchSelftest(state({ loaded: true, consoleErrors: 2 }), 4200)
    expect(r).toEqual({ selftest: 'launch', ok: true, code: 0, loaded: true, consoleErrors: 2, ms: 4200 })
  })

  it('fails (exit 1) on a timeout', () => {
    const r = evaluateLaunchSelftest(state({ timedOut: true }), LAUNCH_SELFTEST_TIMEOUT_MS)
    expect(r.code).toBe(1)
    expect(r.error).toMatch(/did not finish loading within 90 s/)
  })

  it('fails on any crash even after the page loaded', () => {
    expect(evaluateLaunchSelftest(state({ loaded: true, mainError: 'TypeError: x' }), 1).error).toMatch(/main process error: TypeError/)
    expect(evaluateLaunchSelftest(state({ loaded: true, rendererGone: 'crashed' }), 1).error).toMatch(/renderer gone: crashed/)
    expect(evaluateLaunchSelftest(state({ preloadError: 'index.js: boom' }), 1).error).toMatch(/preload error/)
    expect(evaluateLaunchSelftest(state({ loadFailed: '-6 ERR_FILE_NOT_FOUND' }), 1).error).toMatch(/failed to load/)
    for (const s of [state({ loaded: true, mainError: 'x' }), state({ rendererGone: 'oom' })]) {
      expect(evaluateLaunchSelftest(s, 1)).toMatchObject({ ok: false, code: 1 })
    }
  })

  it('never passes without a load', () => {
    expect(evaluateLaunchSelftest(state(), 1)).toMatchObject({ ok: false, code: 1, error: 'main window did not load' })
  })
})

describe('launchSelftestDone', () => {
  it('waits for the settle time after load, stops at once on failure or timeout', () => {
    expect(launchSelftestDone(state(), false)).toBe(false)
    expect(launchSelftestDone(state({ loaded: true }), false)).toBe(false)
    expect(launchSelftestDone(state({ loaded: true }), true)).toBe(true)
    expect(launchSelftestDone(state({ rendererGone: 'crashed' }), false)).toBe(true)
    expect(launchSelftestDone(state({ timedOut: true }), false)).toBe(true)
  })
})

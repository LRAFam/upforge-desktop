import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { OBS_RECHECK_MAX_TRIES, OBS_RECHECK_MIN_GAP_MS, shouldRecheckObsOnReturn } from './obs-recheck-on-return'

const base = { onRecordingStep: true, hasError: true, checking: false, preview: false, tries: 0, lastAt: 0, now: 100_000 }

describe('shouldRecheckObsOnReturn', () => {
  it('re-checks on return while step 4 shows an OBS error', () => {
    expect(shouldRecheckObsOnReturn(base)).toBe(true)
  })
  it('waits 30 s between checks and stops after 10', () => {
    expect(OBS_RECHECK_MIN_GAP_MS).toBe(30_000)
    expect(OBS_RECHECK_MAX_TRIES).toBe(10)
    expect(shouldRecheckObsOnReturn({ ...base, lastAt: base.now - 29_999 })).toBe(false)
    expect(shouldRecheckObsOnReturn({ ...base, lastAt: base.now - 30_000 })).toBe(true)
    expect(shouldRecheckObsOnReturn({ ...base, tries: 10 })).toBe(false)
  })
  it('does nothing off step 4, without an error, mid-check or in preview', () => {
    expect(shouldRecheckObsOnReturn({ ...base, onRecordingStep: false })).toBe(false)
    expect(shouldRecheckObsOnReturn({ ...base, hasError: false })).toBe(false)
    expect(shouldRecheckObsOnReturn({ ...base, checking: true })).toBe(false)
    expect(shouldRecheckObsOnReturn({ ...base, preview: true })).toBe(false)
  })
  it('setup wires it to focus / visibility and the Get OBS link', () => {
    const view = readFileSync(new URL('../views/OnboardingView.vue', import.meta.url), 'utf8')
    expect(view).toContain("window.addEventListener('focus', recheckObsOnReturn)")
    expect(view).toMatch(/if \(!document\.hidden\) \{ void refreshMissionState\(\); recheckObsOnReturn\(\) \}/)
    expect(view).toContain('obsWaitingForInstall.value = true')
  })
})

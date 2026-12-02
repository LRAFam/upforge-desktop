import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createObsDisconnectReporter, OBS_DISCONNECT_REPORT_GRACE_MS } from './obs-disconnect-report'

type Outcome = 'lost' | 'recovered' | 'obs_closed'

function setup(outcome: { value: Outcome }) {
  const report = vi.fn()
  const reporter = createObsDisconnectReporter({
    outcome: () => outcome.value,
    report,
  })
  return { report, reporter }
}

describe('mid-match OBS disconnect report', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it('does not report at the moment of the disconnect', () => {
    const { report, reporter } = setup({ value: 'lost' })
    reporter.disconnected({ obs_close_code: 1006 })
    expect(report).not.toHaveBeenCalled()
  })

  it('reports once when the recording is still lost after the grace period', async () => {
    const { report, reporter } = setup({ value: 'lost' })
    reporter.disconnected({ obs_close_code: 1006 })
    reporter.disconnected({ obs_close_code: 1006 })
    await vi.advanceTimersByTimeAsync(OBS_DISCONNECT_REPORT_GRACE_MS)
    expect(report).toHaveBeenCalledTimes(1)
    expect(report).toHaveBeenCalledWith(
      { obs_close_code: 1006 },
      { unresolved_after_ms: OBS_DISCONNECT_REPORT_GRACE_MS },
    )
  })

  it('stays silent when UpForge reclaims the recording after reconnecting', async () => {
    const outcome = { value: 'lost' as Outcome }
    const { report, reporter } = setup(outcome)
    reporter.disconnected({})
    outcome.value = 'recovered'
    await vi.advanceTimersByTimeAsync(OBS_DISCONNECT_REPORT_GRACE_MS)
    expect(report).not.toHaveBeenCalled()
  })

  it('stays silent when the player closed OBS (process exit is a user action, not a fault)', async () => {
    const outcome = { value: 'lost' as Outcome }
    const { report, reporter } = setup(outcome)
    reporter.disconnected({ obs_close_code: 1001 })
    outcome.value = 'obs_closed'
    await vi.advanceTimersByTimeAsync(OBS_DISCONNECT_REPORT_GRACE_MS)
    expect(report).not.toHaveBeenCalled()
  })

  it('stays silent once the match stop has handled the recording', async () => {
    const { report, reporter } = setup({ value: 'lost' })
    reporter.disconnected({})
    reporter.resolved()
    await vi.advanceTimersByTimeAsync(OBS_DISCONNECT_REPORT_GRACE_MS)
    expect(report).not.toHaveBeenCalled()
  })

  it('keeps the diagnostics from the moment of the disconnect', async () => {
    const { report, reporter } = setup({ value: 'lost' })
    const diagnostics = { obs_close_code: 1006, output_bytes: 10 }
    reporter.disconnected(diagnostics)
    diagnostics.output_bytes = 99
    await vi.advanceTimersByTimeAsync(OBS_DISCONNECT_REPORT_GRACE_MS)
    expect(report).toHaveBeenCalledWith(expect.objectContaining({ output_bytes: 10 }), expect.anything())
  })
})

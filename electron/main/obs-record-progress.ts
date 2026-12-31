import { ActivationError } from './activation-error-codes'
import { withTimeout } from './promise-timeout'

/** One status reply may take this long before it counts as lost. */
export const STATUS_REPLY_MS = 3000
export const STATUS_TIMED_OUT = 'OBS recording status timed out'

/**
 * OBS answers late while a match loads, an encoder starts or a file closes. One lost reply says
 * nothing about the recording; a refused request or a closed socket does.
 */
export function isSlowStatusReply(err: unknown): boolean {
  return err instanceof Error && err.message === STATUS_TIMED_OUT
}

/** Ask for the status, repeating a lost request. Any other error is thrown straight away. */
export async function readStatusPatiently<T>(getStatus: () => Promise<T>, attempts = 3): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await withTimeout(getStatus(), STATUS_REPLY_MS, STATUS_TIMED_OUT)
    } catch (err) {
      if (attempt >= attempts || !isSlowStatusReply(err)) throw err
    }
  }
}

/** Status for a polling loop with its own deadline: null when this reply was lost and time remains. */
async function pollStatus<T>(getStatus: () => Promise<T>, deadline: number): Promise<T | null> {
  try {
    return await withTimeout(getStatus(), Math.max(0, Math.min(STATUS_REPLY_MS, deadline - Date.now())), STATUS_TIMED_OUT)
  } catch (err) {
    if (isSlowStatusReply(err) && Date.now() < deadline) return null
    throw err
  }
}

export interface RecordProgress {
  outputActive: boolean
  outputPaused?: boolean
  outputBytes: number
}

/** An active flag (or a running timer) does not prove that OBS is writing video. */
export async function waitForRecordingProgress(
  getStatus: () => Promise<RecordProgress>,
  timeoutMs = 15_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs
  let baseline: number | undefined
  while (Date.now() < deadline) {
    const status = await pollStatus(getStatus, deadline)
    if (!status) continue
    if (!status.outputActive) throw new Error('OBS recording is not active')
    if (Number.isFinite(status.outputBytes)) {
      if (!status.outputPaused && baseline !== undefined && status.outputBytes > baseline) return
      baseline ??= status.outputBytes
    }
    await new Promise((resolve) => setTimeout(resolve, 500))
  }
  throw new ActivationError('obs_recording_no_data', 'OBS recording bytes did not advance before the progress deadline.')
}

export interface WaitForStoppedOptions {
  /**
   * Repeat the stop request once if OBS is still active after `resendAfterMs`. OBS can
   * acknowledge StopRecord and keep the output running; a repeat usually stops it.
   */
  resendStop?: () => Promise<unknown>
  resendAfterMs?: number
  onSample?: (status: { outputActive: boolean; outputBytes?: number }) => void
}

/** StopRecord acknowledges a request; only a subsequent inactive status confirms completion. */
export async function waitForRecordingStopped(
  getStatus: () => Promise<{ outputActive: boolean; outputBytes?: number }>,
  timeoutMs = 15_000,
  options: WaitForStoppedOptions = {},
): Promise<void> {
  const startedAt = Date.now()
  const deadline = startedAt + timeoutMs
  let resent = false
  while (Date.now() < deadline) {
    const status = await pollStatus(getStatus, deadline)
    if (status) options.onSample?.(status)
    if (status?.outputActive === false) return
    if (!resent && options.resendStop && Date.now() - startedAt >= (options.resendAfterMs ?? 5_000)) {
      resent = true
      // The status poll decides the outcome; a failed or hung repeat must not end the wait.
      void options.resendStop().catch(() => undefined)
    }
    await new Promise((resolve) => setTimeout(resolve, 500))
  }
  throw new Error('OBS did not stop recording. Restart OBS before recording another match.')
}

/**
 * Evidence for "OBS stopped producing recording data".
 *
 * OBS's GetRecordStatus byte counter is the only progress signal OBS gives, and it can go
 * flat for two very different reasons: the encoder or the drive really stopped writing, or
 * the status counter itself went stale while the file kept growing. Sampling the file size on
 * disk alongside the counter tells the two apart, and a short trail of both around the stall
 * goes into the error report. Numbers only: no paths or settings.
 */

export interface OutputSample {
  /** Milliseconds since the progress watch started. */
  t_ms: number
  /** OBS GetRecordStatus outputBytes, or null when missing / the status call failed. */
  obs_bytes: number | null
  /** Size of the recording file on disk, or null when it cannot be read. */
  file_bytes: number | null
  output_active: boolean | null
  status_failed: boolean
}

/** About two minutes at the 10 s watch interval: covers the 60 s stall window and the lead-up. */
export const OUTPUT_TRAIL_MAX = 12

export class OutputBytesTrail {
  private readonly _samples: OutputSample[] = []

  constructor(private readonly _startedAt: number = Date.now()) {}

  push(sample: Omit<OutputSample, 't_ms'>, now: number = Date.now()): void {
    this._samples.push({ t_ms: Math.max(0, now - this._startedAt), ...sample })
    if (this._samples.length > OUTPUT_TRAIL_MAX) this._samples.splice(0, this._samples.length - OUTPUT_TRAIL_MAX)
  }

  list(): OutputSample[] {
    return this._samples.map(s => ({ ...s }))
  }
}

/**
 * Why a recording counts as stalled.
 * - drive_full: the save drive has no room left.
 * - output_inactive: OBS reports the recording output is no longer running.
 * - encoder_or_disk_stall: OBS's counter and the file on disk both stopped growing.
 * - status_unavailable: OBS stopped answering status requests and the file did not grow
 *   (or could not be read).
 * - unverified_stall: the counter is flat but the file could not be read, so a stale
 *   status cannot be ruled out.
 */
export type OutputStallKind =
  | 'drive_full'
  | 'output_inactive'
  | 'encoder_or_disk_stall'
  | 'status_unavailable'
  | 'unverified_stall'

export function classifyOutputStall(input: {
  driveFull: boolean
  outputActive: boolean | null
  statusFailed: boolean
  /** Current file size on disk (null = unknown). */
  fileBytes: number | null
}): OutputStallKind {
  if (input.driveFull) return 'drive_full'
  if (input.outputActive === false) return 'output_inactive'
  if (input.statusFailed) return 'status_unavailable'
  if (input.fileBytes === null) return 'unverified_stall'
  return 'encoder_or_disk_stall'
}

/** The file on disk grew since the last sample: real progress even if OBS's counter did not move. */
export function fileGrew(previous: number | null, current: number | null): boolean {
  return previous !== null && current !== null && current > previous
}

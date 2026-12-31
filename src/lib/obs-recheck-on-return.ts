/** Setup step 4: re-run the recording check by itself when the player comes back (e.g. from installing OBS). */
export const OBS_RECHECK_MIN_GAP_MS = 30_000
export const OBS_RECHECK_MAX_TRIES = 10

export function shouldRecheckObsOnReturn(s: {
  onRecordingStep: boolean
  hasError: boolean
  checking: boolean
  preview: boolean
  tries: number
  lastAt: number
  now: number
}): boolean {
  if (!s.onRecordingStep || !s.hasError || s.checking || s.preview) return false
  if (s.tries >= OBS_RECHECK_MAX_TRIES) return false
  return s.now - s.lastAt >= OBS_RECHECK_MIN_GAP_MS
}

/**
 * In-match capture health: a black or frozen capture used to be caught only by the onboarding
 * preview, so a whole match could record a black screen. A short while after a match recording
 * starts, UpForge samples a few frames of its gameplay scene, judges them here, and decides what
 * it can safely do about it while the recording keeps running.
 */
import type { CaptureFrameQuality } from './capture-frame-quality'

/** First check: late enough for loading screens to be over, early enough to save most of the match. */
export const CAPTURE_HEALTH_FIRST_CHECK_MS = 45_000
/** Gap between the frames of one check. A single dark frame (fade, death screen) is not a fault. */
export const CAPTURE_HEALTH_SAMPLE_GAP_MS = 3_000
export const CAPTURE_HEALTH_SAMPLES = 3
/** After switching capture method, look again this much later. */
export const CAPTURE_HEALTH_RECHECK_MS = 15_000

/** OBS window_capture method 2 = Windows Graphics Capture. */
export const WGC_WINDOW_CAPTURE_METHOD = 2

/** Mean luminance difference (0–255) under which two frames count as the same picture. */
export const FROZEN_MAX_DISTANCE = 0.75

const FINGERPRINT_COLS = 16
const FINGERPRINT_ROWS = 9

export type CaptureHealthVerdict = 'ok' | 'black' | 'frozen' | 'unknown'

export interface CaptureHealthSample {
  quality: CaptureFrameQuality
  fingerprint: number[]
}

/** Coarse picture of a BGRA frame: mean luminance of each cell in a 16×9 grid. */
export function frameFingerprint(bitmap: Uint8Array, width: number, height: number): number[] {
  const cells = FINGERPRINT_COLS * FINGERPRINT_ROWS
  if (width <= 0 || height <= 0 || bitmap.length < width * height * 4) return new Array<number>(cells).fill(0)
  const sums = new Array<number>(cells).fill(0)
  const counts = new Array<number>(cells).fill(0)
  const stride = Math.max(1, Math.floor(Math.sqrt((width * height) / 12_000)))
  for (let y = 0; y < height; y += stride) {
    const row = Math.min(FINGERPRINT_ROWS - 1, Math.floor((y * FINGERPRINT_ROWS) / height))
    for (let x = 0; x < width; x += stride) {
      const col = Math.min(FINGERPRINT_COLS - 1, Math.floor((x * FINGERPRINT_COLS) / width))
      const offset = (y * width + x) * 4
      const luminance = ((bitmap[offset + 2] ?? 0) * 0.2126) + ((bitmap[offset + 1] ?? 0) * 0.7152) + ((bitmap[offset] ?? 0) * 0.0722)
      const cell = row * FINGERPRINT_COLS + col
      sums[cell]! += luminance
      counts[cell]!++
    }
  }
  return sums.map((sum, i) => (counts[i] ? sum / counts[i]! : 0))
}

/** Mean absolute difference between two fingerprints; Infinity when they cannot be compared. */
export function fingerprintDistance(a: readonly number[], b: readonly number[]): number {
  if (a.length === 0 || a.length !== b.length) return Infinity
  let total = 0
  for (let i = 0; i < a.length; i++) total += Math.abs(a[i]! - b[i]!)
  return total / a.length
}

/**
 * Judge one check. Only a consistent picture counts: every frame black/flat is "black", every
 * frame identical is "frozen". Anything missing or mixed is "unknown" and leaves capture alone.
 */
export function judgeCaptureHealth(samples: ReadonlyArray<CaptureHealthSample | null>): CaptureHealthVerdict {
  if (samples.length < 2 || samples.some((s) => s === null)) return 'unknown'
  const frames = samples as CaptureHealthSample[]
  if (frames.some((s) => s.quality.reason === 'empty_image')) return 'unknown'
  const bad = frames.filter((s) => !s.quality.verified).length
  if (bad === frames.length) return 'black'
  if (bad > 0) return 'unknown'
  for (let i = 1; i < frames.length; i++) {
    if (fingerprintDistance(frames[i - 1]!.fingerprint, frames[i]!.fingerprint) >= FROZEN_MAX_DISTANCE) return 'ok'
  }
  return 'frozen'
}

export interface CaptureInputInfo {
  platform: NodeJS.Platform
  /** OBS input kind of the UpForge capture source, e.g. game_capture or window_capture. */
  inputKind: string | null
  /** window_capture method, when known. */
  method: number | null
}

/**
 * - `switch_to_wgc`: window capture on another method → change the method in place (same source,
 *   no remove/recreate, so the running recording is not touched).
 * - `use_wgc_next_match`: game capture → changing the source kind needs a remove/recreate, which
 *   UpForge never does mid-recording; use window capture (WGC) from the next match instead.
 * - `warn`: nothing safe left to change; tell the player.
 * - `notify`: the automatic fix is off (setting `obsAutoCaptureFix`, default off): tell the
 *   player what to check and change nothing in OBS.
 */
export type CaptureHealthAction = 'none' | 'switch_to_wgc' | 'use_wgc_next_match' | 'warn' | 'notify'

export function decideCaptureHealthAction(
  verdict: CaptureHealthVerdict,
  input: CaptureInputInfo,
  opts: { alreadySwitched: boolean; autoFix?: boolean },
): CaptureHealthAction {
  if (verdict === 'ok' || verdict === 'unknown') return 'none'
  // Detection + notice only unless the player turned the automatic switch on.
  if (opts.autoFix !== true) return 'notify'
  if (input.platform !== 'win32' || opts.alreadySwitched) return 'warn'
  if (input.inputKind === 'window_capture' && input.method !== WGC_WINDOW_CAPTURE_METHOD) return 'switch_to_wgc'
  if (input.inputKind === 'game_capture') return 'use_wgc_next_match'
  return 'warn'
}

/** Plain words for the player. */
export function captureHealthMessage(
  verdict: 'black' | 'frozen',
  action: Exclude<CaptureHealthAction, 'none'>,
  gameLabel: string,
): string {
  const looks = verdict === 'black' ? 'black' : 'frozen'
  switch (action) {
    case 'switch_to_wgc':
      return `Your ${gameLabel} recording looked ${looks}, so UpForge switched OBS to another way of capturing the game. Recording carries on.`
    case 'use_wgc_next_match':
      return `Your ${gameLabel} recording looks ${looks}. UpForge will capture the game another way from your next match. Keep the game in focus, not minimised, for the rest of this one.`
    case 'notify':
      return `Your ${gameLabel} recording looks ${looks}. Open OBS and check the UpForge scene shows your game, and keep the game in focus, not minimised.`
    case 'warn':
      return `Your ${gameLabel} recording still looks ${looks}. Open OBS and check the UpForge scene shows your game, and keep the game in focus, not minimised.`
  }
}

/**
 * Clip length ("last 30 / 60 / 90 s") shared by the main process and Settings.
 *
 * The same number drives:
 * - the OBS replay buffer length (clips-only sessions save the last N seconds), and
 * - the hotkey clip cut from a full-match recording (N - 5 s before the press, 5 s after).
 *
 * Quick choices go to 90 s; the cap is 120 s, the same as the Advanced slider before, so no
 * saved value changes. OBS keeps the replay buffer in memory, so memory grows with length ×
 * bitrate (120 s at 10 Mbps ≈ 150 MB; 90 s ≈ 113 MB). OBS's own default memory cap is 512 MB,
 * so this stays well inside it at every UpForge preset. Each saved clip file is the same size.
 */
export const CLIP_LENGTH_CHOICES = [30, 60, 90] as const
export const DEFAULT_CLIP_LENGTH_SECONDS = 30
export const MIN_CLIP_LENGTH_SECONDS = 10
export const MAX_CLIP_LENGTH_SECONDS = 120
/** Hotkey clips cut from a full recording keep this much after the press. */
export const CLIP_AFTER_PRESS_SECONDS = 5

/** Any saved or typed value → a whole number of seconds inside [10, 120]; junk → 30. */
export function normalizeClipLengthSeconds(value: unknown): number {
  const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : Number.NaN
  if (!Number.isFinite(n)) return DEFAULT_CLIP_LENGTH_SECONDS
  return Math.min(MAX_CLIP_LENGTH_SECONDS, Math.max(MIN_CLIP_LENGTH_SECONDS, Math.round(n)))
}

/** Where a hotkey clip sits in a full-match recording: (length - 5) s before the press, 5 s after. */
export function hotkeyClipWindow(pressOffsetMs: number, lengthSeconds: unknown): { startMs: number; durationMs: number } {
  const durationMs = normalizeClipLengthSeconds(lengthSeconds) * 1000
  const startMs = Math.max(0, pressOffsetMs - (durationMs - CLIP_AFTER_PRESS_SECONDS * 1000))
  return { startMs, durationMs }
}

/** Rough replay-buffer memory in MB for a length and bitrate (for the Settings hint). */
export function replayBufferMemoryMb(lengthSeconds: unknown, bitrateMbps: number): number {
  const seconds = normalizeClipLengthSeconds(lengthSeconds)
  const mbps = Number.isFinite(bitrateMbps) && bitrateMbps > 0 ? bitrateMbps : 5
  return Math.round((seconds * mbps) / 8)
}

/**
 * Opt-in "clips in other modes": a queue the player does not record in full (Deathmatch, Wingman…)
 * still gets a clips-only session (replay buffer, no full video). Warm-up modes (the Range) never do.
 */
export function clipsOnlyForSkippedMode(opts: {
  clipsInOtherModes: boolean | undefined
  isWarmup: boolean
}): boolean {
  return opts.clipsInOtherModes === true && !opts.isWarmup
}

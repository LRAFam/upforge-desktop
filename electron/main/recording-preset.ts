/**
 * Recording presets — coaching (default, every player) vs creator (Pro).
 * Upload compression always targets UPLOAD_COMPRESSION_PRESET for AI analysis cost.
 *
 * Coaching records 1080p30. Creator adds 1080p60 (default) or 720p30.
 * Both always sync canvas/fps into OBS, never above the player's screen size.
 *
 * OBS records at a quality level (Simple Output "Small" = CQP/CRF), not at a bitrate.
 * `bitrate` is the typical size OBS writes at that quality — used for disk estimates
 * and by the legacy FFmpeg recorder only. Never show it to players as a setting.
 */

/** Creator preset — Pro subscription required. */
export type RecordingPresetId = 'coaching' | 'creator'

export type RecordingQuality = '720p' | '1080p'

export interface RecordingPresetValues {
  quality: RecordingQuality
  /** Typical Mbps written at this quality (disk estimates only — OBS ignores it). */
  bitrate: number
  fps: 24 | 30 | 60
  /** When false, UpForge does not override OBS canvas resolution/fps. */
  manageObsVideo: boolean
  label: string
}

/** OBS quality level UpForge records at (Simple Output "Small"). */
export const RECORDING_QUALITY_LEVEL_LABEL = 'High quality, medium file size'

export const COACHING_RECORDING: RecordingPresetValues = {
  quality: '1080p',
  bitrate: 12,
  fps: 30,
  manageObsVideo: true,
  label: '1080p · 30 fps',
}

export const CREATOR_RECORDING_1080: RecordingPresetValues = {
  quality: '1080p',
  bitrate: 18,
  fps: 60,
  manageObsVideo: true,
  label: '1080p · 60 fps',
}

export const CREATOR_RECORDING_720: RecordingPresetValues = {
  quality: '720p',
  bitrate: 6,
  fps: 30,
  manageObsVideo: true,
  label: '720p · 30 fps',
}

/** Lighter recording any player can pick for slower PCs (same numbers as Creator 720p). */
export const LIGHT_RECORDING: RecordingPresetValues = { ...CREATOR_RECORDING_720 }

/** @deprecated use CREATOR_RECORDING_1080 */
export const CREATOR_RECORDING = CREATOR_RECORDING_1080

/**
 * Preset used when re-encoding oversized files for upload (FFmpeg, real bitrate).
 * Stays 720p so AI analysis cost does not change with local recording quality.
 */
export const UPLOAD_COMPRESSION_PRESET: RecordingPresetValues = {
  quality: '720p',
  bitrate: 5,
  fps: 30,
  manageObsVideo: true,
  label: '720p · 5 Mbps · 30 fps',
}

/** @deprecated use COACHING_RECORDING */
export const RECORDING_PRESET = COACHING_RECORDING

/** @deprecated use COACHING_RECORDING.label */
export const RECORDING_PRESET_LABEL = COACHING_RECORDING.label

export function getRecordingPresetValues(preset: RecordingPresetId): RecordingPresetValues {
  return preset === 'creator' ? CREATOR_RECORDING_1080 : COACHING_RECORDING
}

/**
 * Resolve effective recording output from preset + optional Creator quality.
 * Free / non-Pro get Coaching: 1080p30, or 720p30 when they turned on lighter recording.
 * The old 720p default is not a choice, so a saved coaching '720p' alone moves to 1080p30.
 * Creator 720p keeps the player's own choice.
 */
export function resolveRecordingOutput(opts: {
  recordingPreset?: RecordingPresetId | string | null
  recordingQuality?: RecordingQuality | string | null
  allowCreator?: boolean
  /** Player chose lighter recording (720p30) for a slower PC. */
  lightRecording?: boolean | null
}): RecordingPresetValues & { recordingPreset: RecordingPresetId } {
  const allowCreator = opts.allowCreator !== false
  const wantsCreator = opts.recordingPreset === 'creator' && allowCreator
  if (!wantsCreator) {
    return { recordingPreset: 'coaching', ...(opts.lightRecording === true ? LIGHT_RECORDING : COACHING_RECORDING) }
  }
  if (opts.recordingQuality === '720p') {
    return { recordingPreset: 'creator', ...CREATOR_RECORDING_720 }
  }
  return { recordingPreset: 'creator', ...CREATOR_RECORDING_1080 }
}

/** Player-facing label: resolution and frame rate only (no bitrate — OBS records by quality). */
export function formatRecordingLabel(quality: string, fps: number): string {
  return `${quality} · ${fps} fps`
}

/** Typical MB written per minute at a preset's typical bitrate. */
export function typicalMbPerMinute(bitrateMbps = COACHING_RECORDING.bitrate): number {
  return (bitrateMbps * 60) / 8
}

/** Typical match file size in GB at a given typical bitrate. */
export function expectedMatchSizeGb(durationMinutes: number, bitrateMbps = COACHING_RECORDING.bitrate): number {
  const seconds = durationMinutes * 60
  return (bitrateMbps * seconds) / 8 / 1024
}

export interface CanvasSize {
  cx: number
  cy: number
}

const PRESET_CANVAS: Record<RecordingQuality, CanvasSize> = {
  '1080p': { cx: 1920, cy: 1080 },
  '720p': { cx: 1280, cy: 720 },
}

function evenFloor(n: number): number {
  return Math.max(2, Math.floor(n / 2) * 2)
}

/**
 * OBS canvas for a quality, never larger than the player's screen (no upscaling).
 * A 1366x768 screen records at 1364x768; 1440p and ultrawide screens record at the preset size.
 * Unknown screen size → preset size.
 */
export function recordingCanvasFor(
  quality: RecordingQuality,
  display?: { width: number; height: number } | null,
): CanvasSize {
  const target = PRESET_CANVAS[quality] ?? PRESET_CANVAS['1080p']
  if (!display || !(display.width > 0) || !(display.height > 0)) return { ...target }
  const scale = Math.min(1, display.width / target.cx, display.height / target.cy)
  if (scale >= 1) return { ...target }
  return { cx: evenFloor(target.cx * scale), cy: evenFloor(target.cy * scale) }
}

/** Safety cap for uploads after compression; normal matches stay well under this. */
export const MAX_RECORDING_FILE_BYTES = Math.round(2.5 * 1024 * 1024 * 1024)

export const MAX_RECORDING_FILE_GB = MAX_RECORDING_FILE_BYTES / (1024 * 1024 * 1024)

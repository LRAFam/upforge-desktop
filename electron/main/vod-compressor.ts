import { backgroundWork, BackgroundWorkCancelledError } from './background-work'
/**
 * Re-encode oversized OBS recordings to the coaching preset before upload.
 * OBS profile parameters often do not apply (especially Advanced Output mode).
 */

import { spawn } from 'child_process'
import { dirname, join, basename } from 'path'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'fs'
import { is } from '@electron-toolkit/utils'
import log from 'electron-log'
import { UPLOAD_COMPRESSION_PRESET } from './recording-preset'
import { registerVodCompressionProc } from './match-priority-guard'
import { FfmpegProgressParser } from './ffmpeg-progress'
import { redactSensitiveString } from './error-redaction'
import { detectHardwareEncoders, type HardwareEncoderFamily } from './obs-encoder-select'

const IS_WIN = process.platform === 'win32'

function ffmpegBin(): string {
  if (is.dev) return IS_WIN ? 'ffmpeg.exe' : 'ffmpeg'
  return join(process.resourcesPath, 'ffmpeg', IS_WIN ? 'ffmpeg.exe' : 'ffmpeg')
}

export function compressedPathFor(sourcePath: string): string {
  const dir = dirname(sourcePath)
  const base = basename(sourcePath)
  const stem = base.replace(/\.(mp4|mkv|webm|mov|m4v|flv)$/i, '')
  return join(dir, `${stem}_upforge.mp4`)
}

/** Inverse of compressedPathFor — null if not an UpForge-compressed export. */
export function sourcePathForCompressed(compressedPath: string): string | null {
  const stem = basename(compressedPath, '.mp4')
  if (!stem.endsWith('_upforge')) return null
  const base = stem.slice(0, -'_upforge'.length)
  const dir = dirname(compressedPath)
  for (const ext of ['.mkv', '.mp4', '.webm', '.mov', '.m4v']) {
    const candidate = join(dir, `${base}${ext}`)
    if (existsSync(candidate)) return candidate
  }
  return join(dir, `${base}.mp4`)
}

/**
 * FFmpeg writes here (forced `-f mp4`); the file is promoted to the real sibling only after a
 * clean exit. The non-video extension keeps recording scans from ever picking it up.
 * `runId` makes each run's file its own, so two runs can never rename the same partial.
 */
export function partialPathFor(outputPath: string, runId?: string): string {
  return runId ? `${outputPath}.${runId}.partial` : `${outputPath}.partial`
}

let partialRunSeq = 0
function nextPartialRunId(): string {
  partialRunSeq = (partialRunSeq + 1) % 1_000_000
  return `${process.pid}-${Date.now().toString(36)}-${partialRunSeq}`
}

/**
 * One preparation at a time per key (normalised path). A second save of the same recording
 * waits for the first, then reuses its verified output instead of writing the same file.
 */
const prepareLocks = new Map<string, Promise<unknown>>()
function lockKey(kind: string, p: string): string {
  const norm = p.replace(/\\/g, '/')
  return `${kind}:${IS_WIN ? norm.toLowerCase() : norm}`
}
export async function withPrepareLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const previous = prepareLocks.get(key)
  let release!: () => void
  const mine = new Promise<void>(r => { release = r })
  const chained = (previous ?? Promise.resolve()).catch(() => {}).then(() => mine)
  prepareLocks.set(key, chained)
  try {
    if (previous) await previous.catch(() => {})
    return await fn()
  } finally {
    release()
    if (prepareLocks.get(key) === chained) prepareLocks.delete(key)
  }
}

/** True while a preparation for this recording is running or queued (tests / diagnostics). */
export function isPreparingRecording(sourcePath: string): boolean {
  return prepareLocks.has(lockKey('src', sourcePath))
}

/** Sidecar proving that a prepared sibling was fully written from the current source. */
export function preparedMarkerPathFor(outputPath: string): string {
  return `${outputPath}.done`
}

interface PreparedMarker { sourceSize: number; sourceMtimeMs: number; outputSize: number }

function removeQuietly(p: string): void {
  if (existsSync(p)) {
    try { unlinkSync(p) } catch { /* ignore */ }
  }
}

/** Promote a finished FFmpeg output and record which source it was made from. */
function promotePreparedOutput(sourcePath: string, partialPath: string, outputPath: string): number {
  const outputSize = statSync(partialPath).size
  if (outputSize <= 0) throw new Error('Prepared video is empty')
  renameSync(partialPath, outputPath)
  const src = statSync(sourcePath)
  const marker: PreparedMarker = { sourceSize: src.size, sourceMtimeMs: src.mtimeMs, outputSize }
  writeFileSync(preparedMarkerPathFor(outputPath), JSON.stringify(marker))
  return outputSize
}

/**
 * True only when `sibling` was promoted after a clean FFmpeg exit from this exact source.
 * Partial, interrupted, zero-byte or pre-marker siblings are never trusted.
 */
export function isVerifiedPreparedSibling(sourcePath: string, sibling: string): boolean {
  try {
    const marker = JSON.parse(readFileSync(preparedMarkerPathFor(sibling), 'utf8')) as PreparedMarker
    const src = statSync(sourcePath)
    const out = statSync(sibling)
    return out.isFile()
      && out.size > 0
      && out.size === marker.outputSize
      && src.size === marker.sourceSize
      && Math.abs(src.mtimeMs - marker.sourceMtimeMs) < 1
  } catch {
    return false
  }
}

/** An `_upforge.mp4` written by {@link compressedPathFor}: already prepared for upload. */
export function isPreparedUploadPath(filePath: string): boolean {
  return /_upforge\.mp4$/i.test(filePath.replace(/\\/g, '/'))
}

/** Remove any output, in-progress output and completion marker for `outputPath`. */
function clearPreparedOutput(outputPath: string): void {
  removeQuietly(outputPath)
  removeQuietly(partialPathFor(outputPath))
  removeQuietly(preparedMarkerPathFor(outputPath))
  // Per-run partials left by a crash. Callers hold the output lock, so none of these is live.
  const prefix = `${basename(outputPath)}.`
  try {
    for (const name of readdirSync(dirname(outputPath))) {
      if (name.startsWith(prefix) && name.endsWith('.partial')) removeQuietly(join(dirname(outputPath), name))
    }
  } catch { /* folder gone or unreadable */ }
}

/** Raw + compressed paths for the same match recording. */
export function recordingPathVariants(filePath: string): string[] {
  const variants = new Set<string>([filePath])
  variants.add(compressedPathFor(filePath))
  const source = sourcePathForCompressed(filePath)
  if (source) variants.add(source)
  return [...variants]
}

/** Archive / cloud-save — compress only when clearly oversized. */
export const COMPRESS_IF_LARGER_THAN_BYTES = Math.round(1.5 * 1024 * 1024 * 1024)

/** Analysis upload — re-encode sooner; smaller files beat slow home uplink. */
export const ANALYSIS_COMPRESS_IF_LARGER_THAN_BYTES = Math.round(0.4 * 1024 * 1024 * 1024)

export function shouldCompressVod(sizeBytes: number, forAnalysis = false): boolean {
  const threshold = forAnalysis ? ANALYSIS_COMPRESS_IF_LARGER_THAN_BYTES : COMPRESS_IF_LARGER_THAN_BYTES
  return sizeBytes > threshold
}

/** OBS often records `.mkv` — S3 keys are `.mp4`, so transcode before cloud upload. */
export function needsTranscodeForCloudUpload(sourcePath: string): boolean {
  const normalized = sourcePath.replace(/\\/g, '/')
  return !/\.(mp4|webm|m4v|mov)$/i.test(normalized)
}

/** Which part of preparing a recording failed. */
export type PrepareStage = 'source_check' | 'probe' | 'remux' | 'transcode' | 'promote'

/** How one FFmpeg run (or the promote step after it) ended. Numbers and codes only, no paths. */
export interface PrepareAttempt {
  stage: 'remux' | 'transcode' | 'promote'
  encoder: string | null
  exit_code: number | null
  signal: string | null
  /** Node error code (ENOENT, ENOSPC, EPERM …) when FFmpeg could not run or the file step failed. */
  error_code: string | null
  timed_out: boolean
}

export interface CompressVodResult {
  ok: boolean
  outputPath: string
  outputSizeBytes: number
  error?: string
  /** Every failed run, oldest first (one per encoder tried). */
  attempts?: PrepareAttempt[]
}

/** FFmpeg's own result, kept apart from the message so reports do not parse text. */
export class FfmpegRunError extends Error {
  constructor(
    message: string,
    readonly result: { exit_code: number | null; signal: string | null; error_code: string | null; timed_out: boolean },
  ) {
    super(message)
    this.name = 'FfmpegRunError'
  }
}

function errorCodeOf(err: unknown): string | null {
  const code = (err as { code?: unknown } | null)?.code
  return typeof code === 'string' && /^[A-Z0-9_]{2,32}$/.test(code) ? code : null
}

function attemptFromError(stage: PrepareAttempt['stage'], encoder: string | null, err: unknown): PrepareAttempt {
  if (err instanceof FfmpegRunError) return { stage, encoder, ...err.result }
  // Anything thrown after FFmpeg exited cleanly is the promote (rename / size check) step.
  return { stage: 'promote', encoder, exit_code: 0, signal: null, error_code: errorCodeOf(err), timed_out: false }
}

export interface RecordingPreparationContext {
  prepareStage: PrepareStage
  attempts?: readonly PrepareAttempt[]
  /** Replace the generic "could not prepare" text (e.g. the incomplete-recording message). */
  message?: string
  /** Replace the reason guessed from the FFmpeg text. */
  reason?: string
}

export interface RecordingPreparationDiagnostics {
  stage: 'prepare'
  reason: string
  detail: string
  /** The part of preparation that failed; null when the caller did not say. */
  prepare_stage: PrepareStage | null
  /** Result of the last FFmpeg run, or null when FFmpeg never ran. */
  ffmpeg: Omit<PrepareAttempt, 'stage'> | null
  attempts: PrepareAttempt[]
  /** The original recording is still on disk after the failure. */
  source_kept: boolean | null
}

export class RecordingPreparationError extends Error {
  readonly diagnostics: RecordingPreparationDiagnostics

  constructor(detail: string, recordingPaths: readonly string[], context?: RecordingPreparationContext) {
    const [reason, recovery] = /ENOENT|ffmpeg.*not found/i.test(detail)
      ? ['missing_tool', 'The video tool is missing. Please reinstall UpForge, then try again.']
      : /ENOSPC|no space left/i.test(detail)
        ? ['disk_full', 'Free up disk space on the recording drive, then try again.']
        : /EACCES|EPERM|permission denied/i.test(detail)
          ? ['permission', 'Check write permission for your recording folder, then try again.']
          : /EBUSY|resource busy or locked/i.test(detail)
            ? ['file_busy', 'The video file was still in use. Wait a minute, then try again.']
            : /timed out|timeout/i.test(detail)
              ? ['timeout', 'Video preparation timed out. Please try again when your PC is less busy.']
              : ['encoder', 'The video could not be converted. Please try again, and restart UpForge if it keeps failing.']
    // Recordings may live on external disks or NAS shares, outside standard user
    // directories. Remove known input/output paths before attaching FFmpeg output.
    let safeDetail = detail
    const paths = new Set<string>()
    for (const recordingPath of recordingPaths) {
      const normalized = recordingPath.replace(/\\/g, '/')
      const folder = normalized.slice(0, normalized.lastIndexOf('/'))
      paths.add(recordingPath)
      paths.add(normalized)
      paths.add(normalized.replace(/\//g, '\\'))
      if (folder.length > 3) {
        paths.add(folder)
        paths.add(folder.replace(/\//g, '\\'))
      }
    }
    for (const knownPath of [...paths].sort((a, b) => b.length - a.length)) {
      if (!knownPath) continue
      const escaped = knownPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      safeDetail = safeDetail.replace(new RegExp(escaped, /^[A-Za-z]:|^[/\\]{2}/.test(knownPath) ? 'gi' : 'g'), '[redacted-path]')
    }
    safeDetail = redactSensitiveString(safeDetail).slice(-1000)
    super(context?.message ?? `Could not prepare recording for upload. ${recovery} Your original recording is still saved.`, { cause: new Error(safeDetail) })
    this.name = 'RecordingPreparationError'
    const attempts = (context?.attempts ?? []).slice(-6).map(a => ({ ...a }))
    const last = attempts.at(-1)
    const sourcePath = recordingPaths[0]
    let sourceKept: boolean | null = null
    if (sourcePath) {
      try { sourceKept = existsSync(sourcePath) } catch { sourceKept = null }
    }
    this.diagnostics = {
      stage: 'prepare',
      reason: context?.reason ?? reason,
      detail: safeDetail,
      prepare_stage: context?.prepareStage ?? null,
      ffmpeg: last ? { encoder: last.encoder, exit_code: last.exit_code, signal: last.signal, error_code: last.error_code, timed_out: last.timed_out } : null,
      attempts,
      source_kept: sourceKept,
    }
  }
}

const INCOMPLETE_RECORDING_MESSAGE = 'Recording file is incomplete — OBS may have stopped before the file finished saving.'

/** The prepared copy must never land on (and so replace) the original recording. */
function overwritesSource(sourcePath: string, outputPath: string): boolean {
  const norm = (p: string) => p.replace(/\\/g, '/').toLowerCase()
  return norm(sourcePath) === norm(outputPath)
}

export interface ResolveUploadVideoPathOptions {
  /** Re-encode to coaching preset above {@link ANALYSIS_COMPRESS_IF_LARGER_THAN_BYTES}. */
  forAnalysis?: boolean
  /** Reports progress while FFmpeg prepares the recording. */
  onProgress?: (percent: number) => void
}

/** What a cloud save will do before uploading, so the player can confirm size and steps first. */
export interface UploadPreparationPlan {
  sizeBytes: number
  /** none = upload as is (or a verified prepared copy); remux = quick container change; compress = re-encode. */
  step: 'none' | 'remux' | 'compress'
  /** Size that will be uploaded when known now (no preparation, or a prepared copy exists). */
  uploadBytes: number | null
}

export function planUploadPreparation(sourcePath: string, forAnalysis = false): UploadPreparationPlan | null {
  let sizeBytes: number
  try { sizeBytes = statSync(sourcePath).size } catch { return null }
  const mustTranscode = needsTranscodeForCloudUpload(sourcePath)
  if (!mustTranscode && isPreparedUploadPath(sourcePath)) return { sizeBytes, step: 'none', uploadBytes: sizeBytes }
  const sibling = compressedPathFor(sourcePath)
  if (sibling !== sourcePath && isVerifiedPreparedSibling(sourcePath, sibling)) {
    try {
      const siblingSize = statSync(sibling).size
      if (siblingSize < sizeBytes) return { sizeBytes, step: 'none', uploadBytes: siblingSize }
      if (!mustTranscode) return { sizeBytes, step: 'none', uploadBytes: sizeBytes }
    } catch { /* fall through */ }
  }
  const compress = shouldCompressVod(sizeBytes, forAnalysis)
  if (!compress && !mustTranscode) return { sizeBytes, step: 'none', uploadBytes: sizeBytes }
  return { sizeBytes, step: compress ? 'compress' : 'remux', uploadBytes: null }
}

/**
 * FFmpeg H.264 encoders to try, fastest first. On Windows only the GPU vendors this PC has are
 * tried (an NVIDIA PC skips AMF and Quick Sync, which fail there after minutes of probing).
 * `available` null = detection failed: try every vendor, as before.
 */
export function ffmpegEncoderOrder(
  available: readonly HardwareEncoderFamily[] | null,
  platform: NodeJS.Platform = process.platform,
): string[] {
  if (platform === 'darwin') return ['h264_videotoolbox']
  if (platform !== 'win32') return ['libx264']
  const byFamily: Array<[HardwareEncoderFamily, string]> = [['nvenc', 'h264_nvenc'], ['amd', 'h264_amf'], ['qsv', 'h264_qsv']]
  const hw = byFamily.filter(([family]) => available == null || available.includes(family)).map(([, enc]) => enc)
  return [...hw, 'libx264']
}

let hardwareEncoders: Promise<HardwareEncoderFamily[] | null> | null = null
function detectedHardwareEncoders(): Promise<HardwareEncoderFamily[] | null> {
  hardwareEncoders ??= detectHardwareEncoders()
    .then(d => (d ? d.available : null))
    .catch(() => null)
  return hardwareEncoders
}

/**
 * The file to upload for `sourcePath`, preparing (remux / compress) it first when needed.
 * Runs one at a time per recording: a duplicate save waits and then reuses the first result.
 */
export function resolveUploadVideoPath(
  sourcePath: string,
  onCompressStart?: (sizeGB: string) => void,
  options?: ResolveUploadVideoPathOptions,
): Promise<{ path: string; sizeBytes: number; compressed: boolean }> {
  return withPrepareLock(lockKey('src', sourcePath), () => resolveUploadVideoPathUnlocked(sourcePath, onCompressStart, options))
}

async function resolveUploadVideoPathUnlocked(
  sourcePath: string,
  onCompressStart?: (sizeGB: string) => void,
  options?: ResolveUploadVideoPathOptions,
): Promise<{ path: string; sizeBytes: number; compressed: boolean }> {
  const forAnalysis = options?.forAnalysis === true
  if (!existsSync(sourcePath)) {
    throw new RecordingPreparationError('source recording not found', [sourcePath], {
      prepareStage: 'source_check', reason: 'missing_source', message: `Recording file not found: ${sourcePath}`,
    })
  }

  const sizeBytes = statSync(sourcePath).size
  const mustTranscode = needsTranscodeForCloudUpload(sourcePath)

  // Already an UpForge-prepared MP4 (a retry after the recording path moved to it). Upload it as
  // is: preparing it again gives a file of a different size, which an interrupted upload of the
  // same recording can no longer resume (the server rejects it as `recording_size_changed`).
  if (!mustTranscode && isPreparedUploadPath(sourcePath)) {
    return { path: sourcePath, sizeBytes, compressed: false }
  }

  const sibling = compressedPathFor(sourcePath)
  if (existsSync(sibling) && sibling !== sourcePath) {
    const siblingSize = statSync(sibling).size
    if (isVerifiedPreparedSibling(sourcePath, sibling)) {
      if (siblingSize < sizeBytes) return { path: sibling, sizeBytes: siblingSize, compressed: true }
      // Compressing this source did not make it smaller: the original is the upload. Doing it
      // again would only change the size between retries.
      if (!mustTranscode) return { path: sourcePath, sizeBytes, compressed: false }
    }
  }

  if (!shouldCompressVod(sizeBytes, forAnalysis) && !mustTranscode) {
    return { path: sourcePath, sizeBytes, compressed: false }
  }

  // MKV/MOV → MP4 via stream copy when codecs are already browser/S3 compatible (seconds, not minutes).
  const attempts: PrepareAttempt[] = []
  if (mustTranscode && !shouldCompressVod(sizeBytes, forAnalysis)) {
    onCompressStart?.('remux')
    const remuxed = await remuxVodForUpload(sourcePath, options?.onProgress)
    if (remuxed.ok) {
      return { path: remuxed.outputPath, sizeBytes: remuxed.outputSizeBytes, compressed: true }
    }
    attempts.push(...(remuxed.attempts ?? []))
    if (/moov atom|invalid data/i.test(remuxed.error ?? '')) {
      throw new RecordingPreparationError(remuxed.error ?? '', [sourcePath, remuxed.outputPath], {
        prepareStage: attempts.at(-1)?.stage ?? 'remux', attempts, reason: 'incomplete_recording', message: INCOMPLETE_RECORDING_MESSAGE,
      })
    }
    log.warn('[VodCompressor] Remux failed, falling back to full transcode:', remuxed.error)
  }

  onCompressStart?.(mustTranscode && !shouldCompressVod(sizeBytes, forAnalysis)
    ? 'transcode'
    : (sizeBytes / (1024 ** 3)).toFixed(1))

  // Transcode straight from the source (MKV included): the output is its one `_upforge.mp4`
  // sibling. Remuxing first made the remux the input and left `foo_upforge_upforge.mp4` behind.
  const result = await compressVodForUpload(sourcePath, options?.onProgress)
  if (result.ok) {
    if (!mustTranscode && result.outputSizeBytes >= sizeBytes) {
      // A re-encode that came out no smaller gains nothing; keep uploading the original.
      log.info('[VodCompressor] Compressed copy is not smaller than the original — uploading the original')
      return { path: sourcePath, sizeBytes, compressed: false }
    }
    return { path: result.outputPath, sizeBytes: result.outputSizeBytes, compressed: true }
  }

  if (mustTranscode || shouldCompressVod(sizeBytes, forAnalysis)) {
    const detail = result.error ?? ''
    if (/compression cancelled/i.test(detail)) {
      throw new Error(detail)
    }
    attempts.push(...(result.attempts ?? []))
    const prepareStage = attempts.at(-1)?.stage ?? 'transcode'
    if (/moov atom|invalid data/i.test(detail)) {
      throw new RecordingPreparationError(detail, [sourcePath, result.outputPath], {
        prepareStage, attempts, reason: 'incomplete_recording', message: INCOMPLETE_RECORDING_MESSAGE,
      })
    }
    throw new RecordingPreparationError(detail, [sourcePath, result.outputPath], { prepareStage, attempts })
  }

  return { path: sourcePath, sizeBytes, compressed: false }
}

export function remuxVodForUpload(
  sourcePath: string,
  onProgress?: (percent: number) => void,
): Promise<CompressVodResult> {
  return withPrepareLock(lockKey('out', compressedPathFor(sourcePath)), () => remuxVodForUploadUnlocked(sourcePath, onProgress))
}

async function remuxVodForUploadUnlocked(
  sourcePath: string,
  onProgress?: (percent: number) => void,
): Promise<CompressVodResult> {
  const outputPath = compressedPathFor(sourcePath)
  if (overwritesSource(sourcePath, outputPath)) {
    return { ok: false, outputPath, outputSizeBytes: 0, error: 'Prepared output would replace the original recording', attempts: [] }
  }
  const partialPath = partialPathFor(outputPath, nextPartialRunId())
  mkdirSync(dirname(outputPath), { recursive: true })
  clearPreparedOutput(outputPath)

  try {
    log.info(`[VodCompressor] Remux (stream copy): ${sourcePath}`)
    await runFfmpeg([
      '-y',
      '-i', sourcePath,
      '-map', '0:v:0',
      '-map', '0:a:0?',
      '-c', 'copy',
      '-movflags', '+faststart',
      '-f', 'mp4',
      partialPath,
    ], onProgress)
    const outputSizeBytes = promotePreparedOutput(sourcePath, partialPath, outputPath)
    return { ok: true, outputPath, outputSizeBytes }
  } catch (err) {
    // Cancelled or failed: never leave an incomplete file where the next save would find it.
    clearPreparedOutput(outputPath)
    if (err instanceof BackgroundWorkCancelledError) throw err
    const msg = err instanceof Error ? err.message : String(err)
    return { ok: false, outputPath, outputSizeBytes: 0, error: msg, attempts: [attemptFromError('remux', null, err)] }
  }
}

export function compressVodForUpload(
  sourcePath: string,
  onProgress?: (percent: number) => void,
): Promise<CompressVodResult> {
  return withPrepareLock(lockKey('out', compressedPathFor(sourcePath)), () => compressVodForUploadUnlocked(sourcePath, onProgress))
}

async function compressVodForUploadUnlocked(
  sourcePath: string,
  onProgress?: (percent: number) => void,
): Promise<CompressVodResult> {
  const outputPath = compressedPathFor(sourcePath)
  if (overwritesSource(sourcePath, outputPath)) {
    return { ok: false, outputPath, outputSizeBytes: 0, error: 'Prepared output would replace the original recording', attempts: [] }
  }
  const partialPath = partialPathFor(outputPath, nextPartialRunId())
  mkdirSync(dirname(outputPath), { recursive: true })
  clearPreparedOutput(outputPath)

  const scale = UPLOAD_COMPRESSION_PRESET.quality === '1080p' ? '1920:1080' : '1280:720'
  const bitrate = `${UPLOAD_COMPRESSION_PRESET.bitrate}M`
  const maxrate = `${Math.round(UPLOAD_COMPRESSION_PRESET.bitrate * 1.1)}M`
  const bufsize = `${UPLOAD_COMPRESSION_PRESET.bitrate * 2}M`
  const fps = UPLOAD_COMPRESSION_PRESET.fps

  const videoFilters = `scale=${scale}:force_original_aspect_ratio=decrease,pad=${scale}:(ow-iw)/2:(oh-ih)/2,fps=${fps}`

  // Post-match only — use GPU encoders when available (5–10× faster than libx264 at 2 threads).
  const encoders = ffmpegEncoderOrder(IS_WIN ? await detectedHardwareEncoders() : null)
  if (IS_WIN) log.info(`[VodCompressor] Encoder order: ${encoders.join(' → ')}`)

  let lastError = 'Compression failed'
  const attempts: PrepareAttempt[] = []
  for (const encoder of encoders) {
    const videoArgs = encoder === 'libx264'
      ? ['-c:v', encoder, '-preset', 'veryfast', '-crf', '23', '-threads', '4']
      : encoder === 'h264_nvenc'
        ? ['-c:v', encoder, '-preset', 'p4', '-rc', 'vbr', '-b:v', bitrate, '-maxrate', maxrate, '-bufsize', bufsize]
        : ['-c:v', encoder, '-b:v', bitrate, '-maxrate', maxrate, '-bufsize', bufsize]

    try {
      log.info(`[VodCompressor] Compressing with ${encoder}: ${sourcePath}`)
      await runFfmpeg([
        '-y',
        '-i', sourcePath,
        '-map', '0:v:0',
        '-map', '0:a:0?',
        '-vf', videoFilters,
        ...videoArgs,
        '-c:a', 'aac',
        '-b:a', '128k',
        '-movflags', '+faststart',
        '-f', 'mp4',
        partialPath,
      ], onProgress)
      const outputSizeBytes = promotePreparedOutput(sourcePath, partialPath, outputPath)
      log.info(
        `[VodCompressor] Done: ${(statSync(sourcePath).size / (1024 ** 3)).toFixed(2)} GB → ` +
        `${(outputSizeBytes / (1024 ** 3)).toFixed(2)} GB`,
      )
      return { ok: true, outputPath, outputSizeBytes }
    } catch (err) {
      clearPreparedOutput(outputPath)
      if (err instanceof BackgroundWorkCancelledError) throw err
      lastError = err instanceof Error ? err.message : String(err)
      attempts.push(attemptFromError('transcode', encoder, err))
      log.warn(`[VodCompressor] ${encoder} failed:`, lastError)
    }
  }

  return { ok: false, outputPath, outputSizeBytes: 0, error: lastError, attempts }
}

function runFfmpeg(args: string[], onProgress?: (percent: number) => void): Promise<void> {
  return backgroundWork.run((signal) => runFfmpegOnce(args, signal, onProgress))
}

function runFfmpegOnce(args: string[], signal: AbortSignal, onProgress?: (percent: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const proc = spawn(ffmpegBin(), ['-threads', '2', '-filter_threads', '2', '-filter_complex_threads', '2', ...args], {
      stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true,
    })
    registerVodCompressionProc(proc)
    let stderr = ''
    const progressParser = new FfmpegProgressParser()
    let lastProgress = -1
    let settled = false
    const timeoutMs = 90 * 60 * 1000
    const timer = setTimeout(() => {
      proc.kill('SIGKILL')
      settle(() => reject(new FfmpegRunError('Compression timed out after 90 minutes', { exit_code: null, signal: 'SIGKILL', error_code: null, timed_out: true })))
    }, timeoutMs)

    const settle = (fn: () => void) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      registerVodCompressionProc(null)
      fn()
    }

    proc.stderr?.on('data', (d: Buffer) => {
      const chunk = d.toString()
      stderr = (stderr + chunk).slice(-16_384)
      const progress = progressParser.push(chunk)
      if (progress != null && progress !== lastProgress) {
        lastProgress = progress
        onProgress?.(progress)
      }
    })
    proc.on('error', (err) => settle(() => reject(new FfmpegRunError(err.message, { exit_code: null, signal: null, error_code: errorCodeOf(err), timed_out: false }))))
    const pause = () => proc.kill('SIGKILL')
    signal.addEventListener('abort', pause, { once: true })
    proc.on('close', (code, exitSignal) => {
      signal.removeEventListener('abort', pause)
      if (signal.aborted) settle(() => reject(signal.reason))
      else if (code === 0) settle(() => resolve())
      else if (exitSignal === 'SIGKILL') settle(() => reject(new Error('Compression cancelled — match in progress')))
      else settle(() => reject(new FfmpegRunError(`ffmpeg exited ${code}: ${stderr.slice(-400)}`, { exit_code: code, signal: exitSignal ?? null, error_code: null, timed_out: false })))
    })

    if (proc.pid) {
      const { exec } = require('child_process') as typeof import('child_process')
      if (IS_WIN) {
        exec(
          `powershell -NoProfile -NonInteractive -Command "(Get-Process -Id ${proc.pid}).PriorityClass = 'Idle'"`,
          { windowsHide: true },
          () => {},
        )
      } else {
        exec(`renice -n 15 -p ${proc.pid}`, () => {})
      }
    }
  })
}

export function deleteCompressedSibling(sourcePath: string): void {
  clearPreparedOutput(compressedPathFor(sourcePath))
}

/** A video is still on disk after a delete, usually because another program has it open. */
export class RecordingDeleteError extends Error {
  constructor(readonly code: string | null) {
    super(code === 'EBUSY' || code === 'EPERM' || code === 'EACCES'
      ? 'The video could not be deleted. It may be open in another program. Close it and try again.'
      : 'The video could not be deleted. Please try again.')
    this.name = 'RecordingDeleteError'
  }
}

/**
 * Delete a recording and any raw/compressed siblings. Returns bytes freed.
 * Tries every file, then throws RecordingDeleteError if one is still there: callers must keep the library entry.
 */
export function deleteLocalRecordingFiles(filePath: string): number {
  let freed = 0
  let failed: RecordingDeleteError | null = null
  for (const variant of recordingPathVariants(filePath)) {
    try {
      if (existsSync(variant)) {
        const size = statSync(variant).size
        unlinkSync(variant)
        freed += size
      }
      removeQuietly(preparedMarkerPathFor(variant))
    } catch (err) {
      if (!existsSync(variant)) continue
      failed ??= new RecordingDeleteError(errorCodeOf(err))
      log.warn(`[VodCompressor] Could not delete a recording file (${failed.code ?? 'unknown error'})`)
    }
  }
  if (failed) throw failed
  return freed
}

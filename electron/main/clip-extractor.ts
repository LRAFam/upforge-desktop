import { backgroundWork } from './background-work'
import { clipEncoders, isEncoderUnavailable, withClipEncoder } from './clip-encoding'
import { spawn } from 'child_process'
import { join, dirname } from 'path'
import fs from 'fs'
import { app } from 'electron'
import { existsSync, mkdirSync } from 'fs'
import { is } from '@electron-toolkit/utils'
import log from 'electron-log'
import {
  isRetryableProbeFailure,
  parseFfmpegProbeStderr,
  parseRecordingDurationMs,
  probeTimeoutMs,
} from './ffmpeg-probe'
import type { ClipGame } from './clip-game'
import {
  WATERMARK_FALLBACK_FRAME_HEIGHT,
  buildClipWatermarkFilterComplex,
  isWatermarkAvailable,
  watermarkLogoPath,
} from './clip-watermark'
import { buildThumbnailArgs, isThumbnailRenderAvailable, thumbnailFontDir } from './clip-thumbnail'
import type { ThumbnailPlan } from './clip-thumbnail'

const IS_WIN = process.platform === 'win32'

/** Max cloud upload height for free-tier clip shares. */
export const FREE_CLIP_UPLOAD_MAX_HEIGHT = 720

let clipsMediaDirOverride: string | null = null

export function setClipsMediaDir(dir: string | null): void {
  clipsMediaDirOverride = dir
}

/** The bundled ffmpeg binary (PATH ffmpeg in dev). */
export function ffmpegPath(): string {
  if (is.dev) return IS_WIN ? 'ffmpeg.exe' : 'ffmpeg'
  return join(process.resourcesPath, 'ffmpeg', IS_WIN ? 'ffmpeg.exe' : 'ffmpeg')
}

export interface ExtractOptions {
  /** Path to the source recording */
  sourcePath: string
  /** Offset into the source recording where the clip starts (milliseconds) */
  startOffsetMs: number
  /** Duration of the clip to extract (milliseconds) */
  durationMs: number
  /** Output file path (mp4) */
  outputPath: string
  /**
   * Frame-accurate input seek: decode only from the preceding seek point so
   * duel timestamps remain aligned without decoding the entire VOD prefix.
   */
  accurateSeek?: boolean
  /**
   * Burn the UpForge logo into the clip (opt-in). Only for clips made to be shared —
   * never for AI-review inputs (duel windows, analysis clips).
   */
  watermark?: boolean
  /** Game the clip is from — picks the logo corner. */
  game?: ClipGame | null
}

export interface ExtractResult {
  /** True when the UpForge logo was burned in. */
  watermarked: boolean
}

export interface CloudUploadTranscodeOptions {
  /** Burn the UpForge logo in while re-encoding. */
  watermark?: boolean
  game?: ClipGame | null
}

export interface ThumbnailOptions {
  sourcePath: string
  /** Offset into the source recording for the thumbnail frame (ms) */
  offsetMs: number
  outputPath: string
}

export interface TrimOptions {
  sourcePath: string
  /** Trim start offset in seconds */
  startSec: number
  /** Trim end offset in seconds */
  endSec: number
  outputPath: string
}

/**
 * ffmpeg args for a frame-accurate clip trim: input seek + re-encode (ffmpeg decodes from the
 * keyframe before `startSec` and drops frames until `startSec`, so the file starts exactly there).
 */
export function buildAccurateClipTrimArgs(opts: TrimOptions): string[] {
  const dur = opts.endSec - opts.startSec
  if (!(dur > 0) || opts.startSec < 0) throw new Error('Trim end must be after start')
  return [
    '-y',
    '-ss', String(opts.startSec),
    '-i', opts.sourcePath,
    '-t', String(dur),
    '-map', '0:v:0',
    '-map', '0:a:0?',
    '-c:v', 'libx264', '-crf', '20', '-preset', 'veryfast', '-threads', '2', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '128k',
    '-avoid_negative_ts', 'make_zero',
    '-movflags', '+faststart',
    opts.outputPath,
  ]
}

export class ClipExtractor {
  private encoder: string | null = null
  private frameHeights = new Map<string, number>()
  private watermarkMissingLogged = false

  /** True when a watermark was asked for and the logo asset is present. */
  private canWatermark(requested: boolean | undefined): boolean {
    if (!requested) return false
    if (isWatermarkAvailable()) return true
    if (!this.watermarkMissingLogged) {
      this.watermarkMissingLogged = true
      log.warn('[ClipExtractor] Watermark logo missing — clips saved without it:', watermarkLogoPath())
    }
    return false
  }

  /** Source frame height (cached per file) for sizing the logo. */
  private async frameHeight(sourcePath: string): Promise<number> {
    const cached = this.frameHeights.get(sourcePath)
    if (cached) return cached
    const height = (await this.probeDimensions(sourcePath))?.height ?? WATERMARK_FALLBACK_FRAME_HEIGHT
    if (this.frameHeights.size > 32) this.frameHeights.clear()
    this.frameHeights.set(sourcePath, height)
    return height
  }

  /** Extract a clip from a source recording using FFmpeg seek + trim. */
  async extract(opts: ExtractOptions): Promise<ExtractResult> {
    mkdirSync(dirname(opts.outputPath), { recursive: true })

    const startSec = Math.max(0, opts.startOffsetMs / 1000)
    const durSec = opts.durationMs / 1000

    const inputArgs = opts.accurateSeek
      ? ['-ss', String(startSec), '-accurate_seek', '-threads', '2', '-i', opts.sourcePath]
      : ['-ss', String(startSec), '-threads', '2', '-i', opts.sourcePath]

    // Always transcode to H.264/AAC for maximum player compatibility.
    // Hardware encoding is preferred by _run, with software fallback. Optional
    // audio mapping also supports recordings where audio capture was unavailable.
    const extractTimeoutMs = Math.min(600_000, Math.max(120_000, Math.ceil(durSec * 5) * 1000))
    const watermarked = this.canWatermark(opts.watermark)
    const videoArgs = watermarked
      ? [
          '-i', watermarkLogoPath(),
          '-t', String(durSec),
          '-filter_complex', buildClipWatermarkFilterComplex({ frameHeight: await this.frameHeight(opts.sourcePath), game: opts.game }),
          '-map', '[v]',
        ]
      : ['-t', String(durSec), '-map', '0:v:0']
    try {
      await this._run(
        [
          '-y',
          ...inputArgs,
          ...videoArgs,
          '-map', '0:a:0?',
          '-c:v', 'libx264', '-crf', '22', '-preset', 'veryfast', '-threads', '2', '-pix_fmt', 'yuv420p',
          '-c:a', 'aac', '-b:a', '128k',
          '-avoid_negative_ts', '1',
          '-movflags', '+faststart',
          opts.outputPath,
        ],
        extractTimeoutMs,
      )
    } catch (err) {
      try { if (fs.existsSync(opts.outputPath)) fs.unlinkSync(opts.outputPath) } catch { /* ignore */ }
      throw err
    }
    return { watermarked }
  }

  /**
   * Re-encode a whole saved clip with the UpForge logo burned in. For clips that never went
   * through `extract()` (e.g. OBS replay-buffer saves). Writes nothing and returns
   * `{ watermarked: false }` when the logo asset is missing.
   */
  async applyClipWatermark(inputPath: string, outputPath: string, game?: ClipGame | null): Promise<ExtractResult> {
    if (!this.canWatermark(true)) return { watermarked: false }
    mkdirSync(dirname(outputPath), { recursive: true })
    try {
      await this._run([
        '-y',
        '-i', inputPath,
        '-i', watermarkLogoPath(),
        '-filter_complex', buildClipWatermarkFilterComplex({ frameHeight: await this.frameHeight(inputPath), game }),
        '-map', '[v]',
        '-map', '0:a:0?',
        '-c:v', 'libx264', '-crf', '22', '-preset', 'veryfast', '-threads', '2', '-pix_fmt', 'yuv420p',
        '-c:a', 'aac', '-b:a', '128k',
        '-movflags', '+faststart',
        outputPath,
      ], 600_000)
    } catch (err) {
      try { if (fs.existsSync(outputPath)) fs.unlinkSync(outputPath) } catch { /* ignore */ }
      throw err
    }
    return { watermarked: true }
  }

  /** Extract a single JPEG thumbnail frame from a source recording. */
  async thumbnail(opts: ThumbnailOptions): Promise<void> {
    mkdirSync(dirname(opts.outputPath), { recursive: true })

    const offsetSec = Math.max(0, opts.offsetMs / 1000)

    await this._run([
      '-y',
      '-ss', String(offsetSec),
      '-i', opts.sourcePath,
      '-map', '0:v:0',
      '-vframes', '1',
      '-q:v', '3',
      opts.outputPath,
    ], 30_000)
  }

  /**
   * Style C share thumbnail (1280x720) + vertical cover (1080x1920) in one ffmpeg call.
   * Runs in the font folder so drawtext needs no (Windows-unsafe) absolute font path.
   * Throws on failure; partial outputs are removed.
   */
  async renderClipThumbnails(opts: { sourcePath: string; plan: ThumbnailPlan; widePath: string; coverPath: string }): Promise<void> {
    if (!isThumbnailRenderAvailable()) throw new Error('Thumbnail font or logo missing')
    mkdirSync(dirname(opts.widePath), { recursive: true })
    try {
      await this._run(buildThumbnailArgs({ ...opts, logoPath: watermarkLogoPath() }), 45_000, thumbnailFontDir())
    } catch (err) {
      for (const p of [opts.widePath, opts.coverPath]) {
        try { if (fs.existsSync(p)) fs.unlinkSync(p) } catch { /* ignore */ }
      }
      throw err
    }
  }

  /** Trim a clip to a new start/end window in-place (writes to outputPath). */
  async trim(opts: TrimOptions): Promise<void> {
    mkdirSync(dirname(opts.outputPath), { recursive: true })
    const dur = opts.endSec - opts.startSec
    if (dur <= 0) throw new Error('Trim end must be after start')
    try {
      await this._run([
        '-y',
        '-ss', String(opts.startSec),
        '-i', opts.sourcePath,
        '-t', String(dur),
        // First audio track only (game sound with the UpForge OBS profile), never a mic track.
        '-map', '0:v:0',
        '-map', '0:a:0?',
        '-c:v', 'copy',
        '-c:a', 'copy',
        '-avoid_negative_ts', '1',
        '-movflags', '+faststart',
        opts.outputPath,
      ])
    } catch (err) {
      try { if (fs.existsSync(opts.outputPath)) fs.unlinkSync(opts.outputPath) } catch { /* ignore */ }
      throw err
    }
  }

  /**
   * Trim a saved clip exactly at `startSec` (re-encode). A stream copy would start at the
   * keyframe before `startSec` (up to ~2 s early), which shifts every in-clip timestamp.
   * Clips are short, so the re-encode is quick; a burned-in logo is kept.
   */
  async trimClip(opts: TrimOptions): Promise<void> {
    mkdirSync(dirname(opts.outputPath), { recursive: true })
    const args = buildAccurateClipTrimArgs(opts)
    const dur = opts.endSec - opts.startSec
    try {
      await this._run(args, Math.min(600_000, Math.max(120_000, Math.ceil(dur * 5) * 1000)))
    } catch (err) {
      try { if (fs.existsSync(opts.outputPath)) fs.unlinkSync(opts.outputPath) } catch { /* ignore */ }
      throw err
    }
  }

  /** Trim a full match VOD — stream-copy first, H.264 transcode fallback for OBS codecs. */
  async trimVod(opts: TrimOptions): Promise<void> {
    mkdirSync(dirname(opts.outputPath), { recursive: true })
    const dur = opts.endSec - opts.startSec
    if (dur <= 0) throw new Error('Trim end must be after start')
    try {
      await this.trim({ ...opts })
    } catch (copyErr) {
      try { if (fs.existsSync(opts.outputPath)) fs.unlinkSync(opts.outputPath) } catch { /* ignore */ }
      log.warn('[ClipExtractor] VOD trim stream-copy failed, transcoding:', copyErr)
      await this._run([
        '-y',
        '-ss', String(opts.startSec),
        '-i', opts.sourcePath,
        '-t', String(dur),
        '-map', '0:v:0',
        '-map', '0:a:0?',
        '-c:v', 'libx264', '-crf', '22', '-preset', 'veryfast', '-threads', '2', '-pix_fmt', 'yuv420p',
        '-c:a', 'aac', '-b:a', '128k',
        '-avoid_negative_ts', '1',
        '-movflags', '+faststart',
        opts.outputPath,
      ], 20 * 60_000)
    }
  }

  /** Read video dimensions from container metadata (ffmpeg stderr). */
  async probeDimensions(filePath: string): Promise<{ width: number; height: number } | null> {
    try {
      const stderr = await this._probeMetadataStderr(filePath, probeTimeoutMs(fs.statSync(filePath).size))
      const match = stderr.match(/,\s*(\d{2,5})x(\d{2,5})(?:\s|,|\[)/)
      return match ? { width: parseInt(match[1], 10), height: parseInt(match[2], 10) } : null
    } catch {
      return null
    }
  }

  /**
   * Downscale a clip to coaching resolution for free-tier cloud upload.
   * Local files stay at full resolution — only the upload copy is capped.
   */
  async transcodeForCloudUpload(
    sourcePath: string,
    outputPath: string,
    opts: CloudUploadTranscodeOptions = {},
  ): Promise<ExtractResult> {
    mkdirSync(dirname(outputPath), { recursive: true })
    const scale = `1280:${FREE_CLIP_UPLOAD_MAX_HEIGHT}`
    const videoFilters = `scale=${scale}:force_original_aspect_ratio=decrease,pad=${scale}:(ow-iw)/2:(oh-ih)/2`
    const watermarked = this.canWatermark(opts.watermark)
    const videoArgs = watermarked
      ? [
          '-i', watermarkLogoPath(),
          '-filter_complex', buildClipWatermarkFilterComplex({ frameHeight: FREE_CLIP_UPLOAD_MAX_HEIGHT, game: opts.game, preFilter: videoFilters }),
          '-map', '[v]',
          '-map', '0:a:0?',
        ]
      : ['-map', '0:v:0', '-map', '0:a:0?', '-vf', videoFilters]
    try {
      await this._run([
        '-y',
        '-i', sourcePath,
        ...videoArgs,
        '-c:v', 'libx264', '-crf', '22', '-preset', 'veryfast', '-threads', '2', '-pix_fmt', 'yuv420p',
        '-c:a', 'aac', '-b:a', '128k',
        '-avoid_negative_ts', '1',
        '-movflags', '+faststart',
        outputPath,
      ], 120_000)
    } catch (err) {
      try { if (fs.existsSync(outputPath)) fs.unlinkSync(outputPath) } catch { /* ignore */ }
      throw err
    }
    return { watermarked }
  }

  /**
   * Quickly probe a source file to check it is a valid, readable MP4.
   * Uses metadata-only ffmpeg (`-i`) — no frame decode — so long VODs do not
   * hit the old 10s decode timeout on slow disks.
   */
  async probe(filePath: string): Promise<{ ok: boolean; reason?: string; durationMs?: number | null }> {
    try {
      if (!existsSync(filePath)) {
        return { ok: false, reason: 'Recording file not found.' }
      }
      const sizeBytes = fs.statSync(filePath).size
      if (sizeBytes < 1024) {
        return { ok: false, reason: 'Recording file is empty or too small.' }
      }
      const stderr = await this._probeMetadataStderr(filePath, probeTimeoutMs(sizeBytes))
      return { ...parseFfmpegProbeStderr(stderr), durationMs: parseRecordingDurationMs(stderr) }
    } catch (err) {
      const msg = String(err)
      if (msg.includes('ffmpeg timed out')) {
        return {
          ok: false,
          reason: 'Recording probe timed out — file may still be finalising or disk is slow.',
        }
      }
      return { ok: false, reason: msg.slice(0, 200) }
    }
  }

  /** Retry probe when the file may still be finalising (moov atom) or disk is slow. */
  async probeWithRetry(
    filePath: string,
    opts: { attempts?: number; delayMs?: number } = {},
  ): Promise<{ ok: boolean; reason?: string }> {
    const attempts = opts.attempts ?? 5
    const delayMs = opts.delayMs ?? 2_000
    let last = await this.probe(filePath)
    for (let i = 1; i < attempts && !last.ok && isRetryableProbeFailure(last.reason); i++) {
      log.info(`[ClipExtractor] Probe retry ${i}/${attempts - 1} for ${filePath}`)
      await new Promise((resolve) => setTimeout(resolve, delayMs))
      last = await this.probe(filePath)
    }
    return last
  }

  private _probeMetadataStderr(filePath: string, timeoutMs: number): Promise<string> {
    return new Promise((resolve, reject) => {
      // Header-only probe: `-i` with NO output makes ffmpeg parse the container
      // (moov atom, stream info) then exit with "At least one output file must
      // be specified" — real container errors still surface. Crucially it does
      // NOT decode frames. The old `-f null -` decoded the ENTIRE video, so long
      // match VODs stalled the dashboard for 20–60s each. parseFfmpegProbeStderr
      // strips the harmless missing-output message.
      const proc = spawn(
        ffmpegPath(),
        ['-hide_banner', '-v', 'info', '-i', filePath],
        { stdio: ['ignore', 'ignore', 'pipe'] },
      )
      let stderr = ''
      let settled = false
      let timer: ReturnType<typeof setTimeout>
      const settle = (fn: () => void) => {
        if (!settled) {
          settled = true
          clearTimeout(timer)
          fn()
        }
      }

      proc.stderr?.on('data', (d: Buffer) => {
        stderr = (stderr + d.toString()).slice(-16_384)
      })
      proc.on('error', (err) => settle(() => reject(new Error(`ffmpeg error: ${err.message}`))))
      // `exit` can precede the final stderr data; parse only after stdio closes.
      proc.on('close', () => settle(() => resolve(stderr)))

      timer = setTimeout(() => {
        proc.kill()
        settle(() => reject(new Error('ffmpeg timed out')))
      }, timeoutMs)
    })
  }

  /** Container duration in milliseconds (null when ffmpeg cannot parse it). */
  async probeDurationMs(filePath: string): Promise<number | null> {
    try {
      const stderr = await this._probeMetadataStderr(filePath, probeTimeoutMs(fs.statSync(filePath).size))
      return parseRecordingDurationMs(stderr)
    } catch {
      return null
    }
  }

  /** Concatenate multiple H.264 MP4 segments into one recap file. */
  async concat(segmentPaths: string[], outputPath: string): Promise<void> {
    if (segmentPaths.length === 0) {
      throw new Error('No segments to concat')
    }
    mkdirSync(dirname(outputPath), { recursive: true })

    if (segmentPaths.length === 1) {
      fs.copyFileSync(segmentPaths[0], outputPath)
      return
    }

    const listPath = outputPath.replace(/\.mp4$/i, '_concat_list.txt')
    const listBody = segmentPaths
      .map((p) => `file '${p.replace(/'/g, "'\\''")}'`)
      .join('\n')
    fs.writeFileSync(listPath, listBody, 'utf8')

    try {
      await this._run([
        '-y',
        '-f', 'concat',
        '-safe', '0',
        '-i', listPath,
        '-c', 'copy',
        '-movflags', '+faststart',
        outputPath,
      ], 180_000)
    } catch (err) {
      try { if (fs.existsSync(outputPath)) fs.unlinkSync(outputPath) } catch { /* ignore */ }
      throw err
    } finally {
      try { fs.unlinkSync(listPath) } catch { /* ignore */ }
    }
  }

  /** True when the file has an audio stream (header probe; false when unreadable). */
  async hasAudioStream(filePath: string): Promise<boolean> {
    try {
      const stderr = await this._probeMetadataStderr(filePath, probeTimeoutMs(fs.statSync(filePath).size))
      return /Stream #\d+:\d+.*: Audio:/.test(stderr)
    } catch {
      return false
    }
  }

  /**
   * Run a prepared re-encode (match recap render) through the shared encoder fallback and
   * match-pause guard. `cwd` lets drawtext find the bundled font by file name.
   */
  async renderPrepared(args: string[], outputPath: string, timeoutMs: number, cwd?: string): Promise<void> {
    mkdirSync(dirname(outputPath), { recursive: true })
    try {
      await this._run(args, timeoutMs, cwd)
    } catch (err) {
      try { if (fs.existsSync(outputPath)) fs.unlinkSync(outputPath) } catch { /* ignore */ }
      throw err
    }
  }

  private async _run(args: string[], timeoutMs = 60_000, cwd?: string): Promise<void> {
    if (!args.includes('libx264')) {
      return backgroundWork.run((signal) => this._runOnce(args, timeoutMs, signal, cwd))
    }
    const encoders = [...new Set([...(this.encoder ? [this.encoder] : []), ...clipEncoders(process.platform)])]
    for (const encoder of encoders) {
      try {
        await backgroundWork.run((signal) => this._runOnce(withClipEncoder(args, encoder), timeoutMs, signal, cwd))
        this.encoder = encoder
        return
      } catch (err) {
        if (encoder === 'libx264' || !isEncoderUnavailable(err)) throw err
        log.warn(`[ClipExtractor] ${encoder} unavailable; trying next encoder:`, err)
      }
    }
  }

  private _runOnce(args: string[], timeoutMs: number, signal: AbortSignal, cwd?: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const bin = ffmpegPath()
      const IS_WIN = process.platform === 'win32'
      const IS_MAC = process.platform === 'darwin'
      const proc = spawn(bin, ['-threads', '2', '-filter_threads', '2', '-filter_complex_threads', '2', ...args], {
        stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true, ...(cwd ? { cwd } : {}),
      })
      let stderr = ''
      let settled = false
      let timer: ReturnType<typeof setTimeout>
      const settle = (fn: () => void) => { if (!settled) { settled = true; clearTimeout(timer); fn() } }

      proc.stderr?.on('data', (d: Buffer) => { stderr = (stderr + d.toString()).slice(-16_384) })
      proc.on('error', (err) => settle(() => reject(new Error(`ffmpeg error: ${err.message}`))))
      const pause = () => proc.kill()
      signal.addEventListener('abort', pause, { once: true })
      proc.on('close', (code) => {
        signal.removeEventListener('abort', pause)
        if (signal.aborted) settle(() => reject(signal.reason))
        else if (code === 0) settle(() => resolve())
        else settle(() => reject(new Error(`ffmpeg exited ${code}: ${stderr.slice(-4000)}`)))
      })

      // Lower process priority so clip extraction doesn't compete with the game or system.
      if (proc.pid) {
        if (IS_WIN) {
          const { exec } = require('child_process') as typeof import('child_process')
          exec(
            `powershell -NoProfile -NonInteractive -Command "(Get-Process -Id ${proc.pid}).PriorityClass = 'BelowNormal'"`,
            { windowsHide: true },
            (err) => { if (err) console.warn('[ClipExtractor] Could not lower ffmpeg priority:', err.message) },
          )
        } else if (IS_MAC || process.platform === 'linux') {
          const { exec } = require('child_process') as typeof import('child_process')
          exec(`renice -n 10 -p ${proc.pid}`, (err) => {
            if (err) console.warn('[ClipExtractor] Could not renice ffmpeg:', err.message)
          })
        }
      }

      // Hard cap — clips should never take this long
      timer = setTimeout(() => { proc.kill(); settle(() => reject(new Error('ffmpeg timed out'))) }, timeoutMs)
    })
  }

  /** Clips media directory — per-user when scoped, else legacy global path. */
  static clipsDir(): string {
    return clipsMediaDirOverride ?? join(app.getPath('userData'), 'clips')
  }

  /** Build output path for a clip given a unique id */
  static clipPath(id: string): string {
    return join(ClipExtractor.clipsDir(), `${id}.mp4`)
  }

  /** Build thumbnail path for a clip */
  static thumbPath(id: string): string {
    return join(ClipExtractor.clipsDir(), `${id}_thumb.jpg`)
  }

  /** Directory for scout gap thumbnails (not full clips). */
  scoutThumbDir(): string {
    const dir = join(ClipExtractor.clipsDir(), 'scout-thumbs')
    mkdirSync(dir, { recursive: true })
    return dir
  }
}

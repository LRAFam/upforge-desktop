/**
 * Vertical 9:16 (1080x1920) export for TikTok, Shorts and Reels, encoded on the player's PC
 * with the bundled ffmpeg. Uses only filters in the Windows essentials build (scale, crop,
 * boxblur, overlay, split, colorchannelmixer, format).
 *
 * - `blur`: the whole frame, centred, over a blurred and darkened copy that fills the screen.
 * - `crop`: the centre of the frame, filling the screen (sides are cut off).
 *
 * Exports from whatever size the clip is; a 720p clip is upscaled.
 */
import { WATERMARK_OPACITY } from './clip-watermark'

export type VerticalMode = 'blur' | 'crop'

export const VERTICAL_WIDTH = 1080
export const VERTICAL_HEIGHT = 1920
/** Logo height on the vertical frame (about 3.3 % of 1920). */
export const VERTICAL_LOGO_HEIGHT_PX = 64
/**
 * Logo centre line as a share of the height: in the top blurred band, below where the
 * TikTok / Reels top bar sits, and well clear of the caption and buttons at the bottom.
 */
export const VERTICAL_LOGO_Y_RATIO = 0.2

export function isVerticalMode(value: unknown): value is VerticalMode {
  return value === 'blur' || value === 'crop'
}

/**
 * `-filter_complex` for a vertical export. Input 0 is the clip, input 1 (when `watermark`)
 * the logo PNG. The output label is `[v]`.
 */
export function buildVerticalFilterComplex(opts: { mode: VerticalMode; watermark: boolean }): string {
  const W = VERTICAL_WIDTH
  const H = VERTICAL_HEIGHT
  const parts: string[] = []
  if (opts.mode === 'blur') {
    // Blur a small copy (fast), then scale it up to fill the screen. Darken it so the play stands out.
    parts.push(
      '[0:v]split=2[bgsrc][fgsrc];',
      `[bgsrc]scale=${W / 4}:${H / 4}:force_original_aspect_ratio=increase,crop=${W / 4}:${H / 4},`,
      `boxblur=12:2,colorchannelmixer=rr=0.6:gg=0.6:bb=0.6,scale=${W}:${H},setsar=1[bg];`,
      `[fgsrc]scale=${W}:-2,setsar=1[fg];`,
      '[bg][fg]overlay=(W-w)/2:(H-h)/2[base];',
    )
  } else {
    parts.push(`[0:v]scale=-2:${H},crop=${W}:${H},setsar=1[base];`)
  }
  if (opts.watermark) {
    parts.push(
      `[1:v]scale=-2:${VERTICAL_LOGO_HEIGHT_PX},format=rgba,colorchannelmixer=aa=${WATERMARK_OPACITY}[wm];`,
      `[base][wm]overlay=x=(W-w)/2:y=H*${VERTICAL_LOGO_Y_RATIO}-h/2:format=auto,format=yuv420p[v]`,
    )
  } else {
    parts.push('[base]format=yuv420p[v]')
  }
  return parts.join('')
}

/** Full ffmpeg args (libx264 so the shared hardware-encoder fallback applies). */
export function buildVerticalExportArgs(opts: {
  sourcePath: string
  outputPath: string
  mode: VerticalMode
  logoPath: string | null
}): string[] {
  const watermark = !!opts.logoPath
  return [
    '-y',
    '-i', opts.sourcePath,
    ...(watermark ? ['-i', opts.logoPath as string] : []),
    '-filter_complex', buildVerticalFilterComplex({ mode: opts.mode, watermark }),
    '-map', '[v]',
    '-map', '0:a:0?',
    '-c:v', 'libx264', '-crf', '21', '-preset', 'veryfast', '-threads', '2', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '160k',
    '-movflags', '+faststart',
    opts.outputPath,
  ]
}

/**
 * Add the vertical logo? Only when the logo setting is on. A crop cuts off the corner logo
 * burned in at save time, so it always gets one; the blur layout keeps the corner logo
 * visible, so it only gets one when the clip has none yet.
 */
export function verticalNeedsLogo(opts: { mode: VerticalMode; watermarkOn: boolean; clipWatermarked: boolean }): boolean {
  if (!opts.watermarkOn) return false
  return opts.mode === 'crop' || !opts.clipWatermarked
}

/** Saved file name: "upforge-clutch-jett-ascent-1a2b3c4d.mp4" → "...-vertical.mp4". */
export function verticalFileName(baseFileName: string): string {
  return baseFileName.replace(/\.mp4$/i, '') + '-vertical.mp4'
}

import type { ClipGame } from './clip-game'
import { WATERMARK_OPACITY, clipWatermarkOverlayPosition, watermarkLogoHeightPx } from './clip-watermark'
import { THUMBNAIL_FONT_FILE } from './clip-thumbnail'

/** Longest a single recap moment may run (clutch clips can be up to two minutes). */
export const RECAP_MAX_SEGMENT_SEC = 20
/** Seconds kept after the anchor moment when a long clip is cut down. */
export const RECAP_TAIL_SEC = 3
/** Raw moments cut straight from the match recording: 4 s before, 9 s after. */
export const RECAP_RAW_LEAD_MS = 4_000
export const RECAP_RAW_DURATION_MS = 13_000
/** End-card length. */
export const RECAP_END_CARD_SEC = 1.5
export const RECAP_FPS = 60
export const RECAP_MAX_HEIGHT = 1080
const END_CARD_BG = '0x0B0D12'
const AUDIO_RATE = 48_000

/** One moment of the recap: a slice of a saved clip or of the match recording. */
export interface RecapSegment {
  path: string
  startSec: number
  durationSec: number
  /** Burn the logo in during the recap render (false when the source already has it). */
  watermark: boolean
  hasAudio: boolean
  /** Match-timeline position (ms) for ordering; null when unknown. */
  timeMs: number | null
  rank: number
}

/** Highest-ranked first for picking, then played back in match order. */
export function orderRecapSegments<T extends { timeMs: number | null; rank: number }>(items: T[], maxMoments: number): T[] {
  const picked = items
    .map((item, index) => ({ item, index }))
    .sort((a, b) => (b.item.rank - a.item.rank) || (a.index - b.index))
    .slice(0, Math.max(0, maxMoments))
  return picked
    .sort((a, b) => {
      const at = a.item.timeMs
      const bt = b.item.timeMs
      if (at != null && bt != null) return at - bt || a.index - b.index
      if (at != null) return -1
      if (bt != null) return 1
      return a.index - b.index
    })
    .map(({ item }) => item)
}

/**
 * Window inside a saved clip. Short clips play whole; long ones (clutches) keep the last
 * `RECAP_MAX_SEGMENT_SEC` up to a few seconds after the anchor (last kill or key moment).
 */
export function clipRecapWindow(durationSec: number, anchorSec: number | null): { startSec: number; durationSec: number } {
  const total = Number.isFinite(durationSec) && durationSec > 0 ? durationSec : 0
  if (total <= RECAP_MAX_SEGMENT_SEC) return { startSec: 0, durationSec: total }
  const anchor = anchorSec != null && Number.isFinite(anchorSec)
    ? Math.min(total, Math.max(0, anchorSec))
    : total
  const end = Math.min(total, Math.max(RECAP_MAX_SEGMENT_SEC, anchor + RECAP_TAIL_SEC))
  return { startSec: round3(end - RECAP_MAX_SEGMENT_SEC), durationSec: RECAP_MAX_SEGMENT_SEC }
}

/** Output frame size: source height capped at 1080p, 16:9, even. */
export function recapFrameSize(sourceHeight: number | null | undefined): { width: number; height: number } {
  const h = sourceHeight && Number.isFinite(sourceHeight) && sourceHeight >= 360
    ? Math.min(RECAP_MAX_HEIGHT, sourceHeight)
    : RECAP_MAX_HEIGHT
  const height = Math.round(h / 2) * 2
  return { width: Math.round((height * 16) / 9 / 2) * 2, height }
}

export interface RecapRenderPlan {
  segments: RecapSegment[]
  outputPath: string
  width: number
  height: number
  game: ClipGame | null
  /** Bundled white logo; null when missing (no watermark, text-only end-card). */
  logoPath: string | null
  /** True when the bundled font is in the ffmpeg cwd (drawtext by file name). */
  fontAvailable: boolean
}

function round3(n: number): number { return Math.round(n * 1000) / 1000 }

/** Total seconds of the rendered recap including the end-card. */
export function recapTotalSec(plan: Pick<RecapRenderPlan, 'segments'>): number {
  return plan.segments.reduce((sum, s) => sum + s.durationSec, 0) + RECAP_END_CARD_SEC
}

/**
 * Full ffmpeg argv (minus the binary) for one re-encode pass: every moment is scaled to the
 * same size/frame rate (mixed hardware encoders and resolutions no longer break playback),
 * the logo goes on the moments that lack it, and a 1.5 s end-card closes the video.
 */
export function buildRecapRenderArgs(plan: RecapRenderPlan): string[] {
  const { width: W, height: H } = plan
  const inputs: string[] = []
  plan.segments.forEach((s) => {
    inputs.push('-ss', String(round3(s.startSec)), '-t', String(round3(s.durationSec)), '-i', s.path)
  })
  const logoIndex = plan.logoPath ? plan.segments.length : -1
  if (plan.logoPath) inputs.push('-i', plan.logoPath)

  const wmCount = plan.logoPath ? plan.segments.filter((s) => s.watermark).length : 0
  const cardLogo = !!plan.logoPath
  const logoUses = wmCount + (cardLogo ? 1 : 0)

  const graph: string[] = []
  const wmLabels: string[] = []
  if (logoUses > 0) {
    const outs = Array.from({ length: logoUses }, (_, i) => `[lg${i}]`)
    graph.push(`[${logoIndex}:v]format=rgba,split=${logoUses}${outs.join('')}`)
    const wmH = watermarkLogoHeightPx(H)
    for (let i = 0; i < wmCount; i++) {
      graph.push(`[lg${i}]scale=-2:${wmH},colorchannelmixer=aa=${WATERMARK_OPACITY}[wm${i}]`)
      wmLabels.push(`[wm${i}]`)
    }
  }

  const fit = `scale=${W}:${H}:force_original_aspect_ratio=decrease,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=${RECAP_FPS}`
  const audioFmt = `aresample=${AUDIO_RATE},aformat=sample_fmts=fltp:channel_layouts=stereo`
  const pairs: string[] = []
  let wmNext = 0
  plan.segments.forEach((s, i) => {
    const d = round3(s.durationSec)
    if (s.watermark && wmNext < wmLabels.length) {
      graph.push(`[${i}:v]${fit}[f${i}]`)
      graph.push(`[f${i}]${wmLabels[wmNext++]}overlay=${clipWatermarkOverlayPosition(plan.game)}:format=auto,format=yuv420p[v${i}]`)
    } else {
      graph.push(`[${i}:v]${fit},format=yuv420p[v${i}]`)
    }
    // Pad/trim audio to the video length so later moments stay in sync; silence when missing.
    graph.push(s.hasAudio
      ? `[${i}:a:0]${audioFmt},apad,atrim=duration=${d},asetpts=N/SR/TB[a${i}]`
      : `anullsrc=r=${AUDIO_RATE}:cl=stereo,atrim=duration=${d},aformat=sample_fmts=fltp[a${i}]`)
    pairs.push(`[v${i}][a${i}]`)
  })

  // End-card: dark frame, centred white logo, "UPFORGE.GG" under it.
  const card = `color=c=${END_CARD_BG}:s=${W}x${H}:r=${RECAP_FPS}:d=${RECAP_END_CARD_SEC},format=yuv420p`
  const textSize = Math.max(24, Math.round(H * 0.06))
  const textY = cardLogo ? `h/2+${Math.round(H * 0.1)}` : '(h-text_h)/2'
  const drawText = plan.fontAvailable
    ? `,drawtext=fontfile=${THUMBNAIL_FONT_FILE}:expansion=none:text='UPFORGE.GG':fontsize=${textSize}:fontcolor=white:x=(w-text_w)/2:y=${textY}`
    : ''
  if (cardLogo) {
    graph.push(`${card}[cardbg]`)
    graph.push(`[lg${logoUses - 1}]scale=-2:${Math.round(H * 0.16 / 2) * 2}[cardlogo]`)
    graph.push(`[cardbg][cardlogo]overlay=x=(W-w)/2:y=(H/2)-h-${Math.round(H * 0.02)}:format=auto${drawText},format=yuv420p[vc]`)
  } else {
    graph.push(`${card}${drawText}[vc]`)
  }
  graph.push(`anullsrc=r=${AUDIO_RATE}:cl=stereo,atrim=duration=${RECAP_END_CARD_SEC},aformat=sample_fmts=fltp[ac]`)
  pairs.push('[vc][ac]')
  graph.push(`${pairs.join('')}concat=n=${pairs.length}:v=1:a=1[outv][outa]`)

  return [
    '-y',
    ...inputs,
    '-filter_complex', graph.join(';'),
    '-map', '[outv]', '-map', '[outa]',
    '-c:v', 'libx264', '-crf', '22', '-preset', 'veryfast', '-threads', '2', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '160k',
    '-movflags', '+faststart',
    plan.outputPath,
  ]
}

/** Generous but bounded: ~6x realtime for 2 threads at veryfast, 3–15 min. */
export function recapRenderTimeoutMs(totalSec: number): number {
  return Math.min(900_000, Math.max(180_000, Math.ceil(totalSec * 6) * 1000))
}

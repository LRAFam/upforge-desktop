/**
 * Clip thumbnails ("style C"): a wide 1280x720 share image and a vertical 1080x1920 cover,
 * cut from the source recording in ONE ffmpeg call (one seeked input per frame).
 *
 * - Multi-kill / ace / clutch with per-kill timing: one panel per kill, using the frame just
 *   after each kill so Valorant's kill emblem is on screen. Panels are numbered, split by thin
 *   accent dividers, big label + "AGENT / MAP" bottom-left, white UpForge logo bottom-right.
 * - Everything else shareable (single kill, hotkey, objective, or no per-kill timing): one full
 *   frame ("style A").
 * - Death / manual clips are not shared: they keep the plain frame thumbnail.
 *
 * Pure layout/filter code lives here so it can be unit tested without ffmpeg.
 */
import { app } from 'electron'
import { join } from 'path'
import { existsSync } from 'fs'
import type { ClipGame } from './clip-game'
import type { ClipRecord, ClipTrigger } from './clip-store'
import { watermarkLogoPath } from './clip-watermark'

export const WIDE_W = 1280
export const WIDE_H = 720
export const VERT_W = 1080
export const VERT_H = 1920

/** Frame taken this long after each kill stamp: Valorant's kill emblem is fully drawn by then. */
export const KILL_EMBLEM_DELAY_MS = 450
/** Most panels on one thumbnail (an ace). Extra kills are dropped. */
export const MAX_PANELS = 5

/** File name of the bundled font (Big Shoulders Display, weight 900, OFL). */
export const THUMBNAIL_FONT_FILE = 'BigShouldersDisplay-Black.ttf'

/** Accent colour per game (dividers, bar above the label). */
export const THUMBNAIL_ACCENT: Record<ClipGame, string> = {
  valorant: '0xFF4655',
  cs2: '0xDE9B35',
  deadlock: '0xC8A86B',
  lol: '0xC89B3C',
}

export type ThumbnailStyle = 'kills' | 'single'

export interface ThumbnailPlan {
  style: ThumbnailStyle
  /** Source-recording offsets (ms) to grab, one per panel (style "single" has one). */
  frameTimesMs: number[]
  label: string
  meta: string
  game: ClipGame
}

type ThumbClip = Pick<ClipRecord, 'trigger' | 'killCount' | 'agent' | 'map' | 'clipEvents' | 'momentOffsetMs'> & {
  game?: ClipGame | null
}

/** Clip types that get a branded thumbnail + cover. Death clips and manual cuts are not shared. */
export function clipGetsStyledThumbnail(trigger: ClipTrigger | null | undefined): boolean {
  return trigger === 'kill' || trigger === 'multikill' || trigger === 'ace'
    || trigger === 'clutch' || trigger === 'hotkey' || trigger === 'objective'
}

/** Upper-case and strip anything drawtext could misread (quotes, colons, %, backslashes). */
export function sanitizeThumbnailText(value: string | null | undefined): string {
  return (value ?? '')
    .toUpperCase()
    .replace(/\s/g, ' ')
    .replace(/[^A-Z0-9 /&.\-]/g, '')
    .replace(/ {3,}/g, '  ')
    .trim()
}

export function thumbnailLabel(trigger: ClipTrigger, killCount: number | null, panels: number): string {
  switch (trigger) {
    case 'ace': return 'ACE'
    case 'multikill': return `${killCount ?? panels}K`
    case 'clutch': return 'CLUTCH'
    case 'kill': return 'KILL'
    case 'objective': return 'OBJECTIVE'
    default: return 'HIGHLIGHT'
  }
}

export function thumbnailMeta(agent: string | null, map: string | null): string {
  return [agent, map].map(sanitizeThumbnailText).filter(Boolean).join('  /  ')
}

/**
 * Frames to grab. Uses the same per-kill VOD offsets the clip window was cut from
 * (`clipEvents[].vod_offset_ms`), each nudged by KILL_EMBLEM_DELAY_MS. Without per-kill
 * timing, falls back to the clip's single moment (`momentOffsetMs`, else `fallbackMs`).
 */
export function selectThumbnailFrameTimes(opts: {
  clipEvents: ClipRecord['clipEvents']
  momentOffsetMs: number | null
  fallbackMs: number
  vodDurationMs?: number | null
  multiKill: boolean
}): number[] {
  const clamp = (ms: number) => {
    const max = opts.vodDurationMs != null && opts.vodDurationMs > 200 ? opts.vodDurationMs - 200 : Infinity
    return Math.max(0, Math.min(Math.round(ms), max))
  }
  const kills = (opts.clipEvents ?? [])
    .filter(e => e.event_type === 'kill' && Number.isFinite(e.vod_offset_ms))
    .map(e => e.vod_offset_ms)
    .sort((a, b) => a - b)
  if (opts.multiKill && kills.length >= 2) {
    return kills.slice(0, MAX_PANELS).map(ms => clamp(ms + KILL_EMBLEM_DELAY_MS))
  }
  const moment = kills[0] ?? opts.momentOffsetMs ?? null
  if (moment != null) return [clamp(moment + KILL_EMBLEM_DELAY_MS)]
  return [clamp(opts.fallbackMs)]
}

export function planClipThumbnail(clip: ThumbClip, fallbackMs: number, vodDurationMs?: number | null): ThumbnailPlan {
  const multiKill = clip.trigger === 'multikill' || clip.trigger === 'ace' || clip.trigger === 'clutch'
  const frameTimesMs = selectThumbnailFrameTimes({
    clipEvents: clip.clipEvents,
    momentOffsetMs: clip.momentOffsetMs,
    fallbackMs,
    vodDurationMs,
    multiKill,
  })
  const style: ThumbnailStyle = frameTimesMs.length >= 2 ? 'kills' : 'single'
  return {
    style,
    frameTimesMs,
    label: thumbnailLabel(clip.trigger, clip.killCount, frameTimesMs.length),
    meta: thumbnailMeta(clip.agent, clip.map),
    game: clip.game ?? 'valorant',
  }
}

// ── Layout ────────────────────────────────────────────────────────────────────

export interface Cell { x: number; y: number; w: number; h: number }

/**
 * Wide panel columns. Panel 1 is wider and its crosshair sits right of centre, so the big
 * label (bottom-left) has room beside the first kill emblem instead of covering it.
 */
export function wideColumns(panels: number): Cell[] {
  const n = Math.max(1, Math.min(MAX_PANELS, panels))
  if (n === 1) return [{ x: 0, y: 0, w: WIDE_W, h: WIDE_H }]
  const firstShare = n === 2 ? 0.5 : n === 3 ? 0.42 : n === 4 ? 0.37 : 0.33
  const first = Math.round((WIDE_W * firstShare) / 2) * 2
  const rest = Math.floor((WIDE_W - first) / (n - 1) / 2) * 2
  const cells: Cell[] = [{ x: 0, y: 0, w: first, h: WIDE_H }]
  for (let i = 1; i < n; i++) {
    const x = first + rest * (i - 1)
    cells.push({ x, y: 0, w: i === n - 1 ? WIDE_W - x : rest, h: WIDE_H })
  }
  return cells
}

/** Vertical cover grid: 1080x1080 square starting at y=180. */
export const VERT_GRID_Y = 180
export function verticalCells(panels: number): Cell[] {
  const n = Math.max(1, Math.min(MAX_PANELS, panels))
  const Y = VERT_GRID_Y
  const S = VERT_W
  switch (n) {
    case 1: return [{ x: 0, y: Y, w: S, h: S }]
    case 2: return [{ x: 0, y: Y, w: S, h: S / 2 }, { x: 0, y: Y + S / 2, w: S, h: S / 2 }]
    case 3: return [0, 1, 2].map(i => ({ x: 0, y: Y + i * 360, w: S, h: 360 }))
    case 4: return [
      { x: 0, y: Y, w: 540, h: 540 }, { x: 540, y: Y, w: 540, h: 540 },
      { x: 0, y: Y + 540, w: 540, h: 540 }, { x: 540, y: Y + 540, w: 540, h: 540 },
    ]
    default: return [
      { x: 0, y: Y, w: 540, h: 540 }, { x: 540, y: Y, w: 540, h: 540 },
      { x: 0, y: Y + 540, w: 360, h: 540 }, { x: 360, y: Y + 540, w: 360, h: 540 }, { x: 720, y: Y + 540, w: 360, h: 540 },
    ]
  }
}

/**
 * Crop around the crosshair + kill-emblem area for a cell of `w`x`h`. The crop keeps the
 * cell's aspect, is at most `maxH` of the frame height, centres vertically at `centerY`
 * (between crosshair 0.5 and Valorant's emblem ~0.79) and puts the crosshair at `anchorX`
 * across the panel. Expressions use iw/ih so any source resolution works.
 */
export function cropFilter(w: number, h: number, opts: { maxH?: number; centerY?: number; anchorX?: number } = {}): string {
  const maxH = opts.maxH ?? 0.8
  const centerY = opts.centerY ?? 0.58
  const anchorX = opts.anchorX ?? 0.5
  const a = Number((w / h).toFixed(5))
  const cw = `min(iw\\,ih*${maxH}*${a})`
  const ch = `min(ih*${maxH}\\,iw/${a})`
  return `crop=w='${cw}':h='${ch}':x='max(0\\,min(iw-ow\\,iw*0.5-ow*${anchorX}))':y='max(0\\,min(ih-oh\\,ih*${centerY}-oh*0.5))',scale=${w}:${h}`
}

/** Font size so `text` fits `maxWidth` (Big Shoulders 900 caps are ~0.5em wide). */
export function fitFontSize(text: string, maxWidth: number, maxSize: number, minSize = 60): number {
  const em = Math.max(1, text.length) * 0.5
  return Math.max(minSize, Math.min(maxSize, Math.floor(maxWidth / em)))
}

/** drawtext with the bundled font (ffmpeg runs with cwd = font dir, so no path escaping). */
function text(value: string, size: number, x: string | number, y: string | number, extra = ''): string {
  // Text is sanitised to [A-Z0-9 /&.-]; quote it so spaces and '/' pass through the graph parser.
  return `drawtext=fontfile=${THUMBNAIL_FONT_FILE}:expansion=none:text='${value}':fontsize=${size}:x=${x}:y=${y}${extra}`
}

const GRADE = 'eq=saturation=1.22:contrast=1.07'

/**
 * One filter graph making both images. Inputs: 0..n-1 = frames (seeked source), n = logo PNG.
 * Outputs `[wide]` and `[vert]`.
 */
export function buildThumbnailFilterGraph(plan: ThumbnailPlan): string {
  const n = plan.frameTimesMs.length
  const logo = n
  const accent = THUMBNAIL_ACCENT[plan.game] ?? THUMBNAIL_ACCENT.valorant
  const parts: string[] = []
  const label = sanitizeThumbnailText(plan.label) || 'CLIP'
  const meta = sanitizeThumbnailText(plan.meta)

  // Each frame feeds the wide image and the vertical cover (input 0 also feeds the blurred bg).
  for (let i = 0; i < n; i++) parts.push(`[${i}:v]split=${i === 0 ? 3 : 2}[w${i}][v${i}]${i === 0 ? '[bgsrc]' : ''}`)
  parts.push(`[${logo}:v]format=rgba,split[lw][lv]`)

  // ── Wide 1280x720 ──
  if (plan.style === 'kills') {
    const cols = wideColumns(n)
    cols.forEach((c, i) => {
      parts.push(`[w${i}]${cropFilter(c.w, c.h, { maxH: 0.8, centerY: 0.58, anchorX: i === 0 ? 0.68 : 0.5 })},${GRADE}[p${i}]`)
    })
    parts.push(`${cols.map((_, i) => `[p${i}]`).join('')}hstack=inputs=${n},vignette=PI/5[wbg]`)
    // Dark fade: full under panel 1 (behind the label), lighter elsewhere (keeps emblems + logo readable).
    const p1 = cols[0].w
    parts.push(`color=c=black@0.0:s=${WIDE_W}x${WIDE_H},format=rgba,geq=r=0:g=0:b=0:a='235*pow(max(0\\,(Y-360)/360)\\,1.3)*if(lt(X\\,${p1})\\,1\\,0.5)'[wshade]`)
    parts.push('[wbg][wshade]overlay=0:0[wb1]')
    const draws: string[] = []
    cols.slice(1).forEach(c => draws.push(`drawbox=x=${c.x - 2}:y=0:w=4:h=${WIDE_H}:color=${accent}@0.9:t=fill`))
    cols.forEach((c, i) => draws.push(text(String(i + 1), 46, c.x + 20, 16, ':fontcolor=white@0.92:shadowcolor=black@0.5:shadowy=3')))
    // Label sits left of panel 1's emblem (crosshair at 68% of the panel, emblem radius ~60px).
    const budget = Math.round(p1 * 0.68) - 70 - 40
    const size = fitFontSize(label, budget, 200)
    draws.push(`drawbox=x=46:y=${636 - Math.round(size * 0.82) - 26}:w=70:h=8:color=${accent}@1:t=fill`)
    draws.push(text(label, size, 40, `${636}-${Math.round(size * 0.82)}`, ':fontcolor=white:shadowcolor=black@0.6:shadowy=6'))
    if (meta) draws.push(text(meta, 40, 46, 652, ':fontcolor=white@0.9:shadowcolor=black@0.6:shadowy=3'))
    parts.push(`[wb1]${draws.join(',')}[wb2]`)
  } else {
    parts.push(`[w0]${cropFilter(WIDE_W, WIDE_H, { maxH: 0.8, centerY: 0.52 })},${GRADE}[wbg]`)
    parts.push(`color=c=black@0.0:s=${WIDE_W}x${WIDE_H},format=rgba,geq=r=0:g=0:b=0:a='235*pow(max(0\\,(Y-300)/420)\\,1.4)'[wshade]`)
    parts.push('[wbg][wshade]overlay=0:0[wb1]')
    // One frame: keep the word modest so the kill itself stays the hero.
    const size = fitFontSize(label, 760, 160)
    const draws = [
      `drawbox=x=66:y=${640 - Math.round(size * 0.82) - 26}:w=70:h=8:color=${accent}@1:t=fill`,
      text(label, size, 56, `640-${Math.round(size * 0.82)}`, ':fontcolor=white:shadowcolor=black@0.5:shadowy=6'),
    ]
    if (meta) draws.push(text(meta, 46, 64, 652, ':fontcolor=white@0.88'))
    parts.push(`[wb1]${draws.join(',')}[wb2]`)
  }
  parts.push('[lw]scale=-1:40,colorchannelmixer=aa=0.92[lgw]')
  parts.push('[wb2][lgw]overlay=W-w-36:H-h-36,format=yuvj420p[wide]')

  // ── Vertical 1080x1920 cover ──
  const cells = verticalCells(n)
  parts.push(`[bgsrc]scale=${VERT_W}:${VERT_H}:force_original_aspect_ratio=increase,crop=${VERT_W}:${VERT_H},boxblur=40:2,eq=brightness=-0.3[vbg]`)
  let prev = 'vbg'
  cells.forEach((c, i) => {
    parts.push(`[v${i}]${cropFilter(c.w, c.h, { maxH: 0.78, centerY: 0.6 })},${GRADE}[q${i}]`)
    parts.push(`[${prev}][q${i}]overlay=${c.x}:${c.y}[vc${i}]`)
    prev = `vc${i}`
  })
  const vdraws: string[] = []
  // Dividers on inner edges only.
  for (const c of cells) {
    if (c.x > 0) vdraws.push(`drawbox=x=${c.x - 2}:y=${c.y}:w=4:h=${c.h}:color=${accent}@0.9:t=fill`)
    if (c.y > VERT_GRID_Y) vdraws.push(`drawbox=x=${c.x}:y=${c.y - 2}:w=${c.w}:h=4:color=${accent}@0.9:t=fill`)
  }
  if (n > 1) cells.forEach((c, i) => vdraws.push(text(String(i + 1), 60, c.x + 24, c.y + 18, ':fontcolor=white@0.92:shadowcolor=black@0.5:shadowy=3')))
  const vSize = fitFontSize(label, 900, n > 1 ? 330 : 240)
  vdraws.push(`drawbox=x=84:y=1340:w=110:h=12:color=${accent}@1:t=fill`)
  vdraws.push(text(label, vSize, 74, `1372+${330 - vSize}*0.6`, ':fontcolor=white:shadowcolor=black@0.55:shadowy=10'))
  if (meta) vdraws.push(text(meta, 72, 84, 1660, ':fontcolor=white@0.9'))
  parts.push(`[${prev}]${vdraws.join(',')}[vt]`)
  parts.push('[lv]scale=-1:62,colorchannelmixer=aa=0.92[lgv]')
  parts.push('[vt][lgv]overlay=84:H-h-90,format=yuvj420p[vert]')

  return parts.join(';\n')
}

/**
 * Full ffmpeg argv (minus the binary). Each frame is its own `-ss` seeked input, so only a
 * few frames are decoded; one call writes both JPEGs.
 */
export function buildThumbnailArgs(opts: {
  sourcePath: string
  plan: ThumbnailPlan
  logoPath: string
  widePath: string
  coverPath: string
}): string[] {
  const inputs = opts.plan.frameTimesMs.flatMap(ms => ['-ss', (Math.max(0, ms) / 1000).toFixed(3), '-i', opts.sourcePath])
  return [
    '-y',
    ...inputs,
    '-i', opts.logoPath,
    '-filter_complex', buildThumbnailFilterGraph(opts.plan),
    '-map', '[wide]', '-frames:v', '1', '-q:v', '3', opts.widePath,
    '-map', '[vert]', '-frames:v', '1', '-q:v', '3', opts.coverPath,
  ]
}

/** Folder holding the bundled thumbnail font (dev + packaged). */
export function thumbnailFontDir(): string {
  const base = app.isPackaged
    ? join(process.resourcesPath, 'branding')
    : join(app.getAppPath(), 'resources', 'branding')
  return join(base, 'fonts')
}

export function isThumbnailRenderAvailable(): boolean {
  return existsSync(join(thumbnailFontDir(), THUMBNAIL_FONT_FILE)) && existsSync(watermarkLogoPath())
}

/** Local path of the vertical cover next to the clip. */
export function clipCoverPath(clipsDir: string, clipId: string): string {
  return join(clipsDir, `${clipId}_cover.jpg`)
}

import { app } from 'electron'
import { join } from 'path'
import { existsSync } from 'fs'
import type { ClipGame } from './clip-game'
import type { ClipTrigger } from './clip-store'

/** Logo height as a share of the frame height (so it looks the same at 720p and 1440p). */
export const WATERMARK_HEIGHT_RATIO = 0.045
/** Gap from the frame edge as a share of the frame height. */
export const WATERMARK_MARGIN_RATIO = 0.02
/** Logo opacity — visible, but gameplay stays readable through it. */
export const WATERMARK_OPACITY = 0.7
/** Frame height assumed when the source cannot be probed. */
export const WATERMARK_FALLBACK_FRAME_HEIGHT = 1080

export type WatermarkCorner = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right'

export interface WatermarkPlacement {
  corner: WatermarkCorner
  /**
   * Extra gap from the top/bottom edge (share of frame height) on top of the normal margin,
   * to clear HUD that sits along that edge.
   */
  edgeClearance: number
}

/**
 * Per-game corner, chosen to stay clear of the default HUD:
 * - Valorant: bottom-right (owner's pick; weapon/ammo sits bottom-centre-right, kept small).
 * - CS2: bottom-left, raised above the health/armour bar (radar + money top-left,
 *   kill feed top-right, ammo bottom-right).
 * - League: top-left (minimap bottom-right, items/abilities bottom-centre, score top-right).
 * - Deadlock: top-right (items/abilities along the bottom, health bottom-left).
 * Unchecked against real frames for CS2 / League / Deadlock — adjust here only.
 */
export const WATERMARK_PLACEMENT: Record<ClipGame, WatermarkPlacement> = {
  valorant: { corner: 'bottom-right', edgeClearance: 0 },
  cs2: { corner: 'bottom-left', edgeClearance: 0.09 },
  lol: { corner: 'top-left', edgeClearance: 0 },
  deadlock: { corner: 'top-right', edgeClearance: 0 },
}

/** Clip types made to be shared. Death clips and AI-review inputs stay unbranded. */
const SHAREABLE_TRIGGERS: ReadonlySet<ClipTrigger> = new Set<ClipTrigger>([
  'kill', 'multikill', 'ace', 'clutch', 'hotkey', 'objective',
])

export function isShareableClipTrigger(trigger: ClipTrigger | null | undefined): boolean {
  return !!trigger && SHAREABLE_TRIGGERS.has(trigger)
}

/** Free: always branded. Pro: "Show UpForge logo on clips" setting, default on. */
export function clipWatermarkEnabled(isPro: boolean, showLogoSetting: boolean | null | undefined): boolean {
  return !isPro || showLogoSetting !== false
}

/** Bundled white UpForge logo (icon + wordmark) for the FFmpeg overlay (dev + packaged). */
export function watermarkLogoPath(): string {
  const base = app.isPackaged
    ? join(process.resourcesPath, 'branding')
    : join(app.getAppPath(), 'resources', 'branding')
  return join(base, 'upforge-logo-white.png')
}

export function isWatermarkAvailable(): boolean {
  return existsSync(watermarkLogoPath())
}

/** Logo height in pixels for a frame height (even, never tiny). */
export function watermarkLogoHeightPx(frameHeight: number): number {
  const h = Number.isFinite(frameHeight) && frameHeight > 0 ? frameHeight : WATERMARK_FALLBACK_FRAME_HEIGHT
  return Math.max(16, Math.round((h * WATERMARK_HEIGHT_RATIO) / 2) * 2)
}

function overlayPosition(placement: WatermarkPlacement): string {
  const margin = `H*${WATERMARK_MARGIN_RATIO}`
  const edge = `H*${Number((WATERMARK_MARGIN_RATIO + placement.edgeClearance).toFixed(4))}`
  const x = placement.corner.endsWith('right') ? `W-w-${margin}` : margin
  const y = placement.corner.startsWith('bottom') ? `H-h-${edge}` : edge
  return `x=${x}:y=${y}`
}

/** `overlay` x/y for the game's logo corner (for graphs that build their own overlay chain). */
export function clipWatermarkOverlayPosition(game?: ClipGame | null): string {
  return overlayPosition(WATERMARK_PLACEMENT[game ?? 'valorant'] ?? WATERMARK_PLACEMENT.valorant)
}

/**
 * FFmpeg `-filter_complex` for a static logo overlay. Input 0 is the video, input 1 the logo
 * PNG (plain `-i`, no loop: overlay repeats the last logo frame). Output label is `[v]`.
 * `preFilter` (e.g. a scale/pad) runs on the video first; `frameHeight` is the height the
 * logo is overlaid on (after `preFilter`).
 */
export function buildClipWatermarkFilterComplex(opts: {
  frameHeight: number
  game?: ClipGame | null
  preFilter?: string
}): string {
  const placement = WATERMARK_PLACEMENT[opts.game ?? 'valorant'] ?? WATERMARK_PLACEMENT.valorant
  const logoH = watermarkLogoHeightPx(opts.frameHeight)
  const base = opts.preFilter ? `[0:v]${opts.preFilter}[base];` : ''
  const baseLabel = opts.preFilter ? '[base]' : '[0:v]'
  return [
    base,
    `[1:v]scale=-2:${logoH},format=rgba,colorchannelmixer=aa=${WATERMARK_OPACITY}[wm];`,
    `${baseLabel}[wm]overlay=${overlayPosition(placement)}:format=auto,format=yuv420p[v]`,
  ].join('')
}

/**
 * Physical pixel size of the screen the game is captured from, so recording never
 * upscales past it. Best effort: a numbered monitor override uses that Electron display
 * when it exists, otherwise the primary display. Returns null when Electron can't say.
 */
import { screen } from 'electron'

export interface DisplayPixels {
  width: number
  height: number
}

interface DisplayLike {
  size: { width: number; height: number }
  scaleFactor: number
}

export function displayPixels(display: DisplayLike | null | undefined): DisplayPixels | null {
  if (!display?.size) return null
  const scale = display.scaleFactor > 0 ? display.scaleFactor : 1
  const width = Math.round(display.size.width * scale)
  const height = Math.round(display.size.height * scale)
  return width > 0 && height > 0 ? { width, height } : null
}

export function pickCaptureDisplay(
  displays: readonly DisplayLike[],
  primary: DisplayLike | null,
  captureMonitor: 'auto' | number | undefined,
): DisplayLike | null {
  if (typeof captureMonitor === 'number' && displays[captureMonitor]) return displays[captureMonitor]
  return primary
}

export function captureDisplayPixels(captureMonitor?: 'auto' | number): DisplayPixels | null {
  try {
    if (!screen?.getPrimaryDisplay) return null
    return displayPixels(pickCaptureDisplay(screen.getAllDisplays(), screen.getPrimaryDisplay(), captureMonitor))
  } catch {
    return null
  }
}

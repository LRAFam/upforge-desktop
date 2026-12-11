import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: { isPackaged: false, getAppPath: () => '/app' } }))

import {
  WATERMARK_PLACEMENT,
  buildClipWatermarkFilterComplex,
  clipWatermarkEnabled,
  isShareableClipTrigger,
  watermarkLogoHeightPx,
} from './clip-watermark'

describe('clip watermark', () => {
  it('is always on for free, a default-on setting for Pro', () => {
    expect(clipWatermarkEnabled(false, false)).toBe(true)
    expect(clipWatermarkEnabled(false, undefined)).toBe(true)
    expect(clipWatermarkEnabled(true, undefined)).toBe(true)
    expect(clipWatermarkEnabled(true, true)).toBe(true)
    expect(clipWatermarkEnabled(true, false)).toBe(false)
  })

  it('brands shareable clip types only — death clips and manual cuts stay clean', () => {
    for (const t of ['kill', 'multikill', 'ace', 'clutch', 'hotkey', 'objective'] as const) {
      expect(isShareableClipTrigger(t)).toBe(true)
    }
    expect(isShareableClipTrigger('death')).toBe(false)
    expect(isShareableClipTrigger('manual')).toBe(false)
    expect(isShareableClipTrigger(null)).toBe(false)
  })

  it('sizes the logo to ~4.5% of the frame height', () => {
    expect(watermarkLogoHeightPx(1080)).toBe(48)
    expect(watermarkLogoHeightPx(720)).toBe(32)
    expect(watermarkLogoHeightPx(1440)).toBe(64)
    expect(watermarkLogoHeightPx(0)).toBe(48)
  })

  it('builds a static overlay (no geq / per-frame eval) at 70% opacity', () => {
    const f = buildClipWatermarkFilterComplex({ frameHeight: 1080, game: 'valorant' })
    expect(f).toBe(
      '[1:v]scale=-2:48,format=rgba,colorchannelmixer=aa=0.7[wm];'
      + '[0:v][wm]overlay=x=W-w-H*0.02:y=H-h-H*0.02:format=auto,format=yuv420p[v]',
    )
    expect(f).not.toMatch(/geq|eval=frame|sin\(/)
  })

  it('puts the logo in a per-game corner', () => {
    const pos = (game: 'valorant' | 'cs2' | 'lol' | 'deadlock') =>
      buildClipWatermarkFilterComplex({ frameHeight: 1080, game }).match(/overlay=(x=[^:]+:y=[^:]+)/)![1]
    expect(pos('valorant')).toBe('x=W-w-H*0.02:y=H-h-H*0.02')
    expect(pos('lol')).toBe('x=H*0.02:y=H*0.02')
    expect(pos('deadlock')).toBe('x=W-w-H*0.02:y=H*0.02')
    expect(pos('cs2')).toMatch(/^x=H\*0\.02:y=H-h-H\*0\.11/)
    expect(Object.keys(WATERMARK_PLACEMENT).sort()).toEqual(['cs2', 'deadlock', 'lol', 'valorant'])
  })

  it('runs a pre-filter (upload scale/pad) before the overlay', () => {
    const f = buildClipWatermarkFilterComplex({ frameHeight: 720, game: 'valorant', preFilter: 'scale=1280:720' })
    expect(f.startsWith('[0:v]scale=1280:720[base];[1:v]scale=-2:32,')).toBe(true)
    expect(f).toContain('[base][wm]overlay=')
  })
})

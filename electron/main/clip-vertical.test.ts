import { describe, expect, it, vi } from 'vitest'
vi.mock('electron', () => ({ app: {} }))
import {
  buildVerticalExportArgs,
  buildVerticalFilterComplex,
  isVerticalMode,
  verticalFileName,
  verticalNeedsLogo,
} from './clip-vertical'

/** Filters in the Windows build we ship (Gyan essentials 7.1.1). */
const SHIPPED_FILTERS = new Set(['split', 'scale', 'crop', 'boxblur', 'colorchannelmixer', 'setsar', 'overlay', 'format'])

function filtersUsed(graph: string): string[] {
  return graph.split(/[;,]/).map(f => f.replace(/\[[^\]]*\]/g, '').split('=')[0].trim()).filter(Boolean)
}

describe('vertical filter graph', () => {
  it('blur: whole frame centred over a blurred fill, 1080x1920, logo in the top band', () => {
    const g = buildVerticalFilterComplex({ mode: 'blur', watermark: true })
    expect(g).toContain('boxblur=')
    expect(g).toContain('scale=1080:1920')
    expect(g).toContain('[fgsrc]scale=1080:-2')
    expect(g).toContain('[bg][fg]overlay=(W-w)/2:(H-h)/2[base]')
    expect(g).toContain('[1:v]scale=-2:64')
    expect(g).toMatch(/\[base\]\[wm\]overlay=x=\(W-w\)\/2:y=H\*0\.2-h\/2.*\[v\]$/)
  })

  it('crop: centre of the frame fills the screen', () => {
    const g = buildVerticalFilterComplex({ mode: 'crop', watermark: false })
    expect(g).toBe('[0:v]scale=-2:1920,crop=1080:1920,setsar=1[base];[base]format=yuv420p[v]')
  })

  it('uses only filters the shipped ffmpeg has', () => {
    for (const mode of ['blur', 'crop'] as const) {
      for (const f of filtersUsed(buildVerticalFilterComplex({ mode, watermark: true }))) {
        expect(SHIPPED_FILTERS.has(f), f).toBe(true)
      }
    }
  })
})

describe('vertical export args', () => {
  it('adds the logo input only with a logo, keeps audio optional, encodes with libx264 for the encoder fallback', () => {
    const withLogo = buildVerticalExportArgs({ sourcePath: 'in.mp4', outputPath: 'out.mp4', mode: 'blur', logoPath: 'logo.png' })
    expect(withLogo.slice(0, 5)).toEqual(['-y', '-i', 'in.mp4', '-i', 'logo.png'])
    expect(withLogo).toContain('libx264')
    expect(withLogo).toContain('0:a:0?')
    expect(withLogo.at(-1)).toBe('out.mp4')

    const plain = buildVerticalExportArgs({ sourcePath: 'in.mp4', outputPath: 'out.mp4', mode: 'crop', logoPath: null })
    expect(plain.filter(a => a === '-i')).toHaveLength(1)
    expect(plain[plain.indexOf('-filter_complex') + 1]).not.toContain('[1:v]')
  })
})

describe('verticalNeedsLogo', () => {
  it('follows the logo setting; crop always re-adds it (the corner logo is cut off)', () => {
    expect(verticalNeedsLogo({ mode: 'crop', watermarkOn: true, clipWatermarked: true })).toBe(true)
    expect(verticalNeedsLogo({ mode: 'blur', watermarkOn: true, clipWatermarked: false })).toBe(true)
    expect(verticalNeedsLogo({ mode: 'blur', watermarkOn: true, clipWatermarked: true })).toBe(false)
    expect(verticalNeedsLogo({ mode: 'crop', watermarkOn: false, clipWatermarked: false })).toBe(false)
  })
})

describe('helpers', () => {
  it('names and modes', () => {
    expect(verticalFileName('upforge-clutch-jett-ascent-abc123de.mp4')).toBe('upforge-clutch-jett-ascent-abc123de-vertical.mp4')
    expect(isVerticalMode('blur')).toBe(true)
    expect(isVerticalMode('crop')).toBe(true)
    expect(isVerticalMode('stretch')).toBe(false)
  })
})

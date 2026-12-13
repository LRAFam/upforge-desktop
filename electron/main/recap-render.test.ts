import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: { isPackaged: false, getAppPath: () => '/app' } }))

import {
  RECAP_END_CARD_SEC,
  RECAP_MAX_SEGMENT_SEC,
  type RecapSegment,
  buildRecapRenderArgs,
  clipRecapWindow,
  orderRecapSegments,
  recapFrameSize,
  recapRenderTimeoutMs,
  recapTotalSec,
} from './recap-render'

function seg(over: Partial<RecapSegment>): RecapSegment {
  return { path: '/c/a.mp4', startSec: 0, durationSec: 8, watermark: false, hasAudio: true, timeMs: null, rank: 0, ...over }
}

describe('recap render plan', () => {
  it('picks the top-ranked moments, then plays them in match order', () => {
    const items = [
      { id: 'late-best', timeMs: 900_000, rank: 9 },
      { id: 'early-low', timeMs: 60_000, rank: 1 },
      { id: 'mid', timeMs: 400_000, rank: 5 },
      { id: 'unknown-time', timeMs: null, rank: 7 },
    ]
    expect(orderRecapSegments(items, 3).map((i) => i.id)).toEqual(['mid', 'late-best', 'unknown-time'])
    expect(orderRecapSegments(items, 0)).toEqual([])
  })

  it('plays short clips whole and cuts long clutches down around the last kill', () => {
    expect(clipRecapWindow(12, 8)).toEqual({ startSec: 0, durationSec: 12 })
    expect(clipRecapWindow(90, 70)).toEqual({ startSec: 53, durationSec: RECAP_MAX_SEGMENT_SEC })
    // Unknown anchor: keep the end (the clutch is won at the end).
    expect(clipRecapWindow(90, null)).toEqual({ startSec: 70, durationSec: RECAP_MAX_SEGMENT_SEC })
    // Early anchor never starts before 0.
    expect(clipRecapWindow(90, 2)).toEqual({ startSec: 0, durationSec: RECAP_MAX_SEGMENT_SEC })
  })

  it('caps the frame at 1080p 16:9', () => {
    expect(recapFrameSize(1440)).toEqual({ width: 1920, height: 1080 })
    expect(recapFrameSize(720)).toEqual({ width: 1280, height: 720 })
    expect(recapFrameSize(null)).toEqual({ width: 1920, height: 1080 })
  })

  it('bounds the render timeout', () => {
    expect(recapRenderTimeoutMs(10)).toBe(180_000)
    expect(recapRenderTimeoutMs(100)).toBe(600_000)
    expect(recapRenderTimeoutMs(1000)).toBe(900_000)
  })

  it('re-encodes (no stream copy), brands only unbranded moments, and ends on the card', () => {
    const plan = {
      segments: [
        seg({ path: '/c/kill.mp4', watermark: false }),
        seg({ path: '/rec.mp4', startSec: 116, durationSec: 13, watermark: true, hasAudio: false }),
      ],
      outputPath: '/c/out.mp4',
      width: 1920,
      height: 1080,
      game: 'valorant' as const,
      logoPath: '/b/logo.png',
      fontAvailable: true,
    }
    const args = buildRecapRenderArgs(plan)
    expect(args).not.toContain('copy')
    expect(args.slice(args.indexOf('-c:v'), args.indexOf('-c:v') + 2)).toEqual(['-c:v', 'libx264'])
    expect(args).toContain('veryfast')
    expect(args.join(' ')).toContain('-ss 116 -t 13 -i /rec.mp4')
    const graph = args[args.indexOf('-filter_complex') + 1]
    // One watermark overlay + one end-card logo from a single logo input.
    expect(graph).toContain('[2:v]format=rgba,split=2[lg0][lg1]')
    expect(graph.match(/colorchannelmixer/g)).toHaveLength(1)
    expect(graph).toContain('[f1][wm0]overlay=')
    expect(graph).toContain('[0:v]scale=1920:1080')
    // Moment without audio gets silence so the concat stays in sync.
    expect(graph).toContain('anullsrc=r=48000:cl=stereo,atrim=duration=13')
    expect(graph).toContain("text='UPFORGE.GG'")
    expect(graph).toContain(`d=${RECAP_END_CARD_SEC}`)
    expect(graph).toContain('concat=n=3:v=1:a=1[outv][outa]')
    expect(recapTotalSec(plan)).toBe(8 + 13 + RECAP_END_CARD_SEC)
  })

  it('still renders a text end-card when the logo or font is missing', () => {
    const args = buildRecapRenderArgs({
      segments: [seg({ watermark: true })],
      outputPath: '/c/out.mp4', width: 1280, height: 720, game: 'cs2', logoPath: null, fontAvailable: false,
    })
    const graph = args[args.indexOf('-filter_complex') + 1]
    expect(graph).not.toContain('overlay')
    expect(graph).not.toContain('drawtext')
    expect(graph).toContain('concat=n=2:v=1:a=1')
  })
})

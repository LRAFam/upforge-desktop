import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: { isPackaged: false, getAppPath: () => '/app' } }))

import {
  KILL_EMBLEM_DELAY_MS,
  THUMBNAIL_ACCENT,
  THUMBNAIL_FONT_FILE,
  WIDE_W,
  buildThumbnailArgs,
  buildThumbnailFilterGraph,
  clipGetsStyledThumbnail,
  fitFontSize,
  planClipThumbnail,
  sanitizeThumbnailText,
  selectThumbnailFrameTimes,
  verticalCells,
  wideColumns,
} from './clip-thumbnail'

const kills = (...ms: number[]) => ms.map(m => ({ event_type: 'kill' as const, clip_offset_ms: m - 1000, vod_offset_ms: m }))
const base = { agent: 'Jett', map: 'Bind', momentOffsetMs: null, killCount: null, game: 'valorant' as const }

describe('clip thumbnail plan', () => {
  it('one panel per kill for multi-kills, framed just after each kill (sorted)', () => {
    const plan = planClipThumbnail({ ...base, trigger: 'multikill', killCount: 4, clipEvents: kills(38_200, 11_200, 35_700, 36_700) }, 0)
    expect(plan.style).toBe('kills')
    expect(plan.frameTimesMs).toEqual([11_200, 35_700, 36_700, 38_200].map(ms => ms + KILL_EMBLEM_DELAY_MS))
    expect(plan.label).toBe('4K')
    expect(plan.meta).toBe('JETT  /  BIND')
  })

  it('3K = 3 panels, ace = 5, never more than 5', () => {
    expect(planClipThumbnail({ ...base, trigger: 'multikill', killCount: 3, clipEvents: kills(1000, 2000, 3000) }, 0).frameTimesMs).toHaveLength(3)
    const ace = planClipThumbnail({ ...base, trigger: 'ace', killCount: 6, clipEvents: kills(1, 2, 3, 4, 5, 6).map(e => ({ ...e, vod_offset_ms: e.vod_offset_ms * 1000 })) }, 0)
    expect(ace.frameTimesMs).toHaveLength(5)
    expect(ace.label).toBe('ACE')
  })

  it('clutch uses kill panels and the CLUTCH label', () => {
    const plan = planClipThumbnail({ ...base, trigger: 'clutch', killCount: 2, clipEvents: kills(5000, 9000) }, 0)
    expect(plan.style).toBe('kills')
    expect(plan.label).toBe('CLUTCH')
  })

  it('single kill → one full frame (style A) at the kill', () => {
    const plan = planClipThumbnail({ ...base, trigger: 'kill', clipEvents: kills(20_000) }, 0)
    expect(plan.style).toBe('single')
    expect(plan.frameTimesMs).toEqual([20_000 + KILL_EMBLEM_DELAY_MS])
    expect(plan.label).toBe('KILL')
  })

  it('multi-kill without per-kill timing falls back to the single moment frame', () => {
    const plan = planClipThumbnail({ ...base, trigger: 'multikill', killCount: 3, clipEvents: null, momentOffsetMs: 7000 }, 0)
    expect(plan.style).toBe('single')
    expect(plan.frameTimesMs).toEqual([7000 + KILL_EMBLEM_DELAY_MS])
    expect(plan.label).toBe('3K')
  })

  it('no timing at all uses the fallback offset; frames never pass the end of the recording', () => {
    expect(selectThumbnailFrameTimes({ clipEvents: null, momentOffsetMs: null, fallbackMs: 4000, multiKill: false })).toEqual([4000])
    expect(selectThumbnailFrameTimes({ clipEvents: kills(9_900), momentOffsetMs: null, fallbackMs: 0, vodDurationMs: 10_000, multiKill: false })).toEqual([9_800])
  })

  it('hotkey and objective clips get style A; death and manual clips are not branded', () => {
    expect(planClipThumbnail({ ...base, trigger: 'hotkey', clipEvents: null, momentOffsetMs: 3000 }, 0).style).toBe('single')
    expect(planClipThumbnail({ ...base, trigger: 'objective', clipEvents: null, momentOffsetMs: 3000 }, 0).label).toBe('OBJECTIVE')
    expect(clipGetsStyledThumbnail('death')).toBe(false)
    expect(clipGetsStyledThumbnail('manual')).toBe(false)
    expect(clipGetsStyledThumbnail('ace')).toBe(true)
  })

  it('sanitises text drawtext could misread', () => {
    expect(sanitizeThumbnailText("KAY/O: it's 100%")).toBe('KAY/O ITS 100')
    expect(planClipThumbnail({ ...base, agent: null, map: 'Mirage', trigger: 'kill', clipEvents: kills(1) }, 0).meta).toBe('MIRAGE')
  })
})

describe('clip thumbnail layout', () => {
  it('wide columns fill 1280px with a wider first panel for the label', () => {
    for (const n of [2, 3, 4, 5]) {
      const cols = wideColumns(n)
      expect(cols).toHaveLength(n)
      const last = cols[n - 1]
      expect(last.x + last.w).toBe(WIDE_W)
      if (n > 2) expect(cols[0].w).toBeGreaterThan(cols[1].w)
    }
  })

  it('vertical grid: 2 stacked, 3 stacked, 2x2 for 4, 2+3 for 5 — all inside the 1080 square', () => {
    expect(verticalCells(3).map(c => c.h)).toEqual([360, 360, 360])
    expect(verticalCells(4).map(c => [c.x, c.y])).toEqual([[0, 180], [540, 180], [0, 720], [540, 720]])
    const five = verticalCells(5)
    expect(five).toHaveLength(5)
    for (const c of five) expect(c.x + c.w).toBeLessThanOrEqual(1080)
  })

  it('label shrinks to fit beside panel 1 emblem', () => {
    expect(fitFontSize('4K', 300, 200)).toBe(200)
    expect(fitFontSize('CLUTCH', 230, 200)).toBeLessThan(100)
  })
})

describe('clip thumbnail ffmpeg graph', () => {
  it('kills graph: hstack of n panels, n-1 dividers in the game accent, numbers, logo, two outputs', () => {
    const plan = planClipThumbnail({ ...base, trigger: 'multikill', killCount: 4, clipEvents: kills(1000, 2000, 3000, 4000) }, 0)
    const g = buildThumbnailFilterGraph(plan)
    expect(g).toContain('hstack=inputs=4')
    expect(g.match(/drawbox=x=\d+:y=0:w=4:h=720:color=0xFF4655/g)).toHaveLength(3)
    for (const n of ['1', '2', '3', '4']) expect(g).toContain(`text='${n}'`)
    expect(g).toContain("text='4K'")
    expect(g).toContain(`fontfile=${THUMBNAIL_FONT_FILE}`)
    expect(g).toContain('[4:v]format=rgba') // logo is the input after the frames
    expect(g).toMatch(/\[wide\];?$/m)
    expect(g).toMatch(/\[vert\];?$/m)
  })

  it('uses the per-game accent', () => {
    const plan = planClipThumbnail({ ...base, game: 'cs2', trigger: 'multikill', killCount: 3, clipEvents: kills(1000, 2000, 3000) }, 0)
    expect(buildThumbnailFilterGraph(plan)).toContain(THUMBNAIL_ACCENT.cs2)
    expect(buildThumbnailFilterGraph(plan)).not.toContain(THUMBNAIL_ACCENT.valorant)
  })

  it('single graph has no panel stack', () => {
    const plan = planClipThumbnail({ ...base, trigger: 'kill', clipEvents: kills(1000) }, 0)
    const g = buildThumbnailFilterGraph(plan)
    expect(g).not.toContain('hstack')
    expect(g).toContain("text='KILL'")
  })

  it('args: one seeked input per frame, logo last, both JPEGs from one call', () => {
    const plan = planClipThumbnail({ ...base, trigger: 'multikill', killCount: 3, clipEvents: kills(1000, 2500, 4000) }, 0)
    const args = buildThumbnailArgs({ sourcePath: '/v.mp4', plan, logoPath: '/logo.png', widePath: '/w.jpg', coverPath: '/c.jpg' })
    expect(args.filter(a => a === '/v.mp4')).toHaveLength(3)
    expect(args.slice(0, 5)).toEqual(['-y', '-ss', '1.450', '-i', '/v.mp4'])
    expect(args[args.indexOf('/logo.png') - 1]).toBe('-i')
    expect(args.slice(-14)).toEqual([
      '-map', '[wide]', '-frames:v', '1', '-q:v', '3', '/w.jpg',
      '-map', '[vert]', '-frames:v', '1', '-q:v', '3', '/c.jpg',
    ])
  })
})

import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => '/app', getPath: () => '/user' },
  shell: { showItemInFolder: vi.fn() },
}))
vi.mock('@electron-toolkit/utils', () => ({ is: { dev: true } }))
vi.mock('electron-log', () => ({ default: { info: vi.fn(), warn: vi.fn() } }))
vi.mock('fs', async (orig) => {
  const real = await orig<typeof import('fs')>()
  const existsSync = (p: string) => !String(p).includes('missing')
  return { ...real, default: { ...real, existsSync }, existsSync }
})

import { RECAP_CLIP_TITLE, exportMatchRecap } from './recap-export'
import type { ClipRecord } from './clip-store'

function clip(over: Partial<ClipRecord>): ClipRecord {
  return {
    id: 'c', path: '/user/clips/c.mp4', thumbPath: null, trigger: 'kill', map: null, agent: null, durationSeconds: 10,
    round: null, momentOffsetMs: null, clipStartMs: null, clipEvents: null, killCount: null, title: null, savedAt: 0,
    analysisJobId: null, matchId: null, game: 'valorant', gameMode: null, weapon: null, abilitySlot: null,
    uploadStatus: 'local', apiClipId: null, shareToken: null, analysisStatus: 'none', verdict: null, suggestion: null,
    coachingTags: [], overallScore: null, published: false, favorited: false, ...over,
  }
}

describe('exportMatchRecap', () => {
  let renderPrepared: ReturnType<typeof vi.fn>
  let add: ReturnType<typeof vi.fn>
  let update: ReturnType<typeof vi.fn>
  let deps: Parameters<typeof exportMatchRecap>[0]

  beforeEach(() => {
    renderPrepared = vi.fn().mockResolvedValue(undefined)
    add = vi.fn().mockReturnValue({ id: 'recap-clip' })
    update = vi.fn()
    const clips: Record<string, ClipRecord> = {
      clutch: clip({ id: 'clutch', path: '/user/clips/clutch.mp4', trigger: 'clutch', durationSeconds: 90, clipStartMs: 600_000, momentOffsetMs: 660_000, watermarked: true }),
      death: clip({ id: 'death', path: '/user/clips/death.mp4', trigger: 'death', clipStartMs: 100_000 }),
    }
    deps = {
      clipStore: { getById: (id: string) => clips[id], add, update } as never,
      recordingsStore: {
        getById: () => ({ id: 'r', path: '/rec/match.mp4', game: 'valorant', map: 'Ascent', agent: 'Jett', gameMode: 'competitive', matchId: 'm1', jobId: 'j1' }),
      } as never,
      clipExtractor: {
        probe: vi.fn().mockResolvedValue({ ok: true, durationMs: 2_000_000 }),
        probeDurationMs: vi.fn(async (p: string) => (p.includes('clutch') ? 90_000 : p.includes('death') ? 10_000 : 41_500)),
        probeDimensions: vi.fn().mockResolvedValue({ width: 2560, height: 1440 }),
        hasAudioStream: vi.fn().mockResolvedValue(true),
        thumbnail: vi.fn().mockResolvedValue(undefined),
        renderPrepared,
      } as never,
      shouldWatermark: () => true,
    }
  })

  it('renders once in match order, caps the clutch, and saves the recap to Clips', async () => {
    const res = await exportMatchRecap(deps, 'r', [
      { id: 'a', clipId: 'clutch', rank: 9 },
      { id: 'b', videoOffsetMs: 1_200_000, rank: 5 },
      { id: 'c', clipId: 'death', rank: 3 },
    ])
    expect(res).toMatchObject({ ok: true, clipId: 'recap-clip' })
    expect(renderPrepared).toHaveBeenCalledTimes(1)
    const args: string[] = renderPrepared.mock.calls[0][0]
    const inputs = args.flatMap((a, i) => (a === '-i' ? [args[i + 1]] : []))
    expect(inputs.slice(0, 3)).toEqual(['/user/clips/death.mp4', '/user/clips/clutch.mp4', '/rec/match.mp4'])
    // Clutch: 90 s clip, moment at 60 s → last 20 s up to 63 s.
    expect(args.join(' ')).toContain('-ss 43 -t 20 -i /user/clips/clutch.mp4')
    expect(args.join(' ')).toContain('-ss 1196 -t 13 -i /rec/match.mp4')
    expect(args).not.toContain('copy')
    // Clutch already branded: only death clip + raw moment get the logo.
    const graph = args[args.indexOf('-filter_complex') + 1]
    expect(graph).toContain('split=3')
    expect(add).toHaveBeenCalledWith(expect.objectContaining({
      trigger: 'manual', matchId: 'm1', game: 'valorant', map: 'Ascent', durationSeconds: 41.5,
    }))
    expect(update).toHaveBeenCalledWith('recap-clip', { title: RECAP_CLIP_TITLE, watermarked: true })
  })

  it('works from saved clips when the match video is gone', async () => {
    ;(deps.recordingsStore as unknown as { getById: () => unknown }).getById = () => ({ id: 'r', path: '/rec/missing.mp4', game: 'valorant', map: null, agent: null, gameMode: 'x' })
    const res = await exportMatchRecap(deps, 'r', [
      { id: 'b', videoOffsetMs: 1_200_000, rank: 5 },
      { id: 'c', clipId: 'death', rank: 3 },
    ])
    expect(res.ok).toBe(true)
    const args: string[] = renderPrepared.mock.calls[0][0]
    expect(args).not.toContain('/rec/missing.mp4')
  })

  it('does not save a clip when the render fails', async () => {
    renderPrepared.mockRejectedValue(new Error('ffmpeg exited 1'))
    const res = await exportMatchRecap(deps, 'r', [{ id: 'c', clipId: 'death', rank: 3 }])
    expect(res).toEqual({ ok: false, error: 'ffmpeg exited 1' })
    expect(add).not.toHaveBeenCalled()
  })

  it('reports when there is nothing to stitch', async () => {
    expect(await exportMatchRecap(deps, 'r', [])).toEqual({ ok: false, error: 'No recap moments to export' })
  })
})

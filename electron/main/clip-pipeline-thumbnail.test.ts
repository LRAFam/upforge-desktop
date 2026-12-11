import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'

const runtime = vi.hoisted(() => ({ root: '' }))
vi.mock('electron', () => ({ app: { getPath: () => runtime.root, isPackaged: false, getAppPath: () => runtime.root } }))
vi.mock('@electron-toolkit/utils', () => ({ is: { dev: true } }))
vi.mock('./app-notifications', () => ({ showAppNotification: vi.fn() }))
vi.mock('./error-reporter', () => ({ reportError: vi.fn() }))
vi.mock('electron-log', () => ({ default: { warn: vi.fn(), info: vi.fn() } }))

import { ClipPipeline } from './clip-pipeline'
import { ClipStore } from './clip-store'
import type { ClipExtractor, ExtractOptions, ThumbnailOptions } from './clip-extractor'
import type { ThumbnailPlan } from './clip-thumbnail'
import type { KillEvent, MatchData } from './riot-types'

beforeEach(() => { runtime.root = fs.mkdtempSync(path.join(os.tmpdir(), 'upforge-clip-thumb-')) })
afterEach(() => { vi.restoreAllMocks(); fs.rmSync(runtime.root, { recursive: true, force: true }) })

let id = 0
const kill = (round: number, videoOffsetMs: number): KillEvent => ({
  EventID: ++id, EventName: 'ChampionKill', EventTime: null, killerName: 'x', victimName: 'y', assistants: [],
  round, timeSinceGameStartMillis: videoOffsetMs, videoOffsetMs,
} as KillEvent)

function setup(renderFails = false) {
  const source = path.join(runtime.root, 'source.mp4')
  fs.writeFileSync(source, 'recording')
  const store = new ClipStore()
  const extractor = {
    probeWithRetry: vi.fn(async () => ({ ok: true })),
    probeDurationMs: vi.fn(async () => 1_800_000),
    extract: vi.fn(async ({ outputPath }: ExtractOptions) => {
      fs.mkdirSync(path.dirname(outputPath), { recursive: true })
      fs.writeFileSync(outputPath, 'clip')
      return { watermarked: true }
    }),
    thumbnail: vi.fn(async ({ outputPath }: ThumbnailOptions) => { fs.writeFileSync(outputPath, 'plain') }),
    renderClipThumbnails: vi.fn(async (o: { plan: ThumbnailPlan; widePath: string; coverPath: string }) => {
      if (renderFails) throw new Error('drawtext missing')
      fs.writeFileSync(o.widePath, 'wide')
      fs.writeFileSync(o.coverPath, 'cover')
    }),
  }
  const pipeline = new ClipPipeline({
    clipStore: store, clipExtractor: extractor as unknown as ClipExtractor, hotkeyBookmarks: [],
    getRecordingStartTime: () => 0,
    getClipCapture: () => ({ singleKills: true, multiKills: true, aces: true, clutches: false, deaths: true, objectives: true }),
    logActivity: vi.fn(), notifySilent: () => true, notifyMainWindow: vi.fn(),
  })
  return { source, store, extractor, pipeline }
}

const fourK = (): MatchData => {
  const kills = [kill(5, 100_000), kill(5, 124_500), kill(5, 125_500), kill(5, 127_000)]
  return { map: 'Bind', agent: 'Jett', playerKills: kills, playerDeaths: [], killEvents: kills } as unknown as MatchData
}

describe('clip thumbnails in the pipeline', () => {
  it('a 4K gets a 4-panel style C thumbnail + cover from the per-kill offsets of the source recording', async () => {
    const { source, store, extractor, pipeline } = setup()
    await pipeline.extractMatchClips(source, fourK(), null, 'valorant')
    const clip = store.getAll().find(c => c.trigger === 'multikill')!
    const call = extractor.renderClipThumbnails.mock.calls.find(([o]) => o.plan.style === 'kills')![0]
    expect(call.plan.frameTimesMs).toEqual([100_450, 124_950, 125_950, 127_450])
    expect((call as unknown as { sourcePath: string }).sourcePath).toBe(source)
    expect(call.plan.label).toBe('4K')
    expect(clip.thumbPath).toBe(call.widePath)
    expect(clip.coverPath).toBe(call.coverPath)
    expect(fs.readFileSync(clip.coverPath!, 'utf8')).toBe('cover')
  })

  it('a failed render never loses the clip: plain frame thumbnail, no cover', async () => {
    const { source, store, extractor, pipeline } = setup(true)
    await pipeline.extractMatchClips(source, fourK(), null, 'valorant')
    const clip = store.getAll().find(c => c.trigger === 'multikill')!
    expect(fs.existsSync(clip.path)).toBe(true)
    expect(fs.readFileSync(clip.thumbPath!, 'utf8')).toBe('plain')
    expect(clip.coverPath).toBeNull()
    expect(extractor.thumbnail).toHaveBeenCalled()
  })

  it('death clips keep a plain frame and get no cover', async () => {
    const { source, store, extractor, pipeline } = setup()
    const d = kill(2, 60_000)
    await pipeline.extractMatchClips(source, { map: 'Bind', agent: 'Jett', playerKills: [], playerDeaths: [d], killEvents: [d] } as unknown as MatchData, null, 'valorant')
    const clip = store.getAll()[0]
    expect(clip.trigger).toBe('death')
    expect(extractor.renderClipThumbnails).not.toHaveBeenCalled()
    expect(clip.coverPath).toBeNull()
    expect(fs.readFileSync(clip.thumbPath!, 'utf8')).toBe('plain')
  })
})

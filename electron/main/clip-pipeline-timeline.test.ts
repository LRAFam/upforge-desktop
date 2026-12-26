import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'

const runtime = vi.hoisted(() => ({ root: '' }))
vi.mock('electron', () => ({ app: { getPath: () => runtime.root } }))
vi.mock('@electron-toolkit/utils', () => ({ is: { dev: true } }))
vi.mock('./app-notifications', () => ({ showAppNotification: vi.fn() }))
vi.mock('./error-reporter', () => ({ reportError: vi.fn() }))
vi.mock('electron-log', () => ({ default: { warn: vi.fn(), info: vi.fn() } }))

import { ClipPipeline } from './clip-pipeline'
import { ClipStore } from './clip-store'
import type { ClipExtractor, ExtractOptions, ThumbnailOptions } from './clip-extractor'
import type { KillEvent, MatchData } from './riot-types'
import { timelineHasClipMoments } from './clip-timing'

beforeEach(() => { runtime.root = fs.mkdtempSync(path.join(os.tmpdir(), 'upforge-clip-timeline-')) })
afterEach(() => { vi.restoreAllMocks(); fs.rmSync(runtime.root, { recursive: true, force: true }) })

let eventId = 0
const ev = (round: number, videoOffsetMs: number, opts: Partial<KillEvent> = {}): KillEvent => ({
  EventID: ++eventId, EventName: 'ChampionKill', EventTime: null, killerName: 'x', victimName: 'y', assistants: [],
  round, timeSinceGameStartMillis: videoOffsetMs, videoOffsetMs, ...opts,
})

function setup(opts: { recordingStart?: number | null; bookmarks?: number[]; watermark?: boolean } = {}) {
  const source = path.join(runtime.root, 'source.mp4')
  fs.writeFileSync(source, 'recording')
  const store = new ClipStore()
  const extractor = {
    probeWithRetry: vi.fn(async () => ({ ok: true, reason: undefined as string | undefined })),
    probeDurationMs: vi.fn(async () => 1_800_000),
    extract: vi.fn(async ({ outputPath, watermark }: ExtractOptions) => {
      fs.mkdirSync(path.dirname(outputPath), { recursive: true })
      fs.writeFileSync(outputPath, 'clip')
      return { watermarked: !!watermark }
    }),
    thumbnail: vi.fn(async ({ outputPath }: ThumbnailOptions) => { fs.writeFileSync(outputPath, 'thumb') }),
  }
  const logActivity = vi.fn()
  const pipeline = new ClipPipeline({
    recordingUid: 'rec-1',
    clipStore: store, clipExtractor: extractor as unknown as ClipExtractor,
    hotkeyBookmarks: opts.bookmarks ?? [],
    getRecordingStartTime: () => (opts.recordingStart === undefined ? 10_000 : opts.recordingStart),
    getClipCapture: () => ({ singleKills: true, multiKills: true, aces: true, clutches: true, deaths: true, objectives: true }),
    logActivity, notifySilent: () => true, notifyMainWindow: vi.fn(),
    shouldWatermark: opts.watermark === undefined ? undefined : () => opts.watermark!,
  })
  return { source, store, extractor, pipeline, logActivity }
}

function zeroKillTimeline(): MatchData {
  const d1 = ev(0, 60_000)
  const d2 = ev(3, 300_000)
  return { map: 'Ascent', agent: 'Jett', playerKills: [], playerDeaths: [d1, d2], killEvents: [d1, d2] } as unknown as MatchData
}

describe('timeline clips', () => {
  it('a 0-kill match with deaths still gets death clips (match-end path)', async () => {
    const { source, store, extractor, pipeline } = setup()
    expect(await pipeline.extractMatchClips(source, zeroKillTimeline(), null, 'valorant')).toBe(true)
    const clips = store.getAll()
    expect(clips.map(c => c.trigger)).toEqual(['death', 'death'])
    expect(extractor.extract).toHaveBeenCalledTimes(2)
  })

  it('a 0-kill match with deaths still gets death clips (late retry path)', async () => {
    const { source, store, pipeline } = setup()
    const timeline = zeroKillTimeline()
    expect(timelineHasClipMoments(timeline)).toBe(true)
    await pipeline.extractKillClipsOnly(source, timeline, null, 'valorant')
    expect(store.getAll().map(c => c.trigger)).toEqual(['death', 'death'])
  })

  it('death clips run 8 s before to 6 s after, covering the ±5 s stamp drift', async () => {
    const { source, store, extractor, pipeline } = setup()
    await pipeline.extractMatchClips(source, zeroKillTimeline(), null, 'valorant')
    const windows = extractor.extract.mock.calls.map(([o]) => [o.startOffsetMs, o.durationMs])
    expect(windows).toContainEqual([52_000, 14_000])
    const death = store.getAll().find(c => c.momentOffsetMs === 60_000)!
    expect(death.durationSeconds).toBe(14)
    expect(death.clipStartMs).toBe(52_000)
  })

  it('burns the logo into kill clips but not death clips', async () => {
    const { source, store, extractor, pipeline } = setup()
    const kill = ev(1, 120_000)
    const timeline = { ...zeroKillTimeline(), playerKills: [kill] } as unknown as MatchData
    await pipeline.extractMatchClips(source, timeline, null, 'cs2')
    const byTrigger = new Map(extractor.extract.mock.calls.map(([o]) => [o.startOffsetMs, o]))
    const killOpts = byTrigger.get(112_000)!
    expect(killOpts).toMatchObject({ watermark: true, game: 'cs2', durationMs: 14_000 })
    const killClip = store.getAll().find(c => c.trigger === 'kill')!
    expect(killClip.watermarked).toBe(true)
    expect(killClip.clipEvents?.[0]).toMatchObject({ clip_offset_ms: 8_000, vod_offset_ms: 120_000 })
  })

  it('Pro opt-out turns the logo off for every clip', async () => {
    const { source, store, extractor, pipeline } = setup({ watermark: false })
    const timeline = { ...zeroKillTimeline(), playerKills: [ev(1, 120_000)] } as unknown as MatchData
    await pipeline.extractMatchClips(source, timeline, null, 'valorant')
    expect(extractor.extract.mock.calls.every(([o]) => o.watermark === false)).toBe(true)
    expect(store.getAll().every(c => c.watermarked === false)).toBe(true)
  })

  it('3K, ace and clutch rounds share one path for both entry points', async () => {
    const kills = [ev(2, 200_000), ev(2, 205_000), ev(2, 210_000)]
    const timeline = { map: 'Bind', agent: 'Sova', playerKills: kills, playerDeaths: [], killEvents: kills } as unknown as MatchData
    const main = setup()
    await main.pipeline.extractMatchClips(main.source, timeline, null, 'valorant')
    const mainTriggers = main.store.getAll().map(c => [c.trigger, c.killCount])
    fs.rmSync(runtime.root, { recursive: true, force: true })
    runtime.root = fs.mkdtempSync(path.join(os.tmpdir(), 'upforge-clip-timeline-'))
    const late = setup()
    await late.pipeline.extractKillClipsOnly(late.source, timeline, null, 'valorant')
    expect(late.store.getAll().map(c => [c.trigger, c.killCount])).toEqual(mainTriggers)
    expect(mainTriggers).toEqual([['multikill', 3]])
  })

  it('skips hotkey bookmarks when the recording start time is unknown', async () => {
    const { source, store, extractor, pipeline, logActivity } = setup({ recordingStart: null, bookmarks: [1_765_000_000_000] })
    expect(await pipeline.extractMatchClips(source, null, null)).toBe(true)
    expect(extractor.extract).not.toHaveBeenCalled()
    expect(store.getAll()).toEqual([])
    expect(logActivity).toHaveBeenCalledWith('Hotkey clip skipped — recording start time unknown')
  })

  it('places hotkey clips from the recording start and brands them', async () => {
    const { source, store, extractor, pipeline } = setup({ recordingStart: 10_000, bookmarks: [70_000] })
    await pipeline.extractMatchClips(source, null, null)
    expect(extractor.extract.mock.calls[0]![0]).toMatchObject({ startOffsetMs: 35_000, durationMs: 30_000, watermark: true })
    expect(store.getAll()[0]).toMatchObject({ trigger: 'hotkey', momentOffsetMs: 60_000, watermarked: true })
  })

  it('nothing to clip: no kills, no deaths, no objectives', () => {
    expect(timelineHasClipMoments({ playerKills: [], playerDeaths: [], killEvents: [] } as unknown as MatchData)).toBe(false)
    expect(timelineHasClipMoments(null)).toBe(false)
  })
})

describe('clips remember their moment', () => {
  it('a kill, a death and a hotkey clip carry the recording, the match clock and the event', async () => {
    const kill = ev(0, 40_000, { EventID: 11, timeSinceGameStartMillis: 30_000, timeSinceRoundStartMillis: 25_000 })
    const death = ev(1, 130_000, { EventID: 12, timeSinceGameStartMillis: 120_000, timeSinceRoundStartMillis: 20_000 })
    const { source, store, pipeline } = setup({ recordingStart: 10_000, bookmarks: [70_000] })
    await pipeline.extractMatchClips(source, {
      map: 'Ascent', agent: 'Jett', playerKills: [kill], playerDeaths: [death], killEvents: [kill, death],
    } as unknown as MatchData, null, 'valorant')
    const by = (trigger: string) => store.getAll().find(c => c.trigger === trigger)
    expect(by('kill')).toMatchObject({ recordingUid: 'rec-1', round: 0, gameTimeMs: 30_000, roundTimeMs: 25_000, eventKind: 'kill', eventRef: 'kill:11' })
    expect(by('death')).toMatchObject({ round: 1, gameTimeMs: 120_000, roundTimeMs: 20_000, eventKind: 'death', eventRef: 'death:12' })
    // Pressed 60 s into the video = 50 s into the match, inside round 1 (5 s to 100 s).
    expect(by('hotkey')).toMatchObject({ recordingUid: 'rec-1', round: 0, gameTimeMs: 50_000, roundTimeMs: 45_000, eventKind: 'other', eventRef: null })
  })
})

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createCloudTimingSync, gameZeroMs, TIMING_SETTLE_MS, type CloudTimingDeps } from './cloud-timing-sync'
import type { MatchData } from './riot-types'

const timeline = (zero: number, extra: Partial<MatchData> = {}) => ({
  game: 'valorant', roundTimerOffsetMs: zero, videoSyncOffsetMs: -8_000,
  roundTimerEvidence: { samples: 12, rounds: 4, spreadMs: 40, outliers: 0 },
  killEvents: [100_000, 200_000, 300_000].map(t => ({ timeSinceGameStartMillis: t, videoOffsetMs: t + zero })), ...extra,
}) as unknown as MatchData
const clip = (over: object = {}) => ({
  id: 'c1', trigger: 'kill', eventKind: 'kill', gameTimeMs: 200_000, momentOffsetMs: 214_000, recordingUid: 'rec-1',
  uploadStatus: 'uploaded', apiClipId: 12, durationSeconds: 14, clipEvents: null, ...over,
})

function setup(row: object = {}, clips: object[] = [clip()], status: number | null = 200) {
  const rec = { id: 'rec-1', game: 'valorant', archiveId: 'a', timeline: timeline(16_000), cloudGameZeroMs: 14_000 as number | undefined, ...row }
  const put = vi.fn(async (_path: string, _body: Record<string, unknown>) => status)
  const updateClip = vi.fn()
  const sync = createCloudTimingSync({
    recording: (id: string) => (id === rec.id ? rec : undefined), clips: () => clips, updateClip, put,
    markSent: (_id: string, ms: number) => { rec.cloudGameZeroMs = ms }, isAuthenticated: () => true, log: { info: () => {} },
  } as unknown as CloudTimingDeps)
  return { rec, put, updateClip, sync }
}
beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })
const settle = () => vi.advanceTimersByTimeAsync(TIMING_SETTLE_MS)

describe('gameZeroMs', () => {
  it('is the middle of what the events say, and null when nothing ties video and match together', () => {
    expect(gameZeroMs(timeline(-3_000))).toBe(-3_000)
    expect(gameZeroMs({ killEvents: [{ videoOffsetMs: 0, timeSinceGameStartMillis: 5 }] } as unknown as MatchData)).toBeNull()
    expect(gameZeroMs(null)).toBeNull()
  })
})

describe('cloud timing sync', () => {
  it('sends the new time once after quick nudges, and moves the uploaded clip here too', async () => {
    const { sync, put, updateClip, rec } = setup()
    sync.changed('rec-1', 'manual'); sync.changed('rec-1', 'manual'); sync.changed('rec-1')
    await settle()
    expect(put).toHaveBeenCalledTimes(1)
    expect(put.mock.calls[0]).toEqual(['/api/recordings/rec-1/timing', expect.objectContaining({
      origin: 'manual', game_zero_ms: 16_000, provenance: expect.objectContaining({ status: 'measured' }),
      sync: { roundTimerOffsetMs: 16_000, videoSyncOffsetMs: -8_000 }, clips: [{ clip_id: 12, moment_offset_ms: 216_000 }],
    })])
    expect(updateClip).toHaveBeenCalledWith('c1', { momentOffsetMs: 216_000 })
    expect(rec.cloudGameZeroMs).toBe(16_000)
    sync.changed('rec-1')
    await settle()
    expect(put).toHaveBeenCalledTimes(1)
  })
  it('names a late timer read, and never sends where the clip file was cut', async () => {
    const { sync, put } = setup()
    sync.changed('rec-1')
    await settle()
    expect(put.mock.calls[0][1].origin).toBe('late_sync')
    expect(JSON.stringify(put.mock.calls[0][1])).not.toContain('clip_start')
  })
  it('leaves bookmarks alone, and moves older clips by the known change only', async () => {
    const old = clip({ id: 'c2', apiClipId: 13, gameTimeMs: null })
    const a = setup({}, [clip({ trigger: 'hotkey', eventKind: 'other' }), old])
    a.sync.changed('rec-1'); await settle()
    expect(a.put.mock.calls[0][1].clips).toEqual([{ clip_id: 13, moment_offset_ms: 216_000 }])
    const b = setup({ cloudGameZeroMs: undefined }, [old])
    b.sync.changed('rec-1'); await settle()
    expect(b.put.mock.calls[0][1]).not.toHaveProperty('clips')
  })
  it('stays quiet without a cloud copy, without a change, or for a trimmed file', async () => {
    for (const s of [setup({ archiveId: undefined }, []), setup({ cloudGameZeroMs: 16_000 }), setup({ timeline: timeline(16_000, { vodTrimStartMs: 5_000 }) })]) {
      s.sync.changed('rec-1', 'manual'); await settle()
      expect(s.put).not.toHaveBeenCalled()
    }
  })
  it('tries again after a failure, but not when the cloud has nothing of it', async () => {
    const down = setup({}, [clip()], null)
    down.sync.changed('rec-1'); await settle()
    down.sync.changed('rec-1'); await settle()
    expect(down.put).toHaveBeenCalledTimes(2)
    expect(down.updateClip).not.toHaveBeenCalled()
    const gone = setup({}, [clip()], 404)
    gone.sync.changed('rec-1'); await settle()
    gone.sync.changed('rec-1'); await settle()
    expect(gone.put).toHaveBeenCalledTimes(1)
    expect(gone.rec.cloudGameZeroMs).toBe(14_000) // a later start may ask again
  })
})

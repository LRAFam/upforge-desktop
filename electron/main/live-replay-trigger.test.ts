import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron-log', () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }))
import { KILL_GROUP_MAX_MS, KILL_SAVE_DELAY_MS, LiveReplayTrigger, ROUND_END_SAVE_DELAY_MS } from './live-replay-trigger'
import type { ReplayClipSavedMeta } from './obs-recorder'

function setup(opts: { armed?: boolean; start?: number | null } = {}) {
  let armed = opts.armed ?? true
  let start: number | null = opts.start === undefined ? 0 : opts.start
  const saves: ReplayClipSavedMeta[] = []
  const save = vi.fn(async (meta: ReplayClipSavedMeta) => { saves.push(meta); return `C:/clips/replay-${saves.length}.mp4` })
  const trigger = new LiveReplayTrigger()
  trigger.configure({ isArmed: () => armed, save, getRecordingStartTime: () => start, now: () => Date.now() })
  return { trigger, save, saves, setArmed: (v: boolean) => { armed = v }, setStart: (v: number | null) => { start = v } }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(100_000)
})

describe('LiveReplayTrigger automatic saves setting (liveAutoClips, off by default)', () => {
  function setupWith(enabled: boolean) {
    const saves: ReplayClipSavedMeta[] = []
    const trigger = new LiveReplayTrigger()
    trigger.configure({
      isArmed: () => true,
      autoSavesEnabled: () => enabled,
      save: async (meta) => { saves.push(meta); return 'C:/clips/x.mp4' },
      getRecordingStartTime: () => 0,
    })
    return { trigger, saves }
  }

  it('off: kills and round ends save nothing, the clip hotkey still saves', async () => {
    const { trigger, saves } = setupWith(false)
    trigger.kill('cs2', 1)
    trigger.roundEnd('valorant', 2)
    await vi.advanceTimersByTimeAsync(KILL_GROUP_MAX_MS + ROUND_END_SAVE_DELAY_MS)
    expect(saves).toHaveLength(0)
    await trigger.hotkey()
    expect(saves).toEqual([expect.objectContaining({ trigger: 'hotkey' })])
  })

  it('on: kills save as before', async () => {
    const { trigger, saves } = setupWith(true)
    trigger.kill('cs2', 1)
    await vi.advanceTimersByTimeAsync(KILL_SAVE_DELAY_MS)
    expect(saves).toEqual([expect.objectContaining({ trigger: 'kill' })])
  })
})

describe('LiveReplayTrigger kills', () => {
  it('saves one kill clip a few seconds after the kill', async () => {
    const { trigger, saves } = setup()
    trigger.kill('cs2', 3)
    await vi.advanceTimersByTimeAsync(KILL_SAVE_DELAY_MS - 1)
    expect(saves).toHaveLength(0)
    await vi.advanceTimersByTimeAsync(1)
    expect(saves).toEqual([{ trigger: 'kill', killCount: 1, round: 3, momentOffsetMs: 100_000 }])
  })

  it('groups kills close together into one multi-kill save', async () => {
    const { trigger, saves } = setup()
    trigger.kill('cs2', 4)
    await vi.advanceTimersByTimeAsync(1_000)
    trigger.kill('cs2', 4)
    await vi.advanceTimersByTimeAsync(1_000)
    trigger.kill('cs2', 4)
    await vi.advanceTimersByTimeAsync(KILL_SAVE_DELAY_MS)
    expect(saves).toHaveLength(1)
    expect(saves[0]).toMatchObject({ trigger: 'multikill', killCount: 3, round: 4 })
  })

  it('labels five grouped kills as an ace', async () => {
    const { trigger, saves } = setup()
    for (let i = 0; i < 5; i++) { trigger.kill('cs2', 1); await vi.advanceTimersByTimeAsync(500) }
    await vi.advanceTimersByTimeAsync(KILL_SAVE_DELAY_MS)
    expect(saves).toEqual([expect.objectContaining({ trigger: 'ace', killCount: 5 })])
  })

  it('never holds a kill group past the cap, so the first kill stays in the buffer', async () => {
    const { trigger, saves } = setup()
    trigger.kill('cs2', 1)
    for (let t = 0; t < KILL_GROUP_MAX_MS; t += 2_000) {
      await vi.advanceTimersByTimeAsync(2_000)
      if (saves.length === 0) trigger.kill('cs2', 1)
    }
    expect(saves).toHaveLength(1)
    expect(Date.now() - 100_000).toBeLessThanOrEqual(KILL_GROUP_MAX_MS + 2_000)
  })

  it('does nothing when no clips-only replay buffer is running', async () => {
    const { trigger, save } = setup({ armed: false })
    trigger.kill('cs2', 1)
    trigger.roundEnd('valorant', 0)
    await vi.advanceTimersByTimeAsync(20_000)
    expect(save).not.toHaveBeenCalled()
    await expect(trigger.hotkey()).resolves.toBeNull()
  })

  it('skips a pending save when the session ended before it fired', async () => {
    const { trigger, save, setArmed } = setup()
    trigger.kill('cs2', 1)
    setArmed(false)
    await vi.advanceTimersByTimeAsync(KILL_SAVE_DELAY_MS)
    expect(save).not.toHaveBeenCalled()
  })
})

describe('LiveReplayTrigger rounds', () => {
  it('saves the end of each Valorant round once, labelled as the round (not a kill)', async () => {
    const { trigger, saves } = setup()
    trigger.roundEnd('valorant', 0)
    trigger.roundEnd('valorant', 0)
    await vi.advanceTimersByTimeAsync(ROUND_END_SAVE_DELAY_MS)
    trigger.roundEnd('valorant', 1)
    await vi.advanceTimersByTimeAsync(ROUND_END_SAVE_DELAY_MS)
    expect(saves).toEqual([
      expect.objectContaining({ trigger: 'manual', title: 'Round 1', round: 0 }),
      expect.objectContaining({ trigger: 'manual', title: 'Round 2', round: 1 }),
    ])
  })

  it('a new capture can save round 1 again', async () => {
    const { trigger, saves, setStart } = setup()
    trigger.roundEnd('valorant', 0)
    await vi.advanceTimersByTimeAsync(ROUND_END_SAVE_DELAY_MS)
    setStart(200_000)
    trigger.roundEnd('valorant', 0)
    await vi.advanceTimersByTimeAsync(ROUND_END_SAVE_DELAY_MS)
    expect(saves).toHaveLength(2)
  })
})

describe('LiveReplayTrigger hotkey', () => {
  it('saves straight away and resolves with the saved file', async () => {
    const { trigger, saves } = setup({ start: 40_000 })
    await expect(trigger.hotkey()).resolves.toBe('C:/clips/replay-1.mp4')
    expect(saves).toEqual([{ trigger: 'hotkey', momentOffsetMs: 60_000 }])
  })

  it('folds a pending kill group into the hotkey save instead of saving twice', async () => {
    const { trigger, saves } = setup()
    trigger.kill('cs2', 2)
    trigger.kill('cs2', 2)
    await trigger.hotkey()
    await vi.advanceTimersByTimeAsync(KILL_GROUP_MAX_MS)
    expect(saves).toEqual([expect.objectContaining({ trigger: 'hotkey', killCount: 2, round: 2 })])
  })

  it('runs saves one at a time (OBS reports one pending save path)', async () => {
    const { trigger, save } = setup()
    let release!: (v: string) => void
    save.mockImplementationOnce(() => new Promise<string>((r) => { release = r }))
    const first = trigger.hotkey()
    const second = trigger.hotkey()
    await vi.advanceTimersByTimeAsync(0)
    expect(save).toHaveBeenCalledTimes(1)
    release('a.mp4')
    await expect(first).resolves.toBe('a.mp4')
    await second
    expect(save).toHaveBeenCalledTimes(2)
  })

  it('resolves null when OBS fails to save', async () => {
    const { trigger, save } = setup()
    save.mockRejectedValueOnce(new Error('ReplayBufferSaved timeout'))
    await expect(trigger.hotkey()).resolves.toBeNull()
  })
})

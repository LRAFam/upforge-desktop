import { describe, expect, it } from 'vitest'
import {
  CLIP_LENGTH_CHOICES,
  MAX_CLIP_LENGTH_SECONDS,
  clipsOnlyForSkippedMode,
  hotkeyClipWindow,
  normalizeClipLengthSeconds,
  replayBufferMemoryMb,
} from './clip-length'

describe('clip length', () => {
  it('offers last 30 / 60 / 90 s and keeps the old 10–120 s slider range (no saved value changes)', () => {
    expect([...CLIP_LENGTH_CHOICES]).toEqual([30, 60, 90])
    expect(MAX_CLIP_LENGTH_SECONDS).toBe(120)
    expect(normalizeClipLengthSeconds(120)).toBe(120)
    expect(normalizeClipLengthSeconds(115)).toBe(115)
    expect(normalizeClipLengthSeconds(300)).toBe(120)
    expect(normalizeClipLengthSeconds(3)).toBe(10)
    expect(normalizeClipLengthSeconds(60)).toBe(60)
    expect(normalizeClipLengthSeconds('45')).toBe(45)
    expect(normalizeClipLengthSeconds(undefined)).toBe(30)
    expect(normalizeClipLengthSeconds('junk')).toBe(30)
    expect(normalizeClipLengthSeconds(Number.NaN)).toBe(30)
  })

  it('cuts hotkey clips as (length - 5) s before the press and 5 s after', () => {
    // Default 30 s keeps the old 25 s + 5 s window.
    expect(hotkeyClipWindow(100_000, undefined)).toEqual({ startMs: 75_000, durationMs: 30_000 })
    expect(hotkeyClipWindow(100_000, 60)).toEqual({ startMs: 45_000, durationMs: 60_000 })
    expect(hotkeyClipWindow(100_000, 90)).toEqual({ startMs: 15_000, durationMs: 90_000 })
    // Early presses start at the beginning of the file.
    expect(hotkeyClipWindow(10_000, 90)).toEqual({ startMs: 0, durationMs: 90_000 })
  })

  it('estimates replay buffer memory from length and bitrate', () => {
    expect(replayBufferMemoryMb(90, 10)).toBe(113)
    expect(replayBufferMemoryMb(30, 5)).toBe(19)
    expect(replayBufferMemoryMb(90, Number.NaN)).toBe(56)
  })

  it('starts clips-only sessions in other modes only when opted in, never in warm-up', () => {
    expect(clipsOnlyForSkippedMode({ clipsInOtherModes: true, isWarmup: false })).toBe(true)
    expect(clipsOnlyForSkippedMode({ clipsInOtherModes: false, isWarmup: false })).toBe(false)
    expect(clipsOnlyForSkippedMode({ clipsInOtherModes: undefined, isWarmup: false })).toBe(false)
    expect(clipsOnlyForSkippedMode({ clipsInOtherModes: true, isWarmup: true })).toBe(false)
  })
})

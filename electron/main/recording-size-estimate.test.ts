import { describe, expect, it } from 'vitest'
import {
  DEFAULT_MATCH_DURATION_MINUTES,
  estimateRecordingBytes,
  estimateFromPreset,
  exceedsRecordingSizeCap,
} from './recording-size-estimate'
import { COACHING_RECORDING } from './recording-preset'

describe('estimateRecordingBytes', () => {
  it('scales linearly with bitrate and duration', () => {
    const base = estimateRecordingBytes({
      bitrateMbps: 5,
      fps: 30,
      quality: '720p',
      durationMinutes: 10,
    })
    const doubleBitrate = estimateRecordingBytes({
      bitrateMbps: 10,
      fps: 30,
      quality: '720p',
      durationMinutes: 10,
    })
    const doubleDuration = estimateRecordingBytes({
      bitrateMbps: 5,
      fps: 30,
      quality: '720p',
      durationMinutes: 20,
    })
    expect(doubleBitrate).toBeCloseTo(base * 2, -2)
    expect(doubleDuration).toBeCloseTo(base * 2, -2)
  })

  it('matches coaching 1080p30 preset at default match length', () => {
    const bytes = estimateFromPreset(COACHING_RECORDING, DEFAULT_MATCH_DURATION_MINUTES)
    // ~12 Mbps typical * 42 min ≈ 3.7 GB before overhead — uploads are compressed first.
    expect(bytes).toBeGreaterThan(3.5 * 1024 ** 3)
    expect(bytes).toBeLessThan(4.5 * 1024 ** 3)
  })

  it('flags creator preset at default duration as over cap', () => {
    const bytes = estimateRecordingBytes({
      bitrateMbps: 10,
      fps: 60,
      quality: '1080p',
      durationMinutes: DEFAULT_MATCH_DURATION_MINUTES,
    })
    expect(exceedsRecordingSizeCap(bytes)).toBe(true)
  })
})

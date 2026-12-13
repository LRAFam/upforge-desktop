import { describe, expect, it } from 'vitest'
import {
  COACHING_RECORDING,
  CREATOR_RECORDING_1080,
  CREATOR_RECORDING_720,
  UPLOAD_COMPRESSION_PRESET,
  formatRecordingLabel,
  recordingCanvasFor,
  resolveRecordingOutput,
  typicalMbPerMinute,
} from './recording-preset'

describe('resolveRecordingOutput', () => {
  it('forces coaching when creator is not allowed', () => {
    expect(resolveRecordingOutput({
      recordingPreset: 'creator',
      recordingQuality: '1080p',
      allowCreator: false,
    })).toMatchObject({
      recordingPreset: 'coaching',
      quality: '1080p',
      fps: 30,
      manageObsVideo: true,
    })
  })

  it('defaults creator to 1080p60 and manages OBS video', () => {
    expect(resolveRecordingOutput({
      recordingPreset: 'creator',
      allowCreator: true,
    })).toEqual({
      recordingPreset: 'creator',
      ...CREATOR_RECORDING_1080,
    })
    expect(CREATOR_RECORDING_1080.manageObsVideo).toBe(true)
  })

  it('keeps a Pro player\'s own creator 720p choice', () => {
    expect(resolveRecordingOutput({
      recordingPreset: 'creator',
      recordingQuality: '720p',
      allowCreator: true,
    })).toEqual({ recordingPreset: 'creator', ...CREATOR_RECORDING_720 })
  })

  it('records free players at 1080p30 whatever quality was saved before', () => {
    for (const recordingQuality of ['720p', '1080p', undefined]) {
      expect(resolveRecordingOutput({ recordingPreset: 'coaching', recordingQuality, allowCreator: false }))
        .toMatchObject({ recordingPreset: 'coaching', quality: '1080p', fps: 30 })
    }
  })
})

describe('lighter recording', () => {
  it('records at 720p30 when a player turned it on', () => {
    expect(resolveRecordingOutput({ recordingPreset: 'coaching', lightRecording: true, allowCreator: false }))
      .toMatchObject({ recordingPreset: 'coaching', quality: '720p', fps: 30 })
  })

  it('does not change creator output', () => {
    expect(resolveRecordingOutput({ recordingPreset: 'creator', lightRecording: true, allowCreator: true }))
      .toEqual({ recordingPreset: 'creator', ...CREATOR_RECORDING_1080 })
  })
})

describe('recording labels', () => {
  it('never shows a bitrate to players (OBS records at a quality level)', () => {
    for (const preset of [COACHING_RECORDING, CREATOR_RECORDING_1080, CREATOR_RECORDING_720]) {
      expect(preset.label).not.toMatch(/Mbps/)
    }
    expect(formatRecordingLabel('1080p', 30)).toBe('1080p · 30 fps')
  })

  it('keeps upload compression at 720p so analysis cost does not change', () => {
    expect(UPLOAD_COMPRESSION_PRESET).toMatchObject({ quality: '720p', bitrate: 5, fps: 30 })
  })

  it('estimates about 90 MB a minute at 1080p30', () => {
    expect(typicalMbPerMinute(COACHING_RECORDING.bitrate)).toBe(90)
    expect(typicalMbPerMinute(CREATOR_RECORDING_1080.bitrate)).toBe(135)
  })
})

describe('recordingCanvasFor', () => {
  it('uses the preset size on 1080p and larger screens', () => {
    expect(recordingCanvasFor('1080p', { width: 1920, height: 1080 })).toEqual({ cx: 1920, cy: 1080 })
    expect(recordingCanvasFor('1080p', { width: 2560, height: 1440 })).toEqual({ cx: 1920, cy: 1080 })
    expect(recordingCanvasFor('1080p', { width: 3440, height: 1440 })).toEqual({ cx: 1920, cy: 1080 })
    expect(recordingCanvasFor('720p', { width: 2560, height: 1440 })).toEqual({ cx: 1280, cy: 720 })
  })

  it('never upscales past a smaller screen', () => {
    expect(recordingCanvasFor('1080p', { width: 1366, height: 768 })).toEqual({ cx: 1364, cy: 768 })
    expect(recordingCanvasFor('1080p', { width: 1600, height: 900 })).toEqual({ cx: 1600, cy: 900 })
    expect(recordingCanvasFor('1080p', { width: 1280, height: 1024 })).toEqual({ cx: 1280, cy: 720 })
    expect(recordingCanvasFor('1080p', { width: 1280, height: 720 })).toEqual({ cx: 1280, cy: 720 })
  })

  it('falls back to the preset size when the screen is unknown', () => {
    expect(recordingCanvasFor('1080p', null)).toEqual({ cx: 1920, cy: 1080 })
    expect(recordingCanvasFor('1080p', { width: 0, height: 0 })).toEqual({ cx: 1920, cy: 1080 })
  })
})

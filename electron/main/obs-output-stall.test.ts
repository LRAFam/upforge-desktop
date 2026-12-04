import { describe, expect, it } from 'vitest'
import { OUTPUT_TRAIL_MAX, OutputBytesTrail, classifyOutputStall, fileGrew } from './obs-output-stall'

describe('output bytes trail', () => {
  it('keeps the newest samples with times relative to the watch start', () => {
    const trail = new OutputBytesTrail(1000)
    for (let i = 0; i < OUTPUT_TRAIL_MAX + 3; i++) {
      trail.push({ obs_bytes: i, file_bytes: i * 2, output_active: true, status_failed: false }, 1000 + i * 10_000)
    }
    const list = trail.list()
    expect(list).toHaveLength(OUTPUT_TRAIL_MAX)
    expect(list[0]).toEqual({ t_ms: 30_000, obs_bytes: 3, file_bytes: 6, output_active: true, status_failed: false })
    expect(list.at(-1)?.obs_bytes).toBe(OUTPUT_TRAIL_MAX + 2)
  })

  it('hands out copies so a report cannot change later samples', () => {
    const trail = new OutputBytesTrail(0)
    trail.push({ obs_bytes: 1, file_bytes: 1, output_active: true, status_failed: false }, 0)
    trail.list()[0].obs_bytes = 99
    expect(trail.list()[0].obs_bytes).toBe(1)
  })
})

describe('classifyOutputStall', () => {
  const base = { driveFull: false, outputActive: true, statusFailed: false, fileBytes: 100 }
  it('puts a full drive first', () => {
    expect(classifyOutputStall({ ...base, driveFull: true, outputActive: false })).toBe('drive_full')
  })
  it('names an output OBS reports as stopped', () => {
    expect(classifyOutputStall({ ...base, outputActive: false })).toBe('output_inactive')
  })
  it('names an unresponsive status call', () => {
    expect(classifyOutputStall({ ...base, outputActive: null, statusFailed: true, fileBytes: null })).toBe('status_unavailable')
  })
  it('only blames the encoder or drive when the file was measured', () => {
    expect(classifyOutputStall(base)).toBe('encoder_or_disk_stall')
    expect(classifyOutputStall({ ...base, fileBytes: null })).toBe('unverified_stall')
  })
})

describe('fileGrew', () => {
  it('needs two readings and a larger second one', () => {
    expect(fileGrew(100, 200)).toBe(true)
    expect(fileGrew(100, 100)).toBe(false)
    expect(fileGrew(null, 200)).toBe(false)
    expect(fileGrew(100, null)).toBe(false)
  })
})

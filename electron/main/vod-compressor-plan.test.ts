import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'

vi.mock('electron', () => ({ app: { getGPUInfo: vi.fn() } }))
vi.mock('@electron-toolkit/utils', () => ({ is: { dev: true } }))
vi.mock('electron-log', () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }))

import { ffmpegEncoderOrder, planUploadPreparation } from './vod-compressor'

describe('ffmpegEncoderOrder', () => {
  it('an NVIDIA PC tries NVENC then software, never AMF or Quick Sync', () => {
    expect(ffmpegEncoderOrder(['nvenc'], 'win32')).toEqual(['h264_nvenc', 'libx264'])
  })
  it('keeps vendor priority when several GPUs exist', () => {
    expect(ffmpegEncoderOrder(['qsv', 'amd'], 'win32')).toEqual(['h264_amf', 'h264_qsv', 'libx264'])
  })
  it('no hardware encoder: software only; unknown hardware: every vendor as before', () => {
    expect(ffmpegEncoderOrder([], 'win32')).toEqual(['libx264'])
    expect(ffmpegEncoderOrder(null, 'win32')).toEqual(['h264_nvenc', 'h264_amf', 'h264_qsv', 'libx264'])
  })
  it('Mac and Linux are unchanged', () => {
    expect(ffmpegEncoderOrder(null, 'darwin')).toEqual(['h264_videotoolbox'])
    expect(ffmpegEncoderOrder(['nvenc'], 'linux')).toEqual(['libx264'])
  })
})

describe('planUploadPreparation', () => {
  let dir = ''
  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'upforge-plan-')) })
  afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }) })
  function file(name: string, bytes: number): string {
    const p = path.join(dir, name)
    fs.writeFileSync(p, '')
    fs.truncateSync(p, bytes)
    return p
  }
  const GB = 1024 ** 3

  it('a big MP4 is compressed first; the upload size is not known yet', () => {
    expect(planUploadPreparation(file('a.mp4', 2 * GB))).toEqual({ sizeBytes: 2 * GB, step: 'compress', uploadBytes: null })
  })
  it('a small MKV only needs a quick remux', () => {
    expect(planUploadPreparation(file('b.mkv', GB))?.step).toBe('remux')
  })
  it('a small MP4 uploads as is', () => {
    expect(planUploadPreparation(file('c.mp4', GB))).toEqual({ sizeBytes: GB, step: 'none', uploadBytes: GB })
  })
  it('a missing file has no plan', () => {
    expect(planUploadPreparation(path.join(dir, 'gone.mp4'))).toBeNull()
  })
})

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EventEmitter } from 'events'
import fs from 'fs'
import os from 'os'
import path from 'path'

const ffmpeg = vi.hoisted(() => ({
  calls: [] as string[][], error: null as string | null, errorCode: null as string | null,
  exitCode: 0, stderr: '', emptyOutput: false, transcodeBytes: 1024,
}))
vi.mock('@electron-toolkit/utils', () => ({ is: { dev: true } }))
vi.mock('electron-log', () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }))
vi.mock('./match-priority-guard', () => ({ registerVodCompressionProc: vi.fn() }))
vi.mock('./background-work', () => ({
  backgroundWork: { run: (fn: (signal: AbortSignal) => Promise<void>) => fn(new AbortController().signal) },
  BackgroundWorkCancelledError: class extends Error {},
}))
vi.mock('child_process', () => ({
  // Fake ffmpeg: writes a small output file at the last argument and exits 0.
  spawn: (_bin: string, args: string[]) => {
    ffmpeg.calls.push(args)
    const proc = Object.assign(new EventEmitter(), { stderr: new EventEmitter(), kill: vi.fn(), pid: undefined })
    setTimeout(() => {
      if (ffmpeg.error) {
        proc.emit('error', Object.assign(new Error(ffmpeg.error), ffmpeg.errorCode ? { code: ffmpeg.errorCode } : {}))
        return
      }
      if (ffmpeg.exitCode !== 0) {
        proc.stderr.emit('data', Buffer.from(ffmpeg.stderr))
        proc.emit('close', ffmpeg.exitCode, null)
        return
      }
      const out = args[args.length - 1]
      fs.writeFileSync(out, '')
      if (ffmpeg.emptyOutput) { proc.emit('close', 0, null); return }
      // Stream copy keeps the size; a transcode shrinks it.
      fs.truncateSync(out, args.includes('copy') ? 2 * 1024 ** 3 : ffmpeg.transcodeBytes)
      proc.emit('close', 0, null)
    }, 0)
    return proc
  },
}))

import { RecordingPreparationError, resolveUploadVideoPath } from './vod-compressor'
import { classifyAnalysisFailure } from '../../src/lib/analysis-failure-messages'

let dir = ''
beforeEach(() => {
  Object.assign(ffmpeg, { calls: [], error: null, errorCode: null, exitCode: 0, stderr: '', emptyOutput: false, transcodeBytes: 1024 })
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'upforge-vod-')) })
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }) })

describe('resolveUploadVideoPath for a large MKV', () => {
  it('leaves exactly one _upforge.mp4 sibling (no foo_upforge_upforge.mp4)', async () => {
    const source = path.join(dir, 'match.mkv')
    fs.writeFileSync(source, '')
    fs.truncateSync(source, 2 * 1024 ** 3) // sparse 2 GB, over the compress threshold
    const out = await resolveUploadVideoPath(source)
    expect(out.path).toBe(path.join(dir, 'match_upforge.mp4'))
    expect(fs.readdirSync(dir).sort()).toEqual(['match.mkv', 'match_upforge.mp4', 'match_upforge.mp4.done'])
    expect(ffmpeg.calls).toHaveLength(1)
  })

  function bigMkv(): string {
    const source = path.join(dir, 'match.mkv')
    fs.writeFileSync(source, '')
    fs.truncateSync(source, 2 * 1024 ** 3)
    return source
  }

  it('reports the failing stage and FFmpeg exit code, and keeps the original', async () => {
    const source = bigMkv()
    ffmpeg.exitCode = 187
    ffmpeg.stderr = 'Error initializing output stream: encoder busy'
    const error = await resolveUploadVideoPath(source).catch(err => err)
    expect(error).toBeInstanceOf(RecordingPreparationError)
    expect(error.diagnostics).toMatchObject({
      stage: 'prepare', prepare_stage: 'transcode', source_kept: true,
      ffmpeg: { exit_code: 187, signal: null, error_code: null, timed_out: false },
    })
    expect(error.diagnostics.attempts.length).toBe(ffmpeg.calls.length)
    expect(error.diagnostics.attempts.every((a: { stage: string; encoder: string | null }) => a.stage === 'transcode' && a.encoder)).toBe(true)
    expect(JSON.stringify(error.diagnostics)).not.toContain(dir)
    expect(fs.existsSync(source)).toBe(true)
  })

  it('records the spawn error code when FFmpeg cannot start', async () => {
    const source = bigMkv()
    ffmpeg.error = 'spawn ffmpeg ENOENT'
    ffmpeg.errorCode = 'ENOENT'
    const error = await resolveUploadVideoPath(source).catch(err => err)
    expect(error.diagnostics).toMatchObject({ reason: 'missing_tool', prepare_stage: 'transcode', ffmpeg: { exit_code: null, error_code: 'ENOENT' } })
  })

  it('names the promote step when FFmpeg exits cleanly but writes nothing', async () => {
    const source = bigMkv()
    ffmpeg.emptyOutput = true
    const error = await resolveUploadVideoPath(source).catch(err => err)
    expect(error.diagnostics).toMatchObject({ prepare_stage: 'promote', ffmpeg: { exit_code: 0 }, source_kept: true })
    expect(fs.existsSync(source)).toBe(true)
    expect(fs.existsSync(path.join(dir, 'match_upforge.mp4'))).toBe(false)
  })

  it('reports an unreadable recording from the remux step with the incomplete-file message', async () => {
    const source = path.join(dir, 'match.mkv')
    fs.writeFileSync(source, 'not really a video')
    ffmpeg.exitCode = 1
    ffmpeg.stderr = 'moov atom not found'
    const error = await resolveUploadVideoPath(source).catch(err => err)
    expect(error).toBeInstanceOf(RecordingPreparationError)
    expect(error.message).toMatch(/^Recording file is incomplete/)
    expect(error.diagnostics).toMatchObject({ reason: 'incomplete_recording', prepare_stage: 'remux', ffmpeg: { exit_code: 1 }, source_kept: true })
    expect(fs.readFileSync(source, 'utf8')).toBe('not really a video')
  })

  it('says the source check failed when the recording is gone', async () => {
    const error = await resolveUploadVideoPath(path.join(dir, 'gone.mkv')).catch(err => err)
    expect(error.message).toMatch(/^Recording file not found/)
    expect(error.diagnostics).toMatchObject({ reason: 'missing_source', prepare_stage: 'source_check', ffmpeg: null, source_kept: false })
  })

  it.each([
    ['spawn ffmpeg.exe ENOENT', 'missing_tool', 'reinstall'],
    ['ENOSPC: no space left on device', 'disk_full', 'Free up disk space'],
    ['EACCES: permission denied', 'permission', 'write permission'],
    ['ffmpeg timed out after 90 minutes', 'timeout', 'timed out'],
    ['unknown encoder failure token=secret', 'encoder', 'try again'],
    ['EBUSY: resource busy or locked', 'file_busy', 'still in use'],
  ])('preserves the source and a bounded diagnostic for %s', async (detail, reason, recovery) => {
    const source = path.join(dir, 'match.mkv')
    fs.writeFileSync(source, '')
    fs.truncateSync(source, 2 * 1024 ** 3)
    ffmpeg.error = detail
    const error = await resolveUploadVideoPath(source).catch(err => err)
    expect(error.message).toContain(recovery)
    expect(error.diagnostics).toMatchObject({ stage: 'prepare', reason })
    expect(error.cause.message).not.toContain('token=secret')
    expect(error.diagnostics.detail).toBe(error.cause.message)
    expect(classifyAnalysisFailure(error.message)).toMatchObject({ canRetry: true, creditRefunded: false })
    expect(fs.existsSync(source)).toBe(true)
    expect(fs.existsSync(path.join(dir, 'match_upforge.mp4'))).toBe(false)
  })
})

it.each([
  ['/Volumes/PrivateDisk/SecretMatches/match.mkv', '/Volumes/PrivateDisk/SecretMatches/match_upforge.mp4'],
  ['D:/PrivateDisk/SecretMatches/match.mkv', 'D:/PrivateDisk/SecretMatches/match_upforge.mp4'],
  ['\\\\PrivateNas\\SecretMatches\\match.mkv', '\\\\PrivateNas\\SecretMatches\\match_upforge.mp4'],
])('redacts known recording paths outside standard user directories: %s', (source, output) => {
  const detail = `ffmpeg exited 1: error reading "${source}" and writing "${output}"; permission denied`
  const error = new RecordingPreparationError(detail, [source, output])
  expect(error.diagnostics.detail).toContain('[redacted-path]')
  expect(error.diagnostics.detail).not.toMatch(/PrivateDisk|PrivateNas|SecretMatches|match\.mkv|match_upforge/)
  expect((error.cause as Error).message).toBe(error.diagnostics.detail)
  expect(error.diagnostics.reason).toBe('permission')
})

it('redacts Windows paths when FFmpeg changes separator or drive-letter case', () => {
  const error = new RecordingPreparationError(
    'EACCES: cannot write d:\\PrivateDisk\\SecretMatches\\match_upforge.mp4 in D:/PrivateDisk/SecretMatches',
    ['D:/PrivateDisk/SecretMatches/match.mkv', 'D:/PrivateDisk/SecretMatches/match_upforge.mp4'],
  )
  expect(error.diagnostics.detail).not.toMatch(/PrivateDisk|SecretMatches|match_upforge/)
})

it('a busy file is named as such, without telling the player to close their apps', () => {
  const error = new RecordingPreparationError("EBUSY: resource busy or locked, rename 'x.partial' -> 'x'", ['/r/match.mkv'])
  expect(error.diagnostics.reason).toBe('file_busy')
  expect(error.message).toMatch(/still in use/)
  for (const detail of ['EBUSY: resource busy', 'ffmpeg exited 1: Invalid argument', 'Compression timed out after 90 minutes']) {
    expect(new RecordingPreparationError(detail, ['/r/match.mkv']).message).not.toMatch(/close other/i)
  }
})

// A retried upload must send the same file as the interrupted one: the server resumes the
// multipart upload only when the size matches, and answers `recording_size_changed` otherwise.
describe('resolveUploadVideoPath keeps the upload file stable across retries', () => {
  const GB = 1024 ** 3
  function sparse(name: string, bytes: number): string {
    const file = path.join(dir, name)
    fs.writeFileSync(file, '')
    fs.truncateSync(file, bytes)
    return file
  }

  it('uploads an already-prepared _upforge.mp4 as is instead of compressing it again', async () => {
    const prepared = sparse('match_upforge.mp4', Math.round(1.43 * GB))
    const out = await resolveUploadVideoPath(prepared, undefined, { forAnalysis: true })
    expect(out).toEqual({ path: prepared, sizeBytes: Math.round(1.43 * GB), compressed: false })
    expect(ffmpeg.calls).toHaveLength(0)
    expect(fs.existsSync(path.join(dir, 'match_upforge_upforge.mp4'))).toBe(false)
  })

  it('keeps the original when compression does not make the file smaller, on every attempt', async () => {
    const source = sparse('match.mp4', Math.round(1.4 * GB))
    ffmpeg.transcodeBytes = Math.round(1.43 * GB)
    const first = await resolveUploadVideoPath(source, undefined, { forAnalysis: true })
    const retry = await resolveUploadVideoPath(source, undefined, { forAnalysis: true })
    expect(first).toEqual({ path: source, sizeBytes: Math.round(1.4 * GB), compressed: false })
    expect(retry).toEqual(first)
    // The retry reuses the verified (larger) copy as evidence instead of encoding again.
    expect(ffmpeg.calls).toHaveLength(1)
  })

  it('still uses a smaller compressed copy, and the same one on retry', async () => {
    const source = sparse('match.mp4', Math.round(1.4 * GB))
    const first = await resolveUploadVideoPath(source, undefined, { forAnalysis: true })
    const retry = await resolveUploadVideoPath(source, undefined, { forAnalysis: true })
    expect(first.path).toBe(path.join(dir, 'match_upforge.mp4'))
    expect(retry).toEqual(first)
    expect(ffmpeg.calls).toHaveLength(1)
  })
})

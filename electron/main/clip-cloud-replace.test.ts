import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { buildClipReplaceCompleteBody, isCloudClipGone, isCloudReplaceUnavailable, replaceCloudClipVideo } from './clip-cloud-replace'

let dir = ''
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'uf-replace-')) })
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }) })

const kill = { event_type: 'kill' as const, clip_offset_ms: 4_000, vod_offset_ms: 9_000 }

function clip(over: Record<string, unknown> = {}) {
  const video = path.join(dir, 'clip.mp4'); fs.writeFileSync(video, 'trimmed-video')
  const thumb = path.join(dir, 'clip.jpg'); fs.writeFileSync(thumb, 'jpg')
  return { video, clip: { apiClipId: 42, thumbPath: thumb, durationSeconds: 8, clipStartMs: 5_000, momentOffsetMs: 9_000, clipEvents: [kill], ...over } }
}

describe('replaceCloudClipVideo', () => {
  it('uploads to the same cloud clip: presign → PUT video + preview → complete with the new timing', async () => {
    const { video, clip: c } = clip()
    const apiPost = vi.fn(async (_b: string, p: string, _body: string) => p.endsWith('/presign')
      ? { upload_url: 'https://s3/v', clip_uuid: 'u-1', thumbnail_upload_url: 'https://s3/t' }
      : { id: 42 })
    const putFile = vi.fn(async () => {})
    const res = await replaceCloudClipVideo({ apiBase: 'https://api', token: 't', apiPost, putFile }, c, video)

    expect(res).toEqual({ ok: true, thumbnailUploaded: true })
    expect(apiPost.mock.calls.map(call => call[1])).toEqual(['/api/clips/42/video/presign', '/api/clips/42/video/complete'])
    expect(JSON.parse(apiPost.mock.calls[0][2] as string)).toEqual({ file_size_bytes: 13, thumbnail_size_bytes: 3 })
    expect(JSON.parse(apiPost.mock.calls[1][2] as string)).toEqual({
      clip_uuid: 'u-1', duration_seconds: 8, clip_start_ms: 5_000, moment_offset_ms: 9_000, clip_events: [kill], has_thumbnail: true,
    })
    expect(putFile).toHaveBeenCalledWith('https://s3/v', video, 'video/mp4')
    // Never the new-clip endpoints (that made a second cloud copy).
    expect(apiPost.mock.calls.some(call => call[1] === '/api/clips/presign' || call[1] === '/api/clips/complete')).toBe(false)
  })

  it('a failed preview still replaces the video', async () => {
    const { video, clip: c } = clip()
    const apiPost = vi.fn(async (_b: string, p: string, _body: string) => p.endsWith('/presign') ? { upload_url: 'v', clip_uuid: 'u', thumbnail_upload_url: 't' } : {})
    const putFile = vi.fn(async (url: string) => { if (url === 't') throw new Error('net') })
    expect(await replaceCloudClipVideo({ apiBase: '', token: 't', apiPost, putFile }, c, video)).toEqual({ ok: true, thumbnailUploaded: false })
    expect(JSON.parse(apiPost.mock.calls[1][2] as string).has_thumbnail).toBeUndefined()
  })

  it('explains a refusal when the trimmed file is bigger than the shared one', async () => {
    const { video, clip: c } = clip()
    const apiPost = vi.fn(async () => { throw Object.assign(new Error('replacement_too_large'), { status: 422, code: 'replacement_too_large' }) })
    const res = await replaceCloudClipVideo({ apiBase: '', token: 't', apiPost, putFile: vi.fn() }, c, video)
    expect(res.ok).toBe(false)
    expect(!res.ok && res.error).toMatch(/share link still shows the old clip/)
    expect(isCloudClipGone(res)).toBe(false)
  })
})

describe('isCloudClipGone', () => {
  it('only the API saying the clip is gone allows a fresh upload (an older API 404s on the route too)', () => {
    expect(isCloudClipGone({ ok: false, error: 'Clip not found', code: 'Clip not found', status: 404 })).toBe(true)
    expect(isCloudClipGone({ ok: false, error: 'route missing', status: 404 })).toBe(false)
    expect(isCloudClipGone({ ok: false, error: 'x', code: 'Clip file not found on storage. Upload may have failed.', status: 404 })).toBe(false)
    expect(isCloudClipGone({ ok: true, thumbnailUploaded: false })).toBe(false)
  })
})

describe('isCloudReplaceUnavailable', () => {
  it('is true only when the API has no replace route yet (upload then makes a fresh copy, as before)', () => {
    expect(isCloudReplaceUnavailable({ ok: false, error: 'route missing', status: 404 })).toBe(true)
    expect(isCloudReplaceUnavailable({ ok: false, error: 'not allowed', status: 405 })).toBe(true)
    expect(isCloudReplaceUnavailable({ ok: false, error: 'Clip not found', code: 'Clip not found', status: 404 })).toBe(false)
    expect(isCloudReplaceUnavailable({ ok: false, error: 'too big', code: 'replacement_too_large', status: 422 })).toBe(false)
    expect(isCloudReplaceUnavailable({ ok: false, error: 'offline' })).toBe(false)
    expect(isCloudReplaceUnavailable({ ok: true, thumbnailUploaded: false })).toBe(false)
  })
})

describe('buildClipReplaceCompleteBody', () => {
  it('sends an empty event list when the trim cut every kill, and skips unknown timing', () => {
    expect(buildClipReplaceCompleteBody('u', { durationSeconds: 3, clipStartMs: null, momentOffsetMs: null, clipEvents: null }, false))
      .toEqual({ clip_uuid: 'u', duration_seconds: 3, clip_events: [] })
  })
})

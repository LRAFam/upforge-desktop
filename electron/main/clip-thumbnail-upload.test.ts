import { afterEach, describe, expect, it } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import {
  CLIP_THUMBNAIL_MAX_BYTES,
  buildClipCompleteBody,
  buildClipPresignBody,
  clipThumbnailUploadSize,
} from './clip-thumbnail-upload'

const dirs: string[] = []
function jpg(bytes: number): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'uf-thumb-'))
  dirs.push(dir)
  const file = path.join(dir, 'x_thumb.jpg')
  fs.writeFileSync(file, Buffer.alloc(bytes, 1))
  return file
}
afterEach(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }) })

describe('clip preview upload payload', () => {
  it('asks for a thumbnail URL with its exact size when a preview exists', () => {
    const size = clipThumbnailUploadSize(jpg(1234))
    expect(size).toBe(1234)
    expect(buildClipPresignBody({ trigger: 'ace', map: 'Bind' }, 5_000_000, size)).toEqual({
      trigger: 'ace', map: 'Bind', file_size_bytes: 5_000_000, thumbnail_size_bytes: 1234,
    })
  })

  it('omits the thumbnail when missing, empty or over the API cap', () => {
    expect(clipThumbnailUploadSize(null)).toBeNull()
    expect(clipThumbnailUploadSize('/nope/missing.jpg')).toBeNull()
    expect(clipThumbnailUploadSize(jpg(0))).toBeNull()
    expect(clipThumbnailUploadSize(jpg(CLIP_THUMBNAIL_MAX_BYTES + 1))).toBeNull()
    expect(buildClipPresignBody({ trigger: 'kill' }, 10, null)).toEqual({ trigger: 'kill', file_size_bytes: 10 })
  })

  it('complete says has_thumbnail only when the preview PUT succeeded', () => {
    expect(buildClipCompleteBody('uuid-1', { trigger: 'kill' }, true)).toEqual({ clip_uuid: 'uuid-1', trigger: 'kill', has_thumbnail: true })
    expect(buildClipCompleteBody('uuid-1', { trigger: 'kill' }, false)).toEqual({ clip_uuid: 'uuid-1', trigger: 'kill' })
  })
})

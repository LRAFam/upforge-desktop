/**
 * Sending a clip's preview image (the wide style C thumbnail) to the API.
 * New uploads: `thumbnail_size_bytes` on POST /clips/presign → PUT to `thumbnail_upload_url`
 * → `has_thumbnail: true` on /clips/complete. Clips already in the cloud:
 * POST /clips/{id}/thumbnail/presign → PUT → POST /clips/{id}/thumbnail/complete.
 * A failed preview never fails the clip upload.
 */
import fs from 'fs'
import https from 'https'
import http from 'http'

/** API cap (cloud_storage.clip_thumbnail_max_bytes default). Larger previews are not sent. */
export const CLIP_THUMBNAIL_MAX_BYTES = 2 * 1024 * 1024

/** Size of the preview JPG if it exists and the API will accept it, else null. */
export function clipThumbnailUploadSize(thumbPath: string | null | undefined, maxBytes = CLIP_THUMBNAIL_MAX_BYTES): number | null {
  if (!thumbPath) return null
  try {
    const size = fs.statSync(thumbPath).size
    return size > 0 && size <= maxBytes ? size : null
  } catch {
    return null
  }
}

export function buildClipPresignBody(
  base: Record<string, unknown>,
  fileSizeBytes: number,
  thumbnailSizeBytes: number | null,
): Record<string, unknown> {
  return {
    ...base,
    file_size_bytes: fileSizeBytes,
    ...(thumbnailSizeBytes ? { thumbnail_size_bytes: thumbnailSizeBytes } : {}),
  }
}

export function buildClipCompleteBody(
  clipUuid: string,
  base: Record<string, unknown>,
  hasThumbnail: boolean,
): Record<string, unknown> {
  return { clip_uuid: clipUuid, ...base, ...(hasThumbnail ? { has_thumbnail: true } : {}) }
}

/** PUT a local file to a presigned S3 URL (Content-Length must match what was signed). */
export function putFileToPresignedUrl(uploadUrl: string, filePath: string, contentType: string, timeoutMs = 300_000): Promise<void> {
  const size = fs.statSync(filePath).size
  const url = new URL(uploadUrl)
  const proto = url.protocol === 'https:' ? https : http
  return new Promise<void>((resolve, reject) => {
    const req = proto.request({
      method: 'PUT',
      hostname: url.hostname,
      port: url.port || (url.protocol === 'https:' ? 443 : 80),
      path: url.pathname + url.search,
      headers: { 'Content-Type': contentType, 'Content-Length': size },
    }, (res) => {
      res.resume()
      res.on('end', () => {
        if ((res.statusCode ?? 0) >= 400) reject(new Error(`S3 upload failed (${res.statusCode})`))
        else resolve()
      })
    })
    req.on('error', reject)
    req.setTimeout(timeoutMs, () => req.destroy(new Error('S3 upload timed out')))
    fs.createReadStream(filePath).pipe(req)
  })
}

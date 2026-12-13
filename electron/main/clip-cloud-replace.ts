/**
 * Replace the video of a clip already in the cloud (after a trim on this PC), so the share
 * link, feed post and reactions stay on the same clip instead of a second cloud copy.
 * POST /clips/{id}/video/presign → PUT file (+ preview) → POST /clips/{id}/video/complete.
 */
import fs from 'fs'
import type { ClipRecord } from './clip-store'
import { clipThumbnailUploadSize } from './clip-thumbnail-upload'

type ApiPost = (base: string, pathname: string, body: string, token: string) => Promise<unknown>
type PutFile = (url: string, filePath: string, contentType: string, timeoutMs?: number) => Promise<void>

export interface CloudReplaceDeps {
  apiBase: string
  token: string
  apiPost: ApiPost
  putFile: PutFile
}

export type CloudReplaceResult =
  | { ok: true; thumbnailUploaded: boolean }
  | { ok: false; error: string; code?: string; status?: number }

/** Timing the API stores with the new file (what a trim changes). */
export function buildClipReplaceCompleteBody(
  clipUuid: string,
  clip: Pick<ClipRecord, 'durationSeconds' | 'clipStartMs' | 'momentOffsetMs' | 'clipEvents'>,
  hasThumbnail: boolean,
): Record<string, unknown> {
  return {
    clip_uuid: clipUuid,
    duration_seconds: clip.durationSeconds,
    ...(clip.clipStartMs != null ? { clip_start_ms: Math.max(0, Math.round(clip.clipStartMs)) } : {}),
    ...(clip.momentOffsetMs != null ? { moment_offset_ms: Math.max(0, Math.round(clip.momentOffsetMs)) } : {}),
    clip_events: clip.clipEvents ?? [],
    ...(hasThumbnail ? { has_thumbnail: true } : {}),
  }
}

/**
 * True when the cloud clip is gone (deleted on the website): a fresh upload is the fix.
 * Only the API's own "Clip not found" counts — an older API without this route also answers
 * 404, and that must not drop the existing share link.
 */
export function isCloudClipGone(result: CloudReplaceResult): boolean {
  return !result.ok && result.status === 404 && result.code === 'Clip not found'
}

/**
 * True when the API has no replace route yet (older API: 404 that is not "Clip not found", or
 * 405). Upload then makes a fresh cloud copy, exactly as before this feature.
 */
export function isCloudReplaceUnavailable(result: CloudReplaceResult): boolean {
  if (result.ok) return false
  if (result.status === 405) return true
  return result.status === 404 && result.code !== 'Clip not found'
}

export async function replaceCloudClipVideo(
  deps: CloudReplaceDeps,
  clip: Pick<ClipRecord, 'apiClipId' | 'thumbPath' | 'durationSeconds' | 'clipStartMs' | 'momentOffsetMs' | 'clipEvents'>,
  uploadPath: string,
): Promise<CloudReplaceResult> {
  if (!clip.apiClipId) return { ok: false, error: 'Clip is not in the cloud' }
  const base = `/api/clips/${clip.apiClipId}/video`
  try {
    const thumbSize = clipThumbnailUploadSize(clip.thumbPath)
    const presign = await deps.apiPost(deps.apiBase, `${base}/presign`, JSON.stringify({
      file_size_bytes: fs.statSync(uploadPath).size,
      ...(thumbSize ? { thumbnail_size_bytes: thumbSize } : {}),
    }), deps.token) as { upload_url: string; clip_uuid: string; thumbnail_upload_url?: string }

    await deps.putFile(presign.upload_url, uploadPath, 'video/mp4')

    let hasThumbnail = false
    if (thumbSize && presign.thumbnail_upload_url && clip.thumbPath) {
      try {
        await deps.putFile(presign.thumbnail_upload_url, clip.thumbPath, 'image/jpeg', 60_000)
        hasThumbnail = true
      } catch { /* a failed preview never fails the clip */ }
    }

    await deps.apiPost(deps.apiBase, `${base}/complete`,
      JSON.stringify(buildClipReplaceCompleteBody(presign.clip_uuid, clip, hasThumbnail)), deps.token)
    return { ok: true, thumbnailUploaded: hasThumbnail }
  } catch (err) {
    const e = err as { message?: string; code?: string; status?: number }
    const error = e?.code === 'replacement_too_large'
      ? 'The trimmed clip is a bigger file than the shared one, so the share link still shows the old clip.'
      : e?.message ?? String(err)
    return { ok: false, error, code: e?.code, status: e?.status }
  }
}

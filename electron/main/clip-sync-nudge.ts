/**
 * Shift local clip timing after a VOD sync nudge so extract-time metadata stays aligned.
 *
 * A nudge moves where match events sit in the video; the clip file on disk does not move.
 * So `clipStartMs` (where the file was cut) stays, and the moment / event offsets move by
 * `deltaMs` both in the VOD and inside the file. Events nudged outside the file are dropped.
 */
import type { ClipRecord, ClipStore } from './clip-store'

export function shiftClipTimingByDelta(
  clip: ClipRecord,
  deltaMs: number,
): Partial<ClipRecord> {
  if (!deltaMs) return {}
  const patch: Partial<ClipRecord> = {}
  if (clip.momentOffsetMs != null) {
    patch.momentOffsetMs = Math.max(0, clip.momentOffsetMs + deltaMs)
  }
  if (clip.clipEvents?.length) {
    const fileMs = clip.durationSeconds > 0 ? Math.round(clip.durationSeconds * 1000) : Infinity
    patch.clipEvents = clip.clipEvents
      .map((ev) => ({
        ...ev,
        vod_offset_ms: Math.max(0, ev.vod_offset_ms + deltaMs),
        clip_offset_ms: ev.clip_offset_ms + deltaMs,
      }))
      .filter((ev) => ev.clip_offset_ms >= 0 && ev.clip_offset_ms <= fileMs)
  }
  return patch
}

/** Apply a sync nudge to all local clips for a match (or analysis job). */
export function applySyncNudgeToMatchClips(
  clipStore: ClipStore,
  opts: { matchId?: string | null; analysisJobId?: string | null; deltaMs: number },
): number {
  const { matchId, analysisJobId, deltaMs } = opts
  if (!deltaMs || (!matchId && !analysisJobId)) return 0

  let updated = 0
  for (const clip of clipStore.getAll()) {
    const match =
      (matchId && clip.matchId === matchId)
      || (analysisJobId && clip.analysisJobId === analysisJobId)
    if (!match) continue
    if (clip.uploadStatus === 'uploaded' || clip.uploadStatus === 'uploading') continue
    const patch = shiftClipTimingByDelta(clip, deltaMs)
    if (Object.keys(patch).length === 0) continue
    clipStore.update(clip.id, patch)
    updated++
  }
  return updated
}

import fs from 'fs'
import type { ClipRecord } from './clip-store'
import type { MatchData } from './riot-types'
import { pickDeathClips } from './death-clips'
import { pickObjectiveClips } from './objective-clips'

/**
 * Timing fields after keeping [startSec, endSec] of a clip file. `momentOffsetMs` is an absolute
 * VOD offset (unchanged); the clip file now begins `startSec` later in the match, and per-clip
 * event offsets move back by the same amount (events cut off by the trim are dropped).
 */
export function clipTimingAfterTrim(
  clip: Pick<ClipRecord, 'momentOffsetMs' | 'clipStartMs' | 'clipEvents'>,
  startSec: number,
  endSec: number,
): Pick<ClipRecord, 'momentOffsetMs' | 'clipStartMs' | 'clipEvents'> {
  const trimMs = Math.round(startSec * 1000)
  const durationMs = Math.round((endSec - startSec) * 1000)
  return {
    momentOffsetMs: clip.momentOffsetMs ?? null,
    clipStartMs: clip.clipStartMs == null ? null : clip.clipStartMs + trimMs,
    clipEvents: clip.clipEvents == null
      ? null
      : clip.clipEvents
        .map(e => ({ ...e, clip_offset_ms: e.clip_offset_ms - trimMs }))
        .filter(e => e.clip_offset_ms >= 0 && e.clip_offset_ms <= durationMs),
  }
}

/**
 * Put `replacementPath` at `targetPath`. On any failure the original stays at `targetPath`
 * (or, if even the restore fails, at `targetPath.bak`) — it is never deleted.
 */
export function replaceClipFileKeepingOriginal(targetPath: string, replacementPath: string): void {
  const backupPath = targetPath + '.bak'
  fs.renameSync(targetPath, backupPath)
  try {
    fs.renameSync(replacementPath, targetPath)
  } catch (err) {
    try {
      fs.renameSync(backupPath, targetPath)
    } catch (restoreErr) {
      throw new Error(`Trim failed and the original file is kept at ${backupPath}: ${restoreErr instanceof Error ? restoreErr.message : String(restoreErr)}`, { cause: err })
    }
    throw err
  }
  try { fs.unlinkSync(backupPath) } catch { /* backup cleanup — non-fatal */ }
}

/**
 * Single kill / death clip padding. The post-roll is wider than the known ±5 s Valorant
 * video-offset drift, so an early stamp still shows the moment before the clip ends.
 */
export const KILL_CLIP_BEFORE_MS = 8_000
export const KILL_CLIP_AFTER_MS = 6_000
export const DEATH_CLIP_BEFORE_MS = 8_000
export const DEATH_CLIP_AFTER_MS = 6_000

/** Clip window around one moment: `beforeMs` before it (clamped at 0) to `afterMs` after. */
export function momentClipWindow(offsetMs: number, beforeMs: number, afterMs: number): { startMs: number; durationMs: number } {
  const startMs = Math.max(0, offsetMs - beforeMs)
  return { startMs, durationMs: offsetMs - startMs + afterMs }
}

/** Longest multi-kill / ace clip, unless the kills themselves span longer. */
export const COMBINED_CLIP_MAX_MS = 120_000

/**
 * Clip window for a multi-kill or ace: from `preMs` before the first kill to `postMs` after the
 * last. The length cap never cuts off a kill — a spread-out ace keeps its last kill plus 3 s.
 */
export function combinedKillClipWindow(
  killOffsetsMs: number[],
  trigger: 'ace' | 'multikill',
): { startMs: number; durationMs: number } | null {
  if (killOffsetsMs.length === 0) return null
  const first = Math.min(...killOffsetsMs)
  const last = Math.max(...killOffsetsMs)
  const preMs = trigger === 'ace' ? 10_000 : 8_000
  const postMs = trigger === 'ace' ? 20_000 : 18_000
  const startMs = Math.max(0, first - preMs)
  const durationMs = Math.min(last - startMs + postMs, Math.max(COMBINED_CLIP_MAX_MS, last - startMs + 3_000))
  return { startMs, durationMs }
}

/**
 * Clutch clip: 15 s before the first kill to 20 s after the last. Capped at 120 s, but the cap
 * never cuts off the final kill (a long clutch keeps its last kill plus 3 s).
 */
export function clutchClipWindow(firstKillMs: number, lastKillMs: number): { startMs: number; durationMs: number } {
  const startMs = Math.max(0, firstKillMs - 15_000)
  const toLast = lastKillMs - startMs
  return { startMs, durationMs: Math.min(toLast + 20_000, Math.max(COMBINED_CLIP_MAX_MS, toLast + 3_000)) }
}

/**
 * True when the timeline has anything to clip: kills, or deaths / objectives with a video
 * offset. A 0-kill match can still have death clips (bad games matter most for coaching).
 */
export function timelineHasClipMoments(timeline: MatchData | null | undefined): boolean {
  if (!timeline) return false
  return (timeline.playerKills?.length ?? 0) > 0
    || pickDeathClips(timeline).length > 0
    || pickObjectiveClips(timeline).length > 0
}

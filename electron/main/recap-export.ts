import fs from 'fs'
import { join } from 'path'
import { shell } from 'electron'
import { randomUUID } from 'crypto'
import log from 'electron-log'
import { ClipExtractor } from './clip-extractor'
import type { ClipRecord, ClipStore } from './clip-store'
import type { RecordingsStore } from './recordings-store'
import { normalizeClipGame } from './clip-game'
import { isWatermarkAvailable, watermarkLogoPath } from './clip-watermark'
import { THUMBNAIL_FONT_FILE, thumbnailFontDir } from './clip-thumbnail'
import {
  RECAP_RAW_DURATION_MS,
  RECAP_RAW_LEAD_MS,
  type RecapSegment,
  buildRecapRenderArgs,
  clipRecapWindow,
  orderRecapSegments,
  recapFrameSize,
  recapRenderTimeoutMs,
  recapTotalSec,
} from './recap-render'

export interface RecapHighlightInput {
  id: string
  clipId?: string | null
  videoOffsetMs?: number | null
  rank?: number
}

export interface RecapExportDeps {
  clipStore: ClipStore
  clipExtractor: ClipExtractor
  recordingsStore: RecordingsStore
  /** Burn the UpForge logo into the recap (free: always; Pro: setting). Defaults to on. */
  shouldWatermark?: () => boolean
}

export const RECAP_CLIP_TITLE = 'Match recap'

/** Seconds into the clip of its key moment: last kill stamp, else the moment offset. */
function clipAnchorSec(clip: ClipRecord): number | null {
  const events = clip.clipEvents ?? []
  const last = events.length ? Math.max(...events.map((e) => e.clip_offset_ms)) : null
  if (last != null && Number.isFinite(last)) return last / 1000
  if (clip.momentOffsetMs != null && clip.clipStartMs != null) return (clip.momentOffsetMs - clip.clipStartMs) / 1000
  return null
}

export async function exportMatchRecap(
  deps: RecapExportDeps,
  recordingId: string,
  highlights: RecapHighlightInput[],
  maxMoments = 5,
): Promise<{ ok: boolean; path?: string; clipId?: string; error?: string }> {
  const recording = deps.recordingsStore.getById(recordingId)
  if (!recording) return { ok: false, error: 'Recording not found' }
  // Clips-only sessions have no match video; their saved clips can still make a recap.
  const recordingPath = recording.path && fs.existsSync(recording.path) ? recording.path : null
  let recordingDurationMs: number | null = null
  if (recordingPath) {
    const probe = await deps.clipExtractor.probe(recordingPath)
    if (!probe.ok) return { ok: false, error: probe.reason ?? 'Recording unreadable' }
    recordingDurationMs = probe.durationMs ?? null
  }

  const watermark = deps.shouldWatermark?.() ?? true
  const logoPath = isWatermarkAvailable() ? watermarkLogoPath() : null
  const fontDir = thumbnailFontDir()
  const fontAvailable = fs.existsSync(join(fontDir, THUMBNAIL_FONT_FILE))
  const game = normalizeClipGame(recording.game)

  const candidates: RecapSegment[] = []
  for (const h of highlights) {
    const rank = h.rank ?? 0
    const clip = h.clipId ? deps.clipStore.getById(h.clipId) : undefined
    if (clip?.path && fs.existsSync(clip.path)) {
      const probedMs = await deps.clipExtractor.probeDurationMs(clip.path)
      const window = clipRecapWindow(probedMs != null ? probedMs / 1000 : clip.durationSeconds, clipAnchorSec(clip))
      if (window.durationSec <= 0) continue
      candidates.push({
        path: clip.path,
        ...window,
        watermark: watermark && !clip.watermarked,
        hasAudio: await deps.clipExtractor.hasAudioStream(clip.path),
        timeMs: h.videoOffsetMs ?? clip.momentOffsetMs ?? clip.clipStartMs ?? null,
        rank,
      })
      continue
    }
    const offsetMs = h.videoOffsetMs
    if (!recordingPath || offsetMs == null || offsetMs < 0) continue
    const startMs = Math.max(0, offsetMs - RECAP_RAW_LEAD_MS)
    const endMs = recordingDurationMs != null
      ? Math.min(recordingDurationMs, startMs + RECAP_RAW_DURATION_MS)
      : startMs + RECAP_RAW_DURATION_MS
    if (endMs - startMs < 1000) continue
    candidates.push({
      path: recordingPath,
      startSec: startMs / 1000,
      durationSec: (endMs - startMs) / 1000,
      watermark,
      hasAudio: true,
      timeMs: offsetMs,
      rank,
    })
  }

  const segments = orderRecapSegments(candidates, maxMoments)
  if (segments.length === 0) {
    return { ok: false, error: highlights.length ? 'Could not resolve any video segments' : 'No recap moments to export' }
  }
  // Recording audio is only probed once (it is the same file for every raw moment).
  if (recordingPath && segments.some((s) => s.path === recordingPath)) {
    const recordingHasAudio = await deps.clipExtractor.hasAudioStream(recordingPath)
    for (const s of segments) if (s.path === recordingPath) s.hasAudio = recordingHasAudio
  }

  const dims = await deps.clipExtractor.probeDimensions(recordingPath ?? segments[0].path)
  const { width, height } = recapFrameSize(dims?.height)
  const recapName = `match_recap_${randomUUID()}`
  const outputPath = ClipExtractor.clipPath(recapName)
  const plan = { segments, outputPath, width, height, game, logoPath, fontAvailable }
  const totalSec = recapTotalSec(plan)

  try {
    await deps.clipExtractor.renderPrepared(
      buildRecapRenderArgs(plan),
      outputPath,
      recapRenderTimeoutMs(totalSec),
      fontAvailable ? fontDir : undefined,
    )

    let thumbPath: string | null = ClipExtractor.thumbPath(recapName)
    try {
      await deps.clipExtractor.thumbnail({ sourcePath: outputPath, offsetMs: 1000, outputPath: thumbPath })
    } catch (err) {
      log.warn('[RecapExport] Thumbnail failed:', err instanceof Error ? err.message : err)
      thumbPath = null
    }

    const durationMs = await deps.clipExtractor.probeDurationMs(outputPath)
    const clip = deps.clipStore.add({
      path: outputPath,
      thumbPath,
      trigger: 'manual',
      map: recording.map ?? null,
      agent: recording.agent ?? null,
      durationSeconds: Math.round(((durationMs ?? totalSec * 1000) / 1000) * 10) / 10,
      round: null,
      analysisJobId: recording.jobId ?? null,
      killCount: null,
      matchId: recording.matchId ?? null,
      recordingUid: recording.id,
      gameMode: recording.gameMode ?? null,
      game,
      weapon: null,
      abilitySlot: null,
    })
    deps.clipStore.update(clip.id, { title: RECAP_CLIP_TITLE, watermarked: watermark && !!logoPath })

    shell.showItemInFolder(outputPath)
    log.info('[RecapExport] Wrote match recap:', outputPath)
    return { ok: true, path: outputPath, clipId: clip.id }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    log.warn('[RecapExport] Failed:', msg)
    return { ok: false, error: msg }
  }
}

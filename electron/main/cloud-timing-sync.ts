/**
 * When this PC learns better where the match sits in the video (a sync nudge, a late round-timer read, a
 * demo), the copies already in the cloud get the same time, so a moment opens at the same second
 * everywhere. Every value sent is absolute, so sending twice changes nothing.
 */
import type { ClipRecord } from './clip-store'
import type { PendingRecording } from './recordings-store'
import type { MatchData } from './riot-types'
import { shiftClipTimingByDelta } from './clip-sync-nudge'
import { videoOffsetProvenance } from './video-offset-provenance'

export type TimingOrigin = 'manual' | 'late_sync'

/** Nudges come in quick taps: send the position the player settles on. */
export const TIMING_SETTLE_MS = 2_000
const MAX_CLIPS = 200

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

/** Where match clock 0 is in the recording file (ms, may be negative); null when no event ties them together. */
export function gameZeroMs(timeline: MatchData | null | undefined): number | null {
  const zeros = (timeline?.killEvents ?? [])
    // Some games clamp events before the recording to 0, which says nothing about the offset.
    .filter(e => finite(e.videoOffsetMs) && e.videoOffsetMs !== 0 && finite(e.timeSinceGameStartMillis))
    .map(e => e.videoOffsetMs! - e.timeSinceGameStartMillis!)
    .sort((a, b) => a - b)
  return zeros.length ? Math.round(zeros[Math.floor(zeros.length / 2)]) : null
}

/** A clip of a match event moves with the match clock. One the player saved by hand is a place in the video. */
export function followsMatchClock(clip: Pick<ClipRecord, 'trigger' | 'eventKind'>): boolean {
  return clip.trigger !== 'hotkey' && clip.trigger !== 'manual' && clip.eventKind !== 'other'
}

type Clip = Pick<ClipRecord, 'id' | 'trigger' | 'eventKind' | 'gameTimeMs' | 'momentOffsetMs' | 'recordingUid' | 'uploadStatus' | 'apiClipId'
  | 'durationSeconds' | 'clipEvents'>
type Row = Pick<PendingRecording, 'id' | 'game' | 'timeline' | 'jobId' | 'analysisId' | 'archiveId' | 'cloudArchived' | 'cloudGameZeroMs' | 'productionFixture'>

export interface CloudTimingDeps {
  recording: (id: string) => Row | undefined
  clips: () => readonly Clip[]
  updateClip: (id: string, patch: Partial<ClipRecord>) => void
  /** HTTP status, or null when the server could not be reached. */
  put: (path: string, body: Record<string, unknown>) => Promise<number | null>
  markSent: (id: string, gameZeroMs: number) => void
  isAuthenticated: () => boolean
  log: { info: (msg: string) => void }
}

export function createCloudTimingSync(deps: CloudTimingDeps, settleMs = TIMING_SETTLE_MS) {
  const waiting = new Map<string, { timer: ReturnType<typeof setTimeout>; origin: TimingOrigin }>()
  const notFound = new Map<string, number>()

  function due(id: string): { row: Row; timeline: MatchData; zero: number; clips: Clip[] } | null {
    const row = deps.recording(id)
    const timeline = row?.timeline
    if (!row || !timeline || row.productionFixture) return null
    // Cut on this PC, maybe after the upload: times in the two files may differ.
    if (timeline.vodTrimStartMs) return null
    const clips = deps.clips().filter(c => c.recordingUid === id && c.uploadStatus === 'uploaded' && c.apiClipId != null)
    const inCloud = !!row.jobId || row.analysisId != null || !!row.archiveId || !!row.cloudArchived || clips.length > 0
    const zero = gameZeroMs(timeline)
    if (!inCloud || zero == null || zero === row.cloudGameZeroMs || zero === notFound.get(id)) return null
    return { row, timeline, zero, clips }
  }

  async function send(id: string, origin: TimingOrigin): Promise<void> {
    if (!deps.isAuthenticated()) return
    const change = due(id)
    if (!change) return
    const { row, timeline, zero } = change
    const moved = finite(row.cloudGameZeroMs) ? zero - row.cloudGameZeroMs : null
    const clips = change.clips.filter(followsMatchClock).flatMap((clip) => {
      // Older clips do not know their match time: move them by the change, when it is known.
      const moment = finite(clip.gameTimeMs) ? zero + clip.gameTimeMs
        : finite(clip.momentOffsetMs) && moved != null ? clip.momentOffsetMs + moved : null
      if (!finite(moment) || moment < 0) return []
      return [{ clip, moment: Math.round(moment) }]
    }).slice(0, MAX_CLIPS)

    const sync: Record<string, number> = {}
    for (const key of ['roundTimerOffsetMs', 'videoSyncOffsetMs', 'cs2DemoVideoShiftMs'] as const) {
      const value = timeline[key]
      if (finite(value)) sync[key] = value
    }
    const status = await deps.put(`/api/recordings/${encodeURIComponent(id)}/timing`, {
      origin,
      game_zero_ms: zero,
      provenance: videoOffsetProvenance(timeline),
      sync,
      ...(clips.length ? { clips: clips.map(c => ({ clip_id: c.clip.apiClipId, moment_offset_ms: c.moment })) } : {}),
    })
    // 404: nothing of this recording is in the cloud (or an API without this page yet). Not again this session.
    if (status === 404) { notFound.set(id, zero); return }
    // Anything else is tried again at the next change.
    if (status == null || status < 200 || status >= 300) return
    deps.markSent(id, zero)
    for (const { clip, moment } of clips) {
      if (clip.momentOffsetMs == null || clip.momentOffsetMs === moment) continue
      deps.updateClip(clip.id, shiftClipTimingByDelta(clip as ClipRecord, moment - clip.momentOffsetMs))
    }
    deps.log.info(`[CloudTiming] Sent the video time (${origin}, ${clips.length} clips)`)
  }

  return {
    /** Call after a recording's match data changed. Does nothing when the cloud already has this time. */
    changed(id: string, origin?: TimingOrigin): void {
      const earlier = waiting.get(id)
      if (!earlier && !origin && !due(id)) return
      if (earlier) clearTimeout(earlier.timer)
      const row = deps.recording(id)
      const nudged = !!row?.timeline && videoOffsetProvenance(row.timeline).manualAdjustmentMs !== 0
      const from = origin ?? earlier?.origin ?? (nudged ? 'manual' : 'late_sync')
      const timer = setTimeout(() => {
        waiting.delete(id)
        void send(id, from).catch(() => { /* tried again at the next change */ })
      }, settleMs)
      timer.unref?.()
      waiting.set(id, { timer, origin: from })
    },
  }
}

export type CloudTimingSync = ReturnType<typeof createCloudTimingSync>

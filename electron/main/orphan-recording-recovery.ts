import fs from 'fs'
import { emptyMatchData } from './recording-sync'
import type { MatchData } from './riot-types'

const MIN_RECOVERY_DURATION_MS = 60_000
const MAX_RECOVERY_DURATION_MS = 8 * 60 * 60_000

export type OrphanRecordingTiming =
  | {
      status: 'ok'
      startTimeMs: number
      endTimeMs: number
      source: 'fs.birthtimeMs+fs.mtimeMs'
    }
  | {
      status: 'missing'
      reason: 'file_stat_failed' | 'invalid_file_times' | 'invalid_recording_duration'
    }

export function orphanRecordingTimingFromStat(input: {
  birthtimeMs: number
  mtimeMs: number
}): OrphanRecordingTiming {
  const { birthtimeMs, mtimeMs } = input
  if (!Number.isFinite(birthtimeMs) || !Number.isFinite(mtimeMs) || birthtimeMs <= 0 || mtimeMs <= 0) {
    return { status: 'missing', reason: 'invalid_file_times' }
  }

  const durationMs = mtimeMs - birthtimeMs
  if (durationMs < MIN_RECOVERY_DURATION_MS || durationMs > MAX_RECOVERY_DURATION_MS) {
    return { status: 'missing', reason: 'invalid_recording_duration' }
  }

  return {
    status: 'ok',
    startTimeMs: birthtimeMs,
    endTimeMs: mtimeMs,
    source: 'fs.birthtimeMs+fs.mtimeMs',
  }
}

export function inspectOrphanRecordingTiming(filePath: string): OrphanRecordingTiming {
  try {
    const stat = fs.statSync(filePath)
    return orphanRecordingTimingFromStat({
      birthtimeMs: stat.birthtimeMs,
      mtimeMs: stat.mtimeMs,
    })
  } catch {
    return { status: 'missing', reason: 'file_stat_failed' }
  }
}

export function buildOrphanValorantTimeline(
  timing: Extract<OrphanRecordingTiming, { status: 'ok' }>,
  identity: { name: string | null; tag: string | null },
): MatchData {
  const timeline = emptyMatchData('valorant', timing.startTimeMs)
  timeline.playerName = identity.name?.trim() || null
  timeline.playerTag = identity.tag?.trim() || null
  timeline.endTime = timing.endTimeMs
  return timeline
}

/** Riot-side context saved while the match was recorded (see RecordingMatchContext). */
export interface OrphanSeedContext {
  matchId?: string | null
  gameMode?: string | null
  queueId?: string | null
  puuid?: string | null
  region?: string | null
  playerName?: string | null
  playerTag?: string | null
}

/**
 * Put the saved Riot match id / player on an orphan's recovery timeline. With the match id the
 * recovery asks Riot for that exact match instead of guessing from the last 10 history entries.
 * Map and agent stay on the row only: Riot's details fill the timeline's own copies, and a label
 * here could trip the map check that guards against the wrong match.
 */
export function seedOrphanValorantTimeline(timeline: MatchData, context: OrphanSeedContext | null | undefined): MatchData {
  if (!context) return timeline
  const text = (v: string | null | undefined) => (typeof v === 'string' && v.trim() ? v.trim() : null)
  timeline.matchId = text(context.matchId) ?? timeline.matchId
  timeline.puuid = text(context.puuid) ?? timeline.puuid
  timeline.region = text(context.region) ?? timeline.region
  timeline.gameMode = text(context.gameMode) ?? timeline.gameMode
  timeline.queueId = text(context.queueId) ?? timeline.queueId
  timeline.playerName = text(context.playerName) ?? timeline.playerName
  timeline.playerTag = text(context.playerTag) ?? timeline.playerTag
  return timeline
}

/** Recovery failures that clear up once Riot Client is open again (not "this file has no match"). */
export const RETRYABLE_ORPHAN_RECOVERY_REASONS: ReadonlySet<string> = new Set([
  'riot_auth_missing',
  'match_details_unavailable',
])

/** Stop automatic retries after this long; the row then shows the Retry sync message. */
export const ORPHAN_RECOVERY_RETRY_MAX_AGE_MS = 7 * 24 * 60 * 60_000

/**
 * A stranded Valorant recording whose Riot recovery should keep retrying in the background:
 * not yet tried, or it failed only because Riot Client was closed / Riot had no answer. Before
 * this, one failed try at import made the row terminal, so it showed "Unknown map" for good.
 */
export function shouldRetryOrphanRecovery(
  rec: {
    game: string
    orphanedImport?: boolean
    orphanRecoveryError?: string | null
    recordedAt: number
    timeline?: MatchData | null
    matchStatsSyncPaused?: boolean
    analysed?: boolean
  },
  hasRichTimeline: (timeline: MatchData | null | undefined) => boolean,
  now = Date.now(),
): boolean {
  if (rec.game !== 'valorant' || !rec.orphanedImport || !rec.timeline) return false
  if (rec.analysed || rec.matchStatsSyncPaused) return false
  if (hasRichTimeline(rec.timeline)) return false
  if (!Number.isFinite(rec.recordedAt) || now - rec.recordedAt > ORPHAN_RECOVERY_RETRY_MAX_AGE_MS) return false
  const reason = rec.orphanRecoveryError ?? null
  return reason === null || RETRYABLE_ORPHAN_RECOVERY_REASONS.has(reason)
}

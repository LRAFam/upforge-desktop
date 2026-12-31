/**
 * Everything UpForge has for one match: its recording, clips, replay and report, and the way from a
 * clip back to its match. Pieces belong together by the recording id stored on them; the match id is
 * the fallback for older clips. Pure rules, so the pages stay thin views.
 */
import type { ClipRecord, ExpiredClip, PendingRecording } from '../env.d.ts'
import { footageExpiredLine, storageLine } from '../components/v3/matches/match-row'
import { matchReportPath } from './match-report'

export interface MatchRef {
  game: string
  matchId?: string | null
  recordingId?: string | null
}

export type MatchRow = Pick<PendingRecording,
  'id' | 'game' | 'matchId' | 'analysisId' | 'archiveId' | 'clipsOnly' | 'hasLocalFile' | 'footageExpiredAt' | 'productionFixture'>
  & { timeline?: unknown }
type ClipLink = Pick<ClipRecord, 'game' | 'matchId' | 'recordingUid' | 'momentOffsetMs'>
type RouteTarget = { path: string; query: Record<string, string> }

/** Video before the moment, so the player sees what led to it. */
const LEAD_IN_MS = 5_000

const sameId = (a: string | null | undefined, b: string | null | undefined): boolean =>
  !!a && !!b && a.toLowerCase() === b.toLowerCase()
/** Clips from before games were stored are Valorant. */
const clipGame = (clip: Pick<ClipRecord, 'game'>): string => clip.game ?? 'valorant'

/** This match's recording row: the one named, else by match id (one with playable video first). */
export function matchRecording<T extends MatchRow>(rows: readonly T[], ref: MatchRef): T | null {
  const own = ref.recordingId ? rows.find(r => r.id === ref.recordingId) : undefined
  if (own) return own
  const mine = rows.filter(r => r.game === ref.game && sameId(r.matchId, ref.matchId) && !r.productionFixture)
  return mine.find(r => !r.clipsOnly && r.hasLocalFile)
    ?? mine.find(r => !r.clipsOnly && (r.analysisId != null || r.archiveId))
    ?? mine.find(r => !r.clipsOnly)
    ?? mine[0]
    ?? null
}

/** Clips of this match in match order. A clip with a recording id belongs only to that recording's match. */
export function matchClips<T extends ClipLink | ExpiredClip>(clips: readonly T[], ref: MatchRef, recording?: MatchRow | null): T[] {
  const recordingId = recording?.id ?? ref.recordingId
  const matchId = ref.matchId ?? recording?.matchId
  return clips
    .filter(c => (!!recordingId && c.recordingUid === recordingId) || (clipGame(c) === ref.game && sameId(c.matchId, matchId)))
    .sort((a, b) => (a.momentOffsetMs ?? Infinity) - (b.momentOffsetMs ?? Infinity) || 0)
}

/** Opens this recording's video, at a moment when given; null when there is no video to open. */
export function watchRoute(rec: MatchRow | null | undefined, momentMs?: number | null): RouteTarget | null {
  if (!rec || rec.clipsOnly) return null
  const at: Record<string, string> = typeof momentMs === 'number' && Number.isFinite(momentMs)
    ? { seekMs: String(Math.round(Math.max(0, momentMs - LEAD_IN_MS))) }
    : {}
  if (rec.hasLocalFile) return { path: '/vod-review', query: { id: rec.id, ...at } }
  if (rec.archiveId) return { path: '/vod-review', query: { archiveId: rec.archiveId, ...at } }
  if (rec.analysisId != null) return { path: '/vod-review', query: { timelineId: String(rec.analysisId), ...at } }
  return null
}

/** Where a clip's match opens: the full video at the clip's moment, else the match's report. */
export function clipMatchLink(clip: ClipLink, rows: readonly MatchRow[]): { label: string; to: RouteTarget | string } | null {
  const rec = matchRecording(rows, { game: clipGame(clip), matchId: clip.matchId, recordingId: clip.recordingUid })
  const video = watchRoute(rec, clip.momentOffsetMs)
  if (video) return { label: 'Open match', to: video }
  const report = matchReportPath(clipGame(clip), clip.matchId ?? rec?.matchId, demoRead(rec) ? rec?.id : null)
  return report ? { label: 'Match report', to: report } : null
}

/** CS2 / Deadlock: the demo's kill rows are in (live console rows are not the demo). */
export function demoRead(rec: MatchRow | null | undefined): boolean {
  if (rec?.game !== 'cs2' && rec?.game !== 'deadlock') return false
  const t = rec.timeline as { killEvents?: unknown[]; playerKills?: unknown[]; killRowsSource?: string } | null | undefined
  return !!(t?.killEvents?.length || t?.playerKills?.length) && t?.killRowsSource !== 'live_log'
}

export function matchReportLink(ref: MatchRef, rec: MatchRow | null): string | null {
  return matchReportPath(ref.game, ref.matchId ?? rec?.matchId, demoRead(rec) ? rec?.id : null)
}

/** One plain line about this match's recording. */
export function recordingLine(rec: MatchRow | null): string {
  if (!rec) return 'No recording on this PC'
  if (rec.clipsOnly) return 'No full recording of this match'
  const stored = storageLine(!!rec.hasLocalFile, !!rec.archiveId)
  if (stored) return stored
  const expired = footageExpiredLine(rec.footageExpiredAt)
  if (expired) return expired
  return rec.analysisId != null ? 'Saved with its AI coaching' : 'Video is no longer on this PC'
}

/** The Clips page showing only this match's clips. */
export function matchClipsRoute(ref: MatchRef, rec: MatchRow | null): RouteTarget {
  const matchId = ref.matchId ?? rec?.matchId
  const recordingId = rec?.id ?? ref.recordingId
  return { path: '/clips', query: { game: ref.game, ...(matchId ? { matchId } : {}), ...(recordingId ? { recordingId } : {}) } }
}

/** The clip filter the Clips page applies for that link; null when the link names no match. */
export function clipFilterFromQuery(query: Record<string, unknown>): MatchRef | null {
  const one = (v: unknown): string | null => (typeof v === 'string' && v.length > 0 && v.length <= 100 ? v : null)
  const matchId = one(query.matchId)
  const recordingId = one(query.recordingId)
  if (!matchId && !recordingId) return null
  return { game: one(query.game) ?? '', matchId, recordingId }
}
/** Older links carry no game: the match id alone decides. */
export function clipInMatch(clip: ClipLink, ref: MatchRef): boolean {
  return matchClips([clip], { ...ref, game: ref.game || clipGame(clip) }).length > 0
}

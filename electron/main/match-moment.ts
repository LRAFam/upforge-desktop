/**
 * Where one moment of a match can be watched: the recording on this PC, a clip on this PC, the cloud
 * copy, or the 2D replay. Rounds count from 1 here, like the API's match pages; stored match data and
 * clips count from 0. Files and the API are handed in, so nothing here touches disk or network.
 */
import type { ClipRecord } from './clip-store'
import type { PendingRecording } from './recordings-store'
import type { KillEvent, MatchData } from './riot-types'
import { videoOffsetProvenance } from './video-offset-provenance'
import { deathTime, roundWindow, type CompactReplay } from '../../src/lib/replay-viewer'

export type MomentKind = 'death' | 'kill'

export interface MomentRequest {
  game: string
  matchId: string
  /** Counts from 1. */
  round: number
  /** Ms since the round started (Valorant: buy phase included). Left out = the player's own event of that round. */
  t?: number | null
  kind?: MomentKind | null
}

export interface MomentFootage {
  type: 'recording' | 'clip'
  place: 'pc' | 'cloud'
  /** `approx` can be several seconds out: say "about here". */
  confidence: 'exact' | 'approx'
  /** File path on this PC, or a short-lived https link. */
  src: string
  startMs: number
  momentMs: number
  /** The player lined the video up by hand: not proven, but better than a guess. */
  syncedByHand?: boolean
  /** Set for the recording on this PC, to open its full match page. */
  recordingId?: string
}

export interface MomentReplay { round: number; tMs: number; me: string | null }

/** Lead-in before the moment, as the API uses. An uncertain moment starts earlier, so it is not missed. */
const LEAD_IN_MS = { death: 4_000, kill: 2_000 } as const
const DEFAULT_LEAD_IN_MS = 4_000
const APPROX_LEAD_IN_MS = 8_000
/** Riot's and the replay's round clocks differ a little for the same event. */
const SAME_EVENT_MS = 1_500

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const MATCH_ID = /^[A-Za-z0-9._:-]{1,100}$/

export function parseMomentRequest(v: unknown): MomentRequest | null {
  const r = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>
  const round = num(r.round)
  const t = num(r.t)
  if (typeof r.matchId !== 'string' || !MATCH_ID.test(r.matchId)) return null
  if (r.game !== 'valorant' && r.game !== 'cs2') return null
  if (round == null || !Number.isInteger(round) || round < 1 || round > 200) return null
  return {
    game: r.game,
    matchId: r.matchId,
    round,
    t: t != null && t >= 0 ? Math.round(t) : null,
    kind: r.kind === 'death' || r.kind === 'kill' ? r.kind : null,
  }
}

export function momentStart(momentMs: number, confidence: 'exact' | 'approx', kind?: MomentKind | null): number {
  const lead = confidence === 'approx' ? APPROX_LEAD_IN_MS : kind ? LEAD_IN_MS[kind] : DEFAULT_LEAD_IN_MS
  return Math.max(0, Math.round(momentMs - lead))
}

/** The moment on the recording's own clock, and into its round when that is known. */
export function momentInRecording(timeline: MatchData | null | undefined, req: MomentRequest): { videoMs: number; roundMs: number | null } | null {
  if (!timeline) return null
  const inRound = (list: readonly KillEvent[] | undefined) =>
    (list ?? []).filter(e => e.round === req.round - 1 && num(e.videoOffsetMs) != null && e.videoOffsetMs! >= 0)
  const all = inRound(timeline.killEvents)
  const wanted = req.kind === 'death' ? inRound(timeline.playerDeaths) : req.kind === 'kill' ? inRound(timeline.playerKills) : all
  const at = (e: KillEvent) => ({ videoMs: e.videoOffsetMs!, roundMs: num(e.timeSinceRoundStartMillis) })

  if (req.t == null) {
    const first = [...wanted].sort((a, b) => a.videoOffsetMs! - b.videoOffsetMs!)[0]
    return first ? at(first) : null
  }
  const t = req.t
  const timed = (list: KillEvent[]) => list
    .filter(e => num(e.timeSinceRoundStartMillis) != null)
    .sort((a, b) => Math.abs(a.timeSinceRoundStartMillis! - t) - Math.abs(b.timeSinceRoundStartMillis! - t))
  const same = timed(wanted)[0]
  if (same && Math.abs(same.timeSinceRoundStartMillis! - t) <= SAME_EVENT_MS) return at(same)
  const near = timed(all)[0]
  if (!near) return null
  const videoMs = near.videoOffsetMs! + t - near.timeSinceRoundStartMillis!
  return videoMs >= 0 ? { videoMs, roundMs: t } : null
}

/** Only a proven video-to-match offset counts as exact. */
export function footageConfidence(timeline: MatchData | null | undefined): 'exact' | 'approx' {
  return timeline && videoOffsetProvenance(timeline).status === 'measured' ? 'exact' : 'approx'
}

type ClipTimes = Pick<ClipRecord, 'round' | 'clipStartMs' | 'momentOffsetMs' | 'durationSeconds' | 'roundTimeMs' | 'eventKind'>

/** The player moved the video sync of this match themselves. */
const syncedByHand = (timeline: MatchData | null): { syncedByHand?: true } =>
  (timeline && videoOffsetProvenance(timeline).manualAdjustmentMs !== 0 ? { syncedByHand: true } : {})

/** The moment inside a clip's file (ms), or null when the clip does not show it. */
export function momentInClip(clip: ClipTimes, req: MomentRequest, videoMs: number | null): number | null {
  const start = num(clip.clipStartMs)
  if (start == null) return null
  let inside: number | null = null
  if (videoMs != null) {
    inside = videoMs - start
  } else if (clip.round === req.round - 1 && num(clip.momentOffsetMs) != null) {
    const own = clip.momentOffsetMs! - start
    if (req.t != null) inside = num(clip.roundTimeMs) != null ? own + req.t - clip.roundTimeMs! : null
    else if (!req.kind || clip.eventKind === req.kind) inside = own
  }
  return inside != null && inside >= 0 && inside <= clip.durationSeconds * 1000 ? Math.round(inside) : null
}

const https = (v: unknown): string | null => {
  try { return typeof v === 'string' && new URL(v).protocol === 'https:' ? v : null } catch { return null }
}

/** Footage in the API's answer, best first. The replay is found separately. */
export function cloudFootage(body: unknown): MomentFootage[] {
  const sources = (body as { sources?: unknown } | null)?.sources
  if (!Array.isArray(sources)) return []
  return sources.flatMap((raw): MomentFootage[] => {
    const s = (raw ?? {}) as Record<string, unknown>
    const src = https(s.url)
    const startMs = num(s.start_ms)
    const momentMs = num(s.moment_ms)
    if ((s.type !== 'recording' && s.type !== 'clip') || !src || startMs == null || momentMs == null) return []
    return [{ type: s.type, place: 'cloud', confidence: s.confidence === 'exact' ? 'exact' : 'approx', src, startMs: Math.max(0, startMs), momentMs }]
  })
}

/** The moment on the 2D replay's clock. `me` falls back to who died or killed at that moment. */
export function momentInReplay(c: CompactReplay, req: MomentRequest, puuid: string | null): MomentReplay | null {
  const r = c.rounds.find(x => x.n === req.round)
  if (!r) return null
  const w = roundWindow(r)
  const from = r.start_ms ?? w.from
  const kills = c.kills.filter(k => k.t >= from && k.t <= w.to)
  const actor = (k: { killer: string | null; victim: string }) => (req.kind === 'kill' ? k.killer : k.victim)
  if (req.t != null && r.start_ms != null) {
    const target = r.start_ms + req.t
    const near = kills
      .filter(k => !req.kind || !puuid || actor(k) === puuid)
      .sort((a, b) => Math.abs(a.t - target) - Math.abs(b.t - target))[0]
    const same = near && Math.abs(near.t - target) <= SAME_EVENT_MS ? near : null
    if (target > w.to) return null
    return { round: r.n, tMs: same?.t ?? target, me: puuid ?? (same && req.kind ? actor(same) : null) }
  }
  if (!req.kind) return { round: r.n, tMs: kills[0]?.t ?? r.buy_end_ms ?? from, me: puuid }
  if (!puuid) return null
  const tMs = req.kind === 'death' ? deathTime(c, puuid, r) : kills.find(k => k.killer === puuid)?.t ?? null
  return tMs != null ? { round: r.n, tMs, me: puuid } : null
}

type Get = (url: string, config?: { params?: Record<string, string | number> }) => Promise<{ data?: unknown }>

export interface MomentDeps {
  recording: (game: string, matchId: string) => PendingRecording | null
  clips: () => readonly ClipRecord[]
  /** The file on this PC when the app can play it. */
  localFile: (path: string | null | undefined) => string | null
  recomputeVideoTimes: (timeline: MatchData) => void
  /** Null when signed out: this PC's own footage still plays. */
  get: Get | null
}

/** The recording's match data with its video times brought up to date; the stored row is left alone. */
function currentTimeline(rec: PendingRecording | null, recompute: MomentDeps['recomputeVideoTimes']): MatchData | null {
  if (!rec?.timeline) return null
  const { matchDetails: _raw, ...rest } = rec.timeline
  const timeline = { ...structuredClone(rest), matchDetails: null } as MatchData
  recompute(timeline)
  return timeline
}

/** Footage of the moment, best first: exact before approximate, the full recording before a clip. */
export async function findMomentFootage(req: MomentRequest, deps: MomentDeps): Promise<MomentFootage[]> {
  const rec = deps.recording(req.game, req.matchId)
  const timeline = currentTimeline(rec, deps.recomputeVideoTimes)
  const at = momentInRecording(timeline, req)
  const confidence = footageConfidence(timeline)
  const found: MomentFootage[] = []

  const file = rec && !rec.clipsOnly ? deps.localFile(rec.path) : null
  if (rec && file && at) {
    found.push({
      type: 'recording', place: 'pc', confidence, src: file, momentMs: at.videoMs,
      startMs: momentStart(at.videoMs, confidence, req.kind), recordingId: rec.id, ...syncedByHand(timeline),
    })
  }
  const id = req.matchId.toLowerCase()
  for (const clip of deps.clips()) {
    const mine = rec && clip.recordingUid ? clip.recordingUid === rec.id : clip.matchId?.toLowerCase() === id
    const inside = mine ? momentInClip(clip, req, at?.videoMs ?? null) : null
    const path = inside == null ? null : deps.localFile(clip.path)
    if (inside == null || !path) continue
    found.push({ type: 'clip', place: 'pc', confidence, src: path, momentMs: inside, startMs: momentStart(inside, confidence, req.kind), ...syncedByHand(timeline) })
    break
  }
  if (found.length || !deps.get) return found

  // The API needs the time into the round; without it there is nothing to ask for.
  const t = req.t ?? at?.roundMs
  if (t == null) return []
  try {
    const params = { round: req.round, t: Math.round(t), ...(req.kind ? { kind: req.kind } : {}) }
    const res = await deps.get(`/api/matches/${req.game}/${encodeURIComponent(req.matchId)}/moment`, { params })
    return cloudFootage(res.data)
  } catch {
    return [] // Not in the cloud, offline, or an API without this page yet.
  }
}

type ClipSource = ClipTimes & Pick<ClipRecord, 'game' | 'matchId' | 'recordingUid' | 'apiClipId'>

export interface FullMatchDeps extends Pick<MomentDeps, 'recording' | 'localFile' | 'recomputeVideoTimes' | 'get'> {
  recordingById: (id: string) => PendingRecording | null
  /** Short-lived link to a recording saved in the cloud. */
  archiveUrl: (archiveId: string) => Promise<string | null>
}

/** Where a clip sits in its recording's file. A clip's start is a place in that file, so it is exact. */
function clipInRecording(clip: ClipSource, rec: PendingRecording, recompute: MomentDeps['recomputeVideoTimes']): Pick<MomentFootage, 'startMs' | 'momentMs' | 'confidence'> | null {
  if (rec.timeline?.vodTrimStartMs) {
    // The file was cut after recording, so the clip's own place may not fit it any more: find the event again.
    if (clip.round == null || num(clip.roundTimeMs) == null) return null
    const kind = clip.eventKind === 'death' || clip.eventKind === 'kill' ? clip.eventKind : null
    const timeline = currentTimeline(rec, recompute)
    const at = momentInRecording(timeline, { game: rec.game, matchId: clip.matchId ?? '', round: clip.round + 1, t: clip.roundTimeMs, kind })
    const confidence = footageConfidence(timeline)
    return at && { momentMs: at.videoMs, startMs: momentStart(at.videoMs, confidence, kind), confidence }
  }
  const start = num(clip.clipStartMs)
  const moment = num(clip.momentOffsetMs)
  if (start != null) return { startMs: Math.max(0, start), momentMs: moment ?? start, confidence: clip.recordingUid === rec.id ? 'exact' : 'approx' }
  return moment != null ? { startMs: momentStart(moment, 'approx'), momentMs: moment, confidence: 'approx' } : null
}

/** The full recording a clip was cut from, at the clip: this PC first, then the cloud. Null when it is gone. */
export async function clipInFullMatch(clip: ClipSource, deps: FullMatchDeps): Promise<MomentFootage | null> {
  const rec = clip.recordingUid ? deps.recordingById(clip.recordingUid)
    : clip.matchId ? deps.recording(clip.game ?? 'valorant', clip.matchId) : null
  const at = rec && !rec.clipsOnly ? clipInRecording(clip, rec, deps.recomputeVideoTimes) : null
  const file = at ? deps.localFile(rec!.path) : null
  if (at && file) return { type: 'recording', place: 'pc', src: file, ...at, recordingId: rec!.id }
  if (!deps.get) return null

  if (clip.apiClipId) {
    try {
      const body = (await deps.get(`/api/clips/${clip.apiClipId}/source`)).data as { recording?: { url?: unknown } | null; start_ms?: unknown; moment_ms?: unknown } | null
      const src = https(body?.recording?.url)
      const start = num(body?.start_ms)
      if (src) return { type: 'recording', place: 'cloud', src, startMs: Math.max(0, start ?? 0), momentMs: num(body?.moment_ms) ?? start ?? 0, confidence: start != null ? 'exact' : 'approx' }
    } catch { /* Not in the cloud, offline, or an API without this page yet. */ }
  }
  // The clip was never uploaded, but its recording was. A file cut on this PC may differ from that copy.
  if (at && rec?.archiveId && !rec.timeline?.vodTrimStartMs) {
    const src = https(await deps.archiveUrl(rec.archiveId).catch(() => null))
    if (src) return { type: 'recording', place: 'cloud', src, ...at }
  }
  return null
}

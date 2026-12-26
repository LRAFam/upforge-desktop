/**
 * Which moment of the match a clip shows, in the match's own terms (not video time), so a kill on
 * the map can find its clip. Anything the source did not measure stays null.
 */
import type { ClipGame } from './clip-game'
import type { ClipRecord } from './clip-store'
import type { GameEvent, MatchData } from './riot-types'

export type ClipEventKind = 'kill' | 'death' | 'plant' | 'defuse' | 'objective' | 'other'

export type ClipMoment = Pick<ClipRecord, 'gameTimeMs' | 'roundTimeMs' | 'eventKind' | 'eventRef'>

type MatchEvent = GameEvent & { timeSinceGameStartMillis?: number; timeSinceRoundStartMillis?: number }

/** CS2 live (GSI) events are numbered from here; a parsed demo replaces and renumbers them. */
const CS2_LIVE_EVENT_ID = 900_000
/** Video-to-match sync can be seconds off: near a round's edge the round of a key press is unknown. */
const ROUND_EDGE_MS = 5_000

const ms = (value: number | null | undefined): number | null =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.round(value) : null

/** Only ids that survive the match data being fetched again; Deadlock's live and replay ids differ. */
function stableRef(game: ClipGame | null, kind: ClipEventKind, eventId: number): string | null {
  if (!Number.isInteger(eventId) || game == null || game === 'deadlock') return null
  if (game === 'cs2' && eventId >= CS2_LIVE_EVENT_ID) return null
  return `${kind}:${eventId}`
}

export function eventMoment(game: ClipGame | null, kind: ClipEventKind, event: MatchEvent): ClipMoment {
  return {
    gameTimeMs: ms(event.timeSinceGameStartMillis),
    roundTimeMs: ms(event.timeSinceRoundStartMillis),
    eventKind: kind,
    eventRef: stableRef(game, kind, event.EventID),
  }
}

/** A clip the player saved by hand: placed in the match from the nearest event with both clocks. */
export function bookmarkMoment(timeline: MatchData | null, videoOffsetMs: number): ClipMoment & { round: number | null } {
  const unknown = { gameTimeMs: null, roundTimeMs: null, eventKind: 'other' as const, eventRef: null, round: null }
  const events = (timeline?.killEvents ?? []).filter(e => ms(e.videoOffsetMs) != null && ms(e.timeSinceGameStartMillis) != null)
  if (!events.length) return unknown
  const near = events.reduce((a, b) =>
    Math.abs(b.videoOffsetMs! - videoOffsetMs) < Math.abs(a.videoOffsetMs! - videoOffsetMs) ? b : a)
  const gameTimeMs = ms(videoOffsetMs - near.videoOffsetMs! + near.timeSinceGameStartMillis!)
  if (gameTimeMs == null) return unknown

  const roundStarts = new Map<number, number>()
  for (const e of events) {
    if (typeof e.round === 'number' && ms(e.timeSinceRoundStartMillis) != null) {
      roundStarts.set(e.round, e.timeSinceGameStartMillis! - e.timeSinceRoundStartMillis!)
    }
  }
  // The next round's start must be known too, or the moment may belong to a round without kills.
  for (const [round, start] of roundStarts) {
    const next = roundStarts.get(round + 1)
    if (next != null && gameTimeMs >= start + ROUND_EDGE_MS && gameTimeMs <= next - ROUND_EDGE_MS) {
      return { ...unknown, gameTimeMs, roundTimeMs: Math.round(gameTimeMs - start), round }
    }
  }
  return { ...unknown, gameTimeMs }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** The clip's moment as the API names it; unknown values are left out. */
export function clipMomentFields(clip: ClipRecord, sourceArchiveId?: string | null): Record<string, unknown> {
  return {
    ...(sourceArchiveId && UUID.test(sourceArchiveId) ? { source_archive_id: sourceArchiveId } : {}),
    ...(clip.gameTimeMs != null ? { game_t_ms: clip.gameTimeMs } : {}),
    ...(clip.roundTimeMs != null ? { round_t_ms: clip.roundTimeMs } : {}),
    ...(clip.eventKind ? { event_kind: clip.eventKind } : {}),
    ...(clip.eventRef ? { event_ref: clip.eventRef } : {}),
  }
}

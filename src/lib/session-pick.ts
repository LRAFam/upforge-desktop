/**
 * After a session: the ONE match worth an AI review, by the player's active focus. A suggestion only; the
 * player chooses, nothing is analysed or removed by it. Numbers are the player's own focus metrics, so a
 * match without them is never suggested. Valorant only (the other games have no per-match focus numbers).
 */
import type { PendingRecording } from '../env.d.ts'
import { habitCount, habitEvents, habitShare, type FocusSample, type HabitDef } from './active-focus'
import { SESSION_GAP_MS } from './ideas/session-coach'
import { pendingMatchPrimaryAction } from './match-lifecycle'

/** Quiet this long after the last match started = the session is over (a match runs about 40 minutes). */
export const SESSION_OVER_MS = 60 * 60_000
/** An older session is not brought up again. */
export const SESSION_PICK_FOR_MS = 24 * 60 * 60_000

type Rec = PendingRecording

export interface SessionPick {
  recordingId: string
  matchId: string
  map: string | null
  agent: string | null
  /** Start of the session: answering once covers all of it. */
  sessionStart: number
  /** "6 untraded deaths, the most of the 4 matches checked." */
  reason: string
}

/** The newest run of matches with no long gap between them, oldest first. */
export function lastSession(recs: readonly Rec[]): Rec[] {
  const sorted = [...recs].sort((a, b) => b.recordedAt - a.recordedAt)
  const out: Rec[] = []
  for (const r of sorted) {
    if (out.length && out[0].recordedAt - r.recordedAt > SESSION_GAP_MS) break
    out.unshift(r)
  }
  return out
}

interface Scored { rec: Rec; count: number | null; share: number | null }

function score(rec: Rec, sample: FocusSample | undefined, habit: HabitDef): Scored | null {
  if (!sample) return null
  if (habit.per === 'clutches') {
    const e = habitEvents(habit, sample)
    return e ? { rec, count: e.of - e.n, share: null } : null
  }
  const share = habitShare(habit, sample)
  return share == null ? null : { rec, count: habitCount(habit, sample), share }
}

export function pickSessionReview(input: {
  recordings: readonly Rec[]
  samples: readonly FocusSample[]
  habit: HabitDef | null | undefined
  /** Matches that already have an AI review. */
  reviewed: readonly (string | null | undefined)[]
  /** The player answered (reviewed one, or "Not now") at this time. */
  answeredAt?: number | null
  now: number
}): SessionPick | null {
  const { habit, now } = input
  if (!habit) return null
  const session = lastSession(input.recordings.filter(r => r.game === 'valorant' && !r.productionFixture))
  const newest = session[session.length - 1]
  if (!newest || now - newest.recordedAt < SESSION_OVER_MS || now - newest.recordedAt > SESSION_PICK_FOR_MS) return null
  const start = session[0].recordedAt
  if (input.answeredAt != null && input.answeredAt >= start) return null

  // One a session: anything already reviewed, or on its way, is the one.
  const done = new Set(input.reviewed.filter((id): id is string => !!id).map(id => id.toLowerCase()))
  if (session.some(r => r.analysisId != null || r.pipelineStatus === 'analysing' || (r.pipelineStatus === 'uploading' && !r.pipelineArchiveOnly)
    || (r.matchId && done.has(r.matchId.toLowerCase())))) return null

  const byMatch = new Map(input.samples.map(s => [s.matchId.toLowerCase(), s]))
  const scored = session
    .filter(r => r.matchId && r.hasLocalFile && pendingMatchPrimaryAction(r) === 'analyse')
    .map(r => score(r, byMatch.get(r.matchId!.toLowerCase()), habit))
    .filter((s): s is Scored => s != null)
  // With one match there is nothing to choose between.
  if (scored.length < 2) return null

  const byCount = scored.every(s => s.count != null)
  const worse = (s: Scored): number => (byCount ? s.count! : habit.better === 'lower' ? s.share! : 1 - s.share!)
  const best = scored.reduce((a, b) => (worse(b) >= worse(a) ? b : a))
  if (worse(best) <= 0) return null

  const checked = `of the ${scored.length} matches checked`
  const n = best.count ?? 0
  const reason = !byCount
    ? `${habit.label}: ${Math.round(best.share! * 100)}%, the ${habit.better === 'lower' ? 'highest' : 'lowest'} ${checked}.`
    : habit.per === 'clutches'
      ? `${n} ${n === 1 ? 'clutch' : 'clutches'} lost, the most ${checked}.`
      : `${n} ${n === 1 ? habit.one : habit.many}, the most ${checked}.`
  return { recordingId: best.rec.id, matchId: best.rec.matchId!, map: best.rec.map, agent: best.rec.agent, sessionStart: start, reason }
}

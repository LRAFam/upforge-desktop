/**
 * Rank Up Challenge v2 on the desktop: what Practice shows for a player with an active challenge, and
 * when the app gives a check-in reminder. Contract: upforge-api docs/rank-up-challenge-v2.md
 * (GET /api/rank-up-challenge/v2, GET /v2/schedule, POST /v2/benchmarks/{kind}).
 *
 * Copy rules: one next step, plain words, no streaks, no guilt, never a claim that the challenge
 * caused a change and never a rank promise. Pure helpers, no Vue / IPC.
 */

export type BenchmarkKind = 'day1' | 'day30' | 'day44'
export const BENCHMARK_KINDS: readonly BenchmarkKind[] = ['day1', 'day30', 'day44']

export interface RankUpBenchmarkDue {
  kind: BenchmarkKind
  scenario: string
  label: string | null
  difficulty: string
  duration_seconds: number
  from_day: number
  to_day: number
  text: string
}

export interface RankUpCheckin {
  number: number
  opens_day: number
  /** done · upcoming · open · waiting (the one before is not done yet) · missed */
  state: string
}

export interface RankUpChallenge {
  id: number
  game: string
  /** active · completed · ended */
  status: string
  day: number
  week: number
  weekly_target: number
  if_then_plan: string | null
  checkins: RankUpCheckin[]
  cold_benchmark: {
    scenario: string | null
    label: string | null
    due: RankUpBenchmarkDue | null
    recorded: Array<{ kind: string; score: number; day: number; comparable: boolean }>
  }
  result_available: boolean
  notes: { practice_dip?: string | null; rank?: string | null }
}

export interface RankUpScheduleItem {
  scenario: string
  focus_id: number | null
  label: string
  difficulty: string
  duration_seconds: number
  sets: number
  user_drill_id: number | null
}

export interface RankUpScheduleSession {
  number: number
  done: boolean
  minutes: { min: number; max: number } | null
  items: RankUpScheduleItem[]
}

export interface RankUpSchedule {
  week: number
  /** blocked (week 1: one drill repeated) · mixed (week 2+: across both focuses) */
  mode: string
  mode_text: string | null
  dip_note: string | null
  target: number
  sessions_done: number
  repair: { for_week: number; sessions_needed: number; text: string } | null
  sessions: RankUpScheduleSession[]
  match_goals: Array<{ focus_id: number; label: string; if_then: string | null }>
  benchmark_due: RankUpBenchmarkDue | null
}

/** What main sends Practice: the challenge (null = none) and this week's drill plan (null = none / offline). */
export interface RankUpState {
  challenge: RankUpChallenge | null
  schedule: RankUpSchedule | null
}

const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null)
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null)
const int = (v: unknown, fallback = 0): number => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : fallback)
const intOrNull = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) ? v : null)

export function isBenchmarkKind(v: unknown): v is BenchmarkKind {
  return typeof v === 'string' && (BENCHMARK_KINDS as readonly string[]).includes(v)
}

function benchmarkDue(raw: unknown): RankUpBenchmarkDue | null {
  const d = obj(raw)
  const scenario = str(d?.scenario)
  if (!d || !isBenchmarkKind(d.kind) || !scenario) return null
  return {
    kind: d.kind,
    scenario,
    label: str(d.label),
    difficulty: str(d.difficulty) ?? 'medium',
    duration_seconds: int(d.duration_seconds, 60) || 60,
    from_day: int(d.from_day),
    to_day: int(d.to_day),
    text: str(d.text) ?? 'Make this your first trainer run of the day, before any warm-up. One attempt counts.',
  }
}

/** GET /api/rank-up-challenge/v2 → the challenge, or null when there is none (or the reply is not one). */
export function parseRankUpChallenge(raw: unknown): RankUpChallenge | null {
  const c = obj(obj(raw)?.challenge)
  if (!c || typeof c.id !== 'number' || typeof c.status !== 'string') return null
  const cb = obj(c.cold_benchmark)
  const notes = obj(c.notes)
  return {
    id: c.id,
    game: str(c.game) ?? 'valorant',
    status: c.status,
    day: int(c.day),
    week: int(c.week, 1),
    weekly_target: int(c.weekly_target, 3),
    if_then_plan: str(c.if_then_plan),
    checkins: (Array.isArray(c.checkins) ? c.checkins : [])
      .map(obj)
      .filter((k): k is Record<string, unknown> => !!k && typeof k.number === 'number')
      .map(k => ({ number: k.number as number, opens_day: int(k.opens_day), state: str(k.state) ?? 'upcoming' })),
    cold_benchmark: {
      scenario: str(cb?.scenario),
      label: str(cb?.label),
      due: benchmarkDue(cb?.due),
      recorded: (Array.isArray(cb?.recorded) ? cb!.recorded as unknown[] : [])
        .map(obj)
        .filter((b): b is Record<string, unknown> => !!b && typeof b.kind === 'string')
        .map(b => ({ kind: b.kind as string, score: int(b.score), day: int(b.day), comparable: b.comparable !== false })),
    },
    result_available: c.result_available === true,
    notes: { practice_dip: str(notes?.practice_dip), rank: str(notes?.rank) },
  }
}

/** GET /api/rank-up-challenge/v2/schedule → this week's plan, or null. */
export function parseRankUpSchedule(raw: unknown): RankUpSchedule | null {
  const s = obj(obj(raw)?.schedule)
  if (!s || typeof s.week !== 'number') return null
  const repair = obj(s.repair)
  return {
    week: s.week,
    mode: str(s.mode) ?? 'blocked',
    mode_text: str(s.mode_text),
    dip_note: str(s.dip_note),
    target: int(s.target, 3),
    sessions_done: int(s.sessions_done),
    repair: repair && str(repair.text)
      ? { for_week: int(repair.for_week), sessions_needed: int(repair.sessions_needed), text: str(repair.text)! }
      : null,
    sessions: (Array.isArray(s.sessions) ? s.sessions : []).map(obj).filter((x): x is Record<string, unknown> => !!x).map((x, i) => {
      const m = obj(x.minutes)
      return {
        number: int(x.number, i + 1),
        done: x.done === true,
        minutes: m ? { min: int(m.min), max: int(m.max) } : null,
        items: (Array.isArray(x.items) ? x.items : []).map(obj)
          .filter((it): it is Record<string, unknown> => !!it && !!str(it.scenario))
          .map(it => ({
            scenario: str(it.scenario)!,
            focus_id: intOrNull(it.focus_id),
            label: str(it.label) ?? str(it.scenario)!,
            difficulty: str(it.difficulty) ?? 'medium',
            duration_seconds: int(it.duration_seconds, 60) || 60,
            sets: Math.max(1, int(it.sets, 1)),
            user_drill_id: intOrNull(it.user_drill_id),
          })),
      }
    }),
    match_goals: (Array.isArray(s.match_goals) ? s.match_goals : []).map(obj)
      .filter((g): g is Record<string, unknown> => !!g && !!str(g.label))
      .map(g => ({ focus_id: int(g.focus_id), label: str(g.label)!, if_then: str(g.if_then) })),
    benchmark_due: benchmarkDue(s.benchmark_due),
  }
}

/** YYYY-MM-DD in UTC: the API's "day" for weekly sessions and cold benchmarks. */
export function utcDayKey(at: Date | number | string): string | null {
  // Trainer / MySQL stamps without an offset ("2026-11-18 11:00:00") are UTC (as trainingTimestamp reads them).
  const t = typeof at === 'string'
    ? Date.parse(/(?:Z|[+-]\d{2}:?\d{2})$/i.test(at.replace(' ', 'T')) ? at.replace(' ', 'T') : `${at.replace(' ', 'T')}Z`)
    : new Date(at).getTime()
  return Number.isFinite(t) ? new Date(t).toISOString().slice(0, 10) : null
}

/**
 * A cold benchmark must be the first trainer run of the UTC day (the API refuses it otherwise).
 * True when any known run (API history or one finished on this PC) finished on today's UTC day.
 */
export function ranTrainerToday(completedAt: ReadonlyArray<string | null | undefined>, now: Date = new Date()): boolean {
  const today = utcDayKey(now)
  return completedAt.some(at => !!at && utcDayKey(at) === today)
}

/** The benchmark due now: the schedule's (fresher) or the challenge's. */
export function dueBenchmark(state: RankUpState): RankUpBenchmarkDue | null {
  if (state.challenge?.status !== 'active' && state.challenge?.status !== 'completed') return null
  return state.schedule?.benchmark_due ?? state.challenge?.cold_benchmark.due ?? null
}

export function openCheckin(challenge: RankUpChallenge | null): RankUpCheckin | null {
  if (!challenge || challenge.status !== 'active') return null
  return challenge.checkins.find(k => k.state === 'open') ?? null
}

/** The next schedule session that is not done, or null when the week's plan is done. */
export function nextScheduleSession(schedule: RankUpSchedule | null): RankUpScheduleSession | null {
  return schedule?.sessions.find(s => !s.done && s.items.length > 0) ?? null
}

export interface WeeklyTarget {
  done: number
  /** This week's target, plus the repair sessions when last week is being made up. */
  target: number
  /** One mark per session, filled for the ones done. */
  marks: boolean[]
  /** "2 of 3 sessions this week" */
  text: string
  /** The API's repair offer (missed last week), or null. */
  repair: string | null
  met: boolean
}

/** This week's sessions against the target. No streaks: a week is the unit, and a missed one can be repaired once. */
export function weeklyTarget(schedule: RankUpSchedule | null): WeeklyTarget | null {
  if (!schedule) return null
  const target = Math.max(1, schedule.repair?.sessions_needed ?? schedule.target)
  const done = Math.max(0, schedule.sessions_done)
  const met = done >= target
  return {
    done,
    target,
    marks: Array.from({ length: Math.max(target, Math.min(done, 7)) }, (_, i) => i < done),
    text: met
      ? `${done} of ${target} sessions this week. Target reached.`
      : `${done} of ${target} sessions this week`,
    repair: schedule.repair?.text ?? null,
    met,
  }
}

export type RankUpStepKind = 'checkin' | 'benchmark' | 'session' | 'week_done' | 'result'

export interface RankUpNextStep {
  kind: RankUpStepKind
  title: string
  body: string
  /** The drill this step starts (benchmark or the schedule's next drill), if any. */
  drill: { scenario: string; label: string; difficulty: string; duration_seconds: number; user_drill_id: number | null } | null
  /** Web page for a step done on upforge.gg (the check-in, the result). */
  webPath: string | null
}

const BENCHMARK_NAME: Record<BenchmarkKind, string> = {
  day1: 'Day 1 cold benchmark',
  day30: 'Day 30 cold benchmark',
  day44: 'Day 44 retest',
}

/**
 * The cold benchmark has to be on a day with no other trainer run first. After a run today it waits:
 * one plain line for tomorrow (null on the window's last day: nothing to nag about).
 */
export function benchmarkTomorrowNote(state: RankUpState, ranToday: boolean): string | null {
  const due = dueBenchmark(state)
  const c = state.challenge
  if (!due || !c || !ranToday || c.day >= due.to_day) return null
  return `${BENCHMARK_NAME[due.kind]}: tomorrow, make ${due.label ?? 'the benchmark drill'} your first drill, before any warm-up. Open until day ${due.to_day}.`
}

/**
 * The one next step for Practice. Order: a cold benchmark that can be done now (it has a short window and
 * must come before any other drill today), an open check-in, the week's next session, then nothing left.
 * `ranToday`: a trainer run already finished today (UTC), so the benchmark waits (benchmarkTomorrowNote).
 */
export function rankUpNextStep(state: RankUpState, ranToday: boolean): RankUpNextStep | null {
  const c = state.challenge
  if (!c) return null
  const due = dueBenchmark(state)
  if (due && !ranToday) {
    const label = due.label ?? 'the benchmark drill'
    return {
      kind: 'benchmark',
      title: BENCHMARK_NAME[due.kind],
      body: `Play ${label} once, before any other drill today. One attempt counts, so no warm-up first.`,
      drill: { scenario: due.scenario, label, difficulty: due.difficulty, duration_seconds: due.duration_seconds, user_drill_id: null },
      webPath: null,
    }
  }
  if (c.status !== 'active') {
    return c.result_available
      ? { kind: 'result', title: 'Your before and after is ready', body: 'See how your focus habits looked in matches over the 30 days.', drill: null, webPath: '/rank-up-challenge/result' }
      : null
  }
  const checkin = openCheckin(c)
  if (checkin) {
    return {
      kind: 'checkin',
      title: `Check-in ${checkin.number} is ready`,
      body: 'About 5 minutes. Say how the week went, then look at your numbers and keep or adjust your focus.',
      drill: null,
      webPath: `/rank-up-challenge/check-in/${checkin.number}`,
    }
  }
  const next = nextScheduleSession(state.schedule)
  const target = weeklyTarget(state.schedule)
  if (next && !target?.met) {
    const first = next.items[0]
    const mins = next.minutes ? ` · ${next.minutes.min}–${next.minutes.max} min` : ''
    return {
      kind: 'session',
      title: `Session ${next.number}${mins}`,
      body: state.schedule?.mode_text ?? 'Play the drills below in order.',
      drill: { scenario: first.scenario, label: first.label, difficulty: first.difficulty, duration_seconds: first.duration_seconds, user_drill_id: first.user_drill_id },
      webPath: null,
    }
  }
  if (target) {
    return {
      kind: 'week_done',
      title: 'This week’s target is done',
      body: 'Extra drills are fine but optional. Play your ranked games as normal.',
      drill: null,
      webPath: null,
    }
  }
  return null
}

/** The schedule's drills for a session, in order, with how many sets each. */
export function sessionDrillLines(session: RankUpScheduleSession | null): string[] {
  return (session?.items ?? []).map(it => `${it.label}${it.sets > 1 ? ` × ${it.sets}` : ''}`)
}

export interface CheckinReminder {
  /** Remembered once shown, so each check-in is mentioned once. */
  key: string
  title: string
  body: string
}

/** The check-in reminder to show, or null (none open, or this one was already shown). */
export function checkinReminder(challenge: RankUpChallenge | null, shown: ReadonlySet<string>): CheckinReminder | null {
  const k = openCheckin(challenge)
  if (!k || !challenge) return null
  const key = `${challenge.id}:checkin:${k.number}`
  if (shown.has(key)) return null
  return {
    key,
    title: 'Rank Up Challenge',
    body: `Check-in ${k.number} is ready when you are. It takes about 5 minutes.`,
  }
}

/** POST /v2/benchmarks/{kind} reply → what Practice says afterwards. */
export interface BenchmarkOutcome {
  ok: boolean
  kind: BenchmarkKind
  score: number | null
  comparable: boolean
  message: string
}

export function benchmarkOutcome(kind: BenchmarkKind, reply: unknown, error?: string | null): BenchmarkOutcome {
  const b = obj(obj(reply)?.benchmark)
  if (!b) {
    return { ok: false, kind, score: null, comparable: false, message: error?.trim() || 'Couldn’t record the benchmark. You can record it on upforge.gg.' }
  }
  const score = typeof b.score === 'number' ? Math.round(b.score) : null
  const comparable = b.comparable !== false
  return {
    ok: true,
    kind,
    score,
    comparable,
    message: `${BENCHMARK_NAME[kind]} recorded${score != null ? `: ${score}` : ''}.${comparable ? '' : ' The settings differ from day 1, so the two are not compared.'}`,
  }
}

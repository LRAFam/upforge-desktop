import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  benchmarkOutcome, checkinReminder, parseRankUpChallenge, parseRankUpSchedule, rankUpNextStep, ranTrainerToday,
  benchmarkTomorrowNote, sessionDrillLines, utcDayKey, weeklyTarget, type RankUpState,
} from './rank-up-challenge'

// Shapes from upforge-api docs/rank-up-challenge-v2.md (lists cut).
const due = { kind: 'day1', scenario: 'head_height', label: 'Head Height Corridor', difficulty: 'medium', duration_seconds: 60, from_day: 1, to_day: 2, text: 'Make this your first trainer run of the day, before any warm-up. One attempt counts.' }
function challenge(over: Record<string, unknown> = {}) {
  return {
    success: true,
    challenge: {
      id: 1, version: 2, game: 'valorant', status: 'active', day: 1, week: 1, weekly_target: 3,
      if_then_plan: 'If I die untraded, next round I wait for utility.',
      checkins: [
        { number: 1, opens_day: 7, state: 'upcoming' },
        { number: 2, opens_day: 14, state: 'upcoming' },
        { number: 3, opens_day: 21, state: 'upcoming' },
      ],
      cold_benchmark: { scenario: 'head_height', label: 'Head Height Corridor', due: null, recorded: [] },
      result_available: false,
      notes: { practice_dip: 'From week 2 drills are mixed…', rank: 'Rank is not guaranteed.' },
      ...over,
    },
  }
}
const schedule = (over: Record<string, unknown> = {}) => ({
  success: true,
  schedule: {
    week: 1, mode: 'blocked', mode_text: 'Week 1: repeat one drill so it gets familiar.', dip_note: null,
    target: 3, sessions_done: 1, repair: null,
    sessions: [
      { number: 1, done: true, minutes: { min: 10, max: 20 }, items: [{ scenario: 'head_height', focus_id: 2, from: 'active', sets: 3, label: 'Head Height Corridor', difficulty: 'medium', duration_seconds: 60, user_drill_id: null }] },
      { number: 2, done: false, minutes: { min: 10, max: 20 }, items: [{ scenario: 'head_height', focus_id: 2, from: 'active', sets: 3, label: 'Head Height Corridor', difficulty: 'medium', duration_seconds: 60, user_drill_id: null }] },
    ],
    match_goals: [{ focus_id: 1, label: 'Deaths traded', if_then: 'When my last ranked ends, I drill for 10 minutes.' }],
    benchmark_due: null,
    ...over,
  },
})
const state = (c: unknown, s: unknown = null): RankUpState => ({ challenge: parseRankUpChallenge(c), schedule: parseRankUpSchedule(s) })

describe('Rank Up Challenge v2 on Practice', () => {
  it('reads the API shapes, and no challenge reads as null', () => {
    expect(parseRankUpChallenge({ success: true, challenge: null })).toBeNull()
    expect(parseRankUpChallenge(null)).toBeNull()
    const c = parseRankUpChallenge(challenge({ cold_benchmark: { scenario: 'head_height', label: 'Head Height Corridor', due, recorded: [] } }))!
    expect(c).toMatchObject({ id: 1, status: 'active', day: 1, weekly_target: 3 })
    expect(c.cold_benchmark.due).toMatchObject({ kind: 'day1', scenario: 'head_height', duration_seconds: 60 })
    const s = parseRankUpSchedule(schedule())!
    expect(s).toMatchObject({ week: 1, mode: 'blocked', target: 3, sessions_done: 1 })
    expect(s.sessions[1].items[0]).toMatchObject({ scenario: 'head_height', sets: 3, user_drill_id: null })
  })

  it('day 1–2: the cold benchmark is the next step, before any other drill', () => {
    const st = state(challenge({ cold_benchmark: { scenario: 'head_height', label: 'Head Height Corridor', due, recorded: [] } }), schedule({ benchmark_due: due }))
    const step = rankUpNextStep(st, false)!
    expect(step.kind).toBe('benchmark')
    expect(step.drill).toMatchObject({ scenario: 'head_height', difficulty: 'medium', duration_seconds: 60 })
    expect(step.body).toMatch(/before any other drill today/)
  })

  it('already used the trainer today: the benchmark waits for tomorrow (a separate day), and the session leads meanwhile', () => {
    const st = state(challenge({ cold_benchmark: { scenario: 'head_height', label: 'Head Height Corridor', due, recorded: [] } }), schedule({ benchmark_due: due }))
    expect(rankUpNextStep(st, true)!.kind).toBe('session')
    expect(benchmarkTomorrowNote(st, true)).toBe('Day 1 cold benchmark: tomorrow, make Head Height Corridor your first drill, before any warm-up. Open until day 2.')
    expect(benchmarkTomorrowNote(st, false)).toBeNull()
  })

  it('the last day of the window after a run today: no nagging, the week carries on', () => {
    const late = { ...due, kind: 'day30', from_day: 28, to_day: 30 }
    const st = state(challenge({ day: 30, week: 4, cold_benchmark: { scenario: 'head_height', label: 'x', due: late, recorded: [] } }), schedule({ benchmark_due: late }))
    expect(rankUpNextStep(st, true)!.kind).toBe('session')
    expect(benchmarkTomorrowNote(st, true)).toBeNull()
  })

  it('an open check-in comes next, done on upforge.gg', () => {
    const st = state(challenge({ day: 7, checkins: [{ number: 1, opens_day: 7, state: 'open' }] }), schedule())
    const step = rankUpNextStep(st, false)!
    expect(step).toMatchObject({ kind: 'checkin', webPath: '/rank-up-challenge/check-in/1', drill: null })
  })

  it('otherwise the schedule’s next session drill (week 1 blocked, week 2 mixed)', () => {
    const step = rankUpNextStep(state(challenge(), schedule()), false)!
    expect(step).toMatchObject({ kind: 'session', title: 'Session 2 · 10–20 min' })
    expect(step.body).toBe('Week 1: repeat one drill so it gets familiar.')
    const mixed = schedule({ week: 2, mode: 'mixed', mode_text: 'Week 2: mix the drills.', sessions: [
      { number: 1, done: false, minutes: null, items: [
        { scenario: 'microflick', sets: 1, label: 'Micro Flick', difficulty: 'hard', duration_seconds: 30 },
        { scenario: 'head_height', sets: 2, label: 'Head Height Corridor', difficulty: 'medium', duration_seconds: 60 },
      ] },
    ] })
    const s2 = rankUpNextStep(state(challenge({ week: 2, day: 9 }), mixed), false)!
    expect(s2.drill).toMatchObject({ scenario: 'microflick', difficulty: 'hard', duration_seconds: 30 })
    expect(sessionDrillLines(parseRankUpSchedule(mixed)!.sessions[0])).toEqual(['Micro Flick', 'Head Height Corridor × 2'])
  })

  it('weekly target with repair, and no streak or guilt copy', () => {
    expect(weeklyTarget(parseRankUpSchedule(schedule()))).toMatchObject({ done: 1, target: 3, marks: [true, false, false], text: '1 of 3 sessions this week', met: false })
    const repair = { for_week: 1, sessions_needed: 5, text: 'Missed last week’s target? Do 2 extra sessions this week and last week counts too. You can do this once.' }
    const w = weeklyTarget(parseRankUpSchedule(schedule({ repair, sessions_done: 2 })))!
    expect(w).toMatchObject({ done: 2, target: 5, repair: repair.text })
    const done = parseRankUpSchedule(schedule({ sessions_done: 3, sessions: [] }))
    expect(weeklyTarget(done)!.text).toBe('3 of 3 sessions this week. Target reached.')
    expect(rankUpNextStep({ challenge: parseRankUpChallenge(challenge()), schedule: done }, false)!.kind).toBe('week_done')
    const src = readFileSync(resolve(__dirname, 'rank-up-challenge.ts'), 'utf8')
    expect(src).not.toMatch(/streak (is|was) (lost|broken)|don['’]t break|you missed|falling behind/i)
  })

  it('finished: the before and after page, no drill', () => {
    const step = rankUpNextStep(state(challenge({ status: 'completed', day: 31, result_available: true })), false)!
    expect(step).toMatchObject({ kind: 'result', webPath: '/rank-up-challenge/result' })
  })

  it('a benchmark must be the first run of the UTC day', () => {
    const now = new Date('2026-12-02T09:00:00Z')
    expect(ranTrainerToday(['2026-12-01T23:59:00Z'], now)).toBe(false)
    expect(ranTrainerToday(['2026-12-02T00:01:00.000000Z'], now)).toBe(true)
    // Trainer stamps with no offset are UTC.
    expect(utcDayKey('2026-12-02 00:30:00')).toBe('2026-12-02')
    expect(ranTrainerToday([null, undefined, 'nonsense'], now)).toBe(false)
  })

  it('one check-in reminder per check-in', () => {
    const c = parseRankUpChallenge(challenge({ day: 14, checkins: [{ number: 1, opens_day: 7, state: 'done' }, { number: 2, opens_day: 14, state: 'open' }] }))
    const r = checkinReminder(c, new Set())!
    expect(r).toMatchObject({ key: '1:checkin:2', title: 'Rank Up Challenge' })
    expect(r.body).toBe('Check-in 2 is ready when you are. It takes about 5 minutes.')
    expect(checkinReminder(c, new Set([r.key]))).toBeNull()
    expect(checkinReminder(parseRankUpChallenge(challenge()), new Set())).toBeNull()
    expect(checkinReminder(parseRankUpChallenge(challenge({ status: 'ended', checkins: [{ number: 3, opens_day: 21, state: 'open' }] })), new Set())).toBeNull()
  })

  it('says what the benchmark reply means', () => {
    expect(benchmarkOutcome('day1', { success: true, benchmark: { kind: 'day1', score: 60, accuracy_pct: 70, day: 1, comparable: true } }))
      .toMatchObject({ ok: true, score: 60, message: 'Day 1 cold benchmark recorded: 60.' })
    expect(benchmarkOutcome('day30', { benchmark: { score: 66, comparable: false } }).message).toMatch(/settings differ from day 1/)
    expect(benchmarkOutcome('day1', null, 'A cold benchmark has to be your first trainer run of the day. Try again on another day.'))
      .toMatchObject({ ok: false, message: 'A cold benchmark has to be your first trainer run of the day. Try again on another day.' })
  })
})

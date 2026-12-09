import { describe, expect, it } from 'vitest'
import {
  FOCUS_DONE_STREAK, VALORANT_HABITS, chooseFocus, focusCheckLine, focusDoneLine, focusDoneRule, focusLeftLine, focusSamples, focusSentence, focusTrendLine, habitCount, habitDef,
  lastMatchHeadline, parkedLine, pickerLine, rankHabits, roundsToRewatch, sanitizeStoredFocus, selectActiveFocus, shareTarget,
  type FocusSample, type StoredFocus,
} from './active-focus'

const DAY = 86_400_000
const NOW = Date.parse('2026-12-07T12:00:00Z')

/** One sample match: 20 rounds, 10 deaths unless given. */
function m(i: number, metrics: Record<string, number>, extra: Partial<FocusSample> = {}): FocusSample {
  return { matchId: `m${i}`, playedAt: new Date(NOW - (20 - i) * DAY).toISOString(), metrics, rounds: 20, deaths: 10, ...extra }
}

/** Ten matches where untraded deaths cost the most rounds (6 of 10 deaths), opening deaths 3 of 20, zero-damage 2 of 20. */
const window = Array.from({ length: 10 }, (_, i) => m(i, {
  traded_death_rate: 0.4, opening_death_rate: 0.15, zero_damage_round_rate: 0.1, headshot_hit_rate: 0.2, leg_hit_rate: 0.2,
}))

describe('focusSamples', () => {
  it('joins API history with report rows for rounds and deaths, newest last, last 10 only', () => {
    const history = Array.from({ length: 12 }, (_, i) => ({ match_id: `h${i}`, played_at: null, metrics: { opening_death_rate: 0.1 } }))
    const reports = [{ match_id: 'h11', score: { ally: 9, enemy: 13 }, kda: { kills: 11, deaths: 18, assists: 3 } }]
    const s = focusSamples(history, reports)
    expect(s).toHaveLength(10)
    expect(s[0].matchId).toBe('h2')
    expect(s[9]).toMatchObject({ matchId: 'h11', rounds: 22, deaths: 18 })
    expect(s[8]).toMatchObject({ rounds: null, deaths: null })
  })
})

describe('habit counts and ranking', () => {
  it('counts untraded deaths from the traded share and the deaths in the match', () => {
    expect(habitCount(habitDef('traded_death_rate')!, m(1, { traded_death_rate: 0.4 }))).toBe(6)
    expect(habitCount(habitDef('opening_death_rate')!, m(1, { opening_death_rate: 0.15 }))).toBe(3)
    // No count without the report row, never a guess.
    expect(habitCount(habitDef('opening_death_rate')!, m(1, { opening_death_rate: 0.15 }, { rounds: null }))).toBeNull()
    expect(habitCount(habitDef('headshot_hit_rate')!, m(1, { headshot_hit_rate: 0.2 }))).toBeNull()
  })

  it('ranks the habit costing the most rounds first and hit shares last', () => {
    const r = rankHabits(window)
    expect(r.map(c => c.habit.metric)).toEqual(['traded_death_rate', 'opening_death_rate', 'zero_damage_round_rate', 'headshot_hit_rate', 'leg_hit_rate'])
    expect(r[0]).toMatchObject({ rounds: 60, matches: 10 })
  })

  it('uses the same target rule as the API', () => {
    expect(shareTarget(0.6, 'lower')).toBe(0.36)
    expect(shareTarget(0.12, 'lower')).toBe(0.1)
    expect(shareTarget(0.1, 'lower')).toBeNull()
    expect(shareTarget(0.3, 'higher')).toBe(0.33)
  })
})

describe('selectActiveFocus', () => {
  it('picks the habit that cost the most rounds when nobody chose one', () => {
    const r = selectActiveFocus({ samples: window, stored: null, now: NOW })
    expect(r.focus?.habit.metric).toBe('traded_death_rate')
    expect(r.focus?.by).toBe('auto')
    expect(r.focus?.baseline).toBe(0.6)
    expect(r.focus?.target).toBe(0.36)
    expect(r.focus?.matchesLeft).toBe(FOCUS_DONE_STREAK)
    expect(r.parked.map(p => p.habit.metric)).not.toContain('traded_death_rate')
  })

  it('stays on the remembered focus even when another habit now costs more', () => {
    const stored = selectActiveFocus({ samples: window, stored: null, now: NOW }).stored!
    const worse = window.map(s => ({ ...s, metrics: { ...s.metrics, opening_death_rate: 0.5 } }))
    expect(selectActiveFocus({ samples: worse, stored, now: NOW + DAY }).focus?.habit.metric).toBe('traded_death_rate')
  })

  it('needs a few matches with a count before picking automatically', () => {
    expect(selectActiveFocus({ samples: window.slice(0, 2), stored: null, now: NOW }).focus).toBeNull()
  })

  it('a player choice wins and is kept', () => {
    const chosen = chooseFocus('opening_death_rate', window, null, NOW)!
    expect(chosen.by).toBe('player')
    const r = selectActiveFocus({ samples: window, stored: chosen, now: NOW })
    expect(r.focus?.habit.metric).toBe('opening_death_rate')
    expect(r.focus?.by).toBe('player')
  })

  it('adopts a focus the player picked on the server over an automatic one', () => {
    const auto = selectActiveFocus({ samples: window, stored: null, now: NOW }).stored!
    const r = selectActiveFocus({
      samples: window, stored: auto, now: NOW,
      serverFocuses: [{ id: 1, metric: 'zero_damage_round_rate', target: 0.1, baseline: 0.1, started_at: '2026-11-01T00:00:00Z', origin: 'player' }],
    })
    expect(r.focus?.habit.metric).toBe('zero_damage_round_rate')
    expect(r.focus?.by).toBe('player')
  })

  it('ignores server focuses the API created itself (not a player choice)', () => {
    const r = selectActiveFocus({
      samples: window, stored: null, now: NOW,
      serverFocuses: [{ id: 1, metric: 'zero_damage_round_rate', target: 0.1, baseline: 0.1, started_at: '2026-12-01T00:00:00Z', origin: 'coach' }],
    })
    expect(r.focus?.habit.metric).toBe('traded_death_rate')
  })

  it("a coach's pick wins over the player's", () => {
    const chosen = chooseFocus('opening_death_rate', window, null, NOW)!
    const r = selectActiveFocus({ samples: window, stored: chosen, coachMetric: 'traded_death_rate', now: NOW })
    expect(r.focus?.habit.metric).toBe('traded_death_rate')
    expect(r.focus?.by).toBe('coach')
  })

  it('takes the server target for the same habit, turned into the untraded share', () => {
    const r = selectActiveFocus({
      samples: window, stored: null, now: NOW,
      serverFocuses: [{ id: 1, metric: 'traded_death_rate', target: 0.55, baseline: 0.4, started_at: null, origin: 'coach' }],
    })
    expect(r.focus?.target).toBe(0.45)
  })

  it('is done after the target is hit 3 matches in a row since it started, then the next habit takes over', () => {
    const stored = selectActiveFocus({ samples: window, stored: null, now: NOW - 10 * DAY }).stored!
    const after = (i: number, traded: number) => m(i, { traded_death_rate: traded, opening_death_rate: 0.15, zero_damage_round_rate: 0.1 }, { playedAt: new Date(NOW - (5 - i) * DAY).toISOString() })
    const two = [...window.slice(0, 8), after(1, 0.8), after(2, 0.8)]
    const r2 = selectActiveFocus({ samples: two, stored, now: NOW })
    expect(r2.focus?.habit.metric).toBe('traded_death_rate')
    expect(r2.focus?.streak).toBe(2)
    expect(r2.focus?.matchesLeft).toBe(1)

    const three = [...window.slice(0, 7), after(1, 0.8), after(2, 0.8), after(3, 0.8)]
    const r3 = selectActiveFocus({ samples: three, stored, now: NOW })
    expect(r3.justDone?.habit.metric).toBe('traded_death_rate')
    expect(r3.justDone).toMatchObject({ before: 0.6, after: 0.2 })
    expect(r3.focus?.habit.metric).toBe('opening_death_rate')
    expect(r3.stored?.done.map(d => d.metric)).toEqual(['traded_death_rate'])
    // The finished habit is not picked again straight away.
    expect(selectActiveFocus({ samples: window, stored: { ...r3.stored!, metric: 'opening_death_rate' }, now: NOW }).focus?.habit.metric).toBe('opening_death_rate')
  })

  it('a miss resets the run of matches on target', () => {
    const stored = selectActiveFocus({ samples: window, stored: null, now: NOW - 10 * DAY }).stored!
    const after = (i: number, traded: number) => m(i, { traded_death_rate: traded }, { playedAt: new Date(NOW - (5 - i) * DAY).toISOString() })
    const r = selectActiveFocus({ samples: [...window.slice(0, 7), after(1, 0.8), after(2, 0.4), after(3, 0.8)], stored, now: NOW })
    expect(r.focus?.checks.map(c => c.hit)).toEqual([true, false, true])
    expect(r.focus?.streak).toBe(1)
  })
})

describe('words', () => {
  const f = selectActiveFocus({ samples: window, stored: null, now: NOW }).focus!

  it('says the last match in the player’s own numbers', () => {
    expect(focusSentence(f)).toBe('6 of your 10 deaths last match went untraded. Take first contact with a teammate close enough to trade.')
    expect(focusDoneRule(f)).toBe('Done when it\'s at most 36% of your deaths for 3 matches in a row.')
    expect(focusTrendLine(f)).toBe('6 → 6')
  })

  it('heads the last match with its result and the habit count', () => {
    expect(lastMatchHeadline(f, { won: false, score: { ally: 9, enemy: 13 }, map: 'Bind' })).toBe('Lost 9–13 on Bind · 6 untraded deaths')
    expect(lastMatchHeadline(f, null)).toBe('6 untraded deaths')
  })

  it('names the parked habits', () => {
    expect(parkedLine(rankHabits(window).slice(1, 3))).toBe("2 more habits are parked until this one's done: opening deaths, zero-damage rounds.")
    expect(parkedLine([])).toBe('')
  })
})

describe('roundsToRewatch', () => {
  it('takes the coach’s rounds for the habit first, then the report’s round list, at most 3', () => {
    const watch = [{ round: 4, finding_id: 'trades', why: 'Died alone on B Long' }, { round: 7, finding_id: 'aim' }]
    expect(roundsToRewatch('traded_death_rate', null, watch)).toEqual([{ round: 4, why: 'Died alone on B Long' }])
    expect(roundsToRewatch('opening_death_rate', { first_death_rounds: [6, 8, 20, 21] }, watch)).toEqual([
      { round: 6, why: null }, { round: 8, why: null }, { round: 20, why: null },
    ])
    expect(roundsToRewatch('zero_damage_round_rate', { zero_damage_rounds: ['x', 0, 3] }, null)).toEqual([{ round: 3, why: null }])
  })
})

describe('sanitizeStoredFocus', () => {
  it('drops anything malformed', () => {
    const ok: StoredFocus = { v: 1, metric: 'opening_death_rate', by: 'auto', since: '2026-12-01T00:00:00Z', baseline: 0.2, target: 0.12, done: [] }
    expect(sanitizeStoredFocus(ok)).toEqual(ok)
    expect(sanitizeStoredFocus({ ...ok, metric: 'nope' })).toBeNull()
    expect(sanitizeStoredFocus({ ...ok, since: 'x' })).toBeNull()
    expect(sanitizeStoredFocus(null)).toBeNull()
  })
})

describe('clutch habit (pooled, rare)', () => {
  const clutch = habitDef('clutch_win_rate')!
  /** A match with `of` clutches, `n` won (no clutch: no counts at all). */
  const c = (i: number, n: number, of: number) => m(i, { opening_death_rate: 0.15, ...(of ? { clutch_win_rate: n / of } : {}) },
    of ? { counts: { clutch_win_rate: { n, of } } } : {})

  it('is the last Valorant habit and is never picked automatically', () => {
    expect(VALORANT_HABITS[VALORANT_HABITS.length - 1].metric).toBe('clutch_win_rate')
    const samples = Array.from({ length: 10 }, (_, i) => c(i, 0, 2))
    const r = selectActiveFocus({ samples, stored: null, now: NOW })
    expect(r.focus?.habit.metric).toBe('opening_death_rate')
    expect(r.parked.find(p => p.habit.metric === 'clutch_win_rate')).toMatchObject({ rounds: null, share: 0 })
  })

  it('is not offered until there are enough clutches in the window', () => {
    const few = [c(1, 1, 1), c(2, 0, 0), c(3, 0, 2)]
    expect(rankHabits(few).some(r => r.habit.metric === 'clutch_win_rate')).toBe(false)
    expect(chooseFocus('clutch_win_rate', few, null, NOW)).toBeNull()
    const enough = [...few, c(4, 1, 2)]
    expect(rankHabits(enough).find(r => r.habit.metric === 'clutch_win_rate')?.share).toBe(0.4)
    expect(chooseFocus('clutch_win_rate', enough, null, NOW)).toMatchObject({ baseline: 0.4, target: 0.44 })
  })

  it('counts clutches won per match and never calls a match without one a miss', () => {
    expect(habitCount(clutch, c(1, 1, 3))).toBe(1)
    expect(habitCount(clutch, c(1, 0, 0))).toBeNull()
  })

  it('is done on clutches pooled since it started, never on one match', () => {
    const before = [c(1, 0, 3), c(2, 1, 3)] // 1 of 6
    const stored = chooseFocus('clutch_win_rate', before, null, NOW - 15 * DAY)!
    expect(stored.target).toBe(0.18)
    // After the start: one won clutch (100% in that match) is not enough to finish.
    let r = selectActiveFocus({ samples: [...before, c(10, 1, 1), c(11, 0, 0)], stored, now: NOW })
    expect(r.justDone).toBeNull()
    expect(r.focus?.sample).toEqual({ events: 1, good: 1, needed: 5, share: null })
    expect(focusLeftLine(r.focus!)).toBe('4 more clutches to go')
    expect(focusSentence(r.focus!)).toBe(`You were not left in a clutch last match. ${clutch.tip}`)
    // Five clutches since the start, 2 won = 40% ≥ 18%: done.
    r = selectActiveFocus({ samples: [...before, c(10, 1, 1), c(12, 1, 4)], stored, now: NOW })
    expect(r.justDone).toMatchObject({ before: 0.167, after: 0.4, events: 5 })
    expect(focusDoneLine(r.justDone!)).toBe('Clutches won: 17% → 40% over your last 5 clutches.')
  })

  it('says how it is judged and lists clutch rounds to rewatch, lost first', () => {
    expect(focusDoneRule({ habit: clutch, target: 0.44 })).toBe('Done when you win at least 44% of your clutches since this focus started, over at least 5 of them.')
    expect(focusCheckLine({ habit: clutch })).toContain("A match without one doesn't count")
    const facts = { extras: { situations: { clutches: [{ n: 3, vs: 2, won: true }, { n: 9, vs: 4, won: false }] } } }
    expect(roundsToRewatch('clutch_win_rate', facts, [])).toEqual([{ round: 9, why: '1v4 clutch, lost' }, { round: 3, why: '1v2 clutch, won' }])
  })

  it('keeps the history counts', () => {
    const s = focusSamples([{ match_id: 'a', played_at: null, metrics: { clutch_win_rate: 0.5 }, counts: { clutch_win_rate: { n: 1, of: 2 } } }], [])
    expect(s[0].counts?.clutch_win_rate).toEqual({ n: 1, of: 2 })
  })
})

describe('server focus', () => {
  it('the one done moment when the server moved on from the remembered habit', () => {
    const prev = selectActiveFocus({ samples: window, stored: null, now: NOW - 5 * DAY }).stored!
    expect(prev.metric).toBe('traded_death_rate')
    const r = selectActiveFocus({
      samples: window, stored: prev, now: NOW,
      serverActive: { id: 2, metric: 'opening_death_rate', target: 0.09, baseline: 0.15, started_at: new Date(NOW - DAY).toISOString(), status: 'active', picked_by: 'auto' },
      serverLastCompleted: { id: 1, metric: 'traded_death_rate', target: 0.66, baseline: 0.6, started_at: prev.since, status: 'achieved',
        checks: [{ value: 0.7 }, { value: 0.8 }, { value: 0.9 }] } as never,
    })
    expect(r.focus?.habit.metric).toBe('opening_death_rate')
    expect(r.justDone?.habit.metric).toBe('traded_death_rate')
    expect(r.justDone?.after).toBe(0.2)
    // Remembered: the next load has nothing new to celebrate.
    const again = selectActiveFocus({ samples: window, stored: r.stored, now: NOW, serverActive: { id: 2, metric: 'opening_death_rate', target: 0.09, baseline: 0.15, started_at: new Date(NOW - DAY).toISOString(), status: 'active' }, serverLastCompleted: null })
    expect(again.justDone).toBeNull()
  })

  it('says who set it', () => {
    expect(pickerLine('coach')).toBe('Set by your coach.')
    expect(pickerLine('coach', 'Sam')).toBe('Set by your coach, Sam.')
  })
})


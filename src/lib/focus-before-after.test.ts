/** Before vs now for a focus (newer API `before_after`), with the older API kept working. */
import { describe, expect, it } from 'vitest'
import {
  focusBandLine, focusBeforeAfterLine, focusCheckLine, focusDoneLine, focusDoneRule, focusLeftLine, habitBeforeAfter, habitDef, selectActiveFocus,
  type FocusSample, type ServerFocusLike,
} from './active-focus'
import { beforeAfterOf, focusResult, focusSubline, parseBeforeAfter, type Focus } from './focus'
import { focusProgressLine, type FocusItem } from './focuses'
import { afterSlots, planFocusLine } from '../components/v3/home/focus-loop'

const DAY = 86_400_000
const NOW = Date.parse('2026-12-20T12:00:00Z')
const samples: FocusSample[] = Array.from({ length: 10 }, (_, i) => ({
  matchId: `m${i}`, playedAt: new Date(NOW - (20 - i) * DAY).toISOString(), rounds: 20, deaths: 10,
  metrics: { traded_death_rate: 0.4, opening_death_rate: 0.15, zero_damage_round_rate: 0.1, headshot_hit_rate: 0.2, leg_hit_rate: 0.2 },
}))

const ba = (extra: Record<string, unknown> = {}) => ({
  before: 0.3, before_matches: 20, before_source: 'matches', now: 0.24, now_low: 0.2, now_high: 0.28, now_matches: 9,
  per: 'per_event', min_matches: 8, max_matches: 15, matches_until_verdict: 0, clears_before: true, judged_by: 'before_after', recheck: null, ...extra,
})

const server = (extra: Partial<ServerFocusLike> = {}): ServerFocusLike => ({
  id: 5, metric: 'opening_death_rate', target: 0.12, baseline: 0.15, started_at: new Date(NOW - 3 * DAY).toISOString(), status: 'active', picked_by: 'auto',
  progress: { rule: 'before_after', streak: 1, matches_left: 0, games_played: 9 },
  before_after: ba(),
  ...extra,
})

describe('active focus, newer API', () => {
  it('reads before/now from the server and does not count 3 in a row', () => {
    const r = selectActiveFocus({ samples, stored: null, now: NOW, serverActive: server({ before_after: ba({ now_matches: 6, matches_until_verdict: 2, clears_before: false }) }) })
    const f = r.focus!
    expect(f.beforeAfter).toMatchObject({ before: 0.3, now: 0.24, matches: 6, untilVerdict: 2 })
    expect(f.matchesLeft).toBe(2)
    expect(focusLeftLine(f)).toBe("2 more matches until it's judged")
    expect(focusBeforeAfterLine(f)).toBe('Before 30% of rounds (your last 20 matches) → now 24% of rounds, over 6 matches')
    expect(focusBandLine(f)).toBe('Likely between 20% and 28% of rounds. Too early to call.')
    expect(focusDoneRule(f)).toBe("Judged after 8 matches: it passes when it's clearly lower than before (30% of your rounds).")
    expect(focusCheckLine(f)).not.toMatch(/in a row/)
    expect(planFocusLine(f)).toBe("Your focus: opening deaths · 2 more matches until it's judged")
    expect(afterSlots(f)).toEqual([
      { label: 'Before', state: 'waiting', value: '30%' },
      { label: 'Now, over 6 matches', state: 'waiting', value: '24%' },
      { label: "Until it's judged", state: 'waiting', value: '2 matches' },
    ])
  })

  it('says "where this focus started" with too few earlier matches, and waits for the first match', () => {
    const f = selectActiveFocus({ samples, stored: null, now: NOW, serverActive: server({ before_after: ba({ before_source: 'starting_value', before_matches: 2, now: null, now_low: null, now_high: null, now_matches: 0, matches_until_verdict: 8, clears_before: false }) }) }).focus!
    expect(focusBeforeAfterLine(f)).toBe('Before 30% of rounds (where this focus started)')
    expect(focusBandLine(f)).toBe('')
    expect(focusCheckLine(f)).toContain("judged after 8 matches against where it started")
    expect(afterSlots(f)[1]).toEqual({ label: 'Now', state: 'waiting', value: 'from your next match' })
  })

  it('turns traded into untraded, band included', () => {
    const h = habitDef('traded_death_rate')!
    const out = habitBeforeAfter(h, server({ metric: 'traded_death_rate', before_after: ba({ before: 0.4, now: 0.55, now_low: 0.5, now_high: 0.6 }) }))
    expect(out).toMatchObject({ before: 0.6, now: 0.45, low: 0.4, high: 0.5 })
  })

  it('the done moment says before → now over the matches counted', () => {
    const prev = selectActiveFocus({ samples, stored: null, now: NOW - 5 * DAY }).stored!
    const r = selectActiveFocus({
      samples, stored: prev, now: NOW, serverActive: server(),
      serverLastCompleted: { ...server({ id: 4, metric: prev.metric, status: 'achieved' }), before_after: ba({ before: 0.4, now: 0.55, now_matches: 10 }) },
    })
    expect(r.justDone).toMatchObject({ before: 0.6, after: 0.45, matches: 10 })
    expect(focusDoneLine(r.justDone!)).toBe('Untraded deaths: before 60% of deaths → now 45% of deaths, over 10 matches.')
  })
})

describe('active focus, older API (no before_after)', () => {
  it('keeps the in-a-row display', () => {
    const f = selectActiveFocus({ samples, stored: null, now: NOW, serverActive: server({ progress: { rule: 'in_a_row', streak: 1, matches_left: 2 }, before_after: undefined }) }).focus!
    expect(f.beforeAfter).toBeNull()
    expect(f.matchesLeft).toBe(2)
    expect(focusLeftLine(f)).toBe('2 matches left')
    expect(focusDoneRule(f)).toMatch(/3 matches in a row/)
    expect(afterSlots(f)).toHaveLength(3)
  })

  it('ignores a before_after block when the rule is not before_after, and junk blocks', () => {
    expect(habitBeforeAfter(habitDef('opening_death_rate')!, server({ progress: { rule: 'in_a_row' } }))).toBeNull()
    expect(habitBeforeAfter(habitDef('opening_death_rate')!, server({ before_after: 'nope' }))).toBeNull()
    expect(habitBeforeAfter(habitDef('opening_death_rate')!, server({ before_after: ba({ judged_by: 'pooled' }) }))).toBeNull()
    expect(parseBeforeAfter(null)).toBeNull()
  })
})

const focus = (extra: Partial<Focus> = {}): Focus => ({
  id: 9, metric: 'opening_death_rate', label: 'Opening deaths', better: 'lower', baseline: 0.15, target: 0.12, checks: [{ match_id: 'a', value: 0.2, hit: false, played_at: null }],
  progress: { games_played: 9, hits: 4, games_required: 9, hits_required: 5, status: 'active', rule: 'before_after' },
  started_at: null, completed_at: null, before_after: ba({ before_source: 'matches', matches_until_verdict: 0 }), ...extra,
})

describe('focus card and list (shared with the web)', () => {
  it('subline and list line say before → now', () => {
    expect(focusSubline(focus())).toBe('Before 30% (your last 20 matches) → now 24%, over 9 matches')
    const item = { ...focus(), unit: 'share_of_rounds', status: 'active' } as FocusItem
    expect(focusProgressLine(item)).toBe('Before 30% of rounds (your last 20 matches) → now 24% of rounds, over 9 matches')
    expect(focusProgressLine({ ...item, status: 'achieved' })).toMatch(/^Done: Before 30% of rounds/)
  })

  it('the result card uses before → now, the band and the recheck', () => {
    const done = focus({ progress: { ...focus().progress, status: 'achieved' }, before_after: ba({ recheck: { status: 'held', value: 0.25, matches: 6 } }) })
    expect(focusResult(done, null)?.body).toBe('Before 30% (your last 20 matches) → now 24%, over 9 matches. Likely between 20% and 28%: clearly better than before. Rechecked 2 weeks later: still better than before (25% over 6 matches).')
  })

  it('falls back to the old words without before_after', () => {
    const old = focus({ progress: { games_played: 1, hits: 0, games_required: 3, hits_required: 2, status: 'active', rule: 'in_a_row' }, before_after: undefined })
    expect(beforeAfterOf(old)).toBeNull()
    expect(focusSubline(old)).toMatch(/^Started at 15%/)
  })
})

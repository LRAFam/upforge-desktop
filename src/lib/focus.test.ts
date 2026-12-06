import { readFileSync } from 'fs'
import { join } from 'path'
import { describe, expect, it } from 'vitest'
import { decidedStats, focusAttemptLine, focusLastTryLine, focusBeforeAfter, focusChangeLine, focusDateSpan, deriveRoundFacts, sanitizeRoundFacts, focusHeadline, focusResult, pickFocusResult, focusSlots, focusSubline, focusSyncMessage, focusTransitionText, hydrateFocusResponse, pct, type Focus, type FocusResponse, type FocusUpdate, VALORANT_FOCUS_DESKTOP_ONLY } from './focus'

const base: Focus = {
  id: 1, metric: 'opening_death_rate', label: 'Opening deaths', better: 'lower', baseline: 0.364, target: 0.22,
  checks: [{ match_id: 'a', value: 0.18, hit: true, played_at: null }],
  progress: { games_played: 1, hits: 1, games_required: 3, hits_required: 2, status: 'active' },
  started_at: null, completed_at: null,
}

describe('focus display', () => {
  it('formats rates and slots', () => {
    expect(pct(0.364)).toBe('36%')
    expect(pct(null)).toBe('—')
    expect(focusSlots(base)).toEqual(['hit', 'pending', 'pending'])
  })
  it('describes active, achieved and missed focuses', () => {
    expect(focusHeadline(base)).toBe('Opening deaths under 22%')
    expect(focusSubline(base)).toBe('Started at 36%. Hit it in 1 more of your next 2 games.')
    const done = { ...base, progress: { ...base.progress, games_played: 2, hits: 2, status: 'achieved' } }
    expect(focusHeadline(done)).toBe('Focus achieved: opening deaths under 22%')
    const higher = { ...base, better: 'higher' as const, label: 'Deaths traded', target: 0.26 }
    expect(focusHeadline(higher)).toBe('Deaths traded over 26%')
  })
})

const update: FocusUpdate = {
  focus: base, focus_event: 'checked', match_id: 'a',
  report: { notes: { headline: { finding_id: 'opening', text: 'Stay alive for the trade.' }, next_action: { finding_id: 'opening', text: 'Wait for your teammate.' } } },
}
const response: FocusResponse = { success: true, focus: base, history: [], notes_usage: { used: 1, limit: 10 } }

describe('restoring focus reports', () => {
  it('restores the matching report while keeping the API focus authoritative', () => {
    const refreshed = { ...base, progress: { ...base.progress, status: 'achieved' } }
    const result = hydrateFocusResponse({ ...response, focus: refreshed }, update)
    expect(result.latest?.report?.notes?.next_action?.text).toBe('Wait for your teammate.')
    expect(result.focus?.progress.status).toBe('achieved')
    expect(result.latest?.focus?.progress.status).toBe('achieved')
  })

  it('does not attach stale notes after the API rotates or clears the focus', () => {
    expect(hydrateFocusResponse({ ...response, focus: { ...base, id: 2 } }, update).latest).toBeNull()
    expect(hydrateFocusResponse({ ...response, focus: null }, update).latest).toBeNull()
  })

  it('does not show an older match report when another device has added a check', () => {
    const newer = { ...base, checks: [...base.checks, { ...base.checks[0], match_id: 'newer' }] }
    expect(hydrateFocusResponse({ ...response, focus: newer }, update).latest).toBeNull()
  })

  it('restores notes for a newly created focus before its first check', () => {
    const created = { ...base, checks: [] }
    expect(hydrateFocusResponse({ ...response, focus: created }, { ...update, focus: created }).latest?.report).toEqual(update.report)
  })

  it('explains observed completion without inventing an outcome for an active previous focus', () => {
    const next = { ...update, focus: { ...base, id: 2 }, previous_focus: base }
    expect(focusTransitionText(next)).toBe('Your focus changed from Opening deaths under 22% after a new match.')
    expect(focusTransitionText({ ...next, previous_focus: { ...base, progress: { ...base.progress, status: 'achieved' } } })).toContain('You achieved your previous focus')
    expect(focusTransitionText({ ...next, previous_focus: { ...base, progress: { ...base.progress, status: 'missed' } } })).toContain('ended without reaching its target')
  })
})

describe('focus sync messages', () => {
  it.each([
    ['sync_in_progress', 'already being checked'],
    ['not_your_match', 'does not match'],
    ['http_502', 'AI service'],
    ['http_500', 'could not process'],
    ['network_error', 'Could not reach'],
    ['riot_client_unavailable', 'Open Valorant'],
    ['sign_in_required', 'Sign in'],
  ])('explains %s instead of reporting an empty sync as up to date', (reason, message) => {
    expect(focusSyncMessage({ ok: false, reason, uploaded: 0, skipped: 0, latest: null })).toContain(message)
  })
})


// Round shape of the real anonymised Bind match (upforge-frontend/tests/fixtures/valorant-match-report-bind.json).
const BIND_ROUNDS = 'RRBBRBBBRBBBBBRRBRRBRB'.split('')
const BIND_FIRST_DEATHS = new Set([3, 6, 7, 8, 11, 14, 20, 21])
const bind = {
  map: 'Bind',
  finalStats: { team: 'Red' },
  finalScore: { allyScore: 9, enemyScore: 13 },
  roundSummaries: BIND_ROUNDS.map((w, i) => ({ winningTeam: w === 'R' ? 'Red' : 'Blue', playerWasFirstBlood: BIND_FIRST_DEATHS.has(i + 1) })),
}

describe('deriveRoundFacts', () => {
  it('reads the real Bind match: 9–13, died first in 8 rounds, won 1 of them', () => {
    const f = deriveRoundFacts(bind)!
    expect(f).toMatchObject({ map: 'Bind', ally: 9, enemy: 13 })
    expect(f.rounds).toHaveLength(22)
    expect(f.rounds.filter(r => r.diedFirst)).toHaveLength(8)
    expect(f.rounds.filter(r => r.diedFirst && r.won)).toHaveLength(1)
    expect(f.rounds[20]).toEqual({ won: true, diedFirst: true })
  })

  it('accepts ALLY/ENEMY rounds without a team and refuses unclear shapes', () => {
    expect(deriveRoundFacts({ roundSummaries: [{ winningTeam: 'ALLY' }, { winningTeam: 'ENEMY' }] })).toMatchObject({ ally: 1, enemy: 1 })
    expect(deriveRoundFacts({ roundSummaries: [{ winningTeam: 'Red' }] })).toBeNull() // no team to compare with
    expect(deriveRoundFacts({ roundSummaries: [{ winningTeam: null }], finalStats: { team: 'Red' } })).toBeNull()
    expect(deriveRoundFacts({ roundSummaries: [] })).toBeNull()
    expect(deriveRoundFacts(null)).toBeNull()
  })

  it('falls back to counted rounds when the final score disagrees', () => {
    const f = deriveRoundFacts({ ...bind, finalScore: { allyScore: 13, enemyScore: 9 } })!
    expect([f.ally, f.enemy]).toEqual([9, 13])
  })
})

describe('decidedStats', () => {
  it('shows only numbers that follow from the rounds', () => {
    const items = decidedStats(deriveRoundFacts(bind))
    expect(items[0]).toMatchObject({ value: '1/8', caption: 'Rounds won after you died first', tone: 'loss' })
    expect(items[0].sub).toBe('You died first in 8 of 22 rounds')
    expect(items[1]).toMatchObject({ value: '8/14' })
  })

  it('is empty when there are no facts or no first deaths', () => {
    expect(decidedStats(null)).toEqual([])
    expect(decidedStats({ map: null, ally: 1, enemy: 0, rounds: [{ won: true, diedFirst: false }] })).toEqual([])
  })
})

describe('sanitizeRoundFacts', () => {
  it('keeps valid facts and drops tampered or oversized ones', () => {
    const f = deriveRoundFacts(bind)
    expect(sanitizeRoundFacts(f)).toEqual(f)
    expect(sanitizeRoundFacts({ ...f, ally: 20 })).toBeNull()
    expect(sanitizeRoundFacts({ ...f, rounds: [{ won: 'yes', diedFirst: false }] })).toBeNull()
    expect(sanitizeRoundFacts({ map: null, ally: 41, enemy: 0, rounds: Array(41).fill({ won: true, diedFirst: false }) })).toBeNull()
    expect(sanitizeRoundFacts(undefined)).toBeNull()
  })
})

describe('focusBeforeAfter', () => {
  const base = { id: 1, metric: 'leg_hit_rate', label: 'Hits on the legs', better: 'lower' as const, baseline: 0.3, target: 0.18,
    progress: { games_played: 2, hits: 1, games_required: 3, hits_required: 2, status: 'active' }, started_at: null, completed_at: null }
  it('is null until a game has been checked', () => {
    expect(focusBeforeAfter({ ...base, checks: [] })).toBeNull()
  })
  const check = (value: number, i: number) => ({ match_id: `m${i}`, value, hit: false, played_at: null })
  it('is an early read below 3 checked games, however big the change', () => {
    const r = focusBeforeAfter({ ...base, checks: [0.2, 0.1].map(check) })
    expect(r).toMatchObject({ games: 2, verdict: 'early' })
    expect(r!.before).toMatch(/30/)
    expect(r!.since).toMatch(/15/)
  })
  it('compares the baseline with the average from 3 games, respecting direction and a minimum change', () => {
    expect(focusBeforeAfter({ ...base, checks: [0.2, 0.1, 0.15].map(check) })!.verdict).toBe('better')
    expect(focusBeforeAfter({ ...base, checks: [0.4, 0.35, 0.45].map(check) })!.verdict).toBe('worse')
    expect(focusBeforeAfter({ ...base, checks: [0.29, 0.31, 0.3].map(check) })!.verdict).toBe('same')
  })
})

describe('focusResult', () => {
  const base = {
    id: 1, metric: 'opening_death_rate', label: 'Opening deaths', better: 'lower' as const, baseline: 0.36, target: 0.22,
    started_at: null, completed_at: null,
  }
  const done = (status: 'achieved' | 'missed', values: number[], hits: number) => ({
    ...base,
    checks: values.map((v, i) => ({ match_id: `m${i}`, value: v, hit: v <= 0.22, played_at: null })),
    progress: { games_played: values.length, hits, games_required: 3, hits_required: 2, status },
  })
  const next = (id: number, metric: string, attempt = 1) => ({
    ...base, id, metric, label: metric === base.metric ? base.label : 'Deaths traded', better: 'higher' as const, target: 0.26, attempt,
    checks: [], progress: { games_played: 0, hits: 0, games_required: 3, hits_required: 2, status: 'active' },
  })

  it('is null while a focus is running or has no games', () => {
    expect(focusResult(next(2, 'x') as never, null)).toBeNull()
    expect(focusResult(done('achieved', [], 0), null)).toBeNull()
  })

  it('celebrates an achieved focus with the player numbers and names the new one', () => {
    const r = focusResult(done('achieved', [0.1, 0.2], 2), next(2, 'traded_death_rate'))!
    expect(r.tone).toBe('achieved')
    expect(r.title).toBe('Focus complete: opening deaths')
    expect(r.body).toBe('On target in 2 of 2 games (goal under 22%). Started at 36%, 15% average over 2 games (early read).')
    expect(r.next).toBe('New focus: Deaths traded over 26%.')
  })

  it('says why a missed focus comes back and which attempt it is', () => {
    const r = focusResult(done('missed', [0.4, 0.5], 0), next(2, 'opening_death_rate', 2))!
    expect(r.tone).toBe('missed')
    expect(r.next).toContain('stays your focus')
    expect(r.next).toContain('Second attempt')
  })

  it('names a late attempt as a full phrase, never a template fragment', () => {
    const r = focusResult(done('missed', [0.4, 0.5], 0), next(2, 'opening_death_rate', 10))!
    expect(r.next).toContain('Attempt 10 — practise it')
    expect(r.next).not.toMatch(/Try \d+:/)
  })

  it('without a next focus yet, says when it comes', () => {
    expect(focusResult(done('achieved', [0.1, 0.1], 2), null)!.next).toContain('next ranked match')
  })

  it('names the finished attempt by number, dates and outcome', () => {
    const d = { ...done('missed', [0.4, 0.5], 0), started_at: '2026-11-10T12:00:00Z', completed_at: '2026-11-17T12:00:00Z' }
    expect(focusResult(d, null)!.attemptLine).toBe('Attempt 1 · 10–17 Nov · missed, 0 of 2 games on target')
    expect(focusAttemptLine({ ...d, attempt: 2, started_at: '2026-10-28T12:00:00Z', completed_at: '2026-11-03T12:00:00Z' }))
      .toBe('Attempt 2 · 28 Oct – 3 Nov · missed, 0 of 2 games on target')
  })

  it('explains why a retry has a new starting point and target', () => {
    const d = done('missed', [0.4, 0.5], 0)
    const retry = { ...next(2, 'opening_death_rate', 2), better: 'lower' as const, baseline: 0.44, target: 0.26 }
    expect(focusResult(d, retry)!.changeLine)
      .toBe("New attempt, new numbers: starting point 36% → 44%, target under 22% → under 26%. They're worked out again from your recent ranked matches.")
    expect(focusChangeLine(d, { ...retry, baseline: 0.36, target: 0.22 })).toBe('')
    expect(focusChangeLine(d, next(3, 'traded_death_rate'))).toBe('')
  })
})

describe('focusDateSpan', () => {
  it('handles one date, the same day and missing dates', () => {
    expect(focusDateSpan('2026-11-17T10:00:00Z', null)).toBe('17 Nov')
    expect(focusDateSpan('2026-11-17T10:00:00Z', '2026-11-17T20:00:00Z')).toBe('17 Nov')
    expect(focusDateSpan(null, undefined)).toBe('')
  })
})

describe('pickFocusResult', () => {
  const f = (id: number, status: string, completed_at: string | null) => ({
    id, metric: 'm', label: 'L', better: 'lower' as const, baseline: 0.3, target: 0.2, checks: [],
    progress: { games_played: 2, hits: 2, games_required: 3, hits_required: 2, status },
    started_at: null, completed_at,
  })
  const now = Date.parse('2026-11-07T12:00:00Z')
  it('takes the newest unseen, recent finished focus', () => {
    expect(pickFocusResult([f(1, 'achieved', '2026-11-07T10:00:00Z'), f(2, 'missed', '2026-11-07T11:00:00Z')], new Set(), now)?.id).toBe(2)
    expect(pickFocusResult([f(2, 'missed', '2026-11-07T11:00:00Z')], new Set([2]), now)).toBeNull()
  })
  it('ignores running and old focuses', () => {
    expect(pickFocusResult([f(1, 'active', null), null, undefined], new Set(), now)).toBeNull()
    expect(pickFocusResult([f(1, 'achieved', '2026-11-01T10:00:00Z')], new Set(), now)).toBeNull()
  })
})

describe('Valorant focus desktop-only line', () => {
  it('says the focus updates only with the desktop app running', () => {
    expect(VALORANT_FOCUS_DESKTOP_ONLY).toMatch(/desktop app running/)
  })
  it('is shown in onboarding for Valorant', () => {
    const vue = readFileSync(join(__dirname, '../views/OnboardingView.vue'), 'utf8')
    expect(vue.match(/selectedGame === 'valorant'"[^>]*>\{\{ VALORANT_FOCUS_DESKTOP_ONLY \}\}/g)?.length).toBe(2)
  })
})

describe('focusLastTryLine (a retry at game 1 of 3 says the last try counted)', () => {
  const missed: Focus = {
    ...base, id: 7, metric: 'zero_damage_rounds', label: 'Zero-damage rounds', baseline: 0.33, target: 0.2, attempt: 7,
    checks: [{ match_id: 'a', value: 0.36, hit: false, played_at: null }, { match_id: 'b', value: 0.3, hit: false, played_at: null }],
    progress: { games_played: 2, hits: 0, games_required: 3, hits_required: 2, status: 'missed' },
  }
  const retry: Focus = { ...missed, id: 8, attempt: 8, checks: [], progress: { games_played: 0, hits: 0, games_required: 3, hits_required: 2, status: 'active' } }

  it('names the games the missed try counted', () => {
    expect(focusLastTryLine(retry, missed)).toBe('Your last try counted 2 games: on target in 0 (33% average). This is a fresh 3-game try.')
  })
  it('stays quiet once the new try has a game, for a first try or a different habit', () => {
    expect(focusLastTryLine({ ...retry, progress: { ...retry.progress, games_played: 1 } }, missed)).toBe('')
    expect(focusLastTryLine({ ...retry, attempt: 1 }, missed)).toBe('')
    expect(focusLastTryLine(retry, { ...missed, metric: 'opening_death_rate' })).toBe('')
    expect(focusLastTryLine(retry, { ...missed, progress: { ...missed.progress, status: 'achieved' } })).toBe('')
    expect(focusLastTryLine(retry, null)).toBe('')
  })
})

import { describe, expect, it } from 'vitest'
import { reportReadyNotice } from './report-ready-notice'
import type { FocusUpdate } from '../../src/lib/focus'

function latest(over: Partial<FocusUpdate> = {}): FocusUpdate {
  return { match_id: 'match-1', focus: null, focus_event: null, ...over }
}
const base = { reason: 'match_end', postGameShowing: false, announced: new Set<string>() }

describe('reportReadyNotice', () => {
  it('tells the player their report is ready after a match, and opens that report', () => {
    expect(reportReadyNotice({ ...base, latest: latest() })).toEqual({
      matchId: 'match-1',
      title: 'Your match report is ready',
      body: 'See what decided your last match.',
      path: '/report/match-1',
    })
    expect(reportReadyNotice({ ...base, reason: 'match_end_retry', latest: latest() })?.matchId).toBe('match-1')
  })

  it('leads with the coach’s headline when the report has one', () => {
    const notice = reportReadyNotice({
      ...base,
      latest: latest({ report: { notes: { headline: { finding_id: 'opening_deaths', text: '  You died first in 8 rounds\nand won 1 of them. ' } } } }),
    })
    expect(notice?.body).toBe('You died first in 8 rounds and won 1 of them.')
  })

  it('keeps a long headline to one short line', () => {
    const notice = reportReadyNotice({ ...base, latest: latest({ report: { notes: { headline: { finding_id: 'opening_deaths', text: 'word '.repeat(80) } } } }) })
    expect(notice!.body.length).toBeLessThanOrEqual(140)
    expect(notice!.body.endsWith('…')).toBe(true)
  })

  it('stays quiet for syncs that do not follow a match', () => {
    expect(reportReadyNotice({ ...base, reason: 'startup', latest: latest() })).toBeNull()
    expect(reportReadyNotice({ ...base, reason: 'manual', latest: latest() })).toBeNull()
  })

  it('announces the first-ever report from the startup sync when the app is not in front', () => {
    const first = { ...base, reason: 'startup', firstReport: true, appInFront: false }
    expect(reportReadyNotice({ ...first, latest: latest() })).toEqual({
      matchId: 'match-1',
      title: 'Your first match report is ready',
      body: 'See what decided your last match.',
      path: '/report/match-1',
    })
  })

  it('announces the first-ever report when Valorant opened after the app, like startup', () => {
    const notice = reportReadyNotice({ ...base, reason: 'client_open', firstReport: true, appInFront: false, latest: latest() })
    expect(notice?.title).toBe('Your first match report is ready')
    expect(reportReadyNotice({ ...base, reason: 'client_open', firstReport: false, appInFront: false, latest: latest() })).toBeNull()
    expect(reportReadyNotice({ ...base, reason: 'client_open', firstReport: true, appInFront: true, latest: latest() })).toBeNull()
  })

  it('stays quiet on startup when the player is already looking at the app or it is not their first report', () => {
    expect(reportReadyNotice({ ...base, reason: 'startup', firstReport: true, appInFront: true, latest: latest() })).toBeNull()
    expect(reportReadyNotice({ ...base, reason: 'startup', firstReport: false, appInFront: false, latest: latest() })).toBeNull()
    expect(reportReadyNotice({ ...base, reason: 'manual', firstReport: true, appInFront: false, latest: latest() })).toBeNull()
  })

  it('stays quiet when the sync made no new report', () => {
    expect(reportReadyNotice({ ...base, latest: null })).toBeNull()
  })

  it('stays quiet while the after-match window is showing, because it already links the report', () => {
    expect(reportReadyNotice({ ...base, postGameShowing: true, latest: latest() })).toBeNull()
  })

  it('announces each match once', () => {
    expect(reportReadyNotice({ ...base, announced: new Set(['match-1']), latest: latest() })).toBeNull()
  })

  it('never builds a route from an id that is not a plain match id', () => {
    expect(reportReadyNotice({ ...base, latest: latest({ match_id: '../settings?x=1' }) })).toBeNull()
    expect(reportReadyNotice({ ...base, latest: latest({ match_id: '' }) })).toBeNull()
  })
})

describe('focus "hit" claims', () => {
  const focus = (hit: boolean) => ({
    id: 1, metric: 'zero_damage_round_rate', label: 'Zero-damage rounds', better: 'lower' as const, baseline: 0.41, target: 0.2,
    checks: [{ match_id: 'match-1', value: 0.3, hit, played_at: null }],
    progress: { games_played: 1, hits: hit ? 1 : 0, games_required: 3, hits_required: 2, status: 'active' },
    started_at: null, completed_at: null,
  })
  const claim = { report: { notes: { headline: { finding_id: 'focus', text: 'You hit your focus: zero-damage 41% → 30%' } } } }

  it('never says the focus was hit when this match missed the target', () => {
    const notice = reportReadyNotice({ ...base, latest: latest({ ...claim, focus: focus(false), focus_event: 'checked' }) })
    expect(notice?.body).toBe('See what decided your last match.')
  })
  it('keeps the claim when the check met the target', () => {
    const notice = reportReadyNotice({ ...base, latest: latest({ ...claim, focus: focus(true), focus_event: 'checked' }) })
    expect(notice?.body).toBe('You hit your focus: zero-damage 41% → 30%')
  })
  it('drops a hit claim on a missed focus', () => {
    const notice = reportReadyNotice({ ...base, latest: latest({ ...claim, focus: focus(true), focus_event: 'missed' }) })
    expect(notice?.body).toBe('See what decided your last match.')
  })
  it('leaves headlines that make no focus claim alone', () => {
    const notice = reportReadyNotice({ ...base, latest: latest({ report: { notes: { headline: { finding_id: 'x', text: 'You died first in 8 rounds.' } } }, focus: focus(false) }) })
    expect(notice?.body).toBe('You died first in 8 rounds.')
  })
})

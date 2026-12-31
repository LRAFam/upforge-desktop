import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: { isPackaged: false, getAppPath: () => process.cwd(), getPath: () => process.cwd() } }))
import { EMPTY_SYNC_STATE, isRoundlessMatch, serializeFailureDetail, MATCHES_BACKFILL_MAX, RATE_LIMIT_MAX_WAIT_MS, RATE_LIMIT_RETRIES, matchReportsBefore, rateLimitWaitMs, planMatchesBackfill, planUploads, shouldRetryFocusSync, syncMatchReports, type SyncState } from './match-report-sync'
import type { RecentMatchFetchResult } from './recent-match-export'
import type { Focus, FocusUpdate } from '../../src/lib/focus'

const T = (id: string, start: number | null, ok = true) => ({ matchId: id, gameStartTimeMs: start, ok })
const focus: Focus = {
  id: 1, label: 'Deaths traded', metric: 'traded_death_rate', better: 'higher', baseline: 0, target: 0.15,
  checks: [], progress: { games_played: 0, hits: 0, games_required: 3, hits_required: 2, status: 'active' },
  started_at: null, completed_at: null,
}
const cached: FocusUpdate = {
  match_id: 'old', focus, focus_event: 'created',
  report: { notes: { headline: { finding_id: 'trade', text: 'Trade together.' }, next_action: { finding_id: 'trade', text: 'Wait for a teammate.' } } },
}

describe('planUploads', () => {
  it('first sync: newest match is live, older ones are history', () => {
    expect(planUploads([T('b', 200), T('a', 100), T('c', 300)], EMPTY_SYNC_STATE)).toEqual([
      { matchId: 'a', startMs: 100, history: true },
      { matchId: 'b', startMs: 200, history: true },
      { matchId: 'c', startMs: 300, history: false },
    ])
  })

  it('later syncs: only matches newer than the last sync count; failed and done ones are skipped', () => {
    const state: SyncState = { synced: ['a', 'c'], newestSyncedStartMs: 300 }
    expect(planUploads([T('a', 100), T('b', 200), T('c', 300), T('d', 400), T('e', 500, false)], state)).toEqual([
      { matchId: 'b', startMs: 200, history: true },
      { matchId: 'd', startMs: 400, history: false },
    ])
  })
})

function fetched(ids: Array<[string, number]>): RecentMatchFetchResult {
  return { ok: true, matches: ids.map(([id, start]) => ({ matchId: id, gameStartTimeMs: start, fetchMs: 1, timeline: { id } as never })) }
}

function harness(result: RecentMatchFetchResult, post: (body: any) => { status: number; data: any } | Promise<never>, state = EMPTY_SYNC_STATE) {
  let saved: SyncState | null = null
  const posts: any[] = []
  const deps = {
    fetchRecent: vi.fn().mockResolvedValue(result),
    post: vi.fn(async (body: any) => { posts.push(body); return post(body) }),
    loadState: vi.fn().mockResolvedValue(state),
    saveState: vi.fn(async (s: SyncState) => { saved = s }),
    serialize: (t: any) => JSON.stringify({ match_data: { puuid: 'me', roundSummaries: [{}], id: t.id } }),
  }
  return { deps, posts, saved: () => saved }
}

describe('syncMatchReports', () => {
  it('sends history first, returns the live match focus, and remembers what was sent', async () => {
    const ok = (body: any) => ({ status: 200, data: { success: true, focus: body.history ? null : { label: 'Opening deaths' }, focus_event: body.history ? null : 'created', report: { notes: {} } } })
    const h = harness(fetched([['new', 300], ['old', 100]]), ok)
    const res = await syncMatchReports(h.deps)
    expect(h.posts.map(p => [p.match_id, p.history, p.played_at_ms])).toEqual([['old', true, 100], ['new', false, 300]])
    expect(h.posts[0].match_data).toEqual({ puuid: 'me', roundSummaries: [{}], id: 'old' })
    expect(res).toMatchObject({ ok: true, uploaded: 2, skipped: 0, latest: { match_id: 'new', focus_event: 'created' } })
    expect(h.saved()).toEqual({ synced: ['old', 'new'], newestSyncedStartMs: 300, latest: res.latest, matchesBackfilledAt: expect.any(Number) })
  })

  it('asks for queued AI notes and keeps their status with the live match', async () => {
    const ok = () => ({ status: 200, data: { success: true, focus: null, focus_event: null, notes_status: 'pending', report: { notes: { headline: { text: 'Data notes' } }, notes_source: 'fallback' } } })
    const h = harness(fetched([['new', 300]]), ok)
    const res = await syncMatchReports(h.deps)
    expect(h.posts[0].notes_async).toBe(true)
    expect(res.latest?.report).toMatchObject({ notes_source: 'fallback', notes_status: 'pending' })
  })

  it('carries the round shape derived from the uploaded match, and null when it is unclear', async () => {
    const ok = () => ({ status: 200, data: { success: true, focus: null, focus_event: null, report: { notes: {} } } })
    const h = harness(fetched([['new', 300]]), ok)
    const res = await syncMatchReports({
      ...h.deps,
      serialize: () => JSON.stringify({ match_data: { puuid: 'me', finalStats: { team: 'Red' }, finalScore: { allyScore: 1, enemyScore: 1 },
        roundSummaries: [{ winningTeam: 'Red', playerWasFirstBlood: true }, { winningTeam: 'Blue' }] } }),
    })
    expect(res.latest?.rounds).toEqual({ map: null, ally: 1, enemy: 1, rounds: [{ won: true, diedFirst: true }, { won: false, diedFirst: false }] })
    const plain = await syncMatchReports(harness(fetched([['other', 400]]), ok).deps)
    expect(plain.latest?.rounds).toBeNull() // default harness rounds have no winner
  })

  it('keeps whether the match was played on the main account or an alt', async () => {
    const alt = () => ({ status: 200, data: { success: true, focus: null, focus_event: null, account: { is_main: false }, report: { notes: {} } } })
    const h = harness(fetched([['new', 300]]), alt)
    const res = await syncMatchReports(h.deps)
    expect(res.latest).toMatchObject({ match_id: 'new', focus_event: null, account: { is_main: false } })
  })

  it('skips matches the API rejects for good, and stops (to retry later) on server errors', async () => {
    const h = harness(fetched([['a', 100], ['b', 200], ['c', 300]]), (body: any) =>
      body.match_id === 'a' ? { status: 422, data: { error: 'not_your_match' } } : { status: 502, data: {} })
    const res = await syncMatchReports(h.deps)
    expect(res).toMatchObject({ uploaded: 0, skipped: 1 })
    expect(res).toMatchObject({ ok: false, reason: 'http_502' })
    expect(h.posts).toHaveLength(2)
    expect(h.saved()?.synced).toEqual(['a'])
  })

  it('does nothing when Riot history is unavailable', async () => {
    const h = harness({ ok: false, reason: 'riot_client_unavailable', matches: [] }, () => ({ status: 200, data: {} }))
    expect(await syncMatchReports(h.deps)).toMatchObject({ ok: false, reason: 'riot_client_unavailable' })
    expect(h.deps.post).not.toHaveBeenCalled()
  })

  it('one match Riot cannot serve yet does not block the others; it is retried next time', async () => {
    const result: RecentMatchFetchResult = {
      ok: false,
      reason: 'some_matches_failed',
      matches: [
        { matchId: 'new', gameStartTimeMs: 300, fetchMs: 1, timeline: { id: 'new' } as never },
        { matchId: 'broken', gameStartTimeMs: 200, fetchMs: 1, timeline: null, error: 'http_404' },
      ],
    }
    const h = harness(result, () => ({ status: 200, data: { success: true, focus, focus_event: 'checked' } }),
      { synced: [], newestSyncedStartMs: 100 })
    const res = await syncMatchReports(h.deps)
    expect(h.posts.map(p => p.match_id)).toEqual(['new'])
    expect(res).toMatchObject({ uploaded: 1, ok: false, reason: 'some_matches_failed' })
    expect(h.saved()?.synced).toEqual(['new'])
  })

  it('uses the finished focus the API reports', async () => {
    const finished = { ...focus, progress: { ...focus.progress, status: 'achieved' } }
    const h = harness(fetched([['new', 300]]), () => ({
      status: 200, data: { success: true, focus: { ...focus, id: 2 }, focus_event: 'achieved', previous_focus: finished },
    }), { synced: [], newestSyncedStartMs: 100 })
    const res = await syncMatchReports(h.deps)
    expect(res.latest?.previous_focus?.progress.status).toBe('achieved')
  })

  it('normalizes the Riot authentication failure for the dashboard', async () => {
    const h = harness({ ok: false, reason: 'riot_auth_missing — open the Riot Client and sign in', matches: [] }, () => ({ status: 200, data: {} }))
    expect(await syncMatchReports(h.deps)).toMatchObject({ ok: false, reason: 'riot_client_unavailable' })
  })

  it('never re-tries matches that fail the data-quality gate', async () => {
    const h = harness(fetched([['bad', 100]]), () => ({ status: 200, data: { success: true } }))
    h.deps.serialize = () => { throw new Error('coaching_validation_failed') }
    expect(await syncMatchReports(h.deps)).toMatchObject({ ok: false, reason: 'serialize_failed', uploaded: 0, skipped: 1 })
    expect(h.saved()?.synced).toEqual(['bad'])
  })

  it('preserves coach notes when there are no new matches, including after reloading saved state', async () => {
    const h = harness(fetched([['old', 100]]), () => ({ status: 200, data: {} }), { synced: ['old'], newestSyncedStartMs: 100, latest: cached })
    expect(await syncMatchReports(h.deps)).toMatchObject({ ok: true, uploaded: 0, latest: null })
    expect(h.saved()?.latest).toEqual(cached)
    const restarted = harness(fetched([['old', 100]]), () => ({ status: 200, data: {} }), JSON.parse(JSON.stringify(h.saved())))
    await syncMatchReports(restarted.deps)
    expect(restarted.saved()?.latest?.report?.notes?.next_action?.text).toBe('Wait for a teammate.')
  })

  it('retains an observed completed focus when a later match starts a new focus', async () => {
    const completed = { ...focus, progress: { ...focus.progress, status: 'achieved', hits: 2, games_played: 2 } }
    const h = harness(fetched([['old', 100], ['done', 200], ['new', 300]]), body => ({
      status: 200, data: { success: true, focus: body.match_id === 'done' ? completed : { ...focus, id: 2 }, focus_event: body.match_id === 'done' ? 'achieved' : 'created', report: cached.report },
    }), { synced: ['old'], newestSyncedStartMs: 100, latest: cached })
    const onReport = vi.fn()
    const result = await syncMatchReports({ ...h.deps, onReport })
    expect(onReport).toHaveBeenCalledTimes(2)
    expect(result.latest?.previous_focus).toEqual(completed)
    expect(h.saved()?.latest).toEqual(result.latest)
  })

  it('keeps a successfully uploaded report when a subsequent upload fails and remains retryable', async () => {
    const h = harness(fetched([['first', 200], ['failed', 300]]), body => body.match_id === 'first'
      ? { status: 200, data: { success: true, focus, report: cached.report } }
      : { status: 500, data: {} }, { synced: ['old'], newestSyncedStartMs: 100, latest: cached })
    expect(await syncMatchReports(h.deps)).toMatchObject({ ok: false, reason: 'http_500', uploaded: 1, latest: { match_id: 'first' } })
    expect(h.saved()?.synced).toEqual(['old', 'first'])
    expect(h.saved()?.latest?.match_id).toBe('first')
  })

  it('reports network and account mismatch failures instead of a successful empty sync', async () => {
    const network = harness(fetched([['new', 200]]), async () => { throw new Error('private transport details') })
    expect(await syncMatchReports(network.deps)).toMatchObject({ ok: false, reason: 'network_error', uploaded: 0 })
    expect(network.saved()?.synced).toEqual([])
    const rejected = harness(fetched([['new', 200]]), () => ({ status: 422, data: { error: 'not_your_match' } }))
    expect(await syncMatchReports(rejected.deps)).toMatchObject({ ok: false, reason: 'not_your_match', skipped: 1 })
  })
})

describe('422 codes from POST /api/match-report', () => {
  it.each(['invalid_match_data', 'unsupported_mode', 'not_your_match'])('keeps the known code %s as the reason', async code => {
    const h = harness(fetched([['new', 200]]), () => ({ status: 422, data: { error: code, field: 'match_data' } }))
    const res = await syncMatchReports(h.deps)
    expect(res).toMatchObject({ ok: false, reason: code, skipped: 1 })
    expect(h.saved()?.synced).toEqual(['new'])
    // Unfixable: the after-match flow stops retrying and may offer the web report at once.
    expect(shouldRetryFocusSync(res)).toBe(false)
  })

  it('maps an unknown code or a plain validation error to invalid_match', async () => {
    const unknown = harness(fetched([['new', 200]]), () => ({ status: 422, data: { error: 'something_new <b>' } }))
    expect(await syncMatchReports(unknown.deps)).toMatchObject({ reason: 'invalid_match' })
    const plain = harness(fetched([['new', 200]]), () => ({ status: 422, data: { message: 'The match data field is required.', errors: {} } }))
    expect(await syncMatchReports(plain.deps)).toMatchObject({ reason: 'invalid_match' })
  })
})

describe('rate limits (429)', () => {
  const ok = () => ({ status: 200, data: { success: true, focus: null, focus_event: null, report: { notes: {} } } })

  it('waits for Retry-After and sends the same match again, then continues the sync', async () => {
    let limited = 1
    const h = harness(fetched([['a', 100], ['b', 200]]), (body: any) => {
      if (body.match_id === 'a' && limited-- > 0) return { status: 429, data: {}, retryAfter: '7' } as any
      return ok()
    })
    const sleep = vi.fn(async () => {})
    const res = await syncMatchReports({ ...h.deps, sleep })
    expect(sleep).toHaveBeenCalledWith(7000)
    expect(h.posts.map(p => p.match_id)).toEqual(['a', 'a', 'b'])
    expect(res).toMatchObject({ ok: true, uploaded: 2 })
    expect(res.reason).toBeUndefined()
  })

  it('caps a long Retry-After', async () => {
    let limited = 1
    const h = harness(fetched([['a', 100]]), () => (limited-- > 0 ? { status: 429, data: {}, retryAfter: 3600 } as any : ok()))
    const sleep = vi.fn(async () => {})
    await syncMatchReports({ ...h.deps, sleep })
    expect(sleep).toHaveBeenCalledWith(RATE_LIMIT_MAX_WAIT_MS)
  })

  it('reports http_429 only when retries are exhausted, keeps the match for the next sync, and retries later', async () => {
    const h = harness(fetched([['a', 100], ['b', 200]]), () => ({ status: 429, data: {} }))
    const sleep = vi.fn(async () => {})
    const res = await syncMatchReports({ ...h.deps, sleep })
    expect(h.posts).toHaveLength(1 + RATE_LIMIT_RETRIES)
    expect(res).toMatchObject({ ok: false, reason: 'http_429', uploaded: 0 })
    expect(h.saved()?.synced).toEqual([])
    expect(shouldRetryFocusSync(res)).toBe(true)
  })

  it('works out the wait from seconds, an HTTP date, or a growing default', () => {
    expect(rateLimitWaitMs('12', 0, 0)).toBe(12_000)
    expect(rateLimitWaitMs(new Date(30_000).toUTCString(), 0, 0)).toBe(30_000)
    expect(rateLimitWaitMs(null, 0, 0)).toBe(10_000)
    expect(rateLimitWaitMs('nonsense', 1, 0)).toBe(20_000)
    expect(rateLimitWaitMs(null, 5, 0)).toBe(RATE_LIMIT_MAX_WAIT_MS)
    expect(rateLimitWaitMs('0', 0, 0)).toBe(1000)
  })
})

describe('UpForge score pass-through (audit 2026-11-02)', () => {
  const bd = { baseline: { source: 'tier', tier: 'gold', samples: 4120 }, inputs: [{ key: 'acs', label: 'ACS', value: 241, percentile: 74, weight: 0.3 }] }
  it('keeps upforge_score and its breakdown from POST /api/match-report', async () => {
    const ok = () => ({ status: 200, data: { success: true, focus: null, focus_event: null, report: { notes: {} }, upforge_score: 612, upforge_score_breakdown: bd } })
    const res = await syncMatchReports(harness(fetched([['new', 300]]), ok).deps)
    expect(res.latest?.upforge_score).toBe(612)
    expect(res.latest?.upforge_score_breakdown?.inputs[0]).toMatchObject({ key: 'acs', percentile: 74 })
  })
  it('is null when the API (production today) does not send it', async () => {
    const ok = () => ({ status: 200, data: { success: true, focus: null, focus_event: null, report: { notes: {} } } })
    const res = await syncMatchReports(harness(fetched([['new', 300]]), ok).deps)
    expect(res.latest?.upforge_score).toBeNull()
    expect(res.latest?.upforge_score_breakdown).toBeNull()
  })
})

describe('shouldRetryFocusSync', () => {
  const r = (ok: boolean, reason?: string, uploaded = 0) => ({ ok, reason, uploaded, skipped: 0, latest: null })
  it('retries when the match was not ready or the sync could not run', () => {
    expect(shouldRetryFocusSync(null)).toBe(true)
    expect(shouldRetryFocusSync(r(true, undefined, 0))).toBe(true)
    expect(shouldRetryFocusSync(r(false, 'some_matches_failed', 1))).toBe(true)
    expect(shouldRetryFocusSync(r(false, 'http_502'))).toBe(true)
    expect(shouldRetryFocusSync(r(false, 'sync_in_progress'))).toBe(true)
  })
  it('stops once the match counted or retrying cannot help', () => {
    expect(shouldRetryFocusSync(r(true, undefined, 1))).toBe(false)
    expect(shouldRetryFocusSync(r(false, 'sign_in_required'))).toBe(false)
    expect(shouldRetryFocusSync(r(false, 'not_your_match'))).toBe(false)
    expect(shouldRetryFocusSync(r(false, 'riot_client_unavailable'))).toBe(false)
  })
})

describe('matchReportsBefore', () => {
  it('passes a real date through and drops anything else', () => {
    expect(matchReportsBefore('2026-11-24T10:00:00Z')).toBe('2026-11-24T10:00:00Z')
    expect(matchReportsBefore('not a date')).toBeNull()
    expect(matchReportsBefore(42)).toBeNull()
    expect(matchReportsBefore('x'.repeat(41))).toBeNull()
    expect(matchReportsBefore('')).toBeNull()
  })
})

describe('one-time match history backfill', () => {
  const DAY = 24 * 60 * 60 * 1000
  const NOW = 100 * DAY
  const ok = () => ({ status: 200, data: { success: true, focus: null, report: { notes: {} }, matches_row: 'saved' } })

  it('plans already-synced matches from the last 30 days, oldest first, capped', () => {
    const state: SyncState = { synced: ['a', 'b', 'c', 'old'], newestSyncedStartMs: NOW - DAY }
    expect(planMatchesBackfill([T('a', NOW - 2 * DAY), T('b', NOW - 3 * DAY), T('c', NOW - DAY, false), T('old', NOW - 31 * DAY), T('new', NOW)], state, NOW))
      .toEqual([{ matchId: 'b', startMs: NOW - 3 * DAY, history: true }, { matchId: 'a', startMs: NOW - 2 * DAY, history: true }])
    const many = Array.from({ length: 40 }, (_, i) => T(`m${i}`, NOW - i * 1000))
    const plan = planMatchesBackfill(many, { synced: many.map(m => m.matchId), newestSyncedStartMs: NOW }, NOW)
    expect(plan).toHaveLength(MATCHES_BACKFILL_MAX)
    expect(plan[plan.length - 1].matchId).toBe('m0')
    expect(planMatchesBackfill(many, { synced: many.map(m => m.matchId), newestSyncedStartMs: NOW, matchesBackfilledAt: 1 }, NOW)).toEqual([])
  })

  it('re-sends synced matches once as history after the new match, without counting them', async () => {
    const state: SyncState = { synced: ['a', 'b'], newestSyncedStartMs: NOW - DAY }
    const h = harness(fetched([['new', NOW], ['b', NOW - DAY], ['a', NOW - 2 * DAY]]), ok, state)
    const res = await syncMatchReports({ ...h.deps, now: () => NOW })
    expect(h.posts.map(p => [p.match_id, p.history])).toEqual([['new', false], ['a', true], ['b', true]])
    expect(res).toMatchObject({ ok: true, uploaded: 1, skipped: 0 })
    expect(h.saved()).toMatchObject({ synced: ['a', 'b', 'new'], matchesBackfilledAt: NOW })

    // Done: the next sync sends nothing again.
    const again = harness(fetched([['new', NOW], ['b', NOW - DAY], ['a', NOW - 2 * DAY]]), ok, h.saved()!)
    await syncMatchReports({ ...again.deps, now: () => NOW })
    expect(again.posts).toEqual([])
  })

  it('a server error leaves the backfill pending so it is retried on a later sync', async () => {
    const state: SyncState = { synced: ['a', 'b'], newestSyncedStartMs: NOW - DAY }
    const h = harness(fetched([['b', NOW - DAY], ['a', NOW - 2 * DAY]]), (body: any) => body.match_id === 'a' ? ok() : { status: 503, data: {} }, state)
    const res = await syncMatchReports({ ...h.deps, now: () => NOW })
    expect(res).toMatchObject({ ok: false, reason: 'http_503', uploaded: 0 })
    expect(h.saved()?.matchesBackfilledAt).toBeUndefined()
    expect(h.saved()?.synced).toEqual(['a', 'b'])
  })

  it('an API without match history rows gets one backfill request per sync and the backfill stays pending', async () => {
    const state: SyncState = { synced: ['a', 'b'], newestSyncedStartMs: NOW - DAY }
    const h = harness(fetched([['b', NOW - DAY], ['a', NOW - 2 * DAY]]), () => ({ status: 200, data: { success: true } }), state)
    const res = await syncMatchReports({ ...h.deps, now: () => NOW })
    expect(h.posts.map(p => p.match_id)).toEqual(['a'])
    expect(res).toMatchObject({ ok: true, uploaded: 0 })
    expect(h.saved()?.matchesBackfilledAt).toBeUndefined()
  })

  it('a refused (422) or unserialisable match does not block the backfill', async () => {
    const state: SyncState = { synced: ['a', 'b'], newestSyncedStartMs: NOW - DAY }
    const h = harness(fetched([['b', NOW - DAY], ['a', NOW - 2 * DAY]]), () => ({ status: 422, data: { error: 'not_your_match' } }), state)
    const res = await syncMatchReports({ ...h.deps, now: () => NOW })
    expect(res).toMatchObject({ ok: true, uploaded: 0, skipped: 0 })
    expect(h.saved()?.matchesBackfilledAt).toBe(NOW)
  })
})

describe('roundless modes (Deathmatch, Team Deathmatch)', () => {
  const dm = (t: any) => JSON.stringify({ match_data: t.id.startsWith('dm')
    ? { puuid: 'me', gameMode: t.id === 'dm2' ? 'TEAMDEATHMATCH' : 'DEATHMATCH', roundSummaries: [], id: t.id }
    : { puuid: 'me', gameMode: 'COMPETITIVE', roundSummaries: [{}], id: t.id } })

  it('detects only round-less matches from round-less modes', () => {
    expect(isRoundlessMatch({ gameMode: 'DEATHMATCH', roundSummaries: [] })).toBe(true)
    expect(isRoundlessMatch({ gameMode: 'TEAMDEATHMATCH' })).toBe(true)
    expect(isRoundlessMatch({ gameMode: 'Team Deathmatch', roundSummaries: [] })).toBe(true)
    expect(isRoundlessMatch({ gameMode: 'COMPETITIVE', roundSummaries: [] })).toBe(false)
    expect(isRoundlessMatch({ gameMode: 'DEATHMATCH', roundSummaries: [{}] })).toBe(false)
    expect(isRoundlessMatch(null)).toBe(false)
  })

  it('skips them without posting or reporting a failure, and never retries them', async () => {
    const ok = () => ({ status: 200, data: { success: true, report: { notes: {} } } })
    const h = harness(fetched([['dm1', 100], ['dm2', 200], ['comp', 300]]), ok)
    h.deps.serialize = dm
    const res = await syncMatchReports(h.deps)
    expect(h.posts.map(p => p.match_id)).toEqual(['comp'])
    expect(res.ok).toBe(true)
    expect(res.reason).toBeUndefined()
    expect(res.skipped).toBe(0)
    expect(h.saved()?.synced).toEqual(expect.arrayContaining(['dm1', 'dm2', 'comp']))
  })

  it('a sync with only Deathmatch games is not a failure', async () => {
    const h = harness(fetched([['dm1', 100]]), () => { throw new Error('must not post') })
    h.deps.serialize = dm
    const res = await syncMatchReports(h.deps)
    expect(h.posts).toEqual([])
    expect(res.ok).toBe(true)
    expect(res.reason).toBeUndefined()
  })
})

describe('why a match was not sent', () => {
  const reply = () => ({ status: 200, data: { success: true } })

  it('names the checks a match failed, never other error text', async () => {
    const h = harness(fetched([['bad', 100]]), reply)
    h.deps.serialize = () => { throw new Error('coaching_validation_failed: match_duration_missing, round_totals_mismatch') }
    expect(await syncMatchReports(h.deps)).toMatchObject({ reason: 'serialize_failed', detail: 'match_duration_missing,round_totals_mismatch' })
    expect(serializeFailureDetail(new TypeError("Cannot read 'x' of Someone#EUW"))).toBe('unexpected_error')
    expect(serializeFailureDetail(new Error('player_identity_missing'))).toBe('player_identity_missing')
  })

  it('names the field the API rejected, only when it is a known one', async () => {
    const send = (field: string) => syncMatchReports(harness(fetched([['a', 100]]),
      () => ({ status: 422, data: { error: 'invalid_match_data', field } })).deps)
    expect(await send('match_data.roundSummaries')).toMatchObject({ reason: 'invalid_match_data', detail: 'match_data.roundSummaries' })
    expect(await send('something else')).not.toHaveProperty('detail')
  })

  it('drops the detail when a later failure replaces the reason', async () => {
    const h = harness(fetched([['bad', 100], ['b', 200]]), () => ({ status: 502, data: {} }))
    h.deps.serialize = t => {
      if ((t as { id?: string }).id === 'bad') throw new Error('match_duration_missing')
      return JSON.stringify({ match_data: { roundSummaries: [{}] } })
    }
    const res = await syncMatchReports(h.deps)
    expect(res.reason).toBe('http_502')
    expect(res).not.toHaveProperty('detail')
  })

  it.each(['DEATHMATCH', 'ESCALATION', 'SNOWBALL', 'CUSTOM'])('a %s match with no rounds that fails the checks is not a failure', async gameMode => {
    const h = harness({ ok: true, matches: [{ matchId: 'x', gameStartTimeMs: 100, fetchMs: 1, timeline: { gameMode, roundSummaries: [] } as never }] }, reply)
    h.deps.serialize = () => { throw new Error('coaching_validation_failed: personal_event_count_mismatch') }
    const res = await syncMatchReports(h.deps)
    expect(res).toMatchObject({ ok: true, skipped: 0 })
    expect(h.saved()?.synced).toEqual(['x'])
  })
})

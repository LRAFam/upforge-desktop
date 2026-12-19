import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: { isPackaged: false, getAppPath: () => process.cwd(), getPath: () => '/tmp' } }))
vi.mock('electron-log', () => ({ default: { info: vi.fn(), warn: vi.fn(), debug: vi.fn() } }))

import {
  CS2_IMPORT_MAX,
  CS2_IMPORT_MAX_AUTO_RUNS,
  CS2_IMPORT_MAX_BLOCKED_RUNS,
  cs2ImportNeeded,
  cs2ImportShouldRetry,
  createCs2ImportScheduler,
  importRecentCs2Demos,
  planCs2DemoImport,
  type Cs2ImportDeps,
  type Cs2ImportRecording,
} from './cs2-recent-demo-import'
import { cs2GameModeFromGameType, type ValveMatchSummary } from './cs2-valve-match'
import { cs2StartingReportMatches } from './cs2-starting-report'

const T0 = 1_764_000_000 // seconds

function gc(i: number, overrides: Partial<ValveMatchSummary> = {}): ValveMatchSummary {
  return {
    matchId: String(3_000_000_000_000_000_000n + BigInt(i)),
    matchTimeSec: T0 + i * 3600,
    mapName: 'de_mirage',
    demoUrl: `http://replay1.valve.net/730/${i}.dem.bz2`,
    fileName: `match730_${i}`,
    gameMode: 'COMPETITIVE',
    ...overrides,
  }
}

function parsedTimeline(map = 'de_mirage') {
  return {
    game: 'cs2',
    map,
    gameMode: 'COMPETITIVE',
    playerKills: [{ id: 1 }],
    killEvents: [{ id: 1 }],
    finalStats: { won: true },
    match_stats: { player_stats: { kills: 20, deaths: 15 }, round_stats: [] },
  } as unknown as import('./riot-types').MatchData
}

function parsedRec(i: number): Cs2ImportRecording {
  return { id: `r${i}`, game: 'cs2', recordedAt: (T0 - 86_400 * 10 + i) * 1000, matchId: null, timeline: parsedTimeline() }
}

describe('cs2GameModeFromGameType', () => {
  it('reads Competitive and Wingman from the GC game type', () => {
    expect(cs2GameModeFromGameType((1 << 7) << 8 | 8)).toBe('COMPETITIVE')
    expect(cs2GameModeFromGameType((1 << 7) << 8 | 10)).toBe('WINGMAN')
    expect(cs2GameModeFromGameType(0)).toBeNull()
  })
})

describe('cs2ImportNeeded', () => {
  it('is needed for a new player with no parsed CS2 matches', () => {
    expect(cs2ImportNeeded([])).toBe(true)
    // A recorded match still waiting for its demo does not count.
    expect(cs2ImportNeeded([{ id: 'a', game: 'cs2', recordedAt: 1, timeline: null }])).toBe(true)
  })
  it('stops once 3 matches can build the starting report', () => {
    expect(cs2ImportNeeded([parsedRec(1), parsedRec(2)])).toBe(true)
    expect(cs2ImportNeeded([parsedRec(1), parsedRec(2), parsedRec(3)])).toBe(false)
  })
})

describe('planCs2DemoImport', () => {
  it('takes the newest ranked matches first, at most CS2_IMPORT_MAX', () => {
    const list = [gc(1), gc(2), gc(3), gc(4), gc(5), gc(6), gc(7)]
    const plan = planCs2DemoImport(list, [])
    expect(plan.map(m => m.fileName)).toEqual(['match730_7', 'match730_6', 'match730_5', 'match730_4', 'match730_3'])
    expect(plan).toHaveLength(CS2_IMPORT_MAX)
  })
  it('skips Wingman (never in the starting report) but keeps unknown modes', () => {
    const plan = planCs2DemoImport([gc(1, { gameMode: 'WINGMAN' }), gc(2, { gameMode: null })], [])
    expect(plan.map(m => m.fileName)).toEqual(['match730_2'])
  })
  it('skips matches already on this PC: same Valve match id or a recorded session in the same window', () => {
    const known: Cs2ImportRecording[] = [
      { id: 'x', game: 'cs2', recordedAt: 0, matchId: gc(1).matchId, timeline: null },
      { id: 'y', game: 'cs2', recordedAt: (gc(2).matchTimeSec + 5 * 60) * 1000, matchId: null, timeline: null },
      // Valorant at the same time is not a CS2 match.
      { id: 'z', game: 'valorant', recordedAt: gc(3).matchTimeSec * 1000, matchId: null, timeline: null },
    ]
    expect(planCs2DemoImport([gc(1), gc(2), gc(3)], known).map(m => m.fileName)).toEqual(['match730_3'])
  })
  it('skips entries without a usable id or time', () => {
    expect(planCs2DemoImport([gc(1, { matchId: '' }), gc(2, { matchTimeSec: 0 })], [])).toEqual([])
  })
})

function deps(over: Partial<Cs2ImportDeps> = {}): Cs2ImportDeps & { saved: Array<{ m: ValveMatchSummary; t: unknown }> } {
  const saved: Array<{ m: ValveMatchSummary; t: unknown }> = []
  return {
    saved,
    list: async () => ({ ok: true, matches: [gc(1), gc(2), gc(3)] }),
    recordings: () => [],
    download: async (m) => ({ ok: true, demoPath: `C:/demos/${m.fileName}.dem` }),
    parse: async () => parsedTimeline(),
    save: (m, t) => { saved.push({ m, t }) },
    ...over,
  }
}

describe('importRecentCs2Demos', () => {
  it('a new player with recent matches gets enough parsed matches for a starting report, without recording', async () => {
    const d = deps()
    const res = await importRecentCs2Demos(d)
    expect(res).toEqual({ ok: true, listed: 3, imported: 3, failed: 0 })
    // Oldest saved first, so the newest ends up on top of the recordings list.
    expect(d.saved.map(s => s.m.fileName)).toEqual(['match730_1', 'match730_2', 'match730_3'])
    // The rows these become feed the existing starting-report builder.
    const rows = d.saved.map((s, i) => ({ id: `imp${i}`, game: 'cs2', matchId: s.m.matchId, map: s.m.mapName, gameMode: s.m.gameMode, timeline: s.t }))
    expect(cs2StartingReportMatches(rows.reverse())).toHaveLength(3)
  })

  it('reports why Steam could not list matches (no rows saved)', async () => {
    const d = deps({ list: async () => ({ ok: false, code: 'cs2_running', error: 'close CS2' }) })
    expect(await importRecentCs2Demos(d)).toEqual({ ok: false, code: 'cs2_running', error: 'close CS2', listed: 0, imported: 0, failed: 0 })
    expect(d.saved).toEqual([])
  })

  it('nothing to import is ok with a no_match reason', async () => {
    const d = deps({ list: async () => ({ ok: true, matches: [] }) })
    expect(await importRecentCs2Demos(d)).toEqual({ ok: true, code: 'no_match', listed: 0, imported: 0, failed: 0 })
  })

  it('a demo that fails to download or parse is skipped; the others still import', async () => {
    const parse = vi.fn(async (p: string) => (p.includes('match730_2') ? null : parsedTimeline()))
    const d = deps({
      list: async () => ({ ok: true, matches: [gc(1), gc(2), gc(3), gc(4)] }),
      download: async (m) => (m.fileName === 'match730_4' ? { ok: false, code: 'download_failed', error: 'x' } : { ok: true, demoPath: `C:/demos/${m.fileName}.dem` }),
      parse,
    })
    const res = await importRecentCs2Demos(d)
    expect(res).toEqual({ ok: true, listed: 4, imported: 2, failed: 2 })
    expect(d.saved.map(s => s.m.fileName)).toEqual(['match730_1', 'match730_3'])
  })

  it('a parse without the player\'s own stats (player not found in the demo) is not saved', async () => {
    const d = deps({ parse: async () => ({ ...parsedTimeline(), match_stats: null }) as never })
    const res = await importRecentCs2Demos(d)
    expect(res.ok && res.imported).toBe(0)
    expect(d.saved).toEqual([])
  })

  it('stops between demos when a match starts', async () => {
    let calls = 0
    const d = deps({ shouldStop: () => ++calls > 1 })
    const res = await importRecentCs2Demos(d)
    expect(res).toMatchObject({ ok: false, code: 'paused', imported: 1 })
  })

  it('stops after the first download when CS2 is opened mid-import', async () => {
    const d = deps({ download: async () => ({ ok: false, code: 'cs2_running', error: 'close CS2' }) })
    expect(await importRecentCs2Demos(d)).toMatchObject({ ok: false, code: 'cs2_running', imported: 0 })
  })
})

describe('cs2ImportShouldRetry', () => {
  it('retries what the player can fix by closing CS2 / opening Steam, or a network blip', () => {
    for (const code of ['cs2_running', 'steam_offline', 'gc_failed', 'paused'] as const) {
      expect(cs2ImportShouldRetry({ ok: false, code, error: '', listed: 0, imported: 0, failed: 0 })).toBe(true)
    }
    expect(cs2ImportShouldRetry({ ok: true, listed: 3, imported: 1, failed: 2 })).toBe(true)
  })
  it('does not retry when it cannot help', () => {
    for (const code of ['unsupported', 'no_cs2_dir', 'no_match'] as const) {
      expect(cs2ImportShouldRetry({ ok: false, code, error: '', listed: 0, imported: 0, failed: 0 })).toBe(false)
    }
    expect(cs2ImportShouldRetry({ ok: true, code: 'no_match', listed: 0, imported: 0, failed: 0 })).toBe(false)
    expect(cs2ImportShouldRetry({ ok: true, listed: 3, imported: 3, failed: 0 })).toBe(false)
  })
})

describe('createCs2ImportScheduler', () => {
  function sched(over: Partial<import('./cs2-recent-demo-import').Cs2ImportSchedulerDeps> = {}) {
    const timers: Array<() => void> = []
    const results: Array<{ res: unknown; trigger: string }> = []
    const runImport = vi.fn(async () => ({ ok: false as const, code: 'cs2_running' as const, error: 'close CS2', listed: 0, imported: 0, failed: 0 }))
    const s = createCs2ImportScheduler({
      userId: () => 7,
      recordings: () => [],
      deferHeavy: () => false,
      runImport,
      onResult: (res, trigger) => results.push({ res, trigger }),
      setTimer: (fn) => { timers.push(fn) },
      ...over,
    })
    return { s, timers, results, runImport }
  }

  it('runs for a signed-in player with no parsed CS2 matches and retries while CS2 is open', async () => {
    const { s, timers, results, runImport } = sched()
    await s.run('startup')
    expect(runImport).toHaveBeenCalledTimes(1)
    expect(results[0].trigger).toBe('startup')
    expect(timers).toHaveLength(1)
    timers.shift()!()
    await Promise.resolve()
    expect(runImport).toHaveBeenCalledTimes(2)
  })

  it('caps automatic runs per session', async () => {
    const runImport = vi.fn(async () => ({ ok: false as const, code: 'gc_failed' as const, error: 'GC timeout', listed: 0, imported: 0, failed: 0 }))
    const { s, timers } = sched({ runImport })
    await s.run('startup')
    for (let i = 0; i < 20 && timers.length; i++) { timers.shift()!(); await new Promise(r => setTimeout(r, 0)) }
    expect(runImport).toHaveBeenCalledTimes(CS2_IMPORT_MAX_AUTO_RUNS)
  })

  it('keeps retrying while CS2 is open without using up the real runs, up to a longer cap', async () => {
    let cs2Open = true
    const runImport = vi.fn(async () => cs2Open
      ? ({ ok: false as const, code: 'cs2_running' as const, error: 'close CS2', listed: 0, imported: 0, failed: 0 })
      : ({ ok: false as const, code: 'gc_failed' as const, error: 'GC timeout', listed: 0, imported: 0, failed: 0 }))
    const { s, timers } = sched({ runImport })
    await s.run('startup')
    for (let i = 0; i < 10 && timers.length; i++) { timers.shift()!(); await new Promise(r => setTimeout(r, 0)) }
    expect(runImport).toHaveBeenCalledTimes(11)
    // CS2 closed: the 6 real runs are all still there.
    cs2Open = false
    for (let i = 0; i < 20 && timers.length; i++) { timers.shift()!(); await new Promise(r => setTimeout(r, 0)) }
    expect(runImport).toHaveBeenCalledTimes(11 + CS2_IMPORT_MAX_AUTO_RUNS)
  })

  it('stops retrying a CS2 that stays open after the blocked-run cap', async () => {
    const { s, timers, runImport } = sched()
    await s.run('startup')
    for (let i = 0; i < 100 && timers.length; i++) { timers.shift()!(); await new Promise(r => setTimeout(r, 0)) }
    expect(runImport).toHaveBeenCalledTimes(CS2_IMPORT_MAX_BLOCKED_RUNS)
    expect(timers).toHaveLength(0)
  })

  it('kickoff starts the first run when the player signs in later, then leaves it to retries', async () => {
    let userId: number | null = null
    const { s, runImport } = sched({ userId: () => userId })
    s.kickoff()
    await Promise.resolve()
    expect(runImport).not.toHaveBeenCalled()
    userId = 7
    s.kickoff()
    await new Promise(r => setTimeout(r, 0))
    expect(runImport).toHaveBeenCalledTimes(1)
    // A retry is already queued: more kicks do not start extra runs.
    s.kickoff()
    s.kickoff()
    await new Promise(r => setTimeout(r, 0))
    expect(runImport).toHaveBeenCalledTimes(1)
  })

  it('kickoff does nothing once the starting report has its matches', async () => {
    const { s, runImport } = sched({ recordings: () => [parsedRec(1), parsedRec(2), parsedRec(3)] })
    s.kickoff()
    await new Promise(r => setTimeout(r, 0))
    expect(runImport).not.toHaveBeenCalled()
  })

  it('does nothing when signed out or the starting report already has 3 matches', async () => {
    expect(await sched({ userId: () => null }).s.run('startup')).toBeNull()
    const full = sched({ recordings: () => [parsedRec(1), parsedRec(2), parsedRec(3)] })
    expect(await full.s.run('manual')).toBeNull()
    expect(full.runImport).not.toHaveBeenCalled()
  })

  it('waits while a match is being played', async () => {
    const { s, timers, runImport } = sched({ deferHeavy: () => true })
    expect(await s.run('startup')).toMatchObject({ ok: false, code: 'paused' })
    expect(runImport).not.toHaveBeenCalled()
    expect(timers).toHaveLength(1)
  })

  it('does not retry after a complete import', async () => {
    const { s, timers } = sched({ runImport: vi.fn(async () => ({ ok: true as const, listed: 3, imported: 3, failed: 0 })) })
    await s.run('manual')
    expect(timers).toHaveLength(0)
  })
})

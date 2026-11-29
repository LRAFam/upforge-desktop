import { describe, expect, it, vi } from 'vitest'
import { RankUpChallengeDesktop, type RankUpDeps } from './rank-up-challenge'
import type { BenchmarkOutcome } from '../../src/lib/rank-up-challenge'

const due = { kind: 'day1', scenario: 'head_height', label: 'Head Height Corridor', difficulty: 'medium', duration_seconds: 60, from_day: 1, to_day: 2, text: '' }
const overview = (checkins: unknown[] = [], benchmarkDue: unknown = null) => ({
  success: true,
  challenge: { id: 4, game: 'valorant', status: 'active', day: 7, week: 1, weekly_target: 3, checkins,
    cold_benchmark: { scenario: 'head_height', label: 'Head Height Corridor', due: benchmarkDue, recorded: [] } },
})

function setup(over: Partial<RankUpDeps> = {}, reply: unknown = overview()) {
  let shown: string[] = []
  const outcomes: BenchmarkOutcome[] = []
  const deps: RankUpDeps = {
    isSignedIn: () => true,
    accountId: () => 9,
    get: vi.fn(async (p: string) => (p.endsWith('/schedule') ? { schedule: { week: 1, target: 3, sessions_done: 0, sessions: [] } } : reply)),
    post: vi.fn(async () => ({ success: true, benchmark: { kind: 'day1', score: 61, comparable: true } })),
    remindersEnabled: () => true,
    notify: vi.fn(),
    openPractice: vi.fn(),
    sendBenchmarkOutcome: (o) => { outcomes.push(o) },
    readShown: () => shown,
    writeShown: (k) => { shown = k },
    now: () => new Date('2026-12-01T10:00:00Z'),
    ...over,
  }
  return { r: new RankUpChallengeDesktop(deps), deps, outcomes, shown: () => shown }
}
const saved = (scenario: string, sessionId?: number) => ({ key: `${scenario}|2026-12-01T10:01:00Z`, clientRunId: 'x', state: 'saved' as const, drill: null, ...(sessionId ? { sessionId } : {}) })

describe('Rank Up Challenge (main process)', () => {
  it('reads the challenge and, while active, this week’s plan', async () => {
    const { r, deps } = setup()
    const s = await r.state()
    expect(s?.challenge?.id).toBe(4)
    expect(s?.schedule?.target).toBe(3)
    expect(deps.get).toHaveBeenCalledWith('/api/rank-up-challenge/v2/schedule')
  })

  it('signed out or offline: null, and no schedule read without a challenge', async () => {
    expect(await setup({ isSignedIn: () => false }).r.state()).toBeNull()
    expect(await setup({ get: async () => { throw new Error('offline') } }).r.state()).toBeNull()
    const none = setup({}, { success: true, challenge: null })
    expect(await none.r.state()).toEqual({ challenge: null, schedule: null })
    expect(none.deps.get).toHaveBeenCalledTimes(1)
  })

  it('posts the first saved run of the armed drill as the cold benchmark, once', async () => {
    const { r, deps, outcomes } = setup()
    expect(r.arm('day1', 'head_height')).toBe(true)
    await r.onRunSynced(saved('microflick', 5)) // another drill: ignored
    await r.onRunSynced({ ...saved('head_height'), state: 'pending' }) // still uploading: wait
    expect(deps.post).not.toHaveBeenCalled()
    await r.onRunSynced(saved('head_height', 77))
    expect(deps.post).toHaveBeenCalledWith('/api/rank-up-challenge/v2/benchmarks/day1', { training_session_id: 77 })
    expect(outcomes[0]).toMatchObject({ ok: true, score: 61 })
    await r.onRunSynced(saved('head_height', 78))
    expect(deps.post).toHaveBeenCalledTimes(1)
    expect(r.isArmed()).toBe(false)
  })

  it('shows the API’s refusal in plain words', async () => {
    const err = Object.assign(new Error('422'), { response: { data: { success: false, error: 'A cold benchmark has to be your first trainer run of the day. Try again on another day.' } } })
    const { r, outcomes } = setup({ post: async () => { throw err } })
    r.arm('day1', 'head_height')
    await r.onRunSynced(saved('head_height', 77))
    expect(outcomes[0]).toMatchObject({ ok: false, message: 'A cold benchmark has to be your first trainer run of the day. Try again on another day.' })
  })

  it('never records for another account or on another day', async () => {
    let account = 9
    let now = new Date('2026-12-01T10:00:00Z')
    const { r, deps } = setup({ accountId: () => account, now: () => now })
    r.arm('day1', 'head_height')
    account = 10
    await r.onRunSynced(saved('head_height', 77))
    account = 9
    r.arm('day1', 'head_height')
    now = new Date('2026-12-02T00:10:00Z')
    await r.onRunSynced(saved('head_height', 78))
    expect(deps.post).not.toHaveBeenCalled()
    expect(r.arm('nope', 'head_height')).toBe(false)
  })

  it('a check-in reminder once per check-in, and not when the setting is off', async () => {
    const open = overview([{ number: 1, opens_day: 7, state: 'open' }])
    const a = setup({}, open)
    await a.r.remind()
    await a.r.remind()
    expect(a.deps.notify).toHaveBeenCalledTimes(1)
    expect(a.deps.notify).toHaveBeenCalledWith('Rank Up Challenge', 'Check-in 1 is ready when you are. It takes about 5 minutes.', expect.any(Function))
    expect(a.shown()).toEqual(['4:checkin:1'])
    const off = setup({ remindersEnabled: () => false }, open)
    await off.r.remind()
    expect(off.deps.notify).not.toHaveBeenCalled()
  })

  it('keeps the warm-up offer quiet while a cold benchmark is due', async () => {
    const { r } = setup({}, overview([], due))
    expect(r.benchmarkDueToday()).toBe(false) // nothing read yet
    await r.remind()
    expect(r.benchmarkDueToday()).toBe(true)
  })
})

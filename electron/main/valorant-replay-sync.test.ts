import { describe, expect, it, vi } from 'vitest'
import { MATCHES_PER_RUN, PAUSE_FALLBACK_MS, RETRY_AFTER_MS, ValorantReplaySync, describeReplaySyncError, summarizeReplaySync, type ReplayMatch, type ReplaySyncDeps, type ReplaySyncState, type ReplayUsage } from './valorant-replay-sync'

const NOW = 1_800_000_000_000
const comp = (id: string, agoMin = 30, queueId = 'competitive'): ReplayMatch => ({ matchId: id, gameStartTimeMs: NOW - agoMin * 60_000, queueId })

function setup(over: Partial<ReplaySyncDeps> = {}, history: ReplayMatch[] = [comp('m1')]) {
  let state: ReplaySyncState = {}
  const deps: ReplaySyncDeps = {
    enabled: () => true,
    isMatchActive: async () => false,
    listRecentMatches: async () => history,
    download: vi.fn(async () => ({ ok: true as const, bytes: Buffer.from('vrf'), gameVersion: 'release-13.09', checksum: 'abc' })),
    upload: vi.fn(async () => ({ ok: true as const })),
    report: vi.fn(async () => {}),
    loadState: () => state,
    saveState: (s) => { state = { ...s } },
    now: () => NOW,
    ...over,
  }
  return { sync: new ValorantReplaySync(deps), deps, state: () => state }
}

describe('ValorantReplaySync', () => {
  it('downloads and uploads a new competitive replay once', async () => {
    const { sync, deps, state } = setup()
    expect((await sync.run()).uploaded).toEqual(['m1'])
    expect(deps.upload).toHaveBeenCalledWith('m1', Buffer.from('vrf'), { gameVersion: 'release-13.09', checksum: 'abc', queueId: 'competitive', includeOtherModes: false })
    expect(state().m1).toMatchObject({ status: 'uploaded', attempts: 1, sizeBytes: 3 })
    await sync.run()
    expect(deps.download).toHaveBeenCalledTimes(1)
  })

  it('skips modes without replays and matches older than a week', async () => {
    const { sync, deps } = setup({}, [comp('custom', 30, ''), comp('range', 30, 'range'), comp('old', 8 * 24 * 60), comp('pr', 30, 'premier')])
    expect((await sync.run()).uploaded).toEqual(['pr'])
    expect(deps.download).toHaveBeenCalledTimes(1)
  })

  it('syncs only Competitive and Premier unless the player opts in to other modes', async () => {
    const history = [comp('un', 30, 'unrated'), comp('sp', 30, 'swiftplay'), comp('dm', 30, 'deathmatch'), comp('c1', 30, 'competitive')]
    const off = setup({}, history)
    expect((await off.sync.run()).uploaded).toEqual(['c1'])
    const on = setup({ includeOtherModes: () => true }, history)
    expect((await on.sync.run()).uploaded).toEqual(['un', 'sp'])
    expect(on.deps.upload).toHaveBeenCalledWith('un', expect.any(Buffer), expect.objectContaining({ queueId: 'unrated', includeOtherModes: true }))
  })

  it('never runs during a match, when switched off, or before the Riot client is ready', async () => {
    expect((await setup({ isMatchActive: async () => true }).sync.run()).reason).toBe('match_in_progress')
    expect((await setup({ enabled: () => false }).sync.run()).reason).toBe('disabled')
    expect((await setup({ listRecentMatches: async () => null }).sync.run()).reason).toBe('riot_client_not_ready')
  })

  it('limits work per run', async () => {
    const { sync } = setup({}, [comp('a'), comp('b'), comp('c')])
    expect((await sync.run()).uploaded).toHaveLength(MATCHES_PER_RUN)
  })

  it('retries a replay Riot has not made available yet, then reports it as failed', async () => {
    let t = NOW
    const { sync, deps, state } = setup({ download: vi.fn(async () => ({ ok: false as const, error: 'no_replay' })), now: () => t })
    await sync.run()
    expect(state().m1).toMatchObject({ status: 'pending', attempts: 1, error: 'no_replay' })
    await sync.run()                                   // too soon: not retried
    expect(deps.download).toHaveBeenCalledTimes(1)
    for (let i = 0; i < 5; i++) { t += RETRY_AFTER_MS; await sync.run() }
    expect(state().m1).toMatchObject({ status: 'failed', attempts: 6 })
    expect(deps.report).toHaveBeenCalledWith('m1', 'no_replay', { gameVersion: undefined, attempts: 6, queueId: 'competitive' })
    t += RETRY_AFTER_MS; await sync.run()
    expect(deps.download).toHaveBeenCalledTimes(6)     // failed is final
  })

  it('keeps the game version when the upload fails, for the failure report', async () => {
    let t = NOW
    const { sync, deps, state } = setup({ upload: vi.fn(async () => ({ ok: false as const, error: 'http_500' })), now: () => t })
    for (let i = 0; i < 4; i++) { await sync.run(); t += RETRY_AFTER_MS }
    expect(state().m1).toMatchObject({ status: 'failed', error: 'upload:http_500', gameVersion: 'release-13.09' })
    expect(deps.report).toHaveBeenCalledTimes(1)
  })

  it('a failing report never breaks the sync', async () => {
    let t = NOW
    const { sync, state } = setup({ download: vi.fn(async () => ({ ok: false as const, error: 'checksum_mismatch' })),
      report: async () => { throw new Error('offline') }, now: () => t })
    for (let i = 0; i < 4; i++) { await sync.run(); t += RETRY_AFTER_MS }
    expect(state().m1.status).toBe('failed')
  })
})

describe('replay sync status for the user', () => {
  it('says why a run could not reach Riot', async () => {
    const { sync } = setup({ listRecentMatches: async () => null, authProblem: () => 'riot_signed_out' })
    expect((await sync.run()).reason).toBe('riot_signed_out')
    expect(sync.summary()).toMatchObject({ health: 'waiting', lastError: 'riot_signed_out', message: expect.stringContaining('Sign in to the Riot Client') })
  })

  it('separates a match-history error from a closed Riot Client', async () => {
    const { sync } = setup({ listRecentMatches: async () => null, authProblem: () => null })
    expect((await sync.run()).reason).toBe('match_history_unavailable')
    expect(sync.summary().health).toBe('waiting')
  })

  it('reports ok with the last upload after a good run', async () => {
    const { sync } = setup()
    await sync.run()
    expect(sync.summary()).toMatchObject({ health: 'ok', lastUploadMs: NOW, uploadedThisWeek: 1, lastError: null })
  })

  it('flags failing when replays failed after the last upload (not just one missing replay)', () => {
    const state: ReplaySyncState = {
      a: { status: 'uploaded', attempts: 1, lastTryMs: NOW - 3_600_000 },
      b: { status: 'failed', attempts: 4, lastTryMs: NOW - 60_000, error: 'summary_http_400' },
    }
    expect(summarizeReplaySync({ enabled: true, state, lastRun: null, now: NOW })).toMatchObject({ health: 'failing', lastError: 'summary_http_400' })
    state.b.error = 'no_replay'
    expect(summarizeReplaySync({ enabled: true, state, lastRun: null, now: NOW }).health).toBe('ok')
  })

  it('is off when switched off and idle before any replay', () => {
    expect(summarizeReplaySync({ enabled: false, state: {}, lastRun: null, now: NOW }).health).toBe('off')
    expect(summarizeReplaySync({ enabled: true, state: {}, lastRun: null, now: NOW }).health).toBe('idle')
  })

  it('every error code gets a plain sentence', () => {
    for (const code of ['riot_client_not_ready', 'riot_signed_out', 'no_replay', 'upload:presign_http_429', 'summary_http_400', 'x']) {
      expect(describeReplaySyncError(code)).toMatch(/\.$/)
    }
  })
})

describe('replay limit (pause, not failure)', () => {
  const PAUSE_ISO = new Date(NOW + 5 * 24 * 3600_000).toISOString()
  const limitUsage = (over: Partial<ReplayUsage> = {}): ReplayUsage => ({ unlimited: false, limit: 30, used: 30, paused: true,
    pausedUntil: PAUSE_ISO, resetsAt: PAUSE_ISO, planName: 'Free', nextPlan: 'Plus', nextPlanTier: 'premium', nextPlanLimit: 150, ...over })

  function paused(over: Partial<ReplaySyncDeps> = {}) {
    let pause: number | null = null
    let t = NOW
    const env = setup({
      upload: vi.fn(async () => ({ ok: false as const, error: 'replay_limit', usage: limitUsage() })),
      loadPause: () => pause, savePause: (u) => { pause = u }, now: () => t, ...over,
    }, [comp('m1'), comp('m2')])
    return { ...env, pause: () => pause, advance: (ms: number) => { t += ms } }
  }

  it('stops at the limit without reporting a failure or using up an attempt', async () => {
    const { sync, deps, state, pause } = paused()
    const run = await sync.run()
    expect(run.reason).toBe('replay_limit')
    expect(deps.download).toHaveBeenCalledTimes(1)          // m2 is not even downloaded
    expect(deps.report).not.toHaveBeenCalled()
    expect(state().m1).toMatchObject({ status: 'pending', attempts: 0, error: 'replay_limit' })
    expect(pause()).toBe(Date.parse(PAUSE_ISO))
  })

  it('waits until paused_until, then carries on', async () => {
    const env = paused()
    await env.sync.run()
    env.advance(RETRY_AFTER_MS * 3)
    expect((await env.sync.run()).reason).toBe('replay_limit')
    expect(env.deps.download).toHaveBeenCalledTimes(1)
    ;(env.deps.upload as ReturnType<typeof vi.fn>).mockResolvedValue({ ok: true })
    env.advance(5 * 24 * 3600_000)
    expect((await env.sync.run()).uploaded).toEqual(['m1', 'm2'])
    expect(env.deps.report).not.toHaveBeenCalled()
  })

  it('falls back to a short pause when the API gives no date', async () => {
    const { sync, pause } = paused({ upload: vi.fn(async () => ({ ok: false as const, error: 'replay_limit' })) })
    await sync.run()
    expect(pause()).toBe(NOW + PAUSE_FALLBACK_MS)
  })

  it('shows the pause and the numbers in the summary', async () => {
    const { sync } = paused()
    await sync.run()
    expect(sync.summary()).toMatchObject({ health: 'paused', pausedUntilMs: Date.parse(PAUSE_ISO), usage: { used: 30, limit: 30, nextPlan: 'Plus' } })
  })

  it('lifts the pause early when the API says the limit is no longer reached (e.g. after an upgrade)', async () => {
    const fetchUsage = vi.fn(async () => limitUsage({ paused: false, pausedUntil: null, used: 30, limit: 150 }))
    const env = paused({ fetchUsage })
    await env.sync.run()
    expect(env.pause()).not.toBeNull()
    env.advance(16 * 60_000)
    await env.sync.run()                                      // refreshes usage after the (paused) run
    expect(fetchUsage).toHaveBeenCalled()
    expect(env.pause()).toBeNull()
  })
})

import { describe, expect, it, vi } from 'vitest'
import { RETRY_AFTER_MS, ValorantReplaySync, summarizeReplaySync, type ReplayMatch, type ReplaySyncDeps, type ReplaySyncState } from './valorant-replay-sync'
import { REPLAY_ALERT_AFTER_MS, REPLAY_ALERT_ROUTE, checkReplaySyncAlert, type ReplaySyncAlertMemory } from './valorant-replay-sync-alert'

const NOW = 1_800_000_000_000
const comp = (id: string): ReplayMatch => ({ matchId: id, gameStartTimeMs: NOW - 30 * 60_000, queueId: 'competitive' })

/** A sync whose uploads always fail, plus the alert check run after every sync (as main-startup does). */
function harness(over: Partial<ReplaySyncDeps> = {}, history: ReplayMatch[] = [comp('a'), comp('b'), comp('c')]) {
  let t = NOW
  let state: ReplaySyncState = {}
  let memory: ReplaySyncAlertMemory | null = null
  const notices: string[] = []
  const deps: ReplaySyncDeps = {
    enabled: () => true,
    isMatchActive: async () => false,
    listRecentMatches: async () => history,
    download: vi.fn(async () => ({ ok: true as const, bytes: Buffer.from('vrf'), gameVersion: 'release-13.09', checksum: 'abc' })),
    upload: vi.fn(async () => ({ ok: false as const, error: 'http_500' })),
    report: vi.fn(async () => {}),
    loadState: () => state,
    saveState: (s) => { state = { ...s } },
    now: () => t,
    ...over,
  }
  const sync = new ValorantReplaySync(deps)
  const tick = async () => {
    await sync.run()
    const check = checkReplaySyncAlert(sync.summary(), sync.status(), t, memory)
    memory = check.memory
    if (check.notify) notices.push(check.notify.body)
    t += RETRY_AFTER_MS
  }
  return { sync, deps, tick, notices, advance: (ms: number) => { t += ms }, memory: () => memory }
}

describe('replay sync stuck notice', () => {
  it('raises exactly one notice after 3 matches fail, linking to Settings → Recording', async () => {
    const h = harness()
    for (let i = 0; i < 20; i++) await h.tick()
    expect(Object.values(h.sync.status()).filter(e => e.status === 'failed')).toHaveLength(3)
    expect(h.sync.summary().health).toBe('failing')
    expect(h.notices).toHaveLength(1)
    expect(h.notices[0]).toContain('Settings → Recording')
    expect(REPLAY_ALERT_ROUTE).toBe('/settings?tab=recording')
  })

  it('stays quiet for fewer than 3 failed matches until the spell lasts 24 h', async () => {
    const h = harness({}, [comp('a')])
    for (let i = 0; i < 10; i++) await h.tick()
    expect(h.sync.summary().health).toBe('failing')
    expect(h.notices).toHaveLength(0)
    h.advance(REPLAY_ALERT_AFTER_MS)
    await h.tick()
    await h.tick()
    expect(h.notices).toHaveLength(1)
  })

  it('never notifies while the Riot client is closed (not playing)', async () => {
    const h = harness({ listRecentMatches: async () => null, authProblem: () => 'riot_client_closed' })
    for (let i = 0; i < 10; i++) await h.tick()
    h.advance(2 * REPLAY_ALERT_AFTER_MS)
    await h.tick()
    expect(h.sync.summary().health).toBe('waiting')
    expect(h.notices).toHaveLength(0)
  })

  it('never notifies for the replay-limit pause: a pause is not failing', async () => {
    let paused: number | null = null
    const h = harness({
      upload: vi.fn(async () => ({ ok: false as const, error: 'replay_limit' })),
      loadPause: () => paused,
      savePause: (v) => { paused = v },
    })
    for (let i = 0; i < 10; i++) await h.tick()
    h.advance(2 * REPLAY_ALERT_AFTER_MS)
    for (let i = 0; i < 10; i++) await h.tick()
    expect(h.notices).toHaveLength(0)
  })

  it('notifies once when Riot refuses sign-in for 24 h', async () => {
    const h = harness({ listRecentMatches: async () => null, authProblem: () => 'riot_signed_out' })
    await h.tick()
    expect(h.notices).toHaveLength(0)
    h.advance(REPLAY_ALERT_AFTER_MS)
    await h.tick()
    await h.tick()
    expect(h.notices).toHaveLength(1)
  })

  it('keeps the spell across a closed client, and resets after a replay uploads again', () => {
    const failed = (id: number, at: number) => ({ [`m${id}`]: { status: 'failed' as const, attempts: 4, lastTryMs: at, error: 'upload:http_500' } })
    const state: ReplaySyncState = { ...failed(1, NOW), ...failed(2, NOW), ...failed(3, NOW) }
    const failing = summarizeReplaySync({ enabled: true, state, lastRun: null, now: NOW })
    const first = checkReplaySyncAlert(failing, state, NOW, null)
    expect(first.notify).not.toBeNull()
    // Client closed between sessions: 'waiting', not a reset — no second notice when it fails again.
    const closed = summarizeReplaySync({ enabled: true, state, lastRun: { at: NOW, result: { ran: false, reason: 'riot_client_closed', uploaded: [], failed: [], pending: [] } }, now: NOW })
    const mid = checkReplaySyncAlert(closed, state, NOW + 1, first.memory)
    expect(mid.notify).toBeNull()
    expect(checkReplaySyncAlert(failing, state, NOW + 2, mid.memory).notify).toBeNull()
    // A replay uploads again: the next failing spell may notify once more.
    const healed: ReplaySyncState = { ...state, ok: { status: 'uploaded', attempts: 1, lastTryMs: NOW + 10 } }
    const reset = checkReplaySyncAlert(summarizeReplaySync({ enabled: true, state: healed, lastRun: null, now: NOW + 10 }), healed, NOW + 10, mid.memory)
    expect(reset.memory).toEqual({ badSinceMs: null, notified: false })
  })
})

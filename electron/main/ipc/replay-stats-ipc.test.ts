import { describe, expect, it } from 'vitest'
import { fetchReplayStats, parseReplayStats, replayStatsParams } from './replay-stats-ipc'
import { EMPTY_REPLAY_STATS_BODY, MATCH_REPLAY_STATS_BODY, REPLAY_STATS_BODY } from '../../../src/components/v3/replaystats/__fixtures__/replay-stats'

describe('parseReplayStats', () => {
  it('keeps the contract shape for a full body', () => {
    const s = parseReplayStats(REPLAY_STATS_BODY)!
    expect(s.sample).toEqual({ matches: 6, rounds: 140 })
    expect(s.lines).toHaveLength(3)
    expect(s.movement).toEqual({ ran_near_enemy: 11, died_within_5s: 4, first_shot_still_pct: 58, fights: 60 })
    expect(s.weapons[0]).toEqual({
      weapon: 'Vandal', shots: 412, first_shot_still_hit_pct: 41, first_shot_moving_hit_pct: 12,
      hit_pct_by_bullet: { '1': 33, '2-3': 25, '4-8': 14, '9+': 6 }, headshot_pct: 22, shots_per_kill: 9.1,
    })
    expect(s.utility[0]).toEqual({ slot: 'Ability1', name: 'Flashpoint', casts: 14, touched_enemy: 6, led_to_kill: 3 })
    expect(s.utility[2].touched_enemy).toBeNull()
    expect(s.unused_ability_deaths).toBe(5)
  })

  it('keeps null sections null and accepts a { data } wrapper', () => {
    const s = parseReplayStats({ data: MATCH_REPLAY_STATS_BODY })!
    expect(s.utility).toEqual([])
    expect(s.unused_ability_deaths).toBeNull()
    expect(s.weapons[0].hit_pct_by_bullet['9+']).toBeNull()
    const e = parseReplayStats(EMPTY_REPLAY_STATS_BODY)!
    expect(e.movement).toBeNull()
    expect(e.sample.matches).toBe(0)
  })

  it('drops bad rows and clamps odd values', () => {
    const s = parseReplayStats({
      sample: { matches: 2.4, rounds: -1 },
      lines: ['a', '', 4, 'b', 'c', 'd'],
      movement: { ran_near_enemy: 3, died_within_5s: 9, first_shot_still_pct: 140 },
      weapons: [{ weapon: 'Phantom', shots: 30, first_shot_still_hit_pct: -5, shots_per_kill: 0 }, { shots: 99 }],
      utility: [{ slot: 'Grenade', casts: 2, touched_enemy: 7, led_to_kill: 'x' }, { casts: 3 }],
    })!
    expect(s.sample).toEqual({ matches: 2, rounds: 0 })
    expect(s.lines).toEqual(['a', 'b', 'c'])
    expect(s.movement).toEqual({ ran_near_enemy: 3, died_within_5s: 3, first_shot_still_pct: 100, fights: 0 })
    expect(s.weapons).toHaveLength(1)
    expect(s.weapons[0]).toMatchObject({ first_shot_still_hit_pct: 0, shots_per_kill: null, headshot_pct: null })
    expect(s.utility).toEqual([{ slot: 'Grenade', name: null, casts: 2, touched_enemy: 2, led_to_kill: null }])
    expect(s.unused_ability_deaths).toBeNull()
  })

  it('null for an empty body', () => {
    expect(parseReplayStats(null)).toBeNull()
    expect(parseReplayStats({})).toBeNull()
  })
})

describe('replayStatsParams', () => {
  it('sends only good values', () => {
    expect(replayStatsParams({ days: 30 })).toEqual({ days: 30 })
    expect(replayStatsParams({ days: 9999, matchId: 'm-1' })).toEqual({ days: 365, match_id: 'm-1' })
    expect(replayStatsParams({ days: -2 })).toEqual({})
  })
})

describe('fetchReplayStats', () => {
  it('calls the contract URL with params', async () => {
    const calls: unknown[] = []
    const res = await fetchReplayStats({ get: async (url, cfg) => { calls.push([url, cfg]); return { data: REPLAY_STATS_BODY } } }, { days: 30, matchId: 'fake-match-1' })
    expect(calls).toEqual([['/api/valorant/insights/replay-stats', { params: { days: 30, match_id: 'fake-match-1' } }]])
    expect(res.ok && res.stats?.weapons.length).toBe(3)
  })

  it('404 is the empty state, other errors are an error', async () => {
    const fail = (status: number) => ({ get: async () => { throw Object.assign(new Error('x'), { response: { status } }) } })
    expect(await fetchReplayStats(fail(404), {})).toEqual({ ok: true, stats: null })
    expect(await fetchReplayStats(fail(500), {})).toEqual({ ok: false, error: 'Could not load your replay stats.' })
  })
})

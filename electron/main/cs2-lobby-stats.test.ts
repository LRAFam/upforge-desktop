import { describe, expect, it, vi } from 'vitest'

vi.mock('electron-log', () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }))

import { calculateCs2LobbyStats, calculateCs2MatchStats, type Cs2StatsInput } from './cs2-match-stats'

type Row = Record<string, unknown>
const CT = ['p1', 'p2', 'p3', 'p4', 'p5']
const T = ['p6', 'p7', 'p8', 'p9', 'p10']

/**
 * Two rounds. Round 1: each CT player kills the T player opposite (100 damage, p1–p3 by headshot),
 * so the T side is wiped. Round 2: nobody dies. Every player is alive at each freeze end.
 */
function lobby(players: { ct: string[]; t: string[] } = { ct: CT, t: T }): Cs2StatsInput {
  const starts = [100, 1000].map(tick => ({ tick, is_warmup_period: false }))
  const ends = [{ tick: 900, winner: 'CT', is_warmup_period: false }, { tick: 1900, winner: 'T', is_warmup_period: false }]
  const snapshots: Row[] = []
  const all = [...players.ct.map(id => [id, 3] as const), ...players.t.map(id => [id, 2] as const)]
  for (const tick of [100, 900, 1000, 1900]) {
    for (const [steamid, team_num] of all) {
      const deadAtEnd = tick === 900 && team_num === 2
      snapshots.push({ tick, steamid, team_num, is_alive: !deadAtEnd, health: deadAtEnd ? 0 : 100, current_equip_value: 4500 })
    }
  }
  const deaths: Row[] = []
  const hurts: Row[] = []
  players.ct.forEach((attacker, i) => {
    const victim = players.t[i]
    if (!victim) return
    const tick = 200 + i * 300
    deaths.push({ tick, attacker_steamid: attacker, user_steamid: victim, attacker_team_num: 3, user_team_num: 2, headshot: i < 3, is_warmup_period: false })
    hurts.push({ tick, attacker_steamid: attacker, user_steamid: victim, attacker_team_num: 3, user_team_num: 2, dmg_health: 100, health: 0, weapon: 'ak47', is_warmup_period: false })
  })
  return { steamId: 'p1', tickRate: 64, starts, ends, deaths, hurts, fires: [], blinds: [], snapshots }
}

describe('calculateCs2LobbyStats', () => {
  it('takes medians of the other nine players, measured like the player', () => {
    const input = lobby()
    // Sanity: one other player's own numbers, as the lobby sees them.
    expect(calculateCs2MatchStats({ ...input, steamId: 'p2' })?.player_stats).toMatchObject({ adr: 50, kast_pct: 100, headshot_pct: 100 })
    expect(calculateCs2MatchStats({ ...input, steamId: 'p6' })?.player_stats).toMatchObject({ adr: 0, kast_pct: 50, headshot_pct: 0 })
    // Others: p2–p5 (ADR 50, KAST 100, HS 100/100/0/0) and p6–p10 (ADR 0, KAST 50, HS 0).
    expect(calculateCs2LobbyStats(input)).toEqual({ players: 9, adr: 0, kast_pct: 50, headshot_pct: 0 })
  })

  it('leaves the player out of their own lobby', () => {
    const input = lobby()
    const asT = calculateCs2LobbyStats({ ...input, steamId: 'p6' })
    // Others for p6: p1–p5 (ADR 50) and p7–p10 (ADR 0) → 5 of 9 at 50.
    expect(asT).toMatchObject({ players: 9, adr: 50, kast_pct: 100 })
  })

  it('says nothing when fewer than five other players are measured', () => {
    expect(calculateCs2LobbyStats(lobby({ ct: ['p1', 'p2', 'p3'], t: ['p6', 'p7'] }))).toBeNull()
  })

  it('skips a player who was not in every round instead of guessing', () => {
    const input = lobby()
    input.snapshots = input.snapshots.filter(s => !(s.steamid === 'p10' && s.tick === 1000))
    expect(calculateCs2LobbyStats(input)?.players).toBe(8)
  })
})

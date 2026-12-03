/**
 * Speed at the first shot of each CS2 fight, measured on the desktop like the AI service's uploaded-demo
 * path (services/cs2_round_facts.py). Parity cases come from the AI functions:
 * __fixtures__/cs2-first-shot-parity.json.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import fs from 'fs'

vi.mock('@laihoe/demoparser2', () => ({
  parseHeader: vi.fn(), parseEvent: vi.fn(), parsePlayerInfo: vi.fn(), parseTicks: vi.fn(),
}))
vi.mock('electron-log', () => ({ default: { info: vi.fn(), warn: vi.fn(), debug: vi.fn() } }))

import { parseEvent, parseHeader, parsePlayerInfo, parseTicks } from '@laihoe/demoparser2'
import parity from './__fixtures__/cs2-first-shot-parity.json'
import { buildCs2TimelineFromDemo } from './cs2-demo-parser'
import { resetCs2IdentityState, setKnownCs2Identity } from './cs2-identity-state'
import {
  burstStarts, buildCs2RoundFacts, cs2AccurateSpeed, fightFirstShot, pyRound, shotFact, shotSpeedsFromPositions,
  type Cs2ShotSpeed,
} from './cs2-round-facts'
import {
  cachedCs2DemoSource, collectCs2DemoBundle, cs2ShotSampleTicks, CS2_SHOT_LOOKBACK_TICKS, nativeCs2DemoSource,
} from './cs2-demo-source'

describe('first-shot parity with the AI service', () => {
  it('speeds from positions match shot_speeds_from_positions', () => {
    const s = parity.speeds
    expect(shotSpeedsFromPositions(s.fires, s.positions, s.steamId, s.tickRate)).toEqual(s.expected)
  })

  it('shot facts match shot_fact (half-to-even rounding, 115 % moving margin)', () => {
    for (const c of parity.facts) expect(shotFact(c.shot as Cs2ShotSpeed), JSON.stringify(c.shot)).toEqual(c.expected)
  })

  it('every fight on the de_dust2 bench rows matches fight_first_shot', () => {
    const f = parity.fights
    const starts = burstStarts(f.shots as Cs2ShotSpeed[], f.tickRate)
    const got = f.events.map(e => shotFact(fightFirstShot(starts, e.tick, f.tickRate)))
    expect(got).toEqual(f.events.map(e => e.expected))
    expect(got.filter(Boolean).length).toBeGreaterThan(10)
  })

  it('rounds like Python', () => {
    expect(pyRound(76.5)).toBe(76)
    expect(pyRound(77.5)).toBe(78)
    expect(cs2AccurateSpeed('weapon_m4a1')).toBe(76)
    expect(cs2AccurateSpeed('knife')).toBeNull()
  })
})

describe('shot sample ticks', () => {
  it('reads only gun shots shortly before a death, and the lag tick before each', () => {
    const fires = [
      { tick: 1000, weapon: 'weapon_ak47' },
      { tick: 1990, weapon: 'weapon_ak47' },
      { tick: 1995, weapon: 'weapon_flashbang' },
      { tick: 2001, weapon: 'weapon_ak47' },
    ]
    const deaths = [{ tick: 2000, is_warmup_period: false }]
    expect(2000 - 1000).toBeGreaterThan(CS2_SHOT_LOOKBACK_TICKS)
    expect(cs2ShotSampleTicks(fires, deaths)).toEqual([1988, 1990])
  })
})

describe('buildCs2RoundFacts firstShot', () => {
  it('adds the first shot of the fight to kills and deaths, and nothing when unmeasured', () => {
    const input = {
      steamId: 'me', tickRate: 64,
      starts: [{ tick: 1000, is_warmup_period: false }],
      ends: [{ tick: 9000, winner: 'CT', is_warmup_period: false }],
      snapshots: [
        { tick: 1000, steamid: 'me', team_num: 3, is_alive: true },
        { tick: 1000, steamid: 'e1', team_num: 2, is_alive: true },
        { tick: 1000, steamid: 'e2', team_num: 2, is_alive: true },
      ],
      deaths: [
        { tick: 2000, attacker_steamid: 'me', attacker_team_num: 3, user_steamid: 'e1', user_team_num: 2, is_warmup_period: false },
        { tick: 5000, attacker_steamid: 'e2', attacker_team_num: 2, user_steamid: 'me', user_team_num: 3, is_warmup_period: false },
      ],
      plants: [], grenades: [], flashHits: [], deathPositions: [],
      shots: [{ tick: 1950, weapon: 'weapon_ak47', speed: 12 }, { tick: 4900, weapon: 'weapon_ak47', speed: 180 }],
    }
    const facts = buildCs2RoundFacts(input)
    const [kill, myDeath] = input.deaths
    expect(facts.events.get(kill!)?.firstShot).toEqual({ speed: 12, accurateSpeed: 73, moving: false, near: false })
    expect(facts.events.get(myDeath!)?.firstShot).toEqual({ speed: 180, accurateSpeed: 73, moving: true, near: false })
    const unmeasured = buildCs2RoundFacts({ ...input, shots: null })
    expect(unmeasured.events.get(unmeasured.events.keys().next().value!)?.firstShot).toBeUndefined()
  })
})

describe('desktop parse carries firstShot (worker plan included)', () => {
  const ME = '76561198000000001'
  const ENEMY = '76561198000000002'
  const opts = {
    game: 'cs2' as const, demoPath: '/tmp/m.dem', map: null, matchStartTime: 1_700_000_000_000,
    recordingStartTime: 1_700_000_000_000, localPlayerName: 'Me', skipSpatial: true,
  }

  beforeEach(() => {
    vi.clearAllMocks()
    resetCs2IdentityState()
    setKnownCs2Identity(ME, 'api')
    vi.spyOn(fs, 'existsSync').mockReturnValue(true)
    vi.mocked(parseHeader).mockReturnValue({ map_name: 'de_mirage', playback_ticks: 128000, playback_time: 2000 })
    vi.mocked(parsePlayerInfo).mockReturnValue([
      { name: 'Me', steamid: ME, team_number: 3 },
      { name: 'Enemy', steamid: ENEMY, team_number: 2 },
    ])
    vi.mocked(parseEvent).mockImplementation((_p, name) => {
      if (name === 'round_start') return [{ tick: 100, total_rounds_played: 0 }]
      if (name === 'round_freeze_end') return [{ tick: 200, total_rounds_played: 0, is_warmup_period: false }]
      if (name === 'player_death') {
        return [{
          tick: 6400, total_rounds_played: 0, attacker_name: 'Me', attacker_steamid: ME,
          user_name: 'Enemy', user_steamid: ENEMY, weapon: 'ak47', attacker_team_num: 3, user_team_num: 2,
          is_warmup_period: false,
        }]
      }
      if (name === 'weapon_fire') return [{ tick: 6380, user_steamid: ME, weapon: 'weapon_ak47', total_rounds_played: 0, is_warmup_period: false }]
      if (name === 'round_end') return [{ winner: 'CT', tick: 12800, total_rounds_played: 1, is_warmup_period: false }]
      return []
    })
    vi.mocked(parseTicks).mockImplementation((_p, props) => {
      if (props.includes('X') && !props.includes('is_alive')) {
        // 3 units in 2 ticks at 64 tick = 96 u/s: above 115 % of the AK's 73 u/s accurate speed.
        return [{ tick: 6378, steamid: ME, X: 0, Y: 0 }, { tick: 6380, steamid: ME, X: 3, Y: 0 }]
      }
      return [
        { tick: 200, steamid: ME, team_num: 3, is_alive: true, health: 100, current_equip_value: 4700, balance: 100 },
        { tick: 200, steamid: ENEMY, team_num: 2, is_alive: true, health: 100, current_equip_value: 4700, balance: 100 },
        { tick: 12800, steamid: ME, team_num: 3, is_alive: true, health: 80, current_equip_value: 4700, balance: 100 },
      ]
    })
  })

  it('puts firstShot on the player kill, from native calls and from the worker bundle alike', () => {
    const direct = buildCs2TimelineFromDemo(opts)
    const shot = { speed: 96, accurateSpeed: 73, moving: true, near: false }
    expect(direct?.playerKills[0]?.firstShot).toEqual(shot)
    const bundle = structuredClone(collectCs2DemoBundle(nativeCs2DemoSource(opts.demoPath)))
    vi.mocked(parseTicks).mockImplementation(() => { throw new Error('main thread must not parse') })
    const cached = buildCs2TimelineFromDemo(opts, cachedCs2DemoSource(bundle))
    expect(cached?.playerKills[0]?.firstShot).toEqual(shot)
  })
})

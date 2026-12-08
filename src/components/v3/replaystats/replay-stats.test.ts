import { describe, expect, it } from 'vitest'
import { parseReplayStats } from '../../../../electron/main/ipc/replay-stats-ipc'
import { isEmpty, movementView, sampleLine, unusedLine, utilityRows, weaponRows } from './replay-stats'
import { EMPTY_REPLAY_STATS_BODY, MATCH_REPLAY_STATS_BODY, REPLAY_STATS_BODY } from './__fixtures__/replay-stats'

const full = parseReplayStats(REPLAY_STATS_BODY)!

describe('replay stats helpers', () => {
  it('isEmpty for null, no matches, or every section thin', () => {
    expect(isEmpty(null)).toBe(true)
    expect(isEmpty(parseReplayStats(EMPTY_REPLAY_STATS_BODY))).toBe(true)
    expect(isEmpty(parseReplayStats({ sample: { matches: 2, rounds: 40 }, weapons: [{ weapon: 'Ghost', shots: 8, headshot_pct: 50 }] }))).toBe(true)
    expect(isEmpty(full)).toBe(false)
    expect(isEmpty(parseReplayStats(MATCH_REPLAY_STATS_BODY))).toBe(false)
  })

  it('sample line puts numbers first', () => {
    expect(sampleLine(full)).toBe('6 matches · 140 rounds')
    expect(sampleLine(parseReplayStats(MATCH_REPLAY_STATS_BODY)!)).toBe('1 match · 23 rounds')
  })

  it('movement sentences, hidden parts when thin', () => {
    expect(movementView(full.movement)).toEqual({
      ran: 'You ran where an enemy could hear you 11 times.',
      still: 'You had stopped moving before your first shot in 58% of 60 fights.',
      stillPct: 58,
      diedPct: 36,
    })
    expect(movementView({ ran_near_enemy: 0, died_within_5s: 0, first_shot_still_pct: 50, fights: 1 })?.ran).toBeNull()
    expect(movementView({ ran_near_enemy: 0, died_within_5s: 0, first_shot_still_pct: null, fights: 0 })).toBeNull()
    expect(movementView(null)).toBeNull()
    // the coach lines already say it: don't repeat
    expect(movementView(full.movement, ['4 of the 11 times you ran close to an enemy, you died within 5 seconds (36%, against 20% when you walked or stood still).'])?.ran).toBeNull()
    expect(movementView(full.movement, ['58% of your fights started with you stopped before the first shot (60 fights).'])?.still).toBeNull()
  })

  it('weapons: enough shots only, most used first, null bars dropped', () => {
    const rows = weaponRows([...full.weapons, { weapon: 'Ghost', shots: 12, first_shot_still_hit_pct: 50, first_shot_moving_hit_pct: 10, hit_pct_by_bullet: { '1': 50, '2-3': null, '4-8': null, '9+': null }, headshot_pct: 40, shots_per_kill: 3 }])
    expect(rows.map(r => r.weapon)).toEqual(['Vandal', 'Spectre', 'Sheriff'])
    expect(rows[0].firstShot).toEqual([{ key: 'still', label: 'Stopped', pct: 41 }, { key: 'moving', label: 'Moving', pct: 12 }])
    expect(rows[0].spray.map(b => b.pct)).toEqual([33, 25, 14, 6])
    expect(rows[0].facts).toEqual(['22% headshots', '9.1 shots per kill'])
    expect(rows[2].firstShot.map(b => b.key)).toEqual(['still'])
    expect(rows[2].spray.map(b => b.key)).toEqual(['1', '2-3'])
    expect(weaponRows(full.weapons, 1)).toHaveLength(1)
  })

  it('utility in key order with plain facts', () => {
    const rows = utilityRows(full.utility)
    expect(rows.map(r => r.button)).toEqual(['C', 'Q', 'E', 'X'])
    expect(rows[1]).toEqual({
      key: 'Ability1', name: 'Flashpoint', button: 'Q', casts: '14 casts', touchedPct: 43,
      facts: ['reached an enemy 6 times', 'your team got a kill within 3 s 3 times'],
    })
    expect(rows[2].touchedPct).toBeNull()
    expect(utilityRows(null)).toEqual([])
    expect(utilityRows([{ slot: 'Ability1', name: 'X', casts: 0, touched_enemy: 0, led_to_kill: 0 }])).toEqual([])
  })

  it('unused abilities line', () => {
    expect(unusedLine(5)).toBe('You died 5 times with abilities still unused.')
    expect(unusedLine(1)).toBe('You died 1 time with abilities still unused.')
    expect(unusedLine(0)).toBe('You used your abilities before every death.')
    expect(unusedLine(null)).toBeNull()
  })
})

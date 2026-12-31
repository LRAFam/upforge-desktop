import { describe, expect, it } from 'vitest'
import { FOCUS_RERUN_NONE, REMATCH_MAX_TRIES, REMATCH_NONE, RERUN_MAX_TRIES, RERUN_NOT_AVAILABLE, RERUN_NOT_BUILT, fetchMapInsights, fetchRematch, fetchMapsPlayed, fetchRerunSpec, insightsParams, parseMapInsights, parseMapsPlayed } from './map-insights-ipc'
import { ASCENT_INSIGHTS_BODY, EMPTY_INSIGHTS_BODY, MAPS_PLAYED_BODY } from '../../../src/components/v3/yourmap/__fixtures__/ascent-insights'

describe('parseMapInsights', () => {
  it('keeps the contract shape for a full body', () => {
    const ins = parseMapInsights(ASCENT_INSIGHTS_BODY)!
    expect(ins.map.name).toBe('Ascent')
    expect(ins.sample).toEqual({ matches: 9, rounds: 201, kills: 140, deaths: 132, replay_matches: 6 })
    expect(ins.zones).toHaveLength(6)
    expect(ins.points.filter(p => p.kind === 'death')).toHaveLength(8)
    expect(ins.looking).toMatchObject({ front: 5, side: 4, behind: 3 })
    expect(ins.angles[0]).toEqual({ held_from: 'Market', watching: 'B Main', fights: 9, won: 7, verdict: 'keep', off_angle: false })
  })

  it('accepts a { data } wrapper and the empty state', () => {
    const ins = parseMapInsights({ data: EMPTY_INSIGHTS_BODY })!
    expect(ins.sample.matches).toBe(0)
    expect(ins.looking).toBeNull()
    expect(ins.headline).toBeNull()
  })

  it('drops bad rows and clamps odd values', () => {
    const ins = parseMapInsights({
      map: { uuid: 'u', name: 'Bind' },
      sample: { matches: 2.4, deaths: -3 },
      zones: [{ callout: 'Hookah', x: 0.5, y: 0.5, verdict: 'great' }, { callout: 'No coords' }],
      points: [{ kind: 'death', x: 0.1, y: 0.2, look_off_deg: 400, from: 'above' }, { kind: 'assist', x: 0, y: 0 }],
      angles: [{ held_from: 'A', watching: 'B', fights: 3, won: 9 }, { held_from: 'A' }],
    })!
    expect(ins.sample.matches).toBe(2)
    expect(ins.sample.deaths).toBe(0)
    expect(ins.zones).toEqual([expect.objectContaining({ callout: 'Hookah', verdict: 'few' })])
    expect(ins.points).toHaveLength(1)
    expect(ins.points[0]).toMatchObject({ look_off_deg: 180, from: null, enemy_x: null })
    expect(ins.angles).toEqual([expect.objectContaining({ fights: 3, won: 3, verdict: 'few' })])
  })

  it('reads when a point happened and what may show it; an older API leaves them empty', () => {
    const at = (extra: object) => parseMapInsights({ map: { uuid: 'u', name: 'Bind' }, points: [{ kind: 'death', x: 0.1, y: 0.2, ...extra }] })!.points[0]
    expect(at({ round_t_ms: 72_000, game_t_ms: 572_000, footage: 'clip' })).toMatchObject({ round_t_ms: 72_000, game_t_ms: 572_000, footage: 'clip' })
    expect(at({ footage: 'other' })).toMatchObject({ round_t_ms: null, game_t_ms: null, footage: null })
  })

  it('null without a map', () => {
    expect(parseMapInsights({ sample: { matches: 3 } })).toBeNull()
    expect(parseMapInsights(null)).toBeNull()
  })
})

describe('parseMapsPlayed', () => {
  it('reads { maps }, a bare array and nested map/sample shapes', () => {
    expect(parseMapsPlayed(MAPS_PLAYED_BODY).map(m => m.name)).toEqual(['Bind', 'Ascent', 'Breeze'])
    expect(parseMapsPlayed([{ uuid: 'a', name: 'Lotus', matches: 1 }])).toHaveLength(1)
    expect(parseMapsPlayed({ data: [{ map: { uuid: 'b', name: 'Pearl' }, sample: { matches: 5 } }] })[0]).toMatchObject({ uuid: 'b', name: 'Pearl', matches: 5 })
    expect(parseMapsPlayed({ maps: [{ name: 'no uuid' }] })).toEqual([])
  })
})

describe('insightsParams', () => {
  it('defaults side to all, rounds days and adds match_id', () => {
    expect(insightsParams({ map: 'm', side: 'nope' as never })).toEqual({ map: 'm', side: 'all' })
    expect(insightsParams({ map: 'm', side: 'defense', days: 29.6, matchId: 'x' })).toEqual({ map: 'm', side: 'defense', days: 30, match_id: 'x' })
    expect(insightsParams({ map: 'm', days: -1 })).toEqual({ map: 'm', side: 'all' })
    // One match only: the API shows that match's map.
    expect(insightsParams({ map: '', matchId: 'x' })).toEqual({ side: 'all', match_id: 'x' })
  })
})

describe('fetch', () => {
  it('calls the contract paths and treats 404 as no data', async () => {
    const calls: unknown[] = []
    const ok = await fetchMapInsights({ get: async (url, cfg) => { calls.push([url, cfg]); return { data: ASCENT_INSIGHTS_BODY } } }, { map: 'm', side: 'attack' })
    expect(calls[0]).toEqual(['/api/valorant/insights/map', { params: { map: 'm', side: 'attack' } }])
    expect(ok.ok && ok.insights?.map.name).toBe('Ascent')
    const missing = await fetchMapInsights({ get: async () => { throw Object.assign(new Error('nf'), { response: { status: 404 } }) } }, { map: 'm' })
    expect(missing).toEqual({ ok: true, insights: null })
    const down = await fetchMapInsights({ get: async () => { throw new Error('down') } }, { map: 'm' })
    expect(down.ok).toBe(false)
    const maps = await fetchMapsPlayed({ get: async url => { expect(url).toBe('/api/valorant/insights/maps'); return { data: MAPS_PLAYED_BODY } } })
    expect(maps.ok && maps.maps).toHaveLength(3)
  })
})

describe('rerun', () => {
  it('keeps a death point\'s duel id and source, drops a bad id', () => {
    const ins = parseMapInsights({
      map: { uuid: 'u', name: 'Bind' },
      points: [
        { kind: 'death', x: 0.1, y: 0.2, duel_id: 42, source: 'replay' },
        { kind: 'death', x: 0.1, y: 0.2, duel_id: '42', source: 'api' },
        { kind: 'death', x: 0.1, y: 0.2, duel_id: 1.5 },
      ],
    })!
    expect(ins.points.map(p => [p.duel_id, p.source])).toEqual([[42, 'replay'], [null, 'api'], [null, null]])
  })

  it('fetches the spec by duel id; 404 and a bad body say there is no replay to rerun', async () => {
    const asked: unknown[] = []
    const body = { duel_id: 42, distance_m: 12, angle_off_deg: -20, peek: { style: 'swing' } }
    const ok = await fetchRerunSpec({ get: async (url, config) => { asked.push([url, config]); return { data: body } } }, 42)
    expect(asked).toEqual([['/api/valorant/insights/rerun', { params: { duel_id: 42 } }]])
    expect(ok.ok && ok.spec.duel_id).toBe(42)
    const missing = await fetchRerunSpec({ get: async () => { throw Object.assign(new Error('nf'), { response: { status: 404 } }) } }, 42)
    expect(missing).toEqual({ ok: false, error: RERUN_NOT_AVAILABLE, unavailable: true })
    expect(await fetchRerunSpec({ get: async () => ({ data: { nope: true } }) }, 42)).toEqual({ ok: false, error: RERUN_NOT_BUILT })
    const down = await fetchRerunSpec({ get: async () => { throw new Error('offline') } }, 42)
    expect(down.ok).toBe(false)
  })

  it('202 pending: waits retry_after_ms (kept 0.5–5 s) and asks again until the spec is ready', async () => {
    const body = { duel_id: 42, distance_m: 12, angle_off_deg: -20, peek: { style: 'swing' } }
    const answers = [
      { status: 202, data: { status: 'pending', retry_after_ms: 1500 } },
      { status: 202, data: { status: 'pending', retry_after_ms: 10 } },
      { status: 200, data: body },
    ]
    const waits: number[] = []
    const res = await fetchRerunSpec({ get: async () => answers.shift()! }, 42, async ms => { waits.push(ms) })
    expect(res.ok).toBe(true)
    expect(waits).toEqual([1500, 500])
  })

  it('gives up after the cap with "try again later"', async () => {
    let asked = 0
    const res = await fetchRerunSpec({ get: async () => { asked++; return { status: 202, data: { status: 'pending' } } } }, 42, async () => {})
    expect(res).toEqual({ ok: false, error: RERUN_NOT_BUILT })
    expect(asked).toBe(RERUN_MAX_TRIES)
  })
})

describe('fetchRematch', () => {
  const moment = (id: number) => ({ schema: 2, duel_id: id, distance_m: 12, angle_off_deg: 14, peek: { style: 'swing' },
    enemy_path: [[-125, 12, 4, 0], [0, 12, 3, 0]] })

  it('asks again while specs are building, then returns what is ready (newest first, bad rows dropped)', async () => {
    const asked: string[] = []
    const answers = [
      { data: { schema: 2, moments: [], pending: 5, retry_after_ms: 1500 } },
      { data: { schema: 2, moments: [moment(3), { nope: 1 }], pending: 2, retry_after_ms: 50 } },
      { data: { schema: 2, moments: [moment(3), moment(2), moment(1)], pending: 0 } },
    ]
    const waits: number[] = []
    const res = await fetchRematch({ get: async (url) => { asked.push(url); return answers.shift()! } }, async ms => { waits.push(ms) })
    expect(asked).toEqual(Array(3).fill('/api/valorant/insights/rematch'))
    expect(waits).toEqual([1500, 500])
    expect(res.ok && res.specs.map(s => s.duel_id)).toEqual([3, 2, 1])
    expect(res.ok && res.specs[0].enemy_path).toEqual([[-125, 12, 4, 0], [0, 12, 3, 0]])
  })

  it('nothing to rematch, a cap on the polls, and the network failing', async () => {
    expect(await fetchRematch({ get: async () => ({ data: { moments: [], pending: 0 } }) }, async () => {})).toEqual({ ok: false, error: REMATCH_NONE })
    let n = 0
    const capped = await fetchRematch({ get: async () => { n++; return { data: { moments: [moment(1)], pending: 1 } } } }, async () => {})
    expect(n).toBe(REMATCH_MAX_TRIES)
    expect(capped.ok && capped.specs).toHaveLength(1)                       // plays what was ready
    const down = await fetchRematch({ get: async () => { throw new Error('offline') } }, async () => {})
    expect(down.ok).toBe(false)
  })

  it('a focus asks for that focus\'s deaths and says so when none has a replay', async () => {
    const asked: unknown[] = []
    const res = await fetchRematch({ get: async (url, config) => { asked.push([url, config]); return { data: { focus: 'zero_damage_round_rate', moments: [moment(7)], pending: 0 } } } }, async () => {}, 'zero_damage_round_rate')
    expect(asked).toEqual([['/api/valorant/insights/rematch', { params: { focus: 'zero_damage_round_rate' } }]])
    expect(res.ok && res.specs.map(s => s.duel_id)).toEqual([7])
    const none = await fetchRematch({ get: async () => ({ data: { moments: [], pending: 0, deaths: 0 } }) }, async () => {}, 'opening_death_rate')
    expect(none).toEqual({ ok: false, error: FOCUS_RERUN_NONE })
  })
})

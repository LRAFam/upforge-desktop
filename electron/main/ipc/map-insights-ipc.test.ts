import { describe, expect, it } from 'vitest'
import { fetchMapInsights, fetchMapsPlayed, insightsParams, parseMapInsights, parseMapsPlayed } from './map-insights-ipc'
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

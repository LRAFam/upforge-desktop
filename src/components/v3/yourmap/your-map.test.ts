import { describe, expect, it } from 'vitest'
import { parseMapInsights } from '../../../../electron/main/ipc/map-insights-ipc'
import { ASCENT_INSIGHTS_BODY, EMPTY_INSIGHTS_BODY } from './__fixtures__/ascent-insights'
import {
  angleLists, deathDetail, deathIndexes, focusCandidate, headline, isEmpty, lookingSplit, mapUuidFor, minimapImage, minimapUv,
  pickDefaultMap, sampleLine, zoneMarks,
} from './your-map'
import { toUv } from '../../../lib/replay-viewer'

const ins = parseMapInsights(ASCENT_INSIGHTS_BODY)!
const empty = parseMapInsights(EMPTY_INSIGHTS_BODY)!

describe('your-map helpers', () => {
  it('empty when nothing came back or no matches', () => {
    expect(isEmpty(null)).toBe(true)
    expect(isEmpty(empty)).toBe(true)
    expect(isEmpty(ins)).toBe(false)
  })

  it('opens the saved map if still listed, else the most played', () => {
    const maps = [{ uuid: 'a', name: 'Bind', matches: 4, minimap_url: null }, { uuid: 'b', name: 'Ascent', matches: 9, minimap_url: null }]
    expect(pickDefaultMap(maps)?.uuid).toBe('b')
    expect(pickDefaultMap(maps, 'a')?.uuid).toBe('a')
    expect(pickDefaultMap(maps, 'gone')?.uuid).toBe('b')
    expect(pickDefaultMap([])).toBeNull()
  })

  it('uses 0..1 points as they are and converts world units like the 2D replay viewer', () => {
    expect(minimapUv(ins.map, 0.4, 0.7)).toEqual({ u: 0.4, v: 0.7 })
    const m = ins.map
    const c = { minimap: { xMultiplier: m.x_multiplier, yMultiplier: m.y_multiplier, xScalarToAdd: m.x_scalar, yScalarToAdd: m.y_scalar } } as Parameters<typeof toUv>[0]
    expect(minimapUv(m, 2100, -6000)).toEqual(toUv(c, 2100, -6000))
  })

  it('finds the minimap picture and uuid from the app map table', () => {
    expect(minimapImage({ minimap_url: null, name: 'Ascent' })).toContain('7eaecc1b-4337-bbf6-6ab9-04b8f06b3319')
    expect(mapUuidFor('Ascent')).toBe('7eaecc1b-4337-bbf6-6ab9-04b8f06b3319')
    expect(mapUuidFor(null)).toBeNull()
  })

  it('writes the sample line and falls back to plain counts for the headline', () => {
    expect(sampleLine(ins)).toBe('9 matches · 201 rounds · 6 with a replay')
    expect(headline(ins)).toBe('On Ascent defence you die at B Main 9 times and kill there twice.')
    expect(headline({ ...ins, headline: null })).toBe('140 kills and 132 deaths on Ascent.')
  })

  it('splits deaths by facing', () => {
    const s = lookingSplit(ins.looking)!
    expect(s.total).toBe(12)
    expect(s.rows.map(r => [r.key, r.n, r.pct])).toEqual([['front', 5, 42], ['side', 4, 33], ['behind', 3, 25]])
    expect(lookingSplit({ deaths_with_facing: 3, front: 1, side: 1, behind: 1, line: null })!.line).toBe('2 of your 3 deaths came from your side or behind.')
    expect(lookingSplit({ deaths_with_facing: 0, front: 0, side: 0, behind: 0, line: null })).toBeNull()
    expect(lookingSplit(null)).toBeNull()
  })

  it('lists angles to keep and stop, most fights first, skipping neutral and few', () => {
    const a = angleLists(ins.angles)
    expect(a.keep.map(r => r.text)).toEqual(['Market watching B Main', 'A Rafters watching A Main'])
    expect(a.keep[1]!.offAngle).toBe(true)
    expect(a.stop.map(r => r.record)).toEqual(['Won 2 of 8', 'Won 1 of 5'])
  })

  it('calls same-callout fights close fights, not an angle', () => {
    const a = angleLists([{ held_from: 'A Site', watching: 'A Site', fights: 4, won: 3, verdict: 'keep', off_angle: false }])
    expect(a.keep.map(r => r.text)).toEqual(['Close fights in A Site'])
  })

  it('labels only Keep and Stop zones', () => {
    expect(zoneMarks(ins.zones).map(z => `${z.label} ${z.callout}`)).toEqual(['Stop B Main', 'Keep Market', 'Stop Catwalk', 'Keep A Rafters'])
  })

  it('describes a death: round, enemy agent, weapon and direction', () => {
    const i = deathIndexes(ins.points)[0]!
    expect(deathDetail(ins.points[i]!)).toEqual({
      title: 'Round 7 · Sova',
      facts: ['Killed with a Vandal.', 'They were to your side.', 'You were looking 112° away from them.'],
    })
    expect(deathIndexes(ins.points)).toHaveLength(8)
  })

  it('offers the worst Stop zone for the Coach page later', () => {
    expect(focusCandidate(ins)).toEqual({ callout: 'B Main', deaths: 9, kills: 2 })
    expect(focusCandidate(empty)).toBeNull()
  })
})

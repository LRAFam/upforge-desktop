import { describe, expect, it, vi } from 'vitest'
import { fetchSquadReview, parseSquadReview, retryDelay } from './squad-review-ipc'
import { SQUAD_REVIEW_BODY, SQUAD_REVIEW_NAMED_BODY, SQUAD_REVIEW_PENDING_BODY } from '../../../src/components/v3/squad/__fixtures__/squad-review'

describe('parseSquadReview', () => {
  it('keeps lines, trades, spacing and players from a real review', () => {
    const r = parseSquadReview(SQUAD_REVIEW_BODY)!
    expect(r.lines).toHaveLength(3)
    expect(r.trades).toEqual({ deaths: 99, traded: 12, median_nearest_teammate_m: 12.6, window_s: 3 })
    expect(r.spacing).toMatchObject({ isolated_first_contacts: 28, first_contacts: 128, rounds_with_isolated: 16, isolated_m: 25 })
    expect(r.players).toHaveLength(5)
    expect(r.players[0]).toEqual({ agent: 'Jett', name: null, deaths: 23, traded: 4, isolated: 8, first_contacts: 27, median_nearest_teammate_m: 13.1 })
  })

  it('marks the fastest and slowest timed execute; dry plants stay unmarked', () => {
    const r = parseSquadReview(SQUAD_REVIEW_BODY)!
    expect(r.executes.find(e => e.mark === 'fastest')).toMatchObject({ round: 5, util_to_plant_s: 5.9 })
    expect(r.executes.find(e => e.mark === 'slowest')).toMatchObject({ round: 12, util_to_plant_s: 34.6 })
    expect(r.executes.find(e => e.round === 7)).toMatchObject({ util_to_plant_s: null, mark: null })
    expect(r.executes.filter(e => e.mark)).toHaveLength(2)
  })

  it('keeps names only when the API gives them', () => {
    const r = parseSquadReview({ data: SQUAD_REVIEW_NAMED_BODY })!
    expect(r.players.map(p => p.name)).toEqual(['Teammate A', null, null, 'Teammate B', null])
  })

  it('clamps odd counts and drops broken rows', () => {
    const r = parseSquadReview({
      lines: ['a', 'b', 'c', 'd', '  '],
      executes: [{ round: 0 }, { round: 4, site: '', util_to_plant_s: -3 }, { round: 2, util_to_plant_s: 8 }],
      trades: { deaths: 5, traded: 9 },
      spacing: { isolated_first_contacts: 40, first_contacts: 10 },
      players: [{ deaths: 3 }, { agent: 'Sova', deaths: 2, traded: 7, isolated: 4, first_contacts: 1 }],
    })!
    expect(r.lines).toEqual(['a', 'b', 'c'])
    expect(r.executes.map(e => [e.round, e.site, e.util_to_plant_s, e.mark])).toEqual([[2, null, 8, null], [4, null, null, null]])
    expect(r.trades).toEqual({ deaths: 5, traded: 5, median_nearest_teammate_m: null, window_s: 3 })
    expect(r.spacing!.isolated_first_contacts).toBe(10)
    expect(r.players).toEqual([{ agent: 'Sova', name: null, deaths: 2, traded: 2, isolated: 1, first_contacts: 1, median_nearest_teammate_m: null }])
  })

  it('null when there is nothing to show', () => {
    expect(parseSquadReview(null)).toBeNull()
    expect(parseSquadReview({ match_id: 'x', lines: [], executes: [], players: [] })).toBeNull()
  })
})

describe('fetchSquadReview', () => {
  it('asks for the team and match and parses a 200', async () => {
    const get = vi.fn().mockResolvedValue({ status: 200, data: SQUAD_REVIEW_BODY })
    const r = await fetchSquadReview({ get }, 7, 'abc')
    expect(get).toHaveBeenCalledWith('/api/teams/7/replay-review', { params: { match_id: 'abc' } })
    expect(r.ok && r.state).toBe('ready')
  })

  it('202 is pending with a bounded retry', async () => {
    const r = await fetchSquadReview({ get: vi.fn().mockResolvedValue({ status: 202, data: SQUAD_REVIEW_PENDING_BODY }) }, 7, 'abc')
    expect(r).toEqual({ ok: true, state: 'pending', retryAfterMs: 1500 })
    expect(retryDelay(5)).toBe(1000)
    expect(retryDelay(1e9)).toBe(10_000)
    expect(retryDelay('x')).toBe(1500)
  })

  it('403 and 404 hide the block; other errors fail', async () => {
    for (const status of [403, 404]) {
      expect(await fetchSquadReview({ get: vi.fn().mockRejectedValue({ response: { status } }) }, 7, 'abc')).toEqual({ ok: true, state: 'none' })
    }
    expect((await fetchSquadReview({ get: vi.fn().mockRejectedValue(new Error('down')) }, 7, 'abc')).ok).toBe(false)
  })
})

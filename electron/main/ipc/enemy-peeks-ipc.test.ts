import { describe, expect, it, vi } from 'vitest'
import { fetchEnemyPeeks, parseEnemyPeeks } from './enemy-peeks-ipc'
import { EMPTY_PEEKS_BODY, ONE_LINE_PEEKS_BODY, TWO_LINE_PEEKS_BODY } from '../../../src/components/v3/matchpage/__fixtures__/enemy-peeks'

describe('parseEnemyPeeks', () => {
  it('keeps the lines in order with the agent each one is about', () => {
    const p = parseEnemyPeeks(TWO_LINE_PEEKS_BODY)!
    expect(p.lines).toEqual([
      { text: TWO_LINE_PEEKS_BODY.lines[0], agent: 'Waylay' },
      { text: TWO_LINE_PEEKS_BODY.lines[1], agent: 'Chamber' },
    ])
    expect(p.habits[1]).toEqual({ enemy_agent: 'Chamber', side: 'defense', callout: 'A Garden', rounds: 5, of: 14, you_held: 1 })
  })

  it('accepts a { data } wrapper', () => {
    expect(parseEnemyPeeks({ data: ONE_LINE_PEEKS_BODY })?.lines[0].agent).toBe('Cypher')
  })

  it('null when there are no lines', () => {
    expect(parseEnemyPeeks(EMPTY_PEEKS_BODY)).toBeNull()
    expect(parseEnemyPeeks(null)).toBeNull()
    expect(parseEnemyPeeks({ lines: ['  ', 3] })).toBeNull()
  })

  it('caps at three lines, finds the agent out of order, and clamps odd counts', () => {
    const p = parseEnemyPeeks({
      lines: ['Their Jett peeked A Long first in 4 of 12 attack rounds.', 'Their Sova did a thing.', 'No agent here.', 'Fourth line.'],
      habits: [
        { enemy_agent: 'Sova', side: 'up', callout: 'Mid', rounds: 20, of: 12, you_held: 30 },
        { enemy_agent: 'Jett', side: 'attack', callout: 'A Long', rounds: 4, of: 12, you_held: -1 },
        { callout: 'No agent' },
      ],
    })!
    expect(p.lines.map(l => l.agent)).toEqual(['Jett', 'Sova', null])
    expect(p.habits).toHaveLength(2)
    expect(p.habits[0]).toMatchObject({ side: null, rounds: 12, you_held: 12 })
    expect(p.habits[1].you_held).toBe(0)
  })
})

describe('fetchEnemyPeeks', () => {
  it('sends match_id and parses the body', async () => {
    const get = vi.fn().mockResolvedValue({ data: ONE_LINE_PEEKS_BODY })
    const r = await fetchEnemyPeeks({ get }, 'abc')
    expect(get).toHaveBeenCalledWith('/api/valorant/insights/enemy-habits', { params: { match_id: 'abc' } })
    expect(r.ok && r.peeks?.lines).toHaveLength(1)
  })

  it('404 is the empty state, other errors fail', async () => {
    expect(await fetchEnemyPeeks({ get: vi.fn().mockRejectedValue({ response: { status: 404 } }) }, 'abc')).toEqual({ ok: true, peeks: null })
    expect((await fetchEnemyPeeks({ get: vi.fn().mockRejectedValue(new Error('down')) }, 'abc')).ok).toBe(false)
  })
})

import { beforeEach, describe, expect, it } from 'vitest'
import { clearCache } from '../lib/stale-cache'
import { createActiveFocusState } from './useActiveFocus'
import type { FocusResponse } from '../lib/focus'

const NOW = Date.parse('2026-12-07T12:00:00Z')
const history = Array.from({ length: 6 }, (_, i) => ({
  match_id: `m${i}`, played_at: new Date(NOW - (10 - i) * 86_400_000).toISOString(),
  metrics: { traded_death_rate: 0.4, opening_death_rate: 0.15, zero_damage_round_rate: 0.1 },
}))
const reports = history.map(h => ({ match_id: h.match_id, map: 'Bind', won: false, score: { ally: 9, enemy: 11 }, kda: { kills: 10, deaths: 10, assists: 2 } }))

function api(over: Partial<FocusResponse> = {}) {
  return {
    getFocus: async () => ({ success: true, focus: null, history, notes_usage: { used: 0, limit: 0 }, ...over }) as FocusResponse,
    listMatchReports: async () => ({ ok: true as const, reports }),
  }
}

describe('createActiveFocusState', () => {
  beforeEach(() => clearCache())

  it('picks one focus from the last matches and their reports, and names the last match', async () => {
    const s = createActiveFocusState(api(), () => NOW)
    await s.load()
    expect(s.ready.value).toBe(true)
    expect(s.result.value.focus?.habit.metric).toBe('traded_death_rate')
    expect(s.result.value.focus?.last).toMatchObject({ matchId: 'm5', count: 6, of: 10 })
    expect(s.lastReport.value?.map).toBe('Bind')
  })

  it('keeps the player’s choice', async () => {
    const s = createActiveFocusState(api(), () => NOW)
    await s.load()
    expect(await s.choose('opening_death_rate')).toBe(true)
    expect(s.result.value.focus?.habit.metric).toBe('opening_death_rate')
    expect(s.result.value.focus?.by).toBe('player')
    expect(await s.choose('unknown_metric')).toBe(false)
  })

  it('follows the server’s one focus and saves a change there', async () => {
    let active: Record<string, unknown> = { id: 7, metric: 'opening_death_rate', target: 0.1, baseline: 0.15, started_at: new Date(NOW - 3 * 86_400_000).toISOString(),
      status: 'active', picked_by: 'auto', locked: false, progress: { streak: 2, matches_left: 1 } }
    const sent: string[] = []
    const s = createActiveFocusState({
      ...api(),
      getFocus: async () => ({ success: true, focus: null, history, notes_usage: { used: 0, limit: 0 }, active }) as unknown as FocusResponse,
      addFocus: async (_game: string, metric: string) => {
        sent.push(metric)
        active = { ...active, id: 8, metric, target: 0.55, baseline: 0.4, picked_by: 'player', progress: { streak: 0, matches_left: 3 } }
        return { ok: true }
      },
    }, () => NOW)
    await s.load()
    // Not the habit costing the most rounds locally: the server's pick wins, with its run.
    expect(s.result.value.focus).toMatchObject({ by: 'auto', streak: 2, matchesLeft: 1, locked: false })
    expect(s.result.value.focus?.habit.metric).toBe('opening_death_rate')

    expect(await s.choose('traded_death_rate')).toBe(true)
    expect(sent).toEqual(['traded_death_rate'])
    expect(s.result.value.focus).toMatchObject({ by: 'player', matchesLeft: 3 })
    expect(s.result.value.focus?.habit.metric).toBe('traded_death_rate')
    // Untraded deaths is the habit: the server's traded target 0.55 is 45% untraded.
    expect(s.result.value.focus?.target).toBe(0.45)
  })

  it('a focus set by the roster coach cannot be changed here', async () => {
    const s = createActiveFocusState({
      ...api(),
      getFocus: async () => ({ success: true, focus: null, history, notes_usage: { used: 0, limit: 0 },
        active: { id: 9, metric: 'zero_damage_round_rate', target: 0.08, baseline: 0.1, started_at: new Date(NOW - 86_400_000).toISOString(),
          status: 'active', picked_by: 'coach', coach: { id: 1, name: 'Sam' }, locked: true } }) as unknown as FocusResponse,
      addFocus: async () => { throw new Error('never called') },
    }, () => NOW)
    await s.load()
    expect(s.result.value.focus).toMatchObject({ by: 'coach', locked: true, coachName: 'Sam' })
    expect(await s.choose('traded_death_rate')).toBe(false)
  })

  it('shows no focus while signed out or offline, and never throws', async () => {
    const s = createActiveFocusState({ getFocus: async () => null }, () => NOW)
    await s.load()
    expect(s.result.value.focus).toBeNull()
    expect(s.ready.value).toBe(true)
  })
})

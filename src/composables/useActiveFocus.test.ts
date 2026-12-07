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
    expect(s.choose('opening_death_rate')).toBe(true)
    expect(s.result.value.focus?.habit.metric).toBe('opening_death_rate')
    expect(s.result.value.focus?.by).toBe('player')
    expect(s.choose('unknown_metric')).toBe(false)
  })

  it('shows no focus while signed out or offline, and never throws', async () => {
    const s = createActiveFocusState({ getFocus: async () => null }, () => NOW)
    await s.load()
    expect(s.result.value.focus).toBeNull()
    expect(s.ready.value).toBe(true)
  })
})

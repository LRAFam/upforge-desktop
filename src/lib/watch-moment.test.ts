import { describe, expect, it } from 'vitest'
import type { FocusMoment } from '../../electron/main/ipc/focus-moments-ipc'
import type { MapInsightsPoint } from '../../electron/main/ipc/map-insights-ipc'
import type { RoundCell } from '../components/v3/coach-flow/coach-visuals'
import type { CompactReplay, ReplayKill, ReplayRound } from './replay-viewer'
import { focusMoment, mapDeathMoment, replayKillMoment, roundMoment } from './watch-moment'

const point = { kind: 'death', match_id: 'm', round: 7, round_t_ms: 72_000, enemy_agent: 'Sova' } as Partial<MapInsightsPoint> as MapInsightsPoint

describe('which moment a screen asks for', () => {
  it('Your map: a death with its match and round', () => {
    expect(mapDeathMoment(point)).toEqual({ game: 'valorant', matchId: 'm', round: 7, t: 72_000, kind: 'death', title: 'Round 7 · killed by Sova' })
    expect(mapDeathMoment({ ...point, round: null })).toBeNull()
    expect(mapDeathMoment({ ...point, kind: 'kill' })).toBeNull()
  })
  it('focus rounds: names a death only when the habit is about deaths', () => {
    const m = { matchId: 'm', round: 3, roundTms: 9_000, kind: 'opening_death', label: 'Died first' } as FocusMoment
    expect(focusMoment(m)).toMatchObject({ kind: 'death', t: 9_000, title: 'Round 3 · Died first' })
    expect(focusMoment({ ...m, kind: 'clutch' }).kind).toBeNull()
  })
  it('a kill in the 2D replay: into its round, and whether it was yours', () => {
    const c = { players: [{ puuid: 'me', agent: 'Jett' }, { puuid: 'x', agent: 'Sova' }, { puuid: 'y', agent: 'Sage' }] } as CompactReplay
    const r = { n: 7, start_ms: 200_000 } as ReplayRound
    const kill = (killer: string | null, victim: string) => ({ t: 272_000, killer, victim }) as ReplayKill
    expect(replayKillMoment('m', c, r, kill('x', 'me'), 'me')).toEqual({ game: 'valorant', matchId: 'm', round: 7, t: 72_000, kind: 'death', title: 'Round 7 · Sova killed you' })
    expect(replayKillMoment('m', c, r, kill('me', 'x'), 'me')).toMatchObject({ kind: 'kill', title: 'Round 7 · You killed Sova' })
    expect(replayKillMoment('m', c, r, kill('x', 'y'), 'me')).toMatchObject({ kind: null, title: 'Round 7 · Sova killed Sage' })
    expect(replayKillMoment('m', c, r, kill(null, 'me'), 'me')).toMatchObject({ kind: 'death', title: 'Round 7 · You died' })
    expect(replayKillMoment('m', c, { ...r, start_ms: null }, kill('x', 'me'), 'me')).toBeNull()
  })
  it('report rounds: your death, else your first kill, else the first fight', () => {
    const cell = { round: 4, kills: 2, deaths: 1 } as RoundCell
    expect(roundMoment('m', cell)).toMatchObject({ kind: 'death', title: 'Round 4 · your death' })
    expect(roundMoment('m', { ...cell, deaths: 0 })).toMatchObject({ kind: 'kill' })
    expect(roundMoment('m', { ...cell, deaths: 0, kills: 0 })).toMatchObject({ kind: null, title: 'Round 4 · the first fight' })
  })
})

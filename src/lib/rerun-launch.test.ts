import { afterEach, describe, expect, it, vi } from 'vitest'

const launched: Record<string, unknown>[] = []
vi.mock('./trainer-launch', () => ({ launchTrainer: async (req: Record<string, unknown>) => { launched.push(req); return { ok: true } } }))

import { REMATCH_UPDATE_MESSAGE, canRematch, rematchPeeks } from './rerun-launch'
import { rerunMomentsCapability } from './trainer-capabilities'

const moment = (id: number) => ({ schema: 2, duel_id: id, distance_m: 12.4, angle_off_deg: 14, enemy_height_m: 0,
  peek: { style: 'swing', visible_ms_before_kill: 450, enemy_speed: 540 }, player: { speed: 0, was_moving: false }, summary: null,
  enemy_path: [[-375, 12, 7, 0], [-250, 12, 6, 0], [-125, 12, 4, 0], [0, 12, 3, 0], [500, 12, 3, 0]] })

afterEach(() => { vi.unstubAllGlobals(); launched.length = 0 })

describe('rematch the peeks that beat you', () => {
  it('needs a trainer pin with sessions and real paths', () => {
    expect(rerunMomentsCapability({})).toBe(false)
    expect(rerunMomentsCapability({ capabilities: { rerun_moments_v1: true } })).toBe(true)
    expect(canRematch({ capabilities: {} })).toBe(false)
    expect(canRematch({ capabilities: { rerun_moments_v1: true } })).toBe(true)
  })

  it('launches one rerun_this_death run with every death as a moment', async () => {
    const { parseRerunSpec } = await import('./rerun-pack')
    const specs = [moment(7), moment(6)].map(m => parseRerunSpec(m)!)
    vi.stubGlobal('window', { api: { insights: { rematch: async () => ({ ok: true, specs }) } } })
    expect(await rematchPeeks()).toEqual({ ok: true, deaths: 2 })
    expect(launched).toHaveLength(1)
    const req = launched[0] as { scenario: string; duration_seconds: number; angle_pack: { id: string; moments: { rerun: { reps: number; enemy_path?: unknown } }[] } }
    expect(req.scenario).toBe('rerun_this_death')
    expect(req.duration_seconds).toBeLessThanOrEqual(600)
    expect(req.angle_pack.id).toBe('rematch_7_6')
    expect(req.angle_pack.moments.map(m => m.rerun.reps)).toEqual([3, 3])
    expect(req.angle_pack.moments[0].rerun.enemy_path).toBeTruthy()
  })

  it('says why when there is nothing to play', async () => {
    vi.stubGlobal('window', { api: { insights: {} } })
    expect(await rematchPeeks()).toEqual({ ok: false, error: REMATCH_UPDATE_MESSAGE })
    vi.stubGlobal('window', { api: { insights: { rematch: async () => ({ ok: false, error: 'none' }) } } })
    expect(await rematchPeeks()).toEqual({ ok: false, error: 'none' })
    expect(launched).toHaveLength(0)
  })
})

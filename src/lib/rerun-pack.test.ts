import { describe, expect, it } from 'vitest'
import {
  COVER_DEPTH, CORNER_CLEARANCE_M, DEFAULT_REACTION_MS, MAX_PATH_MS, MAX_PATH_POINTS, REMATCH_MAX, REMATCH_TRIES, fitRealPath,
  normaliseDeg, parseRerunSpec, rematchPackFromSpecs, rerunLabel, rerunPackFromSpec, type RerunSpec,
} from './rerun-pack'

/** Made-up spec in the contract's shape (no real match or player). */
const SPEC_BODY = {
  schema: 1, duel_id: 123, match_id: 'fixture-match-1', round: 14, map: 'Ascent', callout: 'B Main',
  weapon: { player: 'Vandal', enemy: 'Phantom' },
  enemy_agent: 'Sova',
  distance_m: 18.4,
  angle_off_deg: 40,
  enemy_height_m: 0,
  peek: { style: 'swing', visible_ms_before_kill: 900, enemy_speed: 540 },
  player: { speed: 540, was_moving: true },
  summary: 'Your Round 14 death on Ascent: Sova at 18 m, 40° to your right, swung after you\'d looked away.',
}

const spec = (over: Partial<Omit<RerunSpec, 'peek'>> & { peek?: Partial<RerunSpec['peek']> } = {}): RerunSpec => {
  const base = parseRerunSpec(SPEC_BODY)!
  return { ...base, ...over, peek: { ...base.peek, ...(over.peek ?? {}) } }
}

type V = [number, number, number]
const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const len = (a: V) => Math.hypot(a[0], a[1], a[2])
/** Signed bearing of a floor point from the origin, degrees, + = right of -Z. */
const bearing = (p: V) => (Math.atan2(p[0], -p[2]) * 180) / Math.PI

/** Lateral offset (across the line origin → e) of the point where the ray origin → p crosses depth `depth`. */
function lateralAtDepth(p: V, e: V, side: 'left' | 'right', depth: number): number {
  const u: V = [e[0] / Math.hypot(e[0], e[2]), 0, e[2] / Math.hypot(e[0], e[2])]
  const sign = side === 'right' ? 1 : -1
  const n: V = [-u[2] * sign, 0, u[0] * sign]
  const along = p[0] * u[0] + p[2] * u[2]
  const across = p[0] * n[0] + p[2] * n[2]
  return (across * depth) / along
}

describe('parseRerunSpec', () => {
  it('reads the contract shape, bare or under data', () => {
    for (const body of [SPEC_BODY, { data: SPEC_BODY }]) {
      const s = parseRerunSpec(body)!
      expect(s.duel_id).toBe(123)
      expect(s.peek.style).toBe('swing')
      expect(s.weapon.player).toBe('Vandal')
      expect(s.angle_off_deg).toBe(40)
    }
  })

  it('refuses a body it cannot rerun', () => {
    expect(parseRerunSpec(null)).toBeNull()
    expect(parseRerunSpec({ ...SPEC_BODY, duel_id: 'x' })).toBeNull()
    expect(parseRerunSpec({ ...SPEC_BODY, duel_id: 0 })).toBeNull()
    expect(parseRerunSpec({ ...SPEC_BODY, distance_m: -1 })).toBeNull()
    expect(parseRerunSpec({ ...SPEC_BODY, angle_off_deg: null })).toBeNull()
  })

  it('reads the nullable fields: unknown style plays as a swing, no height is level, no weapon is blank', () => {
    const s = parseRerunSpec({ ...SPEC_BODY, callout: null, enemy_height_m: null, weapon: { player: null, enemy: 'Phantom' }, peek: { style: null, visible_ms_before_kill: 0, enemy_speed: 0 } })!
    expect(s.peek.style).toBe('swing')
    expect(s.enemy_height_m).toBe(0)
    const pack = rerunPackFromSpec(s)
    expect(pack.label).toBe('Round 14')
    expect(pack.rerun.weapon).toBe('')
    expect(pack.rerun.enemy_reaction_ms).toBe(200) // one-shot kill: the fastest reaction, not the default
    expect(parseRerunSpec({ ...SPEC_BODY, peek: { style: 'jiggle' } })!.peek.style).toBe('swing')
  })
})

describe('rerunPackFromSpec', () => {
  it('builds a one-angle pack with the rerun block the trainer reads', () => {
    const pack = rerunPackFromSpec(spec())
    expect(pack.id).toBe('rerun_123')
    expect(pack.label).toBe('Round 14 · B Main')
    expect(pack.player_start).toEqual([0, 0, 0])
    expect(pack.angles).toHaveLength(1)
    expect(pack.angles[0].id).toBe('the_duel')
    expect(pack.rerun).toMatchObject({ reps: 10, peek_style: 'swing', weapon: 'Vandal', enemy_reaction_ms: 900 })
    expect(pack.rerun.summary).toContain('Round 14')
    expect(JSON.stringify(pack)).not.toMatch(/fixture-match|Ascent"|"map"/) // copies the duel, not the map or the match
  })

  it('sign checks: + angle is to your right, - to your left, 0 straight ahead, 180 behind', () => {
    const right = rerunPackFromSpec(spec({ angle_off_deg: 40 }))
    expect(right.angles[0].enemy[0]).toBeGreaterThan(0)
    expect(right.angles[0].enemy[2]).toBeLessThan(0)
    expect(right.angles[0].side).toBe('right')
    expect(bearing(right.angles[0].enemy)).toBeCloseTo(40, 1)

    const left = rerunPackFromSpec(spec({ angle_off_deg: -40 }))
    expect(left.angles[0].enemy[0]).toBeLessThan(0)
    expect(left.angles[0].side).toBe('left')
    expect(bearing(left.angles[0].enemy)).toBeCloseTo(-40, 1)

    const ahead = rerunPackFromSpec(spec({ angle_off_deg: 0 }))
    expect(ahead.angles[0].enemy[0]).toBeCloseTo(0, 3)
    expect(ahead.angles[0].enemy[2]).toBeCloseTo(-18.4, 2)

    const behind = rerunPackFromSpec(spec({ angle_off_deg: 180 }))
    expect(behind.angles[0].enemy[2]).toBeGreaterThan(0)
    expect(rerunPackFromSpec(spec({ angle_off_deg: 400 })).angles[0].enemy).toEqual(right.angles[0].enemy)
  })

  it('keeps the distance (clamped to the trainer limits)', () => {
    expect(len(rerunPackFromSpec(spec({ distance_m: 18.4 })).angles[0].enemy)).toBeCloseTo(18.4, 2)
    expect(len(rerunPackFromSpec(spec({ distance_m: 0.5 })).angles[0].enemy)).toBeCloseTo(3, 2)
    expect(len(rerunPackFromSpec(spec({ distance_m: 90 })).angles[0].enemy)).toBeCloseTo(35, 2)
  })

  it('height: an enemy above you stands on a ledge; below you, you stand on one', () => {
    const above = rerunPackFromSpec(spec({ enemy_height_m: 2.5 }))
    expect(above.angles[0].enemy[1]).toBe(2.5)
    expect(above.angles[0].stand[1]).toBe(0)
    const below = rerunPackFromSpec(spec({ enemy_height_m: -2 }))
    expect(below.angles[0].enemy[1]).toBe(0)
    expect(below.angles[0].stand[1]).toBe(2)
    expect(below.rerun.player_from[1]).toBe(2)
    expect(rerunPackFromSpec(spec({ enemy_height_m: 40 })).angles[0].enemy[1]).toBe(6)
  })

  it('swing / shoulder: the enemy starts behind the wall on its side and moves toward your crosshair', () => {
    for (const [angle, side] of [[40, 'right'], [-40, 'left'], [120, 'right'], [-5, 'left']] as const) {
      for (const style of ['swing', 'shoulder'] as const) {
        const pack = rerunPackFromSpec(spec({ angle_off_deg: angle, peek: { style } }))
        const a = pack.angles[0]
        const from = pack.rerun.enemy_from!
        expect(a.side).toBe(side)
        // Starts further from where you were looking than where it ends up.
        expect(Math.abs(bearing(from))).toBeGreaterThan(Math.abs(bearing(a.enemy)) - 1e-6)
        const depth = COVER_DEPTH * len(a.enemy)
        const corner = CORNER_CLEARANCE_M * COVER_DEPTH
        // Hidden start: even its near edge (body radius 0.25) crosses the wall's depth beyond the corner.
        expect(lateralAtDepth(from, a.enemy, side, depth) - 0.25 * COVER_DEPTH).toBeGreaterThan(corner)
        // End point: its far edge crosses inside the corner, so it is fully in view.
        expect(0.25 * COVER_DEPTH).toBeLessThan(corner)
        expect(len(sub(a.cover_edge, [a.enemy[0] * COVER_DEPTH, 0, a.enemy[2] * COVER_DEPTH]))).toBeCloseTo(corner, 2)
        expect(pack.rerun.peek_ms).toBeGreaterThanOrEqual(150)
      }
    }
    expect(rerunPackFromSpec(spec({ peek: { style: 'shoulder' } })).rerun.peek_ms)
      .toBeLessThan(rerunPackFromSpec(spec({ peek: { style: 'swing' } })).rerun.peek_ms)
  })

  it('hold: the enemy stands still and you walk in from behind the wall', () => {
    const pack = rerunPackFromSpec(spec({ peek: { style: 'hold', enemy_speed: 10 } }))
    const a = pack.angles[0]
    expect(pack.rerun.enemy_from).toBeNull()
    expect(a.approach).toEqual(pack.rerun.player_from)
    const depth = COVER_DEPTH * len(a.enemy)
    // The line from your start to the enemy crosses the wall (beyond the corner, inside its length).
    const across = 3 * (1 - COVER_DEPTH)
    expect(across).toBeGreaterThan(CORNER_CLEARANCE_M * COVER_DEPTH + 0.25)
    expect(across).toBeLessThan(CORNER_CLEARANCE_M * COVER_DEPTH + a.cover_length_m)
    expect(depth).toBeGreaterThan(2)
  })

  it('timing: the enemy shoots after the time it was in view in the real round, kept sane', () => {
    expect(rerunPackFromSpec(spec({ peek: { visible_ms_before_kill: 900 } })).rerun.enemy_reaction_ms).toBe(900)
    expect(rerunPackFromSpec(spec({ peek: { visible_ms_before_kill: 40 } })).rerun.enemy_reaction_ms).toBe(200)
    expect(rerunPackFromSpec(spec({ peek: { visible_ms_before_kill: 9000 } })).rerun.enemy_reaction_ms).toBe(1500)
    expect(rerunPackFromSpec(spec({ peek: { visible_ms_before_kill: null } })).rerun.enemy_reaction_ms).toBe(DEFAULT_REACTION_MS)
  })

  it('labels and angles', () => {
    expect(rerunLabel({ round: null, callout: null })).toBe('Your death')
    expect(rerunLabel({ round: 3, callout: null })).toBe('Round 3')
    expect(normaliseDeg(-190)).toBe(170)
    expect(normaliseDeg(540)).toBe(180)
    const noSummary = rerunPackFromSpec(spec({ summary: null, angle_off_deg: -25 }))
    expect(noSummary.rerun.summary).toBe('Sova at 18 m, 25° to your left, swung out.')
  })
})

describe('the real rerun spec (ids replaced)', () => {
  it('turns into a pack the trainer can play', async () => {
    const { RERUN_SPEC_BODY } = await import('./__fixtures__/rerun-spec')
    const s = parseRerunSpec(RERUN_SPEC_BODY)!
    expect(s).not.toBeNull()
    const pack = rerunPackFromSpec(s)
    const a = pack.angles[0]
    expect(pack.id).toBe('rerun_123')
    expect(pack.label).toBe('Round 10 · B Tower')
    // -42° = to your left; 46 m is past the trainer's 35 m limit, so it is played at 35 m.
    expect(a.side).toBe('left')
    expect(a.enemy[0]).toBeLessThan(0)
    expect(bearing(a.enemy)).toBeCloseTo(-42, 1)
    expect(Math.hypot(a.enemy[0], a.enemy[2])).toBeCloseTo(35, 2)
    // The enemy was 2.5 m below you: you stand on a ledge, it stays on the floor.
    expect(a.stand[1]).toBe(2.5)
    expect(a.enemy[1]).toBe(0)
    expect(pack.rerun).toMatchObject({ peek_style: 'swing', enemy_reaction_ms: 351, weapon: 'Vandal', reps: 10 })
    expect(pack.rerun.summary).toContain('42° to your left')
    expect(JSON.stringify(pack)).not.toContain('fixture-match')
  })
})

// ── Real enemy path (spec schema 2) and the rematch session ────────────────────────────────────────

/** Made-up path: 12 m ahead, behind cover 7 m to the right, swings to 3 m right in the last 600 ms before contact. */
const swingRows = (): [number, number, number, number][] => {
  const rows: [number, number, number, number][] = []
  for (let t = -1500; t <= 500; t += 125) rows.push([t, 12, 7 + (3 - 7) * Math.min(1, Math.max(0, (t + 600) / 600)), 0])
  return rows
}
const pathSpec = (rows = swingRows(), over: Partial<RerunSpec> = {}) =>
  spec({ schema: 2, distance_m: 12.4, angle_off_deg: 14, enemy_path: rows, ...over })

describe('real enemy path', () => {
  it('parses a path and refuses a broken one', () => {
    expect(parseRerunSpec({ ...SPEC_BODY, schema: 2, enemy_path: swingRows() })?.enemy_path).toHaveLength(17)
    expect(parseRerunSpec({ ...SPEC_BODY, enemy_path: [[0, 1, 2]] })?.enemy_path).toBeNull()
    expect(parseRerunSpec({ ...SPEC_BODY, enemy_path: [[0, 1, 2, 0], [0, 1, 2, 0]] })?.enemy_path).toBeNull()   // time must go up
    expect(parseRerunSpec(SPEC_BODY)?.enemy_path).toBeNull()                                                     // schema 1
  })

  it('places the wall so the path starts hidden and the enemy fights from where it really was', () => {
    const fit = fitRealPath(pathSpec())!
    expect(fit).not.toBeNull()
    expect(fit.enemy).toEqual([3, 0, -12])                      // 12 m ahead, 3 m right at first contact
    expect(fit.n[0]).toBeGreaterThan(0.9)                       // it came from the right
    expect(fit.keys[0][0]).toBe(0)
    // Starts at the last row still behind the corner (−125 ms, 3.8 m right: the corner hides it until it is almost
    // where it fought), then moves at its real speed, to the kill.
    expect(fit.keys[0].slice(1)).toEqual([3.833, 0, -12])
    expect(fit.keys[fit.keys.length - 1]).toEqual([625, 3, 0, -12])
    const pack = rerunPackFromSpec(pathSpec())
    expect(pack.rerun.enemy_path).toEqual(fit.keys)
    expect(pack.rerun.enemy_from).toEqual([3.833, 0, -12])
    expect(pack.angles[0].enemy).toEqual([3, 0, -12])
    expect(pack.angles[0].cover_dir).toEqual(fit.n)
    // The start's sight line crosses the wall's depth on the wall, past the corner.
    const a = pack.angles[0]
    const depth = COVER_DEPTH * 12.369
    for (const p of [[3.833, 0, -12]] as V[]) {
      expect(lateralAtDepth(p, a.enemy as V, 'right', depth)).toBeGreaterThan(CORNER_CLEARANCE_M * COVER_DEPTH)
      expect(lateralAtDepth(p, a.enemy as V, 'right', depth)).toBeLessThan(CORNER_CLEARANCE_M * COVER_DEPTH + a.cover_length_m)
    }
  })

  it('follows the side the enemy really came from, not the default', () => {
    const rows = swingRows().map(([t, f, r, u]) => [t, f, -r, u] as [number, number, number, number])
    const fit = fitRealPath(pathSpec(rows, { angle_off_deg: -14 }))!
    expect(fit.enemy).toEqual([-3, 0, -12])
    expect(fit.n[0]).toBeLessThan(-0.9)
  })

  it('keeps a jiggle after the first time it came out', () => {
    const rows: [number, number, number, number][] = []
    const r = (t: number) => (t < -1000 ? 6.5 : t < -625 ? 3 : t < -250 ? 6.5 : 3)
    for (let t = -1500; t <= 500; t += 125) rows.push([t, 15, r(t), 0])
    const fit = fitRealPath(pathSpec(rows, { distance_m: 15.3 }))!
    const xs = fit.keys.map(k => k[1])
    expect(xs[0]).toBe(6.5)
    expect(xs).toContain(3)
    expect(xs.indexOf(6.5, xs.indexOf(3))).toBeGreaterThan(0)   // out, back behind the wall, out again
  })

  it('falls back to the straight swing when the path cannot be played fairly', () => {
    const standing = swingRows().map(([t]) => [t, 12, 3, 0] as [number, number, number, number])
    expect(fitRealPath(pathSpec(standing))).toBeNull()                                         // never moved across: not a peek
    const far = swingRows().map(([t, f, r, u]) => [t, f * 4, r, u] as [number, number, number, number])
    expect(fitRealPath(pathSpec(far))).toBeNull()                                               // 48 m: past the trainer's range
    // only ever in the open: in front of where any wall could stand, then straight on the line to you
    const inOpen = swingRows().map(([t]) => (t === -1500 ? [t, 4, 3.6, 0] : [t, 12, 3, 0]) as [number, number, number, number])
    expect(fitRealPath(pathSpec(inOpen))).toBeNull()
    expect(fitRealPath(pathSpec(swingRows(), { peek: { style: 'hold', visible_ms_before_kill: 900, enemy_speed: 0 } }))).toBeNull()
    expect(fitRealPath(spec())).toBeNull()                                                      // schema 1: no path
    const pack = rerunPackFromSpec(pathSpec(standing))
    expect(pack.rerun.enemy_path).toBeUndefined()
    expect(pack).toEqual(rerunPackFromSpec({ ...pathSpec(standing), enemy_path: null }))
  })

  it('keeps every path point inside the trainer pack limits', () => {
    const pack = rerunPackFromSpec(pathSpec())
    const path = pack.rerun.enemy_path!
    expect(path.length).toBeLessThanOrEqual(MAX_PATH_POINTS)
    expect(path[path.length - 1][0]).toBeLessThanOrEqual(MAX_PATH_MS)
    expect(path.every(p => Math.hypot(p[1], p[3]) < 45)).toBe(true)
    expect(pack.rerun.peek_ms).toBeGreaterThanOrEqual(100)
  })
})

describe('rematchPackFromSpecs', () => {
  it('one session pack: the first death at the top level, every death in moments, 3 tries each', () => {
    const specs = [pathSpec(swingRows(), { duel_id: 11 }), pathSpec(swingRows(), { duel_id: 12 }), spec({ duel_id: 13 })]
    const pack = rematchPackFromSpecs(specs)!
    expect(pack.id).toBe('rematch_11_12_13')
    expect(pack.label).toBe('Rematch · 3 deaths')
    expect(pack.moments.map(m => m.id)).toEqual(['rerun_11', 'rerun_12', 'rerun_13'])
    expect(pack.moments.every(m => m.rerun.reps === REMATCH_TRIES)).toBe(true)
    expect(pack.angles).toEqual(pack.moments[0].angles)          // an older trainer plays the first death
    expect(pack.moments[2].rerun.enemy_path).toBeUndefined()      // no path: that death plays the straight swing
    expect(rematchPackFromSpecs([])).toBeNull()
    expect(rematchPackFromSpecs(Array.from({ length: 8 }, (_, i) => pathSpec(swingRows(), { duel_id: i + 1 })))!.moments).toHaveLength(REMATCH_MAX)
  })
})

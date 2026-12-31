/**
 * "Rerun this death": the API's rerun spec (GET /api/valorant/insights/rerun?duel_id=) → the angle pack the
 * aim trainer plays (drill `rerun_this_death`, trainer docs/drills/rerun_this_death.md). Pure, no Electron.
 *
 * All of the geometry lives here, so the trainer stays a dumb player of packs. We copy the duel (distance,
 * where the enemy showed up relative to where you were looking, height, peek style, how long it was in view
 * before it killed you), never the map: the pack is one generic wall, a floor and at most a plain ledge.
 *
 * Trainer space: metres, x right, y up, -Z forward. You stand at the origin looking -Z (where you were looking
 * when you died). `angle_off_deg` is + to the right, so +40 puts the enemy 40° to your right (x > 0).
 *
 *            enemy E ───── hidden start H (swing / shoulder: E + n·W)
 *                ╲          ┃
 *                 ╲  ┏━━━━━━┛  the wall: from corner C along n, thickness toward E
 *                  ╲ C
 *                   ╲
 *                    you (origin, looking -Z)   hold: you start at A = n·HOLD_OFFSET_M and glide to the origin
 *
 * u = unit floor vector you → E; n = the side the enemy comes from (perpendicular to u, away from where you were
 * looking, so it swings toward your crosshair). C sits at COVER_DEPTH of the way to E, CORNER_CLEARANCE_M × depth
 * off the line, so E is fully in view from you and H (and, for a hold, E from A) is behind the wall.
 *
 * Real path (spec schema 2, `enemy_path`): the enemy's real movement from the replay, in your own frame. When it
 * fits the grey box fairly (fitRealPath: hidden behind the wall before it came out, never through the wall, the
 * real distance inside the trainer's range), the pack sends it as `rerun.enemy_path` and the bot moves exactly
 * that way; n is then the side the enemy really came from. Otherwise the straight swing above plays, as before.
 */

export type PeekStyle = 'swing' | 'shoulder' | 'hold'

/** The API's rerun spec (schema 1). Parsed by parseRerunSpec; never trusted raw. */
/** Distance, angle, height and speeds are read at first contact (the fight's first shot or hit), not at the kill. */
export interface RerunSpec {
  schema: number
  duel_id: number
  round: number | null
  map: string | null
  callout: string | null
  weapon: { player: string | null; enemy: string | null }
  enemy_agent: string | null
  distance_m: number
  /** Where the enemy appeared relative to where you were looking; + = right. */
  angle_off_deg: number
  /** Enemy z − your z, metres (null from older replays: read as level). */
  enemy_height_m: number
  peek: { style: PeekStyle; visible_ms_before_kill: number | null; enemy_speed: number | null }
  player: { speed: number | null; was_moving: boolean }
  summary: string | null
  /** Schema 2: the enemy's real movement, rows [t_ms from first contact, forward_m, right_m, up_m]; null = none. */
  enemy_path: PathRow[] | null
}

/** [t_ms (0 = first contact), forward_m, right_m, up_m] in your frame at first contact. */
export type PathRow = [number, number, number, number]

type Vec3 = [number, number, number]

export interface RerunAngle {
  id: 'the_duel'
  approach: Vec3
  stand: Vec3
  cover_edge: Vec3
  cover_dir: Vec3
  cover_length_m: number
  cover_thickness_m: number
  enemy: Vec3
  head_offset_m: number
  side: 'left' | 'right'
}

export interface RerunBlock {
  reps: number
  peek_style: PeekStyle
  enemy_reaction_ms: number
  enemy_from: Vec3 | null
  peek_ms: number
  player_from: Vec3
  glide_mps: number
  weapon: string
  summary: string
  /** The real enemy path in trainer space, [ms from 0, x, y, z]; only when it fits (fitRealPath). */
  enemy_path?: [number, number, number, number][]
}

/** The trainer's angle pack with one angle and a `rerun` block (trainer scripts/RerunPack.gd checks it). */
export interface RerunAnglePack {
  id: string
  label: string
  player_start: Vec3
  angles: [RerunAngle]
  rerun: RerunBlock
}

/** "Rematch: the peeks that beat you": the first death at the top level (an older trainer plays that one) + all. */
export interface RematchPack extends RerunAnglePack {
  moments: RerunAnglePack[]
}

export const RERUN_REPS = 10
/** Enemy distance kept inside the trainer's angle-pack limits (2–40 m). */
export const DISTANCE_RANGE_M = [3, 35] as const
/** Height difference kept to what a plain ledge can show. */
export const MAX_HEIGHT_M = 6
/** The wall's corner sits this far along the line from you to the enemy. */
export const COVER_DEPTH = 0.75
/** Corner offset from the line you → enemy, per unit of COVER_DEPTH: clears the enemy's body (radius 0.22 m). */
export const CORNER_CLEARANCE_M = 0.35
/** How far the enemy moves out from behind the wall. */
export const PEEK_WIDTH_M: Record<Exclude<PeekStyle, 'hold'>, number> = { swing: 1.8, shoulder: 0.9 }
/** Hold: you start this far to the enemy's side of the line and walk into its view. */
export const HOLD_OFFSET_M = 3
export const COVER_THICKNESS_M = 0.5
/** The enemy shoots this long after it sees you: the time it was in view before it killed you, kept sane. */
export const REACTION_RANGE_MS = [200, 1500] as const
export const DEFAULT_REACTION_MS = 600
/** Valorant run speed (m/s); the trainer caps every enemy move at it too. */
export const RUN_MPS = 5.4
export const DEFAULT_GLIDE_MPS = 4
/** Replay speeds are game units per second; 100 units = 1 m. */
const UNITS_PER_M = 100
/** Real path: the enemy must have moved at least this far across your line of sight to count as a peek. */
export const MIN_PATH_LATERAL_M = 0.5
/** Real path: a body (radius 0.22 m) plus margin, kept clear of the wall and of the corner's sight line. */
export const PATH_BODY_MARGIN_M = 0.35
export const MAX_COVER_LENGTH_M = 15
/** The trainer's limits for a path (scripts/RerunPack.gd). */
export const MAX_PATH_POINTS = 80
export const MAX_PATH_MS = 6000
/** A rematch session: deaths and tries per death. */
export const REMATCH_MAX = 5
export const REMATCH_TRIES = 3

/** Focus habits whose practice step reruns their own replay deaths (`?focus=` on the rematch endpoint). */
export const FOCUS_RERUN_METRICS = ['opening_death_rate', 'zero_damage_round_rate', 'traded_death_rate'] as const
export type FocusRerunMetric = typeof FOCUS_RERUN_METRICS[number]
export function isFocusRerunMetric(v: unknown): v is FocusRerunMetric {
  return typeof v === 'string' && (FOCUS_RERUN_METRICS as readonly string[]).includes(v)
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0 // + 0 turns -0 into 0
const vec = (x: number, y: number, z: number): Vec3 => [r3(x), r3(y), r3(z)]

const rec = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {})
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const str = (v: unknown, max = 200): string | null => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null)
const STYLES: readonly PeekStyle[] = ['swing', 'shoulder', 'hold']

/** The wire body (bare or under `data`) → a spec, or null when it is not a usable rerun spec. */
export function parseRerunSpec(body: unknown): RerunSpec | null {
  const b = rec(rec(body).data ?? body)
  const duelId = num(b.duel_id)
  const distance = num(b.distance_m)
  const angle = num(b.angle_off_deg)
  const peek = rec(b.peek)
  // peek.style may be null (the API could not tell): play it as a swing, the most common real peek (67 %).
  const style: PeekStyle = STYLES.includes(peek.style as PeekStyle) ? peek.style as PeekStyle : 'swing'
  if (duelId == null || !Number.isInteger(duelId) || duelId <= 0 || distance == null || distance <= 0 || angle == null) return null
  const weapon = rec(b.weapon)
  const player = rec(b.player)
  const round = num(b.round)
  return {
    schema: num(b.schema) ?? 1,
    duel_id: duelId,
    round: round == null ? null : Math.round(round),
    map: str(b.map, 60),
    callout: str(b.callout, 60),
    weapon: { player: str(weapon.player, 40), enemy: str(weapon.enemy, 40) },
    enemy_agent: str(b.enemy_agent, 40),
    distance_m: distance,
    angle_off_deg: angle,
    enemy_height_m: num(b.enemy_height_m) ?? 0,
    peek: { style, visible_ms_before_kill: num(peek.visible_ms_before_kill), enemy_speed: num(peek.enemy_speed) },
    player: { speed: num(player.speed), was_moving: player.was_moving === true },
    summary: str(b.summary, 240),
    enemy_path: parsePath(b.enemy_path),
  }
}

function parsePath(v: unknown): PathRow[] | null {
  if (!Array.isArray(v) || v.length < 2 || v.length > MAX_PATH_POINTS) return null
  const rows: PathRow[] = []
  for (const row of v) {
    if (!Array.isArray(row) || row.length !== 4 || !row.every(x => typeof x === 'number' && Number.isFinite(x))) return null
    if (rows.length && row[0] <= rows[rows.length - 1][0]) return null
    rows.push([row[0], row[1], row[2], row[3]])
  }
  return rows
}

/** Angle in (-180, 180]. */
export function normaliseDeg(deg: number): number {
  const d = ((deg % 360) + 360) % 360
  return d > 180 ? d - 360 : d
}

/** "Round 14 · B Main"; falls back to what is known. */
export function rerunLabel(spec: Pick<RerunSpec, 'round' | 'callout'>): string {
  return [spec.round != null ? `Round ${spec.round}` : null, spec.callout].filter(Boolean).join(' · ') || 'Your death'
}

/** The intro line: the API's summary, else one built from the numbers. */
export function rerunSummary(spec: RerunSpec): string {
  if (spec.summary) return spec.summary
  const deg = Math.round(Math.abs(normaliseDeg(spec.angle_off_deg)))
  const side = deg === 0 ? 'straight ahead' : `${deg}° to your ${normaliseDeg(spec.angle_off_deg) > 0 ? 'right' : 'left'}`
  const who = spec.enemy_agent ?? 'The enemy'
  return `${who} at ${Math.round(spec.distance_m)} m, ${side}, ${spec.peek.style === 'hold' ? 'holding the angle' : `${spec.peek.style === 'swing' ? 'swung' : 'shoulder-peeked'} out`}.`
}

export interface FittedPath {
  /** Where the enemy is at first contact (the pack's `enemy`), trainer space. */
  enemy: Vec3
  /** The side it came from (unit, floor): the wall runs from the corner this way. */
  n: Vec3
  coverLength: number
  /** [ms from 0, x, y, z]: from the last moment it was hidden before it came out, to the kill. */
  keys: [number, number, number, number][]
}

/**
 * The real path → trainer space, with the one wall placed so the enemy starts hidden behind it, or null when the
 * path cannot be played fairly in a one-wall grey box (then the straight swing plays). Trainer space: x right,
 * -Z forward, so a row [t, forward, right, up] sits at (right, y, -forward).
 */
export function fitRealPath(spec: RerunSpec, enemyY = Math.max(0, clamp(spec.enemy_height_m, -MAX_HEIGHT_M, MAX_HEIGHT_M))): FittedPath | null {
  const rows = spec.enemy_path
  if (!rows || rows.length < 2 || spec.peek.style === 'hold') return null
  const pts = rows.map(([t, f, r]) => ({ t, x: r, z: -f }))
  // Where it was at first contact (t = 0), between the two rows around it; a kill with no shot before it (contact =
  // the kill, after the last 8 Hz row) uses the last row.
  const after = pts.findIndex(p => p.t >= 0)
  if (after === 0) return null
  const k = after < 0 ? pts.length - 1 : after
  const a0 = pts[Math.max(0, k - 1)], a1 = pts[k]
  const w = after < 0 || a1.t === a0.t ? 1 : (0 - a0.t) / (a1.t - a0.t)
  const E = { x: a0.x + (a1.x - a0.x) * w, z: a0.z + (a1.z - a0.z) * w }
  const d = Math.hypot(E.x, E.z)
  if (d < DISTANCE_RANGE_M[0] || d > DISTANCE_RANGE_M[1]) return null
  const u = { x: E.x / d, z: E.z / d }
  const right = { x: -u.z, z: u.x }
  const lateral0 = (pts[0].x - E.x) * right.x + (pts[0].z - E.z) * right.z
  if (Math.abs(lateral0) < MIN_PATH_LATERAL_M) return null
  const sign = lateral0 > 0 ? 1 : -1
  const n = { x: right.x * sign, z: right.z * sign }
  const D = COVER_DEPTH * d
  const corner = CORNER_CLEARANCE_M * COVER_DEPTH
  const along = (p: { x: number; z: number }) => p.x * u.x + p.z * u.z
  const across = (p: { x: number; z: number }) => p.x * n.x + p.z * n.z
  // Hidden: behind the wall's depth, and its near edge's sight line passes the corner on the wall side.
  const hidden = (p: { x: number; z: number }) => {
    const a = along(p)
    return a > D + COVER_THICKNESS_M + PATH_BODY_MARGIN_M && ((across(p) - PATH_BODY_MARGIN_M) * D) / a >= corner + 0.05
  }
  // Start at the last hidden row before it first came out (jiggles after that are kept).
  const firstHidden = pts.findIndex((p, i) => i < k && hidden(p))
  if (firstHidden < 0) return null
  let out = firstHidden
  while (out + 1 < k && hidden(pts[out + 1])) out++
  const kept = pts.slice(out)
  if (kept[kept.length - 1].t - kept[0].t > MAX_PATH_MS) return null
  // The wall reaches past every hidden row's sight line; no row may stand inside it.
  let reach = 0
  for (const p of kept) if (hidden(p)) reach = Math.max(reach, ((across(p) + PATH_BODY_MARGIN_M) * D) / along(p))
  const coverLength = Math.max(reach - corner + 1, 2)
  if (coverLength > MAX_COVER_LENGTH_M) return null
  const inWall = (p: { x: number; z: number }) => {
    const a = along(p), c = across(p)
    return a > D - PATH_BODY_MARGIN_M && a < D + COVER_THICKNESS_M + PATH_BODY_MARGIN_M
      && c > corner - PATH_BODY_MARGIN_M && c < corner + coverLength + PATH_BODY_MARGIN_M
  }
  if (kept.some(inWall)) return null
  const start = kept[0]
  if (Math.hypot(start.x - E.x, start.z - E.z) < 0.3) return null
  return {
    enemy: vec(E.x, enemyY, E.z),
    n: vec(n.x, 0, n.z),
    coverLength: r3(coverLength),
    keys: kept.map(p => [Math.round(p.t - start.t), r3(p.x), r3(enemyY), r3(p.z)]),
  }
}

/** The rerun spec → the trainer's angle pack (with the real enemy path when it fits). */
export function rerunPackFromSpec(spec: RerunSpec, reps = RERUN_REPS): RerunAnglePack {
  const pack = syntheticPackFromSpec(spec, reps)
  const fit = fitRealPath(spec)
  if (!fit) return pack
  const angle = pack.angles[0]
  const D = COVER_DEPTH * Math.hypot(fit.enemy[0], fit.enemy[2])
  const ux = fit.enemy[0] / Math.hypot(fit.enemy[0], fit.enemy[2])
  const uz = fit.enemy[2] / Math.hypot(fit.enemy[0], fit.enemy[2])
  const c = CORNER_CLEARANCE_M * COVER_DEPTH
  const first = fit.keys[0]
  const rest = fit.keys[fit.keys.length - 1]
  return {
    ...pack,
    angles: [{
      ...angle,
      cover_edge: vec(ux * D + fit.n[0] * c, 0, uz * D + fit.n[2] * c),
      cover_dir: fit.n,
      cover_length_m: fit.coverLength,
      enemy: fit.enemy,
    }],
    rerun: {
      ...pack.rerun,
      enemy_from: vec(first[1], first[2], first[3]),
      // Kept for an older trainer (it plays the straight move): its real time out to where it fought.
      peek_ms: Math.round(clamp(rest[0] || pack.rerun.peek_ms, 100, 2000)),
      enemy_path: fit.keys,
    },
  }
}

/** Several rerun specs → one session pack ("Rematch: the peeks that beat you"), REMATCH_TRIES tries each. */
export function rematchPackFromSpecs(specs: readonly RerunSpec[], tries = REMATCH_TRIES): RematchPack | null {
  const moments = specs.slice(0, REMATCH_MAX).map(s => rerunPackFromSpec(s, tries))
  if (!moments.length) return null
  return {
    ...moments[0],
    id: `rematch_${specs.slice(0, REMATCH_MAX).map(s => s.duel_id).join('_')}`.slice(0, 120),
    label: `Rematch · ${moments.length} death${moments.length === 1 ? '' : 's'}`,
    moments,
  }
}

function syntheticPackFromSpec(spec: RerunSpec, reps: number): RerunAnglePack {
  const theta = (normaliseDeg(spec.angle_off_deg) * Math.PI) / 180
  const d = clamp(spec.distance_m, DISTANCE_RANGE_M[0], DISTANCE_RANGE_M[1])
  const h = clamp(spec.enemy_height_m, -MAX_HEIGHT_M, MAX_HEIGHT_M)
  // One side stays on the floor: the enemy on a ledge above you, or you on one above it.
  const enemyY = Math.max(0, h)
  const standY = Math.max(0, -h)
  const side: 'left' | 'right' = normaliseDeg(spec.angle_off_deg) < 0 ? 'left' : 'right'
  // u: you → enemy on the floor; right of u is (-u.z, 0, u.x); n points the way the enemy comes from.
  const ux = Math.sin(theta)
  const uz = -Math.cos(theta)
  const sign = side === 'right' ? 1 : -1
  const nx = -uz * sign
  const nz = ux * sign
  const at = (along: number, across: number, y: number): Vec3 => vec(ux * along + nx * across, y, uz * along + nz * across)

  const style = spec.peek.style
  const width = style === 'hold' ? 0 : PEEK_WIDTH_M[style]
  const enemy = at(d, 0, enemyY)
  const enemyFrom = style === 'hold' ? null : at(d, width, enemyY)
  const corner = at(COVER_DEPTH * d, CORNER_CLEARANCE_M * COVER_DEPTH, 0)
  const playerFrom = at(0, HOLD_OFFSET_M, standY)
  const stand = vec(0, standY, 0)

  const enemyMps = spec.peek.enemy_speed != null && spec.peek.enemy_speed > 0 ? spec.peek.enemy_speed / UNITS_PER_M : RUN_MPS
  const peekMs = Math.round(clamp((width / clamp(enemyMps, 1, RUN_MPS)) * 1000, 150, 1500))
  const playerMps = spec.player.was_moving && spec.player.speed != null && spec.player.speed > 0 ? spec.player.speed / UNITS_PER_M : DEFAULT_GLIDE_MPS
  const visible = spec.peek.visible_ms_before_kill
  // Kill − first contact (a lower bound; 0 = a one-shot kill, played as the fastest reaction).
  const reaction = Math.round(visible != null && visible >= 0 ? clamp(visible, REACTION_RANGE_MS[0], REACTION_RANGE_MS[1]) : DEFAULT_REACTION_MS)

  return {
    id: `rerun_${spec.duel_id}`,
    label: rerunLabel(spec),
    player_start: stand,
    angles: [{
      id: 'the_duel',
      approach: playerFrom,
      stand,
      cover_edge: corner,
      cover_dir: vec(nx, 0, nz),
      cover_length_m: r3(width + HOLD_OFFSET_M * (1 - COVER_DEPTH) + 1.5),
      cover_thickness_m: COVER_THICKNESS_M,
      enemy,
      head_offset_m: 0,
      side,
    }],
    rerun: {
      reps,
      peek_style: style,
      enemy_reaction_ms: reaction,
      enemy_from: enemyFrom,
      peek_ms: peekMs,
      player_from: playerFrom,
      glide_mps: r3(clamp(playerMps, 1.5, RUN_MPS)),
      weapon: spec.weapon.player ?? '',
      summary: rerunSummary(spec),
    },
  }
}

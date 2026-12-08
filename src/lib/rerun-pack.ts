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
}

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
}

/** The trainer's angle pack with one angle and a `rerun` block (trainer scripts/RerunPack.gd checks it). */
export interface RerunAnglePack {
  id: string
  label: string
  player_start: Vec3
  angles: [RerunAngle]
  rerun: RerunBlock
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
  }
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

/** The rerun spec → the trainer's angle pack. */
export function rerunPackFromSpec(spec: RerunSpec): RerunAnglePack {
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
      reps: RERUN_REPS,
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

/**
 * Per-round CS2 facts from demo rows, for the coach's round lines. Desktop port of the AI service's
 * services/cs2_round_facts.py (annotate_round, blind_at, flash_hits_from_samples, mark_pistol_rounds)
 * and the per-death trade rule in services/cs2_match_stats_v1.py — same thresholds, same field names,
 * so desktop-VOD and web-demo coaching say the same thing.
 *
 * Everything is measured; anything the demo didn't give stays absent (never 0, never guessed).
 * No buy intent ("eco", "force"): only money and equipment values.
 *
 * `firstShot`: the player's speed at the first shot of each fight, from their position change over the
 * 2 ticks up to the shot (shot_speeds_from_positions / burst_starts / fight_first_shot / shot_fact) —
 * same thresholds: accurate at ≤ 34 % of the weapon's run speed, "moving" only above 115 % of that.
 *
 * Pure: no parser, no electron.
 */
import { CS2_TRADE_AFTER_DEATH_MS } from './spatial/trade-flags'

type Row = Record<string, unknown>

export const OPENING_UTILITY_S = 5.0
/** Less flash than this left at death is not called "blinded". */
export const MIN_BLIND_S = 0.5
export const PISTOL_MAX_EQUIPMENT = 1000
/** Teammates within this many world units (~25 m, the Valorant trade radius) count as nearby. */
export const CS2_ALLY_NEARBY_UNITS = 1000
/** Max run speed (u/s) per weapon (CS2 item data). A shot is accurate at ≤ ACCURATE_FRACTION of it. */
const MAX_SPEED: Record<string, number> = {
  ak47: 215, m4a1: 225, m4a1_silencer: 225, m4a4: 225, famas: 220, galilar: 215, aug: 220,
  sg556: 210, awp: 200, ssg08: 230, g3sg1: 215, scar20: 215, deagle: 230, revolver: 220,
  glock: 240, hkp2000: 240, usp_silencer: 240, p250: 240, fiveseven: 240, tec9: 240,
  cz75a: 240, elite: 240, mac10: 240, mp9: 240, mp7: 220, mp5sd: 235, ump45: 230,
  p90: 230, bizon: 240, nova: 220, xm1014: 215, mag7: 225, sawedoff: 210, negev: 150,
  m249: 195,
}
export const ACCURATE_FRACTION = 0.34
/** "moving" only above 115 % of the accurate speed; in between is "near". */
export const MOVING_MARGIN = 1.15
/** The player's shots in the 2 s before a kill/death belong to that fight. */
export const FIGHT_WINDOW_S = 2.0
/** A shot with no earlier shot inside 0.5 s starts a burst. */
export const BURST_GAP_S = 0.5
/** Faster is a teleport, respawn or bad sample, not a shot to judge. */
export const MAX_PLAUSIBLE_SPEED = 400
/** Speed is the position change over this many ticks up to the shot. */
export const SHOT_LAG_TICKS = 2
const GRENADES = new Set(['flashbang', 'smokegrenade', 'molotov', 'incgrenade', 'hegrenade', 'decoy'])

/** Python's round(): half to even, so desktop and AI thresholds match (225 × 0.34 = 76.5 → 76). */
export function pyRound(x: number, digits = 0): number {
  const f = 10 ** digits
  const v = x * f
  const r = Math.round(v)
  const even = Math.abs(v % 1) === 0.5 && r % 2 !== 0 ? r - 1 : r
  return even / f
}

/** Speed (u/s) under which this weapon's first shot is accurate, or null for non-guns. */
export function cs2AccurateSpeed(weapon: unknown): number | null {
  const top = MAX_SPEED[weaponKey(weapon)]
  return top ? pyRound(top * ACCURATE_FRACTION) : null
}

export const isCs2Gun = (weapon: unknown): boolean => cs2AccurateSpeed(weapon) != null

export interface Cs2ShotSpeed { tick: number; weapon: unknown; speed: number }
export interface Cs2FirstShot { speed: number; accurateSpeed: number; moving: boolean; near: boolean }

/**
 * Horizontal speed at each of the player's gun shots, from the position change over `lag` ticks up
 * to the shot (positions only: demoparser2's velocity is derived between the requested ticks).
 */
export function shotSpeedsFromPositions(
  fires: Row[], positions: Row[], steamId: string, tickRate: number, lag = SHOT_LAG_TICKS,
): Cs2ShotSpeed[] {
  const pos = new Map<string, Row>()
  for (const r of positions) if (r.steamid === steamId) pos.set(String(r.tick), r)
  const out: Cs2ShotSpeed[] = []
  for (const f of fires) {
    const t = num(f, 'tick')
    if (t == null || f.user_steamid !== steamId || !isCs2Gun(f.weapon)) continue
    const now = pos.get(String(Math.trunc(t)))
    const then = pos.get(String(Math.trunc(t) - lag))
    if (!now || !then) continue
    const [x1, y1, x0, y0] = [num(now, 'X'), num(now, 'Y'), num(then, 'X'), num(then, 'Y')]
    if (x1 == null || y1 == null || x0 == null || y0 == null) continue
    const speed = Math.hypot(x1 - x0, y1 - y0) * tickRate / lag
    if (Number.isFinite(speed) && speed <= MAX_PLAUSIBLE_SPEED) {
      out.push({ tick: Math.trunc(t), weapon: f.weapon, speed: pyRound(speed, 1) })
    }
  }
  return out
}

/** The player's gun shots that start a burst, in tick order. */
export function burstStarts(shots: Cs2ShotSpeed[], tickRate: number): Cs2ShotSpeed[] {
  const gap = BURST_GAP_S * tickRate
  const out: Cs2ShotSpeed[] = []
  let last: number | null = null
  const sorted = shots.filter(s => Number.isFinite(s.tick) && isCs2Gun(s.weapon)).sort((a, b) => a.tick - b.tick)
  for (const s of sorted) {
    if (last == null || s.tick - last > gap) out.push(s)
    last = s.tick
  }
  return out
}

/** The last burst start in the 2 s before (and at) a kill/death tick. */
export function fightFirstShot(starts: Cs2ShotSpeed[], tick: number, tickRate: number): Cs2ShotSpeed | null {
  const lo = tick - FIGHT_WINDOW_S * tickRate
  const inside = starts.filter(s => lo <= s.tick && s.tick <= tick && Number.isFinite(s.speed))
  return inside.length ? inside[inside.length - 1]! : null
}

export function shotFact(shot: Cs2ShotSpeed | null): Cs2FirstShot | null {
  if (!shot) return null
  const limit = cs2AccurateSpeed(shot.weapon)
  if (limit == null) return null
  const speed = pyRound(shot.speed)
  // Just over the line costs little accuracy; only clearly faster shots count as moving.
  return { speed, accurateSpeed: limit, moving: speed > limit * MOVING_MARGIN, near: limit < speed && speed <= limit * MOVING_MARGIN }
}

export type Cs2BlindFact = { seconds: number; by?: 'enemy' | 'teammate' | 'self' | 'unknown' }

/**
 * Grenade throws for the round facts. Valve matchmaking demos carry no `grenade_thrown` event:
 * throws appear only as `weapon_fire` rows with a grenade weapon. An empty `grenade_thrown` list
 * alone is "not measured" (null), never "no utility thrown".
 */
export function cs2GrenadeThrowRows(grenadeThrown: Row[] | null, weaponFire: Row[] | null): Row[] | null {
  if (grenadeThrown?.length) return grenadeThrown
  if (Array.isArray(weaponFire)) return weaponFire.filter(r => GRENADES.has(weaponKey(r.weapon)))
  return null
}

/** Facts added to a local-player kill or death (KillEvent keys). */
export interface Cs2EventFacts {
  alive?: string
  afterPlant?: true
  roundTime?: number
  distance?: number
  thruSmoke?: true
  attackerBlind?: true
  assistedFlash?: true
  /** Speed at the first shot of this fight (kills and deaths), when the player fired in the 2 s before. */
  firstShot?: Cs2FirstShot
  /** Deaths only. */
  blind?: Cs2BlindFact
  /** Deaths only: a teammate killed the killer within CS2_TRADE_AFTER_DEATH_MS. */
  traded?: boolean
  /** Deaths only: living teammates (excl. the player) just before the death. */
  alliesAlive?: number
  /** Deaths only: living teammates within CS2_ALLY_NEARBY_UNITS at the death tick. */
  alliesNearby?: number
}

/** Facts added to a roundSummaries entry. */
export interface Cs2RoundSummaryFacts {
  side?: 'CT' | 'T'
  pistolRound?: true
  equipment?: { you: number; team: number; enemy: number }
  money?: { you: number; team: number; enemy: number }
  lastAliveVs?: number
  lastAliveAfterPlant?: true
  openingUtility?: Record<string, number>
  /** Internal (not sent): the player's team number this round and the round winner's (2 T / 3 CT). */
  sideTeam?: 2 | 3
  winnerTeam?: 2 | 3
}

export interface Cs2FlashHit { tick: number; thrower_steamid: unknown; steamid: unknown; duration: number }

export interface Cs2RoundFactsInput {
  steamId: string
  tickRate: number
  /** round_freeze_end rows (with is_warmup_period). */
  starts: Row[]
  /** round_end rows (with is_warmup_period). */
  ends: Row[]
  /** player_death rows with *_team_num, distance, thrusmoke…; any order. */
  deaths: Row[]
  /** Freeze-end / round-end tick rows: steamid, team_num, is_alive, current_equip_value, balance. */
  snapshots: Row[]
  /** bomb_planted rows; [] when none. */
  plants: Row[]
  /** Grenade throws (cs2GrenadeThrowRows: grenade_thrown, else grenade weapon_fire rows); null when not measured. */
  grenades: Row[] | null
  /** Flashes that hit players, null when unreadable. */
  flashHits: Cs2FlashHit[] | null
  /** X/Y/team_num/is_alive of every player at each death tick, null when unreadable. */
  deathPositions: Row[] | null
  /** The player's speed at each gun shot (shotSpeedsFromPositions); null or absent when not measured. */
  shots?: Cs2ShotSpeed[] | null
}

/** Flash seconds at or above this count as "flashed" (AI service FLASH_COUNT_MIN_S). */
export const FLASH_COUNT_MIN_S = 1.0

export interface Cs2PlayerFlashes {
  thrown: number
  enemies: number
  teammates: number
  min_seconds: number
  /** Mean flash seconds on enemies the player blinded (≥ min_seconds); absent with none. */
  enemy_seconds_avg?: number
}

export interface Cs2RoundFactsResult {
  /** The player's flashes over live rounds: needs flash hits (counts) and grenade_thrown (thrown). */
  flashCounts: { enemies: number; teammates: number } | null
  playerFlashes: Cs2PlayerFlashes | null
  /** Index = live round number (0-based). */
  rounds: Cs2RoundSummaryFacts[]
  /** Facts per player_death row (by identity) for the local player's kills and deaths. */
  events: Map<Row, Cs2EventFacts>
}

const num = (r: Row | undefined, key: string): number | null => {
  const v = r?.[key]
  return typeof v === 'number' && Number.isFinite(v) ? v : null
}
const round1 = (v: number) => Math.round(v * 10) / 10
const weaponKey = (name: unknown): string => {
  const s = String(name ?? '').trim().toLowerCase()
  return s.startsWith('weapon_') ? s.slice('weapon_'.length) : s
}

const PLACE_ALIASES: Record<string, string> = { bombsitea: 'A site', bombsiteb: 'B site', ctspawn: 'CT spawn', tspawn: 'T spawn' }

/** Valve's navmesh place name (`last_place_name`) as a readable callout ("LongA" → "Long A"), or null. */
export function humanizeCs2Place(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return null
  const s = raw.trim()
  return PLACE_ALIASES[s.toLowerCase()] ?? s.replace(/(?<=[a-z0-9])(?=[A-Z])/g, ' ')
}

/** Bombsite letter from Valve's place name ("BombsiteA" → "A"), or null for any other place. */
export function cs2SiteFromPlace(raw: unknown): 'A' | 'B' | null {
  if (typeof raw !== 'string') return null
  const m = /^bombsite([ab])$/i.exec(raw.trim())
  return m ? (m[1]!.toUpperCase() as 'A' | 'B') : null
}

/** Who each flash blinded: flash_duration changed between the tick before and after detonation. */
export function flashHitsFromSamples(detonations: Row[], samples: Row[]): Cs2FlashHit[] {
  const byTick = new Map<unknown, Map<unknown, unknown>>()
  for (const r of samples) {
    if (!byTick.has(r.tick)) byTick.set(r.tick, new Map())
    byTick.get(r.tick)!.set(r.steamid, r.flash_duration)
  }
  const hits: Cs2FlashHit[] = []
  for (const d of detonations) {
    const t = num(d, 'tick')
    if (t == null) continue
    const tick = Math.trunc(t)
    const before = byTick.get(tick - 1) ?? new Map()
    const after = byTick.get(tick + 1) ?? new Map()
    for (const [sid, dur] of after) {
      const prev = before.get(sid)
      const prevNum = typeof prev === 'number' && Number.isFinite(prev) ? prev : 0
      if (typeof dur === 'number' && Number.isFinite(dur) && dur > 0 && Math.abs(dur - prevNum) > 0.01) {
        hits.push({ tick, thrower_steamid: d.user_steamid, steamid: sid, duration: Math.round(dur * 100) / 100 })
      }
    }
  }
  return hits
}

/** Flash left on a player at `tick`, from the latest flash that hit them, or null. */
export function blindAt(
  hits: Cs2FlashHit[], steamId: unknown, tick: number, tickRate: number, teamOf: Map<unknown, unknown>,
): Cs2BlindFact | null {
  let latest: Cs2FlashHit | null = null
  for (const h of hits) {
    if (h.steamid !== steamId || !(h.tick <= tick)) continue
    if (!latest || h.tick > latest.tick) latest = h
  }
  if (!latest) return null
  const left = (latest.duration || 0) - (tick - latest.tick) / tickRate
  if (left < MIN_BLIND_S) return null
  const thrower = latest.thrower_steamid
  const throwerTeam = teamOf.get(thrower)
  const by: Cs2BlindFact['by'] = thrower === steamId
    ? 'self'
    : throwerTeam != null && throwerTeam === teamOf.get(steamId)
      ? 'teammate'
      : throwerTeam != null ? 'enemy' : 'unknown'
  return { seconds: round1(left), by }
}

/** Pistol rounds: first round and first round after the side switch, only when own equipment ≤ $1,000. */
export function markPistolRounds(summaries: Cs2RoundSummaryFacts[]): void {
  const pistolMoney = (s: Cs2RoundSummaryFacts) => typeof s.equipment?.you === 'number' && s.equipment.you <= PISTOL_MAX_EQUIPMENT
  if (!summaries.length) return
  const first = summaries[0]!.side
  if (first && pistolMoney(summaries[0]!)) summaries[0]!.pistolRound = true
  for (const s of summaries.slice(1)) {
    if (first && s.side && s.side !== first) {
      if (pistolMoney(s)) s.pistolRound = true
      break
    }
  }
}

function teamTotals(roster: Row[], steamId: string, side: number, key: string): { you: number; team: number; enemy: number } | undefined {
  const own = roster.find(r => r.steamid === steamId)
  const ownValue = num(own, key)
  if (!roster.length || ownValue == null) return undefined
  if (!roster.every(r => num(r, key) != null)) return undefined
  const sum = (pred: (t: unknown) => boolean) => roster.filter(r => pred(r.team_num)).reduce((a, r) => a + num(r, key)!, 0)
  return {
    you: Math.trunc(ownValue),
    team: Math.trunc(sum(t => t === side)),
    enemy: Math.trunc(sum(t => (t === 2 || t === 3) && t !== side)),
  }
}

/** Measured round facts for the local player (steamId). */
export function buildCs2RoundFacts(input: Cs2RoundFactsInput): Cs2RoundFactsResult {
  const { steamId, tickRate } = input
  const events = new Map<Row, Cs2EventFacts>()
  const rounds: Cs2RoundSummaryFacts[] = []
  const live = input.starts.filter(s => s.is_warmup_period === false && num(s, 'tick') != null)
  const tradeWindow = (CS2_TRADE_AFTER_DEATH_MS / 1000) * tickRate
  let thrown = 0, enemies = 0, teammates = 0
  const enemySeconds: number[] = []

  const shotStarts = input.shots ? burstStarts(input.shots, tickRate) : null
  const positionsAt = new Map<unknown, Row[]>()
  for (const r of input.deathPositions ?? []) {
    if (!positionsAt.has(r.tick)) positionsAt.set(r.tick, [])
    positionsAt.get(r.tick)!.push(r)
  }

  live.forEach((start, index) => {
    const tick = num(start, 'tick')!
    const next = index + 1 < live.length ? num(live[index + 1], 'tick')! : Infinity
    const end = input.ends.find(e => e.is_warmup_period === false && num(e, 'tick') != null && num(e, 'tick')! > tick && num(e, 'tick')! < next)
    if (!end) return
    const endTick = num(end, 'tick')!
    const inRound = (e: Row) => {
      const t = num(e, 'tick')
      return t != null && t >= tick && t <= endTick && e.is_warmup_period !== true
    }
    const roster = input.snapshots.filter(s => s.tick === tick)
    const teamOf = new Map<unknown, unknown>()
    for (const r of roster) if (r.steamid) teamOf.set(r.steamid, r.team_num)
    const side = teamOf.get(steamId)
    const summary: Cs2RoundSummaryFacts = {}
    rounds.push(summary)
    if (side !== 2 && side !== 3) return
    summary.side = side === 2 ? 'T' : 'CT'
    summary.sideTeam = side
    const winner = end.winner === 'CT' || end.winner === 3 ? 3 : end.winner === 'T' || end.winner === 2 ? 2 : null
    if (winner) summary.winnerTeam = winner
    const equipment = teamTotals(roster, steamId, side, 'current_equip_value')
    if (equipment) summary.equipment = equipment
    const money = teamTotals(roster.filter(r => r.team_num === 2 || r.team_num === 3), steamId, side, 'balance')
    if (money) summary.money = money

    if (input.flashHits) {
      for (const h of input.flashHits) {
        if (h.tick < tick || h.tick > endTick || h.thrower_steamid !== steamId || h.steamid === steamId) continue
        if (!(h.duration >= FLASH_COUNT_MIN_S)) continue
        if (teamOf.get(h.steamid) === side) teammates++
        else {
          enemies++
          enemySeconds.push(h.duration)
        }
      }
    }
    if (input.grenades) {
      thrown += input.grenades.filter(g => inRound(g) && g.user_steamid === steamId && weaponKey(g.weapon) === 'flashbang').length
    }

    const plant = input.plants.filter(inRound).sort((a, b) => num(a, 'tick')! - num(b, 'tick')!)[0]
    const plantTick = plant ? num(plant, 'tick') : null
    const roundEvents = input.deaths.filter(inRound).sort((a, b) => num(a, 'tick')! - num(b, 'tick')!)

    const aliveFlags = new Map<unknown, unknown>()
    for (const r of roster) aliveFlags.set(r.steamid, r.is_alive)
    const alive = new Set<unknown>(
      [...teamOf.entries()].filter(([sid, t]) => (t === 2 || t === 3) && aliveFlags.get(sid) !== false).map(([sid]) => sid),
    )
    const counts = () => {
      let us = 0, them = 0
      for (const sid of alive) {
        const t = teamOf.get(sid)
        if (t === side) us++
        else if (t != null) them++
      }
      return { us, them }
    }

    for (const e of roundEvents) {
      const t = num(e, 'tick')!
      const victim = e.user_steamid
      const attacker = e.attacker_steamid
      const { us, them } = counts()
      const isKill = attacker === steamId && victim !== steamId && e.attacker_team_num !== e.user_team_num
      const isDeath = victim === steamId
      if (isKill || isDeath) {
        const fact: Cs2EventFacts = { alive: `${us}v${them}` }
        if (plantTick != null && t > plantTick) fact.afterPlant = true
        fact.roundTime = round1((t - tick) / tickRate)
        const distance = num(e, 'distance')
        if (distance != null && distance >= 0) fact.distance = round1(distance)
        if (e.thrusmoke === true) fact.thruSmoke = true
        if (e.attackerblind === true) fact.attackerBlind = true
        if (e.assistedflash === true) fact.assistedFlash = true
        if (shotStarts) {
          const first = shotFact(fightFirstShot(shotStarts, t, tickRate))
          if (first) fact.firstShot = first
        }
        if (isDeath) {
          if (input.flashHits) fact.blind = blindAt(input.flashHits, steamId, t, tickRate, teamOf) ?? { seconds: 0 }
          if (attacker) {
            fact.traded = roundEvents.some(x =>
              x.user_steamid === attacker
              && x.attacker_steamid != null && x.attacker_steamid !== steamId
              && x.attacker_team_num === side
              && num(x, 'tick')! - t > 0 && num(x, 'tick')! - t <= tradeWindow)
          }
          fact.alliesAlive = Math.max(0, us - 1)
          const vx = num(e, 'user_X'), vy = num(e, 'user_Y')
          const around = positionsAt.get(e.tick)
          if (input.deathPositions && around?.length && vx != null && vy != null) {
            fact.alliesNearby = around.filter(p =>
              p.steamid !== steamId && p.team_num === side && p.is_alive === true
              && num(p, 'X') != null && num(p, 'Y') != null
              && Math.hypot(num(p, 'X')! - vx, num(p, 'Y')! - vy) <= CS2_ALLY_NEARBY_UNITS).length
          }
        }
        events.set(e, fact)
      }
      alive.delete(victim)
      const after = counts()
      if (summary.lastAliveVs == null && alive.has(steamId) && after.us === 1 && after.them > 0) {
        summary.lastAliveVs = after.them
        if (plantTick != null && t > plantTick) summary.lastAliveAfterPlant = true
      }
    }

    const opening = roundEvents.find(e => e.attacker_steamid && e.attacker_steamid !== e.user_steamid && e.attacker_team_num !== e.user_team_num)
    if (opening && (opening.attacker_steamid === steamId || opening.user_steamid === steamId) && input.grenades) {
      const t = num(opening, 'tick')!
      const lo = t - OPENING_UTILITY_S * tickRate
      const thrown: Record<string, number> = {}
      for (const g of input.grenades) {
        const gt = num(g, 'tick')
        let name = weaponKey(g.weapon)
        if (gt == null || gt < lo || gt > t || teamOf.get(g.user_steamid) !== side || !GRENADES.has(name)) continue
        if (name === 'incgrenade') name = 'molotov'
        thrown[name] = (thrown[name] ?? 0) + 1
      }
      summary.openingUtility = thrown
    }
  })
  markPistolRounds(rounds)
  const flashCounts = input.flashHits ? { enemies, teammates } : null
  let playerFlashes: Cs2PlayerFlashes | null = null
  if (flashCounts && input.grenades) {
    playerFlashes = { thrown, enemies, teammates, min_seconds: FLASH_COUNT_MIN_S }
    if (enemySeconds.length) playerFlashes.enemy_seconds_avg = round1(enemySeconds.reduce((a, b) => a + b, 0) / enemySeconds.length)
  }
  return { rounds, events, flashCounts, playerFlashes }
}

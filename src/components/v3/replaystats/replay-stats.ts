/**
 * Shooting, movement and utility (Valorant): pure helpers for the /stats/shooting screen and the
 * match page block. Wire types live with the IPC parser (electron/main/ipc/replay-stats-ipc.ts).
 * Every section is optional: a null or empty section is hidden, never shown as zero.
 */
import type { BulletBucket, ReplayMovement, ReplayStats, ReplayUtility, ReplayWeapon } from '../../../../electron/main/ipc/replay-stats-ipc'

export type { ReplayStats, ReplayWeapon, ReplayUtility, ReplayMovement }

/** Same order as the IPC parser's BULLET_BUCKETS (kept separate: that module is main-process only). */
const BULLET_BUCKETS: readonly BulletBucket[] = ['1', '2-3', '4-8', '9+']

export const EMPTY_LINE = 'Play a few matches with the app open. Once their replays are read, this fills in.'
/** The API only sends numbers for weapons with at least this many shots; the screen checks again. */
export const MIN_WEAPON_SHOTS = 20

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/** Nothing to show: no data at all, or every section thin. */
export function isEmpty(s: ReplayStats | null | undefined): boolean {
  if (!s || s.sample.matches === 0) return true
  return !s.lines.length && !movementView(s.movement) && !weaponRows(s.weapons).length && !utilityRows(s.utility).length && s.unused_ability_deaths == null
}

/** "6 matches · 140 rounds" (numbers first). */
export function sampleLine(s: ReplayStats): string {
  return [plural(s.sample.matches, 'match', 'matches'), plural(s.sample.rounds, 'round')].join(' · ')
}

export interface MovementView { ran: string | null; still: string | null; stillPct: number | null; diedPct: number | null }

/** The two movement sentences; null when neither has data. */
/** True when the API judged deaths after running worth a line (clearly above walking/standing). */
export function runDeathsMatter(lines: readonly string[]): boolean {
  return lines.some(l => /ran close to an enemy/i.test(l))
}

/** Movement sentences that the coach lines above don't already say. Deaths after running only show
 *  via the API's own line: for most players they're no higher than after walking. */
export function movementView(m: ReplayMovement | null, lines: readonly string[] = []): MovementView | null {
  if (!m) return null
  const ran = m.ran_near_enemy > 0 && !runDeathsMatter(lines)
    ? `You ran where an enemy could hear you ${plural(m.ran_near_enemy, 'time')}.`
    : null
  const still = m.first_shot_still_pct != null && m.fights > 0 && !lines.some(l => /stopped before the first shot/i.test(l))
    ? `You had stopped moving before your first shot in ${m.first_shot_still_pct}% of ${plural(m.fights, 'fight')}.`
    : null
  if (!ran && !still) return null
  return {
    ran,
    still,
    stillPct: still ? m.first_shot_still_pct : null,
    diedPct: m.ran_near_enemy > 0 ? Math.round((m.died_within_5s / m.ran_near_enemy) * 100) : null,
  }
}

export interface Bar { key: string; label: string; pct: number }
export interface WeaponRow {
  weapon: string
  shots: string
  firstShot: Bar[]
  spray: Bar[]
  facts: string[]
}

const BUCKET_LABEL: Record<BulletBucket, string> = { '1': '1st', '2-3': '2nd–3rd', '4-8': '4th–8th', '9+': '9th+' }

/** Weapons worth showing (enough shots), most used first, with their bars. */
export function weaponRows(weapons: readonly ReplayWeapon[], max = 6): WeaponRow[] {
  return weapons
    .filter(w => w.shots >= MIN_WEAPON_SHOTS)
    .sort((a, b) => b.shots - a.shots)
    .slice(0, max)
    .map(w => {
      const firstShot: Bar[] = []
      if (w.first_shot_still_hit_pct != null) firstShot.push({ key: 'still', label: 'Stopped', pct: w.first_shot_still_hit_pct })
      if (w.first_shot_moving_hit_pct != null) firstShot.push({ key: 'moving', label: 'Moving', pct: w.first_shot_moving_hit_pct })
      const spray = BULLET_BUCKETS.flatMap(k => {
        const pct = w.hit_pct_by_bullet[k]
        return pct == null ? [] : [{ key: k, label: BUCKET_LABEL[k], pct }]
      })
      const facts: string[] = []
      if (w.headshot_pct != null) facts.push(`${w.headshot_pct}% headshots`)
      if (w.shots_per_kill != null) facts.push(`${w.shots_per_kill} shots per kill`)
      return { weapon: w.weapon, shots: plural(w.shots, 'shot'), firstShot, spray, facts }
    })
    .filter(r => r.firstShot.length || r.spray.length || r.facts.length)
}

const SLOT_KEY: Record<string, string> = { Grenade: 'C', Ability1: 'Q', Ability2: 'E', Ultimate: 'X' }
const SLOT_ORDER = ['Grenade', 'Ability1', 'Ability2', 'Ultimate']

export interface UtilityRow { key: string; name: string; button: string | null; casts: string; touchedPct: number | null; facts: string[] }

/** One row per ability you used, in key order (C Q E X). */
export function utilityRows(utility: readonly ReplayUtility[] | null | undefined): UtilityRow[] {
  return (utility ?? [])
    .filter(u => u.casts > 0)
    .sort((a, b) => {
      const ia = SLOT_ORDER.indexOf(a.slot)
      const ib = SLOT_ORDER.indexOf(b.slot)
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib)
    })
    .map(u => {
      const facts: string[] = []
      if (u.touched_enemy != null) facts.push(`reached an enemy ${plural(u.touched_enemy, 'time')}`)
      if (u.led_to_kill != null) facts.push(`your team got a kill within 3 s ${plural(u.led_to_kill, 'time')}`)
      return {
        key: u.slot,
        name: u.name ?? u.slot,
        button: SLOT_KEY[u.slot] ?? null,
        casts: plural(u.casts, 'cast'),
        touchedPct: u.touched_enemy == null ? null : Math.round((u.touched_enemy / u.casts) * 100),
        facts,
      }
    })
}

/** "You died 5 times with abilities still unused." Hidden when the API could not tell (null). */
export function unusedLine(n: number | null): string | null {
  if (n == null) return null
  if (n === 0) return 'You used your abilities before every death.'
  return `You died ${plural(n, 'time')} with abilities still unused.`
}

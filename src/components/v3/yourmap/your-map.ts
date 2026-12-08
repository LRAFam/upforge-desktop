/**
 * "Your map" (Valorant): pure helpers for the Your map screen and the match page's "Where you were looking".
 * Wire types live with the IPC parser (electron/main/ipc/map-insights-ipc.ts). Minimap maths comes from
 * the 2D replay viewer (worldToUv), so both screens place things the same way on the same displayicon.
 */
import type {
  FacingFrom, MapInsights, MapInsightsAngle, MapInsightsMap, MapInsightsPoint, MapInsightsZone, MapPlayed, MapSide,
} from '../../../../electron/main/ipc/map-insights-ipc'
import { worldToUv } from '../../../lib/replay-viewer'
import { getMapMinimap } from '../../../lib/valorant'
import { RERUN_SCENARIO_KEY, RERUN_UPDATE_MESSAGE, isBundledScenario } from '../../../lib/trainer-scenarios'

export type { MapInsights, MapInsightsPoint, MapInsightsZone, MapPlayed, MapSide }

export const EMPTY_LINE = 'Play a few matches with the app open and this fills in.'

export const SIDE_ITEMS: ReadonlyArray<{ key: MapSide; label: string }> = [
  { key: 'all', label: 'All' },
  { key: 'attack', label: 'Attack' },
  { key: 'defense', label: 'Defence' },
]

/** No data on this map (or nothing came back): show the one empty line. */
export function isEmpty(ins: MapInsights | null | undefined): boolean {
  return !ins || ins.sample.matches === 0
}

/** The map to open: the last one picked if it is still in the list, else the most played. */
export function pickDefaultMap(maps: readonly MapPlayed[], saved?: string | null): MapPlayed | null {
  if (!maps.length) return null
  const kept = saved ? maps.find(m => m.uuid === saved) : null
  if (kept) return kept
  return [...maps].sort((a, b) => b.matches - a.matches || a.name.localeCompare(b.name))[0] ?? null
}

/** The official minimap picture: the API's URL, else the app's own map table. */
export function minimapImage(map: Pick<MapInsightsMap, 'minimap_url' | 'name'> | null | undefined): string {
  return map?.minimap_url || getMapMinimap(map?.name) || ''
}

/** The valorant-api map uuid for a map name ("Ascent", a codename or a Riot map path), from the app's map table. */
export function mapUuidFor(mapName: string | null | undefined): string | null {
  return /\/maps\/([0-9a-f-]{36})\//i.exec(getMapMinimap(mapName))?.[1] ?? null
}

/**
 * A point on the minimap as 0..1. The contract sends 0..1 already; a value well outside that is
 * world units, which go through the same conversion as the 2D replay viewer.
 */
export function minimapUv(map: MapInsightsMap, x: number, y: number): { u: number; v: number } {
  if (Math.abs(x) <= 2 && Math.abs(y) <= 2) return { u: x, v: y }
  return worldToUv({ xMultiplier: map.x_multiplier, yMultiplier: map.y_multiplier, xScalarToAdd: map.x_scalar, yScalarToAdd: map.y_scalar }, x, y)
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/** "9 matches · 201 rounds · 6 with a replay" (numbers first). */
export function sampleLine(ins: MapInsights): string {
  const s = ins.sample
  const parts = [plural(s.matches, 'match', 'matches'), plural(s.rounds, 'round')]
  if (s.replay_matches > 0) parts.push(`${s.replay_matches} with a replay`)
  return parts.join(' · ')
}

/** The one coach sentence: the API's headline, else the plain counts. */
export function headline(ins: MapInsights): string {
  return ins.headline ?? `${plural(ins.sample.kills, 'kill')} and ${plural(ins.sample.deaths, 'death')} on ${ins.map.name || 'this map'}.`
}

const FROM_LABEL: Record<FacingFrom, string> = { front: 'In front', side: 'From the side', behind: 'From behind' }

export interface LookingSplit {
  total: number
  line: string
  rows: Array<{ key: FacingFrom; label: string; n: number; pct: number }>
}

/** Front / side / behind for deaths where we know which way you faced; null when there are none. */
export function lookingSplit(looking: MapInsights['looking']): LookingSplit | null {
  if (!looking) return null
  const total = looking.front + looking.side + looking.behind
  if (total === 0) return null
  const rows = (['front', 'side', 'behind'] as const).map(key => ({ key, label: FROM_LABEL[key], n: looking[key], pct: Math.round((looking[key] / total) * 100) }))
  const away = looking.side + looking.behind
  return { total, rows, line: looking.line ?? `${away} of your ${total} deaths came from your side or behind.` }
}

export interface AngleRow { key: string; text: string; record: string; offAngle: boolean }

function angleRow(a: MapInsightsAngle): AngleRow {
  return { key: `${a.held_from}→${a.watching}`, text: a.held_from === a.watching ? `Close fights in ${a.held_from}` : `${a.held_from} watching ${a.watching}`, record: `Won ${a.won} of ${a.fights}`, offAngle: a.off_angle }
}

/** Angles to keep (won most) and stop (lost most); only those with a verdict, most fights first. */
export function angleLists(angles: readonly MapInsightsAngle[], max = 4): { keep: AngleRow[]; stop: AngleRow[] } {
  const pick = (v: 'keep' | 'stop') => angles.filter(a => a.verdict === v).sort((a, b) => b.fights - a.fights).slice(0, max).map(angleRow)
  return { keep: pick('keep'), stop: pick('stop') }
}

/** Zones worth a label on the map: Keep or Stop only. */
export function zoneMarks(zones: readonly MapInsightsZone[]): Array<MapInsightsZone & { label: 'Keep' | 'Stop' }> {
  return zones
    .filter((z): z is MapInsightsZone & { verdict: 'keep' | 'stop' } => z.verdict === 'keep' || z.verdict === 'stop')
    .map(z => ({ ...z, label: z.verdict === 'keep' ? 'Keep' as const : 'Stop' as const }))
}

const FROM_SENTENCE: Record<FacingFrom, string> = {
  front: 'They were in front of you.',
  side: 'They were to your side.',
  behind: 'They were behind you.',
}

/** What one death dot says when clicked: round, enemy agent, weapon, and where the enemy was. */
export function deathDetail(p: MapInsightsPoint): { title: string; facts: string[] } {
  const title = [p.round != null ? `Round ${p.round}` : null, p.enemy_agent ?? 'Unknown agent'].filter(Boolean).join(' · ')
  const facts: string[] = []
  if (p.weapon) facts.push(`Killed with a ${p.weapon}.`)
  if (p.from) facts.push(FROM_SENTENCE[p.from])
  if (p.look_off_deg != null) facts.push(`You were looking ${p.look_off_deg}° away from them.`)
  return { title, facts }
}

export const RERUN_LABEL = 'Rerun this death (10 tries)'

/**
 * The "Rerun this death" action for a picked point: hidden unless it is one of your deaths with a duel id from a
 * replay; "update" (shown, not clickable) when the trainer in this install is older than the drill.
 */
export function rerunAction(
  p: MapInsightsPoint | null | undefined,
  trainerHasRerun: boolean = isBundledScenario(RERUN_SCENARIO_KEY),
): { kind: 'hidden' } | { kind: 'update'; label: string } | { kind: 'ready'; label: string; duelId: number } {
  if (!p || p.kind !== 'death' || p.duel_id == null || (p.source != null && p.source !== 'replay')) return { kind: 'hidden' }
  if (!trainerHasRerun) return { kind: 'update', label: RERUN_UPDATE_MESSAGE }
  return { kind: 'ready', label: RERUN_LABEL, duelId: p.duel_id }
}

/** Indexes of the death dots in `points`, so a click maps back to the point. */
export function deathIndexes(points: readonly MapInsightsPoint[]): number[] {
  return points.flatMap((p, i) => (p.kind === 'death' ? [i] : []))
}

/**
 * Where the one-focus Coach page would hook in later: the worst "stop" zone with its counts, so a focus
 * like "Stop dying at B Main" can be offered. Not used by any screen yet.
 */
export function focusCandidate(ins: MapInsights | null): { callout: string; deaths: number; kills: number } | null {
  if (isEmpty(ins)) return null
  const z = [...(ins as MapInsights).zones].filter(z => z.verdict === 'stop').sort((a, b) => (b.deaths - b.kills) - (a.deaths - a.kills))[0]
  return z ? { callout: z.callout, deaths: z.deaths, kills: z.kills } : null
}

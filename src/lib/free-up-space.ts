import type { FreeUpCandidate } from '../env.d.ts'

const GAME_NAMES: Record<string, string> = { valorant: 'Valorant', cs2: 'CS2', deadlock: 'Deadlock', lol: 'League' }

function titleCase(s: string): string {
  return s.replace(/[_-]+/g, ' ').replace(/\b\w/g, c => c.toUpperCase())
}

/** "Ascent · Jett · 22 Nov 2026" (the year is always shown: lists can span more than a year). */
export function freeUpRowLabel(item: Pick<FreeUpCandidate, 'game' | 'map' | 'agent' | 'recordedAt'>): string {
  const parts: string[] = []
  parts.push(item.map ? titleCase(item.map) : `${GAME_NAMES[item.game] ?? 'Match'} recording`)
  if (item.agent && item.game !== 'deadlock') parts.push(titleCase(item.agent))
  if (item.recordedAt > 0) {
    parts.push(new Date(item.recordedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }))
  }
  return parts.join(' · ')
}

/** Confirmation text: says exactly what is lost. */
export function freeUpDeleteConfirm(item: FreeUpCandidate, formatBytes: (n: number) => string): string {
  const what = `${freeUpRowLabel(item)} (${formatBytes(item.bytes)})`
  return item.inCloud
    ? `Delete the copy of ${what} on this PC? The cloud copy stays, so you can still watch and analyse it.`
    : `Delete ${what}? It is only on this PC: the video and the match are removed and it can't be analysed afterwards.`
}

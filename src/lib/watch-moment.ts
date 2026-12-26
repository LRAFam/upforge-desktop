/** "Watch this moment": which moment a screen asks for and what the player says about it. Pure. */
import type { MomentFootage, MomentRequest } from '../../electron/main/match-moment'
import type { MapInsightsPoint } from '../../electron/main/ipc/map-insights-ipc'
import type { FocusMoment } from '../../electron/main/ipc/focus-moments-ipc'
import type { ClipRecord } from '../env.d.ts'
import type { CompactReplay, ReplayKill, ReplayRound } from './replay-viewer'
import type { RoundCell } from '../components/v3/coach-flow/coach-visuals'

export type WatchMoment = MomentRequest & { title: string }

export const WATCH_LABEL = 'Watch this moment'
export const NOTHING_TO_WATCH = 'There is no recording, clip or 2D replay of this moment yet.'

/** A death on Your map. Null when the point does not say which round of which match. */
export function mapDeathMoment(p: MapInsightsPoint | null | undefined): WatchMoment | null {
  if (p?.kind !== 'death' || !p.match_id || p.round == null || p.round < 1) return null
  return {
    game: 'valorant', matchId: p.match_id, round: p.round, t: p.round_t_ms ?? null, kind: 'death',
    title: [`Round ${p.round}`, p.enemy_agent ? `killed by ${p.enemy_agent}` : 'your death'].join(' · '),
  }
}

/** A round behind the focus number. Only habits about deaths name the kind of event. */
export function focusMoment(m: FocusMoment): WatchMoment {
  return {
    game: 'valorant', matchId: m.matchId, round: m.round, t: m.roundTms,
    kind: /death/.test(m.kind) ? 'death' : null, title: `Round ${m.round} · ${m.label}`,
  }
}

/** A round on the report: your death in it, else your first kill, else its first fight. */
export function roundMoment(matchId: string, cell: RoundCell): WatchMoment {
  const kind = cell.deaths ? 'death' : cell.kills ? 'kill' : null
  const what = kind === 'death' ? 'your death' : kind === 'kill' ? 'your first kill' : 'the first fight'
  return { game: 'valorant', matchId, round: cell.round, t: null, kind, title: `Round ${cell.round} · ${what}` }
}

/** A kill in the 2D replay. Null when the replay does not know when its round started. */
export function replayKillMoment(matchId: string, c: CompactReplay, r: ReplayRound, k: ReplayKill, me: string): WatchMoment | null {
  if (r.start_ms == null || k.t < r.start_ms) return null
  const name = (id: string | null) => (id && id === me ? 'You' : c.players.find(p => p.puuid === id)?.agent ?? 'Unknown')
  return {
    game: 'valorant', matchId, round: r.n, t: Math.round(k.t - r.start_ms),
    kind: me && k.victim === me ? 'death' : me && k.killer === me ? 'kill' : null,
    title: `Round ${r.n} · ${k.killer ? `${name(k.killer)} killed ${name(k.victim).replace('You', 'you')}` : `${name(k.victim)} died`}`,
  }
}

/**
 * The video's time is only a guess (the round timer could not be read), so it can open several seconds away
 * from the moment. The 2D replay is always exact and goes first; the video stays one tab away.
 */
export const replayFirst = (f: MomentFootage | undefined): boolean => f?.confidence === 'approx' && !f.syncedByHand
export const REPLAY_FIRST_LINE = 'The video of this match could not be lined up exactly, so the 2D replay opens first. The Video tab starts close to this moment.'

export function footageLine(f: MomentFootage): string {
  const what = f.type === 'clip' ? 'Your clip' : 'Your recording'
  const where = f.place === 'pc' ? 'on this PC' : 'from the cloud'
  return f.confidence === 'exact' ? `${what}, ${where}.` : `${what}, ${where}. The moment is about here: move the video a few seconds if you missed it.`
}

export const FULL_MATCH_LABEL = 'Watch from here in the full match'

/** The full recording a clip was cut from, or null when it is gone from this PC and the cloud. */
export async function clipFullMatch(clip: Pick<ClipRecord, 'id' | 'apiClipId'>): Promise<MomentFootage | null> {
  return await window.api?.moments?.clipSource?.({ id: clip.id, apiClipId: clip.apiClipId ?? null }).catch(() => null) ?? null
}

/** A clip as a moment, so its 2D replay is one tab away. Round 0 = not known: no replay is looked up. */
export function clipMoment(clip: Pick<ClipRecord, 'game' | 'matchId' | 'round' | 'roundTimeMs' | 'eventKind'>, title: string): WatchMoment {
  return {
    game: clip.game ?? 'valorant', matchId: clip.matchId ?? '', round: clip.round == null ? 0 : clip.round + 1, t: clip.roundTimeMs ?? null,
    kind: clip.eventKind === 'death' || clip.eventKind === 'kill' ? clip.eventKind : null, title,
  }
}

/** Plain data for the main process (Vue proxies cannot cross to it). */
export function momentRequest({ game, matchId, round, t, kind }: MomentRequest): MomentRequest {
  return { game, matchId, round, t: t ?? null, kind: kind ?? null }
}

/** Video of the moment; empty when there is none or the app cannot say. */
export async function findFootage(moment: MomentRequest): Promise<MomentFootage[]> {
  return await window.api?.moments?.footage(momentRequest(moment)).catch(() => []) ?? []
}

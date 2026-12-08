/** Pure helpers for the Squad team review block (Valorant, one match). Not used by Coaches. */
import type { SquadReview, SquadReviewPlayer } from '../../../../electron/main/ipc/squad-review-ipc'

/** Polls of a 202 before we stop and say "check back" (~30 s at the API's 1.5 s). */
export const SQUAD_REVIEW_MAX_POLLS = 20

const one = (n: number): string => (Math.round(n * 10) / 10).toString()
export const secs = (n: number | null): string => (n == null ? '—' : `${one(n)} s`)
export const metres = (n: number | null): string => (n == null ? '—' : `${Math.round(n)} m`)

function median(xs: number[]): number | null {
  if (!xs.length) return null
  const s = [...xs].sort((a, b) => a - b)
  const m = Math.floor(s.length / 2)
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

/** The three headline numbers: trades, first fights alone, execute speed. Missing parts are left out. */
export function squadReviewStats(r: SquadReview): Array<{ value: string; caption: string; sub?: string }> {
  const out: Array<{ value: string; caption: string; sub?: string }> = []
  if (r.trades) {
    const near = r.trades.median_nearest_teammate_m
    out.push({
      value: `${r.trades.traded} of ${r.trades.deaths}`,
      caption: 'Deaths traded',
      sub: `within ${one(r.trades.window_s)} s${near != null ? ` · nearest teammate ${metres(near)}` : ''}`,
    })
  }
  if (r.spacing && r.spacing.first_contacts) {
    out.push({
      value: `${r.spacing.isolated_first_contacts} of ${r.spacing.first_contacts}`,
      caption: 'First fights alone',
      sub: `no teammate within ${metres(r.spacing.isolated_m)}`,
    })
  }
  const timed = r.executes.map(e => e.util_to_plant_s).filter((s): s is number => s != null)
  const med = median(timed)
  if (med != null) {
    out.push({ value: secs(med), caption: 'Util to plant', sub: `median of ${timed.length} execute${timed.length === 1 ? '' : 's'}, all sites` })
  }
  return out
}

/** Squad members by name (the API only names them); everyone else by agent. */
export function playerLabel(p: SquadReviewPlayer): string {
  return p.name ?? p.agent ?? 'Teammate'
}

export const ofLabel = (part: number, whole: number | null): string => (whole == null ? String(part) : `${part} of ${whole}`)

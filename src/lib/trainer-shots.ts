/**
 * Shot by shot (trainer metadata.shot_review, from BaseScenario3D.shot_summary in the trainer): how far the
 * crosshair was from the nearest enemy head at each click, whether it hit, and how it was moving.
 * The trainer sends a summary only: counts, mean and median angle, and the first 40 clicks as
 * `errs` (degrees, -1 = no enemy in sight) with `marks` (h head, b body, m miss).
 */

export interface ShotSummary {
  n: number
  hits: number
  heads: number
  aimed: number
  early: number
  late: number
  settled: number
  errs: number[]
  marks: string
  meanErrDeg: number | null
  medianErrDeg: number | null
}

export interface ShotBar {
  /** 0–1 of the graph's height (8° and over = 1); a short stub when no enemy was in sight. */
  height: number
  kind: 'head' | 'body' | 'miss' | 'none'
  err: number | null
}

/** Degrees at the top of the graph. */
export const SHOT_GRAPH_MAX_DEG = 8

const count = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : null)
const angle = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 180 ? v : null)

/** The shot summary of a result, or null when it has none (older trainers, flat drills, no click). */
export function shotSummary(metadata: Record<string, unknown> | null | undefined): ShotSummary | null {
  const s = metadata?.shot_review
  if (!s || typeof s !== 'object' || Array.isArray(s)) return null
  const o = s as Record<string, unknown>
  const n = count(o.n)
  const hits = count(o.hits)
  if (!n || hits === null || hits > n) return null
  const errs = Array.isArray(o.errs) ? o.errs.filter((e): e is number => typeof e === 'number' && Number.isFinite(e)).slice(0, 40) : []
  const marks = typeof o.marks === 'string' ? o.marks.replace(/[^hbm]/g, '').slice(0, errs.length) : ''
  return {
    n,
    hits,
    heads: count(o.heads) ?? 0,
    aimed: count(o.aimed) ?? 0,
    early: count(o.early) ?? 0,
    late: count(o.late) ?? 0,
    settled: count(o.settled) ?? 0,
    errs: errs.slice(0, marks.length),
    marks,
    meanErrDeg: angle(o.mean_err_deg),
    medianErrDeg: angle(o.median_err_deg),
  }
}

export function shotBars(s: ShotSummary): ShotBar[] {
  return s.errs.map((err, i) => {
    const mark = s.marks[i]
    const hit = mark === 'h' || mark === 'b'
    if (err < 0) return { height: 0.04, kind: hit ? (mark === 'h' ? 'head' : 'body') : 'none', err: null }
    return {
      height: Math.max(0.03, Math.min(err, SHOT_GRAPH_MAX_DEG) / SHOT_GRAPH_MAX_DEG),
      kind: mark === 'h' ? 'head' : mark === 'b' ? 'body' : 'miss',
      err,
    }
  })
}

/** One plain sentence about the clicks, the same rule as the trainer's end card (ShotReview.sentence_for). */
export function shotSentence(s: ShotSummary): string {
  const misses = s.n - s.hits
  if (misses === 0) return s.n > 1 ? 'Every shot hit.' : 'Your one shot hit.'
  let blind = 0
  for (let i = 0; i < Math.min(s.errs.length, s.marks.length); i++) {
    if (s.marks[i] === 'm' && s.errs[i] < 0) blind++
  }
  if (blind * 2 >= misses && blind >= 2) return `${blind} of your misses were fired with no enemy in sight.`
  if (s.early >= 2 && s.early >= s.late * 2) return 'Most clicks were early: the crosshair was still on its way to the head.'
  if (s.late >= 2 && s.late >= s.early * 2) return 'Most clicks were late: the crosshair had already passed the head.'
  if (s.medianErrDeg !== null) return `Your clicks landed a median ${s.medianErrDeg.toFixed(1)}° from the nearest head.`
  return `${s.hits} of ${s.n} shots hit.`
}

export function shotNumbers(s: ShotSummary): string {
  const parts = [`${s.n} shots`, `${s.hits} hit`, `${s.heads} head`]
  if (s.medianErrDeg !== null) parts.push(`median ${s.medianErrDeg.toFixed(1)}°`)
  parts.push(`${s.early} early`, `${s.late} late`)
  return parts.join(' · ')
}

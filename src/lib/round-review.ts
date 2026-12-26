/**
 * Whole-round review ("AI reviews your round") — renderer helpers.
 * Shown when the API reports the feature enabled for this account (everyone, or named testers while
 * it is off). `uf.roundReview` = '0' hides it on this machine; '1' forces the panel to ask the API.
 */
export interface RoundReviewFix { title: string; detail: string; evidence_ms: number[] }
export interface RoundReview {
  id: number
  round_number: number
  status: 'queued' | 'processing' | 'completed' | 'failed'
  credit_returned: boolean
  story: string | null
  fixes: RoundReviewFix[]
  error: string | null
  /** 'not_enough_to_coach' when the round had too little to review (refunded); otherwise 'review_failed'. */
  error_code?: 'not_enough_to_coach' | 'review_failed' | null
  /** Whether the coach saw the match replay; null for reviews made before replays existed. */
  replay_data?: 'on' | 'off' | null
  /** Plain sentence saying why replay data was or wasn't used. */
  replay_note?: string | null
  /** 'game_clock': reviewed from the replay alone, so evidence_ms are game time, not recording time. */
  timeline?: 'video' | 'game_clock' | null
  created_at: string | null
}
export interface RoundReviewAllowance { enabled: boolean; used: number; limit: number; remaining: number; resets_at: string }

/** Games the API can review a round of: Valorant (recording or replay) and CS2 (from the demo alone). */
export type RoundReviewGame = 'valorant' | 'cs2'
export function roundReviewGame(game: unknown): RoundReviewGame | null {
  return game === 'valorant' || game === 'cs2' ? game : null
}

/** What the confirm dialog says the coach looks at. CS2 reviews read the demo; there is no video model. */
export function reviewSourceLine(game: RoundReviewGame | null, round: number | null): string {
  return game === 'cs2'
    ? `The coach reads round ${round} from the match demo and tells you what happened and what to change.`
    : `The coach watches round ${round} and tells you what happened and what to change.`
}

export function roundReviewFlag(_dev: boolean, storage: Pick<Storage, 'getItem'> | null): boolean {
  try {
    const v = storage?.getItem('uf.roundReview')
    if (v === '0') return false
    if (v === '1') return true
  } catch { /* storage blocked */ }
  // The API decides who sees it (round_review.enabled, or the tester list), in dev and production alike.
  return true
}

export const roundReviewEnabled = (): boolean =>
  roundReviewFlag(import.meta.env.DEV, typeof localStorage === 'undefined' ? null : localStorage)

/** "3 of 10 round reviews left this month" — whole numbers, singular when it's one. */
export function allowanceLine(a: RoundReviewAllowance | null): string {
  if (!a) return ''
  const n = a.remaining
  return `${n} of ${a.limit} round ${a.limit === 1 ? 'review' : 'reviews'} left this month`
}

export function isDone(r: RoundReview | null | undefined): boolean {
  return r?.status === 'completed' || r?.status === 'failed'
}

/** Seconds to seek to for a fix's evidence: 2 s of lead-in, never negative. */
export function jumpSeconds(evidenceMs: number): number {
  return Math.max(0, evidenceMs / 1000 - 2)
}

export function clockLabel(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

/** Shown under "Reviewing this round…" (UXQ1225-B06). The API has no measured median yet. */
export const ROUND_REVIEW_WAIT_LINE = "Usually a few minutes. You can leave this page, we'll tell you when it's ready."

/** How the match page was opened (`?id=` recording or `?timelineId=` analysis), to reopen it from a toast. */
export function matchPageQuery(query: Record<string, unknown>): { id: string } | { timelineId: string } | null {
  const pick = (v: unknown) => (Array.isArray(v) ? v[0] : v)
  const id = pick(query.id)
  if (typeof id === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(id)) return { id }
  const timelineId = pick(query.timelineId)
  if (typeof timelineId === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(timelineId)) return { timelineId }
  return null
}

/** Poll until the review is done. Caps the number of polls; returns the last state. */
export async function pollRoundReview(
  get: () => Promise<RoundReview | null>,
  opts: { intervalMs?: number; maxPolls?: number; sleep?: (ms: number) => Promise<void>; onUpdate?: (r: RoundReview) => void; shouldStop?: () => boolean } = {},
): Promise<RoundReview | null> {
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>(r => setTimeout(r, ms)))
  let last: RoundReview | null = null
  for (let i = 0; i < (opts.maxPolls ?? 150); i++) {
    if (opts.shouldStop?.()) return last
    const r = await get()
    if (r) { last = r; opts.onUpdate?.(r) }
    if (isDone(r)) return r
    await sleep(opts.intervalMs ?? 4000)
  }
  return last
}

type KillLike = { timeSinceGameStartMillis?: unknown; videoOffsetMs?: unknown }

/**
 * Game time → this recording's time, from the kill nearest in game time that carries both clocks.
 * Null when no kill has both (nothing recorded to seek to).
 */
export function gameToVideoMs(gameMs: number, matchData: Record<string, unknown> | null): number | null {
  const kills = Array.isArray(matchData?.killEvents) ? (matchData!.killEvents as KillLike[]) : []
  let best: { gap: number; offset: number } | null = null
  for (const k of kills) {
    const g = k?.timeSinceGameStartMillis
    const v = k?.videoOffsetMs
    if (typeof g !== 'number' || typeof v !== 'number' || !Number.isFinite(g) || !Number.isFinite(v)) continue
    const gap = Math.abs(g - gameMs)
    if (!best || gap < best.gap) best = { gap, offset: v - g }
  }
  return best ? Math.max(0, Math.round(gameMs + best.offset)) : null
}

/**
 * Fixes with evidence on this recording's clock. Video reviews pass through; replay-only reviews
 * (game clock) are converted, and a time that can't be placed on the recording is dropped.
 */
export function fixesOnRecording(review: Pick<RoundReview, 'fixes' | 'timeline'>, matchData: Record<string, unknown> | null): RoundReviewFix[] {
  const fixes = review.fixes ?? []
  if (review.timeline !== 'game_clock') return fixes
  return fixes.map(f => ({
    ...f,
    evidence_ms: (f.evidence_ms ?? []).map(ms => gameToVideoMs(ms, matchData)).filter((ms): ms is number => ms != null),
  }))
}

/** View rules for the Coach "one loop" (UXR1206-D1): trend bars, the three match slots and the rank line. Pure. */
import { FOCUS_DONE_STREAK, focusLeftLine, pctText, type ActiveFocus } from '../../../lib/active-focus'
import { rankSummary, type RankSnapshot } from '../progress/progress-chart'

export interface TrendBar { key: string; height: number; now: boolean; label: string }

/** Bars for the last matches (oldest first) and where the target line sits, both 0–100 of the box height. */
export function trendBars(f: Pick<ActiveFocus, 'trend' | 'target' | 'habit'>): { bars: TrendBar[]; targetAt: number } {
  const top = Math.max(f.target, ...f.trend.map(t => t.share), 0.05) * 1.15
  const bars = f.trend.map((t, i) => ({
    key: t.matchId,
    height: Math.max(3, Math.round((t.share / top) * 100)),
    now: i === f.trend.length - 1,
    label: `${t.count != null ? `${t.count} ${t.count === 1 ? f.habit.one : f.habit.many}` : `${Math.round(t.share * 100)}%`}${t.hit ? ', on target' : ''}`,
  }))
  return { bars, targetAt: Math.round((f.target / top) * 100) }
}

/** `value`: the right-hand text when it isn't "on target" / "waiting" (before/after rows). */
export interface MatchSlot { label: string; state: 'hit' | 'waiting'; value?: string }

const WAITING = ['Next match', 'Match after', 'Third match']

/**
 * The run of matches the focus needs: the ones on target so far, then the ones still to play. Newer API
 * (judged before vs now): before, now and the matches until it's judged instead.
 */
export function afterSlots(f: Pick<ActiveFocus, 'streak'> & Pick<Partial<ActiveFocus>, 'beforeAfter'>): MatchSlot[] {
  const ba = f.beforeAfter
  if (ba) {
    const rows: MatchSlot[] = [
      { label: 'Before', state: 'waiting', value: pctText(ba.before) },
      ba.now != null && ba.matches > 0
        ? { label: `Now, over ${ba.matches} ${ba.matches === 1 ? 'match' : 'matches'}`, state: ba.clears ? 'hit' : 'waiting', value: pctText(ba.now) }
        : { label: 'Now', state: 'waiting', value: 'from your next match' },
    ]
    if (ba.untilVerdict > 0) rows.push({ label: 'Until it\'s judged', state: 'waiting', value: `${ba.untilVerdict} ${ba.untilVerdict === 1 ? 'match' : 'matches'}` })
    return rows
  }
  const hits = Math.min(f.streak, FOCUS_DONE_STREAK)
  return Array.from({ length: FOCUS_DONE_STREAK }, (_, i) => (i < hits
    ? { label: `Match ${i + 1} in a row`, state: 'hit' as const }
    : { label: WAITING[i - hits] ?? 'Later match', state: 'waiting' as const }))
}

export function matchesLeftLine(n: number): string {
  return n === 1 ? '1 match left' : `${n} matches left`
}

/** "Now Platinum 3 · Peak Diamond 2" from the player's rank history; '' when there is none. */
export function rankLine(rows: readonly RankSnapshot[] | null | undefined): string {
  if (!rows?.length) return ''
  const now = rows[rows.length - 1]?.rank
  const sum = rankSummary([...rows])
  const peak = sum?.peak.rank
  if (!now) return ''
  if (!peak || sum?.atPeak || peak === now) return `Now ${now} · at your peak`
  return `Now ${now} · Peak ${peak}`
}

/**
 * Warm-up on Coach reads the same focus as everything else: the focus drill, shorter. Null without
 * a focus (the old warm-up line stays).
 */
export function warmupFor(focus: Pick<ActiveFocus, 'habit'> | null | undefined, drillName: string | null | undefined): { title: string; sub: string } | null {
  if (!focus) return null
  if (drillName) return { title: `${drillName} · a short run before you queue`, sub: `For your focus: ${focus.habit.label.toLowerCase()}.` }
  return { title: `Before you queue: ${focus.habit.tip}`, sub: `Your focus: ${focus.habit.label.toLowerCase()}. No trainer drill for it yet, so warm up with any aim drill.` }
}

/** Plan (Progress) leads with the same focus: "Your focus: untraded deaths · 2 matches left". */
export function planFocusLine(focus: Pick<ActiveFocus, 'habit' | 'matchesLeft'> & Partial<Pick<ActiveFocus, 'sample' | 'beforeAfter'>> | null | undefined): string {
  if (!focus) return ''
  const left = focus.sample || focus.beforeAfter ? focusLeftLine({ ...focus, sample: focus.sample ?? null }) : matchesLeftLine(focus.matchesLeft)
  return `Your focus: ${focus.habit.label.toLowerCase()} · ${left}`
}

/**
 * Y27 #1548: the rank-up review ask in the desktop app. The API decides everything about the
 * player (GET /api/reviews/check-eligibility: eligible, rank_up, rank_up_prompt_shown, reward)
 * and its server switch `desktop_ask` (off by default). This file only adds the desktop's
 * "Not now" memory, so the ask never blocks the app and comes back at most once.
 */

/** The existing review form on the website (opened signed in, in the app's web window). */
export const REVIEW_FORM_PATH = '/profile?tab=account#leave-review'
/** After the ask is shown and not answered ("Not now", or ignored), it may come back once, this much later. */
export const REVIEW_ASK_SNOOZE_MS = 3 * 24 * 60 * 60 * 1000
/** Most times one player is asked on this device: the first ask and one reminder. */
export const REVIEW_ASK_MAX_SHOWS = 2
/** Wait after the app opens before asking, so it never competes with start-up. */
export const REVIEW_ASK_START_DELAY_MS = 20_000

export interface ReviewAskRankUp {
  from: string
  to: string
  tiers?: number
}

export interface ReviewAskReward {
  kind: string
  days: number
}

export interface ReviewAskEligibility {
  eligible?: boolean
  rank_up?: ReviewAskRankUp | null
  rank_up_prompt_shown?: boolean
  reward?: ReviewAskReward | null
  desktop_ask?: boolean
}

/** What this device remembers per account. */
export interface ReviewAskMemory {
  /** snoozed: shown, not answered yet. done: reviewed or "Don't ask again". */
  status: 'snoozed' | 'done'
  until?: number
  shows: number
}

export type ReviewAskDecision = 'hide' | 'show_first' | 'show_again'

export function reviewAskStorageKey(userId: string | number): string {
  return `upforge.reviewAsk:${userId}`
}

export function parseReviewAskMemory(raw: string | null | undefined): ReviewAskMemory | null {
  if (!raw) return null
  try {
    const v = JSON.parse(raw) as Partial<ReviewAskMemory>
    if (v?.status !== 'snoozed' && v?.status !== 'done') return null
    return {
      status: v.status,
      until: typeof v.until === 'number' ? v.until : undefined,
      shows: typeof v.shows === 'number' && v.shows >= 0 ? v.shows : 0,
    }
  } catch {
    return null
  }
}

/**
 * Show only when the server switch is on, the player may review, and the API has a recent climb.
 * The first ask needs the API to say it was never shown (on the website or here). An unanswered
 * ask comes back once, after the snooze, even though the API now remembers the first one.
 */
export function reviewAskDecision(
  res: ReviewAskEligibility | null | undefined,
  memory: ReviewAskMemory | null,
  now: number,
): ReviewAskDecision {
  if (!res || res.desktop_ask !== true || res.eligible !== true) return 'hide'
  if (!res.rank_up?.from || !res.rank_up?.to) return 'hide'
  if (memory?.status === 'done') return 'hide'
  if (memory?.status === 'snoozed') {
    if (memory.shows >= REVIEW_ASK_MAX_SHOWS) return 'hide'
    return (memory.until ?? 0) <= now ? 'show_again' : 'hide'
  }
  return res.rank_up_prompt_shown === true ? 'hide' : 'show_first'
}

/** Remember a shown ask: it counts as snoozed until the player answers ("Not now" keeps it so). */
export function afterShown(memory: ReviewAskMemory | null, now: number): ReviewAskMemory {
  const shows = (memory?.status === 'snoozed' ? memory.shows : 0) + 1
  return { status: 'snoozed', until: now + REVIEW_ASK_SNOOZE_MS, shows }
}

/** "Leave a review" or "Don't ask again": never ask on this device again. */
export function afterAnswered(memory: ReviewAskMemory | null): ReviewAskMemory {
  return { status: 'done', shows: memory?.shows ?? 0 }
}

/** "2 weeks of Pro" / "1 week of Pro" / "10 days of Pro"; null when there is no reward. */
export function reviewRewardLabel(reward: ReviewAskReward | null | undefined): string | null {
  if (!reward || reward.kind !== 'pro_days' || !(reward.days >= 1)) return null
  const d = Math.floor(reward.days)
  if (d % 7 === 0) return `${d / 7} week${d === 7 ? '' : 's'} of Pro`
  return `${d} day${d === 1 ? '' : 's'} of Pro`
}

/** Plain words. No claim about why the player climbed. */
export function reviewAskCopy(rankUp: ReviewAskRankUp, reward: ReviewAskReward | null | undefined): { title: string; body: string } {
  const label = reviewRewardLabel(reward)
  return {
    title: `You went ${rankUp.from} → ${rankUp.to}. Nice climb.`,
    body: label
      ? `Got a minute to review UpForge? Any honest review, good or bad, gets you ${label} free.`
      : 'Got a minute to review UpForge? A sentence or two helps other players decide.',
  }
}

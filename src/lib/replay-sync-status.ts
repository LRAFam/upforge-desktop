import type { ReplaySyncSummary, ReplayUsage } from '../../electron/main/valorant-replay-sync'

/** Day and month, e.g. "3 Jan". */
export const replayDate = (ms: number): string => new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })

/** Share of the replay limit used before Settings mentions it (and the next plan). */
export const NEAR_LIMIT = 0.8

function nearLimit(u: ReplayUsage | null): u is ReplayUsage & { limit: number } {
  return !!u && !u.unlimited && u.limit != null && u.limit > 0 && u.used >= Math.ceil(u.limit * NEAR_LIMIT)
}

/** One line for Settings: what replay sync is doing, when it last saved a replay, and why not if stuck. */
export function replaySyncStatusLine(s: ReplaySyncSummary, relative: (iso: string) => string, date: (ms: number) => string = replayDate): string {
  if (s.health === 'off') return s.message
  const u = s.usage ?? null
  if (s.health === 'paused' && s.pausedUntilMs != null) {
    const used = u && !u.unlimited && u.limit != null ? ` (${u.used} of ${u.limit} used this month)` : ''
    return `Replays paused until ${date(s.pausedUntilMs)}${used}.`
  }
  const resets = u?.resetsAt ? Date.parse(u.resetsAt) : NaN
  const usage = nearLimit(u) ? `${u.used} of ${u.limit} replays used${Number.isFinite(resets) ? ` — resets ${date(resets)}` : ''}.` : null
  const last = s.lastUploadMs != null ? `Last replay saved ${relative(new Date(s.lastUploadMs).toISOString()).toLowerCase()}.` : null
  const week = s.uploadedThisWeek > 0 && !usage ? `${s.uploadedThisWeek} this week.` : null
  if (s.health === 'ok') return ['Replays are syncing.', last, week, usage].filter(Boolean).join(' ')
  return [s.message, last, usage].filter(Boolean).join(' ')
}

/**
 * The upgrade link next to the status line: only when paused or at 80 % of the limit, and only when the API
 * names a bigger plan (none on the top plan, none for admins). Plan names and numbers come from the API.
 */
export function replayUpgradeOffer(s: ReplaySyncSummary): { label: string; tier: 'plus' | 'pro' } | null {
  if (s.health === 'off') return null
  const u = s.usage ?? null
  if (!u || u.unlimited || !u.nextPlan || u.nextPlanLimit == null) return null
  const tier = u.nextPlanTier === 'premium' ? 'plus' : u.nextPlanTier === 'pro' ? 'pro' : null
  if (!tier) return null
  if (s.health !== 'paused' && !nearLimit(u)) return null
  return { label: `Upgrade to ${u.nextPlan} for ${u.nextPlanLimit}`, tier }
}

/** "Full replay file kept until 3 Jan." for a match's replay, or null when it is kept (or already removed). */
export function rawKeptLine(rawKeptUntil: string | null | undefined, date: (ms: number) => string = replayDate): string | null {
  const ms = rawKeptUntil ? Date.parse(rawKeptUntil) : NaN
  return Number.isFinite(ms) ? `Full replay file kept until ${date(ms)}.` : null
}

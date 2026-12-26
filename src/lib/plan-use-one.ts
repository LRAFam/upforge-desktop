/**
 * Sidebar plan line → "Use one now" (UXQ1225-D04). A paid player with AI reports left gets one click
 * to their hardest recent ranked match in the app, where "Get AI coaching" says it uses 1 and the
 * player starts it themselves (the existing monthly cap; nothing runs on its own).
 */
import { hardestRecentMatch, type FirstPaidUseRow } from './first-paid-use'
import { isUnlimitedQuota } from './quota-display'

export interface PlanUser {
  tier?: string | null
  is_admin?: boolean | null
  analysis_stats?: { total?: number | null; limit?: number | null } | null
}

/** Paid plan with monthly AI reports still left (admin / no-cap accounts: no nudge). */
export function canUseOneFromPlan(u: PlanUser | null | undefined): boolean {
  if (!u || u.is_admin) return false
  const tier = (u.tier ?? 'free').toLowerCase()
  if (tier === 'free' || tier === 'admin') return false
  const total = u.analysis_stats?.total
  const limit = u.analysis_stats?.limit
  if (typeof total !== 'number' || typeof limit !== 'number' || isUnlimitedQuota(limit)) return false
  return limit - total > 0
}

/** Where the click goes: the hardest recent match's report, else the match list. */
export function useOneTarget(rows: readonly FirstPaidUseRow[] | null | undefined, now: Date = new Date()): string {
  return hardestRecentMatch(rows, now, 'sidebar')?.to ?? '/recordings'
}

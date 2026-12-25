/**
 * Scheduled cancel in the app (UXQ1225-D08): "Plus until 3 Jan" in the sidebar and one Home row
 * with the end date, the reports still left, and Keep my plan (same API as the web plan page).
 */
import { reactive } from 'vue'

export interface PlanEnding { endsAt: string }

/** "3 Jan" */
export function shortDay(iso: string): string {
  const t = new Date(iso)
  return Number.isFinite(t.getTime()) ? t.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : ''
}

export function planDisplayName(tier: string | null | undefined): string {
  const t = (tier ?? '').toLowerCase()
  if (t === 'premium' || t === 'plus') return 'Plus'
  if (t === 'pro') return 'Pro'
  return ''
}

/** Sidebar: "Plus until 3 Jan" (the reports part is added by the sidebar). */
export function endingPlanName(tier: string | null | undefined, ending: PlanEnding | null): string | null {
  const name = planDisplayName(tier)
  const day = ending ? shortDay(ending.endsAt) : ''
  return name && day ? `${name} until ${day}` : null
}

/** Home: "Your Plus ends on 3 Jan. You still have 4 AI reports." */
export function endingHomeLine(tier: string | null | undefined, ending: PlanEnding | null, used: number | null | undefined, limit: number | null | undefined): string | null {
  const name = planDisplayName(tier)
  const day = ending ? shortDay(ending.endsAt) : ''
  if (!name || !day) return null
  const first = `Your ${name} ends on ${day}.`
  if (typeof limit !== 'number' || typeof used !== 'number' || limit <= 0 || limit >= 9999) return first
  const left = Math.max(0, limit - used)
  if (left === 0) return first
  return `${first} You still have ${left} AI ${left === 1 ? 'report' : 'reports'}.`
}

/** Read GET /api/payment/subscription at most this often (it reads Stripe). */
export const PLAN_STATUS_MIN_INTERVAL_MS = 10 * 60 * 1000

export const planEnding = reactive<{ ending: PlanEnding | null; checkedAt: number; keeping: boolean; message: string; failed: boolean }>({
  ending: null, checkedAt: 0, keeping: false, message: '', failed: false,
})

/** Only paid players with a plan of their own can have a scheduled cancel. */
export async function refreshPlanEnding(tier: string | null | undefined, opts: { force?: boolean; now?: number } = {}): Promise<void> {
  const now = opts.now ?? Date.now()
  if (!planDisplayName(tier)) { planEnding.ending = null; return }
  if (!opts.force && planEnding.checkedAt && now - planEnding.checkedAt < PLAN_STATUS_MIN_INTERVAL_MS) return
  planEnding.checkedAt = now
  const res = await window.api?.billing?.planStatus?.().catch(() => null)
  if (!res?.ok) return
  planEnding.ending = res.cancelScheduled && res.endsAt ? { endsAt: res.endsAt } : null
}

export const KEEP_PLAN_PATH = '/profile?tab=plan&keep=1'

/** One tap: undo the scheduled cancel in the app. Missing endpoint → the web plan page. */
export async function keepPlanNow(): Promise<void> {
  if (planEnding.keeping) return
  planEnding.keeping = true
  planEnding.message = ''
  planEnding.failed = false
  try {
    const res = await window.api?.billing?.keepPlan?.().catch(() => null)
    if (res?.ok) {
      planEnding.ending = null
      planEnding.message = res.renewsAt ? `Kept. Your plan renews on ${shortDay(res.renewsAt)}.` : 'Kept. Your plan renews as normal.'
      return
    }
    if (res && res.fallback) {
      await window.api?.app?.openWebShell?.(KEEP_PLAN_PATH).catch(() => null)
      return
    }
    planEnding.failed = true
    planEnding.message = res && !res.fallback ? res.message : 'Couldn’t keep your plan right now. Nothing was changed. Try again.'
  } finally {
    planEnding.keeping = false
  }
}

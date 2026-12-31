/**
 * Scheduled cancel in the app (UXQ1225-D08): read whether the player's own plan is set to end
 * (GET /api/payment/subscription, read-only) and undo it with POST /api/subscription/keep — the
 * same two calls the website's plan page uses. Pure parsers here; IPC in ipc/auth-ipc.ts.
 */

export type PlanStatus =
  | { ok: true; cancelScheduled: boolean; endsAt: string | null }
  | { ok: false }

export type KeepPlanReply =
  | { ok: true; renewsAt: string | null }
  | { ok: false; fallback: true }
  | { ok: false; fallback: false; message: string }

export const KEEP_PLAN_ERROR = 'Couldn’t keep your plan right now. Nothing was changed. Try again.'

const isIso = (v: unknown): v is string => typeof v === 'string' && Number.isFinite(Date.parse(v))

export function parsePlanStatus(res: { status: number; data: unknown } | null): PlanStatus {
  if (!res || res.status !== 200) return { ok: false }
  const sub = (res.data as { subscription?: unknown } | null)?.subscription as
    | { status?: unknown; cancel_at_period_end?: unknown; ends_at?: unknown; current_period_end?: unknown }
    | null
    | undefined
  if (!sub) return { ok: true, cancelScheduled: false, endsAt: null }
  const live = sub.status === 'active' || sub.status === 'trialing' || sub.status === 'past_due'
  const scheduled = live && sub.cancel_at_period_end === true
  const end = isIso(sub.ends_at) ? sub.ends_at : isIso(sub.current_period_end) ? sub.current_period_end : null
  return { ok: true, cancelScheduled: scheduled, endsAt: scheduled ? end : null }
}

export function parseKeepPlan(res: { status: number; data: unknown } | null): KeepPlanReply {
  // Endpoint missing on this server: the web plan page (Manage billing → Renew) does the same.
  if (res && (res.status === 404 || res.status === 405)) return { ok: false, fallback: true }
  const data = (res?.data ?? null) as { success?: unknown; kept?: unknown; renews_at?: unknown; message?: unknown } | null
  if (res && res.status === 200 && data?.success === true && data.kept !== false) {
    return { ok: true, renewsAt: isIso(data.renews_at) ? data.renews_at : null }
  }
  const message = typeof data?.message === 'string' && data.message ? data.message : KEEP_PLAN_ERROR
  return { ok: false, fallback: false, message }
}

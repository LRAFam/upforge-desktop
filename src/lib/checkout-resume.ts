/**
 * Plan checkout opened in the browser → when the plan lands (main process watch) or the website's
 * return page opens upforge://checkout/complete, put the player back on the screen they paid from and
 * say the plan is on. One remembered screen at a time, kept for 15 minutes (the length of the watch).
 */
import { reactive } from 'vue'

export const CHECKOUT_RESUME_TTL_MS = 15 * 60 * 1000
/** How long the "Plus is on" line stays before it hides itself. */
export const CHECKOUT_NOTICE_MS = 12_000

export interface CheckoutSpot { path: string; source: string; at: number }

export const checkoutResume = reactive<{ spot: CheckoutSpot | null; notice: string }>({ spot: null, notice: '' })

/** Remember where the player was when a plan checkout opened (route fullPath + upgrade button). */
export function rememberCheckoutSpot(path: string, source: string, now = Date.now()): void {
  if (typeof path !== 'string' || !path.startsWith('/') || path.startsWith('//')) return
  checkoutResume.spot = { path: path.slice(0, 500), source: String(source ?? '').slice(0, 80), at: now }
}

function liveSpot(now: number): CheckoutSpot | null {
  const spot = checkoutResume.spot
  if (spot && now - spot.at > CHECKOUT_RESUME_TTL_MS) checkoutResume.spot = null
  return checkoutResume.spot
}

/** The screen to go back to, or null when there is none or the player is already on it. */
export function checkoutReturnPath(currentPath: string, now = Date.now()): string | null {
  const spot = liveSpot(now)
  return spot && spot.path !== currentPath ? spot.path : null
}

/** One short line. The video coach / review buttons get the next step too. */
export function checkoutPaidNotice(plan: unknown, source: string | null | undefined): string {
  const name = plan === 'Pro' ? 'Pro' : 'Plus'
  return /(^|:)vod_/.test(source ?? '') ? `${name} is on. Ask your question.` : `${name} is on.`
}

/** Plan landed: set the confirmation line and forget the spot. Returns the line. */
export function finishCheckout(plan: unknown, now = Date.now()): string {
  const notice = checkoutPaidNotice(plan, liveSpot(now)?.source)
  checkoutResume.spot = null
  checkoutResume.notice = notice
  return notice
}

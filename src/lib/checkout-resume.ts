/**
 * Plan checkout opened in the browser → when the plan lands (main process watch) or the website's
 * return page opens upforge://checkout/complete, put the player back on the screen they paid from and
 * say the plan is on. One remembered screen at a time, kept for 15 minutes (the length of the watch).
 * The "Plus is on" line stays until the player closes it, with one real thing to use the plan on
 * (UXQ1225-D02): their hardest recent match, or what to do when there is none yet.
 */
import { reactive } from 'vue'
import { hardestRecentMatch, type FirstPaidUseRow, type HardestMatch } from './first-paid-use'

export const CHECKOUT_RESUME_TTL_MS = 15 * 60 * 1000

export interface CheckoutSpot { path: string; source: string; at: number }

/** What to do first with the new plan. `match` null = no recent scored match yet. */
export interface FirstUse { match: HardestMatch | null }

export const checkoutResume = reactive<{ spot: CheckoutSpot | null; notice: string; firstUse: FirstUse | null }>({ spot: null, notice: '', firstUse: null })

/** Shown with the line when there is no recent match to start with. */
export const NO_MATCH_YET = 'Play one game. Its report shows up here when it ends.'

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

/** The video coach sources already have their next step (ask the question). */
let firstUseWanted = false

/** Plan landed: set the confirmation line and forget the spot. Returns the line. */
export function finishCheckout(plan: unknown, now = Date.now()): string {
  const source = liveSpot(now)?.source
  const notice = checkoutPaidNotice(plan, source)
  checkoutResume.spot = null
  checkoutResume.notice = notice
  checkoutResume.firstUse = null
  firstUseWanted = !/(^|:)vod_/.test(source ?? '')
  return notice
}

/**
 * After finishCheckout: add the first thing to use the plan on (only while that same line is up).
 * `rows` = GET /api/match-reports (null when it could not be read: then show nothing extra).
 */
export function setFirstUse(notice: string, rows: readonly FirstPaidUseRow[] | null, now: Date = new Date()): void {
  if (!firstUseWanted || checkoutResume.notice !== notice || rows === null) return
  checkoutResume.firstUse = { match: hardestRecentMatch(rows, now) }
}

export function dismissCheckoutNotice(): void {
  checkoutResume.notice = ''
  checkoutResume.firstUse = null
}


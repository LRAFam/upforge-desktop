/**
 * Upgrade buttons → payment without logging in again.
 *
 * - A specific plan or report pack: ask the API (already authenticated) for a Stripe
 *   Checkout session and open it in the user's browser.
 * - Anything else, or if checkout can't be created: open the pricing page in the in-app
 *   web shell, which carries the desktop login.
 * - Plus asking for Pro: the API refuses a second subscription (409, step_up_available). Show the
 *   price for today, and on one confirm switch the same subscription to Pro in place.
 * - A report pack is a one-time buy: the API refuses it (422) without the no-refund consent.
 *   Without a ticked consent from the app, open the pack on the pricing page (#reports), where the
 *   player reads the terms and ticks the box; never post a pack checkout without consent.
 */

import { isPurchaseConsentBody, type PurchaseConsentBody } from '../../src/lib/purchase-consent'
import { sheetCheckoutSource } from '../../src/lib/upgrade-sheet'

export type CheckoutIntent =
  | { kind: 'plan'; tier: 'plus' | 'pro' }
  | { kind: 'pack'; consent?: PurchaseConsentBody }
  | { kind: 'browse'; path?: string }

/** Plus → Pro price check from GET /api/subscription/step-up. */
export interface StepUpOffer {
  to_name: string
  amount_cents: number
  interval: 'month' | 'year'
  monthly_reports: number
  due_now_cents: number
  currency: string
  proration_date: number
}

export interface StepUpDialog {
  /** Ask once; true = switch now. */
  confirm: (text: StepUpConfirmText) => Promise<boolean>
  /** The switch did not go through; nothing changed. */
  failed: (message: string) => Promise<void> | void
}

export interface StepUpConfirmText {
  title: string
  message: string
  detail: string
  confirmLabel: string
  cancelLabel: string
}

export interface CheckoutDeps {
  /** POST to the API with the user's token; null when logged out. */
  post: ((path: string, body: Record<string, unknown>) => Promise<{ status: number; data: unknown }>) | null
  /** GET from the API with the user's token (needed for Plus → Pro in place). */
  get?: ((path: string) => Promise<{ status: number; data: unknown }>) | null
  stepUpDialog?: StepUpDialog
  /** The plan changed in place: refresh the profile and show what unlocked. */
  onPlanChanged?: () => Promise<void> | void
  openExternal: (url: string) => Promise<void> | void
  /** Open an upforge.gg path in the logged-in web shell. */
  openWebPath: (path: string) => Promise<void> | void
  trackUpgradeClicked: (source: string) => void
  /** A plan picked on the in-app upgrade sheet (the sheet already counted the Upgrade click). */
  trackPlanSelected?: (source: string, tier: 'plus' | 'pro') => void
}

export interface CheckoutOptions {
  /** 'sheet' = chosen on the in-app upgrade sheet. */
  via?: 'sheet'
}

export interface CheckoutResult {
  ok: boolean
  opened: 'stripe' | 'pricing' | 'billing' | 'step_up'
  reason?: string
}

const DEFAULT_PRICING_PATH = '/pricing'
/** The player's plan on the web (signed in through the web shell). */
export const BILLING_PATH = '/profile?tab=plan'
const STEP_UP_PATH = '/api/subscription/step-up'
const STEP_UP_FAILED = 'Your plan could not be changed right now. Nothing was charged.'
/** The report pack and its no-refund box on the pricing page. */
export const PACK_PRICING_PATH = '/pricing#reports'

/** Only relative upforge paths are accepted for the web shell. */
export function safeWebPath(path: string | undefined): string {
  if (!path || !path.startsWith('/') || path.startsWith('//')) return DEFAULT_PRICING_PATH
  return path
}

function money(cents: number, currency: string): string {
  const amount = (cents / 100).toFixed(2)
  return currency.toLowerCase() === 'usd' ? `$${amount}` : `${amount} ${currency.toUpperCase()}`
}

export function isStepUpOffer(v: unknown): v is StepUpOffer {
  const o = v as Partial<StepUpOffer> | null
  return !!o && typeof o.due_now_cents === 'number' && typeof o.amount_cents === 'number'
    && typeof o.proration_date === 'number' && (o.interval === 'month' || o.interval === 'year')
}

export function stepUpConfirmText(offer: StepUpOffer): StepUpConfirmText {
  const name = offer.to_name || 'Pro'
  const per = offer.interval === 'year' ? 'yr' : 'mo'
  const currency = offer.currency || 'usd'
  const today = offer.due_now_cents > 0
    ? `You pay ${money(offer.due_now_cents, currency)} today for the rest of this billing ${offer.interval}.`
    : 'Nothing to pay today.'
  const then = `Then ${name} is ${money(offer.amount_cents, currency)}/${per}`
    + (offer.monthly_reports > 0 ? `, with ${offer.monthly_reports} full AI reports a month.` : '.')
  return {
    title: `Switch to ${name}`,
    message: `Switch to ${name} now?`,
    detail: `${today} ${then}`,
    confirmLabel: `Switch to ${name}`,
    cancelLabel: 'Not now',
  }
}

/** Plus → Pro on the same subscription. Null = could not offer it here (caller falls back to billing). */
async function stepUp(deps: CheckoutDeps): Promise<CheckoutResult | null> {
  if (!deps.get || !deps.post || !deps.stepUpDialog) return null
  let offer: unknown
  try {
    const res = await deps.get(STEP_UP_PATH)
    offer = res.status === 200 && (res.data as { available?: unknown } | null)?.available
      ? (res.data as { offer?: unknown }).offer
      : null
  } catch {
    offer = null
  }
  if (!isStepUpOffer(offer)) return null
  if (!(await deps.stepUpDialog.confirm(stepUpConfirmText(offer)))) {
    return { ok: true, opened: 'step_up', reason: 'step_up_not_now' }
  }
  let res: { status: number; data: unknown }
  try {
    res = await deps.post(STEP_UP_PATH, { proration_date: offer.proration_date })
  } catch {
    res = { status: 0, data: null }
  }
  if (res.status === 200 && (res.data as { success?: unknown } | null)?.success === true) {
    await deps.onPlanChanged?.()
    return { ok: true, opened: 'step_up' }
  }
  const error = (res.data as { error?: unknown } | null)?.error
  await deps.stepUpDialog.failed(typeof error === 'string' && error ? error : STEP_UP_FAILED)
  return { ok: false, opened: 'step_up', reason: `step_up_failed_${res.status}` }
}

export function isStripeCheckoutUrl(url: unknown): url is string {
  if (typeof url !== 'string') return false
  try {
    const u = new URL(url)
    return u.protocol === 'https:' && (u.hostname === 'checkout.stripe.com' || u.hostname.endsWith('.stripe.com'))
  } catch {
    return false
  }
}

export async function startCheckout(
  intent: CheckoutIntent,
  source: string,
  deps: CheckoutDeps,
  options: CheckoutOptions = {},
): Promise<CheckoutResult> {
  const fromSheet = options.via === 'sheet'
  if (!fromSheet) deps.trackUpgradeClicked(source)
  else if (intent.kind === 'plan') deps.trackPlanSelected?.(source, intent.tier)

  const pricing = async (path: string, reason?: string): Promise<CheckoutResult> => {
    await deps.openWebPath(safeWebPath(path))
    return { ok: true, opened: 'pricing', reason }
  }

  if (intent.kind === 'browse') return pricing(intent.path ?? DEFAULT_PRICING_PATH)
  const fallbackPath = intent.kind === 'pack' ? PACK_PRICING_PATH : DEFAULT_PRICING_PATH
  if (!deps.post) return pricing(fallbackPath, 'logged_out')
  if (intent.kind === 'pack' && !isPurchaseConsentBody(intent.consent)) {
    return pricing(PACK_PRICING_PATH, 'consent_needed')
  }

  const [endpoint, body] = intent.kind === 'plan'
    // Same body as the website's plan buttons: monthly, and which button opened checkout (stored on the
    // Stripe session so created → completed splits by entry point). Creator discounts are applied by the
    // API from the player's own referral.
    ? ['/api/payment/subscription-checkout', {
        tier: intent.tier,
        billing: 'monthly',
        source: fromSheet ? sheetCheckoutSource(source) : source.slice(0, 80),
      }]
    : ['/api/payment/bundle-checkout', { bundle: '3-pack', accept_no_refund: true, accept_immediate_start: true }]

  let res: { status: number; data: unknown }
  try {
    res = await deps.post(endpoint, body)
  } catch {
    return pricing(fallbackPath, 'checkout_request_failed')
  }

  if (res.status === 409) {
    // Plus asking for Pro: switch in place instead of a second subscription.
    if (intent.kind === 'plan' && intent.tier === 'pro'
      && (res.data as { step_up_available?: unknown } | null)?.step_up_available === true) {
      const switched = await stepUp(deps)
      if (switched) return switched
    }
    // Already subscribed: send them to manage billing instead of a second subscription.
    await deps.openWebPath(BILLING_PATH)
    return { ok: true, opened: 'billing', reason: 'already_subscribed' }
  }

  const url = (res.data as { checkout_url?: unknown } | null)?.checkout_url
  if (res.status >= 200 && res.status < 300 && isStripeCheckoutUrl(url)) {
    await deps.openExternal(url)
    return { ok: true, opened: 'stripe' }
  }
  return pricing(fallbackPath, `checkout_unavailable_${res.status}`)
}

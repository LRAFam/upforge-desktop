/**
 * Upgrade buttons → payment without logging in again.
 *
 * - A specific plan or report pack: ask the API (already authenticated) for a Stripe
 *   Checkout session and open it in the user's browser.
 * - Anything else, or if checkout can't be created: open the pricing page in the in-app
 *   web shell, which carries the desktop login.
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

export interface CheckoutDeps {
  /** POST to the API with the user's token; null when logged out. */
  post: ((path: string, body: Record<string, unknown>) => Promise<{ status: number; data: unknown }>) | null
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
  opened: 'stripe' | 'pricing' | 'billing'
  reason?: string
}

const DEFAULT_PRICING_PATH = '/pricing'
const BILLING_PATH = '/profile-payments'
/** The report pack and its no-refund box on the pricing page. */
export const PACK_PRICING_PATH = '/pricing#reports'

/** Only relative upforge paths are accepted for the web shell. */
export function safeWebPath(path: string | undefined): string {
  if (!path || !path.startsWith('/') || path.startsWith('//')) return DEFAULT_PRICING_PATH
  return path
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

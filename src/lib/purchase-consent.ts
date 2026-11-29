/**
 * No-refund consent for the one-time purchases the app opens checkout for (report packs and
 * Coach Credits). The API refuses those checkouts with a 422 unless the body has
 * accept_no_refund + accept_immediate_start, and stores when they were given. The wording mirrors
 * the API's purchase terms (GET /api/billing/purchase-terms); keep it in step.
 * Subscriptions are not covered.
 */

export type DesktopPurchaseProduct = 'report_pack' | 'coach_credits'

export interface PurchaseTerms {
  included: string[]
  /** "No refunds once …." — what the tick box agrees to. */
  noRefund: string
  /** When we do refund, shown under the box. */
  exceptions: string
  immediateStart: string
}

export type PurchaseConsentBody = { accept_no_refund: true; accept_immediate_start: true }

const CREDITS_NOW =
  'Your credits are ready as soon as you pay. By ticking this you ask for them straight away and you understand you lose your 14-day right to cancel once you use one.'

export const PURCHASE_TERMS: Record<DesktopPurchaseProduct, PurchaseTerms> = {
  report_pack: {
    included: ['3 full-match AI reports', 'Credits never expire', 'One payment, no subscription'],
    noRefund: 'No refunds once you use a credit.',
    exceptions: 'If a report fails because of our systems, you get the credit back.',
    immediateStart: CREDITS_NOW,
  },
  coach_credits: {
    included: [
      'The Coach Credits in the pack you choose, for questions in Coach Chat',
      'Credits never expire',
      'One payment, no subscription',
    ],
    noRefund: 'No refunds once you use a credit.',
    exceptions: 'If an answer fails because of our systems, you get the credit back.',
    immediateStart: CREDITS_NOW,
  },
}

export const REFUND_TERMS_URL = 'https://upforge.gg/terms#refunds-and-cancellation'

/** The one box's label: no refunds once used + immediate supply + losing the 14-day right. */
export function consentLabel(terms: PurchaseTerms): string {
  return `${terms.noRefund} ${terms.immediateStart}`
}

/** Both consents when the box is ticked, else null (nothing is sent to checkout). */
export function purchaseConsentBody(ticked: boolean): PurchaseConsentBody | null {
  return ticked ? { accept_no_refund: true, accept_immediate_start: true } : null
}

/** Main-process check on what the renderer sent: exactly both consents, nothing else. */
export function isPurchaseConsentBody(value: unknown): value is PurchaseConsentBody {
  if (!value || typeof value !== 'object') return false
  const body = value as Record<string, unknown>
  return Object.keys(body).length === 2 && body.accept_no_refund === true && body.accept_immediate_start === true
}

export const CONSENT_MISSING_ERROR = 'Tick the no-refund box before you buy.'

import { describe, expect, it } from 'vitest'
import { PURCHASE_TERMS, consentLabel, isPurchaseConsentBody, purchaseConsentBody } from './purchase-consent'

describe('purchase consent (no refunds once a one-time purchase starts)', () => {
  it('sends both consents only when the box is ticked', () => {
    expect(purchaseConsentBody(false)).toBeNull()
    expect(purchaseConsentBody(true)).toEqual({ accept_no_refund: true, accept_immediate_start: true })
  })

  it('accepts exactly both consents in the main process', () => {
    expect(isPurchaseConsentBody({ accept_no_refund: true, accept_immediate_start: true })).toBe(true)
    for (const bad of [undefined, null, 'yes', {}, { accept_no_refund: true }, { accept_no_refund: 'true', accept_immediate_start: true }, { accept_no_refund: true, accept_immediate_start: true, bundle: 'x' }]) {
      expect(isPurchaseConsentBody(bad)).toBe(false)
    }
  })

  it('says what you get, no refunds once used, and that the 14-day right is lost', () => {
    for (const terms of Object.values(PURCHASE_TERMS)) {
      expect(terms.included.length).toBeGreaterThan(0)
      expect(consentLabel(terms)).toMatch(/^No refunds once .+lose your 14-day right to cancel/)
    }
    expect(PURCHASE_TERMS.report_pack.included[0]).toBe('3 full-match AI reports')
  })
})

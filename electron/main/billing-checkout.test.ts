import { describe, expect, it, vi } from 'vitest'
import { isStripeCheckoutUrl, safeWebPath, startCheckout, type CheckoutDeps } from './billing-checkout'

function deps(post: CheckoutDeps['post']) {
  return {
    post,
    openExternal: vi.fn(),
    openWebPath: vi.fn(),
    trackUpgradeClicked: vi.fn(),
  }
}

describe('startCheckout', () => {
  it('opens Stripe checkout for a plan without a web login', async () => {
    const post = vi.fn().mockResolvedValue({ status: 200, data: { checkout_url: 'https://checkout.stripe.com/c/pay/cs_test_1' } })
    const d = deps(post)
    const res = await startCheckout({ kind: 'plan', tier: 'plus' }, 'riot_link', d)
    expect(post).toHaveBeenCalledWith('/api/payment/subscription-checkout', { tier: 'plus', billing: 'monthly', source: 'riot_link' })
    expect(d.openExternal).toHaveBeenCalledWith('https://checkout.stripe.com/c/pay/cs_test_1')
    expect(d.openWebPath).not.toHaveBeenCalled()
    expect(d.trackUpgradeClicked).toHaveBeenCalledWith('riot_link')
    expect(res).toEqual({ ok: true, opened: 'stripe' })
  })

  it('a plan picked on the upgrade sheet counts as plan selected (not a second click) and is tagged in checkout', async () => {
    const post = vi.fn().mockResolvedValue({ status: 200, data: { checkout_url: 'https://checkout.stripe.com/c/pay/cs_test_3' } })
    const d = { ...deps(post), trackPlanSelected: vi.fn() }
    const res = await startCheckout({ kind: 'plan', tier: 'pro' }, 'settings', d, { via: 'sheet' })
    expect(post).toHaveBeenCalledWith('/api/payment/subscription-checkout', { tier: 'pro', billing: 'monthly', source: 'upgrade_sheet:settings' })
    expect(d.trackUpgradeClicked).not.toHaveBeenCalled()
    expect(d.trackPlanSelected).toHaveBeenCalledWith('settings', 'pro')
    expect(res).toEqual({ ok: true, opened: 'stripe' })

    // "See all plans" from the sheet: the pricing page, and no second Upgrade click either.
    const all = { ...deps(vi.fn()), trackPlanSelected: vi.fn() }
    await startCheckout({ kind: 'browse' }, 'settings', all, { via: 'sheet' })
    expect(all.openWebPath).toHaveBeenCalledWith('/pricing')
    expect(all.trackUpgradeClicked).not.toHaveBeenCalled()
    expect(all.trackPlanSelected).not.toHaveBeenCalled()
  })

  it('buys the report pack with both no-refund consents when the player ticked the box', async () => {
    const post = vi.fn().mockResolvedValue({ status: 200, data: { checkout_url: 'https://checkout.stripe.com/c/pay/cs_test_2' } })
    const d = deps(post)
    const consent = { accept_no_refund: true as const, accept_immediate_start: true as const }
    await startCheckout({ kind: 'pack', consent }, 'dashboard', d)
    expect(post).toHaveBeenCalledWith('/api/payment/bundle-checkout', { bundle: '3-pack', accept_no_refund: true, accept_immediate_start: true })
    expect(d.openExternal).toHaveBeenCalledOnce()
  })

  it('never posts a pack checkout without consent: opens the pack and its no-refund box instead', async () => {
    const post = vi.fn()
    const d = deps(post)
    const res = await startCheckout({ kind: 'pack' }, 'dashboard_reports', d)
    expect(post).not.toHaveBeenCalled()
    expect(d.openWebPath).toHaveBeenCalledWith('/pricing#reports')
    expect(res).toEqual({ ok: true, opened: 'pricing', reason: 'consent_needed' })

    // Anything but exactly both consents counts as no consent.
    const partial = deps(vi.fn())
    await startCheckout({ kind: 'pack', consent: { accept_no_refund: true } as never }, 'x', partial)
    expect(partial.post).not.toHaveBeenCalled()
    expect(partial.openWebPath).toHaveBeenCalledWith('/pricing#reports')
  })

  it('lands on the pack (not the top of pricing) if the API still refuses the pack with a 422', async () => {
    const d = deps(vi.fn().mockResolvedValue({ status: 422, data: { code: 'purchase_consent_required' } }))
    const consent = { accept_no_refund: true as const, accept_immediate_start: true as const }
    const res = await startCheckout({ kind: 'pack', consent }, 'x', d)
    expect(d.openExternal).not.toHaveBeenCalled()
    expect(d.openWebPath).toHaveBeenCalledWith('/pricing#reports')
    expect(res.reason).toBe('checkout_unavailable_422')
  })

  it('sends subscribers to billing instead of a second subscription', async () => {
    const d = deps(vi.fn().mockResolvedValue({ status: 409, data: { success: false } }))
    const res = await startCheckout({ kind: 'plan', tier: 'pro' }, 'x', d)
    expect(d.openWebPath).toHaveBeenCalledWith('/profile-payments')
    expect(res.opened).toBe('billing')
  })

  it('falls back to the logged-in pricing page when checkout is unavailable or logged out', async () => {
    const unavailable = deps(vi.fn().mockResolvedValue({ status: 503, data: { error: 'not configured' } }))
    expect((await startCheckout({ kind: 'plan', tier: 'plus' }, 'x', unavailable)).opened).toBe('pricing')
    expect(unavailable.openWebPath).toHaveBeenCalledWith('/pricing')

    const failed = deps(vi.fn().mockRejectedValue(new Error('network')))
    const consent = { accept_no_refund: true as const, accept_immediate_start: true as const }
    expect((await startCheckout({ kind: 'pack', consent }, 'x', failed)).reason).toBe('checkout_request_failed')
    expect(failed.openWebPath).toHaveBeenCalledWith('/pricing#reports')

    const loggedOut = deps(null)
    expect((await startCheckout({ kind: 'plan', tier: 'plus' }, 'x', loggedOut)).reason).toBe('logged_out')
    expect(loggedOut.openExternal).not.toHaveBeenCalled()
  })

  it('never opens a non-Stripe URL returned by the API', async () => {
    const d = deps(vi.fn().mockResolvedValue({ status: 200, data: { checkout_url: 'https://evil.example/pay' } }))
    const res = await startCheckout({ kind: 'plan', tier: 'plus' }, 'x', d)
    expect(d.openExternal).not.toHaveBeenCalled()
    expect(res.opened).toBe('pricing')
  })

  it('browse opens only relative upforge paths in the web shell', async () => {
    const d = deps(null)
    await startCheckout({ kind: 'browse', path: '/pricing#reports' }, 'x', d)
    expect(d.openWebPath).toHaveBeenCalledWith('/pricing#reports')
    expect(safeWebPath('https://evil.example')).toBe('/pricing')
    expect(safeWebPath('//evil.example')).toBe('/pricing')
    expect(isStripeCheckoutUrl('http://checkout.stripe.com/x')).toBe(false)
  })
})

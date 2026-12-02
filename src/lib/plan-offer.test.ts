import { describe, it, expect, beforeEach, vi } from 'vitest'
import { fetchPlanCatalogue, resetPlanCatalogueCache, upgradeOfferFor, type PlanCatalogue } from './plan-offer'

const catalogue: PlanCatalogue = {
  plans: [
    { id: 'premium', name: 'Plus', amount_cents: 999, currency: 'usd', reports_per_month: 5, checkout_available: true },
    { id: 'pro', name: 'Pro', amount_cents: 1999, currency: 'usd', reports_per_month: 15, checkout_available: true },
  ],
}

describe('upgradeOfferFor', () => {
  it('offers Plus with its price to free players', () => {
    expect(upgradeOfferFor('free', catalogue)).toEqual({
      tier: 'plus',
      label: 'Get Plus · $9.99/mo',
      line: 'Plus gives you 5 full AI reports a month.',
    })
  })

  it('offers Pro to Plus players (API tier "premium")', () => {
    expect(upgradeOfferFor('premium', catalogue)?.label).toBe('Get Pro · $19.99/mo')
    expect(upgradeOfferFor('premium', catalogue)?.tier).toBe('pro')
  })

  it('offers nothing to Pro players', () => {
    expect(upgradeOfferFor('pro', catalogue)).toBeNull()
  })

  it('never shows a price it could not read', () => {
    expect(upgradeOfferFor('free', null)).toEqual({ tier: 'plus', label: 'Get Plus', line: 'Plus adds more full AI reports every month.' })
  })

  it('drops the price when checkout is off', () => {
    const off = { plans: [{ ...catalogue.plans[0]!, checkout_available: false }] }
    expect(upgradeOfferFor('free', off)?.label).toBe('Get Plus')
  })
})

describe('fetchPlanCatalogue', () => {
  beforeEach(() => resetPlanCatalogueCache())

  it('reads plans from the public catalogue', async () => {
    const fetchImpl = vi.fn().mockResolvedValue({ ok: true, json: async () => catalogue })
    expect(await fetchPlanCatalogue(fetchImpl as unknown as typeof fetch)).toEqual(catalogue)
    expect(String(fetchImpl.mock.calls[0]![0])).toMatch(/\/api\/billing\/plans$/)
  })

  it('returns null on failure and retries next time', async () => {
    const fail = vi.fn().mockRejectedValue(new Error('offline'))
    expect(await fetchPlanCatalogue(fail as unknown as typeof fetch)).toBeNull()
    await Promise.resolve()
    const ok = vi.fn().mockResolvedValue({ ok: true, json: async () => catalogue })
    expect(await fetchPlanCatalogue(ok as unknown as typeof fetch)).toEqual(catalogue)
  })
})

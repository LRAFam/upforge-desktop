import { beforeEach, describe, expect, it, vi } from 'vitest'
import { claimNotesCapOfferSlot, fetchPlusDailyNotes, notesCapOffer, resetPlusDailyNotesCache } from './notes-cap-offer'
import type { PlanCatalogue } from './plan-offer'

const catalogue: PlanCatalogue = {
  plans: [
    { id: 'premium', name: 'Plus', amount_cents: 999, currency: 'usd', reports_per_month: 5, checkout_available: true },
    { id: 'pro', name: 'Pro', amount_cents: 1999, currency: 'usd', reports_per_month: 15, checkout_available: true },
  ],
}

describe('notesCapOffer', () => {
  it('offers Plus with live notes and price to a free player', () => {
    expect(notesCapOffer({ tier: 'free' }, catalogue, 10)).toEqual({ line: 'Plus gives you 10 coach notes a day, $9.99/month.', label: 'Get Plus' })
    expect(notesCapOffer({ tier: null }, catalogue, 10)?.label).toBe('Get Plus')
  })

  it('offers nothing to paid players or admins', () => {
    expect(notesCapOffer({ tier: 'premium' }, catalogue, 10)).toBeNull()
    expect(notesCapOffer({ tier: 'pro' }, catalogue, 10)).toBeNull()
    expect(notesCapOffer({ tier: 'free', is_admin: true }, catalogue, 10)).toBeNull()
    expect(notesCapOffer(null, catalogue, 10)).toBeNull()
  })

  it('leaves out numbers it could not read', () => {
    expect(notesCapOffer({ tier: 'free' }, null, null)).toEqual({ line: 'Plus gives you more coach notes every day.', label: 'Get Plus' })
  })

  it('hides the offer when Plus checkout is off', () => {
    const off = { plans: [{ ...catalogue.plans[0]!, checkout_available: false }] }
    expect(notesCapOffer({ tier: 'free' }, off, 10)).toBeNull()
  })
})

describe('claimNotesCapOfferSlot', () => {
  function store() {
    const m = new Map<string, string>()
    return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v) } }
  }

  it('shows on one report a day, keeps it on that report, and comes back the next day', () => {
    const s = store()
    const day1 = new Date(2026, 11, 12, 10)
    expect(claimNotesCapOfferSlot('m1', s, day1)).toBe(true)
    expect(claimNotesCapOfferSlot('m1', s, day1)).toBe(true)
    expect(claimNotesCapOfferSlot('m2', s, day1)).toBe(false)
    expect(claimNotesCapOfferSlot('m2', s, new Date(2026, 11, 13, 9))).toBe(true)
  })

  it('fails closed without storage', () => {
    expect(claimNotesCapOfferSlot('m1', null)).toBe(false)
    const broken = { getItem: () => { throw new Error('blocked') }, setItem: () => {} }
    expect(claimNotesCapOfferSlot('m1', broken)).toBe(false)
  })
})

describe('fetchPlusDailyNotes', () => {
  beforeEach(() => resetPlusDailyNotesCache())

  it('reads the Plus daily notes cap from the public plan limits', async () => {
    const fetchImpl = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ tiers: { premium: { ai_notes_per_day: { enabled: true, limit: 10 } } } }) })
    expect(await fetchPlusDailyNotes(fetchImpl as unknown as typeof fetch)).toBe(10)
    expect(String(fetchImpl.mock.calls[0]![0])).toContain('/api/plans/limits')
  })

  it('returns null on errors and does not keep the failure cached', async () => {
    const bad = vi.fn().mockResolvedValue({ ok: false })
    expect(await fetchPlusDailyNotes(bad as unknown as typeof fetch)).toBeNull()
    const good = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ tiers: { premium: { ai_notes_per_day: { limit: 10 } } } }) })
    expect(await fetchPlusDailyNotes(good as unknown as typeof fetch)).toBe(10)
  })
})

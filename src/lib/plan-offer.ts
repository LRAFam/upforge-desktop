/**
 * Upgrade offer with the real price, for walls where a player has run out of reports.
 * Prices come from the API's public catalogue (`GET /api/billing/plans`) so the app never
 * hard-codes an amount. If the catalogue can't be read, the offer has no price.
 */

const API_URL = (import.meta.env['VITE_API_URL'] as string | undefined) || 'https://api.upforge.gg'

export interface CataloguePlan {
  id: string
  name: string
  amount_cents: number
  currency: string
  reports_per_month: number
  checkout_available: boolean
}

export interface PlanCatalogue {
  plans: CataloguePlan[]
}

export interface PlanOffer {
  /** Checkout tier the API expects. */
  tier: 'plus' | 'pro'
  /** Button text, e.g. "Get Plus · $9.99/mo". */
  label: string
  /** One line saying what the plan adds, e.g. "Plus gives you 5 full AI reports a month." */
  line: string
}

let cached: Promise<PlanCatalogue | null> | null = null

export function fetchPlanCatalogue(fetchImpl: typeof fetch = fetch, timeoutMs = 4000): Promise<PlanCatalogue | null> {
  if (cached) return cached
  const load = (async () => {
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), timeoutMs)
    try {
      const res = await fetchImpl(`${API_URL}/api/billing/plans`, { headers: { Accept: 'application/json' }, signal: ctrl.signal })
      if (!res.ok) return null
      const body = (await res.json()) as Partial<PlanCatalogue> | null
      return Array.isArray(body?.plans) ? { plans: body.plans } : null
    } catch {
      return null
    } finally {
      clearTimeout(timer)
    }
  })()
  cached = load
  // A failed read should not stick for the whole session.
  void load.then(c => { if (!c) cached = null })
  return load
}

/** Test hook. */
export function resetPlanCatalogueCache(): void {
  cached = null
}

function formatPrice(cents: number, currency: string): string {
  const amount = (cents / 100).toFixed(2)
  return currency.toLowerCase() === 'usd' ? `$${amount}` : `${amount} ${currency.toUpperCase()}`
}

/**
 * The next plan up from the player's tier: free → Plus, Plus → Pro, Pro → none.
 * The API calls Plus `premium`; checkout calls it `plus`.
 */
export function upgradeOfferFor(userTier: string | null | undefined, catalogue: PlanCatalogue | null): PlanOffer | null {
  const tier = (userTier || 'free').toLowerCase()
  const target: { id: string; checkout: 'plus' | 'pro' } | null =
    tier === 'free' ? { id: 'premium', checkout: 'plus' }
      : tier === 'premium' || tier === 'plus' ? { id: 'pro', checkout: 'pro' }
        : null
  if (!target) return null
  const plan = catalogue?.plans.find(p => p.id === target.id)
  const name = plan?.name || (target.checkout === 'plus' ? 'Plus' : 'Pro')
  if (!plan || !plan.checkout_available || !(plan.amount_cents > 0)) {
    return { tier: target.checkout, label: `Get ${name}`, line: `${name} adds more full AI reports every month.` }
  }
  const reports = plan.reports_per_month
  return {
    tier: target.checkout,
    label: `Get ${name} · ${formatPrice(plan.amount_cents, plan.currency || 'usd')}/mo`,
    line: reports > 0
      ? `${name} gives you ${reports} full AI reports a month.`
      : `${name} adds more full AI reports every month.`,
  }
}

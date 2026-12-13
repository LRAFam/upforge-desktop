/**
 * Plus offer for a free player who has used today's free coach notes (match report).
 * Numbers come from the API: daily note caps from the public plan limits
 * (`GET /api/plans/limits`) and the price from the plan catalogue (`GET /api/billing/plans`).
 * If either can't be read, the line leaves that number out rather than guessing.
 * Shown on at most one match report a day.
 */
import type { PlanCatalogue } from './plan-offer'

const API_URL = (import.meta.env['VITE_API_URL'] as string | undefined) || 'https://api.upforge.gg'

export interface NotesCapOffer {
  /** e.g. "Plus gives you 10 coach notes a day, $9.99/month." */
  line: string
  /** Button text. */
  label: string
}

let cachedPlusNotes: Promise<number | null> | null = null

/** Plus's daily coach-note cap from the public plan limits, or null when it can't be read. */
export function fetchPlusDailyNotes(fetchImpl: typeof fetch = fetch, timeoutMs = 4000): Promise<number | null> {
  if (cachedPlusNotes) return cachedPlusNotes
  const load = (async () => {
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), timeoutMs)
    try {
      const res = await fetchImpl(`${API_URL}/api/plans/limits`, { headers: { Accept: 'application/json' }, signal: ctrl.signal })
      if (!res.ok) return null
      const body = (await res.json()) as { tiers?: { premium?: { ai_notes_per_day?: { enabled?: boolean; limit?: unknown } } } } | null
      const notes = body?.tiers?.premium?.ai_notes_per_day
      return notes?.enabled !== false && typeof notes?.limit === 'number' && notes.limit > 0 ? notes.limit : null
    } catch {
      return null
    } finally {
      clearTimeout(timer)
    }
  })()
  cachedPlusNotes = load
  void load.then(n => { if (n === null) cachedPlusNotes = null })
  return load
}

/** Test hook. */
export function resetPlusDailyNotesCache(): void {
  cachedPlusNotes = null
}

function formatPrice(cents: number, currency: string): string {
  const amount = (cents / 100).toFixed(2)
  return currency.toLowerCase() === 'usd' ? `$${amount}` : `${amount} ${currency.toUpperCase()}`
}

/** Only free players get the offer; paid players and admins get nothing. */
export function notesCapOffer(
  user: { tier?: string | null; is_admin?: boolean | null } | null | undefined,
  catalogue: PlanCatalogue | null,
  plusDailyNotes: number | null,
): NotesCapOffer | null {
  if (!user || user.is_admin) return null
  if ((user.tier || 'free').toLowerCase() !== 'free') return null
  const plan = catalogue?.plans.find(p => p.id === 'premium')
  if (plan && !plan.checkout_available) return null
  const name = plan?.name || 'Plus'
  const notes = plusDailyNotes ? `${plusDailyNotes} coach notes a day` : 'more coach notes every day'
  const price = plan && plan.amount_cents > 0 ? `, ${formatPrice(plan.amount_cents, plan.currency || 'usd')}/month` : ''
  return { line: `${name} gives you ${notes}${price}.`, label: `Get ${name}` }
}

const SHOWN_KEY = 'uf:notes-cap-offer'

function today(now: Date): string {
  return `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()}`
}

/**
 * Once a day: the first capped report of the day claims the offer; reopening that same report
 * keeps it, other reports that day don't show it. Storage errors fail closed (no offer).
 */
export function claimNotesCapOfferSlot(matchId: string, storage: Pick<Storage, 'getItem' | 'setItem'> | null, now = new Date()): boolean {
  if (!storage || !matchId) return false
  try {
    const day = today(now)
    const raw = storage.getItem(SHOWN_KEY)
    const prev = raw ? (JSON.parse(raw) as { day?: string; match?: string }) : null
    if (prev?.day === day) return prev.match === matchId
    storage.setItem(SHOWN_KEY, JSON.stringify({ day, match: matchId }))
    return true
  } catch {
    return false
  }
}

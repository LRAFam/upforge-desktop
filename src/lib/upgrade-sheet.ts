/**
 * In-app upgrade sheet: Upgrade buttons that used to open the pricing page show Plus and Pro side by side,
 * with the player's own numbers on top. The API owns the switch (`GET /api/upgrade/context` →
 * `enabled`); while it is off, or the answer has not arrived yet, Upgrade behaves exactly as before.
 *
 * Every number shown comes from that answer. Nothing here invents or estimates a figure.
 */

export type SheetTier = 'plus' | 'pro'

export interface UpgradeSheetPlan {
  tier: SheetTier
  name: string
  amountCents: number
  currency: string
  checkoutAvailable: boolean
  reportsPerMonth: number | null
  notesPerDay: number | null
  coachQuestionsPerDay: number | null
  guidesPerMonth: number | null
  cloudStorageGb: number | null
}

export interface UpgradeSheetMe {
  reportLimitHits7d: number
  notesToday: { enabled: boolean; used: number; limit: number } | null
  reports: { used: number | null; limit: number | null; remaining: number | null; period: string | null } | null
  /** notes: ai = got AI coaching notes; capped = past today's AI coaching limit; data / null = say nothing. */
  lastMatch: { map: string | null; ally: number | null; enemy: number | null; notes: 'ai' | 'capped' | 'data' | null } | null
  creatorDiscount: string | null
}

export interface UpgradeSheetContext {
  enabled: boolean
  paid: boolean
  plans: UpgradeSheetPlan[]
  freeNotesPerDay: number | null
  me: UpgradeSheetMe | null
}

const OFF: UpgradeSheetContext = { enabled: false, paid: false, plans: [], freeNotesPerDay: null, me: null }

const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null)
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : null)
const str = (v: unknown, max = 40): string | null => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null)

/** Read the API answer defensively; anything unexpected means "off". */
export function parseUpgradeContext(raw: unknown): UpgradeSheetContext {
  const d = obj(raw)
  if (!d || d.enabled !== true) return OFF
  if (d.paid === true) return { ...OFF, enabled: true, paid: true }

  const plans: UpgradeSheetPlan[] = []
  for (const p of Array.isArray(d.plans) ? d.plans : []) {
    const o = obj(p)
    if (!o || (o.tier !== 'plus' && o.tier !== 'pro')) continue
    const cents = num(o.amount_cents)
    if (cents === null || cents <= 0) continue
    plans.push({
      tier: o.tier,
      name: str(o.name, 20) ?? (o.tier === 'plus' ? 'Plus' : 'Pro'),
      amountCents: cents,
      currency: str(o.currency, 3) ?? 'usd',
      checkoutAvailable: o.checkout_available === true,
      reportsPerMonth: num(o.reports_per_month),
      notesPerDay: num(o.notes_per_day),
      coachQuestionsPerDay: num(o.coach_questions_per_day),
      guidesPerMonth: num(o.guides_per_month),
      cloudStorageGb: num(o.cloud_storage_gb),
    })
  }
  // The sheet compares two plans; without both, the pricing page is the better answer.
  if (!plans.some(p => p.tier === 'plus') || !plans.some(p => p.tier === 'pro')) return OFF
  plans.sort((a, b) => (a.tier === 'plus' ? -1 : 1) - (b.tier === 'plus' ? -1 : 1))

  const m = obj(d.me)
  const notes = obj(m?.notes_today)
  const reports = obj(m?.reports)
  const last = obj(m?.last_match)
  const score = obj(last?.score)
  const me: UpgradeSheetMe | null = m ? {
    reportLimitHits7d: num(m.report_limit_hits_7d) ?? 0,
    notesToday: notes && num(notes.limit) !== null
      ? { enabled: notes.enabled === true, used: num(notes.used) ?? 0, limit: num(notes.limit) ?? 0 }
      : null,
    reports: reports
      ? { used: num(reports.used), limit: num(reports.limit), remaining: num(reports.remaining), period: str(reports.period, 20) }
      : null,
    lastMatch: last
      ? { map: str(last.map), ally: num(score?.ally), enemy: num(score?.enemy), notes: last.notes === 'ai' || last.notes === 'capped' || last.notes === 'data' ? last.notes : null }
      : null,
    creatorDiscount: str(m.creator_discount, 60),
  } : null

  return { enabled: true, paid: false, plans, freeNotesPerDay: num(obj(d.free)?.notes_per_day), me }
}

export function formatPlanPrice(cents: number, currency: string): string {
  const amount = (cents / 100).toFixed(2)
  return currency.toLowerCase() === 'usd' ? `$${amount}` : `${amount} ${currency.toUpperCase()}`
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/** "Ascent, 13–9", "Ascent", or null when the report has neither. */
function matchLabel(m: NonNullable<UpgradeSheetMe['lastMatch']>): string | null {
  const score = m.ally !== null && m.enemy !== null ? `${m.ally}–${m.enemy}` : null
  if (m.map && score) return `${m.map}, ${score}`
  return m.map ?? score
}

export const FALLBACK_LINE = 'Plus and Pro give you more AI coaching on every match you play.'

/**
 * The lines on top of the sheet: only facts the API returned, at most three. Order: the report wall
 * (the reason most players are here), the last match and today's AI notes, reports left.
 */
export function personalLines(ctx: UpgradeSheetContext): string[] {
  const me = ctx.me
  if (!me) return [FALLBACK_LINE]
  const plus = ctx.plans.find(p => p.tier === 'plus')
  const lines: string[] = []

  if (me.reportLimitHits7d > 0) {
    lines.push(`You ran out of AI reports ${me.reportLimitHits7d === 1 ? 'once' : `${me.reportLimitHits7d} times`} this week.`)
  }

  const notes = me.notesToday
  const label = me.lastMatch ? matchLabel(me.lastMatch) : null
  if (me.lastMatch && label && me.lastMatch.notes === 'ai') {
    lines.push(`Your last match (${label}) got AI coaching notes.`)
  } else if (me.lastMatch && label && me.lastMatch.notes === 'capped') {
    lines.push(`Your last match (${label}) came after today's AI coaching limit, so it got stat notes only.`)
  }
  if (notes?.enabled && notes.limit > 0) {
    const plusNotes = plus?.notesPerDay
    const more = plusNotes && plusNotes > notes.limit ? ` ${plus!.name} gives ${plusNotes} a day.` : ''
    lines.push(notes.used >= notes.limit
      ? `You've used all ${notes.limit} AI-coached matches for today.${more}`
      : `${notes.used} of ${notes.limit} AI-coached matches used today.${more}`)
  }

  const r = me.reports
  if (lines.length < 3 && r && r.limit !== null && r.remaining !== null) {
    const when = r.period === 'monthly' ? ' this month' : r.period === 'lifetime' ? ' on Free' : ''
    lines.push(r.remaining === 0
      ? `No full AI reports left${when}.`
      : `${plural(r.remaining, 'full AI report')} left${when}.`)
  }

  return lines.length ? lines.slice(0, 3) : [FALLBACK_LINE]
}

/** Up to four short lines per plan, in plain words, from the plan's own numbers. */
export function planLines(plan: UpgradeSheetPlan): string[] {
  const out: string[] = []
  if (plan.notesPerDay) out.push(`AI coaching on ${plan.notesPerDay} matches a day`)
  if (plan.reportsPerMonth) out.push(`${plural(plan.reportsPerMonth, 'full AI report')} a month`)
  if (plan.coachQuestionsPerDay) out.push(`Ask the AI coach ${plan.coachQuestionsPerDay} questions a day`)
  if (plan.cloudStorageGb) out.push(`${plan.cloudStorageGb} GB of cloud space for your videos`)
  else if (plan.guidesPerMonth) out.push(`${plural(plan.guidesPerMonth, 'personal guide')} a month`)
  return out.slice(0, 4)
}

/** Checkout source for a plan picked on the sheet, so checkouts split sheet vs. direct buttons. */
export function sheetCheckoutSource(source: string): string {
  return `upgrade_sheet:${source}`.slice(0, 80)
}

import { describe, expect, it } from 'vitest'
import { FALLBACK_LINE, formatPlanPrice, parseUpgradeContext, personalLines, planLines, sheetCheckoutSource } from './upgrade-sheet'

const PLANS = [
  { tier: 'pro', name: 'Pro', amount_cents: 1999, currency: 'usd', checkout_available: true, reports_per_month: 15, notes_per_day: 25, coach_questions_per_day: 75, guides_per_month: 10, cloud_storage_gb: 100 },
  { tier: 'plus', name: 'Plus', amount_cents: 999, currency: 'usd', checkout_available: true, reports_per_month: 5, notes_per_day: 10, coach_questions_per_day: 30, guides_per_month: 4, cloud_storage_gb: 50 },
]

function api(me: Record<string, unknown> | null) {
  return { enabled: true, paid: false, plans: PLANS, free: { notes_per_day: 3 }, me }
}

describe('parseUpgradeContext', () => {
  it('reads off, paid and broken answers as no sheet', () => {
    expect(parseUpgradeContext({ enabled: false }).enabled).toBe(false)
    expect(parseUpgradeContext(null).enabled).toBe(false)
    expect(parseUpgradeContext('nope').enabled).toBe(false)
    expect(parseUpgradeContext({ enabled: true, paid: true })).toMatchObject({ enabled: true, paid: true, plans: [] })
    // One plan, or a plan with no price: the pricing page is the better answer.
    expect(parseUpgradeContext({ enabled: true, plans: [PLANS[1]] }).enabled).toBe(false)
    expect(parseUpgradeContext({ enabled: true, plans: [PLANS[1], { ...PLANS[0], amount_cents: 0 }] }).enabled).toBe(false)
  })

  it('orders Plus before Pro and keeps the API prices', () => {
    const ctx = parseUpgradeContext(api(null))
    expect(ctx.plans.map(p => p.tier)).toEqual(['plus', 'pro'])
    expect(ctx.plans.map(p => formatPlanPrice(p.amountCents, p.currency))).toEqual(['$9.99', '$19.99'])
    expect(ctx.freeNotesPerDay).toBe(3)
  })
})

describe('personalLines', () => {
  it('says only what the numbers back, at most three lines', () => {
    const ctx = parseUpgradeContext(api({
      report_limit_hits_7d: 4,
      notes_today: { enabled: true, used: 3, limit: 3 },
      reports: { used: 1, limit: 1, remaining: 0, period: 'lifetime' },
      last_match: { map: 'Ascent', score: { ally: 13, enemy: 9 }, notes: 'capped' },
      creator_discount: null,
    }))
    expect(personalLines(ctx)).toEqual([
      'You ran out of AI reports 4 times this week.',
      "Your last match (Ascent, 13–9) came after today's AI coaching limit, so it got stat notes only.",
      "You've used all 3 AI-coached matches for today. Plus gives 10 a day.",
    ])
  })

  it('a quieter week: AI notes on the last match, notes left, reports left', () => {
    const ctx = parseUpgradeContext(api({
      report_limit_hits_7d: 1,
      notes_today: { enabled: true, used: 1, limit: 3 },
      reports: { used: 0, limit: 1, remaining: 1, period: 'lifetime' },
      last_match: { map: 'Bind', score: null, notes: 'ai' },
    }))
    expect(personalLines(ctx)).toEqual([
      'You ran out of AI reports once this week.',
      'Your last match (Bind) got AI coaching notes.',
      '1 of 3 AI-coached matches used today. Plus gives 10 a day.',
    ])
    const fewer = parseUpgradeContext(api({ report_limit_hits_7d: 0, notes_today: null, reports: { used: 0, limit: 1, remaining: 1, period: 'lifetime' }, last_match: null }))
    expect(personalLines(fewer)).toEqual(['1 full AI report left on Free.'])
  })

  it('says nothing about a last match without AI-note facts and falls back to one plain line', () => {
    const ctx = parseUpgradeContext(api({ report_limit_hits_7d: 0, notes_today: { enabled: false, used: 0, limit: 0 }, reports: null, last_match: { map: 'Bind', notes: 'data' } }))
    expect(personalLines(ctx)).toEqual([FALLBACK_LINE])
    expect(personalLines(parseUpgradeContext(api(null)))).toEqual([FALLBACK_LINE])
  })
})

describe('planLines', () => {
  it('four plain lines from the plan numbers, skipping anything missing', () => {
    const [plus] = parseUpgradeContext(api(null)).plans
    expect(planLines(plus!)).toEqual([
      'AI coaching on 10 matches a day',
      '5 full AI reports a month',
      'Ask the AI coach 30 questions a day',
      '50 GB of cloud space for your videos',
    ])
    expect(planLines({ ...plus!, notesPerDay: null, cloudStorageGb: null })).toEqual([
      '5 full AI reports a month', 'Ask the AI coach 30 questions a day', '4 personal guides a month',
    ])
  })

  it('tags sheet checkouts so they split from direct buttons', () => {
    expect(sheetCheckoutSource('settings')).toBe('upgrade_sheet:settings')
    expect(sheetCheckoutSource('x'.repeat(200))).toHaveLength(80)
  })
})

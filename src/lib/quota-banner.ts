/**
 * Home banner for the monthly AI report allowance (UXQ1225-D07).
 * One name everywhere ("AI reports", same as the upgrade sheet), the refill date from the API's
 * reset_at, and, at zero, what still works without spending one.
 */

/** Player-facing name of the monthly allowance. Coach Credits (AI coach chat) are a separate thing. */
export const ALLOWANCE_NAME = 'AI reports'

export function aiReportsNoun(n: number): string {
  return n === 1 ? 'AI report' : 'AI reports'
}

/** "1 Jan" in the player's locale, or null when the date is missing or bad. */
export function refillDay(resetAt: string | null | undefined, locale?: string): string | null {
  if (!resetAt) return null
  const d = new Date(resetAt)
  if (Number.isNaN(d.getTime())) return null
  return d.toLocaleDateString(locale, { day: 'numeric', month: 'short' })
}

export interface QuotaBannerInput {
  /** Monthly left + bought packs. */
  remaining: number | null
  /** Monthly allowance. */
  limit: number | null | undefined
  /** Share of the monthly allowance used, 0-100. */
  percent: number
  resetAt?: string | null
  locale?: string
}

/** Banner text, or null when there's nothing to say (under 80% used, or no cap). */
export function quotaBannerLine(input: QuotaBannerInput): string | null {
  const { remaining, limit, percent } = input
  if (remaining == null) return null
  const day = refillDay(input.resetAt, input.locale)
  const refill = day ? ` They refill on ${day}.` : ''
  if (remaining === 0) {
    const used = typeof limit === 'number' && limit > 0
      ? `You’ve used your ${limit} ${aiReportsNoun(limit)}.`
      : `No ${ALLOWANCE_NAME} left this month.`
    return `${used}${refill} Match reports after every game keep working.`
  }
  if (percent >= 80) {
    return `${remaining} ${aiReportsNoun(remaining)} left this month.${refill}`
  }
  return null
}

/** Plus (API tier "premium") can switch to Pro in place (D06 step-up). */
export function canSwitchToPro(tier: string | null | undefined): boolean {
  const t = (tier ?? '').toLowerCase()
  return t === 'premium' || t === 'plus'
}

/** "Switch to Pro · 15 AI reports a month", or plain "Switch to Pro" when the catalogue is unreadable. */
export function switchToProLabel(proReportsPerMonth: number | null | undefined): string {
  return typeof proReportsPerMonth === 'number' && proReportsPerMonth > 0
    ? `Switch to Pro · ${proReportsPerMonth} ${aiReportsNoun(proReportsPerMonth)} a month`
    : 'Switch to Pro'
}

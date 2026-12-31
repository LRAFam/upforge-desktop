import { describe, expect, it } from 'vitest'
import { aiReportsNoun, canSwitchToPro, quotaBannerLine, refillDay, switchToProLabel } from './quota-banner'

const resetAt = '2027-01-01T00:00:00.000Z'
const day = refillDay(resetAt, 'en-GB')

describe('quotaBannerLine (UXQ1225-D07)', () => {
  it('at zero: names the allowance, gives the refill date and says match reports keep working', () => {
    expect(quotaBannerLine({ remaining: 0, limit: 5, percent: 100, resetAt, locale: 'en-GB' }))
      .toBe(`You’ve used your 5 AI reports. They refill on ${day}. Match reports after every game keep working.`)
  })

  it('at 80%+: count left plus the refill date', () => {
    expect(quotaBannerLine({ remaining: 1, limit: 5, percent: 80, resetAt, locale: 'en-GB' }))
      .toBe(`1 AI report left this month. They refill on ${day}.`)
  })

  it('without a usable date it still reads well', () => {
    expect(quotaBannerLine({ remaining: 0, limit: 5, percent: 100, resetAt: null }))
      .toBe('You’ve used your 5 AI reports. Match reports after every game keep working.')
    expect(quotaBannerLine({ remaining: 2, limit: 15, percent: 87, resetAt: 'not a date' }))
      .toBe('2 AI reports left this month.')
  })

  it('nothing under 80% or with no cap', () => {
    expect(quotaBannerLine({ remaining: 4, limit: 5, percent: 20, resetAt })).toBeNull()
    expect(quotaBannerLine({ remaining: null, limit: null, percent: 0, resetAt })).toBeNull()
  })

  it('never says "coaching credits" (Coach Credits are the AI chat, a different thing)', () => {
    const line = quotaBannerLine({ remaining: 0, limit: 5, percent: 100, resetAt }) ?? ''
    expect(line.toLowerCase()).not.toContain('credit')
  })
})

describe('Plus → Pro offer', () => {
  it('only Plus can switch', () => {
    expect(canSwitchToPro('premium')).toBe(true)
    expect(canSwitchToPro('plus')).toBe(true)
    expect(canSwitchToPro('pro')).toBe(false)
    expect(canSwitchToPro('free')).toBe(false)
    expect(canSwitchToPro(null)).toBe(false)
  })

  it('shows the Pro allowance when the catalogue has it', () => {
    expect(switchToProLabel(15)).toBe('Switch to Pro · 15 AI reports a month')
    expect(switchToProLabel(null)).toBe('Switch to Pro')
    expect(switchToProLabel(0)).toBe('Switch to Pro')
  })

  it('noun', () => {
    expect(aiReportsNoun(1)).toBe('AI report')
    expect(aiReportsNoun(3)).toBe('AI reports')
  })
})

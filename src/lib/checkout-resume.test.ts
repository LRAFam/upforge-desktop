import { beforeEach, describe, expect, it } from 'vitest'
import {
  CHECKOUT_RESUME_TTL_MS,
  checkoutPaidNotice,
  checkoutResume,
  checkoutReturnPath,
  dismissCheckoutNotice,
  finishCheckout,
  rememberCheckoutSpot,
  setFirstUse,
} from './checkout-resume'

describe('checkout resume', () => {
  beforeEach(() => { checkoutResume.spot = null; checkoutResume.notice = ''; checkoutResume.firstUse = null })

  it('goes back to the remembered screen unless already there', () => {
    rememberCheckoutSpot('/vod-review/12?side=coach', 'vod_coach', 1000)
    expect(checkoutReturnPath('/', 2000)).toBe('/vod-review/12?side=coach')
    expect(checkoutReturnPath('/vod-review/12?side=coach', 2000)).toBeNull()
  })

  it('forgets the screen after 15 minutes', () => {
    rememberCheckoutSpot('/settings', 'settings', 0)
    expect(checkoutReturnPath('/', CHECKOUT_RESUME_TTL_MS + 1)).toBeNull()
    expect(checkoutResume.spot).toBeNull()
  })

  it('only remembers in-app paths', () => {
    for (const bad of ['https://evil.example', '//evil.example', 'settings', '']) {
      rememberCheckoutSpot(bad, 'x', 0)
      expect(checkoutResume.spot, bad).toBeNull()
    }
  })

  it('says the plan is on, with the next step for the video coach', () => {
    expect(checkoutPaidNotice('Plus', 'vod_coach')).toBe('Plus is on. Ask your question.')
    expect(checkoutPaidNotice('Pro', 'upgrade_sheet:vod_review')).toBe('Pro is on. Ask your question.')
    expect(checkoutPaidNotice('Plus', 'dashboard')).toBe('Plus is on.')
    expect(checkoutPaidNotice('<b>', null)).toBe('Plus is on.')
  })

  it('finishing sets the line once and clears the spot', () => {
    rememberCheckoutSpot('/vod-review/12', 'vod_coach', 0)
    expect(finishCheckout('Plus', 10)).toBe('Plus is on. Ask your question.')
    expect(checkoutResume.notice).toBe('Plus is on. Ask your question.')
    expect(checkoutResume.spot).toBeNull()
  })

  const now = new Date('2026-12-20T12:00:00Z')
  const rows = [
    { match_id: 'm1', played_at: '2026-12-19T20:00:00Z', map: 'Bind', agent: 'Jett', score: { ally: 12, enemy: 13 }, upforge_score: 41, queue: 'ranked' },
    { match_id: 'm2', played_at: '2026-12-18T20:00:00Z', map: 'Ascent', agent: 'Sova', score: { ally: 13, enemy: 5 }, upforge_score: 77, queue: 'ranked' },
  ]

  it('adds the hardest recent match to the line, kept until closed', () => {
    rememberCheckoutSpot('/dashboard', 'dashboard', 0)
    const notice = finishCheckout('Pro', 10)
    setFirstUse(notice, rows, now)
    expect(checkoutResume.firstUse?.match).toEqual({ matchId: 'm1', line: 'Bind · Jett · 12–13 · 19 Dec', to: '/report/m1?from=checkout' })
    dismissCheckoutNotice()
    expect(checkoutResume.notice).toBe('')
    expect(checkoutResume.firstUse).toBeNull()
  })

  it('no scored match yet → the "play one game" step; unreadable list → nothing extra', () => {
    const notice = finishCheckout('Plus', 10)
    setFirstUse(notice, [], now)
    expect(checkoutResume.firstUse).toEqual({ match: null })
    const again = finishCheckout('Plus', 20)
    setFirstUse(again, null, now)
    expect(checkoutResume.firstUse).toBeNull()
  })

  it('the video coach keeps its own next step, and a closed line stays closed', () => {
    rememberCheckoutSpot('/vod-review/12', 'vod_coach', 0)
    const notice = finishCheckout('Plus', 10)
    setFirstUse(notice, rows, now)
    expect(checkoutResume.firstUse).toBeNull()

    const n2 = finishCheckout('Plus', 20)
    dismissCheckoutNotice()
    setFirstUse(n2, rows, now)
    expect(checkoutResume.firstUse).toBeNull()
  })
})

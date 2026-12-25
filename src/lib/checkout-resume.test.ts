import { beforeEach, describe, expect, it } from 'vitest'
import {
  CHECKOUT_RESUME_TTL_MS,
  checkoutPaidNotice,
  checkoutResume,
  checkoutReturnPath,
  finishCheckout,
  rememberCheckoutSpot,
} from './checkout-resume'

describe('checkout resume', () => {
  beforeEach(() => { checkoutResume.spot = null; checkoutResume.notice = '' })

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
})

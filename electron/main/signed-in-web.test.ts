import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('./shell-open', () => ({ openExternalSafe: vi.fn(async () => ({ ok: true })) }))

import { openUpforgeLink, setSignedInWebOpener, signedInWebPath } from './signed-in-web'

const BASE = 'https://upforge.gg'

describe('signedInWebPath', () => {
  it('signed-in pages go to the web shell, query kept', () => {
    expect(signedInWebPath('https://upforge.gg/team?invite=ace%23EUW', BASE)).toBe('/team?invite=ace%23EUW')
    expect(signedInWebPath('https://upforge.gg/team', BASE)).toBe('/team')
    expect(signedInWebPath('https://upforge.gg/cs2/analyze', BASE)).toBe('/cs2/analyze')
    expect(signedInWebPath('https://upforge.gg/valorant/history', BASE)).toBe('/valorant/history')
    expect(signedInWebPath('https://upforge.gg/valorant/results/123', BASE)).toBe('/valorant/results/123')
    expect(signedInWebPath('https://upforge.gg/profile?tab=games', BASE)).toBe('/profile?tab=games')
    expect(signedInWebPath('https://www.upforge.gg/dashboard', BASE)).toBe('/dashboard')
    expect(signedInWebPath('http://localhost:3000/team', 'http://localhost:3000')).toBe('/team')
  })

  it('public pages, sign-in, Stripe and other sites stay in the browser', () => {
    for (const url of [
      'https://upforge.gg/pricing',
      'https://upforge.gg/help',
      'https://upforge.gg/coaches/123',
      'https://upforge.gg/shared/abc',
      'https://upforge.gg/desktop-auth?request=x',
      'https://upforge.gg/register',
      'https://upforge.gg/valorant/agents/jett',
      'https://upforge.gg/valorant',
      'https://checkout.stripe.com/c/pay/cs_1',
      'https://evil.example/team',
      'https://upforge.gg.evil.example/team',
      'http://upforge.gg/team',
      'not a url',
    ]) expect(signedInWebPath(url, BASE), url).toBeNull()
  })
})

describe('openUpforgeLink', () => {
  afterEach(() => setSignedInWebOpener(null))

  it('opens signed-in pages in the shell and never the browser when that works', async () => {
    const opener = vi.fn(async () => true)
    const external = vi.fn(async () => ({ ok: true }))
    setSignedInWebOpener(opener)
    expect(await openUpforgeLink('https://upforge.gg/team?invite=x', BASE, null, external)).toEqual({ ok: true })
    expect(opener).toHaveBeenCalledWith('/team?invite=x', null)
    expect(external).not.toHaveBeenCalled()
  })

  it('falls back to the browser when the shell fails or the page is public', async () => {
    const external = vi.fn(async () => ({ ok: true }))
    setSignedInWebOpener(async () => false)
    await openUpforgeLink('https://upforge.gg/team', BASE, null, external)
    expect(external).toHaveBeenCalledWith('https://upforge.gg/team')

    const opener = vi.fn(async () => true)
    setSignedInWebOpener(opener)
    await openUpforgeLink('https://upforge.gg/pricing', BASE, null, external)
    expect(opener).not.toHaveBeenCalled()
    expect(external).toHaveBeenLastCalledWith('https://upforge.gg/pricing')
  })

  it('refuses unsafe schemes', async () => {
    const external = vi.fn(async () => ({ ok: true }))
    expect(await openUpforgeLink('file:///etc/passwd', BASE, null, external)).toEqual({ ok: false, error: 'Blocked URL' })
    expect(external).not.toHaveBeenCalled()
  })
})

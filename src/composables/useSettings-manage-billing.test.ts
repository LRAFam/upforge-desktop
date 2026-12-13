import { beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('vue', async importOriginal => ({
  ...await importOriginal<typeof import('vue')>(),
  onMounted: vi.fn(), onUnmounted: vi.fn(), provide: vi.fn(), watch: vi.fn(),
}))
vi.mock('vue-router', () => ({ useRouter: () => ({}), useRoute: () => ({ query: {} }) }))
import { provideSettings } from './useSettings'
import { MANAGE_PLAN_PATH } from '../lib/billing'

let openWebShell: ReturnType<typeof vi.fn>
let openPortal: ReturnType<typeof vi.fn>
beforeEach(() => {
  openWebShell = vi.fn(async () => ({ ok: true }))
  openPortal = vi.fn(async () => ({ ok: true }))
  vi.stubGlobal('__APP_VERSION__', 'test')
  const api = new Proxy({}, { get: (_t, ns) => new Proxy({}, { get: (_t2, method) => {
    if (ns === 'app' && method === 'openWebShell') return openWebShell
    if (ns === 'billing' && method === 'openPortal') return openPortal
    return async () => ({})
  } }) })
  vi.stubGlobal('window', { api, addEventListener: vi.fn(), removeEventListener: vi.fn(), setTimeout, clearTimeout })
  vi.stubGlobal('navigator', { userAgent: 'test' })
})

describe('Settings > Manage billing', () => {
  it('opens the plan page (reason + save offers) instead of going straight to Stripe', async () => {
    const ctx = provideSettings()
    await ctx.openBilling()
    expect(MANAGE_PLAN_PATH).toBe('/profile?tab=plan')
    expect(openWebShell).toHaveBeenCalledWith('/profile?tab=plan')
    expect(openPortal).not.toHaveBeenCalled()
    expect(ctx.billingMessageError.value).toBe(false)
  })

  it('says so when the plan page cannot open', async () => {
    openWebShell.mockResolvedValueOnce({ ok: false, error: '' })
    const ctx = provideSettings()
    await ctx.openBilling()
    expect(ctx.billingMessage.value).toBe('Could not open your plan page.')
    expect(ctx.billingMessageError.value).toBe(true)
    expect(openPortal).not.toHaveBeenCalled()
  })
})

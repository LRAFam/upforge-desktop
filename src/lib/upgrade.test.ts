import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openUpgrade } from './upgrade'
import { parseUpgradeContext } from './upgrade-sheet'
import { refreshUpgradeContext, resetUpgradeSheetForTests, upgradeSheet } from './upgrade-sheet-store'

const ON = parseUpgradeContext({
  enabled: true, paid: false, me: null,
  plans: [
    { tier: 'plus', name: 'Plus', amount_cents: 999, currency: 'usd', checkout_available: true },
    { tier: 'pro', name: 'Pro', amount_cents: 1999, currency: 'usd', checkout_available: true },
  ],
})

let startCheckout: ReturnType<typeof vi.fn>
let viewed: ReturnType<typeof vi.fn>
let context: ReturnType<typeof vi.fn>

beforeEach(() => {
  resetUpgradeSheetForTests()
  startCheckout = vi.fn().mockResolvedValue({ ok: true, opened: 'pricing' })
  viewed = vi.fn().mockResolvedValue({ ok: true })
  context = vi.fn().mockResolvedValue({ ok: true, userId: 1, data: ON })
  vi.stubGlobal('window', { api: { app: { startCheckout }, upgradeSheet: { viewed, context } }, open: vi.fn() })
})
afterEach(() => vi.unstubAllGlobals())

describe('openUpgrade with the upgrade sheet', () => {
  it('switched off (or not loaded yet): opens the pricing page exactly as before', () => {
    upgradeSheet.hosted = true
    openUpgrade('settings')
    expect(startCheckout).toHaveBeenCalledWith({ kind: 'browse' }, 'settings')
    expect(upgradeSheet.open).toBe(false)
    expect(viewed).not.toHaveBeenCalled()
  })

  it('switched on: a plain see-plans click opens the sheet and counts the view', async () => {
    upgradeSheet.hosted = true
    await refreshUpgradeContext(true)
    openUpgrade('vod_coach')
    expect(upgradeSheet.open).toBe(true)
    expect(upgradeSheet.source).toBe('vod_coach')
    expect(viewed).toHaveBeenCalledWith('vod_coach')
    expect(startCheckout).not.toHaveBeenCalled()
  })

  it('plan, pack and specific-page buttons keep their own paths', async () => {
    upgradeSheet.hosted = true
    await refreshUpgradeContext(true)
    openUpgrade('replay-limit', { kind: 'plan', tier: 'plus' })
    openUpgrade('dashboard_reports', { kind: 'pack' })
    openUpgrade('post_game_quota', { kind: 'browse', path: '/pricing?from=post_game_quota' })
    expect(upgradeSheet.open).toBe(false)
    expect(startCheckout).toHaveBeenCalledTimes(3)
  })

  it('paying players and windows without the sheet keep the old path', async () => {
    context.mockResolvedValue({ ok: true, userId: 1, data: parseUpgradeContext({ enabled: true, paid: true }) })
    upgradeSheet.hosted = true
    await refreshUpgradeContext(true)
    openUpgrade('settings')
    expect(upgradeSheet.open).toBe(false)

    resetUpgradeSheetForTests()
    upgradeSheet.ctx = ON // e.g. the post-game window: no sheet mounted there
    openUpgrade('settings')
    expect(upgradeSheet.open).toBe(false)
    expect(startCheckout).toHaveBeenCalledTimes(2)
  })

  it('a failed read clears the answer; a fresh answer is not re-fetched within five minutes', async () => {
    await refreshUpgradeContext(true)
    await refreshUpgradeContext()
    expect(context).toHaveBeenCalledTimes(1)
    context.mockRejectedValue(new Error('offline'))
    await refreshUpgradeContext(true)
    expect(upgradeSheet.ctx).toBeNull()
  })
})

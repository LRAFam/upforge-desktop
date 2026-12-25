import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { KEEP_PLAN_PATH, endingHomeLine, endingPlanName, keepPlanNow, planEnding, refreshPlanEnding } from './plan-ending'

const ending = { endsAt: '2027-01-03T12:00:00Z' }

describe('plan ending lines', () => {
  it('sidebar name carries the end date', () => {
    expect(endingPlanName('premium', ending)).toBe('Plus until 3 Jan')
    expect(endingPlanName('pro', ending)).toBe('Pro until 3 Jan')
    expect(endingPlanName('premium', null)).toBeNull()
    expect(endingPlanName('free', ending)).toBeNull()
  })

  it('home line says the date and what is still left', () => {
    expect(endingHomeLine('premium', ending, 1, 5)).toBe('Your Plus ends on 3 Jan. You still have 4 AI reports.')
    expect(endingHomeLine('pro', ending, 29, 30)).toBe('Your Pro ends on 3 Jan. You still have 1 AI report.')
    expect(endingHomeLine('premium', ending, 5, 5)).toBe('Your Plus ends on 3 Jan.')
    expect(endingHomeLine('premium', ending, undefined, undefined)).toBe('Your Plus ends on 3 Jan.')
    expect(endingHomeLine('premium', null, 1, 5)).toBeNull()
  })
})

describe('refresh + keep', () => {
  const api = { billing: { planStatus: vi.fn(), keepPlan: vi.fn() }, app: { openWebShell: vi.fn() } }
  beforeEach(() => {
    Object.assign(planEnding, { ending: null, checkedAt: 0, keeping: false, message: '', failed: false })
    ;(globalThis as unknown as { window: unknown }).window = { api }
  })
  afterEach(() => { vi.resetAllMocks() })

  it('reads the status for paid tiers only, at most every 10 minutes unless forced', async () => {
    api.billing.planStatus.mockResolvedValue({ ok: true, cancelScheduled: true, endsAt: ending.endsAt })
    await refreshPlanEnding('free', { now: 1 })
    expect(api.billing.planStatus).not.toHaveBeenCalled()
    await refreshPlanEnding('premium', { now: 1000 })
    expect(planEnding.ending).toEqual(ending)
    await refreshPlanEnding('premium', { now: 2000 })
    expect(api.billing.planStatus).toHaveBeenCalledTimes(1)
    api.billing.planStatus.mockResolvedValue({ ok: true, cancelScheduled: false, endsAt: null })
    await refreshPlanEnding('premium', { now: 3000, force: true })
    expect(planEnding.ending).toBeNull()
  })

  it('Keep my plan clears the end date in the app', async () => {
    planEnding.ending = ending
    api.billing.keepPlan.mockResolvedValue({ ok: true, renewsAt: '2027-01-03T12:00:00Z' })
    await keepPlanNow()
    expect(planEnding.ending).toBeNull()
    expect(planEnding.message).toBe('Kept. Your plan renews on 3 Jan.')
    expect(api.app.openWebShell).not.toHaveBeenCalled()
  })

  it('missing endpoint opens the web plan page; an error keeps the date and says why', async () => {
    planEnding.ending = ending
    api.billing.keepPlan.mockResolvedValue({ ok: false, fallback: true })
    api.app.openWebShell.mockResolvedValue({ ok: true })
    await keepPlanNow()
    expect(api.app.openWebShell).toHaveBeenCalledWith(KEEP_PLAN_PATH)

    api.billing.keepPlan.mockResolvedValue({ ok: false, fallback: false, message: 'This plan has already ended.' })
    await keepPlanNow()
    expect(planEnding.ending).toEqual(ending)
    expect(planEnding.failed).toBe(true)
    expect(planEnding.message).toBe('This plan has already ended.')
  })
})

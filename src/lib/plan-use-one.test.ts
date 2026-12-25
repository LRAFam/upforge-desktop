import { describe, expect, it } from 'vitest'
import { canUseOneFromPlan, useOneTarget } from './plan-use-one'

const now = new Date('2026-12-25T12:00:00Z')

describe('canUseOneFromPlan (UXQ1225-D04)', () => {
  it('paid with AI reports left', () => {
    expect(canUseOneFromPlan({ tier: 'premium', analysis_stats: { total: 0, limit: 5 } })).toBe(true)
    expect(canUseOneFromPlan({ tier: 'pro', analysis_stats: { total: 14, limit: 15 } })).toBe(true)
  })
  it('not for free, at cap, admin, no cap or unknown', () => {
    expect(canUseOneFromPlan({ tier: 'free', analysis_stats: { total: 0, limit: 1 } })).toBe(false)
    expect(canUseOneFromPlan({ tier: 'premium', analysis_stats: { total: 5, limit: 5 } })).toBe(false)
    expect(canUseOneFromPlan({ tier: 'pro', is_admin: true, analysis_stats: { total: 0, limit: 15 } })).toBe(false)
    expect(canUseOneFromPlan({ tier: 'admin', analysis_stats: { total: 0, limit: 2_000_000 } })).toBe(false)
    expect(canUseOneFromPlan({ tier: 'pro', analysis_stats: { total: 0, limit: null } })).toBe(false)
    expect(canUseOneFromPlan({ tier: 'pro' })).toBe(false)
    expect(canUseOneFromPlan(null)).toBe(false)
  })
})

describe('useOneTarget', () => {
  it('opens the hardest recent ranked match, tagged from the sidebar', () => {
    expect(useOneTarget([
      { match_id: 'a', upforge_score: 61, queue: 'ranked', played_at: '2026-12-20T10:00:00Z' },
      { match_id: 'b', upforge_score: 38, queue: 'ranked', played_at: '2026-12-21T10:00:00Z' },
      { match_id: 'c', upforge_score: 10, queue: 'unrated', played_at: '2026-12-22T10:00:00Z' },
    ], now)).toBe('/report/b?from=sidebar')
  })
  it('falls back to the match list', () => {
    expect(useOneTarget([], now)).toBe('/recordings')
    expect(useOneTarget(null, now)).toBe('/recordings')
  })
})

describe('sidebar wiring', () => {
  it('the plan line is a button only when a report can be used, and goes through useOneTarget', async () => {
    const { readFileSync } = await import('node:fs')
    const src = readFileSync(new URL('../components/v3/SidebarV3.vue', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
    expect(src).toMatch(/v-if="planLine && canUseOne"[^>]*@click="useOneNow"/)
    expect(src).toMatch(/useOneTarget\(res\?\.ok \? res\.reports : null\)/)
    expect(src).toMatch(/v-else-if="planLine" class="uf-side-plan"/)
  })
})

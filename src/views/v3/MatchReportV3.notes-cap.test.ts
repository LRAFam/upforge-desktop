/**
 * Mounts the real match report page with a fake app bridge to check the Plus offer under
 * "Today's free coach notes are used": who sees it, its live numbers, and what the button does.
 */
import * as vue from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mountSfc, pressable, settle, unmountAll } from '../../test-support/sfc-mount'
import { resetPlanCatalogueCache } from '../../lib/plan-offer'
import { resetPlusDailyNotesCache } from '../../lib/notes-cap-offer'

const HEADLINE = 'You died first in 8 rounds and won 1 of them.'
function reportFor(matchId: string, capped: boolean) {
  return {
    match_id: matchId,
    account: { is_main: true },
    report: {
      facts: { map: 'Bind', agent: 'Jett', won: false, score: { ally: 9, enemy: 13 }, kda: { kills: 18, deaths: 17, assists: 4 } },
      notes: capped ? {} : { headline: { finding_id: 'opening_deaths', text: HEADLINE } },
    },
    focus: null,
    notes_usage: { used: 3, limit: 3 },
  }
}

async function mountReport(matchId: string, opts: { capped: boolean; tier?: string; store?: Map<string, string> }) {
  const startCheckout = vi.fn(async () => ({ ok: true }))
  const store = opts.store ?? new Map<string, string>()
  vi.stubGlobal('fetch', vi.fn(async (url: string) => ({
    ok: true,
    json: async () => (String(url).includes('/api/plans/limits')
      ? { tiers: { premium: { ai_notes_per_day: { enabled: true, limit: 10 } } } }
      : { plans: [{ id: 'premium', name: 'Plus', amount_cents: 999, currency: 'usd', reports_per_month: 5, checkout_available: true }] }),
  })))
  vi.stubGlobal('window', {
    history: { length: 2 },
    localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v) } },
    api: {
      app: {
        getMatchReport: async () => ({ ok: true, report: reportFor(matchId, opts.capped) }),
        getGameMatchReport: async () => ({ ok: false, error: 'not_found' }),
        startCheckout,
      },
      recordings: { listAll: async () => [], getTimeline: async () => null, analyse: vi.fn() },
      analyses: { getTimeline: async () => null },
      coachFlow: { allowances: async () => null, moments: async () => null, onUpdate: () => () => {} },
      profile: { get: async () => ({ user: { tier: opts.tier ?? 'free', is_admin: false, analysis_stats: { total: 0, limit: 1 } } }) },
      funnel: { trackMatchReport: vi.fn(async () => ({ ok: true })), trackReportOpened: vi.fn(async () => ({ ok: true })) },
      on: () => () => {},
    },
  })
  const route = vue.reactive({ params: { matchId }, query: {} })
  const { root, text } = await mountSfc(new URL('./MatchReportV3.vue', import.meta.url), {
    modules: { 'vue-router': { useRoute: () => route, useRouter: () => ({ push: vi.fn(), back: vi.fn() }) } },
  })
  await settle()
  return { root, text, startCheckout }
}

beforeEach(() => { resetPlanCatalogueCache(); resetPlusDailyNotesCache() })
afterEach(() => { unmountAll(); vi.unstubAllGlobals() })

describe('MatchReportV3: Plus offer when today’s free coach notes run out', () => {
  it('shows the live Plus line to a free player at the cap, and the button opens Plus checkout', async () => {
    const page = await mountReport('cap-free', { capped: true })
    expect(page.text()).toContain('Today’s free coach notes are used.')
    expect(page.text()).toContain('Plus gives you 10 coach notes a day, $9.99/month.')
    ;(pressable(page.root, 'Get Plus')!.props.onClick as () => void)()
    expect(page.startCheckout).toHaveBeenCalledWith({ kind: 'plan', tier: 'plus' }, 'match_report_notes_cap')
  })

  it('shows nothing when the report has its coach note', async () => {
    const page = await mountReport('cap-not', { capped: false })
    expect(page.text()).toContain(HEADLINE)
    expect(page.text()).not.toContain('coach notes a day')
    expect(pressable(page.root, 'Get Plus')).toBeUndefined()
  })

  it('shows nothing to a paid player at their cap', async () => {
    const page = await mountReport('cap-paid', { capped: true, tier: 'premium' })
    expect(page.text()).toContain('Today’s free coach notes are used.')
    expect(page.text()).not.toContain('coach notes a day')
  })

  it('shows on one report a day only', async () => {
    const store = new Map<string, string>()
    const first = await mountReport('cap-a', { capped: true, store })
    expect(first.text()).toContain('coach notes a day')
    unmountAll()
    const second = await mountReport('cap-b', { capped: true, store })
    expect(second.text()).not.toContain('coach notes a day')
  })
})

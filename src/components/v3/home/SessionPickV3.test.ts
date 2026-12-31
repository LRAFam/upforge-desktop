/** Mounts the real "One match to review": the player starts the review, or puts it away for the session. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mountSfc, press, settle, unmountAll } from '../../../test-support/sfc-mount'
import { habitDef } from '../../../lib/active-focus'

const rec = (id: string, minutesAgo: number) => ({
  id, game: 'valorant', matchId: id, map: null, agent: 'Jett', recordedAt: Date.now() - minutesAgo * 60_000, hasLocalFile: true, analysisReadiness: { ready: true },
})
const sample = (id: string, traded: number) => ({ matchId: id, playedAt: null, metrics: { traded_death_rate: traded }, rounds: 20, deaths: 10 })

async function mountIt(over: Record<string, unknown> = {}) {
  vi.stubGlobal('window', { api: {}, setInterval: () => 1, clearInterval: () => {} })
  const onAnalyse = vi.fn()
  const push = vi.fn(async () => {})
  const page = await mountSfc(new URL('./SessionPickV3.vue', import.meta.url), {
    props: { recordings: [rec('a', 140), rec('b', 80)], samples: [sample('a', 0.3), sample('b', 0.9)], habit: habitDef('traded_death_rate'), reviewed: [], playing: false, analysing: new Set(), onAnalyse, ...over },
    modules: { 'vue-router': { useRouter: () => ({ push }) } },
  })
  await settle()
  return { ...page, onAnalyse, push }
}
afterEach(() => { unmountAll(); vi.unstubAllGlobals() })

describe('SessionPickV3', () => {
  it('names the match and why, and only starts when pressed', async () => {
    const page = await mountIt()
    expect(page.text()).toContain('7 untraded deaths, the most of the 2 matches checked.')
    expect(page.text()).toContain('uses 1 analysis from your plan')
    expect(page.onAnalyse).not.toHaveBeenCalled()
    press(page.root, 'Get AI coaching')
    expect(page.onAnalyse).toHaveBeenCalledWith('a')
    press(page.root, 'Stats report')
    expect(page.push).toHaveBeenCalledWith('/report/a')
  })
  it('goes away with "Not now"', async () => {
    const page = await mountIt()
    press(page.root, 'Not now')
    await settle()
    expect(page.text()).toBe('')
  })
  it('stays out of the way while playing', async () => {
    expect((await mountIt({ playing: true })).text()).toBe('')
  })
})

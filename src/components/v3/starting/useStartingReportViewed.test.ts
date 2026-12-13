import { afterEach, describe, expect, it, vi } from 'vitest'
import { nextTick, ref } from 'vue'
import type { StartingGame } from '../../../lib/starting-report'
import { resetStartingReportViewedForTest, useStartingReportViewed } from './useStartingReportViewed'

afterEach(() => { vi.unstubAllGlobals(); resetStartingReportViewedForTest() })

function stubBridge(impl: (game: StartingGame) => unknown) {
  const mark = vi.fn(impl)
  vi.stubGlobal('window', { api: { app: { markStartingReportViewed: mark } } })
  return mark
}

describe('useStartingReportViewed', () => {
  it('tells the server once, only after a ready report is on screen', async () => {
    const mark = stubBridge(() => Promise.resolve({ ok: true, recorded: true }))
    const game = ref<StartingGame>('valorant')
    const ready = ref(false)
    useStartingReportViewed(game, ready)
    expect(mark).not.toHaveBeenCalled()
    ready.value = true
    await nextTick()
    expect(mark).toHaveBeenCalledWith('valorant')
    // Reloads and a second page visit in the same session do not send again.
    ready.value = false; await nextTick(); ready.value = true; await nextTick()
    useStartingReportViewed(ref<StartingGame>('valorant'), ref(true))
    expect(mark).toHaveBeenCalledTimes(1)
  })

  it('sends for each game the player opens', async () => {
    const mark = stubBridge(() => Promise.resolve({ ok: true }))
    const game = ref<StartingGame>('valorant')
    useStartingReportViewed(game, ref(true))
    game.value = 'cs2'
    await nextTick()
    expect(mark.mock.calls.map(c => c[0])).toEqual(['valorant', 'cs2'])
  })

  it('fails silently when the server does not have the route yet or the bridge throws', async () => {
    stubBridge(() => Promise.reject(new Error('404')))
    expect(() => useStartingReportViewed(ref<StartingGame>('lol'), ref(true))).not.toThrow()
    stubBridge(() => { throw new Error('bridge gone') })
    expect(() => useStartingReportViewed(ref<StartingGame>('deadlock'), ref(true))).not.toThrow()
    vi.stubGlobal('window', {})
    expect(() => useStartingReportViewed(ref<StartingGame>('cs2'), ref(true))).not.toThrow()
    await Promise.resolve()
  })
})

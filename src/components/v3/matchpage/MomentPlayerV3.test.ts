/** Mounts the real "Watch this moment" pop-out with a fake app bridge. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mountSfc, press, settle, unmountAll } from '../../../test-support/sfc-mount'

const moment = { game: 'valorant', matchId: 'm-1', round: 7, t: 72_000, kind: 'death', title: 'Round 7 · killed by Sova' }
const local = { type: 'recording', place: 'pc', confidence: 'exact', src: '/v/match.mp4', startMs: 578_000, momentMs: 582_000, recordingId: 'rec-1' }
const compact = { map: 'Ascent', players: [], kills: [], rounds: [{ n: 7, start_ms: 200_000, buy_end_ms: 230_000, end_ms: 300_000, plant_ms: null, defuse_ms: null }] }

async function open(opts: { footage?: unknown; replay?: unknown; found?: unknown } = {}) {
  const push = vi.fn(async () => {})
  vi.stubGlobal('window', { requestAnimationFrame: () => 1, cancelAnimationFrame: () => {}, api: {
    moments: {
      footage: async () => { if (opts.footage === 'fail') throw new Error('x'); return opts.footage ?? [] },
      replay: async () => opts.replay ?? null,
    },
    valorantReplay: { get: async () => ({ ok: true, status: 'parsed', compact }) },
  } })
  const onClose = vi.fn()
  const page = await mountSfc(new URL('./MomentPlayerV3.vue', import.meta.url), {
    props: { moment, onClose, found: opts.found }, modules: { 'vue-router': { useRouter: () => ({ push }) } },
  })
  await settle()
  return { ...page, push, onClose }
}
afterEach(() => { unmountAll(); vi.unstubAllGlobals() })

describe('MomentPlayerV3', () => {
  it('plays the recording on this PC and opens the full match at the same second', async () => {
    const page = await open({ footage: [local] })
    expect(page.text()).toContain('Your recording, on this PC.')
    expect(page.text()).not.toContain('about here')
    press(page.root, 'Open the full match')
    expect(page.push).toHaveBeenCalledWith({ path: '/vod-review', query: { id: 'rec-1', seekMs: '578000' } })
    expect(page.onClose).toHaveBeenCalled()
  })
  it('plays a given recording first, even when its time is approximate', async () => {
    const page = await open({ footage: 'fail', found: { ...local, confidence: 'approx' }, replay: { round: 7, tMs: 272_000, me: 'me' } })
    expect(page.text()).toContain('Your recording, on this PC. The moment is about here')
  })
  it('says "about here" when the time is not exact', async () => {
    expect((await open({ footage: [{ ...local, confidence: 'approx' }] })).text()).toContain('about here')
  })
  it('opens the 2D replay first when the video time is a guess, with the video one tab away', async () => {
    const page = await open({ footage: [{ ...local, confidence: 'approx' }], replay: { round: 7, tMs: 272_000, me: 'me' } })
    expect(page.text()).toContain('could not be lined up exactly, so the 2D replay opens first')
    expect(page.text()).not.toContain('Your recording')
  })
  it('keeps the video first when its time is proven or the player lined it up', async () => {
    const replay = { round: 7, tMs: 272_000, me: 'me' }
    expect((await open({ footage: [local], replay })).text()).toContain('Your recording, on this PC.')
    expect((await open({ footage: [{ ...local, confidence: 'approx', syncedByHand: true }], replay })).text()).toContain('Your recording, on this PC.')
  })
  it('opens the 2D replay when there is no footage', async () => {
    const page = await open({ replay: { round: 7, tMs: 272_000, me: 'me' } })
    expect(page.text()).toContain('Pause')
    expect(page.text()).not.toContain('Open the full match')
  })
  it('says plainly when there is nothing to watch, also when the lookup fails', async () => {
    expect((await open()).text()).toContain('There is no recording, clip or 2D replay of this moment yet.')
    expect((await open({ footage: 'fail' })).text()).toContain('There is no recording')
  })
})

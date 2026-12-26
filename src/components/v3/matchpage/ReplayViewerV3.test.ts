/** Mounts the real 2D replay: a kill in the feed opens "Watch this moment" and stops the match video. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { mountSfc, press, settle, unmountAll } from '../../../test-support/sfc-mount'

const compact = {
  schema: 1, match_id: 'm-1', map: 'Ascent', minimap: { xMultiplier: 1, yMultiplier: 1, xScalarToAdd: 0, yScalarToAdd: 0 },
  players: [{ puuid: 'me', agent: 'Jett', team: 'Red' }, { puuid: 'x', agent: 'Sova', team: 'Blue' }],
  rounds: [{ n: 1, start_ms: 0, buy_end_ms: 30_000, end_ms: 90_000, plant_ms: null, defuse_ms: null }],
  kills: [{ t: 45_000, killer: 'x', victim: 'me', weapon: 'Vandal', headshot: false }],
  tracks: {}, utility: [], effects: [], spike: [],
}
afterEach(() => { unmountAll(); vi.unstubAllGlobals() })

describe('ReplayViewerV3', () => {
  it('opens a kill from the feed and pauses the match video', async () => {
    vi.stubGlobal('window', { requestAnimationFrame: () => 1, cancelAnimationFrame: () => {}, api: { valorantReplay: { get: async () => ({ ok: true, status: 'parsed', compact }) } } })
    const pause = vi.fn()
    const page = await mountSfc(new URL('./ReplayViewerV3.vue', import.meta.url), {
      modules: { '../../../composables/useVodReview': { useVodReview: () => ({
        // Three shared kills are needed to follow the video; with one the replay runs on its own clock.
        timeline: ref({ game: 'valorant', matchId: 'm-1', puuid: 'me', killEvents: [] }),
        activeRoundNumber: ref(0), currentTime: ref(0), coachReview: ref(null), videoEl: ref({ pause }),
      }) } },
    })
    await settle()
    const find = (n: typeof page.root): typeof page.root | null => (n.props.onInput ? n : n.children.map(find).find(Boolean) ?? null)
    ;(find(page.root)!.props.onInput as (e: unknown) => void)({ target: { value: '46000' } })
    await settle()
    press(page.root, '0:15 Sova killed You · Vandal')
    await settle()
    expect(pause).toHaveBeenCalled()
    const all: string[] = []
    const walk = (n: typeof page.root) => { if (n.props.moment) all.push(JSON.stringify(n.props.moment)); n.children.forEach(walk) }
    walk(page.root)
    expect(all).toEqual([JSON.stringify({ game: 'valorant', matchId: 'm-1', round: 1, t: 45_000, kind: 'death', title: 'Round 1 · Sova killed you' })])
  })
})

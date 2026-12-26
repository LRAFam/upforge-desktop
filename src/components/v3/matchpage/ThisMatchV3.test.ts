/** Mounts the real "This match" section with a fake app bridge: what it lists, and where a press goes. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mountSfc, press, settle, unmountAll } from '../../../test-support/sfc-mount'

const M = '2f1b2a7c-1111-4222-8333-944455556666'
const CLIPS = [
  { id: 'c1', game: 'valorant', matchId: M, trigger: 'ace', round: 3, momentOffsetMs: 60_000, durationSeconds: 20, title: null },
  { id: 'c2', game: 'valorant', matchId: 'other', trigger: 'kill', round: 1, momentOffsetMs: 1, durationSeconds: 9, title: null },
]
async function mountIt(props: Record<string, unknown>, opts: { recordings?: unknown[]; clips?: unknown[]; expired?: unknown[]; fail?: boolean } = {}) {
  const push = vi.fn(async () => {})
  const get = vi.fn(async () => ({ ok: true }))
  vi.stubGlobal('window', { api: {
    recordings: { listAll: async () => { if (opts.fail) throw new Error('x'); return opts.recordings ?? [] } },
    clips: { get: async () => { if (opts.fail) throw new Error('x'); return opts.clips ?? CLIPS }, getExpired: async () => opts.expired ?? [] },
    valorantReplay: { get },
    coach: { getStudentHub: async () => ({
      coaches: [{ coach_id: 1, display_name: 'Astar' }],
      recent_completed: [{ id: 9, status: 'completed', analysis: { id: 42 }, coach: { display_name: 'Astar' } }],
    }) },
    on: () => () => {},
  } })
  const page = await mountSfc(new URL('./ThisMatchV3.vue', import.meta.url), {
    props, modules: { 'vue-router': { useRouter: () => ({ push }) } },
  })
  await settle()
  return { ...page, push, get }
}
afterEach(() => { unmountAll(); vi.unstubAllGlobals() })

describe('ThisMatchV3', () => {
  it('lists the recording, its clips, the replay and the coach review on the report', async () => {
    const page = await mountIt({ game: 'valorant', matchId: M }, {
      recordings: [{ id: 'rec-1', game: 'valorant', matchId: M, hasLocalFile: true, analysisId: 42 }],
      expired: [{ id: 'old', game: 'valorant', matchId: M, momentOffsetMs: 5 }],
    })
    const text = page.text()
    expect(text).toContain('Ace · R4')
    expect(text).toContain('See 1 clip →')
    expect(text).toContain('1 older clip no longer on this PC')
    expect(text).toContain('2D replay ready')
    expect(text).toContain('Astar left notes')
    press(page.root, 'Ace · R4')
    expect(page.push).toHaveBeenLastCalledWith({ path: '/clips', query: { game: 'valorant', matchId: M, recordingId: 'rec-1', clip: 'c1' } })
    press(page.root, 'Watch →')
    expect(page.push).toHaveBeenLastCalledWith({ path: '/vod-review', query: { id: 'rec-1' } })
  })

  it('compact: one line of links, and nothing at all when there is nothing to link', async () => {
    const page = await mountIt({ game: 'valorant', matchId: M, compact: true })
    expect(page.text()).toBe('This match Stats report 1 clip')
    expect(page.get).not.toHaveBeenCalled()
    press(page.root, 'Stats report')
    expect(page.push).toHaveBeenLastCalledWith(`/report/${M}`)
    expect((await mountIt({ game: 'cs2', matchId: null, compact: true })).text()).toBe('')
  })

  it('still draws when the lists cannot be read', async () => {
    expect((await mountIt({ game: 'valorant', matchId: M }, { fail: true })).text()).toContain('No recording on this PC')
  })
})
